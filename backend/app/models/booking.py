from datetime import datetime, timezone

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


def involving(user_id: PydanticObjectId) -> dict:
    """A query for the meetings a person is part of (see `Booking.involves`)."""
    return {"$or": [{"host_user_id": user_id}, {"booked_by": user_id}, {"attendees.user_id": user_id}]}
