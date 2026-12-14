"""The client's read-only view of a project's work (CLIENT_SPEC 3-5).

Everything starts from `load()`, which keeps only the subfolders and tasks `can_client_access` allows, so a hidden one can't
show up in a list, a count, a date or the activity.
"""
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta, timezone

from beanie import PydanticObjectId
from fastapi import HTTPException, status

from app.core.permissions import can_client_access
from app.core.timeutil import as_utc, to_local_date, today_local, tz
from app.models import ChatGroup, ClientApproval, DeliverablePlan, File, Project, Requirement, Subfolder, Task, TaskActivity, TaskReview, User
from app.models.booking import Booking, involving
from app.routers.approvals import list_approvals
from app.schemas.client_work import (
    ClientApprovalRow,
    ClientApprovalVersion,
    CalendarEvent,
    ClientDeliveredFile,
    ClientEvent,
    ClientOverview,
    ClientPerson,
    ClientSigner,
    ClientSubfolder,
    ClientSubfolderDetail,
    ClientTask,
    ClientTaskDetail,
    ComingUp,
    RequirementCounts,
    TaskCounts,
)
from app.schemas.file import FileOut
from app.schemas.portal import Ref
from app.services import signoff
from app.services.checklist import stages_for
from app.services.chat import my_groups
from app.services.client_access import client_projects, visible_to_client
from app.services.projects import load_users, subfolders_of, unique
from app.services.checklist import is_delivered
from app.services.requirements import requirement_outs

RECENT_FILES = 5
COMING_UP = 3
NEEDS_ACTION = 3
ACTIVITY = 8

NOT_FOUND = HTTPException(status.HTTP_404_NOT_FOUND, "Not found")


def client_status(task: Task) -> str:
    if task.status == "todo":
        return "pending"
    return "completed" if task.status == "approved" else "in_progress"


def person(u: User) -> ClientPerson:
    return ClientPerson(id=u.id, name=u.name, avatar_url=u.avatar_url)


# --- Access ------------------------------------------------------------------------------------------------------
async def project_scope(user: User, project_id: PydanticObjectId) -> tuple[Project, list[Subfolder]]:
    """The project and the subfolders this client may see. 404 otherwise: another project is not even confirmed to exist."""
    project = await Project.get(project_id)
    if not can_client_access(user, project):
        raise NOT_FOUND
    return project, visible_to_client(user, project, await subfolders_of(project.id))


async def subfolder_scope(user: User, subfolder_id: PydanticObjectId) -> tuple[Project, Subfolder]:
    sub = await Subfolder.get(subfolder_id)
    project = await Project.get(sub.project_id) if sub else None
    if sub is None or not can_client_access(user, project, sub):
        raise NOT_FOUND
    return project, sub


async def task_scope(user: User, task_id: PydanticObjectId) -> tuple[Project, Subfolder, Task]:
    task = await Task.get(task_id)
    sub = await Subfolder.get(task.subfolder_id) if task else None
    project = await Project.get(sub.project_id) if sub else None
    if task is None or sub is None or not can_client_access(user, project, sub, task):
        raise NOT_FOUND
    return project, sub, task


# --- Loading ----------------------------------------------------------------------------------------------------
@dataclass
class Work:
    project: Project
    subs: list[Subfolder]
    tasks: list[Task] = field(default_factory=list)  # newest first, only the visible ones
    people: dict = field(default_factory=dict)
    updated: dict = field(default_factory=dict)  # task id -> when something last happened on it
    completed: dict = field(default_factory=dict)  # completed task id -> when it was approved
    delivered: dict = field(default_factory=dict)  # completed task id -> [(file id, when)]
    waiting: set = field(default_factory=set)  # task ids with an approval waiting for this client

    def ref(self, subfolder_id) -> Ref:
        return next(Ref(id=s.id, name=s.name) for s in self.subs if s.id == subfolder_id)

    def persons(self, ids) -> list[ClientPerson]:
        return [person(self.people[i]) for i in ids if i in self.people]


def final_rounds(task: Task, reviews: list[TaskReview]) -> list[TaskReview]:
    """The approved round of each person on a completed task: what was finally delivered. Earlier rounds stay internal."""
    if task.status != "approved":
        return []
    latest: dict = {}
    for r in sorted(reviews, key=lambda r: r.round):
        if r.decision == "approved":
            latest[r.submitted_by] = r
    return list(latest.values())


