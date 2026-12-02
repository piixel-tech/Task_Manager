import re
import uuid
from abc import ABC, abstractmethod
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import BinaryIO

import anyio

from app.core.config import settings

BACKEND_DIR = Path(__file__).resolve().parents[2]
CHUNK_SIZE = 1024 * 1024


class FileTooLarge(Exception):
    pass


@dataclass
class StoredFile:
    storage_key: str
    size: int


def safe_filename(name: str | None) -> str:
    """Strip any directory part and unsafe characters from a client-supplied name."""
    base = (name or "").replace("\\", "/").rsplit("/", 1)[-1]
    base = re.sub(r"[\x00-\x1f<>:\"|?*]", "", base).strip(" .")
    return base[:200] or "file"


class Storage(ABC):
    """Where uploaded bytes live. Implement this to move to S3/R2 later."""

    @abstractmethod
    async def save(self, name: str, source: BinaryIO, max_bytes: int) -> StoredFile:
        """Persist `source` and return its storage key. Raises FileTooLarge past max_bytes."""

    @abstractmethod
    async def delete(self, storage_key: str) -> None: ...

    @abstractmethod
    def get_path(self, storage_key: str) -> Path:
        """Where a local copy of the file lives (it may not exist yet on a remote backend: use `local_path`)."""

    async def local_path(self, storage_key: str) -> Path | None:
        """A path the file can be read or served from right now (a remote backend fetches it first), or None when it is missing."""
        path = self.get_path(storage_key)
        return path if path.is_file() else None

    async def exists(self, storage_key: str) -> bool:
        return (await self.local_path(storage_key)) is not None

    async def put(self, storage_key: str, path: Path) -> None:
        """Store an existing local file under a key it already has (moving files between backends)."""
        raise NotImplementedError


class LocalStorage(Storage):
    def __init__(self, root: Path) -> None:
        self.root = root.resolve()

    async def save(self, name: str, source: BinaryIO, max_bytes: int) -> StoredFile:
        now = datetime.now(timezone.utc)
        key = f"{now:%Y/%m}/{uuid.uuid4().hex}_{safe_filename(name)}"
        path = self.get_path(key)
        path.parent.mkdir(parents=True, exist_ok=True)

        def write() -> int:
            size = 0
            try:
                with open(path, "wb") as out:
                    while chunk := source.read(CHUNK_SIZE):
                        size += len(chunk)
                        if size > max_bytes:
                            raise FileTooLarge
                        out.write(chunk)
            except BaseException:
                path.unlink(missing_ok=True)
                raise
            return size

        size = await anyio.to_thread.run_sync(write)
        return StoredFile(storage_key=key, size=size)

    async def delete(self, storage_key: str) -> None:
        await anyio.to_thread.run_sync(lambda: self.get_path(storage_key).unlink(missing_ok=True))

    async def put(self, storage_key: str, path: Path) -> None:
        import shutil

        dest = self.get_path(storage_key)
        dest.parent.mkdir(parents=True, exist_ok=True)
        await anyio.to_thread.run_sync(shutil.copyfile, path, dest)

    def get_path(self, storage_key: str) -> Path:
        path = (self.root / storage_key).resolve()
        if not path.is_relative_to(self.root):
            raise ValueError("Invalid storage key")
        return path


class GridFSStorage(Storage):
    """Uploads kept in MongoDB (GridFS): they live as long as the database does, whatever happens to the web server's disk.

    The host's disk is wiped on every restart and deploy (Render's is), so files saved there were gone the next day: profile photos,
    stickers, attachments. Here the bytes are in Atlas; a copy is cached on disk only to serve them quickly, and is fetched again
    whenever the cache has been wiped."""

    BUCKET = "uploads"

    def __init__(self, cache_root: Path) -> None:
        self.cache = LocalStorage(cache_root)

    def _bucket(self):
        from motor.motor_asyncio import AsyncIOMotorGridFSBucket

        from app.models import File

        return AsyncIOMotorGridFSBucket(File.get_motor_collection().database, bucket_name=self.BUCKET)

    async def save(self, name: str, source: BinaryIO, max_bytes: int) -> StoredFile:
        now = datetime.now(timezone.utc)
        key = f"{now:%Y/%m}/{uuid.uuid4().hex}_{safe_filename(name)}"
        stream = self._bucket().open_upload_stream(key, metadata={"name": name})
        size = 0
        try:
            while chunk := await anyio.to_thread.run_sync(source.read, CHUNK_SIZE):
                size += len(chunk)
                if size > max_bytes:
                    raise FileTooLarge
                await stream.write(chunk)
            await stream.close()
        except BaseException:
            await stream.abort()
            raise
        return StoredFile(storage_key=key, size=size)

    async def put(self, storage_key: str, path: Path) -> None:
        stream = self._bucket().open_upload_stream(storage_key, metadata={"moved": True})
        try:
            with open(path, "rb") as source:
                while chunk := await anyio.to_thread.run_sync(source.read, CHUNK_SIZE):
                    await stream.write(chunk)
            await stream.close()
        except BaseException:
            await stream.abort()
            raise

    async def delete(self, storage_key: str) -> None:
        bucket = self._bucket()
        async for row in bucket.find({"filename": storage_key}):
            await bucket.delete(row._id)
        await self.cache.delete(storage_key)

    def get_path(self, storage_key: str) -> Path:
        return self.cache.get_path(storage_key)

    async def exists(self, storage_key: str) -> bool:
        return await self._bucket().find({"filename": storage_key}).limit(1).to_list(1) != []

    async def local_path(self, storage_key: str) -> Path | None:
        path = self.cache.get_path(storage_key)
        if path.is_file():
            return path
        if not await self.exists(storage_key):
            return None
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(path.suffix + f".{uuid.uuid4().hex[:6]}.part")  # never serve a half-written file
        try:
            with open(tmp, "wb") as out:
                await self._bucket().download_to_stream_by_name(storage_key, out)
            tmp.replace(path)
        finally:
            tmp.unlink(missing_ok=True)
        return path


def _upload_root() -> Path:
    root = Path(settings.UPLOAD_DIR)
    return root if root.is_absolute() else BACKEND_DIR / root


def backend_name() -> str:
    """"gridfs" in production unless STORAGE_BACKEND says otherwise; the local folder everywhere else (development, tests)."""
    return (settings.STORAGE_BACKEND or ("gridfs" if settings.ENVIRONMENT == "production" else "local")).lower()


_storage: Storage = GridFSStorage(_upload_root() / "_cache") if backend_name() == "gridfs" else LocalStorage(_upload_root())


def get_storage() -> Storage:
    return _storage
