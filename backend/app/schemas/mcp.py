from datetime import datetime
from typing import Literal

from beanie import PydanticObjectId
from pydantic import BaseModel, Field


class TokenCreate(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    expires: Literal["30", "90", "never"] = "90"


class TokenOut(BaseModel):
    id: PydanticObjectId
    name: str
    hint: str
    created_at: datetime
    expires_at: datetime | None
    last_used_at: datetime | None
    expired: bool


class MyAi(BaseModel):
    enabled: bool  # may this person use AI apps right now
    tokens: list[TokenOut]


class TokenCreated(TokenOut):
    token: str  # shown this once


class AiSettings(BaseModel):
    enabled: bool
    roles: dict[Literal["admin", "employee", "client"], bool]


class AiLogRow(BaseModel):
    id: PydanticObjectId
    user_id: PydanticObjectId
    user_name: str
    role: str
    app: str
    tool: str
    at: datetime


class AiLogPage(BaseModel):
    items: list[AiLogRow]
    total: int
