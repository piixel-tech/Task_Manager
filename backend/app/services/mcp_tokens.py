"""Personal access tokens and the workspace switch for AI apps (MCP)."""
import hashlib
import secrets
from datetime import datetime, timedelta, timezone

from beanie import PydanticObjectId

from app.core.timeutil import as_utc
from app.models import McpToken, User, Workspace

PREFIX = "tm_pat_"
MAX_TOKENS = 20
TOUCH_EVERY = timedelta(minutes=1)
ROLES = ("admin", "employee", "client")


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


async def create(user: User, name: str, days: int | None) -> tuple[McpToken, str]:
    """The record and the token itself, which is never stored and cannot be shown again."""
    token = PREFIX + secrets.token_urlsafe(32)
    row = McpToken(
        user_id=user.id, name=name, token_hash=hash_token(token), hint=token[-4:],
        expires_at=datetime.now(timezone.utc) + timedelta(days=days) if days else None,
    )
    await row.insert()
    return row, token


async def revoke_all(user_id: PydanticObjectId) -> None:
    """Every AI app this person connected stops working (password changed, signed out everywhere, deactivated or deleted)."""
    await McpToken.find({"user_id": user_id}).delete()


async def owner_of(token: str) -> tuple[User, McpToken] | None:
    """The active person a token belongs to, or None. Notes when it was last used."""
    if not token.startswith(PREFIX):
        return None
    row = await McpToken.find_one({"token_hash": hash_token(token)})
    now = datetime.now(timezone.utc)
    if row is None or (row.expires_at and as_utc(row.expires_at) <= now):
        return None
    user = await User.get(row.user_id)
    if user is None or not user.is_active:
        return None
    if row.last_used_at is None or now - as_utc(row.last_used_at) > TOUCH_EVERY:
        await McpToken.find({"_id": row.id}).update({"$set": {"last_used_at": now}})
    return user, row


async def settings_now() -> tuple[bool, dict[str, bool]]:
    """(is AI access on at all, which roles may use it). Off until an admin turns it on."""
    ws = await Workspace.find_one()
    if ws is None:
        return False, {r: True for r in ROLES}
    return ws.mcp_enabled, {r: ws.mcp_roles.get(r, True) for r in ROLES}


async def allowed_for(role: str) -> bool:
    on, roles = await settings_now()
    return on and roles.get(role, False)
