from datetime import datetime, timedelta, timezone
from typing import Annotated, Literal

from beanie import Document, Indexed, PydanticObjectId
from pydantic import Field
from pymongo import IndexModel

CLIENT_INVITE_DAYS = 7
ClientStatus = Literal["invited", "active", "removed"]


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _in_a_week() -> datetime:
    return _now() + timedelta(days=CLIENT_INVITE_DAYS)


class ProjectClient(Document):
    """A client's place on a project, kept after they are removed. `Project.client_ids` is the live access list (only the active ones);
    services/clients.py keeps the two in step."""

    project_id: PydanticObjectId
    user_id: PydanticObjectId
    invited_by: PydanticObjectId
    joined_at: datetime = Field(default_factory=_now)
    status: ClientStatus = "active"

    class Settings:
        name = "project_clients"
        indexes = [IndexModel([("project_id", 1), ("user_id", 1)], unique=True), IndexModel([("user_id", 1)])]


class ClientInvite(Document):
    """A link that lets one person (this email) join one project as a client, for 7 days. Only the hash of the token is kept."""

    project_id: PydanticObjectId
    email: str  # lower case
    name: str
    client_company: str = ""
    invited_by: PydanticObjectId
    token_hash: Annotated[str, Indexed(unique=True)]
    expires_at: datetime = Field(default_factory=_in_a_week)
    used_at: datetime | None = None
    revoked: bool = False
    created_at: datetime = Field(default_factory=_now)

    class Settings:
        name = "client_invites"
        indexes = [IndexModel([("project_id", 1), ("email", 1)])]
