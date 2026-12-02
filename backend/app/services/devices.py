"""What a sign-in says about the device it came from: browser, system, kind of device, the real client address and where it roughly is.

The browser and system are read from the User-Agent text. The address comes from the proxy headers the host adds (Render sits behind
Cloudflare: the connection itself is the proxy's). The place is looked up from the address with the service in `GEOIP_URL`
(empty = never look anything up; the address is then all that is recorded). The lookup runs after the sign-in has answered and a failure
is only ever "unknown", it never stops anyone signing in.
"""
import ipaddress
import logging
import re

import httpx
from fastapi import Request

from app.core.config import settings

log = logging.getLogger(__name__)

_places: dict[str, str] = {}  # address -> "Mumbai, India" (kept while the server runs: the same office signs in all day)


def client_ip(request: Request) -> str:
    """The address the person is really connecting from, not the proxy's."""
    h = request.headers
    for name in ("cf-connecting-ip", "true-client-ip"):
        if h.get(name):
            return h[name].strip()[:64]
    forwarded = h.get("x-forwarded-for", "")
    if forwarded:
        return forwarded.split(",")[0].strip()[:64]
    return request.client.host if request.client else ""


def parse_agent(ua: str) -> dict[str, str]:
    """{"browser": "Chrome", "os": "Windows 11", "device": "Desktop"}; "" for what cannot be told."""
    if not ua:
        return {"browser": "", "os": "", "device": ""}
    if re.search(r"Edg(e|A|iOS)?/", ua):
        browser = "Edge"
    elif re.search(r"OPR/|Opera", ua):
        browser = "Opera"
    elif "SamsungBrowser/" in ua:
        browser = "Samsung Internet"
    elif re.search(r"Firefox/|FxiOS/", ua):
        browser = "Firefox"
    elif re.search(r"Chrome/|CriOS/", ua):
        browser = "Chrome"
    elif "Safari/" in ua:
        browser = "Safari"
    else:
        browser = ""
    if "Windows NT 10.0" in ua:
        system = "Windows"  # Windows 11 also says 10.0: the browser does not tell them apart
    elif "Windows" in ua:
        system = "Windows"
    elif re.search(r"iPhone|iPad|iPod", ua):
        system = "iOS"
    elif "Android" in ua:
        system = "Android"
    elif "CrOS" in ua:
        system = "ChromeOS"
    elif "Mac OS X" in ua or "Macintosh" in ua:
        system = "macOS"
    elif "Linux" in ua or "X11" in ua:
        system = "Linux"
    else:
        system = ""
    if "iPad" in ua or ("Android" in ua and "Mobile" not in ua):
        device = "Tablet"
    elif re.search(r"iPhone|iPod|Mobile", ua):
        device = "Mobile"
    else:
        device = "Desktop"
    return {"browser": browser, "os": system, "device": device}


def _is_private(ip: str) -> bool:
    try:
        a = ipaddress.ip_address(ip)
    except ValueError:
        return True
    return a.is_private or a.is_loopback or a.is_link_local or a.is_reserved


async def locate(ip: str) -> str:
    """"Mumbai, Maharashtra, India" for a public address, "Local network" for a private one, "" when it cannot be told."""
    if not ip:
        return ""
    if _is_private(ip):
        return "Local network"
    if ip in _places:
        return _places[ip]
    if not settings.GEOIP_URL:
        return ""
    place = ""
    try:
        async with httpx.AsyncClient(timeout=4) as http:
            resp = await http.get(settings.GEOIP_URL.replace("{ip}", ip))
        data = resp.json() if resp.status_code == 200 else {}
        if data.get("success", True) is not False:
            parts = [data.get("city"), data.get("region"), data.get("country")]
            place = ", ".join(dict.fromkeys(p for p in parts if p))
    except Exception:  # noqa: BLE001 - never worth failing a sign-in over
        log.info("Could not look up the place of a sign-in address")
    if place:
        _places[ip] = place
    return place
