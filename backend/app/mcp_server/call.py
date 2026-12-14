"""How an MCP tool reads data: by asking the app's own GET endpoint, in this process, as the signed-in person.

So every permission check, the client lock-out and the serializers are exactly the app's own. There is no way to do anything but GET, and
the read-only switch is on meanwhile, so nothing is filled in or saved along the way.
"""
from contextvars import ContextVar
from dataclasses import dataclass
from typing import Any

import httpx
from mcp.server.fastmcp.exceptions import ToolError

from app.core.readonly import INTERNAL_USER, READ_ONLY
from app.models import User


@dataclass
class Caller:
    user: User
    app: str  # the token's name and what program is calling, for the access log


CALLER: ContextVar[Caller] = ContextVar("tm_mcp_caller")


def me() -> User:
    return CALLER.get().user


class Refused(ToolError):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


async def get(path: str, **params: Any) -> Any:
    """GET /api/v1<path> as the caller. Raises `Refused` with the app's own message when the answer is no."""
    from app.main import app  # late: main imports this package

    user = me()

    async def as_user(scope, receive, send):
        await app({**scope, INTERNAL_USER: user}, receive, send)

    query = {k: v for k, v in params.items() if v is not None and v != ""}
    switch = READ_ONLY.set(True)
    try:
        transport = httpx.ASGITransport(app=as_user, raise_app_exceptions=False)
        async with httpx.AsyncClient(transport=transport, base_url="http://mcp.internal") as client:
            response = await client.get(f"/api/v1{path}", params=query)
    finally:
        READ_ONLY.reset(switch)
    if response.status_code >= 500:
        raise Refused(response.status_code, "Task Manager could not answer that. Try again.")
    if response.status_code >= 400:
        detail = response.json().get("detail")
        raise Refused(response.status_code, detail if isinstance(detail, str) else "That request is not valid.")
    return response.json()


async def get_if_allowed(path: str, **params: Any) -> Any:
    """As `get`, but None for something this person cannot open (used when looking across many places)."""
    try:
        return await get(path, **params)
    except Refused as no:
        if no.status in (403, 404):
            return None
        raise
