"""Frame.io calls made for a company's connection: a fresh token for each call, webhooks, file lookup and browsing."""
import re
from datetime import datetime, timedelta, timezone
from typing import Any

from beanie import PydanticObjectId

from app.core.config import settings
from app.core.timeutil import as_utc
from app.integrations import crypto
from app.integrations.base import IntegrationError
from app.integrations.frameio import client
from app.models import IntegrationConnection

PROVIDER = "frameio"
WEBHOOK_PATH = "/api/v1/integrations/frameio/webhook"
UUID = r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"


def translate(exc: client.FrameioError) -> IntegrationError:
    if isinstance(exc, client.InvalidGrant):
        return IntegrationError("Frame.io no longer accepts the saved login. Reconnect Frame.io.", reconnect=True)
    if exc.status == 403:
        return IntegrationError("Frame.io refused this: the connected account needs to be an admin of the Frame.io account.")
    if exc.status == 0:
        return IntegrationError(exc.message or "Could not reach Frame.io")
    return IntegrationError(f"Frame.io said: {exc.message or exc.status}")


async def connection_for_company(company_id: PydanticObjectId | None) -> IntegrationConnection | None:
    if company_id is None:
        return None
    return await IntegrationConnection.find_one({"provider": PROVIDER, "company_id": company_id})


async def personal_connection(user_id: PydanticObjectId) -> IntegrationConnection | None:
    return await IntegrationConnection.find_one({"provider": PROVIDER, "user_id": user_id, "company_id": None})


def webhook_url() -> str | None:
    """Where Frame.io should post. Only a public HTTPS address works; None when the server has none."""
    base = (settings.PUBLIC_BASE_URL or "").strip().rstrip("/")
    return base + WEBHOOK_PATH if base.lower().startswith("https://") else None


class Auth:
    """Keeps a connection's access token fresh and retries a call once if Frame.io says the token is bad."""

    def __init__(self, conn: IntegrationConnection):
        self.conn = conn

    def _expiring(self) -> bool:
        exp = self.conn.token_expires_at
        return not self.conn.access_token or exp is None or as_utc(exp) - timedelta(minutes=5) <= datetime.now(timezone.utc)

    async def refresh(self) -> str:
        try:
            data = await client.refresh_access_token(crypto.decrypt(self.conn.refresh_token))
        except crypto.CryptoError as exc:
            raise IntegrationError(str(exc)) from exc
        except client.FrameioError as exc:
            raise translate(exc) from exc
        fields: dict[str, Any] = {
            "access_token": crypto.encrypt(data["access_token"]),
            "token_expires_at": datetime.now(timezone.utc) + timedelta(seconds=client.expires_in_seconds(data)),
        }
        if data.get("refresh_token"):  # Adobe rotates refresh tokens
            fields["refresh_token"] = crypto.encrypt(data["refresh_token"])
        await self.conn.set(fields)  # only these fields: never overwrite what another task just saved
        return data["access_token"]

    async def token(self) -> str:
        if self._expiring():
            return await self.refresh()
        try:
            return crypto.decrypt(self.conn.access_token)
        except crypto.CryptoError as exc:
            raise IntegrationError(str(exc)) from exc

    async def call(self, method: str, path: str, **kw: Any) -> dict:
        try:
            try:
                return await client.api(await self.token(), method, path, **kw)
            except client.Unauthorized:
                return await client.api(await self.refresh(), method, path, **kw)
        except client.FrameioError as exc:
            raise translate(exc) from exc


# --- Webhooks ------------------------------------------------------------------------------------------------------
async def create_webhooks(conn: IntegrationConnection) -> str | None:
    """Make a comment webhook in every workspace of the connected account and keep the signing secrets (encrypted).
    Returns a sentence about what could not be done, or None."""
    url = webhook_url()
    if url is None:
        conn.config = {**conn.config, "webhooks": [], "webhook_error": "Comments can't arrive yet: PUBLIC_BASE_URL (a public https address for this server) is not set."}
        await conn.save()
        return conn.config["webhook_error"]
    auth = Auth(conn)
    account_id = conn.config.get("account_id")
    hooks: list[dict] = []
    problem: str | None = None
    try:
        workspaces = (await auth.call("GET", f"/accounts/{account_id}/workspaces", params={"page_size": 100})).get("data") or []
        for ws in workspaces:
            try:
                made = (
                    await auth.call(
                        "POST",
                        f"/accounts/{account_id}/workspaces/{ws['id']}/webhooks",
                        json={"data": {"name": "Task Manager", "url": url, "events": client.COMMENT_EVENTS}},
                    )
                ).get("data") or {}
            except IntegrationError as exc:
                problem = exc.message
                continue
            if made.get("id") and made.get("secret"):
                hooks.append({"id": made["id"], "workspace_id": ws["id"], "secret": crypto.encrypt(made["secret"])})
    except IntegrationError as exc:
        problem = exc.message
    if not hooks and not problem:
        problem = "This Frame.io account has no workspace to watch."
    error = None if not problem else (f"Some workspaces were skipped: {problem}" if hooks else problem)
    conn.config = {**conn.config, "webhooks": hooks, "webhook_error": error}
    await conn.save()
    return error


