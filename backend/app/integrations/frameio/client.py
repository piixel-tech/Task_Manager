"""Thin async wrapper over Adobe IMS (OAuth) and the Frame.io V4 REST API (httpx). No business logic here."""
import asyncio
import logging
from typing import Any
from urllib.parse import urlencode

import httpx

from app.core.config import settings

IMS = "https://ims-na1.adobelogin.com/ims"
AUTH_URL = f"{IMS}/authorize/v2"
TOKEN_URL = f"{IMS}/token/v3"
REVOKE_URL = f"{IMS}/revoke"
API = "https://api.frame.io/v4"
SCOPES = "openid email profile offline_access additional_info.roles"  # V4 has no Frame.io-specific scopes
log = logging.getLogger(__name__)

RETRY_DELAYS = (1.0, 3.0)  # for 429 / 5xx; tests set this to ()

COMMENT_EVENTS = ["comment.created", "comment.updated", "comment.deleted", "comment.completed", "comment.uncompleted"]


class FrameioError(Exception):
    def __init__(self, status: int, message: str = ""):
        super().__init__(f"Frame.io {status}: {message}".strip())
        self.status = status
        self.message = message


class InvalidGrant(FrameioError):
    """The refresh token was revoked or expired: an admin has to connect again."""


class Unauthorized(FrameioError):
    """The access token was rejected (expired early or revoked)."""


def configured() -> bool:
    return bool(settings.FRAMEIO_CLIENT_ID.strip() and settings.FRAMEIO_CLIENT_SECRET.strip())


def authorize_url(state: str, login_hint: str | None = None) -> str:
    q = {
        "client_id": settings.FRAMEIO_CLIENT_ID,
        "redirect_uri": settings.FRAMEIO_REDIRECT_URI,
        "response_type": "code",
        "scope": SCOPES,
        "state": state,
    }
    if login_hint:
        q["login_hint"] = login_hint
    return AUTH_URL + "?" + urlencode(q)


async def _token_call(data: dict) -> dict:
    async with httpx.AsyncClient(timeout=20) as c:
        r = await c.post(TOKEN_URL, data={"client_id": settings.FRAMEIO_CLIENT_ID, "client_secret": settings.FRAMEIO_CLIENT_SECRET, **data})
    body: dict = {}
    try:
        body = r.json()
    except ValueError:
        pass
    if r.status_code >= 400:
        reason = str(body.get("error") or "")
        if reason in ("invalid_grant", "invalid_token") or r.status_code in (400, 401):
            raise InvalidGrant(r.status_code, str(body.get("error_description") or reason))
        raise FrameioError(r.status_code, str(body.get("error_description") or reason))
    return body


async def exchange_code(code: str) -> dict:
    return await _token_call({"grant_type": "authorization_code", "code": code})


async def refresh_access_token(refresh_token: str) -> dict:
    return await _token_call({"grant_type": "refresh_token", "refresh_token": refresh_token})


def expires_in_seconds(tokens: dict) -> int:
    """IMS has answered in seconds and in milliseconds over its versions: a value over two days can only be milliseconds."""
    n = int(tokens.get("expires_in") or 3600)
    return n // 1000 if n > 172800 else n


async def revoke(token: str) -> bool:
    try:
        async with httpx.AsyncClient(timeout=15) as c:
            r = await c.post(
                REVOKE_URL,
                data={"token": token, "token_type_hint": "refresh_token", "client_id": settings.FRAMEIO_CLIENT_ID, "client_secret": settings.FRAMEIO_CLIENT_SECRET},
            )
        return r.status_code < 300
    except httpx.HTTPError:
        return False


async def api(access_token: str, method: str, path: str, *, params: dict | None = None, json: Any = None) -> dict:
    """One Frame.io call; retries 429/5xx a couple of times. Returns the parsed body ({} for 204)."""
    headers = {"Authorization": f"Bearer {access_token}"}
    attempt = 0
    while True:
        try:
            async with httpx.AsyncClient(timeout=20) as c:
                r = await c.request(method, API + path, headers=headers, params=params, json=json)
        except httpx.HTTPError as exc:
            if attempt < len(RETRY_DELAYS):
                await asyncio.sleep(RETRY_DELAYS[attempt])
                attempt += 1
                continue
            raise FrameioError(0, f"Could not reach Frame.io ({exc.__class__.__name__})") from exc
        if r.status_code in (429, 500, 502, 503, 504) and attempt < len(RETRY_DELAYS):
            await asyncio.sleep(RETRY_DELAYS[attempt])
            attempt += 1
            continue
        break
    if r.status_code == 401:
        raise Unauthorized(401, "token rejected")
    if r.status_code >= 400:
        message = ""
        try:
            body = r.json()
            errors = body.get("errors") or []
            message = (errors[0].get("detail") or errors[0].get("title") or "") if errors and isinstance(errors[0], dict) else str(body.get("message") or "")
        except ValueError:
            pass
        raise FrameioError(r.status_code, message)
    if r.status_code == 204 or not r.content:
        return {}
    return r.json()
