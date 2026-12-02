"""Stickers and GIFs for the chat box: search (through Giphy) and "import", which saves the chosen one as an ordinary image file.

The picked sticker / GIF is then sent as a normal image message, so it shows for everyone in the chat (personal or group) the same way
photos do, and it is shared, searched and forwarded like any other picture. The Giphy key stays on the server (GIPHY_API_KEY).
"""
import io
import re
from typing import Literal

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field

from app.core.config import settings
from app.core.deps import get_current_user
from app.models import File, GifPrefs, User
from app.models.gif import MAX_FAVOURITES, MAX_RECENT, GifEntry
from app.services.chat import publish
from app.schemas.file import FileOut
from app.services.storage import Storage, get_storage

router = APIRouter(prefix="/chat/gifs", tags=["chat"], dependencies=[Depends(get_current_user)])

API = "https://api.giphy.com/v1"
GIPHY_MEDIA = re.compile(r"^https://(media\d*|i)\.giphy\.com/")  # only Giphy's own files can be imported
MAX_GIF_BYTES = 8 * 1024 * 1024
PAGE = 24

Kind = Literal["gif", "sticker"]


class GifItem(BaseModel):
    id: str
    title: str = ""
    preview_url: str  # small and still-loading friendly, for the grid
    url: str  # what gets imported and sent
    width: int = 0
    height: int = 0


class GifPage(BaseModel):
    items: list[GifItem]
    next: int | None = None  # the offset of the next page, when there is more


class ImportBody(BaseModel):
    url: str = Field(max_length=500)
    kind: Kind = "gif"
    title: str = Field(default="", max_length=120)
    id: str = Field(default="", max_length=60)  # the GIPHY id: with it the sticker / GIF is remembered as a recent one
    preview_url: str = Field(default="", max_length=500)
    width: int = Field(default=0, ge=0, le=5000)
    height: int = Field(default=0, ge=0, le=5000)


class GifLists(BaseModel):
    recent: list[GifEntry]
    favourites: list[GifEntry]


def checked_gif(entry: GifEntry) -> GifEntry:
    """Only Giphy's own files can be kept (the same rule as importing)."""
    if not entry.id or not GIPHY_MEDIA.match(entry.url) or not GIPHY_MEDIA.match(entry.preview_url):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "That is not a sticker or GIF from the picker")
    return entry


async def _prefs(user: User) -> GifPrefs:
    return await GifPrefs.find_one({"user_id": user.id}) or await GifPrefs(user_id=user.id).insert()


async def remember_recent(user: User, entry: GifEntry) -> None:
    """A sticker / GIF that was just sent becomes my newest recent one (the last 30), on every device."""
    prefs = await _prefs(user)
    prefs.recent = [entry, *[r for r in prefs.recent if not (r.id == entry.id and r.kind == entry.kind)]][:MAX_RECENT]
    await prefs.save()
    await _changed(user)


async def _changed(user: User) -> None:
    """Tell this person's other open devices to reload their lists."""
    await publish([user.id], "chat:gifs", {})


def _pick(images: dict, *names: str) -> dict:
    for n in names:
        if images.get(n, {}).get("url"):
            return images[n]
    return {}


def _lean(rendition: dict) -> str:
    """The WebP address of a rendition when Giphy has one (much smaller than its GIF), else its plain address."""
    web = rendition.get("webp")
    return web if web and GIPHY_MEDIA.match(web) else rendition.get("url", "")


def _item(raw: dict) -> GifItem | None:
    images = raw.get("images") or {}
    full = _pick(images, "fixed_height", "downsized", "original")
    small = _pick(images, "fixed_width_small", "fixed_width", "fixed_height_small") or full
    if not full.get("url") or not GIPHY_MEDIA.match(full["url"]):
        return None
    return GifItem(
        id=str(raw.get("id", "")), title=(raw.get("title") or "")[:120], preview_url=_lean(small) or full["url"], url=_lean(full),
        width=int(full.get("width") or 0), height=int(full.get("height") or 0),
    )


