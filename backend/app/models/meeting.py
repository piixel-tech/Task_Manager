from datetime import datetime, timezone
from typing import Literal

from beanie import Document, PydanticObjectId
from pydantic import BaseModel, Field
from pymongo import IndexModel

MeetingStatus = Literal["pending", "suggested", "accepted", "cancelled"]


class MeetingSlot(BaseModel):
    start: datetime
    end: datetime


class MeetingRequest(Document):
    """A client asking a project's heads for a meeting. A head accepts one of the client's times, or suggests others the client can accept."""

    project_id: PydanticObjectId
    client_id: PydanticObjectId
    title: str
    note: str = ""
    slots: list[MeetingSlot]  # the times the client would like
    status: MeetingStatus = "pending"
    suggested_by: PydanticObjectId | None = None
    suggested_slots: list[MeetingSlot] = Field(default_factory=list)
    reply: str = ""  # the head's note with the suggestion
    answered_by: PydanticObjectId | None = None
    booking_id: PydanticObjectId | None = None
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    updated_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))

    class Settings:
        name = "meeting_requests"
        indexes = [IndexModel([("client_id", 1), ("created_at", -1)]), IndexModel([("project_id", 1), ("status", 1)])]
