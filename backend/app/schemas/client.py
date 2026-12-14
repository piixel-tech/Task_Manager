from datetime import datetime
from typing import Literal

from beanie import PydanticObjectId
from pydantic import BaseModel, EmailStr, Field, field_validator

from app.schemas.project import UserBrief


def _words(v: str) -> str:
    return " ".join(v.split())


def _name(v: str) -> str:
    v = _words(v)
    if not v:
        raise ValueError("must not be empty")
    return v


class ClientInviteCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    email: EmailStr
    client_company: str = Field(default="", max_length=100)

    _clean_name = field_validator("name")(_name)
    _clean_company = field_validator("client_company")(_words)


class ClientInviteLink(BaseModel):
    """Sent once, when an invitation is made or resent: the token is not stored, so it cannot be shown again."""

    invite_id: PydanticObjectId
    token: str
    name: str
    email: str
    project_name: str
    expires_at: datetime


class ProjectClientRow(BaseModel):
    status: Literal["invited", "active", "removed"]
    invite_id: PydanticObjectId | None  # open invitations
    user_id: PydanticObjectId | None  # people with an account who are or were on the project
    name: str
    email: str
    client_company: str
    invited_by: UserBrief | None
    joined_at: datetime | None
    last_active: datetime | None
    expires_at: datetime | None
    expired: bool


class InviteToken(BaseModel):
    token: str = Field(min_length=1, max_length=200)


class ClientInvitePreview(BaseModel):
    name: str
    email: str
    project_name: str
    invited_by: str | None
    expires_at: datetime
    has_account: bool  # then they log in instead of choosing a password


class ClientAccept(InviteToken):
    name: str = Field(min_length=1, max_length=100)
    password: str = Field(min_length=8, max_length=128)

    _clean_name = field_validator("name")(_name)


class ClientJoined(BaseModel):
    project_id: PydanticObjectId


class ClientProjectRef(BaseModel):
    id: PydanticObjectId
    name: str


class AdminClientRow(BaseModel):
    id: PydanticObjectId
    name: str
    email: str
    avatar_url: str | None
    client_company: str
    is_active: bool
    projects: list[ClientProjectRef]  # the ones they can open now
    last_active: datetime | None
