"""What every third-party app must provide to plug into Settings > Connected apps.

A provider is a singleton registered in `app.integrations.registry`. The generic router handles the parts every app shares
(connect, callback, disconnect, status, sync now); a provider adds only what is specific to the app. To add another app:
subclass `Provider`, implement the abstract methods, and `register()` it in `app/integrations/__init__.py`.
"""
import asyncio
from urllib.parse import urlparse
from abc import ABC, abstractmethod
from collections import defaultdict
from dataclasses import dataclass

from beanie import PydanticObjectId

from app.models import IntegrationConnection, User


class IntegrationError(Exception):
    """Something the person should hear about. `reconnect` means the stored login no longer works."""

    def __init__(self, message: str, *, reconnect: bool = False, code: int = 502):
        super().__init__(message)
        self.message = message
        self.reconnect = reconnect
        self.code = code  # the HTTP status when this reaches a person while linking a file: 422 bad link, 409 not connected, 502 the app failed


@dataclass
class SyncResult:
    pulled: int = 0  # events added/changed/removed on our side
    pushed: int = 0  # events created/updated/removed on theirs

    @property
    def changed(self) -> bool:
        return bool(self.pulled or self.pushed)


# One lock per connection so a background sync, "Sync now" and a webhook can't edit the same sync state at once.
# (Single-process guard, like the booking locks; use a DB lease if the API ever runs on several workers.)
_locks: dict[PydanticObjectId, asyncio.Lock] = defaultdict(asyncio.Lock)


def connection_lock(connection_id: PydanticObjectId) -> asyncio.Lock:
    return _locks[connection_id]


class Provider(ABC):
    key: str  # url-safe id, also the value stored in `IntegrationConnection.provider`
    name: str
    description: str
    company_scoped: bool = False  # a company connection is supported: one per company, made by an admin and shared by the company
    personal: bool = True  # each person may connect their own (an app can offer either or both: company_scoped and personal)
    connected_note: str | None = None  # what the "connected" notification says (the default text is Google's)
    disconnect_note: str | None = None  # likewise for "disconnected"

    def allowed(self, user: User) -> bool:
        """May this person see and manage the app at all? Default: the team."""
        return user.role != "client"

    @abstractmethod
    async def setup_problem(self, user: User) -> str | None:
        """Why this person can't connect yet (e.g. keys missing in .env), in words they can read; None when ready."""

    async def client_config(self, user: User) -> dict:
        """What the browser may know about the app credentials that apply to this person (never a secret)."""
        return {}

    @abstractmethod
    async def authorize_url(self, user: User, state: str, conn_scope: str = "personal") -> str:
        """Where to send the browser. `conn_scope` is "company" or "personal" (only apps offering both care)."""

    @abstractmethod
    async def complete_connect(self, user: User, code: str, granted_scope: str | None, conn_scope: str = "personal") -> IntegrationConnection:
        """Trade the OAuth code for tokens and store the (encrypted) connection. Raises IntegrationError."""

    async def consent_gap(self, connection: IntegrationConnection) -> str | None:
        """After connecting: what the person did not allow on the consent screen, in words; None if all granted."""
        return None

    @abstractmethod
    async def sync(self, connection: IntegrationConnection) -> SyncResult:
        """One full cycle, both directions. Called under the connection lock. Raises IntegrationError."""

    @abstractmethod
    async def disconnect(self, connection: IntegrationConnection) -> bool:
        """Revoke the token with the app and delete everything we hold for this connection. True if the app confirmed the revoke."""

    @abstractmethod
    def public_config(self, connection: IntegrationConnection) -> dict:
        """What the UI may see of `connection.config` (never tokens)."""

    @abstractmethod
    async def update_config(self, connection: IntegrationConnection, data: dict) -> None:
        """Apply the person's choices (e.g. which calendars to sync). Raises IntegrationError for bad input."""

    async def push_local_changes(self, connection: IntegrationConnection) -> int:
        """Send our bookings/tasks to the app. Called under the connection lock. Default: nothing to send."""
        return 0

    # --- Linking files to tasks (Create task form and task page). All optional: an app that sets `linkable` appears in "Attach from app". ---
    linkable: bool = False
    can_browse: bool = False  # offers a file picker; otherwise the person pastes the link

    def scopes_for(self, user: User) -> list[str]:
        """Which connections this person may make and manage: the company's (admins) and/or their own."""
        out = []
        if self.company_scoped and user.role == "admin":
            out.append("company")
        if self.personal:
            out.append("personal")
        return out

    async def connection_of(self, user: User, scope: str, company_id=None) -> IntegrationConnection | None:
        """The connection a scope means for this person: the company's, or their own."""
        if scope == "company":
            cid = company_id or user.company_id
            return await IntegrationConnection.find_one({"provider": self.key, "company_id": cid}) if cid else None
        return await IntegrationConnection.find_one({"provider": self.key, "user_id": user.id, "company_id": None})

    async def sources(self, user: User, company_id=None) -> list[str]:
        """Which connections this person can attach files from right now ("company", "personal"): only working ones."""
        out = []
        for scope in ("company", "personal"):
            if scope == "company" and not self.company_scoped:
                continue
            if scope == "personal" and not self.personal:
                continue
            conn = await self.connection_of(user, scope, company_id)
            if conn is not None and conn.status == "connected":
                out.append(scope)
        return out

    async def resolve_link(self, user: User, company_id, *, url: str | None = None, external_id: str | None = None, source: str | None = None) -> dict:
        """Turn a pasted address (or a picked file's id) into {external_id, name, view_url, meta}. Default: keep the web address as it is,
        named after its site, so a new app works with no code. Raises IntegrationError (code 422 for a bad link)."""
        raw = (url or external_id or "").strip()
        parts = urlparse(raw)
        if parts.scheme not in ("http", "https") or not parts.netloc:
            raise IntegrationError("Paste the web address (https://…) of the file", code=422)
        return {"external_id": raw, "name": parts.netloc, "view_url": raw, "meta": {}}

    async def browse(self, user: User, company_id, params: dict[str, str], source: str | None = None) -> dict | None:
        """One level of the file picker: {level, items: [{id, name, kind}]}. Default: no picker."""
        return None

    def public_extras(self) -> dict:
        """App-level facts for the UI (e.g. whether push notifications are available)."""
        return {}
