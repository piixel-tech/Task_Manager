"""Startup check of the three addresses an OAuth hand-off depends on, so a test server never quietly sends people to localhost or to another server."""
import os
from urllib.parse import urlparse

from app.core.config import Settings

LOCAL_HOSTS = {"localhost", "127.0.0.1", "0.0.0.0", "::1"}


def _host(url: str) -> str:
    return (urlparse(url.strip() if "://" in url else f"//{url.strip()}").hostname or "").lower() if url and url.strip() else ""


def url_warnings(s: Settings, env: dict[str, str] | None = None) -> list[str]:
    """One readable line per address that looks wrong for where this backend runs (empty when all is well).

    This backend's own address is RENDER_EXTERNAL_URL when the host sets it, else PUBLIC_BASE_URL. On a developer machine
    (ENVIRONMENT=development, nothing public set) localhost is expected and nothing is reported.
    """
    env = os.environ if env is None else env
    own = _host(env.get("RENDER_EXTERNAL_URL", "")) or _host(s.PUBLIC_BASE_URL)
    deployed = s.ENVIRONMENT.strip().lower() not in ("development", "dev", "test") or bool(own and own not in LOCAL_HOSTS)
    if not deployed:
        return []

    out: list[str] = []
    for name, url in (("FRAMEIO_REDIRECT_URI", s.FRAMEIO_REDIRECT_URI), ("FRONTEND_URL", s.FRONTEND_URL), ("PUBLIC_BASE_URL", s.PUBLIC_BASE_URL)):
        if url and _host(url) in LOCAL_HOSTS:
            out.append(f"{name} is {url}, which is localhost: on this server the browser would be sent to the wrong place. Set it to this deployment's address.")
    # These two are addresses of this backend itself: a different server means people land on that server instead.
    if own and own not in LOCAL_HOSTS:
        for name, url in (("FRAMEIO_REDIRECT_URI", s.FRAMEIO_REDIRECT_URI), ("PUBLIC_BASE_URL", s.PUBLIC_BASE_URL)):
            host = _host(url)
            if host and host not in LOCAL_HOSTS and host != own:
                out.append(f"{name} points to {host}, but this backend is {own}: people would be sent to the other server. Set it to this backend's address.")
    return out
