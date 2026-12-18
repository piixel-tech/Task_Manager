from datetime import date, datetime
from typing import Literal

from beanie import PydanticObjectId
from pydantic import BaseModel, Field, field_validator, model_validator

from app.models.task import Priority, TaskStatus
from app.schemas.app_link import MAX_APP_LINKS, AppLinkIn, AppLinkOut
from app.schemas.file import FileOut
from app.schemas.project import UserBrief

MAX_ASSETS = 20
MAX_ASSIGNEES = 15


def _clean_date(value: str | None) -> str | None:
    if value in (None, ""):
        return None
    try:
        return date.fromisoformat(value).isoformat()
    except ValueError:
        raise ValueError("dates must be YYYY-MM-DD")


class TaskCreate(BaseModel):
    subfolder_id: PydanticObjectId
    title: str = Field(min_length=1, max_length=200)
    description: str  # required: a task without a description is rejected
    html: bool = False  # description is HTML from the rich editor
    from_message_id: PydanticObjectId | None = None  # created from this chat message
    from_requirement_id: PydanticObjectId | None = None  # created from this project requirement: its files and links are shared (referenced), not copied
    assignee_id: PydanticObjectId | None = None  # one person (older clients) ...
    assignee_ids: list[PydanticObjectId] | None = Field(default=None, max_length=MAX_ASSIGNEES)  # ... or several: each works, submits and is reviewed on their own
    start_date: str | None = None
    due_date: str | None = None
    priority: Priority = "medium"
    asset_ids: list[PydanticObjectId] = Field(default_factory=list, max_length=MAX_ASSETS)
    app_links: list[AppLinkIn] = Field(default_factory=list, max_length=MAX_APP_LINKS)  # files from connected apps, saved with the task
    client_visible: bool = False  # "Hide from client" starts on

    @model_validator(mode="after")
    def _someone(self) -> "TaskCreate":
        people = list(dict.fromkeys([*(self.assignee_ids or []), *([self.assignee_id] if self.assignee_id else [])]))
        if not people:
            raise ValueError("pick at least one assignee")
        self.assignee_ids, self.assignee_id = people, people[0]
        return self

    @field_validator("title", "description")
    @classmethod
    def _not_blank(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("must not be empty")
        return v

    @field_validator("start_date", "due_date")
    @classmethod
    def _due(cls, v: str | None) -> str | None:
        return _clean_date(v)


class TaskUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = None
    html: bool = False  # the new description is HTML from the rich editor
    assignee_id: PydanticObjectId | None = None
    assignee_ids: list[PydanticObjectId] | None = Field(default=None, min_length=1, max_length=MAX_ASSIGNEES)  # the whole new list
    start_date: str | None = None  # send "" to clear
    due_date: str | None = None  # send "" to clear
    priority: Priority | None = None
    asset_ids: list[PydanticObjectId] | None = Field(default=None, max_length=MAX_ASSETS)

    @field_validator("title", "description")
    @classmethod
    def _not_blank(cls, v: str | None) -> str | None:
        if v is None:
            return v
        v = v.strip()
        if not v:
            raise ValueError("must not be empty")
        return v

    @field_validator("start_date", "due_date")
    @classmethod
    def _due(cls, v: str | None) -> str | None:
        return _clean_date(v) if v is not None else None


class ProgressSet(BaseModel):
    progress: int = Field(ge=0, le=99, description="0-99. Approval sets 100.")


class TaskSource(BaseModel):
    group_id: PydanticObjectId
    group_name: str
    message_id: PydanticObjectId


class RequirementRef(BaseModel):
    id: PydanticObjectId
    title: str
    project_id: PydanticObjectId


class FrameioLinkOut(BaseModel):  # the first Frame.io video; kept for older screens, `app_links` has them all
    file_id: str
    name: str = ""
    view_url: str = ""


class AssigneeOut(BaseModel):
    """One person on a task and their own part of it."""

    user: UserBrief
    status: TaskStatus
    progress: int = 0
    timer_running: bool = False


class ApprovalBadge(BaseModel):
    """Where a task's sign-off stands: "Waiting for client", "Client rejected" (+ reason)..."""

    kind: Literal["waiting_head", "waiting_admin", "waiting_client", "client_approved", "client_rejected"]
    reason: str | None = None


class TaskOut(BaseModel):
    id: PydanticObjectId
    project_id: PydanticObjectId
    project_name: str
    subfolder_id: PydanticObjectId
    subfolder_name: str
    title: str
    description: str  # HTML when description_html
    description_html: bool = False
    description_text: str = ""
    requirement: "RequirementRef | None" = None  # the project requirement it was made from (only if the viewer can open requirements)
    source: "TaskSource | None" = None  # the chat message it was created from (only if the viewer is in that chat)
    unresolved_changes: int = 0  # open mid-way changes, for the badge on task cards
    frameio: FrameioLinkOut | None = None  # the first Frame.io video it is about
    app_links: list[AppLinkOut] = Field(default_factory=list)  # every linked file, whichever app
    client_changes_open: int = 0  # client change requests from Frame.io still to do
    client_changes_total: int = 0
    assignee: UserBrief | None  # the first assignee
    assignees: list[AssigneeOut] = Field(default_factory=list)  # everyone on it, each with their own status
    assignees_done: int = 0  # how many are approved ("2/3 done")
    assignees_total: int = 1
    my_status: TaskStatus | None = None  # the viewer's own status when they are one of the assignees
    overall_status: TaskStatus | None = None  # the task's own status (Done only when every assignee is approved)
    created_by: UserBrief | None
    start_date: str | None = None
    due_date: str | None
    priority: Priority
    status: TaskStatus
    progress: int
    assets: list[FileOut]
    total_seconds: int  # includes a running session
    timer_running: bool
    timer_started_at: datetime | None
    created_at: datetime
    can_edit: bool  # details, assets, reassign, delete
    can_edit_details: bool = False  # details and assets: also the creator and the assignee
    client_visible: bool = True  # false: hidden from the project's clients
    can_set_client_visibility: bool = False  # whoever may edit the task
    can_work: bool  # progress and timer (the assignee, while the task is open)
    pending_review_id: PydanticObjectId | None = None  # the submission awaiting a decision
    can_review: bool = False  # the viewer may approve / request changes on it
    review_rounds: int = 0
    approval_badges: list[ApprovalBadge] = Field(default_factory=list)
    can_open: bool = True  # on the task (created it, assigned to it or picked to review it): only they can open its details


class TimeLogOut(BaseModel):
    id: PydanticObjectId
    task_id: PydanticObjectId
    user_id: PydanticObjectId
    started_at: datetime
    ended_at: datetime | None
    seconds: int
    running: bool


class TimerResult(BaseModel):
    task: TaskOut
    stopped_task_id: PydanticObjectId | None = None  # another timer that was stopped to start this one


class TimerTask(BaseModel):
    id: PydanticObjectId
    title: str
    subfolder_id: PydanticObjectId
    progress: int = 0
    total_seconds: int  # everything tracked on it, a running session included


class WorkingNow(BaseModel):
    """Someone with a timer running on a task of the subfolder."""

    task_id: PydanticObjectId
    started_at: datetime
    user: UserBrief


class TimerLogEntry(BaseModel):
    """One timer session of a task: from play (or resume) to pause. `ended_at` is empty while it runs."""

    id: PydanticObjectId
    user: UserBrief
    started_at: datetime
    ended_at: datetime | None
    seconds: int  # 0 while running: the screen counts from started_at and server_now
    running: bool


class TimerLogOut(BaseModel):
    server_now: datetime
    total_seconds: int  # every finished session plus the running one, up to server_now
    entries: list[TimerLogEntry]  # newest first


class TimerStart(BaseModel):
    task_id: PydanticObjectId


class TimerCurrent(BaseModel):
    """Where the person's timer is. All times come from the server, so a browser can show the clock but never decides it."""

    server_now: datetime
    state: Literal["running", "paused", "idle"]
    task: TimerTask | None = None  # the running task, or the one that would resume
    started_at: datetime | None = None  # when the running session began
    stopped_task: TimerTask | None = None  # the timer this call closed (Play on another task)


class ReminderRun(BaseModel):
    day: str
    sent: int


class ActiveTimerTask(BaseModel):
    id: PydanticObjectId
    title: str
    description: str  # plain text, shortened for a list row
    due_date: str | None
    priority: Literal["low", "medium", "high", "urgent"]
    status: str
    total_seconds: int  # everything tracked on the task as of `server_now`, the running session included (what the task page shows)
    project_id: PydanticObjectId
    project_name: str
    subfolder_id: PydanticObjectId
    subfolder_name: str


class ActiveTimer(BaseModel):
    """One person with a timer running right now, with the task they are on."""

    user: UserBrief
    company_id: PydanticObjectId | None
    started_at: datetime
    task: ActiveTimerTask


class ActiveCompany(BaseModel):
    id: PydanticObjectId
    name: str


class ActiveTimers(BaseModel):
    """Everyone working right now (admin dashboard). `companies` lists every company so an empty one can still say so."""

    server_now: datetime
    companies: list[ActiveCompany]
    items: list[ActiveTimer]


class FilterProject(BaseModel):
    id: PydanticObjectId
    name: str


class FilterSubfolder(BaseModel):
    id: PydanticObjectId
    name: str
    project_id: PydanticObjectId


class FilterPerson(BaseModel):
    id: PydanticObjectId
    name: str


class MyTaskFilterOptions(BaseModel):
    """What the My Tasks filters can offer: only the projects and subfolders that hold a task assigned to me."""

    projects: list[FilterProject]
    subfolders: list[FilterSubfolder]
    people: list[FilterPerson] = []  # admin only: everyone else who holds a task (the Team tasks "Person" filter)