async def load(user: User, project: Project, subs: list[Subfolder], tasks: list[Task] | None = None) -> Work:
    work = Work(project=project, subs=subs)
    by_id = {s.id: s for s in subs}
    if tasks is None:
        tasks = await Task.find({"subfolder_id": {"$in": list(by_id)}}).sort("-created_at").to_list()
    work.tasks = [t for t in tasks if t.subfolder_id in by_id and can_client_access(user, project, by_id[t.subfolder_id], t)]
    ids = [t.id for t in work.tasks]
    work.people = await load_users(unique(i for t in work.tasks for i in t.assignee_ids) + unique(i for s in subs for i in (*s.head_ids, *s.member_ids)))

    reviews: dict = {}
    for r in await TaskReview.find({"task_id": {"$in": ids}}).to_list():
        reviews.setdefault(r.task_id, []).append(r)
    # Only the moment is taken from the automatic log, never what it says.
    logged = {
        row["_id"]: row["at"]
        for row in await TaskActivity.get_motor_collection()
        .aggregate([{"$match": {"task_id": {"$in": ids}, "kind": "log"}}, {"$group": {"_id": "$task_id", "at": {"$max": "$created_at"}}}])
        .to_list(None)
    }
    for t in work.tasks:
        mine = reviews.get(t.id, [])
        moments = [t.created_at, *(r.created_at for r in mine), *(r.decided_at for r in mine if r.decided_at)]
        if t.id in logged:
            moments.append(logged[t.id])
        work.updated[t.id] = max(as_utc(m) for m in moments)
        if any(
            signoff.side_status(r, "client") == "pending" and r.decision == "pending" and any(a.user_id == user.id for a in signoff.entries(r, "client"))
            for r in mine
        ):
            work.waiting.add(t.id)
        final = final_rounds(t, mine)
        if final:
            when = max(as_utc(r.decided_at or r.created_at) for r in final)
            work.completed[t.id] = when
            work.delivered[t.id] = [(fid, as_utc(r.decided_at or r.created_at)) for r in final for fid in r.file_ids]
    return work


def task_out(work: Work, t: Task) -> ClientTask:
    return ClientTask(
        id=t.id,
        title=t.title,
        subfolder=work.ref(t.subfolder_id),
        assignees=work.persons(t.assignee_ids),
        due_date=t.due_date,
        status=client_status(t),
        updated_at=work.updated[t.id],
        waiting_for_you=t.id in work.waiting,
    )


def counts_of(tasks: list[Task]) -> TaskCounts:
    n = {"pending": 0, "in_progress": 0, "completed": 0}
    for t in tasks:
        n[client_status(t)] += 1
    return TaskCounts(**n, progress=round(100 * n["completed"] / len(tasks)) if tasks else 0)


async def delivered_files(work: Work, tasks: list[Task], limit: int | None = None) -> list[ClientDeliveredFile]:
    """Newest first."""
    rows = sorted(((when, fid, t) for t in tasks for fid, when in work.delivered.get(t.id, [])), key=lambda r: r[0], reverse=True)
    rows = rows[:limit] if limit else rows
    files = {f.id: f for f in await File.find({"_id": {"$in": unique(fid for _, fid, _ in rows)}}).to_list()}
    return [
        ClientDeliveredFile(
            file=FileOut.model_validate(files[fid], from_attributes=True),
            task_id=t.id,
            task_title=t.title,
            subfolder=work.ref(t.subfolder_id),
            delivered_at=when,
        )
        for when, fid, t in rows
        if fid in files
    ]


async def deliverable_files(work: Work, plans: list[DeliverablePlan]) -> list[ClientDeliveredFile]:
    """The current final files of each deliverable."""
    rows = [(i.versions[-1], i, p) for p in plans for i in p.items if i.versions]
    files = {f.id: f for f in await File.find({"_id": {"$in": unique(a for v, _, _ in rows for a in v.file_ids)}}).to_list()}
    return [
        ClientDeliveredFile(
            file=FileOut.model_validate(files[a], from_attributes=True), deliverable_id=i.id, month=p.month, task_title=i.title,
            subfolder=work.ref(p.subfolder_id), delivered_at=as_utc(v.uploaded_at),
        )
        for v, i, p in rows
        for a in v.file_ids
        if a in files
    ]


