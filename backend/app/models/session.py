from datetime import datetime, timezone

from beanie import Document, PydanticObjectId
from pydantic import Field
from pymongo import IndexModel


class Session(Document):
    """One sign-in on one device. Revoking it signs that device out."""

    user_id: PydanticObjectId
    user_agent: str = ""
    ip: str = ""
    browser: str = ""  # read from the user agent when they signed in
    os: str = ""
    device: str = ""  # Desktop / Mobile / Tablet
    location: str = ""  # roughly where the address is ("Mumbai, India"); filled in just after the sign-in
    revoked: bool = False
    ended_at: datetime | None = None  # when it was signed out (the record stays: it is the sign-in history)
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    last_seen_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))

    class Settings:
        name = "sessions"
        indexes = [IndexModel([("user_id", 1), ("revoked", 1)])]
