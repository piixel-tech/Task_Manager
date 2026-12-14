from datetime import date, datetime
from typing import Literal

from beanie import PydanticObjectId
from pydantic import BaseModel, Field, field_validator

from app.models.review import ApproverStatus, ApproverType, ReviewDecision, ReviewRoute
from app.schemas.file import FileOut
from app.schemas.project import UserBrief

MAX_FILES = 20


def _day(value: str | None) -> str | None:
    if value in (None, ""):
        return None
    try:
        return date.fromisoformat(value).isoformat()
    except ValueError:
        raise ValueError("The date must be YYYY-MM-DD")


def _text(value: str | None) -> str | None:
    if value is None:
        return None
    value = value.strip()
    return value or None


class ReviewSubmit(BaseModel):
    note: str  # required: say what was done (HTML from the rich editor when note_html)
    note_html: bool = False
    approver_id: PydanticObjectId | None = None  # the head: required on the "head" route unless mode == "done"
    mode: Literal["review", "done"] = "review"
    file_ids: list[PydanticObjectId] = Field(default_factory=list, max_length=MAX_FILES)
    route: ReviewRoute = "head"
    to_admin: bool = False  # "external" route: an admin must approve
    to_client: bool = False  # "external" route: the client must approve
    client_ids: list[PydanticObjectId] = Field(default_factory=list, max_length=50)  # which clients (empty: all of the project's)
    approve_by: str | None = None

    _by = field_validator("approve_by")(_day)

    @field_validator("note")
    @classmethod
    def _note(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("must not be empty")
        return v


class ReviewEdit(BaseModel):
    """Edit a submission that is still waiting for its review (the same fields as the submit form)."""

    note: str
    note_html: bool = False
    approver_id: PydanticObjectId | None = None  # keep the current approver when missing
    file_ids: list[PydanticObjectId] = Field(default_factory=list, max_length=MAX_FILES)

    @field_validator("note")
    @classmethod
    def _note(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("must not be empty")
        return v


class ApproveBody(BaseModel):
    comments: str | None = None  # optional praise / notes

    @field_validator("comments")
    @classmethod
    def _clean(cls, v: str | None) -> str | None:
        return _text(v)


class SendToClientBody(BaseModel):
    """A head approves and passes the submission on to the client."""

    client_ids: list[PydanticObjectId] = Field(default_factory=list, max_length=50)  # empty: all of the project's clients
    approve_by: str | None = None
    comments: str | None = None  # the head's own note: the client never sees it

    _by = field_validator("approve_by")(_day)

    @field_validator("comments")
    @classmethod
    def _clean(cls, v: str | None) -> str | None:
        return _text(v)


class ChangesBody(BaseModel):
    comments: str  # required: the employee needs to know what to fix (HTML from the rich editor when comments_html)
    comments_html: bool = False
    file_ids: list[PydanticObjectId] = Field(default_factory=list, max_length=MAX_FILES)

    @field_validator("comments")
    @classmethod
    def _comments(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("must not be empty")
        return v


class ReworkBody(BaseModel):
    reason: str  # required: the assignee needs to know why

    @field_validator("reason")
    @classmethod
    def _reason(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Say why it needs re-work")
        return v[:2000]


class ApproverOut(BaseModel):
    user: UserBrief | None
    type: ApproverType
    status: ApproverStatus
    comment: str | None = None
    comment_html: bool = False
    decided_at: datetime | None = None


class ClientChoice(BaseModel):
    id: PydanticObjectId
    name: str
    avatar_url: str | None = None
    client_company: str | None = None


class PreviousTargets(BaseModel):
    """Who the last sent-back round went to, so a resubmission goes to the same people."""

    route: ReviewRoute
    approver_id: PydanticObjectId | None = None
    to_admin: bool = False
    client_ids: list[PydanticObjectId] = Field(default_factory=list)


class ReviewOut(BaseModel):
    id: PydanticObjectId
    task_id: PydanticObjectId
    task_title: str
    project_id: PydanticObjectId | None
    project_name: str
    subfolder_name: str
    round: int
    submitted_by: UserBrief | None
    approver: UserBrief | None
    note: str
    note_html: bool = False
    files: list[FileOut]
    decision: ReviewDecision
    no_review: bool = False
    comments: str | None
    comments_html: bool = False
    comment_files: list[FileOut] = Field(default_factory=list)
    decided_by: UserBrief | None
    decided_at: datetime | None
    created_at: datetime
    edited_at: datetime | None = None  # the submitter edited it while it waited
    revision_count: int = 0  # how many earlier versions are kept
    can_decide: bool  # pending, and the viewer is the picked reviewer
    rework: bool = False  # the reviewer reopened this approved round
    rework_reason: str | None = None
    rework_at: datetime | None = None
    can_rework: bool = False  # approved, and the viewer is its reviewer (not the assignee): they may send it back
    can_undo_rework: bool = False  # sent back, with no new submission yet: the reviewer may change it back to Approved
    hidden_in_mine: bool = False  # the viewer cleared this from their "My submissions" list
    route: ReviewRoute = "head"
    version: int = 1  # v1, v2... of this person's work on the task
    approve_by: str | None = None
    approvers: list[ApproverOut] = Field(default_factory=list)  # empty for a plain head review
    waiting_for: list[ApproverType] = Field(default_factory=list)  # while pending: whose answer is missing
    can_send_to_client: bool = False  # the picked head, and the project has clients who can see this task


class HideBody(BaseModel):
    scope: Literal["inbox", "mine"]  # which of the viewer's lists to clear it from
