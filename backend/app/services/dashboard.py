from datetime import datetime, time, timedelta, timezone

from app.core.timeutil import today_local, tz
from app.models import ClientApproval, File, Project, Task, User
from app.models.booking import Booking, involving
from app.models.chat import ChatGroup
from app.models.task import OPEN_STATUSES, TimeLog
from app.schemas.calendar import BookingOut
from app.schemas.chat import ApprovalItem
from app.schemas.dashboard import AdminDashboard, ProjectHealth, TaskCounts, WorkloadRow
from app.services.chat import approval_out, groups_of
from app.services.projects import brief, load_users, unique

TOP = 5


def _day_bounds_utc(day):
    lo = datetime.combine(day, time.min, tzinfo=tz()).astimezone(timezone.utc)
    return lo, lo + timedelta(days=1)


async def oldest_pending_approvals(user: User, limit: int = TOP) -> list[ApprovalItem]:
    """Pending approvals, longest-waiting first, but only in chat groups the user is in (same rule as chat)."""
    groups = {g.id: g for g in await ChatGroup.find(groups_of(user)).to_list()}
    if not groups:
        return []
    rows = await ClientApproval.find({"group_id": {"$in": list(groups)}, "status": "pending"}).sort("+created_at").limit(limit).to_list()
    files = {f.id: f for f in await File.find({"_id": {"$in": unique(i for a in rows for i in a.file_ids)}}).to_list()}
    return [
        ApprovalItem(approval=approval_out(a, files, lambda uid: None), group_id=a.group_id, group_name=groups[a.group_id].name, message_id=a.message_id)
        for a in rows
    ]


async def admin_dashboard(user: User) -> AdminDashboard:
    """The numbers are counted by the database (two aggregations over the tasks), so only a few small rows come back, however many tasks exist."""
    today = today_local().isoformat()
    is_open = {"$in": ["$status", list(OPEN_STATUSES)]}
    has_due = {"$eq": [{"$type": "$due_date"}, "string"]}
    is_overdue = {"$and": [is_open, has_due, {"$lt": ["$due_date", today]}]}
    one = lambda cond: {"$sum": {"$cond": [cond, 1, 0]}}  # noqa: E731

    tasks = Task.get_motor_collection()
    per_project_rows = await tasks.aggregate(
        [
            {
                "$group": {
                    "_id": "$project_id",
                    "total": {"$sum": 1},
                    "approved": one({"$eq": ["$status", "approved"]}),
                    "open": one(is_open),
                    "overdue": one(is_overdue),
                    "due_today": one({"$and": [is_open, {"$eq": ["$due_date", today]}]}),
                    "in_review": one({"$eq": ["$status", "submitted"]}),
                    "changes_requested": one({"$eq": ["$status", "changes_requested"]}),
                }
            }
        ]
    ).to_list(None)
    per_project = {row["_id"]: row for row in per_project_rows}

    def total(field: str) -> int:
        return sum(row[field] for row in per_project_rows)

    counts = TaskCounts(
        overdue=total("overdue"),
        due_today=total("due_today"),
        in_review=total("in_review"),
        running=len(await TimeLog.get_motor_collection().distinct("task_id", {"running": True})),  # tasks with a timer running now
        open=total("open"),
        approved=total("approved"),
        total=total("total"),
    )

    health = []
    for p in await Project.find_all().sort("name").to_list():
        row = per_project.get(p.id)
        n = row["total"] if row else 0
        health.append(
            ProjectHealth(
                id=p.id,
                name=p.name,
                open=row["open"] if row else 0,
                overdue=row["overdue"] if row else 0,
                in_review=row["in_review"] if row else 0,
                changes_requested=row["changes_requested"] if row else 0,
                total=n,
                progress=round(100 * row["approved"] / n) if row and n else 0,
            )
        )

    per_user_rows = await tasks.aggregate(
        [
            {"$match": {"$expr": is_open}},
            {"$unwind": "$assignee_ids"},
            {"$group": {"_id": "$assignee_ids", "open": {"$sum": 1}, "overdue": one(is_overdue)}},
        ]
    ).to_list(None)
    per_user = {row["_id"]: (row["open"], row["overdue"]) for row in per_user_rows}
    people = await load_users(per_user)
    workload = [
        WorkloadRow(user=brief(people[uid]), open=o, overdue=od)
        for uid, (o, od) in sorted(per_user.items(), key=lambda kv: (-kv[1][0], str(kv[0])))
        if uid in people and people[uid].is_active
    ][:8]

    lo, hi = _day_bounds_utc(today_local())
    meetings = await Booking.find(Booking.start < hi, Booking.end > lo).sort("+start").to_list()
    return AdminDashboard(
        tasks=counts,
        projects=health,
        approvals=await oldest_pending_approvals(user),
        workload=workload,
        meetings=[BookingOut.model_validate(b, from_attributes=True) for b in meetings],
    )


async def my_bookings(user: User, limit: int = 20) -> list[Booking]:
    """Meetings I host, booked or was invited to that have not ended yet, soonest first."""
    now = datetime.now(timezone.utc)
    return await Booking.find({"$and": [involving(user.id), {"end": {"$gt": now}}]}).sort("+start").limit(limit).to_list()
