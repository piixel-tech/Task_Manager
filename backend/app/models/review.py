from datetime import datetime, timezone
from typing import Literal

from beanie import Document, PydanticObjectId
from pydantic import BaseModel, Field
from pymongo import IndexModel

ReviewDecision = Literal["pending", "approved", "changes_requested"]
ReviewRoute = Literal["head", "external"]  # to a head of the subfolder, or straight to an admin and/or the client
ApproverType = Literal["head", "admin", "client"]
ApproverStatus = Literal["pending", "approved", "rejected"]


class ReviewApprover(BaseModel):
    """One person asked to sign a round off. Each type is one "side": any one person of a side answers for it, and the round is
    approved when every side has approved. One rejection sends it back."""

    user_id: PydanticObjectId
    type: ApproverType
    status: ApproverStatus = "pending"
    comment: str | None = None  # the optional note on an approval, or the reason for a rejection
    comment_html: bool = False
    attachment_ids: list[PydanticObjectId] = Field(default_factory=list)
    decided_at: datetime | None = None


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
    approver_id: PydanticObjectId | None = None  # the head picked on the submit form (None on the "external" route)
    route: ReviewRoute = "head"
    approve_by: str | None = None  # YYYY-MM-DD, asked of the client
    # Who signs it off. Empty for a plain head review (`approver_id` alone decides it); filled on the "external" route, and when a
    # head sends an approval on to the client (the head is then listed too, as approved).
    approvers: list[ReviewApprover] = Field(default_factory=list)
    next_reminder_at: datetime | None = None  # while a client's answer is awaited: the next 24 hour reminder
    reminders_sent: int = 0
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
            IndexModel([("approvers.user_id", 1), ("decision", 1)]),  # an admin's inbox and a client's approvals
            IndexModel([("decision", 1), ("next_reminder_at", 1)]),
        ]
