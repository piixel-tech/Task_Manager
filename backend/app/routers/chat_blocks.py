"""Blocking in chat: people and groups. Blocking only ever touches chat; tasks, projects and everything else carry on as they were.

- A blocked person's messages never reach you (no live message, no notification, not in the list, not counted as unread). In a
  one-to-one chat neither of you can write to the other until it is undone.
- An admin cannot be blocked.
- Blocking a group means leaving it, and nobody can add you back (or let you in with an invite) until you unblock it. Only you can.
"""
from beanie import PydanticObjectId
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel

from app.core.deps import get_current_user
from app.models import User
from app.models.chat import ChatGroup
from app.routers.chat import remove_member
from app.services.chat import everyone, my_groups, publish
from app.schemas.project import UserBrief
from app.services.projects import brief, client_team_ids, load_users, public_brief

router = APIRouter(prefix="/chat/blocks", tags=["chat"])


class BlockedGroup(BaseModel):
    id: PydanticObjectId
    name: str


class Blocks(BaseModel):
    users: list[UserBrief]
    groups: list[BlockedGroup]


async def _out(user: User) -> Blocks:
    people = await load_users(user.blocked_user_ids)
    groups = {g.id: g for g in await ChatGroup.find({"_id": {"$in": user.blocked_group_ids}}).to_list()}
    return Blocks(
        users=[(public_brief if user.role == "client" else brief)(people[i]) for i in user.blocked_user_ids if i in people],
        groups=[BlockedGroup(id=i, name=groups[i].name if i in groups else "A group that no longer exists") for i in user.blocked_group_ids],
    )


async def _changed(user: User) -> None:
    """Tell this person's other open devices, and refresh their chat list (what they hide or show has changed)."""
    await publish([user.id], "chat:blocks", {})


async def _knows(client: User, other: PydanticObjectId) -> bool:
    """A client can only name people they already see: their project team, or someone in a chat with them."""
    if other in await client_team_ids(client):
        return True
    return any(other in everyone(g) for g in await my_groups(client))


@router.get("", response_model=Blocks)
async def list_blocks(user: User = Depends(get_current_user)) -> Blocks:
    return await _out(user)


@router.put("/users/{user_id}", response_model=Blocks)
async def block_user(user_id: PydanticObjectId, user: User = Depends(get_current_user)) -> Blocks:
    if user_id == user.id:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "You can't block yourself")
    target = await User.get(user_id)
    if target is None or not target.is_active or (user.role == "client" and not await _knows(user, user_id)):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Person not found")
    if target.role == "admin":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "An admin can't be blocked")
    if user_id not in user.blocked_user_ids:
        user.blocked_user_ids = [*user.blocked_user_ids, user_id]
        await user.save()
    await _changed(user)
    return await _out(user)


@router.delete("/users/{user_id}", response_model=Blocks)
async def unblock_user(user_id: PydanticObjectId, user: User = Depends(get_current_user)) -> Blocks:
    user.blocked_user_ids = [i for i in user.blocked_user_ids if i != user_id]
    await user.save()
    await _changed(user)
    return await _out(user)


@router.put("/groups/{group_id}", response_model=Blocks)
async def block_group(group_id: PydanticObjectId, user: User = Depends(get_current_user)) -> Blocks:
    """Leave the group and refuse to be added again."""
    group = await ChatGroup.get(group_id)
    if group is None or user.id not in everyone(group):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Group not found")
    if group.direct:
        raise HTTPException(status.HTTP_409_CONFLICT, "Block the person instead of a one-to-one chat")
    if group_id not in user.blocked_group_ids:
        await remove_member(group_id, user.id, user)  # leaving does the usual things: tell the group, hand over admin, refresh lists
        user = await User.get(user.id)
        user.blocked_group_ids = [*user.blocked_group_ids, group_id]
        await user.save()
    await _changed(user)
    return await _out(user)


@router.delete("/groups/{group_id}", response_model=Blocks)
async def unblock_group(group_id: PydanticObjectId, user: User = Depends(get_current_user)) -> Blocks:
    """Allow being added again. It does not put you back in the group."""
    user.blocked_group_ids = [i for i in user.blocked_group_ids if i != group_id]
    await user.save()
    await _changed(user)
    return await _out(user)
