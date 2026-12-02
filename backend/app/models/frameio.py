from datetime import datetime, timezone

from beanie import Document, PydanticObjectId
from pydantic import BaseModel, Field
from pymongo import IndexModel


def _now() -> datetime:
    return datetime.now(timezone.utc)


class FrameioLink(BaseModel):
    """The Frame.io video a task is about. Only facts the server read from Frame.io itself are kept."""

    file_id: str
    account_id: str
    name: str = ""
    view_url: str = ""
    project_id: str = ""


class ChangeReply(BaseModel):
    comment_id: str
    text: str
    author_name: str = ""
    author_email: str = ""
    is_team: bool = False  # written by one of our own people (shown, never makes an item of its own)
    created_at: datetime = Field(default_factory=_now)


class ClientChange(Document):
    """One change a client asked for in a Frame.io comment, shown as a checklist item on the linked task."""

    task_id: PydanticObjectId
    comment_id: str
    file_id: str
    file_name: str = ""
    text: str
    author_name: str = ""
    author_email: str = ""
    timecode: str = ""  # hh:mm:ss, empty for a comment that isn't on a moment of the video
    seconds: int | None = None
    link: str = ""  # opens the video at that moment
    done: bool = False
    replies: list[ChangeReply] = Field(default_factory=list)
    created_at: datetime = Field(default_factory=_now)
    updated_at: datetime | None = None

    class Settings:
        name = "client_changes"
        indexes = [
            IndexModel([("task_id", 1), ("comment_id", 1)], unique=True),
            IndexModel([("comment_id", 1)]),
            IndexModel([("replies.comment_id", 1)]),
        ]


class FrameioEvent(Document):
    """A webhook delivery already handled, so Frame.io's retries and double deliveries do nothing twice. Forgotten after a day."""

    key: str
    created_at: datetime = Field(default_factory=_now)

    class Settings:
        name = "frameio_events"
        indexes = [
            IndexModel([("key", 1)], unique=True),
            IndexModel([("created_at", 1)], expireAfterSeconds=24 * 3600),
        ]
