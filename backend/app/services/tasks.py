"""Helpers shared by the tasks router and the reminder job."""
import asyncio
from datetime import datetime, timezone
from typing import Iterable

from beanie import PydanticObjectId
from fastapi import HTTPException, status
from pymongo.errors import DuplicateKeyError

from app.core.config import settings
from app.core.permissions import can, require
from app.core.timeutil import as_utc
from app.models import ClientChange, File, Project, Requirement, Subfolder, Task, TaskReview, TimeLog, User
from app.models import ChatGroup, ChatMessage
from app.models.task import OPEN_STATUSES, Assignment
from app.schemas.file import FileOut
from app.schemas.app_link import AppLinkOut
from app.services.link_states import key_of, link_states
from app.schemas.task import AssigneeOut, FrameioLinkOut, RequirementRef, TaskOut, TaskSource
from app.services import richtext
from app.services.activity import delete_activity, unresolved_counts
from app.services.checklist import delete_files
from app.services.chat import publish_message
from app.services.notify import notify
from app.services.projects import brief, load_users, subfolders_of, unique
from app.services.task_access import participants_of
from app.services.timer import publish_change
from app.services.storage import get_storage


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def link_for(user: User, task_id: PydanticObjectId, page: str | None = None) -> str:
    """Area-prefixed link: the task page, or `page` (e.g. "reviews") when given."""
    return f"{'/admin' if user.role == 'admin' else '/app'}/{page or f'tasks/{task_id}'}"


async def notify_task(
    user_ids: Iterable[PydanticObjectId], *, type: str, title: str, body: str, task: Task, actor: User | None, page: str | None = None
) -> None:
    """notify() with a link to the task that fits each recipient's area. The actor isn't told about their own action."""
    ids = [i for i in unique(user_ids) if not actor or i != actor.id]
    people = await load_users(ids)
    for person in people.values():
        if not person.is_active:
            continue
        await notify(
            [person.id], type=type, title=title, body=body, link=link_for(person, task.id, page), actor_id=actor.id if actor else None,
            mute_key=f"subfolder:{task.subfolder_id}" if getattr(task, "subfolder_id", None) else None,
        )


async def get_task_or_404(task_id: PydanticObjectId) -> Task:
    task = await Task.get(task_id)
    if task is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Task not found")
    return task


async def check_assets(asset_ids: list[PydanticObjectId], user: User, shared: Iterable[PydanticObjectId] = ()) -> None:
    """Attachments must exist and be the actor's own uploads/links (admins may attach any). `shared`: files the actor may
    attach as they are, because they can already open the thing they belong to (a requirement's files)."""
    shared = set(shared)
    ids = unique(asset_ids)
    if not ids:
        return
    found = {f.id: f for f in await File.find({"_id": {"$in": ids}}).to_list()}
    for fid in ids:
        f = found.get(fid)
        if f is None or (f.owner_id != user.id and user.role != "admin" and fid not in shared):
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Invalid attachment: upload the file or link first")


def set_assignees(task: Task, new_ids: list[PydanticObjectId], actor_id: PydanticObjectId) -> tuple[list[PydanticObjectId], list[PydanticObjectId]]:
    """Make `new_ids` the people on the task (the first is the "first assignee"). Each person keeps their own status and progress;
    someone added starts at To do; one who is taken off loses their part. Going from one assignee to several (or back) carries the
    task's state over. Returns (added, removed). The caller saves."""
    new_ids = list(dict.fromkeys(new_ids))
    old_ids = list(task.assignee_ids)
    added = [i for i in new_ids if i not in old_ids]
    removed = [i for i in old_ids if i not in new_ids]
    if not task.multi and len(old_ids) == 1:  # one person's state is the task's own: give it to them before it becomes per person
        task.assignments = [Assignment(user_id=old_ids[0], status=task.status, progress=task.progress)]
    keep = {a.user_id: a for a in task.assignments if a.user_id in new_ids}
    task.assignee_ids = new_ids
    task.assignee_id = new_ids[0]
    if len(new_ids) > 1:
        task.assignments = [keep.get(i) or Assignment(user_id=i, seen=i == actor_id) for i in new_ids]
        task.assignee_seen = True  # with several, "new" is kept per person
        task.recompute()
    else:  # back to one: their part becomes the task's own
        only = keep.get(new_ids[0])
        if only is not None:
            task.status, task.progress = only.status, only.progress  # type: ignore[assignment]
        task.assignments = []
        task.assignee_seen = new_ids[0] == actor_id or (not added)
    return added, removed


async def check_assignee(assignee_id: PydanticObjectId) -> User:
    person = await User.get(assignee_id)
    if person is None or not person.is_active or person.role not in ("admin", "employee"):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "The assignee must be an active team member")
    return person