async def client_delivered_file(user: User, file: File) -> bool:
    """Is this one of the final files of a completed task the client can see? (What lets them preview and download it.)"""
    for review in await TaskReview.find({"file_ids": file.id, "decision": "approved"}).to_list():
        task = await Task.get(review.task_id)
        sub = await Subfolder.get(task.subfolder_id) if task else None
        project = await Project.get(sub.project_id) if sub else None
        if task is None or sub is None or not can_client_access(user, project, sub, task):
            continue
        final = final_rounds(task, await TaskReview.find({"task_id": task.id}).to_list())
        if any(file.id in r.file_ids for r in final):
            return True
    return False


# --- Approvals --------------------------------------------------------------------------------------------------
async def _task_approvals(user: User) -> list[tuple[PydanticObjectId | None, ClientApprovalRow]]:
    """The task submissions this client was asked about and can still see."""
    asked = await TaskReview.find({"approvers": {"$elemMatch": {"user_id": user.id, "type": "client"}}}).to_list()
    if not asked:
        return []
    visible = {s.id: (p, s) for p, subs in await client_projects(user) for s in subs}
    tasks = {
        t.id: t
        for t in await Task.find({"_id": {"$in": unique(r.task_id for r in asked)}}).to_list()
        if t.subfolder_id in visible and can_client_access(user, *visible[t.subfolder_id], t)
    }
    asked = [r for r in asked if r.task_id in tasks]
    rounds = await TaskReview.find({"task_id": {"$in": list(tasks)}}).to_list()
    people = await load_users(unique(i for r in asked for i in (r.submitted_by, *(a.user_id for a in r.approvers))))
    wanted = unique(f for r in asked for f in (*r.file_ids, *(x for a in signoff.entries(r, "client") for x in a.attachment_ids)))
    files = {f.id: f for f in await File.find({"_id": {"$in": wanted}}).to_list()}
    who = lambda uid: person(people[uid]) if uid in people else None  # noqa: E731
    outs = lambda ids: [FileOut.model_validate(files[i], from_attributes=True) for i in ids if i in files]  # noqa: E731

    def state(r: TaskReview) -> str:
        """Where the client side of a round stands."""
        side = signoff.side_status(r, "client")
        return side if side != "pending" else "pending" if r.decision == "pending" else "cancelled"

    rows = []
    for r in asked:
        task = tasks[r.task_id]
        project, sub = visible[task.subfolder_id]
        done = signoff.side_decider(r, "client")
        mine = state(r)

        others = [ClientSigner(who=who(a.user_id), type="head", status=a.status) for a in signoff.entries(r, "head")]
        if signoff.entries(r, "admin"):
            by = signoff.side_decider(r, "admin")
            others.append(ClientSigner(who=who(by.user_id) if by else None, type="admin", status=signoff.side_status(r, "admin")))
        others += [ClientSigner(who=who(a.user_id), type="client", status=a.status) for a in signoff.entries(r, "client") if a.user_id != user.id]

        history = []
        for old in sorted((o for o in asked if o.task_id == r.task_id and o.submitted_by == r.submitted_by and o.round < r.round), key=lambda o: -o.round):
            said = signoff.side_decider(old, "client")
            history.append(
                ClientApprovalVersion(
                    version=signoff.version_of(old, rounds),
                    asked_at=as_utc(old.created_at),
                    status=state(old),
                    note=old.note,
                    note_html=old.note_html,
                    files=outs(old.file_ids),
                    feedback=said.comment if said else None,
                    feedback_files=outs(said.attachment_ids) if said else [],
                    decided_by=who(said.user_id) if said else None,
                    decided_at=as_utc(said.decided_at) if said and said.decided_at else None,
                )
            )

        rows.append(
            (
                sub.id,
                ClientApprovalRow(
                    id=r.id,
                    kind="task",
                    status=mine,
                    title=task.title,
                    project=Ref(id=project.id, name=project.name),
                    subfolder=Ref(id=sub.id, name=sub.name),
                    task_id=task.id,
                    submitted_by=who(r.submitted_by),
                    asked_at=as_utc(r.created_at),
                    approve_by=r.approve_by,
                    version=signoff.version_of(r, rounds),
                    note=r.note,
                    note_html=r.note_html,
                    files=outs(r.file_ids),
                    can_answer=mine == "pending",
                    can_rework=signoff.client_may_rework(r, task, rounds),
                    decided_by=who(done.user_id) if done else None,
                    decided_at=as_utc(done.decided_at) if done and done.decided_at else None,
                    reason=done.comment if done else None,
                    others=others,
                    history=history,
                ),
            )
        )
    return rows


