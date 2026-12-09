"""A client's mid-way changes for one subfolder (CLIENT_REWORK 3). They see and add their own requests, never the team's internal ones."""
from beanie import PydanticObjectId

from app.models import Subfolder, TaskActivity, User
from app.schemas.activity import ActivityCreate, ActivityList, ActivityOut
from app.services.activity import activity_outs, clean, subfolder_link
from app.services.notify import notify
from app.services.projects import load_users, unique
from app.services.tasks import check_assets

LIMIT = 200


def _locked(out: list[ActivityOut]) -> list[ActivityOut]:
    """A client only reads: no ticking off, no deleting."""
    return [o.model_copy(update={"can_resolve": False, "can_delete": False}) for o in out]


async def _client_ids(project_id: PydanticObjectId) -> set[PydanticObjectId]:
    from app.models import Project

    project = await Project.get(project_id)
    return set(project.client_ids) if project else set()


async def list_changes(user: User, sub: Subfolder) -> ActivityList:
    clients = await _client_ids(sub.project_id)
    rows = await TaskActivity.find({"subfolder_id": sub.id, "task_id": None, "kind": "change_request"}).sort("+created_at").limit(LIMIT * 2).to_list()
    mine_top = {r.id for r in rows if r.parent_id is None and r.author_id in clients}
    rows = [r for r in rows if r.id in mine_top or r.parent_id in mine_top]  # a client's requests and the team's replies under them
    open_n = sum(1 for r in rows if r.id in mine_top and not r.resolved)
    return ActivityList(items=_locked(await activity_outs(rows, user, sub, None)), unresolved=open_n, can_post=True)


async def post_change(user: User, sub: Subfolder, body: ActivityCreate) -> ActivityOut:
    if body.kind != "change_request" or body.parent_id or body.assigned_to:
        from fastapi import HTTPException, status

        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "You can post a new mid-way change here")
    await check_assets(body.file_ids, user)
    html, text, _ = clean(body.body, body.file_ids, label="mid-way change")
    row = await TaskActivity(
        task_id=None, subfolder_id=sub.id, project_id=sub.project_id, kind="change_request", body=html, text=text,
        file_ids=unique(body.file_ids), author_id=user.id,
    ).insert()
    people = await load_users([i for i in unique([*sub.head_ids, *sub.member_ids]) if i != user.id])
    for p in people.values():
        if p.is_active:
            await notify([p.id], type="change_request", title=f"{user.name} asked for a mid-way change on {sub.name}", body=text[:140],
                         link=subfolder_link(p, sub, row.id), actor_id=user.id, mute_key=f"subfolder:{sub.id}")
    return _locked(await activity_outs([row], user, sub, None))[0]
