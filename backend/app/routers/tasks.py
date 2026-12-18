from datetime import date

from beanie import PydanticObjectId
from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.core.config import settings
from app.core.deps import get_current_user, require_role
from app.core.permissions import can, require
from app.core.timeutil import today_local
from app.integrations.runner import schedule_push
from app.models import File, Project, Requirement, Subfolder, Task, TaskReview, TimeLog, User
from app.models.chat import ChatMessage
from app.models.task import Assignment, Priority, TaskStatus
from app.schemas.task import FilterPerson, FilterProject, FilterSubfolder, MyTaskFilterOptions, ProgressSet, ReminderRun, TaskCreate, TaskOut, TaskUpdate, TimeLogOut, TimerResult
from app.schemas.project import ClientVisibility
from app.services import app_links, richtext
from app.services.clients import ping_clients
from app.services.activity import log_task
from app.services.chat import member_group, publish_message
from app.services.projects import get_project_or_404, get_subfolder_or_404, subfolders_of, visible_subfolder_ids
from app.services.reminders import run_reminders
from app.services.task_access import require_task_access
from app.services.task_scopes import SCOPES, Due, Scope, counts as scope_counts, due_query, scope_query, search_query
from app.services.trash import trash_task
from app.services.tasks import (
    check_assets,
    check_assignee,
    copy_file,
    delete_tasks,
    begin_timer,
    get_task_or_404,
    notify_task,
    set_assignees,
    stop_timers,
    task_outs,
    workable_task,
)

router = APIRouter(prefix="/tasks", tags=["tasks"])


def _description(text: str, html: bool) -> tuple[str, bool]:
    """(what to store, is it HTML). Rich descriptions are cleaned and must still say something."""
    if not html:
        return text, False
    clean = richtext.sanitize(text)
    if not richtext.read(clean)[0]:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Add a description: it is required")
    return clean, True


async def _viewable(task: Task, user: User) -> Subfolder | None:
    """Raise 403 unless the user may see the task. Returns its subfolder (None if gone)."""
    sub = await Subfolder.get(task.subfolder_id)
    siblings = await subfolders_of(task.project_id)
    require(user, "task.view", sub, siblings=siblings, target_id=task.target_for(user.id))
    return sub


async def _one(task: Task, user: User) -> TaskOut:
    return (await task_outs([task], user))[0]


@router.get("", response_model=list[TaskOut])
async def list_tasks(
    project_id: PydanticObjectId | None = None,
    subfolder_id: PydanticObjectId | None = None,
    assignee_id: PydanticObjectId | None = None,
    task_status: TaskStatus | None = Query(None, alias="status"),
    priority: Priority | None = None,
    mine: bool = False,
    scope: Scope | None = None,
    q: str | None = None,
    due: Due | None = None,
    limit: int = Query(200, ge=1, le=500),
    skip: int = Query(0, ge=0),
    user: User = Depends(get_current_user),
) -> list[TaskOut]:
    """Admins see every task. Team members see tasks in the subfolders they can open plus tasks assigned to them.

    `scope` (the Tasks page views: created, assigned, by_me, review, all) replaces that rule with the page's own: only tasks the person
    is on (an admin's "all" is every task). `q` searches titles and `due` filters by due date, both in the database."""
    if user.role == "client":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Insufficient permissions")

    conditions: list[dict] = []
    if scope:
        conditions.append(await scope_query(user, scope))
    elif user.role != "admin":
        ids = await visible_subfolder_ids(user)  # only subfolders they can open, plus tasks handed to them
        conditions.append({"$or": [{"subfolder_id": {"$in": ids}}, {"assignee_ids": user.id}]})
    if project_id:
        conditions.append({"project_id": project_id})
    if subfolder_id:
        conditions.append({"subfolder_id": subfolder_id})
    if mine:
        conditions.append({"assignee_ids": user.id})
    elif assignee_id:
        conditions.append({"assignee_ids": assignee_id})
    if q and q.strip():
        conditions.append(search_query(q))
    if due:
        conditions.append(due_query(due))
    if task_status:
        conditions.append({"status": task_status})
    if priority:
        conditions.append({"priority": priority})

    query = Task.find({"$and": conditions} if conditions else {})
    tasks = await query.sort("-created_at").skip(skip).limit(limit).to_list()
    return await task_outs(tasks, user)


