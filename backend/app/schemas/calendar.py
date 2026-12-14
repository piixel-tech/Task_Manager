import re
from datetime import date, datetime
from typing import Literal

from beanie import PydanticObjectId
from pydantic import BaseModel, Field, field_validator, model_validator

from app.core.timeutil import as_utc
from app.models.daily_status import DayStatus, HalfOfDay


class StatusSet(BaseModel):
    status: Literal["present", "wfh", "half_day", "leave"]  # nobody marks themselves Absent: it is made when a day ends with nothing set
    half: HalfOfDay | None = None  # for a half day: the morning or after lunch (worked out from the time when left out)


HHMM = r"^([01]\d|2[0-3]):[0-5]\d$"


class TimeRange(BaseModel):
    start: str = Field(pattern=HHMM)
    end: str = Field(pattern=HHMM)

    @model_validator(mode="after")
    def _order(self) -> "TimeRange":
        if self.end <= self.start:
            raise ValueError("A time range must end after it starts")
        return self


class DayHours(BaseModel):
    start: str = Field(pattern=HHMM)
    end: str = Field(pattern=HHMM)
    off: bool = False
    # Only for a day worked in several stretches; `start` and `end` are then the first start and the last end.
    slots: list[TimeRange] = Field(default_factory=list, max_length=6)

    @model_validator(mode="after")
    def _order(self) -> "DayHours":
        if self.off:
            self.slots = []
        if self.slots:
            self.slots.sort(key=lambda s: s.start)
            if any(b.start < a.end for a, b in zip(self.slots, self.slots[1:])):
                raise ValueError("Time ranges on a day can't overlap")
            self.start, self.end = self.slots[0].start, self.slots[-1].end
            if len(self.slots) == 1:
                self.slots = []
        if not self.off and self.end <= self.start:
            raise ValueError("A working day must end after it starts")
        return self


class WorkingHours(BaseModel):
    days: list[DayHours]  # Monday first
    custom: bool  # False: these are the workspace's


class WorkingHoursSet(BaseModel):
    days: list[DayHours] | None = Field(default=None, min_length=7, max_length=7)  # None: back to the workspace hours


class PresentSlot(BaseModel):
    """Present for the remaining hours of a WFH / half day: the time slot actually worked."""

    from_time: str = Field(pattern=HHMM)
    to_time: str = Field(pattern=HHMM)

    @model_validator(mode="after")
    def _order(self) -> "PresentSlot":
        if self.to_time <= self.from_time:
            raise ValueError("The end time must be after the start time")
        if slot_minutes(self.from_time, self.to_time) > 12 * 60:
            raise ValueError("A slot can be at most 12 hours")
        return self


def slot_minutes(from_time: str, to_time: str) -> int:
    return (int(to_time[:2]) * 60 + int(to_time[3:])) - (int(from_time[:2]) * 60 + int(from_time[3:]))


class Restriction(BaseModel):
    """Why "Present" (the whole day) is not allowed today, and whether the remaining hours can be marked instead."""

    kind: DayStatus  # what the day already is: wfh, half_day or leave
    source: Literal["status", "request"]  # chosen on the day, or an approved leave / WFH request
    off_half: HalfOfDay | None = None  # the half that is leave / WFH (None = the whole day)
    allow_slot: bool
    message: str


class StatusEditBody(BaseModel):
    """An admin's edit of one person's day."""

    status: DayStatus
    login_time: str | None = Field(default=None, pattern=r"^([01]\d|2[0-3]):[0-5]\d$")  # HH:MM, office time
    half: HalfOfDay | None = None
    note: str | None = Field(default=None, max_length=300)

    @field_validator("note")
    @classmethod
    def _note(cls, v: str | None) -> str | None:
        return (v or "").strip() or None


class AuditRow(BaseModel):
    """One admin correction of a submitted day, for the audit history."""

    user_id: PydanticObjectId
    user_name: str
    date: str
    from_status: DayStatus | None
    to_status: DayStatus
    by: PydanticObjectId
    by_name: str
    at: datetime
    reason: str | None


class StatusEditOut(BaseModel):
    by_name: str
    at: datetime
    from_status: DayStatus | None
    to_status: DayStatus
    from_login_at: datetime | None
    to_login_at: datetime | None
    from_half: HalfOfDay | None
    to_half: HalfOfDay | None
    note: str | None


class StatusOut(BaseModel):
    user_id: PydanticObjectId
    date: str
    status: DayStatus
    set_at: datetime
    login_at: datetime | None = None  # the person's login that day (when they first set the status, or what an admin set)
    half: HalfOfDay | None = None
    edited: bool = False  # an admin changed this day: shown to everyone who sees it
    edited_by_name: str | None = None
    edited_at: datetime | None = None
    edit_note: str | None = None
    late_minutes: int | None = None  # present / half day: minutes after (+) or before (-) the workspace start time
    present_from: str | None = None  # present for the remaining hours: HH:MM office time
    present_to: str | None = None
    present_minutes: int = 0
    edits: list[StatusEditOut] = Field(default_factory=list)  # the full log, admins only
    locked: bool = True  # a submitted day can only be changed by an admin
    approved_leave: bool = False  # leave set by an approved request (shown as an approved holiday)
    work_start: str | None = None  # that person's hours that day: where a half day splits
    work_end: str | None = None

    @field_validator("set_at", "login_at", "edited_at")
    @classmethod
    def _utc(cls, v: datetime | None) -> datetime | None:
        return as_utc(v) if v else None