async def copy_file(f: File, owner: User) -> File:
    """An independent copy of a file (own record, own stored bytes), so deleting the original can't take this one with it."""
    if f.kind == "link":
        copy = File(owner_id=owner.id, name=f.name, mime=f.mime, size=0, kind="link", url=f.url, drive=f.drive)
        return await copy.insert()
    storage = get_storage()
    path = await storage.local_path(f.storage_key)
    if path is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "The original file is missing from storage")
    with open(path, "rb") as source:
        stored = await storage.save(f.name, source, settings.MAX_UPLOAD_MB * 1024 * 1024)
    copy = File(owner_id=owner.id, name=f.name, mime=f.mime, size=stored.size, kind="upload", storage_key=stored.storage_key, url="")
    await copy.insert()
    copy.url = f"/api/v1/files/{copy.id}/download"
    return await copy.save()


# --- Timer ----------------------------------------------------------------------------------
async def stop_log(log: TimeLog, at: datetime | None = None, *, publish: bool = True) -> bool:
    """Close a running session and add it to the task total. False if someone else already did."""
    at = at or now_utc()
    seconds = max(0, int((at - as_utc(log.started_at)).total_seconds()))
    result = await TimeLog.find(TimeLog.id == log.id, TimeLog.running == True).update(  # noqa: E712
        {"$set": {"running": False, "ended_at": at, "seconds": seconds}}
    )
    if not result or result.modified_count != 1:
        return False
    await Task.find(Task.id == log.task_id).update({"$inc": {"total_seconds": seconds}})
    if publish:
        await publish_change(log.user_id, stopped=[log])
    return True


async def stop_timers(
    *, task_id: PydanticObjectId | None = None, user_id: PydanticObjectId | None = None, publish: bool = True
) -> list[TimeLog]:
    """Stop every running session matching the filter. Returns the sessions that were stopped."""
    filters = [TimeLog.running == True]  # noqa: E712
    if task_id:
        filters.append(TimeLog.task_id == task_id)
    if user_id:
        filters.append(TimeLog.user_id == user_id)
    stopped = []
    for log in await TimeLog.find(*filters).to_list():
        if await stop_log(log, publish=publish):
            stopped.append(log)
    return stopped


async def workable_task(task_id: PydanticObjectId, user: User) -> Task:
    """The task if `user` may work on it (they are the assignee) and it is still open; 403 / 404 / 409 otherwise."""
    task = await get_task_or_404(task_id)
    sub = await Subfolder.get(task.subfolder_id)
    require(user, "task.work", sub, target_id=task.target_for(user.id))
    mine = task.status_of(user.id)  # with several assignees each has their own status
    if mine not in OPEN_STATUSES:
        raise HTTPException(status.HTTP_409_CONFLICT, f"This task is {mine.replace('_', ' ')}")
    return task


async def begin_timer(task: Task, user: User) -> list[TimeLog]:
    """
    Close whatever `user` has running and open a session on `task`. Returns the sessions that were closed.

    One running session per person is enforced by the database (unique partial index on user_id), so two requests at the same
    moment (two tabs, a double click) cannot both win: the loser's insert is refused, it closes the winner's session and tries
    once more. The start time is the server clock, never the browser's.
    """
    stopped: list[TimeLog] = []
    for attempt in range(2):
        stopped += await stop_timers(user_id=user.id, publish=False)
        try:
            started = await TimeLog(task_id=task.id, user_id=user.id, subfolder_id=task.subfolder_id, started_at=now_utc()).insert()
            break
        except DuplicateKeyError:
            if attempt:
                raise HTTPException(status.HTTP_409_CONFLICT, "A timer is already running")
    if task.status_of(user.id) == "todo":
        task.set_state(user.id, "in_progress")
        await task.save()
    await publish_change(user.id, started=started, stopped=stopped)  # one message for the whole switch
    return stopped


# --- Output ------------------------------------------------------------------------------------
async def _requirement_refs(tasks: list[Task], projects: dict, viewer: User) -> dict[PydanticObjectId, RequirementRef]:
    """The "From requirement" link of each task, for the viewers who may open that project's requirements."""
    ids = unique(t.requirement_id for t in tasks if t.requirement_id)
    if not ids or viewer.role == "client":
        return {}
    reqs = {r.id: r for r in await Requirement.find({"_id": {"$in": ids}}).to_list()}
    tags: dict[PydanticObjectId, list] = {}
    out: dict[PydanticObjectId, RequirementRef] = {}
    for t in tasks:
        req = reqs.get(t.requirement_id) if t.requirement_id else None
        if req is not None and req.deleted_at is not None:
            req = None
        project = projects.get(req.project_id) if req else None
        if req is None or project is None:
            continue
        if req.project_id not in tags:
            tags[req.project_id] = await subfolders_of(project.id)
        tag = next((s for s in tags[req.project_id] if s.id == req.subfolder_id), None)
        if can(viewer, "requirement.view", tag, siblings=tags[req.project_id], project=project):
            out[t.id] = RequirementRef(id=req.id, title=req.title, project_id=req.project_id)
    return out