@router.get("/counts")
async def task_counts(user: User = Depends(get_current_user)) -> dict[str, dict[str, int]]:
    """Per Tasks view: pending, upcoming, in_progress, overdue and their total. Completed tasks are not counted."""
    if user.role == "client":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Insufficient permissions")
    return await scope_counts(user)


@router.get("/filter-options", response_model=MyTaskFilterOptions)
async def my_filter_options(user: User = Depends(get_current_user)) -> MyTaskFilterOptions:
    """The projects and subfolders the Tasks filters offer: only those holding a task I am on (the "all" view)."""
    if user.role == "client":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Insufficient permissions")
    pairs = await Task.aggregate(
        [{"$match": await scope_query(user, "all")}, {"$group": {"_id": {"p": "$project_id", "s": "$subfolder_id"}}}]
    ).to_list()
    sub_ids = [r["_id"]["s"] for r in pairs]
    subs = {s.id: s for s in await Subfolder.find({"_id": {"$in": sub_ids}}).to_list()}
    projects = {p.id: p for p in await Project.find({"_id": {"$in": list({r["_id"]["p"] for r in pairs})}}).to_list()}
    people: list[FilterPerson] = []
    if user.role == "admin":
        ids = await Task.get_motor_collection().distinct("assignee_ids", await scope_query(user, "team"))
        people = sorted((FilterPerson(id=u.id, name=u.name) for u in await User.find({"_id": {"$in": ids}}).to_list()), key=lambda p: p.name.lower())
    return MyTaskFilterOptions(
        people=people,
        projects=sorted((FilterProject(id=p.id, name=p.name) for p in projects.values()), key=lambda p: p.name.lower()),
        subfolders=sorted(
            (FilterSubfolder(id=s.id, name=s.name, project_id=s.project_id) for s in subs.values() if s.project_id in projects),
            key=lambda s: s.name.lower(),
        ),
    )


@router.post("", response_model=TaskOut, status_code=status.HTTP_201_CREATED)
async def create_task(body: TaskCreate, user: User = Depends(get_current_user)) -> TaskOut:
    """Admin: assign anyone. Head: members and other heads of their subfolder. Employee: only themselves."""
    sub = await get_subfolder_or_404(body.subfolder_id)
    people: list[User] = []
    for uid in body.assignee_ids or []:  # employees may only pick themselves, heads their subfolder's people: checked for each
        require(user, "task.assign", sub, target_id=uid)
        people.append(await check_assignee(uid))
    req = None
    if body.from_requirement_id:
        req = await Requirement.get(body.from_requirement_id)
        if req is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Requirement not found")
        project = await get_project_or_404(req.project_id)
        if req.deleted_at is not None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Requirement not found")
        tags = await subfolders_of(project.id)
        require(user, "requirement.convert", next((s for s in tags if s.id == req.subfolder_id), None), siblings=tags, project=project)
    # The requirement's own files and links can be attached as they are: the task points at the same stored files.
    await check_assets(body.asset_ids, user, shared=req.attachment_ids if req else ())
    description, is_html = _description(body.description, body.html)
    owner_project = await Project.get(sub.project_id)
    links = await app_links.resolve_many(user, owner_project.company_id if owner_project else None, body.app_links)  # read before saving: one bad link stops the create

    source = group = None
    if body.from_message_id:
        source = await ChatMessage.get(body.from_message_id)
        if source is None or user.id in source.deleted_for:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Message not found")
        group = await member_group(source.group_id, user)  # you can only turn messages you can read into tasks
        if source.deleted_for_all or source.type == "approval":
            raise HTTPException(status.HTTP_409_CONFLICT, "This message can't be turned into a task")
        if source.task_id:
            raise HTTPException(status.HTTP_409_CONFLICT, "A task was already created from this message")

    asset_ids = list(dict.fromkeys(body.asset_ids))
    if source and source.file_id and (original := await File.get(source.file_id)):
        asset_ids.append((await copy_file(original, user)).id)  # the message's file becomes the task's own attachment


    task = Task(
        subfolder_id=sub.id,
        project_id=sub.project_id,
        title=body.title,
        description=description,
        description_html=is_html,
        assignee_id=body.assignee_ids[0],
        assignee_ids=body.assignee_ids,
        assignments=[Assignment(user_id=uid, seen=uid == user.id) for uid in body.assignee_ids] if len(body.assignee_ids) > 1 else [],
        created_by=user.id,
        start_date=body.start_date,
        due_date=body.due_date,
        priority=body.priority,
        asset_ids=asset_ids,
        app_links=links,
        source_group_id=group.id if group else None,
        source_message_id=source.id if source else None,
        requirement_id=req.id if req else None,
        assignee_seen=body.assignee_ids[0] == user.id,
        client_visible=body.client_visible,
    )
    await task.insert()

    if source:  # one task per message; claim it atomically so two people can't both win
        claimed = await ChatMessage.find({"_id": source.id, "task_id": None}).update({"$set": {"task_id": task.id}})
        if not claimed or claimed.modified_count != 1:
            await delete_tasks([task])
            raise HTTPException(status.HTTP_409_CONFLICT, "A task was already created from this message")
        await publish_message(group, await ChatMessage.get(source.id), "chat:message_update")

    for l in links:
        await log_task(task, user, f"linked the {app_links.provider_name(l.provider)} file “{l.name or 'file'}”")
    await log_task(task, user, "created this task from a chat message" if source else f"created this task from the requirement “{req.title}”" if req else "created this task")
    others = [p for p in people if p.id != user.id]
    if others:
        await log_task(task, user, f"assigned this task to {', '.join(p.name for p in others)}")

    schedule_push(task.assignee_ids)
    due = f" · due {task.due_date}" if task.due_date else ""
    await notify_task(
        task.assignee_ids,
        type="task_assigned",
        title=f"New task: {task.title}",
        body=f"Assigned by {user.name}{due}.",
        task=task,
        actor=user,
    )
    return await _one(task, user)


