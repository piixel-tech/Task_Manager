"""The Assets Dump: raw files and links a subfolder may need later (old footage, shoot files, brand files, references), so laptops can be cleared.

Not requirements, not deliverables. The database keeps the facts (name, type, tags, note, who, when, size); the bytes go to the
uploader's Google Drive, in a folder made for them (Project / Subfolder / Assets Dump), and to persistent storage when Google Drive is
not connected. Files come in pieces (so a big file is fine and can be paused), and are given back through the app, so who may see or
download one is decided here by the project's own permissions, not by Drive sharing. Delete moves an item to the 30-day trash.
"""
import mimetypes
import re
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import quote, urlparse

import httpx
import jwt
from beanie import PydanticObjectId
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import FileResponse, StreamingResponse
from starlette.background import BackgroundTask

from app.core.config import settings
from app.core.deps import get_current_user
from app.core.permissions import can, require
from app.integrations.google import client
from app.integrations.google.provider import has_service
from app.integrations.google.workspace import _call, _open
from app.models import Asset, AssetUpload, File, IntegrationConnection, Notification, Project, Subfolder, User
from app.schemas.asset import AssetEdit, AssetOut, AssetsPage, LinkAdd, UploadInit, UploadProgress, UploadStarted
from app.services.checklist import team_of
from app.services.live import refresh
from app.services.notify import notify
from app.services.projects import brief, get_project_or_404, get_subfolder_or_404, load_users, subfolders_of, visible_subfolders
from app.services.storage import _upload_root, get_storage
from app.services.trash import trash_asset

router = APIRouter(prefix="/assets", tags=["assets"])

CHUNK = 8 * 1024 * 1024  # a multiple of 256 KiB, which is what Google's upload sessions need
LINK_VALID = timedelta(hours=1)
MB = 1024 * 1024

_DESIGN = {".psd", ".ai", ".indd", ".fig", ".sketch", ".xd", ".eps", ".svg", ".prproj", ".aep", ".drp", ".blend", ".c4d", ".afdesign", ".afphoto", ".cdr", ".dwg"}
_ARCHIVE = {".zip", ".rar", ".7z", ".tar", ".gz", ".tgz", ".bz2", ".iso", ".dmg"}
_DOCUMENT = {".pdf", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx", ".txt", ".rtf", ".csv", ".md", ".odt", ".ods", ".odp", ".pages", ".numbers", ".key"}
_VIDEO = {".mov", ".mp4", ".mkv", ".avi", ".mxf", ".r3d", ".braw", ".webm", ".m4v", ".mts", ".prores"}
_AUDIO = {".wav", ".mp3", ".aac", ".flac", ".m4a", ".aiff", ".ogg"}
_IMAGE = {".jpg", ".jpeg", ".png", ".gif", ".webp", ".heic", ".tif", ".tiff", ".bmp", ".raw", ".cr2", ".cr3", ".nef", ".arw", ".dng"}


def group_of(name: str, mime: str, source: str) -> str:
    """The kind of thing it is, for the Type filter."""
    if source == "link":
        return "link"
    ext = Path(name.lower()).suffix
    if ext in _DESIGN:
        return "design"
    if mime.startswith("video/") or ext in _VIDEO:
        return "video"
    if mime.startswith("image/") or ext in _IMAGE:
        return "image"
    if mime.startswith("audio/") or ext in _AUDIO:
        return "audio"
    if ext in _ARCHIVE or "zip" in mime or "compressed" in mime:
        return "archive"
    if ext in _DOCUMENT or mime in ("application/pdf",) or mime.startswith(("text/", "application/vnd.ms-", "application/vnd.openxmlformats")):
        return "document"
    return "other"


def _previewable(group: str, mime: str) -> bool:
    return group in ("image", "video", "audio") or mime == "application/pdf"


def _clean_name(name: str) -> str:
    return re.sub(r"[\x00-\x1f<>:\"|?*]", "", name.replace("\\", "/").rsplit("/", 1)[-1]).strip(" .")[:200] or "file"


def _clean_dirs(path: str) -> list[str]:
    return [re.sub(r"[\x00-\x1f<>:\"|?*]", "", p).strip(" .")[:100] for p in path.replace("\\", "/").split("/") if p.strip(" .") and p not in (".", "..")][:20]


# --- Access ---------------------------------------------------------------------------------------------------------
def _sign(asset_id: PydanticObjectId) -> str:
    return jwt.encode({"type": "asset", "sub": str(asset_id), "exp": datetime.now(timezone.utc) + LINK_VALID}, settings.JWT_SECRET, algorithm=settings.JWT_ALGORITHM)


async def _scope(subfolder_id: PydanticObjectId, user: User, action: str) -> tuple[Subfolder, Project]:
    sub = await get_subfolder_or_404(subfolder_id)
    project = await get_project_or_404(sub.project_id)
    require(user, action, sub, siblings=await subfolders_of(sub.project_id), project=project)
    return sub, project


async def _asset(asset_id: PydanticObjectId, user: User, action: str = "asset.view") -> tuple[Asset, Subfolder]:
    asset = await Asset.get(asset_id)
    if asset is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "That item is not here any more")
    sub = await get_subfolder_or_404(asset.subfolder_id)
    require(user, action, sub, creator_id=asset.uploaded_by)
    return asset, sub