def _app_name(key: str) -> str:
    from app.integrations import registry  # late: the providers import the models this module sits beside

    p = registry.get(key)
    return p.name if p else key


def _link_out(l, states: dict, staff: bool) -> AppLinkOut:
    # Clients never see connection problems: they only open the link.
    key = key_of(l)
    state = states.get(key, "ok") if staff and key else "ok"
    return AppLinkOut(provider=l.provider, provider_name=_app_name(l.provider), external_id=l.external_id, name=l.name, view_url=l.view_url, scope=l.meta.get("scope"), state=state)


def _first_video(t: Task) -> FrameioLinkOut | None:
    """The first Frame.io video, for screens that still show one."""
    link = next((l for l in t.app_link_list() if l.provider == "frameio"), None)
    return FrameioLinkOut(file_id=link.external_id, name=link.name, view_url=link.view_url) if link else None


async def task_outs(tasks: list[Task], viewer: User) -> list[TaskOut]:
    """Build API output for many tasks with a handful of queries instead of a few per task."""
    if not tasks:
        return []
    task_ids = [t.id for t in tasks]
    # Eight independent lookups: asked together, so the wait is one round trip to the database, not eight in a row.
    people, file_rows, sub_rows, project_rows, running_rows, reviews, unresolved, group_rows, change_rows = await asyncio.gather(
        load_users([i for t in tasks for i in (*t.assignee_ids, t.created_by)]),
        File.find({"_id": {"$in": unique(a for t in tasks for a in t.asset_ids)}}).to_list(),
        Subfolder.find({"_id": {"$in": unique(t.subfolder_id for t in tasks)}}).to_list(),
        Project.find({"_id": {"$in": unique(t.project_id for t in tasks)}}).to_list(),
        TimeLog.find({"task_id": {"$in": task_ids}, "running": True}).to_list(),
        TaskReview.find({"task_id": {"$in": task_ids}}).to_list(),
        unresolved_counts(task_ids),
        ChatGroup.find({"_id": {"$in": unique(t.source_group_id for t in tasks if t.source_group_id)}}).to_list(),
        ClientChange.get_motor_collection().aggregate(
            [{"$match": {"task_id": {"$in": [t.id for t in tasks if t.has_link("frameio")]}}}, {"$group": {"_id": "$task_id", "total": {"$sum": 1}, "open": {"$sum": {"$cond": ["$done", 0, 1]}}}}]
        ).to_list(None),
    )
    change_counts = {r["_id"]: r for r in change_rows}
    link_state = await link_states([l for t in tasks for l in t.app_link_list()]) if viewer.role != "client" else {}
    files = {f.id: f for f in file_rows}
    subs = {s.id: s for s in sub_rows}
    projects = {p.id: p for p in project_rows}
    running: dict = {}
    for log in running_rows:
        running.setdefault(log.task_id, []).append(log)
    pending: dict = {}
    for r in reviews:
        if r.decision == "pending":
            pending.setdefault(r.task_id, []).append(r)
    rounds: dict = {}
    for r in reviews:
        rounds[r.task_id] = rounds.get(r.task_id, 0) + 1

    from app.services import signoff  # late: signoff uses this module

    groups = {g.id: g for g in group_rows}
    # Both need the answers above, not each other: asked together
    requirements, on_task = await asyncio.gather(_requirement_refs(tasks, projects, viewer), participants_of(tasks))

    now = now_utc()
    out = []
    for t in tasks:
        opens = viewer.role == "admin" or viewer.id in on_task[t.id]  # everyone else gets the card only: no description, files, source or requirement
        source_group = groups.get(t.source_group_id) if t.source_group_id else None
        logs = running.get(t.id, [])
        mine_on = viewer.id in t.assignee_ids
        log = next((x for x in logs if x.user_id == viewer.id), None) or (logs[0] if logs and not mine_on else None)  # my own timer, else anyone's
        sub = subs.get(t.subfolder_id)
        live = sum(int((now - as_utc(x.started_at)).total_seconds()) for x in logs)
        my_status = t.status_of(viewer.id) if mine_on else t.status  # an assignee sees their own status; everyone else the task's
        my_progress = t.progress_of(viewer.id) if mine_on else t.progress
        open_task = my_status in OPEN_STATUSES
        waiting = pending.get(t.id, [])
        review = next((r for r in waiting if signoff.can_decide(viewer, r, sub)), None) or (waiting[0] if waiting else None)
        done_n = sum(1 for uid in t.assignee_ids if t.status_of(uid) == "approved")
        out.append(
            TaskOut(
                id=t.id,
                project_id=t.project_id,
                project_name=projects[t.project_id].name if t.project_id in projects else "",
                subfolder_id=t.subfolder_id,
                subfolder_name=sub.name if sub else "",
                title=t.title,
                description=t.description if opens else "",
                description_html=t.description_html if opens else False,
                description_text=(richtext.read(t.description)[0] if t.description_html else t.description) if opens else "",
                unresolved_changes=unresolved.get(t.id, 0),
                frameio=_first_video(t) if opens else None,
                app_links=[_link_out(l, link_state, viewer.role != "client") for l in t.app_link_list()] if opens else [],
                client_changes_open=change_counts.get(t.id, {}).get("open", 0) if opens else 0,
                client_changes_total=change_counts.get(t.id, {}).get("total", 0) if opens else 0,
                requirement=requirements.get(t.id) if opens else None,
                source=TaskSource(group_id=source_group.id, group_name=source_group.name, message_id=t.source_message_id)
                if opens and source_group and t.source_message_id and can(viewer, "chat.member", source_group)
                else None,
                assignee=brief(people[t.assignee_id]) if t.assignee_id in people else None,
                assignees=[
                    AssigneeOut(
                        user=brief(people[uid]), status=t.status_of(uid), progress=t.progress_of(uid), timer_running=any(x.user_id == uid for x in logs)
                    )
                    for uid in t.assignee_ids
                    if uid in people
                ],
                assignees_done=done_n,
                assignees_total=len(t.assignee_ids),
                my_status=my_status if mine_on else None,
                created_by=brief(people[t.created_by]) if t.created_by in people else None,
                start_date=t.start_date,
                due_date=t.due_date,
                priority=t.priority,
                status=my_status,
                overall_status=t.status,
                progress=my_progress,
                assets=[FileOut.model_validate(files[a], from_attributes=True) for a in t.asset_ids if a in files] if opens else [],
                total_seconds=t.total_seconds + max(0, live),  # everyone's time on the task
                timer_running=log is not None,
                timer_started_at=as_utc(log.started_at) if log else None,
                created_at=t.created_at,
                can_edit=can(viewer, "task.edit", sub, creator_id=t.created_by) and t.status != "approved",
                client_visible=t.client_visible,
                can_set_client_visibility=can(viewer, "task.edit", sub, creator_id=t.created_by),
                can_edit_details=can(viewer, "task.edit_details", sub, creator_id=t.created_by, target_id=t.target_for(viewer.id)) and t.status != "approved",
                can_work=open_task and can(viewer, "task.work", sub, target_id=t.target_for(viewer.id)),
                pending_review_id=review.id if review else None,
                can_review=bool(review) and signoff.can_decide(viewer, review, sub),
                review_rounds=rounds.get(t.id, 0),
                approval_badges=signoff.badges([r for r in reviews if r.task_id == t.id], opens) if viewer.role != "client" else [],
                can_open=opens,
            )
        )
    return out