@router.get("/unseen-count")
async def unseen_count(user: User = Depends(get_current_user)) -> dict[str, int]:
    """Tasks someone else handed to you that you haven't opened yet (the nav badge)."""
    return {
        "count": await Task.find(
            {"$or": [{"assignee_id": user.id, "assignee_seen": False, "assignee_ids": {"$size": 1}}, {"assignments": {"$elemMatch": {"user_id": user.id, "seen": False}}}]}
        ).count()
    }


@router.post("/{task_id}/seen", status_code=status.HTTP_204_NO_CONTENT)
async def mark_seen(task_id: PydanticObjectId, user: User = Depends(get_current_user)) -> None:
    """The assignee opened the task. Anyone else is a no-op."""
    await Task.find({"_id": task_id, "assignee_id": user.id, "assignee_seen": False, "assignee_ids": {"$size": 1}}).update({"$set": {"assignee_seen": True}})
    await Task.find({"_id": task_id, "assignments": {"$elemMatch": {"user_id": user.id, "seen": False}}}).update({"$set": {"assignments.$.seen": True}})


@router.get("/{task_id}", response_model=TaskOut)
async def get_task(task_id: PydanticObjectId, user: User = Depends(get_current_user)) -> TaskOut:
    task = await get_task_or_404(task_id)
    await require_task_access(task, user)  # the creator / assigner, the assignee, the reviewer and any admin
    return await _one(task, user)


