"""A project's clients: who has access, invitations, and taking access away.

`Project.client_ids` is the list every permission check reads (live access only). `project_clients` remembers each client's place,
including after removal. Both are changed only through this module.
"""
import hashlib
import secrets
from datetime import datetime, timedelta, timezone
from typing import Iterable

from beanie import PydanticObjectId
from fastapi import HTTPException, status
from pymongo.errors import DuplicateKeyError

from app.core.security import hash_password
from app.core.timeutil import as_utc
from app.models import ChatGroup, ClientInvite, Project, ProjectClient, Session, User
from app.models.client import CLIENT_INVITE_DAYS
from app.services.chat import everyone, publish
from app.services.notify import notify
from app.services.password_reset import rule_problems
from app.services.signoff import drop_client
from app.services.projects import load_users, notify_people, subfolders_of, unique
from app.services.ws_manager import manager

ACCESS_EVENT = "client:access"  # tells a client's open screens to load their projects again
GONE = {
    "invalid": "This invite link is not valid",
    "used": "This invite link was already used",
    "revoked": "This invite link was revoked",
    "expired": "This invite link has expired",
}


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


async def ping_clients(user_ids: Iterable[PydanticObjectId]) -> None:
    await manager.send_to_users(list(user_ids), ACCESS_EVENT, {})


async def _row(project_id: PydanticObjectId, user_id: PydanticObjectId) -> ProjectClient | None:
    return await ProjectClient.find_one({"project_id": project_id, "user_id": user_id})


async def was_removed(project_id: PydanticObjectId, user_id: PydanticObjectId) -> bool:
    row = await _row(project_id, user_id)
    return row is not None and row.status == "removed"


async def grant(project: Project, user_id: PydanticObjectId, invited_by: PydanticObjectId) -> None:
    """Give a client access to a project (again). Safe to repeat."""
    row = await _row(project.id, user_id)
    if row is None:
        try:
            await ProjectClient(project_id=project.id, user_id=user_id, invited_by=invited_by).insert()
        except DuplicateKeyError:
            pass  # a double click: the other request made it
    elif row.status != "active":
        row.status, row.invited_by, row.joined_at = "active", invited_by, _now()
        await row.save()
    await Project.find({"_id": project.id}).update({"$addToSet": {"client_ids": user_id}})
    if user_id not in project.client_ids:
        project.client_ids.append(user_id)
    await ping_clients([user_id])


async def revoke_access(project: Project, user_id: PydanticObjectId, actor: User) -> None:
    """Take a client off a project at once. They leave the chats linked to it (every chat, once no project is left) and their open
    invitations to it stop working. Their messages, approvals and requirements stay as history."""
    await Project.find({"_id": project.id}).update({"$pull": {"client_ids": user_id}})
    project.client_ids = [i for i in project.client_ids if i != user_id]
    row = await _row(project.id, user_id)
    if row is None:
        row = ProjectClient(project_id=project.id, user_id=user_id, invited_by=actor.id)
    row.status = "removed"
    await row.save()

    siblings = await subfolders_of(project.id)
    query: dict = {"client_ids": user_id}
    if await Project.find({"client_ids": user_id}).count():
        query["subfolder_id"] = {"$in": [s.id for s in siblings]}
    await _leave_chats(query, user_id)

    person = await User.get(user_id)
    if person is not None:
        await ClientInvite.find({"project_id": project.id, "email": person.email, "used_at": None}).update({"$set": {"revoked": True}})
    await ping_clients([user_id])
    await drop_client(project.id, user_id, actor)  # nothing keeps waiting for someone who can no longer answer
    if person is None:
        return
    await notify([user_id], type="client_removed", title=f"Your access to {project.name} was removed", body="", link="/client/home", actor_id=actor.id)
    await notify_people(
        unique(h for s in siblings for h in s.head_ids),
        type="client_removed",
        title=f"{person.name} no longer has access to {project.name}",
        body=f"{actor.name} removed this client.",
        project_id=project.id,
        actor=actor,
        tab="clients",
    )


async def _leave_chats(query: dict, user_id: PydanticObjectId) -> None:
    for group in await ChatGroup.find(query).to_list():
        before = everyone(group)
        await ChatGroup.find({"_id": group.id}).update({"$pull": {"client_ids": user_id}})
        await publish(before, "chat:group", {"group_id": str(group.id)})