async def delete_webhooks(conn: IntegrationConnection) -> None:
    """Best effort: a webhook that can't be removed just posts to us and is ignored."""
    auth = Auth(conn)
    for h in conn.config.get("webhooks") or []:
        try:
            await auth.call("DELETE", f"/webhooks/{h['id']}")
        except IntegrationError:
            pass
    conn.config = {**conn.config, "webhooks": []}


def secrets_of(conn: IntegrationConnection) -> list[str]:
    out = []
    for h in conn.config.get("webhooks") or []:
        try:
            out.append(crypto.decrypt(h["secret"]))
        except (crypto.CryptoError, KeyError):
            continue
    return out


# --- Files ---------------------------------------------------------------------------------------------------------
def parse_file_url(url: str) -> str | None:
    """The file id in a pasted Frame.io address (.../view/<id>); None if it isn't one."""
    m = re.search(rf"frame\.io/.*?/view/({UUID})", url.strip(), re.I) or re.search(rf"/files/({UUID})", url.strip(), re.I)
    return m.group(1).lower() if m else None


async def file_facts(conn: IntegrationConnection, file_id: str) -> dict:
    """What Frame.io itself says about a file: the name and address come from here, never from the browser."""
    account_id = conn.config.get("account_id")
    data = (await Auth(conn).call("GET", f"/accounts/{account_id}/files/{file_id}")).get("data") or {}
    if data.get("type") == "folder":
        raise IntegrationError("That is a folder, not a video. Pick a file.")
    return {
        "file_id": data.get("id") or file_id,
        "account_id": account_id,
        "name": data.get("name") or "",
        "view_url": data.get("view_url") or "",
        "project_id": data.get("project_id") or "",
    }


async def browse(conn: IntegrationConnection, *, workspace_id: str | None, project_id: str | None, folder_id: str | None) -> dict:
    """One level of the file picker: workspaces, then projects, then folders and files."""
    auth = Auth(conn)
    account_id = conn.config.get("account_id")
    if folder_id:
        rows = (await auth.call("GET", f"/accounts/{account_id}/folders/{folder_id}/children", params={"page_size": 100})).get("data") or []
        return {"level": "folder", "items": [{"id": r["id"], "name": r.get("name", ""), "kind": "folder" if r.get("type") == "folder" else "file"} for r in rows if r.get("id")]}
    if project_id:
        proj = (await auth.call("GET", f"/accounts/{account_id}/projects/{project_id}")).get("data") or {}
        root = proj.get("root_folder_id")
        if not root:
            return {"level": "folder", "items": []}
        return await browse(conn, workspace_id=None, project_id=None, folder_id=root)
    if workspace_id:
        rows = (await auth.call("GET", f"/accounts/{account_id}/workspaces/{workspace_id}/projects", params={"page_size": 100})).get("data") or []
        return {"level": "project", "items": [{"id": r["id"], "name": r.get("name", ""), "kind": "project"} for r in rows if r.get("id")]}
    rows = (await auth.call("GET", f"/accounts/{account_id}/workspaces", params={"page_size": 100})).get("data") or []
    return {"level": "workspace", "items": [{"id": r["id"], "name": r.get("name", ""), "kind": "workspace"} for r in rows if r.get("id")]}


def link_of(task, file_id: str) -> dict:
    """The task's saved facts about one of its Frame.io videos (name, address, project) in the shape the change items use."""
    for l in task.app_link_list():
        if l.provider == PROVIDER and l.external_id == file_id:
            return {"file_id": l.external_id, "name": l.name, "view_url": l.view_url, "project_id": l.meta.get("project_id", ""), "account_id": l.meta.get("account_id", "")}
    return {}