def _out(a: Asset, sub: Subfolder | None, viewer: User, people: dict) -> AssetOut:
    return AssetOut(
        id=a.id,
        project_id=a.project_id,
        subfolder_id=a.subfolder_id,
        subfolder_name=sub.name if sub else "",
        name=a.name,
        source=a.source,
        group=a.group,  # type: ignore[arg-type]
        mime=a.mime,
        size=a.size,
        tags=a.tags,
        note=a.note,
        folder=a.folder,
        url=a.url,
        uploaded_by=brief(people[a.uploaded_by]) if a.uploaded_by in people else None,
        created_at=a.created_at,
        can_delete=can(viewer, "asset.delete", sub, creator_id=a.uploaded_by),
        file_url=None if a.source == "link" else f"/assets/{a.id}/file?t={_sign(a.id)}",
        previewable=a.source != "link" and _previewable(a.group, a.mime),
    )


async def _outs(rows: list[Asset], viewer: User) -> list[AssetOut]:
    subs = {s.id: s for s in await Subfolder.find({"_id": {"$in": list({a.subfolder_id for a in rows})}}).to_list()}
    people = await load_users(a.uploaded_by for a in rows)
    return [_out(a, subs.get(a.subfolder_id), viewer, people) for a in rows]


async def drive_ready(user: User) -> bool:
    conn = await IntegrationConnection.find_one(IntegrationConnection.user_id == user.id, IntegrationConnection.provider == "google")
    return bool(conn and conn.status == "connected" and has_service(conn.scopes, "drive"))