@router.patch("/{task_id}", response_model=TaskOut)
async def update_task(task_id: PydanticObjectId, body: TaskUpdate, user: User = Depends(get_current_user)) -> TaskOut:
    task = await get_task_or_404(task_id)
    sub = await Subfolder.get(task.subfolder_id)
    require(user, "task.edit_details", sub, creator_id=task.created_by, target_id=task.target_for(user.id))
    if task.status == "approved":
        raise HTTPException(status.HTTP_409_CONFLICT, "An approved task can't be edited")

    changes = body.model_dump(exclude_unset=True)
    old_assignee = task.assignee_id
    old_ids = list(task.assignee_ids)
    changed: list[str] = []
    added: list = []
    removed: list = []

    wanted = changes.get("assignee_ids") or ([changes["assignee_id"]] if changes.get("assignee_id") else None)
    if wanted and set(wanted) != set(old_ids):
        wanted = list(dict.fromkeys(wanted))
        if await TaskReview.find({"task_id": task.id, "decision": "pending", "submitted_by": {"$in": [i for i in old_ids if i not in wanted]}}).count():
            raise HTTPException(status.HTTP_409_CONFLICT, "Decide the pending review before taking someone off this task")
        if not task.multi and len(wanted) == 1 and task.status == "submitted":
            raise HTTPException(status.HTTP_409_CONFLICT, "Decide the pending review before reassigning this task")
        require(user, "task.edit", sub, creator_id=task.created_by)  # handing a task over stays with whoever could before
        new_people = {}
        for uid in wanted:
            if uid not in old_ids:
                require(user, "task.assign", sub, target_id=uid)
            new_people[uid] = await check_assignee(uid)
        added, removed = set_assignees(task, wanted, user.id)
        changed.append("assignees" if len(wanted) > 1 or len(old_ids) > 1 else "assignee")
    if "asset_ids" in changes and changes["asset_ids"] is not None:
        new_ids = list(dict.fromkeys(changes["asset_ids"]))
        await check_assets([a for a in new_ids if a not in task.asset_ids], user)
        added = [a for a in new_ids if a not in task.asset_ids]
        if added:
            await log_task(task, user, f"added {len(added)} attachment{'s' if len(added) != 1 else ''}")
        if new_ids != task.asset_ids:
            task.asset_ids = new_ids
            changed.append("attachments")
    if changes.get("description") is not None:
        new_desc, new_html = _description(changes["description"], bool(changes.get("html")))
        if (new_desc, new_html) != (task.description, task.description_html):
            task.description, task.description_html = new_desc, new_html
            changed.append("description")
    for field, label in (("title", "title"), ("priority", "priority")):
        if changes.get(field) is not None and changes[field] != getattr(task, field):
            setattr(task, field, changes[field])
            changed.append(label)
    if "start_date" in changes and (changes["start_date"] or None) != task.start_date:
        await log_task(task, user, f"changed the start date from {task.start_date or 'none'} to {changes['start_date'] or 'none'}")
        task.start_date = changes["start_date"] or None
        changed.append("start date")
    if "due_date" in changes and (changes["due_date"] or None) != task.due_date:
        await log_task(task, user, f"changed the due date from {task.due_date or 'none'} to {changes['due_date'] or 'none'}")
        task.due_date = changes["due_date"]
        task.last_reminded_on = None  # a new date may need a fresh reminder today
        changed.append("due date")

    await task.save()
    schedule_push([*task.assignee_ids, *old_ids])

    if added or removed:
        names = {u.id: u.name for u in await User.find({"_id": {"$in": [*added, *removed]}}).to_list()}
        if added and removed and len(old_ids) == 1 and len(task.assignee_ids) == 1:
            await log_task(task, user, f"reassigned this task from {names.get(removed[0], 'someone')} to {names.get(added[0], 'someone')}")
        else:
            if added:
                await log_task(task, user, f"added {', '.join(names.get(i, 'someone') for i in added)} to this task")
            if removed:
                await log_task(task, user, f"took {', '.join(names.get(i, 'someone') for i in removed)} off this task")
        for gone in removed:
            await stop_timers(task_id=task.id, user_id=gone)  # their session ends with the handover
        if added:
            await notify_task(added, type="task_assigned", title=f"New task: {task.title}", body=f"Assigned by {user.name}.", task=task, actor=user)
        if removed:
            await notify_task(
                removed,
                type="task_unassigned",
                title=f"Task reassigned: {task.title}",
                body=f"{user.name} moved this task to someone else." if added else f"{user.name} took you off this task.",
                task=task,
                actor=user,
            )
        changed = [c for c in changed if not c.startswith("assignee")]
    if changed:
        await notify_task(
            [i for i in task.assignee_ids if i not in added],
            type="task_updated",
            title=f"Task updated: {task.title}",
            body=f"{user.name} changed the {', '.join(changed)}.",
            task=task,
            actor=user,
        )
    return await _one(task, user)


