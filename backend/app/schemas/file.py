from datetime import datetime
from typing import Literal

from beanie import PydanticObjectId
from pydantic import AnyHttpUrl, BaseModel, Field

from app.models.file import DriveMeta
from app.models.gif import GifEntry


class FileOut(BaseModel):
    id: PydanticObjectId
    owner_id: PydanticObjectId
    name: str
    mime: str
    size: int
    kind: Literal["upload", "link"]
    url: str
    drive: DriveMeta | None = None
    giphy: GifEntry | None = None  # a chat sticker / GIF: its GIPHY id and addresses
    created_at: datetime


class LinkCreate(BaseModel):
    title: str = Field(default="", max_length=200)  # optional: the address is shown instead
    url: AnyHttpUrl