# --- Listing -----------------------------------------------------------------------------------------------------------
@router.get("", response_model=AssetsPage)
async def list_assets(
    subfolder_id: PydanticObjectId | None = None,
    project_id: PydanticObjectId | None = None,
    q: str = Query("", max_length=100),
    type: str = Query("", max_length=20),
    tag: str = Query("", max_length=30),
    uploader: PydanticObjectId | None = None,
    sort: str = Query("new", pattern="^(new|old|name|size)$"),
    limit: int = Query(60, ge=1, le=200),
    skip: int = Query(0, ge=0),
    user: User = Depends(get_current_user),
) -> AssetsPage:
    """One subfolder's assets, or a whole project's (the subfolders the viewer can open). Search and filters narrow the list; the
    storage figure and the tags always describe everything in the place."""
    if (subfolder_id is None) == (project_id is None):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Give a subfolder or a project")
    if subfolder_id:
        sub, project = await _scope(subfolder_id, user, "asset.view")
        base: dict = {"subfolder_id": sub.id}
        can_add = can(user, "asset.add", sub)
        uploads_by = user
    else:
        project = await get_project_or_404(project_id)
        siblings = await subfolders_of(project.id)
        open_ids = [s.id for s in siblings if can(user, "asset.view", s, siblings=siblings, project=project)]
        if not open_ids:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Insufficient permissions")
        base = {"project_id": project.id, "subfolder_id": {"$in": open_ids}}
        can_add = any(can(user, "asset.add", s) for s in siblings)
        uploads_by = user
    coll = Asset.get_motor_collection()
    totals = await coll.aggregate([{"$match": base}, {"$group": {"_id": None, "bytes": {"$sum": "$size"}, "n": {"$sum": 1}}}]).to_list(1)
    tags = sorted(t for t in await coll.distinct("tags", base) if t)[:80]
    uploader_ids = await coll.distinct("uploaded_by", base)

    conditions: list[dict] = [base]
    if q.strip():
        rx = {"$regex": re.escape(q.strip()), "$options": "i"}
        conditions.append({"$or": [{"name": rx}, {"note": rx}, {"tags": rx}, {"folder": rx}]})
    if type:
        conditions.append({"group": type})
    if tag:
        conditions.append({"tags": tag.lower()})
    if uploader:
        conditions.append({"uploaded_by": uploader})
    query = {"$and": conditions}
    order = {"new": "-created_at", "old": "created_at", "name": "name", "size": "-size"}[sort]
    rows = await Asset.find(query).sort(order).skip(skip).limit(limit).to_list()
    people = await load_users(uploader_ids)
    return AssetsPage(
        items=await _outs(rows, user),
        total=await Asset.find(query).count(),
        count=totals[0]["n"] if totals else 0,
        used_bytes=totals[0]["bytes"] if totals else 0,
        tags=tags,
        uploaders=sorted((brief(p) for p in people.values()), key=lambda p: p.name.lower()),
        can_add=can_add,
        drive=await drive_ready(uploads_by),
    )


# --- Uploading (in pieces) ----------------------------------------------------------------------------------------------
_FOLDERS: dict[tuple, str] = {}  # (person, path) -> Drive folder id: the same folders are used for every file


async def _drive_folder(auth, user_id: PydanticObjectId, names: list[str]) -> str:
    parent: str | None = None
    path: tuple = ()
    for name in names:
        path = (*path, name)
        cached = _FOLDERS.get((user_id, path))
        if cached:
            parent = cached
            continue
        found = await auth.call(client.find_folder, name, parent)
        parent = found or await auth.call(client.create_folder, name, parent)
        _FOLDERS[(user_id, path)] = parent
    return parent  # type: ignore[return-value]


async def _start_drive(auth, user: User, names: list[str], name: str, mime: str, size: int) -> str:
    for attempt in (0, 1):
        try:
            folder = await _drive_folder(auth, user.id, names)
            return await auth.call(client.start_resumable_upload, name, folder, mime, size)
        except client.GoogleError as exc:
            if attempt == 0 and exc.status == 404:  # someone deleted the folder in Drive: make it again
                for key in [k for k in _FOLDERS if k[0] == user.id]:
                    del _FOLDERS[key]
                continue
            raise
    raise HTTPException(status.HTTP_502_BAD_GATEWAY, "Could not reach Google Drive")