@router.patch("/{task_id}/client-visibility", response_model=TaskOut)
async def set_client_visibility(task_id: PydanticObjectId, body: ClientVisibility, user: User = Depends(get_current_user)) -> TaskOut:
    """Hide from client: whoever may edit the task. Allowed on an approved task too."""
    task = await get_task_or_404(task_id)
    sub = await Subfolder.get(task.subfolder_id)
    require(user, "task.edit", sub, creator_id=task.created_by)
    if task.client_visible != body.client_visible:
        await Task.find({"_id": task.id}).update({"$set": {"client_visible": body.client_visible}})
        task.client_visible = body.client_visible
        project = await get_project_or_404(task.project_id)
        await ping_clients(project.client_ids)
        await notify_task(
            [task.created_by, *task.assignee_ids],
            actor=user,
            type="task_client_visibility",
            title=f"“{task.title}” is now {'visible to' if body.client_visible else 'hidden from'} clients",
            body=f"{user.name} changed it.",
            task=task,
        )
    return await _one(task, user)


@router.delete("/{task_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_task(task_id: PydanticObjectId, user: User = Depends(get_current_user)) -> None:
    task = await get_task_or_404(task_id)
    sub = await Subfolder.get(task.subfolder_id)
    require(user, "task.edit", sub, creator_id=task.created_by)
    await trash_task(task, user)
    schedule_push(task.assignee_ids)
    await notify_task(
        task.assignee_ids,
        type="task_deleted",
        title=f"Task deleted: {task.title}",
        body=f"{user.name} deleted this task.",
        task=task,
        actor=user,
    )


# --- Progress and timer: the assignee only --------------------------------------------------------
@router.patch("/{task_id}/progress", response_model=TaskOut)
async def set_progress(task_id: PydanticObjectId, body: ProgressSet, user: User = Depends(get_current_user)) -> TaskOut:
    """The assignee sets 0-99. Approval is what takes a task to 100."""
    task = await workable_task(task_id, user)
    before = task.progress_of(user.id)
    if body.progress != before:
        await log_task(task, user, f"changed progress from {before}% to {body.progress}%")
    task.set_state(user.id, progress=body.progress)
    if task.status_of(user.id) == "todo" and body.progress > 0:
        task.set_state(user.id, "in_progress")
    await task.save()
    return await _one(task, user)


@router.post("/{task_id}/timer/start", response_model=TimerResult)
async def start_timer(task_id: PydanticObjectId, user: User = Depends(get_current_user)) -> TimerResult:
    """Start tracking time. A timer already running on another task is stopped first."""
    task = await workable_task(task_id, user)

    already = await TimeLog.find_one(TimeLog.task_id == task.id, TimeLog.user_id == user.id, TimeLog.running == True)  # noqa: E712
    if already:
        raise HTTPException(status.HTTP_409_CONFLICT, "The timer is already running on this task")

    stopped = await begin_timer(task, user)
    task = await get_task_or_404(task.id)
    return TimerResult(task=await _one(task, user), stopped_task_id=stopped[0].task_id if stopped else None)


@router.post("/{task_id}/timer/stop", response_model=TaskOut)
async def stop_timer(task_id: PydanticObjectId, user: User = Depends(get_current_user)) -> TaskOut:
    task = await get_task_or_404(task_id)
    sub = await Subfolder.get(task.subfolder_id)
    require(user, "task.stop", sub, target_id=task.target_for(user.id))  # allowed in any status (and in a read-only subfolder): always let people stop
    stopped = await stop_timers(task_id=task.id, user_id=user.id)
    if not stopped:
        raise HTTPException(status.HTTP_409_CONFLICT, "The timer is not running on this task")
    return await _one(await get_task_or_404(task.id), user)


@router.get("/{task_id}/time-logs", response_model=list[TimeLogOut])
async def time_logs(task_id: PydanticObjectId, user: User = Depends(get_current_user)) -> list[TimeLog]:
    task = await get_task_or_404(task_id)
    await _viewable(task, user)
    await require_task_access(task, user)
    return await TimeLog.find(TimeLog.task_id == task.id).sort("-started_at").to_list()


# --- Development helper ---------------------------------------------------------------------------------
if settings.ENVIRONMENT == "development":

    @router.post("/reminders/run", response_model=ReminderRun)
    async def run_reminders_now(
        today: date | None = Query(None, description="Pretend today is this date (YYYY-MM-DD)"),
        _: User = Depends(require_role("admin")),
    ) -> ReminderRun:
        """Dev only: run the daily reminder job right now."""
        day = today or today_local()
        return ReminderRun(day=day.isoformat(), sent=await run_reminders(day))
