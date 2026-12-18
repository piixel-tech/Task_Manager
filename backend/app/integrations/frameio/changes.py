"""Frame.io webhook: check it really came from Frame.io, then turn comment events into client changes on the linked tasks.

The route answers at once; `process_event` runs in the background. Frame.io's payload carries only ids, so the comment is fetched.
Everything here is safe to run twice for the same event: items are unique per (task, comment) and events are remembered.
"""
import hashlib
import hmac
import logging
import re
import time
from datetime import datetime, timezone

from beanie import PydanticObjectId
from pymongo.errors import DuplicateKeyError

from app.integrations.base import IntegrationError
from app.integrations.frameio import service
from app.models import ClientChange, FrameioEvent, IntegrationConnection, Subfolder, Task, User
from app.models.frameio import ChangeReply
from app.services.tasks import notify_task

log = logging.getLogger(__name__)

MAX_AGE_SECONDS = 300
FALLBACK_FPS = 24  # V4 does not expose a frame rate: a bare frame number is read at this speed
_TIMECODE = re.compile(r"^(\d{1,3}):(\d{2}):(\d{2})[:;.](\d{2,3})$")


# --- Signature -----------------------------------------------------------------------------------------------------
def sign(secret: str, timestamp: str, body: bytes) -> str:
    return "v0=" + hmac.new(secret.encode(), b"v0:" + timestamp.encode() + b":" + body, hashlib.sha256).hexdigest()


def signature_ok(secrets: list[str], timestamp: str | None, signature: str | None, body: bytes, now: float | None = None) -> bool:
    if not timestamp or not signature:
        return False
    try:
        age = abs((now if now is not None else time.time()) - int(timestamp))
    except ValueError:
        return False
    if age > MAX_AGE_SECONDS:  # a captured request can't be replayed later
        return False
    return any(hmac.compare_digest(sign(s, timestamp, body), signature.strip()) for s in secrets)