@router.post("/uploads", response_model=UploadStarted, status_code=status.HTTP_201_CREATED)
async def start_upload(body: UploadInit, user: User = Depends(get_current_user)) -> UploadStarted:
    """Begin one file. It goes to the uploader's Google Drive when that is connected, otherwise to persistent storage."""
    sub, project = await _scope(body.subfolder_id, user, "asset.add")
    if body.size <= 0:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "That file is empty")
    if body.size > settings.ASSET_MAX_MB * MB:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, f"Files can be up to {settings.ASSET_MAX_MB // 1024 if settings.ASSET_MAX_MB >= 1024 else settings.ASSET_MAX_MB} {'GB' if settings.ASSET_MAX_MB >= 1024 else 'MB'}")
    name = _clean_name(body.name)
    dirs = _clean_dirs(body.folder)
    mime = body.mime or mimetypes.guess_type(name)[0] or "application/octet-stream"
    base = dict(user_id=user.id, project_id=project.id, subfolder_id=sub.id, name=name, mime=mime, size=body.size, folder="/".join(dirs), tags=body.tags, note=body.note.strip())

    if await drive_ready(user):
        session = await _call(user, "drive", lambda auth, conn: _start_drive(auth, user, [project.name, sub.name, "Assets Dump", *dirs], name, mime, body.size))
        up = await AssetUpload(**base, target="drive", session_url=session).insert()
        return UploadStarted(upload_id=up.id, chunk_size=CHUNK, target="drive")

    if body.size > settings.ASSET_STORAGE_MAX_MB * MB:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, f"Google Drive is not connected, so files can be up to {settings.ASSET_STORAGE_MAX_MB} MB. Connect Google in Settings > Connected apps to upload bigger ones.")
    tmp = _upload_root() / "_asset_tmp" / uuid.uuid4().hex
    tmp.parent.mkdir(parents=True, exist_ok=True)
    tmp.write_bytes(b"")
    up = await AssetUpload(**base, target="storage", temp_path=str(tmp)).insert()
    return UploadStarted(upload_id=up.id, chunk_size=CHUNK, target="storage")


async def _own_upload(upload_id: PydanticObjectId, user: User) -> AssetUpload:
    up = await AssetUpload.get(upload_id)
    if up is None or up.user_id != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "That upload is not in progress")
    return up


@router.get("/uploads/{upload_id}", response_model=UploadProgress)
async def upload_status(upload_id: PydanticObjectId, user: User = Depends(get_current_user)) -> UploadProgress:
    """How much has arrived: where to carry on after a pause or a dropped connection."""
    up = await _own_upload(upload_id, user)
    return UploadProgress(received=up.received, done=False)


@router.put("/uploads/{upload_id}", response_model=UploadProgress)
async def send_piece(upload_id: PydanticObjectId, request: Request, offset: int = Query(..., ge=0), user: User = Depends(get_current_user)) -> UploadProgress:
    up = await _own_upload(upload_id, user)
    if offset != up.received:
        raise HTTPException(status.HTTP_409_CONFLICT, f"Out of step: {up.received} bytes have arrived")
    data = await request.body()
    if not data or offset + len(data) > up.size:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "That piece does not fit the file")
    info: dict | None = None
    if up.target == "drive":
        try:
            info = await client.put_upload_piece(up.session_url or "", data, offset, up.size)
        except client.GoogleError as exc:
            raise HTTPException(status.HTTP_502_BAD_GATEWAY, f"Google Drive refused the upload: {exc.message or 'try again'}") from exc
    else:
        with open(up.temp_path or "", "ab") as out:
            out.write(data)
    up.received = offset + len(data)
    await up.save()
    if up.received < up.size:
        return UploadProgress(received=up.received, done=False)
    asset = await _finish(up, info, user)
    return UploadProgress(received=up.received, done=True, asset=(await _outs([asset], user))[0])


async def _finish(up: AssetUpload, info: dict | None, user: User) -> Asset:
    storage = get_storage()
    fields: dict = dict(project_id=up.project_id, subfolder_id=up.subfolder_id, name=up.name, mime=up.mime, size=up.size, tags=up.tags, note=up.note, folder=up.folder, uploaded_by=user.id)
    if up.target == "drive":
        info = info or {}
        asset = Asset(**fields, group=group_of(up.name, up.mime, "drive"), source="drive", drive_file_id=info.get("id"), drive_link=info.get("webViewLink"))
    else:
        key = f"{datetime.now(timezone.utc):%Y/%m}/{uuid.uuid4().hex}_{up.name}"
        await storage.put(key, Path(up.temp_path or ""))
        Path(up.temp_path or "").unlink(missing_ok=True)
        record = await File(owner_id=user.id, name=up.name, mime=up.mime, size=up.size, kind="upload", storage_key=key, url="").insert()
        record.url = f"/api/v1/files/{record.id}/download"
        await record.save()
        asset = Asset(**fields, group=group_of(up.name, up.mime, "storage"), source="storage", file_id=record.id)
    await asset.insert()
    await up.delete()
    await _announce(asset, user)
    return asset


