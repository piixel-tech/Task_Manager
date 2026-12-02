from datetime import datetime, timezone
from typing import Literal

from beanie import Document, PydanticObjectId
from pydantic import Field
from pymongo import IndexModel

AssetSource = Literal["drive", "storage", "link"]  # where the bytes are: the uploader's Google Drive, our persistent storage, or nowhere (a link)


class Asset(Document):
    """One item in a subfolder's Assets Dump: raw material that may be needed later (old footage, shoot files, brand files, references).
    Separate from requirements and deliverables. The database keeps facts about it; the bytes live in Google Drive or persistent storage."""

    project_id: PydanticObjectId
    subfolder_id: PydanticObjectId
    name: str
    source: AssetSource
    group: str = "other"  # video / image / audio / document / archive / design / link / other, for the Type filter
    mime: str = ""
    size: int = 0
    tags: list[str] = Field(default_factory=list)
    note: str = ""
    folder: str = ""  # the folder it came from when a whole folder was dropped ("Shoot/Day 1")
    uploaded_by: PydanticObjectId
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    # source == "storage": the stored file (a File record whose bytes are in persistent storage)
    file_id: PydanticObjectId | None = None
    # source == "drive": the Drive file, which lives in the uploader's Drive (their connection is what reads it back)
    drive_file_id: str | None = None
    drive_link: str | None = None
    # source == "link": the address
    url: str | None = None

    class Settings:
        name = "assets"
        indexes = [
            IndexModel([("subfolder_id", 1), ("created_at", -1)]),
            IndexModel([("project_id", 1), ("created_at", -1)]),
            IndexModel([("uploaded_by", 1)]),
            IndexModel([("tags", 1)]),
        ]


class AssetUpload(Document):
    """A big upload in progress: the browser sends the file in pieces; this remembers how far it got. Dropped after a few days."""

    user_id: PydanticObjectId
    project_id: PydanticObjectId
    subfolder_id: PydanticObjectId
    name: str
    mime: str = ""
    size: int
    folder: str = ""
    tags: list[str] = Field(default_factory=list)
    note: str = ""
    target: Literal["drive", "storage"]
    received: int = 0
    session_url: str | None = None  # drive: the open upload session
    temp_path: str | None = None  # storage: the pieces so far
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))

    class Settings:
        name = "asset_uploads"
        indexes = [IndexModel([("created_at", 1)], expireAfterSeconds=3 * 24 * 3600)]
