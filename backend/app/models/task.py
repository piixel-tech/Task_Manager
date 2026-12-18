from datetime import datetime, timezone
from typing import Literal

from beanie import Document, PydanticObjectId
from pydantic import BaseModel, Field, model_validator
from pymongo import IndexModel

from app.models.app_link import AppLink
from app.models.frameio import FrameioLink

TaskStatus = Literal["todo", "in_progress", "submitted", "changes_requested", "approved"]
Priority = Literal["low", "medium", "high", "urgent"]

# Statuses where the assignee is still expected to deliver (timer, progress, reminders).
OPEN_STATUSES = ("todo", "in_progress", "changes_requested")


class Assignment(BaseModel):
    """One assignee's own part of a task that has several assignees: their status, progress and "new" badge.
    Their timer sessions (`TimeLog.user_id`) and submissions (`TaskReview.submitted_by`) are already per person."""

    user_id: PydanticObjectId
    status: TaskStatus = "todo"
    progress: int = 0
    seen: bool = True


def combined_status(statuses: list[str]) -> str:
    """The task's own status when it has several assignees: done only when every one is approved; waiting for review when everyone has
    handed in (or been approved); changes requested while anyone has been sent back; in progress once anyone has started."""
    if not statuses:
        return "todo"
    if all(s == "approved" for s in statuses):
        return "approved"
    if "changes_requested" in statuses:
        return "changes_requested"
    if all(s in ("approved", "submitted") for s in statuses):
        return "submitted"
    if any(s != "todo" for s in statuses):
        return "in_progress"
    return "todo"