@router.delete("/uploads/{upload_id}", status_code=status.HTTP_204_NO_CONTENT)
async def cancel_upload(upload_id: PydanticObjectId, user: User = Depends(get_current_user)) -> None:
    """Give up on a file part-way: what arrived is thrown away."""
    up = await _own_upload(upload_id, user)
    if up.temp_path:
        Path(up.temp_path).unlink(missing_ok=True)
    await up.delete()


async def _announce(asset: Asset, user: User) -> None:
    """Open Assets Dump screens update at once; the team is told once per burst of uploads, not once per file."""
    sub = await Subfolder.get(asset.subfolder_id)
    if sub is None:
        return
    await refresh("assets", team_of(sub), actor_id=user.id, subfolder_id=str(sub.id), project_id=str(asset.project_id))
    link_tail = f"/projects/{asset.project_id}?tab=assets&sub={sub.id}"
    others = [m for m in team_of(sub) if m != user.id]
    if not others:
        return
    recent = datetime.now(timezone.utc) - timedelta(minutes=10)
    if await Notification.find_one({"type": "assets_added", "actor_id": user.id, "link": {"$regex": f"sub={sub.id}$"}, "created_at": {"$gte": recent}}):
        return
    people = await load_users(others)
    for role, base in (("admin", "/admin"), ("employee", "/app")):
        ids = [p.id for p in people.values() if p.role == role and p.is_active]
        if ids:
            await notify(ids, type="assets_added", title=f"New in Assets Dump: {sub.name}", body=f"{user.name} added {asset.name}.", link=base + link_tail, actor_id=user.id, mute_key=f"subfolder:{sub.id}")


# --- Links, editing, deleting ----------------------------------------------------------------------------------------------
@router.post("/links", response_model=AssetOut, status_code=status.HTTP_201_CREATED)
async def add_link(body: LinkAdd, user: User = Depends(get_current_user)) -> AssetOut:
    sub, project = await _scope(body.subfolder_id, user, "asset.add")
    url = body.url.strip()
    parsed = urlparse(url if "://" in url else f"https://{url}")
    if parsed.scheme not in ("http", "https") or not parsed.netloc or " " in parsed.netloc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "That is not a web address")
    url = parsed.geturl()
    asset = await Asset(
        project_id=project.id, subfolder_id=sub.id, name=(body.name.strip() or parsed.netloc)[:200], source="link", group="link",
        mime="text/uri-list", tags=body.tags, note=body.note.strip(), url=url, uploaded_by=user.id,
    ).insert()
    await _announce(asset, user)
    return (await _outs([asset], user))[0]


@router.patch("/{asset_id}", response_model=AssetOut)
async def edit_asset(asset_id: PydanticObjectId, body: AssetEdit, user: User = Depends(get_current_user)) -> AssetOut:
    """Rename, retag or change the note: the uploader, a head of the subfolder or an admin."""
    asset, sub = await _asset(asset_id, user, "asset.delete")
    changes = body.model_dump(exclude_unset=True)
    if asset.source == "link" and changes.get("name") is not None:
        # A link's title is only words: "/", ":" and "?" stay (a file name would lose them).
        asset.name = (changes["name"].strip() or urlparse(asset.url or "").netloc)[:200]
    elif changes.get("name"):
        asset.name = _clean_name(changes["name"])
        asset.group = group_of(asset.name, asset.mime, asset.source)
    if changes.get("tags") is not None:
        asset.tags = changes["tags"]
    if changes.get("note") is not None:
        asset.note = changes["note"].strip()
    await asset.save()
    await refresh("assets", team_of(sub), actor_id=user.id, subfolder_id=str(sub.id), project_id=str(asset.project_id))
    return (await _outs([asset], user))[0]