async def _chat_approvals(user: User) -> list[tuple[PydanticObjectId | None, ClientApprovalRow]]:
    """The yes/no questions asked of this client in their chats (8b), each with the subfolder its chat is linked to."""
    linked = {g.id: g.subfolder_id for g in await my_groups(user)}
    items = await list_approvals("all", user)
    visible = {s.id: (p, s) for p, subs in await client_projects(user) for s in subs}
    askers = {a.id: a.created_by for a in await ClientApproval.find({"_id": {"$in": [i.approval.id for i in items]}}).to_list()}
    people = await load_users(unique([*askers.values(), *(i.approval.answered_by.id for i in items if i.approval.answered_by)]))
    who = lambda uid: person(people[uid]) if uid in people else None  # noqa: E731
    rows = []
    for i in items:
        a = i.approval
        sid = linked.get(i.group_id)
        where = visible.get(sid)
        rows.append(
            (
                sid,
                ClientApprovalRow(
                    id=a.id,
                    kind="chat",
                    status=a.status,
                    title=a.question,
                    project=Ref(id=where[0].id, name=where[0].name) if where else None,
                    subfolder=Ref(id=where[1].id, name=where[1].name) if where else None,
                    submitted_by=who(askers.get(a.id)),
                    asked_at=a.created_at,
                    files=a.files,
                    can_answer=a.status == "pending",
                    decided_by=who(a.answered_by.id) if a.answered_by else None,
                    decided_at=a.answered_at,
                    reason=a.reason,
                    group_id=i.group_id,
                    group_name=i.group_name,
                    chat=a,
                ),
            )
        )
    return rows


async def approval_rows(user: User) -> list[tuple[PydanticObjectId | None, ClientApprovalRow]]:
    """Everything this client was asked to approve, newest first, each with its subfolder (None: a chat not linked to one)."""
    rows = await _task_approvals(user) + await _chat_approvals(user)
    rows.sort(key=lambda r: r[1].asked_at, reverse=True)
    return rows


def in_scope(rows, shown: set, unlinked: bool = True) -> list[ClientApprovalRow]:
    """The rows that belong under these subfolders. A chat with no linked subfolder isn't tied to any project."""
    return [row for sid, row in rows if sid in shown or (sid is None and unlinked)]


def subfolder_out(work: Work, sub: Subfolder, waiting: int, plans: list[DeliverablePlan], reqs: list[Requirement]) -> ClientSubfolder:
    tasks = [t for t in work.tasks if t.subfolder_id == sub.id]
    today = today_local().isoformat()
    ahead = [t.due_date for t in tasks if t.due_date and t.due_date >= today and client_status(t) != "completed"]
    moments = [work.updated[t.id] for t in tasks]
    moments += [as_utc(i.updated_at) for p in plans if p.subfolder_id == sub.id for i in p.items]
    moments += [as_utc(r.updated_at) for r in reqs if r.subfolder_id == sub.id]
    return ClientSubfolder(
        id=sub.id,
        project=Ref(id=work.project.id, name=work.project.name),
        name=sub.name,
        heads=[person(work.people[h]) for h in sub.head_ids if h in work.people and work.people[h].is_active],
        counts=counts_of(tasks),
        waiting_approvals=waiting,
        next_deadline=min(ahead) if ahead else None,
        updated_at=max(moments) if moments else None,
    )


async def _plans_and_requirements(work: Work) -> tuple[list[DeliverablePlan], list[Requirement]]:
    ids = [s.id for s in work.subs]
    plans = await DeliverablePlan.find({"subfolder_id": {"$in": ids}}).to_list()
    reqs = await Requirement.find({"project_id": work.project.id, "deleted_at": None, "subfolder_id": {"$in": [None, *ids]}}).sort("-created_at").to_list()
    return plans, reqs


