from datetime import datetime, timezone

from beanie import Document, PydanticObjectId
from pydantic import Field
from pymongo import IndexModel

LOG_DAYS = 90  # how long the AI access log is kept


class McpToken(Document):
    """A personal access token for AI apps. Only its hash is kept; revoking it deletes the record."""

    user_id: PydanticObjectId
    name: str
    token_hash: str
    hint: str  # the last four characters, so a person can tell their tokens apart
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    expires_at: datetime | None = None
    last_used_at: datetime | None = None

    class Settings:
        name = "mcp_tokens"
        indexes = [IndexModel([("token_hash", 1)], unique=True), IndexModel([("user_id", 1), ("created_at", -1)])]


class McpLog(Document):
    """One tool call by an AI app: who, which app, which tool, when."""

    user_id: PydanticObjectId
    user_name: str
    role: str
    app: str
    tool: str
    at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))

    class Settings:
        name = "mcp_access_log"
        indexes = [IndexModel([("at", 1)], expireAfterSeconds=LOG_DAYS * 24 * 3600), IndexModel([("user_id", 1), ("at", -1)])]


CODE_SECONDS = 60  # an authorization code must be exchanged within this long


class OAuthClient(Document):
    """An AI app that registered itself (RFC 7591). Public PKCE client: it has no secret."""

    client_id: str
    name: str
    redirect_uris: list[str]
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))

    class Settings:
        name = "oauth_clients"
        indexes = [IndexModel([("client_id", 1)], unique=True)]


class OAuthCode(Document):
    """A one-time authorization code, kept as a hash. Deleted when used, or by the TTL index once it has expired."""

    code_hash: str
    client_id: str
    user_id: PydanticObjectId
    redirect_uri: str
    code_challenge: str  # PKCE, S256
    scope: str = "read"
    expires_at: datetime

    class Settings:
        name = "oauth_codes"
        indexes = [IndexModel([("code_hash", 1)], unique=True), IndexModel([("expires_at", 1)], expireAfterSeconds=0)]


class OAuthGrant(Document):
    """One connected app for one person (what "Connected apps" lists). Revoking it deletes the record, and with it its tokens.

    Tokens are opaque and kept only as hashes. The previous refresh token's hash is kept so that reusing it is noticed."""

    user_id: PydanticObjectId
    client_id: str
    app_name: str
    scope: str = "read"
    access_hash: str
    access_expires_at: datetime
    refresh_hash: str
    prev_refresh_hash: str | None = None
    refresh_expires_at: datetime
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    last_used_at: datetime | None = None

    class Settings:
        name = "oauth_grants"
        indexes = [
            IndexModel([("access_hash", 1)], unique=True),
            IndexModel([("refresh_hash", 1)], unique=True),
            IndexModel([("prev_refresh_hash", 1)], sparse=True),
            IndexModel([("user_id", 1), ("created_at", -1)]),
            IndexModel([("refresh_expires_at", 1)], expireAfterSeconds=0),
        ]
