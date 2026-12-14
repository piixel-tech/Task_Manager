from datetime import datetime, timedelta

from beanie import PydanticObjectId
from pydantic import BaseModel, Field, field_validator, model_validator

from app.core.timeutil import as_utc
from app.schemas.client_work import ClientPerson, Ref

MAX_SLOTS = 5


class SlotIn(BaseModel):
    start: datetime
    end: datetime

    @field_validator("start", "end")
    @classmethod
    def _aware(cls, v: datetime) -> datetime:
        if v.tzinfo is None:
            raise ValueError("Datetime must include a timezone offset")
        return as_utc(v)

    @model_validator(mode="after")
    def _length(self) -> "SlotIn":
        if not timedelta(minutes=15) <= self.end - self.start <= timedelta(hours=8):
            raise ValueError("A meeting must be between 15 minutes and 8 hours")
        return self


class MeetingRequestCreate(BaseModel):
    project_id: PydanticObjectId
    title: str = Field(min_length=1, max_length=200)
    note: str = Field(default="", max_length=2000)
    slots: list[SlotIn] = Field(min_length=1, max_length=MAX_SLOTS)

    @field_validator("title")
    @classmethod
    def _title(cls, v: str) -> str:
        v = " ".join(v.split())
        if not v:
            raise ValueError("must not be empty")
        return v


class SuggestBody(BaseModel):
    slots: list[SlotIn] = Field(min_length=1, max_length=MAX_SLOTS)
    note: str = Field(default="", max_length=1000)


class AcceptBody(BaseModel):
    start: datetime  # the start of the offered time being taken

    @field_validator("start")
    @classmethod
    def _aware(cls, v: datetime) -> datetime:
        if v.tzinfo is None:
            raise ValueError("Datetime must include a timezone offset")
        return as_utc(v)


class SlotOut(BaseModel):
    start: datetime
    end: datetime


class MeetingRequestOut(BaseModel):
    id: PydanticObjectId
    project: Ref
    client: ClientPerson
    client_company: str = ""
    title: str
    note: str
    slots: list[SlotOut]
    status: str
    suggested_by: ClientPerson | None = None
    suggested_slots: list[SlotOut] = Field(default_factory=list)
    reply: str = ""
    answered_by: ClientPerson | None = None
    meeting: SlotOut | None = None  # the booked time, once accepted
    meet_url: str = ""
    created_at: datetime
    can_accept: bool = False
    can_suggest: bool = False
    can_cancel: bool = False
