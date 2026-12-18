"""Files from connected apps on a task: look them up, add, remove. Shared by the task routes, Create task and the old Frame.io routes."""
from beanie import PydanticObjectId
from fastapi import HTTPException, status

from app.core.permissions import require
from app.integrations import registry
from app.integrations.base import IntegrationError
from app.models import AppLink, Project, Subfolder, Task, User
from app.schemas.app_link import MAX_APP_LINKS, AppLinkIn
from app.services.activity import log_task
from app.services.tasks import get_task_or_404


def provider_name(key: str) -> str:
    p = registry.get(key)
    return p.name if p else key


async def resolve(user: User, company_id, item: AppLinkIn | tuple) -> AppLink:
    """Read one file's real name and address from its app. 404 for an app that can't be linked, the app's own words otherwise."""
    provider, url, external_id, source = (item.provider, item.url, item.external_id, item.source) if isinstance(item, AppLinkIn) else (*item, None)[:4]
    p = registry.get(provider)
    if p is None or not p.linkable:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "That app can't be linked")
    try:
        facts = await p.resolve_link(user, company_id, url=url, external_id=external_id, source=source)
    except IntegrationError as exc:
        raise HTTPException(exc.code, exc.message) from exc
    return AppLink(provider=p.key, external_id=facts["external_id"], name=facts.get("name", ""), view_url=facts.get("view_url", ""), meta=facts.get("meta", {}))


async def resolve_many(user: User, company_id, items: list[AppLinkIn]) -> list[AppLink]:
    """Everything picked in the Create task form, read before the task exists so one bad link stops the create. Same file twice counts once."""
    if items:
        require(user, "app.attach")
    out: list[AppLink] = []
    for item in items:
        link = await resolve(user, company_id, item)
        if not any(l.provider == link.provider and l.external_id == link.external_id for l in out):
            out.append(link)
    return out


async def editable_task(task_id: PydanticObjectId, user: User) -> Task:
    task = await get_task_or_404(task_id)
    sub = await Subfolder.get(task.subfolder_id)
    require(user, "task.edit_details", sub, creator_id=task.created_by, target_id=task.target_for(user.id))
    require(user, "app.attach")
    if task.status == "approved":
        raise HTTPException(status.HTTP_409_CONFLICT, "An approved task can't be edited")
    return task


async def company_of(task: Task):
    project = await Project.get(task.project_id)
    return project.company_id if project else None


async def attach(task: Task, user: User, item: AppLinkIn | tuple) -> Task:
    link = await resolve(user, await company_of(task), item)
    links = task.app_link_list()
    if any(l.provider == link.provider and l.external_id == link.external_id for l in links):
        raise HTTPException(status.HTTP_409_CONFLICT, "That file is already linked to this task")
    if len(links) >= MAX_APP_LINKS:
        raise HTTPException(status.HTTP_409_CONFLICT, f"A task can have up to {MAX_APP_LINKS} linked files")
    task.app_links = [*links, link]
    task.frameio = None  # a legacy video was folded into the list above
    await task.save()
    await log_task(task, user, f"linked the {provider_name(link.provider)} file “{link.name or 'file'}”")
    return task


async def detach(task: Task, user: User, provider: str, external_id: str | None = None) -> Task:
    """Remove one file (or, with no id, every file of that app). Client changes already collected stay on the task."""
    links = task.app_link_list()
    gone = [l for l in links if l.provider == provider and (external_id is None or l.external_id == external_id)]
    if not gone:
        return task
    task.app_links = [l for l in links if l not in gone]
    task.frameio = None
    await task.save()
    for l in gone:
        await log_task(task, user, f"unlinked the {provider_name(l.provider)} file “{l.name or 'file'}”")
    return task