# --- Deleting -----------------------------------------------------------------------------------
async def delete_tasks(tasks: list[Task]) -> None:
    """Remove tasks with their timer sessions and attachments."""
    if not tasks:
        return
    storage = get_storage()
    ids = [t.id for t in tasks]
    await TimeLog.find({"task_id": {"$in": ids}}).delete()
    reviews = await TaskReview.find({"task_id": {"$in": ids}}).to_list()
    for f in await File.find({"_id": {"$in": unique(x for r in reviews for x in [*r.file_ids, *r.comment_file_ids])}}).to_list():
        if f.storage_key:
            await storage.delete(f.storage_key)
        await f.delete()
    await TaskReview.find({"task_id": {"$in": ids}}).delete()
    await ClientChange.find({"task_id": {"$in": ids}}).delete()
    await Task.find({"_id": {"$in": ids}}).delete()  # first, so their own references no longer count as "in use"
    await delete_files(unique(a for t in tasks for a in t.asset_ids))  # files a requirement still shares stay
    await delete_activity(task_ids=ids)
    # Messages these tasks were made from lose their "Task created" chip.
    for msg in await ChatMessage.find({"task_id": {"$in": ids}}).to_list():
        await ChatMessage.find({"_id": msg.id}).update({"$set": {"task_id": None}})
        group = await ChatGroup.get(msg.group_id)
        if group:
            await publish_message(group, await ChatMessage.get(msg.id), "chat:message_update")


async def delete_tasks_in_project(project_id: PydanticObjectId) -> None:
    await delete_tasks(await Task.find(Task.project_id == project_id).to_list())
