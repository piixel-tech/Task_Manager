"""What a signed-in client can reach, built on `can_client_access` (core/permissions.py)."""
from beanie import PydanticObjectId

from app.core.permissions import can_client_access
from app.services.chat import my_groups
from app.models import ChatGroup, ChatMessage, ClientApproval, DeliverablePlan, File, Project, Requirement, Subfolder, User, Workspace


async def client_projects(user: User) -> list[tuple[Project, list[Subfolder]]]:
    """The client's projects by name, each with only the subfolders they may see (oldest first)."""
    projects = await Project.find({"client_ids": user.id}).sort("name").to_list()
    subs = await Subfolder.find({"project_id": {"$in": [p.id for p in projects]}}).sort("+created_at").to_list()
    return [(p, visible_to_client(user, p, [s for s in subs if s.project_id == p.id])) for p in projects]


def visible_to_client(user: User, project: Project, siblings: list[Subfolder]) -> list[Subfolder]:
    return [s for s in siblings if can_client_access(user, project, s)]


async def _team_of_client(user: User) -> set[PydanticObjectId]:
    return {uid for _, subs in await client_projects(user) for s in subs for uid in (*s.head_ids, *s.member_ids)}


async def client_can_open_file(user: User, file: File) -> bool:
    """Files are fetched by id, so a client gets one only when something they can see holds it: their own upload, a message,
    approval or photo in one of their chats, a requirement they can read, a teammate's profile picture, or the workspace logo."""
    if file.owner_id == user.id:
        return True
    if await Workspace.find_one({"logo_file_id": file.id}):
        return True

    groups = await my_groups(user)
    ids = [g.id for g in groups]
    if any(g.icon_file_id == file.id for g in groups):
        return True
    if ids:
        shown = {"group_id": {"$in": ids}, "deleted_for_all": False, "$or": [{"file_id": file.id}, {"album.file_id": file.id}]}
        if await ChatMessage.find_one(shown) or await ClientApproval.find_one({"group_id": {"$in": ids}, "file_ids": file.id}):
            return True

    for plan in await DeliverablePlan.find({"items.versions.file_ids": file.id}).to_list():
        where = await Subfolder.get(plan.subfolder_id)
        if where is not None and can_client_access(user, await Project.get(where.project_id), where):
            return True

    for req in await Requirement.find({"deleted_at": None, "$or": [{"attachment_ids": file.id}, {"history.attachment_ids": file.id}]}).to_list():
        project = await Project.get(req.project_id)
        tag = await Subfolder.get(req.subfolder_id) if req.subfolder_id else None
        if (req.subfolder_id is None or tag is not None) and can_client_access(user, project, tag):
            return True

    owners = await User.find({"avatar_url": f"/api/v1/files/{file.id}/download"}).to_list()
    if not owners:
        return False
    known = await _team_of_client(user) | {m for g in groups for m in (*g.member_ids, *g.client_ids)}
    return any(o.role == "admin" or o.id in known for o in owners)
