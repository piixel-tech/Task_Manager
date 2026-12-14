from datetime import datetime, timezone
from typing import Literal

from beanie import Document, PydanticObjectId
from pydantic import BaseModel, Field
from pymongo import IndexModel

DayStatus = Literal["present", "wfh", "half_day", "leave", "absent"]  # absent: nothing was set on a working day (made automatically at the day's end)
HalfOfDay = Literal["first", "second"]  # which half of a half day the person worked: the morning, or after lunch


class StatusEdit(BaseModel):
    """One admin edit of a person's day. Kept forever: the original status and login time are never lost."""

    by: PydanticObjectId
    at: datetime
    from_status: DayStatus | None = None  # None when the admin created the day
    to_status: DayStatus
    from_login_at: datetime | None = None
    to_login_at: datetime | None = None
    from_half: HalfOfDay | None = None
    to_half: HalfOfDay | None = None
    note: str | None = None


class DailyStatus(Document):
    user_id: PydanticObjectId
    date: str  # YYYY-MM-DD in the office timezone
    status: DayStatus
    set_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))  # the latest change
    first_set_at: datetime | None = None  # when the day's status was first set = the person's "login" time (monthly report)
    half: HalfOfDay | None = None  # only for a half day
    # "Present for the remaining hours" on a WFH / half-day: recorded beside the status, never instead of it. HH:MM, office time.
    present_from: str | None = None
    present_to: str | None = None
    present_minutes: int = 0  # worked out from the two times
    edits: list[StatusEdit] = Field(default_factory=list)  # admin edits, oldest first; the last one is "edited by admin"
    # "request": made from an approved leave / WFH request, and removed with it. Cleared as soon as the person or an admin sets the day.
    source: Literal["request"] | None = None
    request_id: PydanticObjectId | None = None

    class Settings:
        name = "daily_status"
        indexes = [IndexModel([("user_id", 1), ("date", 1)], unique=True), IndexModel([("date", 1)])]  # a day's overview across everyone
