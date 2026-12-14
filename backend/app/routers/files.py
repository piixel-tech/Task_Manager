import io
import mimetypes
from datetime import timedelta
from pathlib import PurePath

from beanie import PydanticObjectId
from fastapi import APIRouter, Depends, HTTPException, Query, Response, UploadFile, status
from fastapi import File as FormFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse
from PIL import Image, ImageOps

from app.core.config import settings
from app.core.deps import get_current_user
from app.core.security import _create_token, decode_token
from app.models import File, User
from app.schemas.file import FileOut, LinkCreate
from app.services.checklist import files_in_use
from app.services.client_access import client_can_open_file
from app.services.client_work import client_delivered_file
from app.services.signoff import client_review_file
from app.services.task_access import NO_ACCESS, task_files_hidden
from app.services.storage import FileTooLarge, Storage, get_storage, safe_filename
from app.services.uploads import refetch_giphy

router = APIRouter(prefix="/files", tags=["files"], dependencies=[Depends(get_current_user)])
# No sign-in header: the signed address from `/{file_id}/link` is the permission.
public_router = APIRouter(prefix="/files", tags=["files"])

LINK_VALID = timedelta(hours=1)
# Shown in the browser; anything else (HTML, SVG...) is only ever saved, so an upload can never run as a page here.
INLINE_MIMES = ("image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "image/bmp", "application/pdf")

BLOCKED_EXTENSIONS = {".exe", ".bat", ".sh", ".msi"}
THUMB_MIMES = {"image/jpeg", "image/png", "image/webp"}  # gifs may be animated and svgs are vectors: those are always sent as they are


def _thumbnail(path, width: int) -> bytes | None:
    """The image scaled down to `width` px (never up), as WebP. None when it cannot be read or is already smaller."""
    try:
        with Image.open(path) as img:
            img = ImageOps.exif_transpose(img)
            if img.width <= width:
                return None
            img.thumbnail((width, width * 4))
            if img.mode not in ("RGB", "RGBA"):
                img = img.convert("RGBA" if "transparency" in img.info else "RGB")
            out = io.BytesIO()
            img.save(out, "WEBP", quality=80)
            return out.getvalue()
    except Exception:
        return None


async def _get_or_404(file_id: PydanticObjectId) -> File:
    file = await File.get(file_id)
    if file is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "File not found")
    return file


async def _check_read(file: File, user: User) -> None:
    if user.role == "client":
        if await client_delivered_file(user, file):  # the final files of a completed task they can see
            return
        if await client_review_file(user, file):  # what they were asked to approve
            return
        if not await client_can_open_file(user, file):
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Insufficient permissions")
    if await task_files_hidden(file, user):
        raise HTTPException(status.HTTP_403_FORBIDDEN, NO_ACCESS)


@router.post("", response_model=list[FileOut], status_code=status.HTTP_201_CREATED)
async def upload_files(
    files: list[UploadFile] = FormFile(...),
    user: User = Depends(get_current_user),
    storage: Storage = Depends(get_storage),
) -> list[File]:
    names = [safe_filename(f.filename) for f in files]
    for name in names:
        if PurePath(name).suffix.lower() in BLOCKED_EXTENSIONS:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, f"File type not allowed: {name}")

    max_bytes = settings.MAX_UPLOAD_MB * 1024 * 1024
    saved: list[File] = []
    try:
        for upload, name in zip(files, names):
            try:
                stored = await storage.save(name, upload.file, max_bytes)
            except FileTooLarge:
                raise HTTPException(
                    status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                    f"{name} exceeds the {settings.MAX_UPLOAD_MB} MB limit",
                )
            mime = upload.content_type or mimetypes.guess_type(name)[0] or "application/octet-stream"
            record = File(
                owner_id=user.id,
                name=name,
                mime=mime,
                size=stored.size,
                kind="upload",
                storage_key=stored.storage_key,
                url="",
            )
            await record.insert()
            record.url = f"/api/v1/files/{record.id}/download"
            await record.save()
            saved.append(record)
    except BaseException:
        # All-or-nothing: don't leave half a batch behind.
        for record in saved:
            await storage.delete(record.storage_key)
            await record.delete()
        raise
    return saved