async def remove_all_access(client: User, actor: User) -> None:
    for project in await Project.find({"client_ids": client.id}).to_list():
        await revoke_access(project, client.id, actor)
    await _leave_chats({"client_ids": client.id}, client.id)  # chats not linked to any project
    await ClientInvite.find({"email": client.email, "used_at": None}).update({"$set": {"revoked": True}})
    await ping_clients([client.id])


async def sync_project_clients(project: Project, before: set[PydanticObjectId], actor: User) -> None:
    """After the project form saved a new client list: record who was added, and take everything away from who was dropped."""
    now = set(project.client_ids)
    for user_id in now - before:
        await grant(project, user_id, actor.id)
    for user_id in before - now:
        await revoke_access(project, user_id, actor)


# --- Invitations -----------------------------------------------------------------------------------------------------
async def create_invite(project: Project, actor: User, *, name: str, email: str, client_company: str) -> tuple[ClientInvite, str]:
    email = email.strip().lower()
    account = await User.find_one(User.email == email)
    if account is not None:
        if account.role != "client":
            raise HTTPException(status.HTTP_409_CONFLICT, "That email belongs to a team member")
        if not account.is_active:
            raise HTTPException(status.HTTP_409_CONFLICT, "That client account is deactivated. Activate it first.")
        if account.id in project.client_ids:
            raise HTTPException(status.HTTP_409_CONFLICT, "This client is already on the project")
    for old in await ClientInvite.find({"project_id": project.id, "email": email, "used_at": None, "revoked": False}).to_list():
        if as_utc(old.expires_at) > _now():
            raise HTTPException(status.HTTP_409_CONFLICT, "This email already has an invitation. Resend it instead.")
        old.revoked = True
        await old.save()
    token = secrets.token_urlsafe(32)
    invite = await ClientInvite(
        project_id=project.id, email=email, name=name, client_company=client_company, invited_by=actor.id, token_hash=_hash(token)
    ).insert()
    await _tell_existing(account, project, actor, token)
    return invite, token


async def _tell_existing(account: User | None, project: Project, actor: User, token: str) -> None:
    """Someone who already has an account also finds the invitation in their bell."""
    if account is not None:
        await notify(
            [account.id], type="client_invited", title=f"You are invited to {project.name}", body=f"{actor.name} invited you.",
            link=f"/client-invite/{token}", actor_id=actor.id,
        )


async def resend(invite: ClientInvite, project: Project, actor: User) -> str:
    """A fresh link and 7 more days; the old link stops working."""
    if invite.used_at or invite.revoked:
        raise HTTPException(status.HTTP_409_CONFLICT, "This invitation was already used or revoked")
    token = secrets.token_urlsafe(32)
    invite.token_hash, invite.expires_at = _hash(token), _now() + timedelta(days=CLIENT_INVITE_DAYS)
    await invite.save()
    await _tell_existing(await User.find_one(User.email == invite.email), project, actor, token)
    return token


async def revoke_invite(invite: ClientInvite) -> None:
    if invite.used_at or invite.revoked:
        raise HTTPException(status.HTTP_409_CONFLICT, "This invitation was already used or revoked")
    invite.revoked = True
    await invite.save()


async def live_invite(token: str) -> tuple[ClientInvite, Project]:
    """The invitation and its project, or 404 / 410 saying why the link no longer works."""
    invite = await ClientInvite.find_one({"token_hash": _hash(token)})
    if invite is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, GONE["invalid"])
    why = "revoked" if invite.revoked else "used" if invite.used_at else "expired" if as_utc(invite.expires_at) <= _now() else None
    if why:
        raise HTTPException(status.HTTP_410_GONE, GONE[why])
    project = await Project.get(invite.project_id)
    if project is None:
        raise HTTPException(status.HTTP_410_GONE, "This project no longer exists")
    return invite, project


async def _claim(invite: ClientInvite) -> None:
    result = await ClientInvite.find({"_id": invite.id, "used_at": None, "revoked": False}).update({"$set": {"used_at": _now()}})
    if not getattr(result, "modified_count", 0):  # used a moment ago
        raise HTTPException(status.HTTP_410_GONE, GONE["used"])