class Task(Document):
    subfolder_id: PydanticObjectId
    project_id: PydanticObjectId
    title: str
    description: str  # sanitized HTML when `description_html`
    description_html: bool = False
    source_group_id: PydanticObjectId | None = None  # created from a chat message
    source_message_id: PydanticObjectId | None = None
    requirement_id: PydanticObjectId | None = None  # made from this project requirement (its files are shared, not copied)
    assignee_id: PydanticObjectId  # the first assignee (kept for everything that only knows one person)
    # Everyone assigned, the first one included. Older tasks and single-assignee tasks have exactly one; it is filled in from
    # `assignee_id` when missing, and the startup migration saves it on old documents.
    assignee_ids: list[PydanticObjectId] = Field(default_factory=list)
    # Per-person state, only for a task with more than one assignee (a single assignee's state is the task's own).
    assignments: list[Assignment] = Field(default_factory=list)
    created_by: PydanticObjectId
    start_date: str | None = None  # YYYY-MM-DD, optional
    due_date: str | None = None  # YYYY-MM-DD
    priority: Priority = "medium"
    status: TaskStatus = "todo"
    progress: int = 0  # 0-100; the assignee sets up to 99, approval sets 100
    asset_ids: list[PydanticObjectId] = Field(default_factory=list)
    total_seconds: int = 0  # finished timer sessions; a running one is added on read
    last_reminded_on: str | None = None  # YYYY-MM-DD of the last due-date reminder
    frameio: FrameioLink | None = None  # LEGACY single Frame.io video: moved into app_links at startup (migrate_frameio_links), read-only here
    app_links: list[AppLink] = Field(default_factory=list)  # files in connected apps (Frame.io videos: client change requests land on them)
    assignee_seen: bool = True  # False from a hand-over by someone else until the assignee opens the task
    client_visible: bool = True  # off ("Hide from client"): the project's clients never see it
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))

    def app_link_list(self) -> list[AppLink]:
        """The task's links, with a not-yet-migrated legacy Frame.io video folded in."""
        links = list(self.app_links)
        old = self.frameio
        if old and not any(l.provider == "frameio" and l.external_id == old.file_id for l in links):
            links.insert(0, AppLink(provider="frameio", external_id=old.file_id, name=old.name, view_url=old.view_url, meta={"account_id": old.account_id, "project_id": old.project_id}))
        return links

    def has_link(self, provider: str) -> bool:
        return any(l.provider == provider for l in self.app_link_list())

    @model_validator(mode="after")
    def _everyone_assigned(self) -> "Task":
        if self.assignee_id not in self.assignee_ids:
            self.assignee_ids = [self.assignee_id, *self.assignee_ids]
        return self

    # --- who is on it, and each person's own state ---
    @property
    def multi(self) -> bool:
        return len(self.assignee_ids) > 1

    def target_for(self, user_id: PydanticObjectId) -> PydanticObjectId:
        """The assignee to check a permission against for this person: themselves when they are one of the assignees."""
        return user_id if user_id in self.assignee_ids else self.assignee_id

    def assignment_of(self, user_id: PydanticObjectId) -> Assignment | None:
        return next((a for a in self.assignments if a.user_id == user_id), None)

    def status_of(self, user_id: PydanticObjectId) -> str:
        """This person's status on the task (the task's own when it has one assignee)."""
        a = self.assignment_of(user_id) if self.multi else None
        return a.status if a else self.status

    def progress_of(self, user_id: PydanticObjectId) -> int:
        a = self.assignment_of(user_id) if self.multi else None
        return a.progress if a else self.progress

    def set_state(self, user_id: PydanticObjectId, status: str | None = None, progress: int | None = None) -> None:
        """Change one person's status / progress. For a single assignee that is the task; for several, the task's own status and
        progress are then worked out from everyone's (it is Done only when all are approved). The caller saves the task."""
        if not self.multi:
            if status is not None:
                self.status = status
            if progress is not None:
                self.progress = progress
            return
        a = self.assignment_of(user_id)
        if a is None:
            a = Assignment(user_id=user_id)
            self.assignments.append(a)
        if status is not None:
            a.status = status
        if progress is not None:
            a.progress = progress
        self.recompute()

    def recompute(self) -> None:
        """Task status and progress from the assignees' own (several assignees only)."""
        if not self.multi:
            return
        for uid in self.assignee_ids:  # everyone listed has a record
            if self.assignment_of(uid) is None:
                self.assignments.append(Assignment(user_id=uid))
        mine = [a for a in self.assignments if a.user_id in self.assignee_ids]
        self.status = combined_status([a.status for a in mine])  # type: ignore[assignment]
        self.progress = 100 if self.status == "approved" else int(sum(a.progress for a in mine) / max(1, len(mine)))

    class Settings:
        name = "tasks"
        indexes = [
            IndexModel([("assignee_ids", 1), ("created_at", -1)]),
            IndexModel([("created_by", 1), ("created_at", -1)]),  # "created by me" views and counts
            IndexModel([("subfolder_id", 1)]),
            IndexModel([("project_id", 1)]),
            IndexModel([("assignee_id", 1)]),
            # The task lists filter by one of these and sort newest first: the sort is then read straight off the index.
            IndexModel([("assignee_id", 1), ("created_at", -1)]),
            IndexModel([("subfolder_id", 1), ("created_at", -1)]),
            IndexModel([("project_id", 1), ("created_at", -1)]),
            IndexModel([("created_at", -1)]),  # the admin's unfiltered list
            IndexModel([("assignee_id", 1), ("assignee_seen", 1)]),  # the nav badge
            IndexModel([("status", 1), ("due_date", 1)]),  # reminders and overdue scans
        ]


class TimeLog(Document):
    """One timer session (the "time entry"): open while `running`, closed with `ended_at` and `seconds`. Pause closes it, resume opens a new one."""

    task_id: PydanticObjectId
    user_id: PydanticObjectId
    subfolder_id: PydanticObjectId | None = None  # None on sessions saved before the timer bar existed
    started_at: datetime
    ended_at: datetime | None = None
    seconds: int = 0
    running: bool = True

    class Settings:
        name = "time_logs"
        indexes = [
            IndexModel([("task_id", 1), ("started_at", -1)]),
            IndexModel([("user_id", 1), ("ended_at", -1)]),  # the latest session of a person (what "resume" picks up)
            # A person can only have one running timer at a time.
            IndexModel([("user_id", 1)], unique=True, partialFilterExpression={"running": True}),
            IndexModel([("subfolder_id", 1), ("running", 1)]),  # who is working in a subfolder
            IndexModel([("running", 1)], partialFilterExpression={"running": True}),  # every running timer (live board, dashboard)
        ]
