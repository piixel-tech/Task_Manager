from datetime import datetime, timezone
from typing import Literal

from beanie import Document, PydanticObjectId
from pydantic import BaseModel, Field
from pymongo import IndexModel


class Attendee(BaseModel):
    """A guest added to a booking: a teammate, or anyone with an email address."""

    email: str
    name: str = ""
    user_id: PydanticObjectId | None = None


class Booking(Document):
    host_user_id: PydanticObjectId
    booked_by: PydanticObjectId
    start: datetime
    end: datetime
    title: str
    note: str = ""
    attendees: list[Attendee] = Field(default_factory=list)  # invited through Google Calendar, besides the host and the booker
    meet_url: str = ""  # the Google Meet link, filled in by the first connected person's calendar push
    meet_owner_id: PydanticObjectId | None = None  # whose Google event holds the Meet (the others get the link as text)
    remind_sent: bool = False  # the "starts in 10 minutes" notification went out
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))

    def involves(self, user_id: PydanticObjectId) -> bool:
        """Everyone who is part of the meeting: the host, whoever booked it (the organizer) and every guest who is on Task Manager."""
        return user_id in (self.host_user_id, self.booked_by) or any(a.user_id == user_id for a in self.attendees)

    class Settings:
        name = "bookings"
        indexes = [IndexModel([("host_user_id", 1), ("start", 1)]), IndexModel([("booked_by", 1), ("start", 1)]), IndexModel([("attendees.user_id", 1), ("start", 1)])]


class BookingResponse(Document):
    """How one team member answered a booking they were put in: accepted, declined, or suggested another time. One per person."""

    booking_id: PydanticObjectId
    user_id: PydanticObjectId
    response: Literal["accepted", "declined", "suggested"]
    note: str = ""
    suggested_start: datetime | None = None
    suggested_end: datetime | None = None
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))

    class Settings:
        name = "booking_responses"
        indexes = [IndexModel([("booking_id", 1), ("user_id", 1)], unique=True)]


def involving(user_id: PydanticObjectId) -> dict:
    """A query for the meetings a person is part of (see `Booking.involves`)."""
    return {"$or": [{"host_user_id": user_id}, {"booked_by": user_id}, {"attendees.user_id": user_id}]}
