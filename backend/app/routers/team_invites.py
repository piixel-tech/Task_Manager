from beanie import PydanticObjectId
from fastapi import APIRouter, Depends, HTTPException, Response, status

from app.core.deps import require_role
from app.models import Company, TeamInvite, User
from app.schemas.team_invite import InviteAccept, InvitePreview, InviteTokenBody, TeamInviteCreate, TeamInviteOut
from app.services import team_invites as svc

router = APIRouter(prefix="/team-invites", tags=["team-invites"])
admin_only = require_role("admin")


def _out(i: TeamInvite) -> TeamInviteOut:
    return TeamInviteOut(
        id=i.id, name=i.name, email=i.email, role=i.role, company_id=i.company_id, title=i.title, status=svc.state_of(i),  # type: ignore[arg-type]
        expires_at=i.expires_at, sent_at=i.sent_at, created_at=i.created_at,
    )


async def _get(invite_id: PydanticObjectId) -> TeamInvite:
    invite = await TeamInvite.get(invite_id)
    if invite is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Invitation not found")
    return invite


@router.post("", response_model=TeamInviteOut, status_code=status.HTTP_201_CREATED)
async def invite(body: TeamInviteCreate, admin: User = Depends(admin_only)) -> TeamInviteOut:
    """Admin: email someone (any address) a link to join a company. It works for 7 days."""
    return _out(await svc.create(admin, name=body.name, email=body.email, company_id=body.company_id, role=body.role, title=body.title))


@router.get("", response_model=list[TeamInviteOut])
async def pending(admin: User = Depends(admin_only)) -> list[TeamInviteOut]:
    """Admin: invitations still waiting (Invited) or past their 7 days (Expired). Accepted and cancelled ones are not listed."""
    rows = await TeamInvite.find({"state": "pending"}).sort("-created_at").to_list()
    return [_out(r) for r in rows]


@router.post("/{invite_id}/resend", response_model=TeamInviteOut)
async def resend(invite_id: PydanticObjectId, admin: User = Depends(admin_only)) -> TeamInviteOut:
    """Admin: a fresh link and 7 more days; the old link stops working."""
    return _out(await svc.resend(admin, await _get(invite_id)))


@router.delete("/{invite_id}", status_code=status.HTTP_204_NO_CONTENT)
async def cancel(invite_id: PydanticObjectId, admin: User = Depends(admin_only)) -> Response:
    await svc.cancel(await _get(invite_id))
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# --- Public: the page the emailed link opens ---------------------------------------------------------------------
@router.post("/preview", response_model=InvitePreview)
async def preview(body: InviteTokenBody) -> InvitePreview:
    row, why = await svc.find(body.token)
    if row is None:
        return InvitePreview(valid=False, reason=why)  # type: ignore[arg-type]
    company = await Company.get(row.company_id)
    return InvitePreview(valid=True, name=row.name, email=row.email, company=company.name if company else "", role=row.role, title=row.title)


@router.post("/accept", status_code=status.HTTP_204_NO_CONTENT)
async def accept(body: InviteAccept) -> Response:
    """Confirm your name and choose a password; then sign in. The link works once."""
    await svc.accept(body.token, body.name, body.password)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
