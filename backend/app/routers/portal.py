from datetime import date, datetime, timezone

from beanie import PydanticObjectId
from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.core.deps import require_role
from app.core.timeutil import as_utc, today_local
from app.models import DeliverablePlan, User
from app.schemas.client_work import CalendarEvent, ClientAnswer, ClientApprovalRow, ClientOverview, ClientRework, ClientSubfolder, ClientSubfolderDetail, ClientTask, ClientTaskDetail
from app.schemas.activity import ActivityCreate, ActivityList, ActivityOut
from app.services import client_changes, client_work, signoff, team_availability
from app.models.requirement import Requirement
from app.routers.approvals import list_approvals
from app.schemas.deliverable import MONTH_RE
from app.schemas.portal import (
    PersonAvailability,
    DeliverablesTotals,
    PortalDeliverables,
    PortalPerson,
    PortalProject,
    PortalSummary,
    ProjectProgress,
    Ref,
)
from app.services.checklist import deliverables_out
from app.services.client_access import client_projects as _projects
from app.services.tasks import check_assets
from app.services.projects import brief, load_users, unique
from app.services.requirements import requirement_outs

router = APIRouter(prefix="/portal", tags=["portal"])
only_clients = require_role("client")

SUMMARY_ITEMS = 3


@router.get("/projects", response_model=list[PortalProject])
async def my_projects(user: User = Depends(only_clients)) -> list[PortalProject]:
    """The projects this client belongs to, with their subfolders and the team they can book meetings with."""
    mine = await _projects(user)
    people = await load_users(uid for _, subs in mine for s in subs for uid in (*s.head_ids, *s.member_ids))
    out = []
    for project, subs in mine:
        heads = {h for s in subs for h in s.head_ids}
        team = unique(uid for s in subs for uid in (*s.head_ids, *s.member_ids))
        out.append(
            PortalProject(
                id=project.id,
                name=project.name,
                company_id=project.company_id,
                subfolders=[Ref(id=s.id, name=s.name) for s in subs],
                team=[
                    PortalPerson(user=brief(people[u]).model_copy(update={"focus_until": None}), is_head=u in heads)
                    for u in team
                    if u in people and people[u].is_active and people[u].role != "client"
                ],
            )
        )
    return out


# --- The work, read-only (CLIENT_SPEC 3-5) --------------------------------------------------------------------------
@router.get("/projects/{project_id}/overview", response_model=ClientOverview)
async def project_overview(
    project_id: PydanticObjectId, subfolder_id: PydanticObjectId | None = None, user: User = Depends(only_clients)
) -> ClientOverview:
    project, subs = await client_work.project_scope(user, project_id)
    return await client_work.overview(user, project, subs, subfolder_id)


@router.get("/projects/{project_id}/subfolders", response_model=list[ClientSubfolder])
async def project_subfolders(project_id: PydanticObjectId, user: User = Depends(only_clients)) -> list[ClientSubfolder]:
    project, subs = await client_work.project_scope(user, project_id)
    return await client_work.subfolder_list(user, project, subs)


@router.get("/subfolders/{subfolder_id}", response_model=ClientSubfolderDetail)
async def one_subfolder(subfolder_id: PydanticObjectId, user: User = Depends(only_clients)) -> ClientSubfolderDetail:
    project, sub = await client_work.subfolder_scope(user, subfolder_id)
    return await client_work.subfolder_detail(user, project, sub)


@router.get("/subfolders/{subfolder_id}/changes", response_model=ActivityList)
async def subfolder_changes(subfolder_id: PydanticObjectId, user: User = Depends(only_clients)) -> ActivityList:
    """The client's own mid-way changes for this subfolder, with the team's replies."""
    _, sub = await client_work.subfolder_scope(user, subfolder_id)
    return await client_changes.list_changes(user, sub)


@router.post("/subfolders/{subfolder_id}/changes", response_model=ActivityOut, status_code=status.HTTP_201_CREATED)
async def post_subfolder_change(subfolder_id: PydanticObjectId, body: ActivityCreate, user: User = Depends(only_clients)) -> ActivityOut:
    """A client asks for a change while work is going on; the subfolder's heads and members are told."""
    _, sub = await client_work.subfolder_scope(user, subfolder_id)
    return await client_changes.post_change(user, sub, body)


