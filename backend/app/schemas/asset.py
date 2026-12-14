from datetime import datetime
from typing import Literal

from beanie import PydanticObjectId
from pydantic import BaseModel, Field, field_validator

from app.schemas.project import UserBrief

AssetGroup = Literal["video", "image", "audio", "document", "archive", "design", "link", "other"]
MAX_TAGS = 12


def clean_tags(tags: list[str]) -> list[str]:
    """Short, lower-case, no duplicates, no empties."""
    out: list[str] = []
    for t in tags:
        t = " ".join(t.split()).lower()[:30]
        if t and t not in out:
            out.append(t)
    return out[:MAX_TAGS]


class AssetOut(BaseModel):
    id: PydanticObjectId
    project_id: PydanticObjectId
    subfolder_id: PydanticObjectId
    subfolder_name: str
    name: str
    source: Literal["drive", "storage", "link"]
    group: AssetGroup  # video, image, audio, document, archive, design, link, other: the type filter
    mime: str
    size: int
    tags: list[str]
    note: str
    folder: str
    url: str | None  # a link's address
    uploaded_by: UserBrief | None
    created_at: datetime
    can_delete: bool  # the uploader, a head of the subfolder, or an admin
    file_url: str | None  # a short-lived address that opens the file (preview, download); None for a link
    previewable: bool  # shown in the app: images, video, audio and PDFs


class AssetsPage(BaseModel):
    items: list[AssetOut]
    total: int  # matching the search and filters
    count: int  # everything in this place
    used_bytes: int  # storage used by everything in this place
    tags: list[str]  # every tag in use here, for the filter
    uploaders: list[UserBrief]
    can_add: bool
    drive: bool  # new files go to Google Drive (else persistent storage)


class UploadInit(BaseModel):
    subfolder_id: PydanticObjectId
    name: str = Field(min_length=1, max_length=255)
    size: int = Field(ge=0)
    mime: str = Field(default="", max_length=120)
    folder: str = Field(default="", max_length=500)  # the path inside a dropped folder, without the file name
    tags: list[str] = Field(default_factory=list, max_length=MAX_TAGS)
    note: str = Field(default="", max_length=1000)

    @field_validator("tags")
    @classmethod
    def _tags(cls, v: list[str]) -> list[str]:
        return clean_tags(v)


class UploadStarted(BaseModel):
    upload_id: PydanticObjectId
    chunk_size: int
    target: Literal["drive", "storage"]


class UploadProgress(BaseModel):
    received: int
    done: bool
    asset: AssetOut | None = None


class LinkAdd(BaseModel):
    subfolder_id: PydanticObjectId
    url: str = Field(min_length=4, max_length=1000)
    name: str = Field(default="", max_length=255)
    tags: list[str] = Field(default_factory=list, max_length=MAX_TAGS)
    note: str = Field(default="", max_length=1000)

    @field_validator("tags")
    @classmethod
    def _tags(cls, v: list[str]) -> list[str]:
        return clean_tags(v)


class AssetEdit(BaseModel):
    name: str | None = Field(default=None, max_length=255)  # a link's title may be emptied: its site name is shown
    tags: list[str] | None = Field(default=None, max_length=MAX_TAGS)
    note: str | None = Field(default=None, max_length=1000)

    @field_validator("tags")
    @classmethod
    def _tags(cls, v: list[str] | None) -> list[str] | None:
        return clean_tags(v) if v is not None else None