async def accept(token: str, name: str, password: str) -> tuple[User, Project]:
    """A new client: the account (for the invited email) and the project in one step."""
    invite, project = await live_invite(token)
    exists = HTTPException(status.HTTP_409_CONFLICT, "An account with this email already exists. Log in instead.")
    if await User.find_one(User.email == invite.email):
        raise exists
    problems = rule_problems(password)
    if problems:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Your password needs " + ", ".join(problems) + ".")
    await _claim(invite)
    user = User(name=name, email=invite.email, password_hash=hash_password(password), role="client", client_company=invite.client_company)
    try:
        await user.insert()
    except DuplicateKeyError:
        await ClientInvite.find({"_id": invite.id}).update({"$set": {"used_at": None}})
        raise exists
    await _joined(invite, project, user)
    return user, project


async def join(token: str, user: User) -> Project:
    """A signed-in client takes up an invitation sent to their own email."""
    invite, project = await live_invite(token)
    if user.role != "client":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Invite links are for clients")
    if user.email.lower() != invite.email:
        raise HTTPException(status.HTTP_403_FORBIDDEN, f"This invitation is for {invite.email}. Sign in with that account.")
    await _claim(invite)
    if invite.client_company and not user.client_company:
        user.client_company = invite.client_company
        await user.save()
    await _joined(invite, project, user)
    return project


async def _joined(invite: ClientInvite, project: Project, user: User) -> None:
    await grant(project, user.id, invite.invited_by)
    heads = [h for s in await subfolders_of(project.id) for h in s.head_ids]
    await notify_people(
        unique([invite.invited_by, *heads]),
        type="client_joined",
        title=f"{user.name} joined {project.name}",
        body="They accepted their client invitation.",
        project_id=project.id,
        actor=user,
        tab="clients",
    )


# --- Reading ---------------------------------------------------------------------------------------------------------
async def last_active(users: Iterable[User]) -> dict[PydanticObjectId, datetime]:
    """The latest moment each person was seen: any of their sign-ins, or their last open connection."""
    users = list(users)
    out = {u.id: as_utc(u.last_seen_at) for u in users if u.last_seen_at}
    if users:
        rows = await Session.get_motor_collection().aggregate(
            [{"$match": {"user_id": {"$in": [u.id for u in users]}}}, {"$group": {"_id": "$user_id", "at": {"$max": "$last_seen_at"}}}]
        ).to_list(None)
        for r in rows:
            at = as_utc(r["at"])
            if r["_id"] not in out or at > out[r["_id"]]:
                out[r["_id"]] = at
    return out


async def project_client_rows(project: Project) -> list[dict]:
    """The Clients tab: open invitations (Invited), then the people who are or were on the project."""
    invites = await ClientInvite.find({"project_id": project.id, "used_at": None, "revoked": False}).sort("-created_at").to_list()
    records = await ProjectClient.find({"project_id": project.id}).sort("-joined_at").to_list()
    invited = {i.email for i in invites}
    people = await load_users([*(r.user_id for r in records), *(r.invited_by for r in records), *(i.invited_by for i in invites)])
    seen = await last_active([people[r.user_id] for r in records if r.user_id in people])
    rows = [
        {
            "status": "invited", "invite_id": i.id, "user_id": None, "name": i.name, "email": i.email, "client_company": i.client_company,
            "invited_by": people.get(i.invited_by), "joined_at": None, "last_active": None,
            "expires_at": as_utc(i.expires_at), "expired": as_utc(i.expires_at) <= _now(),
        }
        for i in invites
    ]
    for r in records:
        u = people.get(r.user_id)
        if u is None or (r.status == "removed" and u.email in invited):  # a new invitation replaces the old "removed" line
            continue
        rows.append(
            {
                "status": r.status, "invite_id": None, "user_id": u.id, "name": u.name, "email": u.email, "client_company": u.client_company,
                "invited_by": people.get(r.invited_by), "joined_at": as_utc(r.joined_at), "last_active": seen.get(u.id),
                "expires_at": None, "expired": False,
            }
        )
    return rows