@router.get("/projects/{project_id}/tasks", response_model=list[ClientTask])
async def project_tasks(project_id: PydanticObjectId, user: User = Depends(only_clients)) -> list[ClientTask]:
    project, subs = await client_work.project_scope(user, project_id)
    work = await client_work.load(user, project, subs)
    return [client_work.task_out(work, t) for t in work.tasks]


@router.get("/tasks/{task_id}", response_model=ClientTaskDetail)
async def one_task(task_id: PydanticObjectId, user: User = Depends(only_clients)) -> ClientTaskDetail:
    project, sub, task = await client_work.task_scope(user, task_id)
    return await client_work.task_detail(user, project, sub, task)


# --- Approvals (CLIENT_SPEC 6) --------------------------------------------------------------------------------------
@router.get("/approvals", response_model=list[ClientApprovalRow])
async def my_approvals(project_id: PydanticObjectId | None = None, user: User = Depends(only_clients)) -> list[ClientApprovalRow]:
    """Everything this client was asked to approve, newest first. With a project: that project's, plus chats tied to none."""
    if project_id is None:
        return [row for _, row in await client_work.approval_rows(user)]
    _, subs = await client_work.project_scope(user, project_id)
    return client_work.in_scope(await client_work.approval_rows(user), {s.id for s in subs})


@router.post("/approvals/{review_id}/answer", response_model=ClientApprovalRow)
async def answer_task_approval(review_id: PydanticObjectId, body: ClientAnswer, user: User = Depends(only_clients)) -> ClientApprovalRow:
    """Approve or reject a task submission. A chat question is answered with `/chat/approvals/{id}/answer`."""
    await signoff.client_round(user, review_id)  # 404 first: nothing is checked for someone who wasn't asked
    await check_assets(body.file_ids, user)
    await signoff.client_answer(user, review_id, body.decision == "approved", body.comment, list(dict.fromkeys(body.file_ids)))
    return next(row for _, row in await client_work.approval_rows(user) if row.id == review_id)


@router.post("/approvals/{review_id}/rework", response_model=ClientApprovalRow)
async def rework_task_approval(review_id: PydanticObjectId, body: ClientRework, user: User = Depends(only_clients)) -> ClientApprovalRow:
    """Send work this client had approved back for changes."""
    await signoff.client_round(user, review_id)
    await check_assets(body.file_ids, user)
    await signoff.client_rework(user, review_id, body.comment, list(dict.fromkeys(body.file_ids)))
    return next(row for _, row in await client_work.approval_rows(user) if row.id == review_id)


async def _month_outs(user: User, month: str, since: datetime | None = None) -> list[PortalDeliverables]:
    mine = await _projects(user)
    plans = {
        p.subfolder_id: p
        for p in await DeliverablePlan.find(
            {"subfolder_id": {"$in": [s.id for _, subs in mine for s in subs]}, "month": month}
        ).to_list()
    }
    out = []
    for project, subs in mine:
        for sub in subs:
            data = await deliverables_out(sub, month, plans.get(sub.id), user)
            for i in data.items:
                moments = [m for m in (i.delivered_at, i.versions[0].uploaded_at if i.versions else None) if m]
                i.is_new = bool(moments) and (since is None or max(moments) > since)
            if data.total:  # subfolders with nothing planned this month would only be noise
                out.append(
                    PortalDeliverables(
                        project=Ref(id=project.id, name=project.name),
                        subfolder=Ref(id=sub.id, name=sub.name),
                        deliverables=data,
                    )
                )
    return out


@router.get("/deliverables", response_model=list[PortalDeliverables])
async def deliverables(
    month: str | None = None,
    since: datetime | None = None,
    user: User = Depends(only_clients),
) -> list[PortalDeliverables]:
    """Read-only tracker: every subfolder of the client's projects that has deliverables in this month (YYYY-MM). Items delivered or
    given new files after `since` (default: the last visit) are marked new."""
    if since is not None and since.tzinfo is None:
        since = since.replace(tzinfo=timezone.utc)
    return await _month_outs(user, _valid_month(month), since or user.deliverables_seen_at)


@router.post("/deliverables/seen")
async def deliverables_seen(user: User = Depends(only_clients)) -> dict[str, datetime | None]:
    """The client opened Deliverables: remember it, and say when the visit before was (the page marks what is new since then)."""
    previous = user.deliverables_seen_at
    await User.find({"_id": user.id}).update({"$set": {"deliverables_seen_at": datetime.now(timezone.utc)}})
    return {"previous": as_utc(previous) if previous else None}


