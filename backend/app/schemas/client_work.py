"""What a client is sent about the work in their project (CLIENT_SPEC 3-5).

These are their own shapes on purpose: a field is here because a client may see it. Nothing about timers, time spent,
checklists, mid-way changes, internal reviews or comments, emails or phones can leak by being added to a team schema.
"""
from datetime import datetime
from typing import Literal

from beanie import PydanticObjectId
from pydantic import BaseModel, Field, field_validator, model_validator

from app.schemas.chat import ApprovalOut
from app.schemas.file import FileOut
from app.schemas.portal import Ref
from app.schemas.requirement import RequirementOut

ClientStatus = Literal["pending", "in_progress", "completed"]


class ClientPerson(BaseModel):
    """Name and photo only."""

    id: PydanticObjectId
    name: str
    avatar_url: str | None = None


ClientAnswerState = Literal["pending", "approved", "rejected", "cancelled"]


class ClientSigner(BaseModel):
    """Someone else on the same approval, and where they are. Never their comments."""

    who: ClientPerson | None  # None: an admin side that nobody has answered yet
    type: Literal["head", "admin", "client"]
    status: Literal["pending", "approved", "rejected"]


class ClientApprovalVersion(BaseModel):
    """An earlier version this client was asked about, with what the client side said."""

    version: int
    asked_at: datetime
    status: ClientAnswerState  # "cancelled": the team took it back before the client side answered
    note: str
    note_html: bool = False
    files: list[FileOut]
    feedback: str | None = None
    feedback_files: list[FileOut] = Field(default_factory=list)
    decided_by: ClientPerson | None = None
    decided_at: datetime | None = None


class ClientApprovalRow(BaseModel):
    """One thing the client is (or was) asked to approve: a task submission, or a yes/no question asked in a chat."""

    id: PydanticObjectId
    kind: Literal["task", "chat"]
    status: ClientAnswerState
    title: str
    project: Ref | None = None
    subfolder: Ref | None = None
    task_id: PydanticObjectId | None = None
    submitted_by: ClientPerson | None = None
    asked_at: datetime
    approve_by: str | None = None
    version: int | None = None
    note: str = ""
    note_html: bool = False
    files: list[FileOut]
    can_answer: bool = False
    can_rework: bool = False  # approved, and can still be sent back
    decided_by: ClientPerson | None = None
    decided_at: datetime | None = None
    reason: str | None = None  # the client side's own comment or reason
    others: list[ClientSigner] = Field(default_factory=list)
    history: list[ClientApprovalVersion] = Field(default_factory=list)  # newest first
    group_id: PydanticObjectId | None = None  # a chat question: where it was asked
    group_name: str = ""
    chat: ApprovalOut | None = None  # a chat question: the card (its own button labels)


class ClientRework(BaseModel):
    comment: str = Field(max_length=2000)
    file_ids: list[PydanticObjectId] = Field(default_factory=list, max_length=10)

    @field_validator("comment")
    @classmethod
    def _comment(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Say what needs rework")
        return v


class ClientAnswer(BaseModel):
    decision: Literal["approved", "rejected"]
    comment: str | None = Field(default=None, max_length=2000)  # required when rejecting
    file_ids: list[PydanticObjectId] = Field(default_factory=list, max_length=10)

    @model_validator(mode="after")
    def _reason(self) -> "ClientAnswer":
        self.comment = (self.comment or "").strip() or None
        if self.decision == "rejected" and not self.comment:
            raise ValueError("Say what needs rework")
        if self.decision == "approved":
            self.file_ids = []
        return self


class ClientTask(BaseModel):
    id: PydanticObjectId
    title: str
    subfolder: Ref
    assignees: list[ClientPerson]
    due_date: str | None
    status: ClientStatus
    updated_at: datetime
    waiting_for_you: bool = False  # an approval of it is waiting for this client


class ClientDeliveredFile(BaseModel):
    """A file from the work that was finally approved."""

    file: FileOut
    task_id: PydanticObjectId | None = None  # from a completed task, or ...
    task_title: str = ""
    deliverable_id: str | None = None  # ... a final file of a deliverable (`task_title` is then its name)
    month: str | None = None
    subfolder: Ref
    delivered_at: datetime


class ClientTaskDetail(ClientTask):
    project: Ref
    description: str
    description_html: bool
    completed_at: datetime | None
    deliverables: list[ClientDeliveredFile]
    requirements: list[RequirementOut]
    approvals: list[ClientApprovalRow] = Field(default_factory=list)  # what this client was asked about it, newest first


class TaskCounts(BaseModel):
    pending: int = 0
    in_progress: int = 0
    completed: int = 0
    progress: int = 0  # % of the tasks completed


class ClientSubfolder(BaseModel):
    id: PydanticObjectId
    project: Ref
    name: str
    heads: list[ClientPerson]
    counts: TaskCounts
    waiting_approvals: int
    next_deadline: str | None  # the nearest due date still ahead
    updated_at: datetime | None


class ClientSubfolderDetail(ClientSubfolder):
    approvals: list[ClientApprovalRow]  # asked of this client about this subfolder, newest first


class CalendarEvent(BaseModel):
    kind: Literal["task", "deliverable", "approval", "meeting"]
    id: str
    title: str
    date: str  # YYYY-MM-DD (office time)
    start: datetime | None = None  # meetings
    end: datetime | None = None
    subfolder: Ref | None = None
    done: bool = False  # a completed task or a delivered item
    meet_url: str = ""
    month: str | None = None  # deliverables: the tracker month it lives in


class ComingUp(BaseModel):
    kind: Literal["task", "meeting", "deliverable", "approval"]
    id: str
    month: str | None = None
    title: str
    date: str | None = None  # a task's due date (YYYY-MM-DD)
    start: datetime | None = None  # a meeting's start
    subfolder: Ref | None = None
    meet_url: str = ""


class RequirementCounts(BaseModel):
    """The client's requirements by status."""

    new: int = 0
    acknowledged: int = 0
    in_progress: int = 0
    done: int = 0
    not_doing: int = 0


class ClientEvent(BaseModel):
    kind: Literal["task_added", "task_completed", "requirement_added", "deliverable_done"]
    title: str
    subfolder: Ref | None = None
    task_id: PydanticObjectId | None = None
    at: datetime


class ClientOverview(BaseModel):
    project: Ref
    waiting_approvals: int
    counts: TaskCounts
    completed_this_month: int
    subfolders: list[ClientSubfolder]
    needs_action: list[ClientApprovalRow]  # the oldest few still waiting
    recent_deliverables: list[ClientDeliveredFile]
    coming_up: list[ComingUp]
    requirements: RequirementCounts
    team: list[ClientPerson]
    activity: list[ClientEvent]
