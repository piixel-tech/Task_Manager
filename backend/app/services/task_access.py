"""Who may open a task's detail page: the person who created it (assigned it), its assignees, the head or admin picked to
review a submission of it, and any admin. Everyone else sees only the task card (title, assignee, status, due date) in lists."""
from typing import Iterable

from beanie import PydanticObjectId
from fastapi import HTTPException, status

from app.core.permissions import can
from app.models import Asset, File, Requirement, Subfolder, Task, TaskReview, User

NO_ACCESS = "Only people on this task can see its details"


async def participants_of(tasks: Iterable[Task]) -> dict[PydanticObjectId, set[PydanticObjectId]]:
    """task id -> the people on it, for many tasks with one query."""
    tasks = list(tasks)
    people = {t.id: {t.created_by, *t.assignee_ids} for t in tasks}
    if tasks:
        for r in await TaskReview.find({"task_id": {"$in": list(people)}}).to_list():
            people[r.task_id].add(r.approver_id)
        # A task with a Frame.io video also belongs to its subfolder's head(s): they are told about the client's change requests.
        linked = [t for t in tasks if t.frameio]
        if linked:
            heads = {s.id: s.head_ids for s in await Subfolder.find({"_id": {"$in": list({t.subfolder_id for t in linked})}}).to_list()}
            for t in linked:
                people[t.id].update(heads.get(t.subfolder_id, []))
    return people


async def participant_ids(task: Task) -> set[PydanticObjectId]:
    return (await participants_of([task]))[task.id]


async def require_task_access(task: Task, user: User) -> None:
    """403 unless the user is on the task. Used by every API that shows a task's details."""
    if user.role != "admin" and user.id not in await participant_ids(task):
        raise HTTPException(status.HTTP_403_FORBIDDEN, NO_ACCESS)


async def task_files_hidden(file: File, user: User) -> bool:
    """True for a file that only belongs to tasks (attachments, submission files) the user is not on. A file a requirement shares, or
    one the user uploaded, is not hidden by this: those have their own rules."""
    if file.owner_id == user.id or user.role == "admin":
        return False
    asset = await Asset.find_one({"file_id": file.id})
    if asset is not None:  # an Assets Dump file: only people who can open that subfolder
        sub = await Subfolder.get(asset.subfolder_id)
        return not (sub is not None and can(user, "asset.view", sub))
    tasks = {t.id: t for t in await Task.find({"asset_ids": file.id}).to_list()}
    review_task_ids = [r.task_id for r in await TaskReview.find({"$or": [{"file_ids": file.id}, {"comment_file_ids": file.id}]}).to_list() if r.task_id not in tasks]
    if review_task_ids:
        tasks.update({t.id: t for t in await Task.find({"_id": {"$in": review_task_ids}}).to_list()})
    if not tasks:
        return False
    if await Requirement.find_one({"$or": [{"attachment_ids": file.id}, {"history.attachment_ids": file.id}]}):
        return False
    return not any(user.id in people for people in (await participants_of(tasks.values())).values())
