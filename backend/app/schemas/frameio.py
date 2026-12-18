from datetime import datetime

from beanie import PydanticObjectId
from pydantic import BaseModel, Field


class FrameioLinkIn(BaseModel):
    """Either a pasted Frame.io address or the id of a file picked in the browser; the server reads the rest from Frame.io."""

    url: str | None = Field(default=None, max_length=1000)
    file_id: str | None = Field(default=None, max_length=64)


class ChangeReplyOut(BaseModel):
    comment_id: str
    text: str
    author_name: str
    is_team: bool
    created_at: datetime


class ClientChangeOut(BaseModel):
    id: PydanticObjectId
    task_id: PydanticObjectId
    file_id: str = ""
    text: str
    author_name: str
    author_email: str
    timecode: str
    seconds: int | None
    link: str
    file_name: str
    done: bool
    replies: list[ChangeReplyOut]
    created_at: datetime


class ChangeDone(BaseModel):
    done: bool


class BrowseItem(BaseModel):
    id: str
    name: str
    kind: str  # workspace | project | folder | file


class BrowseOut(BaseModel):
    level: str
    items: list[BrowseItem]
