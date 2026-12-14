from datetime import date, datetime
from typing import Literal

from beanie import PydanticObjectId
from pydantic import BaseModel, Field, field_validator, model_validator

from app.models.leave_request import LeaveDuration, LeaveStatus, LeaveType
from app.schemas.project import UserBrief


def _iso(value: str) -> str:
    try:
        return date.fromisoformat(value).isoformat()
    except ValueError as exc:
        raise ValueError("Use a date like 2026-11-20") from exc


class LeaveRequestCreate(BaseModel):
    type: LeaveType
    start_date: str
    end_date: str
    duration: LeaveDuration = "full"
    reason: str = Field(min_length=1, max_length=500)
    admin_id: PydanticObjectId | None = None  # one admin (older clients)
    admin_ids: list[PydanticObjectId] = Field(default_factory=list)  # one or more admins; any one of them can decide

    @field_validator("start_date", "end_date")
    @classmethod
    def _dates(cls, v: str) -> str:
        return _iso(v)

    @field_validator("reason")
    @classmethod
    def _reason(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Give a reason")
        return v

    @model_validator(mode="after")
    def _shape(self) -> "LeaveRequestCreate":
        ids = list(dict.fromkeys(self.admin_ids or ([self.admin_id] if self.admin_id else [])))
        if not ids:
            raise ValueError("Pick an admin to send it to")
        self.admin_ids = ids
        if self.end_date < self.start_date:
            raise ValueError("The end date cannot be before the start date")
        if self.duration != "full" and self.start_date != self.end_date:
            raise ValueError("A half day needs the same start and end date")
        return self


class LeaveReject(BaseModel):
    reason: str = Field(min_length=1, max_length=500)

    @field_validator("reason")
    @classmethod
    def _reason(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Give a reason for rejecting")
        return v


class LeaveRequestOut(BaseModel):
    id: PydanticObjectId
    user: UserBrief
    company_id: PydanticObjectId
    company_name: str
    type: LeaveType
    start_date: str
    end_date: str
    duration: LeaveDuration
    reason: str
    admin: UserBrief
    admins: list[UserBrief] = Field(default_factory=list)  # everyone it was sent to
    status: LeaveStatus
    reject_reason: str | None
    created_at: datetime
    decided_at: datetime | None
    decided_by: UserBrief | None
    cancelled_at: datetime | None = None
    cancelled_from: Literal["pending", "approved"] | None = None  # what it was when the employee cancelled it
    decision_seen_at: datetime | None = None  # when the employee was shown the decision popup
    work_start: str | None = None  # the person's hours on the first day: where a half day splits
    work_end: str | None = None


class LeaveApprover(UserBrief):
    """An admin a request can be sent to, with the company they belong to (the picker groups by it)."""

    company_name: str = ""
