"""Daily tasks: a read-only, spreadsheet-style view of a project's tasks, one row per task. Who sees what: an employee their own tasks,
a head also the tasks in the subfolders they head, an admin everyone's."""
import html
import re
from datetime import date, datetime, time, timedelta, timezone

from beanie import PydanticObjectId
from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel

from app.core.deps import get_current_user
from app.core.permissions import require
from app.core.timeutil import to_local_date, tz
from app.models import Project, Subfolder, Task, TaskReview, User
from app.models.task import Priority, TaskStatus
from app.schemas.project import UserBrief
from app.services.projects import brief, load_users

router = APIRouter(prefix="/daily-tasks", tags=["daily-tasks"])

MAX_ROWS = 2000
DETAILS_CHARS = 400
_TAGS = re.compile(r"<[^>]+>")
_SPACE = re.compile(r"\s+")


class DailyProject(BaseModel):
    id: PydanticObjectId
    name: str


class DailyTaskRow(BaseModel):
    id: PydanticObjectId
    project_id: PydanticObjectId
    project_name: str
    client_names: list[str]  # the project's clients (people), empty when it has none
    date: str  # YYYY-MM-DD (office time): the day the task was created and handed out
    title: str
    details: str  # plain text, shortened
    assignee: UserBrief
    deadline: str | None
    status: TaskStatus
    priority: Priority
    completed_on: str | None  # YYYY-MM-DD: when it was approved (or done without review)


class DailyTasksOut(BaseModel):
    rows: list[DailyTaskRow]
    truncated: bool = False  # more matched than are shown: narrow the dates


def _plain(text: str, is_html: bool) -> str:
    if is_html:
        text = html.unescape(_TAGS.sub(" ", text))
    text = _SPACE.sub(" ", text).strip()
    return text if len(text) <= DETAILS_CHARS else text[: DETAILS_CHARS - 1].rstrip() + "…"


async def _headed(user: User) -> list[Subfolder]:
    return await Subfolder.find({"head_ids": user.id}).to_list()


async def _scope(user: User, project_id: PydanticObjectId | None) -> dict:
    """The Mongo condition for the tasks this person may see in a project (or, with no project, in every project: the "All" tab)."""
    where = {"project_id": project_id} if project_id else {}
    if user.role == "admin":
        return where
    headed = [s.id for s in await _headed(user) if project_id is None or s.project_id == project_id]
    mine = {"assignee_ids": user.id}
    return {**where, "$or": [mine, {"subfolder_id": {"$in": headed}}] if headed else [mine]}


@router.get("/projects", response_model=list[DailyProject])
async def my_projects(user: User = Depends(get_current_user)) -> list[DailyProject]:
    """The projects this person is part of: where they are a member or head of a subfolder, or have a task. Admins: every project."""
    require(user, "daily_tasks.view")
    if user.role == "admin":
        projects = await Project.find_all().to_list()
    else:
        subs = await Subfolder.find({"$or": [{"member_ids": user.id}, {"head_ids": user.id}]}).to_list()
        ids = {s.project_id for s in subs}
        ids |= {r["_id"] for r in await Task.aggregate([{"$match": {"assignee_ids": user.id}}, {"$group": {"_id": "$project_id"}}]).to_list()}
        projects = await Project.find({"_id": {"$in": list(ids)}}).to_list() if ids else []
    return [DailyProject(id=p.id, name=p.name) for p in sorted(projects, key=lambda p: p.name.lower())]


def _day_start(d: date) -> datetime:
    return datetime.combine(d, time.min, tzinfo=tz()).astimezone(timezone.utc)


@router.get("", response_model=DailyTasksOut)
async def daily_tasks(
    project_id: PydanticObjectId | None = None,
    start: date | None = Query(None, alias="from"),
    end: date | None = Query(None, alias="to"),
    assignee_id: PydanticObjectId | None = None,
    task_status: TaskStatus | None = Query(None, alias="status"),
    user: User = Depends(get_current_user),
) -> DailyTasksOut:
    """One project's tasks as rows (without `project_id`: every project the person can see), newest first, for a range of dates (the day each task was created) and optional person and status."""
    require(user, "daily_tasks.view")
    if project_id and await Project.get(project_id) is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Project not found")
    if start and end and end < start:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "The end date cannot be before the start date")
    if project_id and user.role != "admin" and project_id not in {p.id for p in await my_projects(user)}:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Insufficient permissions")

    conditions: list[dict] = [await _scope(user, project_id)]
    span: dict = {}
    if start:
        span["$gte"] = _day_start(start)
    if end:
        span["$lt"] = _day_start(end + timedelta(days=1))
    if span:
        conditions.append({"created_at": span})
    if assignee_id:
        conditions.append({"assignee_ids": assignee_id})
    if task_status:
        conditions.append({"status": task_status})

    tasks = await Task.find({"$and": conditions}).sort("-created_at").limit(MAX_ROWS + 1).to_list()
    truncated = len(tasks) > MAX_ROWS
    tasks = tasks[:MAX_ROWS]

    projects = {p.id: p for p in await Project.find({"_id": {"$in": list({t.project_id for t in tasks})}}).to_list()} if tasks else {}
    people = await load_users([*(t.assignee_id for t in tasks), *(c for p in projects.values() for c in p.client_ids)])
    approved = [t.id for t in tasks if t.status == "approved"]
    done_on: dict[PydanticObjectId, datetime] = {}
    if approved:
        for r in await TaskReview.find({"task_id": {"$in": approved}, "decision": "approved"}).to_list():
            if r.decided_at and (r.task_id not in done_on or r.decided_at > done_on[r.task_id]):
                done_on[r.task_id] = r.decided_at

    rows = [
        DailyTaskRow(
            id=t.id,
            project_id=t.project_id,
            project_name=projects[t.project_id].name if t.project_id in projects else "",
            client_names=[people[c].name for c in (projects[t.project_id].client_ids if t.project_id in projects else []) if c in people],
            date=to_local_date(t.created_at).isoformat(),
            title=t.title,
            details=_plain(t.description, t.description_html),
            assignee=brief(people[t.assignee_id]),
            deadline=t.due_date,
            status=t.status,
            priority=t.priority,
            completed_on=to_local_date(done_on[t.id]).isoformat() if t.id in done_on else None,
        )
        for t in tasks
        if t.assignee_id in people
    ]
    return DailyTasksOut(rows=rows, truncated=truncated)
