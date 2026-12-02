from datetime import datetime

from beanie import PydanticObjectId
from pydantic import BaseModel


class MySession(BaseModel):
    """One of my own sign-ins, as Settings > Security shows it."""

    id: PydanticObjectId
    browser: str
    os: str
    device: str  # Desktop / Mobile / Tablet
    ip: str
    location: str  # roughly where the address is; empty when it could not be told
    created_at: datetime  # when I signed in
    last_seen_at: datetime
    ended_at: datetime | None = None
    active: bool
    current: bool  # the device this answer was asked from ("This device")


class MySessions(BaseModel):
    active: list[MySession]
    recent: list[MySession]  # sign-ins that have ended, newest first: the login history


class SignedOut(BaseModel):
    signed_out: int
