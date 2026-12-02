from datetime import datetime, timezone
from typing import Literal

from beanie import Document, PydanticObjectId
from pydantic import BaseModel, Field
from pymongo import IndexModel

ReviewDecision = Literal["pending", "approved", "changes_requested"]


class SubmissionRevision(BaseModel):
    """What a submission said before its submitter edited it (kept so nothing is lost)."""

    at: datetime  # when it was replaced
    note: str
    note_html: bool = False
    file_ids: list[PydanticObjectId] = Field(default_factory=list)
    approver_id: PydanticObjectId | None = None


class TaskReview(Document):
    """One submission round of a task. A task has at most one pending round at a time."""

    task_id: PydanticObjectId
    round: int  # 1, 2, 3... per task
    submitted_by: PydanticObjectId
    approver_id: PydanticObjectId  # the head picked on the submit form
    note: str  # sanitized HTML when `note_html`
    note_html: bool = False
    file_ids: list[PydanticObjectId] = Field(default_factory=list)
    revisions: list[SubmissionRevision] = Field(default_factory=list)  # earlier versions of this round, oldest first (edited while pending)
    edited_at: datetime | None = None  # the submitter last edited the pending submission
    decision: ReviewDecision = "pending"
    no_review: bool = False  # a head/admin completed it directly, nobody reviewed it
    comments: str | None = None  # the reviewer's feedback: sanitized HTML when `comments_html`
    comments_html: bool = False
    comment_file_ids: list[PydanticObjectId] = Field(default_factory=list)  # files and links the reviewer attached to the feedback
    decided_by: PydanticObjectId | None = None  # the approver, or an admin stepping in
    decided_at: datetime | None = None
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    # "Send for re-work": the reviewer reopens an approved round. It then reads as changes requested; `rework_prev` keeps what the approval
    # said, so changing it back to Approved restores it exactly.
    rework: bool = False
    rework_reason: str | None = None
    rework_by: PydanticObjectId | None = None
    rework_at: datetime | None = None
    rework_prev: dict | None = None
    # People who cleared this round from their own list. View-only: the task, the round and its history are untouched.
    inbox_hidden_for: list[PydanticObjectId] = Field(default_factory=list)  # cleared from "To review"
    mine_hidden_for: list[PydanticObjectId] = Field(default_factory=list)  # cleared from "My submissions"

    class Settings:
        name = "task_reviews"
        indexes = [
            IndexModel([("task_id", 1), ("round", 1)], unique=True),
            IndexModel([("approver_id", 1), ("decision", 1)]),
            IndexModel([("submitted_by", 1), ("decision", 1)]),  # "my submissions" and the review view of the task lists
            IndexModel([("decision", 1), ("created_at", -1)]),
        ]