@router.delete("/{asset_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_asset(asset_id: PydanticObjectId, user: User = Depends(get_current_user)) -> None:
    """The uploader, a head or an admin. It waits in the Trash for 30 days (an admin can bring it back), then it is gone for good."""
    asset, sub = await _asset(asset_id, user, "asset.delete")
    await trash_asset(asset, user)
    await refresh("assets", team_of(sub), actor_id=user.id, subfolder_id=str(sub.id), project_id=str(asset.project_id))
    others = {asset.uploaded_by, *sub.head_ids} - {user.id}
    if others:
        await notify(list(others), type="assets_deleted", title=f"Removed from Assets Dump: {sub.name}", body=f"{user.name} removed {asset.name}.", link=f"/app/projects/{asset.project_id}?tab=assets", actor_id=user.id, mute_key=f"subfolder:{sub.id}")


# --- Opening a file ------------------------------------------------------------------------------------------------------
def _disposition(name: str, download: bool) -> str:
    return f"{'attachment' if download else 'inline'}; filename*=UTF-8''{quote(name)}"


@router.get("/{asset_id}/file", include_in_schema=False)
async def open_file(asset_id: PydanticObjectId, request: Request, t: str = Query(...), download: bool = False):
    """The file itself, for an <img>, <video> or a download. The address carries a one-hour signed token made when the list was read
    by someone allowed to see it (so no sign-in header is needed here, and a copied address stops working)."""
    try:
        claims = jwt.decode(t, settings.JWT_SECRET, algorithms=[settings.JWT_ALGORITHM])
    except jwt.PyJWTError:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "This address has expired. Open the item again.")
    if claims.get("type") != "asset" or claims.get("sub") != str(asset_id):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "This address is not valid")
    asset = await Asset.get(asset_id)
    if asset is None or asset.source == "link":
        raise HTTPException(status.HTTP_404_NOT_FOUND, "That item is not here any more")
    if asset.source == "storage":
        record = await File.get(asset.file_id) if asset.file_id else None
        path = await get_storage().local_path(record.storage_key) if record and record.storage_key else None
        if path is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "The file is missing from storage")
        return FileResponse(path, media_type=asset.mime or "application/octet-stream", headers={"Content-Disposition": _disposition(asset.name, download)})

    owner = await User.get(asset.uploaded_by)
    try:
        if owner is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Its owner is gone")
        auth, _ = await _open(owner, "drive")
        token = await auth.token()
    except HTTPException as exc:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, f"This file is in {owner.name if owner else 'its uploader'}'s Google Drive, which cannot be reached right now. Ask them to reconnect Google in Settings > Connected apps.") from exc
    headers = {"Authorization": f"Bearer {token}"}
    if request.headers.get("range"):
        headers["Range"] = request.headers["range"]
    http = httpx.AsyncClient(timeout=None)
    resp = await http.send(
        http.build_request("GET", f"{client.DRIVE_API}/files/{quote(asset.drive_file_id or '', safe='')}", params={"alt": "media", "supportsAllDrives": "true"}, headers=headers),
        stream=True,
    )
    if resp.status_code not in (200, 206):
        await resp.aclose()
        await http.aclose()
        raise HTTPException(status.HTTP_404_NOT_FOUND if resp.status_code == 404 else status.HTTP_502_BAD_GATEWAY, "Google Drive could not give the file back. It may have been moved or deleted there.")
    out = {"Content-Disposition": _disposition(asset.name, download), "Accept-Ranges": "bytes"}
    for h in ("content-length", "content-range"):
        if resp.headers.get(h):
            out[h.title()] = resp.headers[h]

    async def close() -> None:
        await resp.aclose()
        await http.aclose()

    return StreamingResponse(resp.aiter_raw(), status_code=resp.status_code, media_type=asset.mime or "application/octet-stream", headers=out, background=BackgroundTask(close))
