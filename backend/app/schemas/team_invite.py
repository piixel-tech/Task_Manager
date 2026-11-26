from datetime import datetime
from typing import Literal

from beanie import PydanticObjectId
from pydantic import BaseModel, EmailStr, Field, field_validator


class TeamInviteCreate(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    email: EmailStr
    company_id: PydanticObjectId
    role: Literal["admin", "employee"] = "employee"
    title: str = Field(default="", max_length=80)

    @field_validator("name", "title")
    @classmethod
    def _tidy(cls, v: str) -> str:
        return " ".join(v.split())


class TeamInviteOut(BaseModel):
    id: PydanticObjectId
    name: str
    email: str
    role: str
    company_id: PydanticObjectId
    title: str
    status: Literal["invited", "expired"]  # accepted ones are people now; cancelled ones are gone
    expires_at: datetime
    sent_at: datetime
    created_at: datetime


class InviteTokenBody(BaseModel):
    token: str


class InvitePreview(BaseModel):
    valid: bool
    reason: Literal["invalid", "used", "expired"] | None = None
    name: str = ""
    email: str = ""
    company: str = ""
    role: str = ""
    title: str = ""


class InviteAccept(BaseModel):
    token: str
    name: str = Field(min_length=1, max_length=80)
    password: str = Field(min_length=1, max_length=200)

    @field_validator("name")
    @classmethod
    def _tidy(cls, v: str) -> str:
        return " ".join(v.split())