async def subfolder_list(user: User, project: Project, subs: list[Subfolder]) -> list[ClientSubfolder]:
    work = await load(user, project, subs)
    plans, reqs = await _plans_and_requirements(work)
    waiting = [sid for sid, row in await approval_rows(user) if row.status == "pending"]
    return [subfolder_out(work, s, waiting.count(s.id), plans, reqs) for s in work.subs]


async def subfolder_detail(user: User, project: Project, sub: Subfolder) -> ClientSubfolderDetail:
    work = await load(user, project, [sub])
    plans, reqs = await _plans_and_requirements(work)
    approvals = in_scope(await approval_rows(user), {sub.id}, unlinked=False)
    base = subfolder_out(work, sub, sum(1 for i in approvals if i.status == "pending"), plans, reqs)
    return ClientSubfolderDetail(**base.model_dump(), approvals=approvals)


async def task_detail(user: User, project: Project, sub: Subfolder, task: Task) -> ClientTaskDetail:
    work = await load(user, project, [sub], [task])
    reqs = []
    if task.requirement_id:
        r = await Requirement.get(task.requirement_id)
        if r is not None and r.deleted_at is None and r.project_id == project.id:
            siblings = await subfolders_of(project.id)
            shown = {s.id for s in visible_to_client(user, project, siblings)}
            if r.subfolder_id is None or r.subfolder_id in shown:
                reqs = await requirement_outs([r], user, project, siblings)
    return ClientTaskDetail(
        **task_out(work, task).model_dump(),
        project=Ref(id=project.id, name=project.name),
        description=task.description,
        description_html=task.description_html,
        completed_at=work.completed.get(task.id),
        deliverables=await delivered_files(work, [task]),
        requirements=reqs,
        approvals=sorted((row for _, row in await _task_approvals(user) if row.task_id == task.id), key=lambda r: r.asked_at, reverse=True),
    )


# --- Overview ---------------------------------------------------------------------------------------------------
def requirement_counts(reqs: list[Requirement]) -> RequirementCounts:
    out = RequirementCounts()
    for r in reqs:
        setattr(out, r.status, getattr(out, r.status) + 1)
    return out


async def calendar_events(user: User, work: Work, start: str, end: str, only: PydanticObjectId | None = None) -> list[CalendarEvent]:
    """Everything with a date this client may see between two days (inclusive): due dates of visible tasks, deliverables' expected
    dates, "approve by" days of what is waiting for them, and the meetings they are part of. Nothing about the team's days."""
    shown = {s.id for s in work.subs if only is None or s.id == only}
    within = lambda d: d is not None and start <= d <= end  # noqa: E731
    events = [
        CalendarEvent(kind="task", id=str(t.id), title=t.title, date=t.due_date, subfolder=work.ref(t.subfolder_id), done=client_status(t) == "completed")
        for t in work.tasks
        if t.subfolder_id in shown and within(t.due_date)
    ]
    subs = {s.id: s for s in work.subs}
    for plan in await DeliverablePlan.find({"subfolder_id": {"$in": list(shown)}}).to_list():
        events += [
            CalendarEvent(
                kind="deliverable", id=i.id, title=i.title, date=i.expected_date, month=plan.month,
                subfolder=work.ref(plan.subfolder_id), done=is_delivered(i, subs[plan.subfolder_id]),
            )
            for i in plan.items
            if within(i.expected_date)
        ]
    for sid, row in await approval_rows(user):
        if row.status == "pending" and within(row.approve_by) and (sid in shown or (sid is None and only is None)):
            events.append(CalendarEvent(kind="approval", id=str(row.id), title=row.title, date=row.approve_by, subfolder=work.ref(sid) if sid else None))
    if only is None:  # a meeting belongs to no subfolder
        lo = datetime.combine(date.fromisoformat(start), time.min, tzinfo=tz()).astimezone(timezone.utc)
        hi = datetime.combine(date.fromisoformat(end) + timedelta(days=1), time.min, tzinfo=tz()).astimezone(timezone.utc)
        for b in await Booking.find({"$and": [involving(user.id), {"start": {"$gte": lo, "$lt": hi}}]}).sort("+start").to_list():
            events.append(
                CalendarEvent(
                    kind="meeting", id=str(b.id), title=b.title, date=to_local_date(b.start).isoformat(),
                    start=as_utc(b.start), end=as_utc(b.end), meet_url=b.meet_url,
                )
            )
    events.sort(key=lambda e: (e.date, e.start is None, e.start or datetime.max.replace(tzinfo=timezone.utc), e.title.lower()))
    return events


