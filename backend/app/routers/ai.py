"""AI apps (MCP): a person's own access tokens (/me/ai-tokens, every role), and the admin's switch and access log (/ai)."""
from datetime import datetime, timezone

from beanie import PydanticObjectId
from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.core.deps import get_current_user, require_role
from app.core.timeutil import as_utc
from app.models import McpLog, McpToken, User
from app.schemas.mcp import AiLogPage, AiLogRow, AiSettings, MyAi, TokenCreate, TokenCreated, TokenOut
from app.services import mcp_tokens
from app.services.notify import notify
from app.services.workspace import get_workspace

router = APIRouter(tags=["ai"])


def _out(row: McpToken) -> TokenOut:
    expires = as_utc(row.expires_at) if row.expires_at else None
    return TokenOut(
        id=row.id, name=row.name, hint=row.hint, created_at=as_utc(row.created_at), expires_at=expires,
        last_used_at=as_utc(row.last_used_at) if row.last_used_at else None,
        expired=bool(expires and expires <= datetime.now(timezone.utc)),
    )


@router.get("/me/ai-tokens", response_model=MyAi)
async def my_tokens(user: User = Depends(get_current_user)) -> MyAi:
    rows = await McpToken.find({"user_id": user.id}).sort("-created_at").to_list()
    return MyAi(enabled=await mcp_tokens.allowed_for(user.role), tokens=[_out(r) for r in rows])


@router.post("/me/ai-tokens", response_model=TokenCreated, status_code=status.HTTP_201_CREATED)
async def create_token(body: TokenCreate, user: User = Depends(get_current_user)) -> TokenCreated:
    if not await mcp_tokens.allowed_for(user.role):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "AI apps are turned off. Ask an admin to turn them on.")
    name = body.name.strip()
    if not name:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Give the token a name")
    if await McpToken.find({"user_id": user.id}).count() >= mcp_tokens.MAX_TOKENS:
        raise HTTPException(status.HTTP_409_CONFLICT, f"You already have {mcp_tokens.MAX_TOKENS} tokens. Revoke one first.")
    row, token = await mcp_tokens.create(user, name, None if body.expires == "never" else int(body.expires))
    # In the bell too, so a token someone else made on an open session does not go unnoticed.
    await notify([user.id], type="ai_token_created", title="A new AI access token was created", body=name)
    return TokenCreated(**_out(row).model_dump(), token=token)


@router.delete("/me/ai-tokens/{token_id}", status_code=status.HTTP_204_NO_CONTENT)
async def revoke_token(token_id: PydanticObjectId, user: User = Depends(get_current_user)) -> None:
    row = await McpToken.get(token_id)
    if row is None or row.user_id != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Token not found")
    await row.delete()
    await notify([user.id], type="ai_token_revoked", title="An AI access token was revoked", body=row.name)


@router.get("/ai/settings", response_model=AiSettings)
async def read_settings(_: User = Depends(require_role("admin"))) -> AiSettings:
    on, roles = await mcp_tokens.settings_now()
    return AiSettings(enabled=on, roles=roles)


@router.put("/ai/settings", response_model=AiSettings)
async def save_settings(body: AiSettings, admin: User = Depends(require_role("admin"))) -> AiSettings:
    before_on, before = await mcp_tokens.settings_now()
    ws = await get_workspace()
    roles = {**before, **body.roles}
    await ws.set({"mcp_enabled": body.enabled, "mcp_roles": roles})

    # Tell the people whose AI apps just stopped, or started, working.
    connected = {t.user_id for t in await McpToken.find_all().to_list()}
    people = await User.find({"_id": {"$in": list(connected)}, "is_active": True}).to_list()
    for on_now, title in ((False, "AI apps were turned off for you"), (True, "AI apps were turned on for you")):
        ids = [
            u.id for u in people
            if (body.enabled and roles.get(u.role, False)) is on_now and (before_on and before.get(u.role, False)) is not on_now
        ]
        if ids:
            await notify(ids, type="ai_access_changed", title=title, actor_id=admin.id)
    return AiSettings(enabled=body.enabled, roles=roles)


@router.get("/ai/log", response_model=AiLogPage)
async def access_log(
    limit: int = Query(50, ge=1, le=200), skip: int = Query(0, ge=0), _: User = Depends(require_role("admin"))
) -> AiLogPage:
    rows = await McpLog.find_all().sort("-at").skip(skip).limit(limit).to_list()
    return AiLogPage(
        total=await McpLog.find_all().count(),
        items=[AiLogRow(**{**r.model_dump(exclude={"at"}), "id": r.id}, at=as_utc(r.at)) for r in rows],
    )