class MyToday(BaseModel):
    date: str
    status: DayStatus | None
    set_at: datetime | None = None
    half: HalfOfDay | None = None
    present_from: str | None = None
    present_to: str | None = None
    present_minutes: int = 0
    restriction: Restriction | None = None  # set when the day is already WFH / leave / half day
    locked: bool = False  # submitted: only an admin can change it now
    from_request: bool = False  # set by an approved leave / WFH request, so nobody is asked
    work_start: str | None = None  # my hours today
    work_end: str | None = None


class TodayRow(BaseModel):
    """One person on the dashboard's Today overview."""

    user_id: PydanticObjectId
    name: str
    avatar_url: str | None
    company_id: PydanticObjectId | None
    role: str
    title: str = ""  # job title from their profile
    status: DayStatus | None
    set_at: datetime | None = None
    login_at: datetime | None = None
    half: HalfOfDay | None = None
    present_from: str | None = None
    present_to: str | None = None
    present_minutes: int = 0
    late_minutes: int | None = None
    note: str | None = None  # why there is no status: "Weekly off", "Holiday" or "Approved leave"
    edited: bool = False
    work_start: str | None = None  # their hours that day
    work_end: str | None = None
    # Head of at least one subfolder (head is per subfolder, never an account role).
    is_head: bool = False


EMAIL = re.compile(r"^[^@\s<>,;\"']+@[^@\s<>,;\"']+\.[^@\s<>,;\"']+$")


class AttendeeIn(BaseModel):
    """Exactly one of: a teammate (`user_id`) or an email address."""

    user_id: PydanticObjectId | None = None
    email: str | None = Field(default=None, max_length=254)

    @field_validator("email")
    @classmethod
    def _email(cls, v: str | None) -> str | None:
        if v is None:
            return None
        v = v.strip().lower()
        if not EMAIL.match(v):
            raise ValueError("That doesn't look like an email address")
        return v

    @model_validator(mode="after")
    def _one(self):
        if (self.user_id is None) == (self.email is None):
            raise ValueError("Give either a teammate or an email address")
        return self


class AttendeeOut(BaseModel):
    email: str
    name: str = ""
    user_id: PydanticObjectId | None = None


class BookingCreate(BaseModel):
    host_user_id: PydanticObjectId
    start: datetime
    end: datetime
    title: str = Field(min_length=1, max_length=200)
    note: str = Field(default="", max_length=2000)
    attendees: list[AttendeeIn] = Field(default_factory=list, max_length=20)

    @field_validator("start", "end")
    @classmethod
    def _aware(cls, v: datetime) -> datetime:
        if v.tzinfo is None:
            raise ValueError("Datetime must include a timezone offset, e.g. 2026-10-27T10:00:00+05:30")
        return as_utc(v)


class BookingOut(BaseModel):
    id: PydanticObjectId
    host_user_id: PydanticObjectId
    booked_by: PydanticObjectId | None  # None for people who are not in the meeting
    by_client: bool = False  # a client booked it: it is confirmed, the team is not asked to answer
    booked_by_name: str = ""  # the client's name (the team's pickers do not list clients)
    start: datetime
    end: datetime
    title: str
    note: str
    meet_url: str = ""
    attendees: list[AttendeeOut] = Field(default_factory=list)
    created_at: datetime

    @field_validator("start", "end", "created_at")
    @classmethod
    def _utc(cls, v: datetime) -> datetime:
        return as_utc(v)


class BookingRespond(BaseModel):
    response: Literal["accepted", "declined", "suggested"]
    note: str = Field(default="", max_length=300)
    suggested_start: datetime | None = None
    suggested_end: datetime | None = None

    @model_validator(mode="after")
    def _suggestion(self) -> "BookingRespond":
        if self.response == "suggested":
            if not (self.suggested_start and self.suggested_end) or self.suggested_end <= self.suggested_start:
                raise ValueError("Suggest a start and an end")
        else:
            self.suggested_start = self.suggested_end = None
        return self


class BookingResponseOut(BaseModel):
    user_id: PydanticObjectId
    name: str
    response: Literal["accepted", "declined", "suggested"]
    note: str = ""
    suggested_start: datetime | None = None
    suggested_end: datetime | None = None
    created_at: datetime


class Slot(BaseModel):
    start: datetime
    end: datetime


class Availability(BaseModel):
    host_user_id: PydanticObjectId
    date: str
    minutes: int
    slots: list[Slot]
    note: str | None  # why there are no slots, when that is the case
    work_start: str | None = None  # the host's hours that day; None on a day they don't work
    work_end: str | None = None


class DateRange(BaseModel):
    start: date
    end: date
