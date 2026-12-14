"""Admin > Clients: every client account, what they can open, and taking access away."""
from beanie import PydanticObjectId
from fastapi import APIRouter, Depends, HTTPException, status

from app.core.deps import require_role
from app.models import Project, User
from app.schemas.client import AdminClientRow, ClientProjectRef
from app.services import clients as svc

router = APIRouter(prefix="/clients", tags=["clients"])
admin_only = require_role("admin")


async def _client(user_id: PydanticObjectId) -> User:
    user = await User.get(user_id)
    if user is None or user.role != "client":
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Client not found")
    return user


@router.get("", response_model=list[AdminClientRow])
async def all_clients(admin: User = Depends(admin_only)) -> list[AdminClientRow]:
    people = await User.find({"role": "client"}).sort("+name").to_list()
    projects = await Project.find({"client_ids": {"$in": [u.id for u in people]}}).sort("name").to_list()
    seen = await svc.last_active(people)
    return [
        AdminClientRow(
            id=u.id, name=u.name, email=u.email, avatar_url=u.avatar_url, client_company=u.client_company, is_active=u.is_active,
            projects=[ClientProjectRef(id=p.id, name=p.name) for p in projects if u.id in p.client_ids], last_active=seen.get(u.id),
        )
        for u in people
    ]


@router.delete("/{user_id}/projects/{project_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_from_project(user_id: PydanticObjectId, project_id: PydanticObjectId, admin: User = Depends(admin_only)) -> None:
    await _client(user_id)
    project = await Project.get(project_id)
    if project is None or user_id not in project.client_ids:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "That client is not on this project")
    await svc.revoke_access(project, user_id, admin)


@router.delete("/{user_id}/access", status_code=status.HTTP_204_NO_CONTENT)
async def remove_access(user_id: PydanticObjectId, admin: User = Depends(admin_only)) -> None:
    """Off every project and chat at once. The account and its history stay."""
    await svc.remove_all_access(await _client(user_id), admin)
