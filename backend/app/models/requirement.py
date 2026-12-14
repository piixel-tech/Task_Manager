from datetime import datetime, timezone
from typing import Literal

from beanie import Document, PydanticObjectId
from pydantic import BaseModel, Field
from pymongo import IndexModel


Priority = Literal["low", "normal", "urgent"]
Status = Literal["new", "acknowledged", "in_progress", "done", "not_doing"]


class Comment(BaseModel):
    id: PydanticObjectId = Field(default_factory=PydanticObjectId)
    author_id: PydanticObjectId
    text: str
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))


class Version(BaseModel):
    """An earlier state of a requirement, kept when it was replaced by an edit."""

    title: str
    details: str = ""
    details_html: bool = False
    priority: Priority = "normal"
    attachment_ids: list[PydanticObjectId] = Field(default_factory=list)
    subfolder_id: PydanticObjectId | None = None
    edited_by: PydanticObjectId  # who wrote this version
    edited_at: datetime  # when this version was written


class Requirement(Document):
    """One entry in a project's running record of what the client asked for."""

    project_id: PydanticObjectId
    subfolder_id: PydanticObjectId | None = None  # optional tag
    title: str
    details: str = ""
    details_html: bool = False  # written in the rich editor (older ones are plain text)
    priority: Priority = "normal"
    status: Status = "new"
    not_doing_reason: str | None = None
    comments: list[Comment] = Field(default_factory=list)  # oldest first; the client reads them too
    deleted_at: datetime | None = None  # archived: only admins still see it
    deleted_by: PydanticObjectId | None = None
    attachment_ids: list[PydanticObjectId] = Field(default_factory=list)  # files and links from the file service
    created_by: PydanticObjectId
    history: list[Version] = Field(default_factory=list)  # earlier versions, oldest first
    history_editor: PydanticObjectId | None = None  # who wrote the current version, when it was not the author
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    updated_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))  # when the current version was written

    class Settings:
        name = "requirements"
        indexes = [IndexModel([("project_id", 1), ("created_at", -1)])]
