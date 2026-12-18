"""Frame.io (V4): one connection per company, made by an admin. Client review comments arrive by webhook (see changes.py)."""
from datetime import datetime, timedelta, timezone

from app.integrations import crypto
from app.integrations.base import IntegrationError, Provider, SyncResult
from app.integrations.frameio import client, service
from app.models import Company, IntegrationConnection, User


class FrameioProvider(Provider):
    key = service.PROVIDER
    name = "Frame.io"
    description = "Client comments on your review videos become a checklist of changes on the task, with a timecode link to the moment."
    company_scoped = True  # an admin connects the company's Frame.io ...
    personal = True  # ... and each team member may connect their own
    linkable = True
    can_browse = True
    connected_note = "Client comments on linked videos will now appear on their tasks."
    disconnect_note = "The Frame.io webhooks were removed. Linked tasks keep their saved client changes."

    async def setup_problem(self, user: User) -> str | None:
        if not crypto.key_is_valid():
            return "Connected apps aren't set up on this server yet (INTEGRATIONS_FERNET_KEY is missing)."
        if not client.configured():
            return "Frame.io not configured: FRAMEIO_CLIENT_ID and FRAMEIO_CLIENT_SECRET are missing."
        if user.company_id is None:
            return "Frame.io not configured: your account isn't assigned to a company"
        return None

    async def authorize_url(self, user: User, state: str, conn_scope: str = "personal") -> str:
        existing = await self.connection_of(user, conn_scope)
        hint = existing.account if existing and "@" in (existing.account or "") else None
        return client.authorize_url(state, login_hint=hint)

    async def complete_connect(self, user: User, code: str, granted_scope: str | None, conn_scope: str = "personal") -> IntegrationConnection:
        if user.company_id is None:
            raise IntegrationError("Your account isn't assigned to a company")
        try:
            tokens = await client.exchange_code(code)
            access = tokens["access_token"]
            refresh = tokens.get("refresh_token")
            me = (await client.api(access, "GET", "/me")).get("data") or {}
            accounts = (await client.api(access, "GET", "/accounts")).get("data") or []
        except client.FrameioError as exc:
            raise service.translate(exc) from exc
        except KeyError as exc:
            raise IntegrationError("Frame.io did not return a login. Try again.") from exc
        if not accounts:
            raise IntegrationError("This Adobe login has no Frame.io account. Sign in with the one your team uses.")

        def rank(a: dict) -> int:  # webhooks need an account admin or owner
            roles = a.get("roles") or a.get("role") or []
            roles = [roles] if isinstance(roles, str) else roles
            return 0 if any(r in ("owner", "admin") for r in roles) else 1

        account = sorted(accounts, key=rank)[0]
        existing = await self.connection_of(user, conn_scope)
        if not refresh and existing:
            refresh = crypto.decrypt(existing.refresh_token)
        if not refresh:
            raise IntegrationError("Adobe did not allow background access. Connect again and approve every permission.")

        company_id = user.company_id if conn_scope == "company" else None  # a personal connection belongs to the person, not the company
        conn = existing or IntegrationConnection(user_id=user.id, provider=self.key, company_id=company_id)
        if existing:  # a fresh start: the old webhooks (made by the previous login) are replaced
            await service.delete_webhooks(conn)
        conn.user_id = user.id
        conn.company_id = company_id
        conn.status = "connected"
        conn.account = me.get("email") or me.get("name") or account.get("display_name") or ""
        conn.access_token = crypto.encrypt(access)
        conn.refresh_token = crypto.encrypt(refresh)
        conn.token_expires_at = datetime.now(timezone.utc) + timedelta(seconds=client.expires_in_seconds(tokens))
        conn.scopes = sorted((tokens.get("scope") or client.SCOPES).split())
        conn.last_error = None
        conn.last_error_at = None
        conn.error_notified = False
        company = await Company.get(user.company_id)
        conn.config = {"account_id": account["id"], "account_name": account.get("display_name") or "", "company": company.name if company else "", "webhooks": [], "webhook_error": None}
        await conn.save()
        await service.create_webhooks(conn)  # a failure is shown on the card; the connection itself is fine
        return conn

    async def sync(self, connection: IntegrationConnection) -> SyncResult:
        """Nothing is pulled on a schedule (comments arrive by webhook). This keeps the login fresh and retries a webhook setup that failed."""
        await service.Auth(connection).token()
        if not connection.config.get("webhooks") and service.webhook_url():
            await service.create_webhooks(connection)
        return SyncResult()

    async def disconnect(self, connection: IntegrationConnection) -> bool:
        try:
            await service.delete_webhooks(connection)
        except IntegrationError:
            pass
        try:
            return await client.revoke(crypto.decrypt(connection.refresh_token))
        except crypto.CryptoError:
            return False

    def public_config(self, connection: IntegrationConnection) -> dict:
        hooks = connection.config.get("webhooks") or []
        return {
            "account_name": connection.config.get("account_name") or "",
            "company": connection.config.get("company") or "",
            "webhooks": len(hooks),
            "webhook_error": connection.config.get("webhook_error"),
        }

    async def update_config(self, connection: IntegrationConnection, data: dict) -> None:
        return None

    def public_extras(self) -> dict:
        return {"webhook_ready": service.webhook_url() is not None, "webhook_url": service.webhook_url()}

    async def _link_conn(self, user: User, company_id, source: str | None) -> IntegrationConnection:
        """The connection to read from: the one picked ("company" / "personal"), or when none is named the company's, then the person's own."""
        order = [source] if source in ("company", "personal") else ["company", "personal"]
        for scope in order:
            conn = await self.connection_of(user, scope, company_id)
            if conn is None and scope == "company" and company_id and company_id != user.company_id:
                conn = await self.connection_of(user, scope)
            if conn is not None and conn.status == "connected":
                return conn
        if source == "personal":
            raise IntegrationError("Your own Frame.io isn't connected. Connect it in Settings > Connected apps.", code=409)
        raise IntegrationError("Frame.io isn't connected. An admin can connect it in Settings > Connected apps.", code=409)

    async def resolve_link(self, user: User, company_id, *, url: str | None = None, external_id: str | None = None, source: str | None = None) -> dict:
        file_id = service.parse_file_url(url) if url else (external_id or "").strip().lower()
        if not file_id:
            raise IntegrationError("That doesn't look like a Frame.io video link", code=422)
        conn = await self._link_conn(user, company_id, source)
        facts = await service.file_facts(conn, file_id)
        # Which connection saw it: if that login is removed later, the link shows "Reconnect needed".
        meta = {"account_id": facts["account_id"], "project_id": facts["project_id"], "scope": conn.scope, "owner_id": str(conn.user_id) if conn.scope == "personal" else None, "company_id": str(conn.company_id) if conn.company_id else None}
        return {"external_id": facts["file_id"], "name": facts["name"], "view_url": facts["view_url"], "meta": meta}

    async def browse(self, user: User, company_id, params: dict[str, str], source: str | None = None) -> dict | None:
        conn = await self._link_conn(user, company_id, source)
        return await service.browse(conn, workspace_id=params.get("workspace_id"), project_id=params.get("project_id"), folder_id=params.get("folder_id"))
