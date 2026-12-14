from datetime import datetime
from typing import Literal

from beanie import PydanticObjectId
from pydantic import BaseModel, Field, field_validator, model_validator

from app.models.requirement import Priority, Status
from app.schemas.file import FileOut
from app.schemas.project import UserBrief

MAX_FILES = 20
MAX_DETAILS = 10_000
MAX_COMMENT = 4_000

Badge = Literal["client", "head", "admin", "member"]


class TaskRef(BaseModel):
    id: PydanticObjectId
    title: str
    status: str | None = None  # clients only: the task's status as clients read it


def _title(v: str) -> str:
    v = " ".join(v.split())
    if not v:
        raise ValueError("must not be empty")
    return v


class RequirementCreate(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    details: str = Field(default="", max_length=MAX_DETAILS)
    details_html: bool = False
    priority: Priority = "normal"
    attachment_ids: list[PydanticObjectId] = Field(default_factory=list, max_length=MAX_FILES)
    subfolder_id: PydanticObjectId | None = None

    clean_title = field_validator("title")(_title)

    @model_validator(mode="after")
    def _something_to_say(self) -> "RequirementCreate":
        self.details = self.details.strip()
        if not self.details and not self.attachment_ids:
            raise ValueError("Write some details or attach a file or link")
        return self


class RequirementUpdate(BaseModel):
    """Only what you send changes. `subfolder_id: null` removes the tag."""

    title: str | None = Field(default=None, min_length=1, max_length=200)
    details: str | None = Field(default=None, max_length=MAX_DETAILS)
    details_html: bool = False  # how to read `details`, when it is sent
    priority: Priority | None = None
    attachment_ids: list[PydanticObjectId] | None = Field(default=None, max_length=MAX_FILES)
    subfolder_id: PydanticObjectId | None = None

    clean_title = field_validator("title")(lambda v: _title(v) if v is not None else v)


class StatusChange(BaseModel):
    status: Status
    reason: str | None = Field(default=None, max_length=1000)

    @model_validator(mode="after")
    def _say_why(self) -> "StatusChange":
        self.reason = (self.reason or "").strip() or None
        if self.status == "not_doing" and not self.reason:
            raise ValueError("Say why this is not being done")
        if self.status != "not_doing":
            self.reason = None
        return self


class CommentCreate(BaseModel):
    text: str = Field(min_length=1, max_length=MAX_COMMENT)

    @field_validator("text")
    @classmethod
    def _something(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("must not be empty")
        return v


class CommentOut(BaseModel):
    id: PydanticObjectId
    author: UserBrief | None
    author_badge: Badge
    text: str
    created_at: datetime


class SubfolderTag(BaseModel):
    id: PydanticObjectId
    name: str


class RequirementOut(BaseModel):
    id: PydanticObjectId
    project_id: PydanticObjectId
    subfolder: SubfolderTag | None
    title: str
    details: str
    details_html: bool = False
    priority: Priority
    status: Status
    not_doing_reason: str | None = None
    attachments: list[FileOut]
    task: TaskRef | None = None  # the newest of `tasks`
    tasks: list[TaskRef] = Field(default_factory=list)  # linked tasks the viewer can open, newest first
    author: UserBrief | None
    author_badge: Badge
    created_at: datetime
    updated_at: datetime
    edited: bool  # has earlier versions
    version_count: int
    comment_count: int = 0
    archived: bool = False
    can_edit: bool  # the author, and admins
    can_delete: bool  # archive: the author, and admins
    can_set_status: bool = False  # admins and the heads of its subfolder
    can_convert: bool = False  # make a task from it: the same people
    can_comment: bool = False
    can_restore: bool = False  # admins, on an archived one


class VersionOut(BaseModel):
    number: int  # 1 = the original
    current: bool
    title: str
    details: str
    details_html: bool = False
    priority: Priority = "normal"
    attachments: list[FileOut]
    subfolder: SubfolderTag | None
    edited_by: UserBrief | None
    edited_at: datetime


class RequirementDetail(RequirementOut):
    versions: list[VersionOut]  # newest first, the current one on top
    comments: list[CommentOut]  # oldest first


class RequirementList(BaseModel):
    total: int  # matching the filters, across all pages
    can_add: bool
    add_general: bool = False  # may add one with no subfolder tag
    add_subfolders: list[PydanticObjectId] = Field(default_factory=list)  # the tags this person may use
    can_see_archived: bool = False
    authors: list[UserBrief] = Field(default_factory=list)  # everyone who added one the viewer can see (the "added by" filter)
    items: list[RequirementOut]  # newest first
