from datetime import datetime, timedelta, timezone
from typing import Annotated, Literal

from beanie import Document, Indexed, PydanticObjectId
from pydantic import Field
from pymongo import IndexModel

INVITE_DAYS = 7
InviteState = Literal["pending", "accepted", "cancelled"]


def _in_a_week() -> datetime:
    return datetime.now(timezone.utc) + timedelta(days=INVITE_DAYS)


class TeamInvite(Document):
    """An invitation for someone with any email address to join a company as a team member. Only the hash of the emailed token is
    kept. It stays "pending" until it is accepted or cancelled; a pending one past `expires_at` shows as Expired (resend gives a new link)."""

    email: str  # lower case
    name: str
    role: Literal["admin", "employee"] = "employee"
    company_id: PydanticObjectId
    title: str = ""
    token_hash: Annotated[str, Indexed(unique=True)]
    state: InviteState = "pending"
    created_by: PydanticObjectId
    expires_at: datetime = Field(default_factory=_in_a_week)
    sent_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))  # the last time the email was sent
    accepted_user_id: PydanticObjectId | None = None
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))

    class Settings:
        name = "team_invites"
        indexes = [IndexModel([("email", 1), ("state", 1)])]
