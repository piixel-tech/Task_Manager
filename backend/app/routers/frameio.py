"""Frame.io: the webhook Frame.io posts to, the file picker, and a task's linked video and client changes."""
import json
import logging

from beanie import PydanticObjectId
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Request, Response, status

from app.core.deps import get_current_user
from app.core.permissions import require
from app.integrations.base import IntegrationError
from app.integrations.frameio import changes, service
from app.models import ClientChange, Project, Subfolder, Task, User
from app.models.frameio import FrameioLink
from app.schemas.frameio import BrowseItem, BrowseOut, ChangeDone, ChangeReplyOut, ClientChangeOut, FrameioLinkIn
from app.schemas.task import TaskOut
from app.services.activity import log_task
from app.services.task_access import require_task_access
from app.services.tasks import get_task_or_404, task_outs

log = logging.getLogger(__name__)
router = APIRouter(tags=["frameio"])


# --- The webhook (no sign-in: Frame.io proves itself with the signature) ----------------------------------------
@router.post("/integrations/frameio/webhook", status_code=status.HTTP_200_OK)
async def webhook(request: Request, background: BackgroundTasks) -> Response:
    body = await request.body()
    try:
        payload = json.loads(body)
    except ValueError:
        return Response(status_code=status.HTTP_400_BAD_REQUEST)
    if not isinstance(payload, dict):
        return Response(status_code=status.HTTP_400_BAD_REQUEST)
    timestamp = request.headers.get("x-frameio-request-timestamp")
    signature = request.headers.get("x-frameio-signature")
    account = payload.get("account")
    conns = await changes.connection_for_account(account.get("id") if isinstance(account, dict) else None)
    if not any(changes.signature_ok(service.secrets_of(c), timestamp, signature, body) for c in conns):
        return Response(status_code=status.HTTP_401_UNAUTHORIZED)  # nothing says why: an outsider learns nothing
    background.add_task(changes.process_event, payload, timestamp or "")  # answer now, work after
    return Response(status_code=status.HTTP_200_OK)


# --- Picking a video ------------------------------------------------------------------------------------------
async def _conn_for(user: User, company_id: PydanticObjectId | None = None):
    conn = await service.connection_for_company(company_id or user.company_id)
    if conn is None and company_id and company_id != user.company_id:
        conn = await service.connection_for_company(user.company_id)
    if conn is None or conn.status != "connected":
        raise HTTPException(status.HTTP_409_CONFLICT, "Frame.io isn't connected. An admin can connect it in Settings > Connected apps.")
    return conn


@router.get("/integrations/frameio/browse", response_model=BrowseOut)
async def browse(
    workspace_id: str | None = Query(None, max_length=64),
    project_id: str | None = Query(None, max_length=64),
    folder_id: str | None = Query(None, max_length=64),
    user: User = Depends(get_current_user),
) -> BrowseOut:
    require(user, "integration.manage")  # team members; clients never
    conn = await _conn_for(user)
    try:
        out = await service.browse(conn, workspace_id=workspace_id, project_id=project_id, folder_id=folder_id)
    except IntegrationError as exc:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, exc.message) from exc
    return BrowseOut(level=out["level"], items=[BrowseItem(**i) for i in out["items"]])


# --- A task's video and its client changes ----------------------------------------------------------------------
async def _editable(task_id: PydanticObjectId, user: User) -> Task:
    task = await get_task_or_404(task_id)
    sub = await Subfolder.get(task.subfolder_id)
    require(user, "task.edit_details", sub, creator_id=task.created_by, target_id=task.target_for(user.id))
    if task.status == "approved":
        raise HTTPException(status.HTTP_409_CONFLICT, "An approved task can't be edited")
    return task


@router.put("/tasks/{task_id}/frameio", response_model=TaskOut)
async def link_video(task_id: PydanticObjectId, body: FrameioLinkIn, user: User = Depends(get_current_user)) -> TaskOut:
    task = await _editable(task_id, user)
    file_id = service.parse_file_url(body.url) if body.url else (body.file_id or "").strip().lower()
    if not file_id:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "That doesn't look like a Frame.io video link")
    project = await Project.get(task.project_id)
    conn = await _conn_for(user, project.company_id if project else None)
    try:
        facts = await service.file_facts(conn, file_id)
    except IntegrationError as exc:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, exc.message) from exc
    task.frameio = FrameioLink(**facts)
    await task.save()
    await log_task(task, user, f"linked the Frame.io video “{task.frameio.name or 'video'}”")
    return (await task_outs([task], user))[0]


@router.delete("/tasks/{task_id}/frameio", response_model=TaskOut)
async def unlink_video(task_id: PydanticObjectId, user: User = Depends(get_current_user)) -> TaskOut:
    task = await _editable(task_id, user)
    if task.frameio:
        await log_task(task, user, f"unlinked the Frame.io video “{task.frameio.name or 'video'}”")
        task.frameio = None
        await task.save()  # changes already collected stay on the task
    return (await task_outs([task], user))[0]


def _out(c: ClientChange) -> ClientChangeOut:
    return ClientChangeOut(
        id=c.id, task_id=c.task_id, text=c.text, author_name=c.author_name, author_email=c.author_email, timecode=c.timecode, seconds=c.seconds,
        link=c.link, file_name=c.file_name, done=c.done, created_at=c.created_at,
        replies=[ChangeReplyOut(comment_id=r.comment_id, text=r.text, author_name=r.author_name, is_team=r.is_team, created_at=r.created_at) for r in c.replies],
    )


@router.get("/tasks/{task_id}/client-changes", response_model=list[ClientChangeOut])
async def list_changes(task_id: PydanticObjectId, user: User = Depends(get_current_user)) -> list[ClientChangeOut]:
    task = await get_task_or_404(task_id)
    await require_task_access(task, user)
    rows = await ClientChange.find({"task_id": task.id}).sort([("seconds", 1), ("created_at", 1)]).to_list()
    return [_out(c) for c in rows]


@router.patch("/tasks/{task_id}/client-changes/{change_id}", response_model=ClientChangeOut)
async def tick_change(task_id: PydanticObjectId, change_id: PydanticObjectId, body: ChangeDone, user: User = Depends(get_current_user)) -> ClientChangeOut:
    """Tick or untick in Task Manager. This does not complete the comment in Frame.io."""
    task = await get_task_or_404(task_id)
    await require_task_access(task, user)
    item = await ClientChange.find_one({"_id": change_id, "task_id": task.id})
    if item is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Change not found")
    item.done = body.done
    await item.save()
    return _out(item)
