"""AI apps connect here (MCP_SPEC.md): `/mcp`, Streamable HTTP, read only, signed in with a personal access token."""
import json
import time
from collections import defaultdict, deque
from contextlib import asynccontextmanager
from typing import Any

from mcp.server.fastmcp import FastMCP
from mcp.server.fastmcp.exceptions import ToolError
from mcp.server.streamable_http_manager import StreamableHTTPSessionManager
from mcp.server.transport_security import TransportSecuritySettings
from mcp.types import ToolAnnotations

from app.mcp_server.call import CALLER, Caller
from app.mcp_server.tools import TOOLS
from app.models import McpLog
from app.services import mcp_tokens

CALLS_PER_MINUTE = 60
_CALLER_KEY = "tm.mcp_caller"
_calls: dict[str, deque] = defaultdict(deque)  # user id -> when their recent calls were (one server process)
_ROLES = {fn.__name__: roles for roles, fn in TOOLS}


def _too_many(user_id: str) -> bool:
    now, recent = time.monotonic(), _calls[user_id]
    while recent and now - recent[0] >= 60:
        recent.popleft()
    if len(recent) >= CALLS_PER_MINUTE:
        return True
    recent.append(now)
    return False


class TaskManagerServer(FastMCP):
    """FastMCP, showing each person only their role's tools, and logging and limiting every call."""

    def _caller(self) -> Caller:
        return self._mcp_server.request_context.request.scope[_CALLER_KEY]

    async def list_tools(self):
        role = self._caller().user.role
        return [t for t in await super().list_tools() if role in _ROLES[t.name]]

    async def call_tool(self, name: str, arguments: dict[str, Any]):
        caller = self._caller()
        user = caller.user
        if user.role not in _ROLES.get(name, ()):
            raise ToolError(f"Unknown tool: {name}")
        if _too_many(str(user.id)):
            raise ToolError(f"Too many calls. The limit is {CALLS_PER_MINUTE} a minute; wait a moment and try again.")
        await McpLog(user_id=user.id, user_name=user.name, role=user.role, app=caller.app, tool=name).insert()
        token = CALLER.set(caller)
        try:
            return await super().call_tool(name, arguments)
        finally:
            CALLER.reset(token)


server = TaskManagerServer(
    "Task Manager",
    instructions=(
        "Read-only access to the signed-in person's Task Manager: projects, tasks, approvals, deliverables, requirements, calendar, "
        "chats and notifications, plus time and attendance for the team. You see only what they see and cannot change anything. "
        "Start with whoami for their role and today's date. Lists are paged: pass next_offset to read on."
    ),
)
for _roles, _fn in TOOLS:
    server.add_tool(_fn, annotations=ToolAnnotations(readOnlyHint=True, openWorldHint=False), structured_output=False)


async def _reply(send, status: int, message: str, headers: list[tuple[bytes, bytes]] | None = None) -> None:
    body = json.dumps({"detail": message}).encode()
    head = [(b"content-type", b"application/json"), (b"content-length", str(len(body)).encode()), *(headers or [])]
    await send({"type": "http.response.start", "status": status, "headers": head})
    await send({"type": "http.response.body", "body": body})


class Endpoint:
    """The ASGI app behind `/mcp`: checks the token and the workspace switch on every request, then hands over to the MCP SDK."""

    def __init__(self) -> None:
        self.manager: StreamableHTTPSessionManager | None = None

    @asynccontextmanager
    async def running(self):
        """Run for as long as the app does (a manager can only be started once, so each start makes its own)."""
        # DNS rebinding protection guards servers that trust whoever reaches them; here every request needs a token.
        self.manager = StreamableHTTPSessionManager(
            app=server._mcp_server, stateless=True, json_response=True,
            security_settings=TransportSecuritySettings(enable_dns_rebinding_protection=False),
        )
        async with self.manager.run():
            try:
                yield
            finally:
                self.manager = None

    async def __call__(self, scope, receive, send) -> None:
        headers = {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in scope["headers"]}
        kind, _, token = headers.get("authorization", "").partition(" ")
        found = await mcp_tokens.owner_of(token.strip()) if kind.lower() == "bearer" else None
        if found is None:
            return await _reply(send, 401, "A valid Task Manager access token is needed", [(b"www-authenticate", b'Bearer error="invalid_token"')])
        user, row = found
        if not await mcp_tokens.allowed_for(user.role):
            return await _reply(send, 403, "AI apps are turned off for your account. Ask an admin.")
        if scope["method"] != "POST":  # nothing is pushed to the AI app and there are no sessions to end
            return await _reply(send, 405, "Method not allowed", [(b"allow", b"POST")])
        if self.manager is None:
            return await _reply(send, 503, "Starting up, try again in a moment")
        program = headers.get("user-agent", "").split(" ")[0][:60]
        caller = Caller(user=user, app=f"{row.name} ({program})" if program else row.name)
        await self.manager.handle_request({**scope, _CALLER_KEY: caller}, receive, send)


endpoint = Endpoint()