async def coming_up(user: User, work: Work, only: PydanticObjectId | None = None) -> list[ComingUp]:
    """The next calendar items. Past dates and finished work are left out (clients get no "overdue")."""
    today = today_local()
    events = await calendar_events(user, work, today.isoformat(), (today + timedelta(days=365)).isoformat())
    now = datetime.now(timezone.utc)
    ahead = [e for e in events if not e.done and (e.start is None or e.start >= now)]
    return [
        ComingUp(
            kind=e.kind, id=e.id, title=e.title, month=e.month, date=None if e.start else e.date, start=e.start,
            subfolder=e.subfolder, meet_url=e.meet_url,
        )
        for e in ahead[:COMING_UP]
    ]


def activity(work: Work, plans: list[DeliverablePlan], reqs: list[Requirement]) -> list[ClientEvent]:
    """Built from what the client can already see, so nothing internal can get in: tasks added and completed, requirements
    added, and deliverables reaching their last stage."""
    events = []
    for t in work.tasks:
        sub = work.ref(t.subfolder_id)
        events.append(ClientEvent(kind="task_added", title=t.title, subfolder=sub, task_id=t.id, at=as_utc(t.created_at)))
        if t.id in work.completed:
            events.append(ClientEvent(kind="task_completed", title=t.title, subfolder=sub, task_id=t.id, at=work.completed[t.id]))
    shown = {s.id: s for s in work.subs}
    events += [
        ClientEvent(kind="requirement_added", title=r.title, subfolder=work.ref(r.subfolder_id) if r.subfolder_id in shown else None, at=as_utc(r.created_at))
        for r in reqs
    ]
    events += [
        ClientEvent(kind="deliverable_done", title=i.title, subfolder=work.ref(p.subfolder_id), at=as_utc(i.updated_at))
        for p in plans
        for i in p.items
        if i.stage == stages_for(shown[p.subfolder_id], i)[-1].key
    ]
    events.sort(key=lambda e: e.at, reverse=True)
    return events[:ACTIVITY]


async def overview(user: User, project: Project, subs: list[Subfolder], only: PydanticObjectId | None) -> ClientOverview:
    """`only` narrows everything to one subfolder (the filter chips)."""
    if only is not None:
        subs = [s for s in subs if s.id == only]
        if not subs:
            raise NOT_FOUND
    work = await load(user, project, subs)
    plans, reqs = await _plans_and_requirements(work)
    if only is not None:
        reqs = [r for r in reqs if r.subfolder_id == only]

    shown = {s.id for s in subs}
    # A chat with no linked subfolder counts everywhere (but not under one subfolder's chip).
    pending = [(sid, i) for sid, i in await approval_rows(user) if i.status == "pending" and (sid in shown or (sid is None and only is None))]
    waiting = [sid for sid, _ in pending]
    team = unique(uid for s in subs for uid in (*s.head_ids, *s.member_ids))
    month = today_local().strftime("%Y-%m")

    return ClientOverview(
        project=Ref(id=project.id, name=project.name),
        waiting_approvals=len(pending),
        counts=counts_of(work.tasks),
        completed_this_month=sum(1 for when in work.completed.values() if to_local_date(when).strftime("%Y-%m") == month),
        subfolders=[subfolder_out(work, s, waiting.count(s.id), plans, reqs) for s in subs],
        needs_action=sorted((i for _, i in pending), key=lambda i: i.asked_at)[:NEEDS_ACTION],
        recent_deliverables=sorted(
            [*await delivered_files(work, work.tasks, RECENT_FILES), *await deliverable_files(work, plans)], key=lambda d: d.delivered_at, reverse=True
        )[:RECENT_FILES],
        coming_up=await coming_up(user, work),
        requirements=requirement_counts(reqs),
        team=[person(work.people[u]) for u in team if u in work.people and work.people[u].is_active and work.people[u].role != "client"],
        activity=activity(work, plans, reqs),
    )
