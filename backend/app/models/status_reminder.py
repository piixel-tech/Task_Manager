from datetime import datetime, timezone

from beanie import Document, PydanticObjectId
from pydantic import Field
from pymongo import IndexModel


class StatusReminderSent(Document):
    """One daily-status reminder that has gone out to one person on one day. The unique index is what stops a duplicate, even across
    restarts or two servers: whoever inserts the row first sends it."""

    user_id: PydanticObjectId
    date: str  # YYYY-MM-DD in the workspace timezone
    step: int  # 1, 2 or 3
    sent_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))

    class Settings:
        name = "status_reminders_sent"
        indexes = [IndexModel([("user_id", 1), ("date", 1), ("step", 1)], unique=True), IndexModel([("date", 1)])]