@router.post("/link", response_model=FileOut, status_code=status.HTTP_201_CREATED)
async def create_link(body: LinkCreate, user: User = Depends(get_current_user)) -> File:
    record = File(
        owner_id=user.id,
        name=body.title.strip() or str(body.url)[:200],
        mime="text/uri-list",
        size=0,
        kind="link",
        url=str(body.url),
    )
    await record.insert()
    return record


@router.get("/{file_id}", response_model=FileOut)
async def get_file(file_id: PydanticObjectId, user: User = Depends(get_current_user)) -> File:
    file = await _get_or_404(file_id)
    await _check_read(file, user)
    return file


@router.get("/{file_id}/link")
async def file_link(file_id: PydanticObjectId, user: User = Depends(get_current_user)) -> dict:
    """A one-hour address the browser can open by itself, so a file shows (or saves) as it arrives instead of after it has all arrived."""
    file = await _get_or_404(file_id)
    await _check_read(file, user)
    if file.kind != "upload" or not file.storage_key:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Links have nothing to download")
    return {"url": f"/files/{file.id}/open?t={_create_token(str(file.id), 'file', LINK_VALID)}"}


@public_router.get("/{file_id}/open", include_in_schema=False)
async def open_file(
    file_id: PydanticObjectId,
    t: str,
    download: bool = False,
    storage: Storage = Depends(get_storage),
) -> Response:
    if decode_token(t, "file") != str(file_id):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "This link has expired. Open the file again.")
    file = await _get_or_404(file_id)
    path = await storage.local_path(file.storage_key) if file.storage_key else None
    if path is None and file.storage_key and await refetch_giphy(file, storage):
        path = await storage.local_path(file.storage_key)
    if path is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "File is missing from storage")
    mime = file.mime
    if mime == "application/octet-stream":  # some uploads arrive without a real type; the name says what they are
        mime = mimetypes.guess_type(file.name)[0] or mime
    inline = not download and (mime in INLINE_MIMES or mime.startswith(("video/", "audio/")))
    return FileResponse(
        path,
        media_type=mime,
        filename=file.name,
        content_disposition_type="inline" if inline else "attachment",
        headers={"Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff"},
    )


@router.get("/{file_id}/download")
async def download_file(
    file_id: PydanticObjectId,
    w: int | None = Query(default=None, ge=32, le=1600, description="Photos only: a smaller copy this many px wide, for thumbnails"),
    storage: Storage = Depends(get_storage),
    user: User = Depends(get_current_user),
) -> Response:
    file = await _get_or_404(file_id)
    await _check_read(file, user)
    if file.kind != "upload" or not file.storage_key:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Links have nothing to download")
    path = await storage.local_path(file.storage_key)
    if path is None and await refetch_giphy(file, storage):  # a sticker / GIF whose bytes were lost comes back from its source
        path = await storage.local_path(file.storage_key)
    if path is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "File is missing from storage")
    if w and file.mime in THUMB_MIMES:
        thumb = await run_in_threadpool(_thumbnail, path, w)
        if thumb is not None:
            return Response(thumb, media_type="image/webp", headers={"Cache-Control": "private, max-age=86400"})
    return FileResponse(path, media_type=file.mime, filename=file.name)


@router.delete("/{file_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_file(
    file_id: PydanticObjectId,
    user: User = Depends(get_current_user),
    storage: Storage = Depends(get_storage),
) -> None:
    file = await _get_or_404(file_id)
    if file.owner_id != user.id and user.role != "admin":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the owner or an admin can delete this file")
    if file.id in await files_in_use([file.id]):
        return  # a requirement or another task still shares it: dropping it from one place must not delete it from the others
    if file.storage_key:
        await storage.delete(file.storage_key)
    await file.delete()
