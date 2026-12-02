"""Keeping uploads alive: moving old ones into the persistent store and bringing back what can be brought back.

Files used to be written to the web server's own disk, which the host wipes on every restart and deploy. New uploads go to the
persistent store (see `storage.py`); `migrate_uploads` runs at startup and copies over whatever is still on the old disk. A sticker or
GIF that was lost is fetched again from where it came from (its address is kept on the file). A photo that was only ever on the wiped
disk cannot be recovered: its owner has to upload it again.
"""
import io
import logging
import re

import httpx

from app.models import File
from app.services.storage import GridFSStorage, LocalStorage, Storage, _upload_root, get_storage

log = logging.getLogger(__name__)

GIPHY_MEDIA = re.compile(r"^https://(media\d*|i)\.giphy\.com/")
MAX_REFETCH_BYTES = 8 * 1024 * 1024


async def refetch_giphy(file: File, storage: Storage | None = None) -> bool:
    """Download a sticker / GIF again from Giphy and store it under the key the file already has. False when that is not possible."""
    storage = storage or get_storage()
    if not (file.giphy and file.storage_key and GIPHY_MEDIA.match(file.giphy.url)):
        return False
    try:
        async with httpx.AsyncClient(timeout=15, follow_redirects=False) as http:
            resp = await http.get(file.giphy.url)
    except httpx.HTTPError:
        return False
    if resp.status_code != 200 or len(resp.content) > MAX_REFETCH_BYTES:
        return False
    tmp = _upload_root() / "_restore" / file.storage_key
    tmp.parent.mkdir(parents=True, exist_ok=True)
    tmp.write_bytes(resp.content)
    try:
        if isinstance(storage, GridFSStorage):
            await storage.put(file.storage_key, tmp)
        else:
            dest = storage.get_path(file.storage_key)
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(resp.content)
    finally:
        tmp.unlink(missing_ok=True)
    return True


async def migrate_uploads() -> dict[str, int]:
    """Make sure every uploaded file's bytes are in the persistent store. Safe to run on every start: it only touches what is missing.
    Returns how many were moved, brought back from their source, and are lost."""
    storage = get_storage()
    counts = {"moved": 0, "restored": 0, "lost": 0}
    if not isinstance(storage, GridFSStorage):
        return counts
    old = LocalStorage(_upload_root())
    async for file in File.find({"kind": "upload", "storage_key": {"$ne": None}}):
        try:
            if await storage.exists(file.storage_key):
                continue
            path = old.get_path(file.storage_key)
            if path.is_file():
                await storage.put(file.storage_key, path)
                counts["moved"] += 1
            elif await refetch_giphy(file, storage):
                counts["restored"] += 1
            else:
                counts["lost"] += 1
        except Exception:  # noqa: BLE001 - one bad file must not stop the rest
            log.exception("Could not move upload %s", file.id)
    if any(counts.values()):
        log.warning("Uploads moved to the persistent store: %s", counts)
    return counts