# --- Timecodes -----------------------------------------------------------------------------------------------------
def seconds_of(timestamp: object) -> int | None:
    """Whole seconds into the video from what Frame.io sent: an HH:MM:SS:FF timecode (frames dropped) or a frame number."""
    if timestamp is None or timestamp == "":
        return None
    if isinstance(timestamp, str):
        m = _TIMECODE.match(timestamp.strip())
        if m:
            h, mi, s, _ = (int(x) for x in m.groups())
            return h * 3600 + mi * 60 + s
        if timestamp.strip().isdigit():
            timestamp = int(timestamp.strip())
        else:
            return None
    if isinstance(timestamp, (int, float)) and not isinstance(timestamp, bool):
        return max(0, int(timestamp) // FALLBACK_FPS)
    return None


def hms(seconds: int) -> str:
    return f"{seconds // 3600:02d}:{seconds % 3600 // 60:02d}:{seconds % 60:02d}"


def short(seconds: int) -> str:
    """01:23 for a moment under an hour, 1:02:03 after that (what the notification says)."""
    return f"{seconds // 60:02d}:{seconds % 60:02d}" if seconds < 3600 else f"{seconds // 3600}:{seconds % 3600 // 60:02d}:{seconds % 60:02d}"


def deep_link(link: dict, seconds: int | None) -> str:
    base = link.get("view_url") or ""
    if not base and link.get("project_id") and link.get("file_id"):
        base = f"https://next.frame.io/project/{link['project_id']}/view/{link['file_id']}"
    if not base:
        return ""
    return base if seconds is None else f"{base}{'&' if '?' in base else '?'}t={seconds}"


# --- Who is "us" ---------------------------------------------------------------------------------------------------
async def is_team_email(email: str) -> bool:
    """A teammate: a staff account with that address, or an address on a company domain (the domain of any staff account that
    signed up with a company address). Clients and everyone else are outside people."""
    email = (email or "").strip().lower()
    if not email or "@" not in email:
        return False
    if await User.find_one({"email": email, "role": {"$in": ["admin", "employee"]}}):
        return True
    domain = email.rsplit("@", 1)[1]
    return await User.find_one({"role": {"$in": ["admin", "employee"]}, "external_email": {"$ne": True}, "email": {"$regex": f"@{re.escape(domain)}$", "$options": "i"}}) is not None


# --- Handling ------------------------------------------------------------------------------------------------------
async def connection_for_account(account_id: str | None) -> list[IntegrationConnection]:
    if not account_id:
        return []
    return await IntegrationConnection.find({"provider": service.PROVIDER, "config.account_id": account_id}).to_list()


async def _remember(key: str) -> bool:
    """True the first time this event is seen."""
    try:
        await FrameioEvent(key=key).insert()
        return True
    except DuplicateKeyError:
        return False


def _parent_of(comment: dict) -> str | None | bool:
    """The parent comment's id, None for a top-level comment, False when this response doesn't say."""
    for key in ("parent_id", "parent_comment_id"):
        if key in comment:
            return comment[key] or None
    return False


async def _find_parent(conn: IntegrationConnection, file_id: str, comment_id: str) -> str | None:
    """Replies come nested in their parent when listing a file's comments; find the one that holds this comment."""
    auth = service.Auth(conn)
    account_id = conn.config.get("account_id")
    after = None
    for _ in range(5):
        params = {"include": "replies", "page_size": 100, **({"after": after} if after else {})}
        page = await auth.call("GET", f"/accounts/{account_id}/files/{file_id}/comments", params=params)
        for c in page.get("data") or []:
            if any(r.get("id") == comment_id for r in c.get("replies") or []):
                return c.get("id")
        nxt = (page.get("links") or {}).get("next")
        m = re.search(r"after=([^&]+)", nxt or "")
        if not m:
            return None
        after = m.group(1)
    return None


def _author(comment: dict) -> tuple[str, str]:
    owner = comment.get("owner") or {}
    return (owner.get("name") or "Client").strip(), (owner.get("email") or "").strip().lower()


async def process_event(payload: dict, request_timestamp: str = "") -> None:
    """Never raises: a webhook that fails here has already been answered, so the failure is only logged."""
    try:
        await _process(payload, request_timestamp)
    except Exception:  # noqa: BLE001
        log.exception("Frame.io event %s could not be processed", payload.get("type"))


async def _process(payload: dict, request_timestamp: str) -> None:
    etype = str(payload.get("type") or "")
    comment_id = str((payload.get("resource") or {}).get("id") or "")
    if not etype.startswith("comment.") or not comment_id:
        return
    # The company's login and a person's own may both see this account (and the same video): any working one can read the comment.
    conns = [c for c in await connection_for_account((payload.get("account") or {}).get("id")) if c.status == "connected"]
    if not conns:
        return

    if etype == "comment.deleted":
        if await _remember(f"{etype}:{comment_id}"):
            await _delete(comment_id)
        return

    data: dict = {}
    for conn in conns:  # the first login that can read the comment wins; the others are only a fallback
        try:
            data = (
                await service.Auth(conn).call(
                    "GET",
                    f"/accounts/{conn.config.get('account_id')}/comments/{comment_id}",
                    params={"timestamp_as_timecode": "true", "include": "owner"},
                )
            ).get("data") or {}
        except IntegrationError as exc:
            log.warning("Frame.io comment %s could not be read: %s", comment_id, exc.message)
            continue
        if data:
            break
    if not data:
        return

    stamp = data.get("completed_at") if etype in ("comment.completed", "comment.uncompleted") else (data.get("text_edited_at") or data.get("updated_at") or data.get("created_at"))
    if not await _remember(f"{etype}:{comment_id}:{stamp or request_timestamp}"):
        return

    file_id = str(data.get("file_id") or "")
    tasks = (
        await Task.find({"$or": [{"app_links": {"$elemMatch": {"provider": service.PROVIDER, "external_id": file_id}}}, {"frameio.file_id": file_id}]}).to_list() if file_id else []
    )
    if etype == "comment.completed":
        await _set_done(comment_id, True)
    elif etype == "comment.uncompleted":
        await _set_done(comment_id, False)
    elif etype == "comment.updated":
        await _update(comment_id, data)
    elif etype == "comment.created" and tasks:
        await _created(conn, tasks, data, file_id)


async def _set_done(comment_id: str, done: bool) -> None:
    await ClientChange.find({"comment_id": comment_id}).update({"$set": {"done": done, "updated_at": datetime.now(timezone.utc)}})


async def _delete(comment_id: str) -> None:
    await ClientChange.find({"comment_id": comment_id}).delete()
    await ClientChange.find({"replies.comment_id": comment_id}).update({"$pull": {"replies": {"comment_id": comment_id}}})


async def _update(comment_id: str, data: dict) -> None:
    now = datetime.now(timezone.utc)
    seconds = seconds_of(data.get("timestamp"))
    for item in await ClientChange.find({"comment_id": comment_id}).to_list():
        task = await Task.get(item.task_id)
        link = service.link_of(task, item.file_id) if task else {}
        item.text = data.get("text") or item.text
        item.seconds = seconds
        item.timecode = hms(seconds) if seconds is not None else ""
        item.link = deep_link(link, seconds)
        item.updated_at = now
        await item.save()
    for item in await ClientChange.find({"replies.comment_id": comment_id}).to_list():
        for r in item.replies:
            if r.comment_id == comment_id:
                r.text = data.get("text") or r.text
        item.updated_at = now
        await item.save()


async def _created(conn: IntegrationConnection, tasks: list[Task], data: dict, file_id: str) -> None:
    comment_id = str(data["id"])
    name, email = _author(data)
    team = await is_team_email(email)
    parent = _parent_of(data)
    if parent is False:
        try:
            parent = await _find_parent(conn, file_id, comment_id)
        except IntegrationError:
            parent = None
    seconds = seconds_of(data.get("timestamp"))
    text = (data.get("text") or "").strip()

    if parent:  # a reply: it joins its parent's thread
        items = await ClientChange.find({"comment_id": parent}).to_list()
        if items:
            reply = ChangeReply(comment_id=comment_id, text=text, author_name=name, author_email=email, is_team=team)
            for item in items:
                if all(r.comment_id != comment_id for r in item.replies):
                    await ClientChange.find({"_id": item.id}).update({"$push": {"replies": reply.model_dump()}, "$set": {"updated_at": datetime.now(timezone.utc)}})
            return
        # The parent was one of ours (or not stored): a reply from outside is still a request.
    if team:
        return

    for task in tasks:
        link = service.link_of(task, file_id)
        item = ClientChange(
            task_id=task.id,
            comment_id=comment_id,
            file_id=file_id,
            file_name=link.get("name", ""),
            text=text,
            author_name=name,
            author_email=email,
            timecode=hms(seconds) if seconds is not None else "",
            seconds=seconds,
            link=deep_link(link, seconds),
            done=bool(data.get("completed_at")),
        )
        try:
            await item.insert()
        except DuplicateKeyError:
            continue
        await _tell(task, item)


async def _tell(task: Task, item: ClientChange) -> None:
    """The assignee and the subfolder's head(s) hear about it; opening it lands on the item."""
    sub = await Subfolder.get(task.subfolder_id)
    recipients: list[PydanticObjectId] = [*task.assignee_ids, *(sub.head_ids if sub else [])]
    at = f" at {short(item.seconds)}" if item.seconds is not None else ""
    on = f" on {item.file_name}" if item.file_name else ""
    body = f"{item.author_name} requested a change{at}{on}: {item.text[:300]}"
    await notify_task(
        recipients,
        type="client_change",
        title=f"Client change: {task.title}",
        body=body,
        task=task,
        actor=None,
        page=f"tasks/{task.id}?change={item.id}",
    )
