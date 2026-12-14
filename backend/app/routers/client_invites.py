"""A project's Clients tab (admins and the heads of any of its subfolders) and the invite link's page."""
from beanie import PydanticObjectId
from fastapi import APIRouter, Depends, HTTPException, status

from app.core.deps import get_current_user
from app.core.permissions import require
from app.core.timeutil import as_utc
from app.models import ClientInvite, Project, ProjectClient, User
from app.schemas.client import ClientAccept, ClientInviteCreate, ClientInviteLink, ClientInvitePreview, ClientJoined, InviteToken, ProjectClientRow
from app.services import clients as svc
from app.services.projects import brief, get_project_or_404, subfolders_of

router = APIRouter(tags=["clients"])


async def _managed(project_id: PydanticObjectId, user: User) -> Project:
    project = await get_project_or_404(project_id)
    require(user, "client.manage", siblings=await subfolders_of(project.id))
    return project


async def _managed_invite(invite_id: PydanticObjectId, user: User) -> tuple[ClientInvite, Project]:
    invite = await ClientInvite.get(invite_id)
    if invite is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Invitation not found")
    return invite, await _managed(invite.project_id, user)


def _link(invite: ClientInvite, project: Project, token: str) -> ClientInviteLink:
    return ClientInviteLink(
        invite_id=invite.id, token=token, name=invite.name, email=invite.email, project_name=project.name, expires_at=as_utc(invite.expires_at)
    )


@router.get("/projects/{project_id}/clients", response_model=list[ProjectClientRow])
async def project_clients(project_id: PydanticObjectId, user: User = Depends(get_current_user)) -> list[ProjectClientRow]:
    rows = await svc.project_client_rows(await _managed(project_id, user))
    return [ProjectClientRow(**{**r, "invited_by": brief(r["invited_by"]) if r["invited_by"] else None}) for r in rows]


@router.post("/projects/{project_id}/client-invites", response_model=ClientInviteLink, status_code=status.HTTP_201_CREATED)
async def invite_client(project_id: PydanticObjectId, body: ClientInviteCreate, user: User = Depends(get_current_user)) -> ClientInviteLink:
    """A link for this person to join the project, good for 7 days. Copy it or share it; it is not emailed yet."""
    project = await _managed(project_id, user)
    invite, token = await svc.create_invite(project, user, name=body.name, email=body.email, client_company=body.client_company)
    return _link(invite, project, token)


@router.post("/client-invites/{invite_id}/resend", response_model=ClientInviteLink)
async def resend_invite(invite_id: PydanticObjectId, user: User = Depends(get_current_user)) -> ClientInviteLink:
    invite, project = await _managed_invite(invite_id, user)
    token = await svc.resend(invite, project, user)
    return _link(invite, project, token)


@router.delete("/client-invites/{invite_id}", status_code=status.HTTP_204_NO_CONTENT)
async def revoke_invite(invite_id: PydanticObjectId, user: User = Depends(get_current_user)) -> None:
    invite, _ = await _managed_invite(invite_id, user)
    await svc.revoke_invite(invite)


@router.delete("/projects/{project_id}/clients/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_client(project_id: PydanticObjectId, user_id: PydanticObjectId, user: User = Depends(get_current_user)) -> None:
    project = await _managed(project_id, user)
    if user_id not in project.client_ids and not await ProjectClient.find_one({"project_id": project.id, "user_id": user_id, "status": "active"}):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "That client is not on this project")
    await svc.revoke_access(project, user_id, user)


# --- Using a link ------------------------------------------------------------------------------------------------------
@router.post("/client-invites/preview", response_model=ClientInvitePreview)
async def preview(body: InviteToken) -> ClientInvitePreview:
    """Public: what the link is for, so the page can say so before anyone signs in."""
    invite, project = await svc.live_invite(body.token)
    inviter = await User.get(invite.invited_by)
    return ClientInvitePreview(
        name=invite.name, email=invite.email, project_name=project.name, invited_by=inviter.name if inviter else None,
        expires_at=as_utc(invite.expires_at), has_account=await User.find_one(User.email == invite.email) is not None,
    )


@router.post("/client-invites/accept", response_model=ClientJoined, status_code=status.HTTP_201_CREATED)
async def accept(body: ClientAccept) -> ClientJoined:
    """Public: a new client chooses a password. They then sign in with the invited email."""
    _, project = await svc.accept(body.token, body.name, body.password)
    return ClientJoined(project_id=project.id)


@router.post("/client-invites/join", response_model=ClientJoined)
async def join(body: InviteToken, user: User = Depends(get_current_user)) -> ClientJoined:
    """Signed in already: add the invited project."""
    return ClientJoined(project_id=(await svc.join(body.token, user)).id)
