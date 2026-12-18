"""Files from connected apps on a task: which apps can be attached, the file picker, and add / remove on a task."""
from beanie import PydanticObjectId
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status

from app.core.deps import get_current_user
from app.core.permissions import require
from app.integrations import registry
from app.integrations.base import IntegrationError
from app.models import User
from app.schemas.app_link import AppLinkIn, LinkAppOut
from app.schemas.frameio import BrowseItem, BrowseOut
from app.schemas.task import TaskOut
from app.services import app_links
from app.services.tasks import task_outs

router = APIRouter(tags=["app-links"])


@router.get("/app-links/apps", response_model=list[LinkAppOut])
async def connected_apps(user: User = Depends(get_current_user)) -> list[LinkAppOut]:
    """The apps this person's company has connected and whose files can be attached. Connecting stays in Settings > Connected apps."""
    require(user, "app.attach")
    out = []
    for p in registry.all_providers():
        if p.linkable and (sources := await p.sources(user)):
            out.append(LinkAppOut(key=p.key, name=p.name, can_browse=p.can_browse, sources=sources))
    return out


@router.get("/app-links/{provider_key}/browse", response_model=BrowseOut)
async def browse(provider_key: str, request: Request, user: User = Depends(get_current_user)) -> BrowseOut:
    require(user, "app.attach")
    p = registry.get(provider_key)
    if p is None or not p.linkable or not p.can_browse:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "That app has no file picker")
    params = {k: v[:200] for k, v in request.query_params.items() if k != "source"}
    try:
        out = await p.browse(user, None, params, request.query_params.get("source"))
    except IntegrationError as exc:
        raise HTTPException(exc.code, exc.message) from exc
    if out is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "That app has no file picker")
    return BrowseOut(level=out["level"], items=[BrowseItem(**i) for i in out["items"]])


@router.post("/tasks/{task_id}/app-links", response_model=TaskOut)
async def add_link(task_id: PydanticObjectId, body: AppLinkIn, user: User = Depends(get_current_user)) -> TaskOut:
    task = await app_links.attach(await app_links.editable_task(task_id, user), user, body)
    return (await task_outs([task], user))[0]


@router.delete("/tasks/{task_id}/app-links", response_model=TaskOut)
async def remove_link(
    task_id: PydanticObjectId, provider: str = Query(max_length=40), external_id: str = Query(max_length=500), user: User = Depends(get_current_user)
) -> TaskOut:
    task = await app_links.detach(await app_links.editable_task(task_id, user), user, provider, external_id)
    return (await task_outs([task], user))[0]
