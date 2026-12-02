from datetime import datetime
from typing import Literal

from beanie import PydanticObjectId
from pydantic import BaseModel, Field, field_validator

from app.models.review import ReviewDecision
from app.schemas.file import FileOut
from app.schemas.project import UserBrief

MAX_FILES = 20


def _text(value: str | None) -> str | None:
    if value is None:
        return None
    value = value.strip()
    return value or None


class ReviewSubmit(BaseModel):
    note: str  # required: say what was done (HTML from the rich editor when note_html)
    note_html: bool = False
    approver_id: PydanticObjectId | None = None  # required unless mode == "done"
    mode: Literal["review", "done"] = "review"
    file_ids: list[PydanticObjectId] = Field(default_factory=list, max_length=MAX_FILES)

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


class HideBody(BaseModel):
    scope: Literal["inbox", "mine"]  # which of the viewer's lists to clear it from