@router.get("/projects/{project_id}/calendar", response_model=list[CalendarEvent])
async def project_calendar(
    project_id: PydanticObjectId,
    start: date = Query(..., alias="from"),
    end: date = Query(..., alias="to"),
    subfolder_id: PydanticObjectId | None = None,
    user: User = Depends(only_clients),
) -> list[CalendarEvent]:
    """Due dates, deliverable dates, "approve by" days and the client's meetings between two days (inclusive)."""
    if end < start or (end - start).days > 100:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Range must be 0-100 days")
    project, subs = await client_work.project_scope(user, project_id)
    if subfolder_id is not None and subfolder_id not in {s.id for s in subs}:
        raise client_work.NOT_FOUND
    work = await client_work.load(user, project, subs)
    return await client_work.calendar_events(user, work, start.isoformat(), end.isoformat(), subfolder_id)


@router.get("/team-availability", response_model=list[PersonAvailability])
async def team_free_busy(
    start: date = Query(..., alias="from"),
    end: date = Query(..., alias="to"),
    user: User = Depends(only_clients),
) -> list[PersonAvailability]:
    """When the people of this client's visible subfolders can be booked: working hours, "busy" blocks and "unavailable" blocks. Never a
    meeting's title or guests, and never why someone is away. The team's own status and calendar routes stay closed to clients."""
    if end < start or (end - start).days >= team_availability.MAX_DAYS:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, f"Range must be 1-{team_availability.MAX_DAYS} days")
    return await team_availability.team_availability(user, start, end)


def _valid_month(month: str | None) -> str:
    month = month or today_local().strftime("%Y-%m")
    if not MONTH_RE.match(month):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "month must look like 2026-11")
    return month


def _position(d) -> float:
    """How many items' worth of progress a subfolder has: each item counts its place along that subfolder's own stages (0 to 1)."""
    top = len(d.stages) - 1
    return sum(d.stages.index(key) * n for key, n in d.by_stage.items() if key in d.stages) / top if top > 0 else 0.0


@router.get("/summary", response_model=PortalSummary)
async def summary(month: str | None = None, user: User = Depends(only_clients)) -> PortalSummary:
    """Everything the portal home shows: waiting approvals, this month's deliverables, the latest requirements."""
    month = _valid_month(month)
    pending = await list_approvals("pending", user)

    groups = await _month_outs(user, month)
    items = [d.deliverables for d in groups]
    total = sum(d.total for d in items)
    done = sum(d.done for d in items)
    progress = round(100 * sum(_position(d) for d in items) / total) if total else 0

    # Subfolders can have different stages, so the breakdown is by stage name.
    stages: dict[str, int] = {}
    for d in items:
        for key, n in d.by_stage.items():
            name = d.stage_labels.get(key, key)
            stages[name] = stages.get(name, 0) + n
    per_project: dict = {}
    for g in groups:
        row = per_project.setdefault(g.project.id, [g.project.name, 0, 0, 0.0])
        row[1] += g.deliverables.total
        row[2] += g.deliverables.done
        row[3] += _position(g.deliverables)
    project_progress = [
        ProjectProgress(id=pid, name=n, total=t, done=dn, progress=round(100 * pos / t) if t else 0)
        for pid, (n, t, dn, pos) in per_project.items()
    ]

    latest = []
    for project, subs in await _projects(user):
        shown = {"project_id": project.id, "deleted_at": None, "subfolder_id": {"$in": [None, *(s.id for s in subs)]}}  # never a hidden subfolder's
        rows = await Requirement.find(shown).sort([("created_at", -1), ("_id", -1)]).limit(SUMMARY_ITEMS).to_list()
        latest += await requirement_outs(rows, user, project, subs)
    latest.sort(key=lambda r: r.created_at, reverse=True)

    return PortalSummary(
        month=month,
        pending_approvals=len(pending),
        approvals=pending[:SUMMARY_ITEMS],
        deliverables=DeliverablesTotals(total=total, done=done, remaining=total - done, progress=progress),
        latest_requirements=latest[:SUMMARY_ITEMS],
        stages=stages,
        projects=project_progress,
    )