@router.get("", response_model=GifPage)
async def search(
    kind: Kind = Query("gif"),
    q: str = Query("", max_length=100, description="Search words; empty shows what is trending"),
    offset: int = Query(0, ge=0, le=500),
    user: User = Depends(get_current_user),
) -> GifPage:
    """Stickers or GIFs matching the words (or the trending ones). Answers 503 when no Giphy key is set: a plain message for
    everyone, with the technical hint only for admins."""
    if not settings.GIPHY_API_KEY:
        hint = " (Admin: add GIPHY_API_KEY to the server settings.)" if user.role == "admin" else ""
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, f"GIFs aren’t available right now.{hint}")
    path = f"{API}/{'stickers' if kind == 'sticker' else 'gifs'}/{'search' if q.strip() else 'trending'}"
    params = {"api_key": settings.GIPHY_API_KEY, "limit": PAGE, "offset": offset, "rating": "g"}
    if q.strip():
        params["q"] = q.strip()
    try:
        async with httpx.AsyncClient(timeout=10) as http:
            resp = await http.get(path, params=params)
    except httpx.HTTPError:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "Could not reach the GIF service. Try again in a moment.")
    if resp.status_code != 200:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "The GIF service did not answer. Try again in a moment.")
    data = resp.json()
    items = [i for i in (_item(r) for r in data.get("data", [])) if i]
    total = (data.get("pagination") or {}).get("total_count", 0)
    return GifPage(items=items, next=offset + PAGE if offset + PAGE < min(total, 500) else None)


@router.get("/mine", response_model=GifLists)
async def mine(user: User = Depends(get_current_user)) -> GifLists:
    """My recently sent and favourite stickers / GIFs (the same on every device)."""
    prefs = await _prefs(user)
    return GifLists(recent=prefs.recent, favourites=prefs.favourites)


@router.put("/favourites", response_model=GifLists)
async def add_favourite(entry: GifEntry, user: User = Depends(get_current_user)) -> GifLists:
    """Add a sticker / GIF to my favourites (adding one that is already there just moves it to the front)."""
    entry = checked_gif(entry)
    prefs = await _prefs(user)
    prefs.favourites = [entry, *[f for f in prefs.favourites if not (f.id == entry.id and f.kind == entry.kind)]][:MAX_FAVOURITES]
    await prefs.save()
    await _changed(user)
    return GifLists(recent=prefs.recent, favourites=prefs.favourites)


@router.delete("/favourites/{kind}/{gif_id}", response_model=GifLists)
async def remove_favourite(kind: Kind, gif_id: str, user: User = Depends(get_current_user)) -> GifLists:
    prefs = await _prefs(user)
    prefs.favourites = [f for f in prefs.favourites if not (f.id == gif_id and f.kind == kind)]
    await prefs.save()
    await _changed(user)
    return GifLists(recent=prefs.recent, favourites=prefs.favourites)


@router.post("/import", response_model=FileOut, status_code=status.HTTP_201_CREATED)
async def import_gif(body: ImportBody, user: User = Depends(get_current_user), storage: Storage = Depends(get_storage)) -> File:
    """Save the picked sticker / GIF as an image file owned by the sender; it is then sent like any photo."""
    if not GIPHY_MEDIA.match(body.url):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "That is not a sticker or GIF from the picker")
    try:
        async with httpx.AsyncClient(timeout=15, follow_redirects=False) as http:
            resp = await http.get(body.url)
    except httpx.HTTPError:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "Could not download it. Try again in a moment.")
    mime = resp.headers.get("content-type", "image/gif").split(";")[0].strip()
    if resp.status_code != 200 or not mime.startswith("image/"):
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "Could not download it. Try again in a moment.")
    if len(resp.content) > MAX_GIF_BYTES:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "That one is too large to send. Pick another.")
    ext = {"image/gif": "gif", "image/webp": "webp", "image/png": "png"}.get(mime, "gif")
    name = f"{body.kind}-{re.sub(r'[^A-Za-z0-9]+', '-', body.title).strip('-')[:40] or 'picked'}.{ext}"
    stored = await storage.save(name, io.BytesIO(resp.content), MAX_GIF_BYTES)
    entry = None
    if body.id and GIPHY_MEDIA.match(body.preview_url):
        entry = GifEntry(id=body.id, kind=body.kind, title=body.title, preview_url=body.preview_url, url=body.url, width=body.width, height=body.height)
    record = File(owner_id=user.id, name=name, mime=mime, size=stored.size, kind="upload", storage_key=stored.storage_key, url="", giphy=entry)
    await record.insert()
    record.url = f"/api/v1/files/{record.id}/download"
    await record.save()
    if entry:  # sending it makes it one of my recent ones (newest first, the last 30)
        prefs = await _prefs(user)
        prefs.recent = [entry, *[r for r in prefs.recent if not (r.id == entry.id and r.kind == entry.kind)]][:MAX_RECENT]
        await prefs.save()
        await _changed(user)
    return record
