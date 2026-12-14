from datetime import datetime, timedelta, timezone

from beanie import PydanticObjectId
from fastapi import APIRouter, Depends, HTTPException, Query, status
from pymongo.errors import DuplicateKeyError

from app.core.deps import get_current_user
from app.core.permissions import require
from app.core.timeutil import as_utc
from app.models import File, Project, User
from app.models import ClientApproval
from app.models.chat import AlbumItem, ChatGroup, ChatMessage, Poll, PollOption, Receipt
from app.schemas.chat import (
    Nickname,
    ForwardBody,
    GroupCreate,
    GroupOut,
    GroupIcon,
    GroupUpdate,
    StarredItem,
    MembersAdd,
    DirectOpen,
    NotifyMode,
    PollCreate,
    PollVote,
    MessageCreate,
    MessageEdit,
    MessageOut,
    MessagePage,
    ReactionSet,
    ReadOut,
    UnreadOut,
)
from app.routers.chat_gifs import checked_gif, remember_recent
from app.schemas.project import UserBrief
from app.services.chat import (
    add_receipts,
    admins_of,
    audience,
    check_attachment,
    check_people,
    reachable_clients,
    split_people,
    check_subfolder_link,
    compose,
    create_message,
    delete_group_content,
    drop_file_if_unused,
    everyone,
    group_outs,
    groups_of,
    member_group,
    message_outs,
    my_groups,
    notify_members,
    one_group,
    post_message,
    post_system,
    publish,
    publish_message,
    unread_count,
)
from app.services.projects import brief, client_team_ids, load_users, unique
from app.services.trash import trash_message

router = APIRouter(prefix="/chat", tags=["chat"])

PAGE_SIZE = 30


async def _push_group(group: ChatGroup, extra: list[PydanticObjectId] = ()) -> None:
    """Tell everyone's open app that this group changed (or appeared, or went away)."""
    await publish([*await audience(group), *extra], "chat:group", {"group_id": str(group.id)})


async def _message_or_404(message_id: PydanticObjectId, user: User) -> tuple[ChatMessage, ChatGroup]:
    msg = await ChatMessage.get(message_id)
    if msg is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Message not found")
    group = await member_group(msg.group_id, user)
    if user.id in msg.deleted_for:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Message not found")
    return msg, group


# --- Groups ------------------------------------------------------------------------------------------------------------
@router.get("/groups", response_model=list[GroupOut])
async def list_groups(user: User = Depends(get_current_user)) -> list[GroupOut]:
    """Only groups you are in (admins too), most recently active first. Clients see the groups they joined."""
    require(user, "chat.list")
    groups = await my_groups(user)
    groups.sort(key=lambda g: g.last_message_at or g.created_at, reverse=True)
    return await group_outs(groups, user)


@router.get("/unread", response_model=UnreadOut)
async def unread(user: User = Depends(get_current_user)) -> UnreadOut:
    require(user, "chat.list")
    counts = {str(g.id): await unread_count(g, user) for g in await my_groups(user)}
    return UnreadOut(total=sum(counts.values()), by_group=counts)


@router.post("/groups", response_model=GroupOut, status_code=status.HTTP_201_CREATED)
async def create_group(body: GroupCreate, user: User = Depends(get_current_user)) -> GroupOut:
    require(user, "chat.create")
    if body.subfolder_id:
        await check_subfolder_link(body.subfolder_id, user)
    members, clients = await split_people(unique([user.id, *body.member_ids]), user, body.subfolder_id)
    now = datetime.now(timezone.utc)
    group = await ChatGroup(
        name=body.name,
        member_ids=members,
        client_ids=clients,
        subfolder_id=body.subfolder_id,
        created_by=user.id,
        admin_ids=[user.id],
        joined_at={str(m): now for m in [*members, *clients]},
    ).insert()
    await notify_members(
        [*members, *clients], user, type="chat_group", title=f"New group: {group.name}", body=f"{user.name} added you to “{group.name}”.", group_id=group.id
    )
    await _push_group(group)
    return await one_group(group.id, user)


@router.get("/clients", response_model=list[UserBrief])
async def chat_clients(group_id: PydanticObjectId | None = None, user: User = Depends(get_current_user)) -> list[UserBrief]:
    """The clients I may message or add to a group (with a group linked to a subfolder: only that project's)."""
    require(user, "chat.create")
    linked = None
    if group_id:
        group = await member_group(group_id, user)
        linked = await Subfolder.get(group.subfolder_id) if group.subfolder_id else None
    found = await reachable_clients(user, linked.project_id if linked else None)
    return [brief(c) for c in sorted(found.values(), key=lambda c: c.name.lower())]


@router.post("/direct", response_model=GroupOut)
async def open_direct_chat(body: DirectOpen, user: User = Depends(get_current_user)) -> GroupOut:
    """Chat with one person. Opens the chat you already have with them, or starts it (nobody is notified until you write)."""
    require(user, "chat.direct")
    if body.user_id == user.id:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Pick someone else to chat with")
    client = user.role == "client"
    if client and body.user_id not in await client_team_ids(user):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Pick someone on your project team")
    target = await User.get(body.user_id)
    with_client = not client and target is not None and target.role == "client"
    if with_client and body.user_id not in await reachable_clients(user):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Pick a client of one of your projects")
    if not with_client:
        await check_people([body.user_id])
    pair = [user.id, body.user_id]
    # A chat with a client keeps the team member in `member_ids` and the client in `client_ids`, whoever started it.
    mine, theirs = ([body.user_id], [user.id]) if client else ([user.id], [body.user_id]) if with_client else (pair, [])
    query: dict = {"direct": True, "member_ids": mine, "client_ids": theirs} if theirs else {"direct": True, "member_ids": {"$all": pair, "$size": 2}}
    found = await ChatGroup.find(query).first_or_none()
    if found is None:
        other = (await load_users([body.user_id]))[body.user_id]
        now = datetime.now(timezone.utc)
        found = await ChatGroup(
            name=f"{user.name} & {other.name}", member_ids=mine, client_ids=theirs, created_by=user.id, direct=True,
            joined_at={str(m): now for m in pair},
        ).insert()
        await _push_group(found)
    return await one_group(found.id, user)


@router.get("/groups/{group_id}", response_model=GroupOut)
async def get_group(group_id: PydanticObjectId, user: User = Depends(get_current_user)) -> GroupOut:
    group = await member_group(group_id, user)
    return await one_group(group.id, user)


@router.patch("/groups/{group_id}", response_model=GroupOut)
async def update_group(group_id: PydanticObjectId, body: GroupUpdate, user: User = Depends(get_current_user)) -> GroupOut:
    """Rename the group, change its description, or link/unlink a subfolder. Group admins only."""
    group = await member_group(group_id, user)
    if group.direct:
        raise HTTPException(status.HTTP_409_CONFLICT, "A one-to-one chat has no group settings")
    require(user, "chat.manage", group, creator_id=group.created_by)
    changes = []
    said = []
    if body.name is not None and body.name != group.name:
        changes.append(f"renamed it to “{body.name}”")
        said.append(f"{user.name} renamed the group to “{body.name}”")
        group.name = body.name
    if body.description is not None and body.description.strip() != group.description:
        group.description = body.description.strip()
        changes.append("changed the description")
        said.append(f"{user.name} changed the group description")
    if "subfolder_id" in body.model_fields_set and body.subfolder_id != group.subfolder_id:
        if body.subfolder_id:
            linked = await check_subfolder_link(body.subfolder_id, user)
            project = await Project.get(linked.project_id)
            if any(c not in (project.client_ids if project else []) for c in group.client_ids):
                raise HTTPException(status.HTTP_409_CONFLICT, "A client in this chat is not on that project. Add them to the project first.")
        group.subfolder_id = body.subfolder_id
        changes.append("linked a subfolder" if body.subfolder_id else "unlinked the subfolder")
    if changes:
        await group.save()
        await notify_members(
            everyone(group), user, type="chat_group", title=f"Group updated: {group.name}", body=f"{user.name} {' and '.join(changes)}.", group_id=group.id
        )
        await _push_group(group)
        for line in said:
            await post_system(group, user, line)
    return await one_group(group.id, user)


@router.put("/groups/{group_id}/icon", response_model=GroupOut)
async def set_group_icon(group_id: PydanticObjectId, body: GroupIcon, user: User = Depends(get_current_user)) -> GroupOut:
    """Use an uploaded picture as the group's photo. Group admins only."""
    group = await member_group(group_id, user)
    require(user, "chat.manage", group, creator_id=group.created_by)
    f = await File.get(body.file_id)
    if f is None or f.kind != "upload" or (f.owner_id != user.id and user.role != "admin") or not f.mime.startswith("image/"):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Pick a picture you uploaded")
    old = group.icon_file_id
    group.icon_file_id = f.id
    await group.save()
    if old and old != f.id:
        await drop_file_if_unused(old)
    await _push_group(group)
    await post_system(group, user, f"{user.name} changed the group icon")
    return await one_group(group.id, user)


@router.delete("/groups/{group_id}/icon", response_model=GroupOut)
async def remove_group_icon(group_id: PydanticObjectId, user: User = Depends(get_current_user)) -> GroupOut:
    group = await member_group(group_id, user)
    require(user, "chat.manage", group, creator_id=group.created_by)
    if group.icon_file_id:
        old = group.icon_file_id
        group.icon_file_id = None
        await group.save()
        await drop_file_if_unused(old)
        await _push_group(group)
        await post_system(group, user, f"{user.name} removed the group icon")
    return await one_group(group.id, user)


@router.put("/groups/{group_id}/admins/{user_id}", response_model=GroupOut)
async def make_admin(group_id: PydanticObjectId, user_id: PydanticObjectId, user: User = Depends(get_current_user)) -> GroupOut:
    """Make a team member an admin of the group. Group admins only."""
    group = await member_group(group_id, user)
    require(user, "chat.manage", group, creator_id=group.created_by)
    if user_id not in group.member_ids:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Only team members in the group can be admins")
    admins = admins_of(group)
    if user_id not in admins:
        group.admin_ids = [*admins, user_id]
        await group.save()
        target = (await load_users([user_id]))[user_id]
        await notify_members([user_id], user, type="chat_group", title=f"You are an admin of {group.name}", body=f"{user.name} made you an admin.", group_id=group.id)
        await _push_group(group)
        await post_system(group, user, f"{user.name} made {target.name} an admin")
    return await one_group(group.id, user)


@router.delete("/groups/{group_id}/admins/{user_id}", response_model=GroupOut)
async def remove_admin(group_id: PydanticObjectId, user_id: PydanticObjectId, user: User = Depends(get_current_user)) -> GroupOut:
    """Take admin rights away from someone (they stay in the group). A group always keeps at least one admin."""
    group = await member_group(group_id, user)
    require(user, "chat.manage", group, creator_id=group.created_by)
    admins = admins_of(group)
    if user_id not in admins:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "That person is not an admin")
    if len(admins) == 1:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "A group needs at least one admin. Make someone else an admin first.")
    group.admin_ids = [a for a in admins if a != user_id]
    await group.save()
    target = (await load_users([user_id]))[user_id]
    await _push_group(group)
    await post_system(group, user, f"{user.name} removed {target.name} as an admin" if user_id != user.id else f"{user.name} is no longer an admin")
    return await one_group(group.id, user)


@router.put("/groups/{group_id}/nickname", response_model=GroupOut)
async def set_nickname(group_id: PydanticObjectId, body: Nickname, user: User = Depends(get_current_user)) -> GroupOut:
    """Rename the other person of a one-to-one chat, for me only. Nobody else sees it and nobody is told."""
    require(user, "chat.create")  # the team only
    group = await member_group(group_id, user)
    if not group.direct:
        raise HTTPException(status.HTTP_409_CONFLICT, "Only a one-to-one chat can be renamed for yourself")
    name = " ".join(body.name.split())
    await ChatGroup.find({"_id": group.id}).update({"$set": {f"nicknames.{user.id}": name}} if name else {"$unset": {f"nicknames.{user.id}": ""}})
    return await one_group(group.id, user)


@router.put("/groups/{group_id}/notify", response_model=GroupOut)
async def set_notify_mode(group_id: PydanticObjectId, body: NotifyMode, user: User = Depends(get_current_user)) -> GroupOut:
    """My choice for this group: every message, or only @mentions and approvals. (Muting is separate and keeps working as before.)"""
    group = await member_group(group_id, user)
    await ChatGroup.find({"_id": group.id}).update({("$addToSet" if body.mode == "mentions" else "$pull"): {"mentions_only_by": user.id}})
    return await one_group(group.id, user)


@router.post("/groups/{group_id}/members", response_model=GroupOut)
async def add_members(group_id: PydanticObjectId, body: MembersAdd, user: User = Depends(get_current_user)) -> GroupOut:
    """The group's admins (and its creator) add people: team members, or clients of their projects."""
    require(user, "chat.create")
    group = await member_group(group_id, user)
    if group.direct:
        raise HTTPException(status.HTTP_409_CONFLICT, "You can't add people to a one-to-one chat. Start a group instead.")
    require(user, "chat.manage", group, creator_id=group.created_by)
    new = [u for u in unique(body.user_ids) if u not in everyone(group)]
    team, clients = await split_people(new, user, group.subfolder_id)
    refused = await User.find({"_id": {"$in": new}, "blocked_group_ids": group.id}).to_list()
    if refused:  # they left and blocked this group: they come back only when they unblock it themselves
        raise HTTPException(status.HTTP_409_CONFLICT, f"{', '.join(p.name for p in refused)} blocked this group and can't be added until they unblock it")
    if new:
        now = datetime.now(timezone.utc)
        group.member_ids = [*group.member_ids, *team]
        group.client_ids = [*group.client_ids, *clients]
        group.joined_at = {**group.joined_at, **{str(u): now for u in new}}
        await group.save()
        await notify_members(
            new, user, type="chat_group", title=f"Added to {group.name}", body=f"{user.name} added you to “{group.name}”.", group_id=group.id
        )
        await _push_group(group)
        names = [u.name for u in (await load_users(new)).values()]
        await post_system(group, user, f"{user.name} added {names[0] if len(names) == 1 else f'{names[0]} and {len(names) - 1} more' if len(names) > 2 else ' and '.join(names)}")
    return await one_group(group.id, user)


@router.delete("/groups/{group_id}/members/{user_id}", response_model=GroupOut | None)
async def remove_member(group_id: PydanticObjectId, user_id: PydanticObjectId, user: User = Depends(get_current_user)):
    """Group admins remove anyone; everyone else can only remove themselves (leave). If the last admin leaves, the member
    who has been in the group the longest becomes the admin."""
    group = await member_group(group_id, user)
    if group.direct:
        raise HTTPException(status.HTTP_409_CONFLICT, "You can't leave a one-to-one chat. Archive it instead.")
    if user_id not in everyone(group):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "That person is not in the group")
    if user_id != user.id:
        require(user, "chat.manage", group, creator_id=group.created_by)
    admins = admins_of(group)
    heir: PydanticObjectId | None = None
    if user_id in admins and user_id in group.member_ids and len(admins) == 1:
        others = [m for m in group.member_ids if m != user_id]
        if not others:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "You are the only team member here. Delete the group instead.")
        heir = min(others, key=lambda m: group.joined_at.get(str(m)) or group.created_at)
    leaving = (await load_users([user_id]))[user_id]
    group.member_ids = [m for m in group.member_ids if m != user_id]
    group.client_ids = [m for m in group.client_ids if m != user_id]
    group.joined_at = {k: v for k, v in group.joined_at.items() if k != str(user_id)}
    group.admin_ids = [a for a in admins if a != user_id] + ([heir] if heir else [])
    group.mentions_only_by = [m for m in group.mentions_only_by if m != user_id]
    await group.save()
    if user_id != user.id:
        await notify_members([user_id], user, type="chat_group", title=f"Removed from {group.name}", body=f"{user.name} removed you from “{group.name}”.", group_id=None)
    else:
        await notify_members(everyone(group), user, type="chat_group", title=f"{group.name}", body=f"{user.name} left the group.", group_id=group.id)
    await _push_group(group, extra=[user_id])
    await post_system(group, user, f"{user.name} removed {leaving.name}" if user_id != user.id else f"{user.name} left")
    if heir:
        new_admin = (await load_users([heir]))[heir]
        await notify_members([heir], user, type="chat_group", title=f"You are an admin of {group.name}", body=f"{user.name} left, so you are now an admin.", group_id=group.id)
        await post_system(group, new_admin, f"{new_admin.name} is now an admin")
    return await one_group(group.id, user) if user.id in everyone(group) else None


@router.delete("/groups/{group_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_group(group_id: PydanticObjectId, user: User = Depends(get_current_user)) -> None:
    """Group admins only. Removes the group, its messages and their files."""
    group = await member_group(group_id, user)
    require(user, "chat.manage", group, creator_id=group.created_by)
    members = everyone(group)
    await delete_group_content(group)
    await group.delete()
    await notify_members(members, user, type="chat_group", title="Group deleted", body=f"{user.name} deleted “{group.name}”.", group_id=None)
    await publish(members, "chat:group", {"group_id": str(group.id)})


# --- Messages ----------------------------------------------------------------------------------------------------------
@router.get("/groups/{group_id}/messages", response_model=MessagePage)
async def list_messages(
    group_id: PydanticObjectId,
    before: PydanticObjectId | None = Query(None, description="Load messages older than this one"),
    after: PydanticObjectId | None = Query(None, description="Load messages newer than this one"),
    around: PydanticObjectId | None = Query(None, description="Load a window centred on this message (jump to it)"),
    limit: int = Query(PAGE_SIZE, ge=1, le=100),
    user: User = Depends(get_current_user),
) -> MessagePage:
    """Newest page first by default; `before` goes further back, `after` forward, `around` opens a window on one message. Items come oldest first."""
    group = await member_group(group_id, user)
    base: dict = {"group_id": group.id, "deleted_for": {"$ne": user.id}, "sender_id": {"$nin": user.blocked_user_ids}}  # nothing from people they blocked

    async def older(than: dict, n: int) -> list[ChatMessage]:
        return await ChatMessage.find({**base, "_id": than}).sort("-_id").limit(n).to_list()

    if around:
        target = await ChatMessage.get(around)
        if target is None or target.group_id != group.id or user.id in target.deleted_for:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Message not found")
        half = max(limit // 2, 1)
        back = await older({"$lt": around}, half + 1)
        forward = await ChatMessage.find({**base, "_id": {"$gt": around}}).sort("_id").limit(half + 1).to_list()
        rows = [*reversed(back[:half]), target, *forward[:half]]
        return MessagePage(items=await message_outs(rows, {group.id: group}), has_more=len(back) > half, has_newer=len(forward) > half)
    if after:
        rows = await ChatMessage.find({**base, "_id": {"$gt": after}}).sort("_id").limit(limit + 1).to_list()
        return MessagePage(items=await message_outs(rows[:limit], {group.id: group}), has_more=False, has_newer=len(rows) > limit)
    rows = await older({"$lt": before} if before else {"$exists": True}, limit + 1)
    has_more = len(rows) > limit
    rows = list(reversed(rows[:limit]))
    return MessagePage(items=await message_outs(rows, {group.id: group}), has_more=has_more)


@router.post("/groups/{group_id}/messages", response_model=MessageOut, status_code=status.HTTP_201_CREATED)
async def send_message(group_id: PydanticObjectId, body: MessageCreate, user: User = Depends(get_current_user)) -> MessageOut:
    group = await member_group(group_id, user)
    if body.client_id:  # a retry of a send that already went through: answer with the message that exists
        again = await ChatMessage.find_one({"group_id": group.id, "sender_id": user.id, "client_id": body.client_id})
        if again:
            return (await message_outs([again], {group.id: group}))[0]
    if body.gif:
        checked_gif(body.gif)
    elif body.album:
        for item in body.album:
            await check_attachment("image", item.file_id, user)
    elif body.file_id:
        await check_attachment(body.type, body.file_id, user)
    if body.reply_to:
        target = await ChatMessage.get(body.reply_to)
        if target is None or target.group_id != group.id or target.deleted_for_all:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "The message you are replying to is not in this group")
    fields = compose(body.body, body.html, required=body.type == "text") if body.body else {"body": "", "html": False, "text": "", "mentions": [], "links": []}
    try:
        out = await post_message(group, user, type=body.type, file_id=body.file_id, gif=body.gif, album=[AlbumItem(file_id=a.file_id, caption=a.caption) for a in body.album], duration=body.duration, reply_to=body.reply_to, client_id=body.client_id, **fields)
        if body.gif:
            await remember_recent(user, body.gif)  # sending it makes it one of my recent ones
        return out
    except DuplicateKeyError:  # two copies of the same send raced: keep the first
        again = await ChatMessage.find_one({"group_id": group.id, "sender_id": user.id, "client_id": body.client_id})
        if again is None:
            raise
        return (await message_outs([again], {group.id: group}))[0]


@router.post("/groups/{group_id}/polls", response_model=MessageOut, status_code=status.HTTP_201_CREATED)
async def create_poll(group_id: PydanticObjectId, body: PollCreate, user: User = Depends(get_current_user)) -> MessageOut:
    """Post a poll: a question with 2 to 10 options, one answer or several. Anyone in the chat can start one."""
    group = await member_group(group_id, user)
    if body.client_id:
        again = await ChatMessage.find_one({"group_id": group.id, "sender_id": user.id, "client_id": body.client_id})
        if again:
            return (await message_outs([again], {group.id: group}))[0]
    poll = Poll(question=body.question, multiple=body.multiple, options=[PollOption(id=f"o{i + 1}", text=t) for i, t in enumerate(body.options)])
    return await post_message(group, user, type="poll", poll=poll, body=body.question, text=body.question, client_id=body.client_id)


@router.put("/messages/{message_id}/poll/vote", response_model=MessageOut)
async def vote_in_poll(message_id: PydanticObjectId, body: PollVote, user: User = Depends(get_current_user)) -> MessageOut:
    """Set my answer (it replaces my earlier one; an empty list takes my vote back). Everyone's screen updates live."""
    msg, group = await _message_or_404(message_id, user)
    if msg.type != "poll" or msg.poll is None or msg.deleted_for_all:
        raise HTTPException(status.HTTP_409_CONFLICT, "This is not an open poll")
    known = {o.id for o in msg.poll.options}
    chosen = list(dict.fromkeys(body.option_ids))
    if any(c not in known for c in chosen):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "That option is not in this poll")
    if len(chosen) > 1 and not msg.poll.multiple:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "This poll allows one answer")
    ops: dict = {"$pull": {f"poll.votes.{o}": user.id for o in known if o not in chosen}}
    if chosen:
        ops["$addToSet"] = {f"poll.votes.{o}": user.id for o in chosen}
    await ChatMessage.find({"_id": msg.id}).update(ops)
    return await publish_message(group, await ChatMessage.get(msg.id), "chat:message_update")


@router.post("/groups/{group_id}/meet", response_model=MessageOut, status_code=status.HTTP_201_CREATED)
async def start_meet(group_id: PydanticObjectId, user: User = Depends(get_current_user)) -> MessageOut:
    """Start a Google Meet for the group: a new Meet link is made on the sender's Google Calendar and posted as a message."""
    from app.integrations.google import workspace  # late: the Google module pulls in the chat-independent integrations stack

    group = await member_group(group_id, user)
    require(user, "integration.manage")  # clients have no Google connection
    url = await workspace.start_meet(user, f"{group.name}: Google Meet")
    fields = compose(f"📹 {user.name} started a Google Meet\n{url}", False, required=True)
    return await post_message(group, user, type="text", **fields)


@router.post("/groups/{group_id}/read", response_model=ReadOut)
async def mark_read(group_id: PydanticObjectId, user: User = Depends(get_current_user)) -> ReadOut:
    """You opened the conversation: everything in it is now seen by you."""
    group = await member_group(group_id, user)
    await add_receipts(group, user, seen=True)
    if user.id in group.marked_unread_by:  # opening it clears a manual "unread"
        await ChatGroup.find({"_id": group.id}).update({"$pull": {"marked_unread_by": user.id}})
    return ReadOut(unread_count=await unread_count(group, user))


@router.put("/groups/{group_id}/archive", response_model=GroupOut)
async def archive_chat(group_id: PydanticObjectId, user: User = Depends(get_current_user)) -> GroupOut:
    """Move this chat out of my main list (only for me). A new message brings it back unless I muted the chat."""
    group = await member_group(group_id, user)
    await ChatGroup.find({"_id": group.id}).update({"$addToSet": {"archived_by": user.id}, "$pull": {"pinned_by": user.id}})
    return await one_group(group.id, user)


@router.delete("/groups/{group_id}/archive", response_model=GroupOut)
async def unarchive_chat(group_id: PydanticObjectId, user: User = Depends(get_current_user)) -> GroupOut:
    group = await member_group(group_id, user)
    await ChatGroup.find({"_id": group.id}).update({"$pull": {"archived_by": user.id}})
    return await one_group(group.id, user)


@router.put("/groups/{group_id}/unread", response_model=GroupOut)
async def mark_unread(group_id: PydanticObjectId, user: User = Depends(get_current_user)) -> GroupOut:
    """Show a dot on this chat for me until I open it."""
    group = await member_group(group_id, user)
    await ChatGroup.find({"_id": group.id}).update({"$addToSet": {"marked_unread_by": user.id}})
    return await one_group(group.id, user)


@router.delete("/groups/{group_id}/unread", response_model=GroupOut)
async def clear_marked_unread(group_id: PydanticObjectId, user: User = Depends(get_current_user)) -> GroupOut:
    group = await member_group(group_id, user)
    await ChatGroup.find({"_id": group.id}).update({"$pull": {"marked_unread_by": user.id}})
    return await one_group(group.id, user)


@router.put("/messages/{message_id}/reactions", response_model=MessageOut)
async def toggle_reaction(message_id: PydanticObjectId, body: ReactionSet, user: User = Depends(get_current_user)) -> MessageOut:
    msg, group = await _message_or_404(message_id, user)
    if msg.deleted_for_all:
        raise HTTPException(status.HTTP_409_CONFLICT, "This message was deleted")
    if msg.type == "system":
        raise HTTPException(status.HTTP_409_CONFLICT, "Group updates can't be reacted to")
    # one reaction each: a new one replaces mine, the same one again takes it back
    adding = user.id not in msg.reactions.get(body.emoji, [])
    change: dict = {"$addToSet" if adding else "$pull": {f"reactions.{body.emoji}": user.id}}
    others = [e for e, ids in msg.reactions.items() if e != body.emoji and user.id in ids]
    if adding and others:
        change["$pull"] = {f"reactions.{e}": user.id for e in others}
    await ChatMessage.find({"_id": msg.id}).update(change)
    # the chat list shows the newest reaction ("Rahul reacted 👍 to …"); taking it back clears it
    last = group.last_reaction or {}
    if adding:
        await ChatGroup.find({"_id": group.id}).update({"$set": {"last_reaction": {"message_id": msg.id, "user_id": user.id, "emoji": body.emoji, "at": datetime.now(timezone.utc)}}})
    elif last.get("message_id") == msg.id and last.get("user_id") == user.id and last.get("emoji") == body.emoji:
        await ChatGroup.find({"_id": group.id}).update({"$set": {"last_reaction": None}})
    out = await publish_message(group, await ChatMessage.get(msg.id), "chat:message_update")
    await _push_group(group)  # every open chat list refreshes its preview
    return out


@router.post("/messages/{message_id}/played", response_model=MessageOut)
async def mark_played(message_id: PydanticObjectId, user: User = Depends(get_current_user)) -> MessageOut:
    """I listened to this voice note: the sender sees it turn blue (in a group, who listened is in the message info)."""
    msg, group = await _message_or_404(message_id, user)
    if msg.type != "voice" or msg.deleted_for_all:
        raise HTTPException(status.HTTP_409_CONFLICT, "Only voice notes can be played")
    if msg.sender_id == user.id:  # listening to your own note says nothing
        return (await message_outs([msg], {group.id: group}))[0]
    done = await ChatMessage.find({"_id": msg.id, "played_by.user_id": {"$ne": user.id}}).update({"$push": {"played_by": Receipt(user_id=user.id)}})
    if not done.modified_count:  # already counted
        return (await message_outs([msg], {group.id: group}))[0]
    return await publish_message(group, await ChatMessage.get(msg.id), "chat:message_update")


EDIT_WINDOW = timedelta(minutes=5)  # the only place the window is decided: the page just hides the button
MAX_PINNED_CHATS = 3


@router.patch("/messages/{message_id}", response_model=MessageOut)
async def edit_message(message_id: PydanticObjectId, body: MessageEdit, user: User = Depends(get_current_user)) -> MessageOut:
    """The sender changes the text of a message (or a file's caption) within 5 minutes. Everyone sees it marked "edited"."""
    msg, group = await _message_or_404(message_id, user)
    if msg.sender_id != user.id:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the sender can edit a message")
    if msg.deleted_for_all or msg.type not in ("text", "file", "image"):
        raise HTTPException(status.HTTP_409_CONFLICT, "This message cannot be edited")
    if datetime.now(timezone.utc) - as_utc(msg.created_at) > EDIT_WINDOW:
        raise HTTPException(status.HTTP_409_CONFLICT, "Messages can only be edited for 5 minutes after they are sent")
    fields = compose(body.body, body.html, required=msg.type == "text") if body.body.strip() else {"body": "", "html": False, "text": "", "mentions": [], "links": []}
    if msg.type == "text" and not (fields["body"] or "").strip():
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "A text message needs some text")
    allowed = {m for m in everyone(group) if m != user.id}
    fields["mentions"] = [m for m in fields["mentions"] if m in allowed]
    await ChatMessage.find({"_id": msg.id}).update({"$set": {**{k: v for k, v in fields.items()}, "edited_at": datetime.now(timezone.utc)}})
    return await publish_message(group, await ChatMessage.get(msg.id), "chat:message_update")


@router.get("/starred/messages", response_model=list[StarredItem])
async def starred_messages(user: User = Depends(get_current_user)) -> list[StarredItem]:
    """The messages I starred, newest first, with the chat each is in (the Starred page)."""
    require(user, "chat.list")
    groups = {g.id: g for g in await my_groups(user)}
    rows = await ChatMessage.find(
        {"group_id": {"$in": list(groups)}, "starred_by": user.id, "deleted_for_all": False, "deleted_for": {"$ne": user.id}}
    ).sort("-_id").limit(200).to_list()
    return [StarredItem(group_id=m.group_id, group_name=groups[m.group_id].name, message=out) for m, out in zip(rows, await message_outs(rows, groups))]


@router.get("/starred", response_model=list[PydanticObjectId])
async def starred_ids(user: User = Depends(get_current_user)) -> list[PydanticObjectId]:
    """The ids of the messages I starred (private to me)."""
    require(user, "chat.list")
    groups = [g.id for g in await my_groups(user)]
    rows = await ChatMessage.find({"group_id": {"$in": groups}, "starred_by": user.id, "deleted_for_all": False, "deleted_for": {"$ne": user.id}}).sort("-_id").limit(500).to_list()
    return [m.id for m in rows]


@router.put("/messages/{message_id}/star", status_code=status.HTTP_204_NO_CONTENT)
async def star_message(message_id: PydanticObjectId, user: User = Depends(get_current_user)) -> None:
    msg, _ = await _message_or_404(message_id, user)
    if msg.deleted_for_all:
        raise HTTPException(status.HTTP_409_CONFLICT, "This message was deleted")
    await ChatMessage.find({"_id": msg.id}).update({"$addToSet": {"starred_by": user.id}})


@router.delete("/messages/{message_id}/star", status_code=status.HTTP_204_NO_CONTENT)
async def unstar_message(message_id: PydanticObjectId, user: User = Depends(get_current_user)) -> None:
    msg, _ = await _message_or_404(message_id, user)
    await ChatMessage.find({"_id": msg.id}).update({"$pull": {"starred_by": user.id}})


@router.put("/groups/{group_id}/pin-chat", response_model=GroupOut)
async def pin_chat(group_id: PydanticObjectId, user: User = Depends(get_current_user)) -> GroupOut:
    """Keep this chat at the top of my list (up to 3)."""
    group = await member_group(group_id, user)
    if user.id not in group.pinned_by:
        if await ChatGroup.find({**groups_of(user), "pinned_by": user.id}).count() >= MAX_PINNED_CHATS:
            raise HTTPException(status.HTTP_409_CONFLICT, f"You can pin up to {MAX_PINNED_CHATS} chats")
        await ChatGroup.find({"_id": group.id}).update({"$addToSet": {"pinned_by": user.id}})
    return await one_group(group.id, user)


@router.delete("/groups/{group_id}/pin-chat", response_model=GroupOut)
async def unpin_chat(group_id: PydanticObjectId, user: User = Depends(get_current_user)) -> GroupOut:
    group = await member_group(group_id, user)
    await ChatGroup.find({"_id": group.id}).update({"$pull": {"pinned_by": user.id}})
    return await one_group(group.id, user)


@router.delete("/messages/{message_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_message(
    message_id: PydanticObjectId,
    scope: str = Query("me", pattern="^(me|everyone)$"),
    user: User = Depends(get_current_user),
) -> None:
    """`me` hides it from you only. `everyone` removes it for the whole group and is for the sender only."""
    msg, group = await _message_or_404(message_id, user)
    if scope == "me":
        await ChatMessage.find({"_id": msg.id}).update({"$addToSet": {"deleted_for": user.id}})
        await publish([user.id], "chat:message_removed", {"group_id": str(group.id), "message_id": str(msg.id)})
        return
    if msg.sender_id != user.id:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the sender can delete a message for everyone")
    if msg.deleted_for_all:
        return
    await trash_message(msg, user, group.name)  # an admin can bring it back for 30 days; its file stays until then
    if msg.approval_id and not msg.reminder:  # withdrawing the card withdraws the question: no more reminders
        await ClientApproval.find({"_id": msg.approval_id, "status": "pending"}).update({"$set": {"status": "cancelled"}})
    await ChatMessage.find({"_id": msg.id}).update(
        {
            "$set": {
                "deleted_for_all": True, "body": "", "html": False, "text": "", "mentions": [], "links": [],
                "file_id": None, "album": [], "duration": None, "reply_to": None, "reactions": {},
            }
        }
    )
    if any(p.message_id == msg.id for p in group.pins):
        await ChatGroup.find({"_id": group.id}).update({"$pull": {"pins": {"message_id": msg.id}}})
        await _push_group(group)
    await publish_message(group, await ChatMessage.get(msg.id), "chat:message_update")


@router.post("/messages/{message_id}/forward", response_model=list[MessageOut], status_code=status.HTTP_201_CREATED)
async def forward_message(message_id: PydanticObjectId, body: ForwardBody, user: User = Depends(get_current_user)) -> list[MessageOut]:
    """Copy a message into other groups you are in. Replies don't carry over; the original sender is shown."""
    msg, _ = await _message_or_404(message_id, user)
    if msg.deleted_for_all:
        raise HTTPException(status.HTTP_409_CONFLICT, "This message was deleted")
    if msg.type == "approval":
        raise HTTPException(status.HTTP_409_CONFLICT, "Approval requests can't be forwarded")
    if msg.type in ("system", "poll"):
        raise HTTPException(status.HTTP_409_CONFLICT, "Group updates and polls can't be forwarded")
    targets = []
    for gid in unique(body.group_ids):
        targets.append(await member_group(gid, user))  # 403/404 before anything is sent
    out = []
    for group in targets:
        copy = await create_message(
            group,
            user,
            type=msg.type,
            body=msg.body,
            html=msg.html,
            text=msg.text,
            links=msg.links,
            file_kind=msg.file_kind,
            file_id=msg.file_id,
            gif=msg.gif,
            album=msg.album,
            duration=msg.duration,
            forwarded_from=msg.forwarded_from or msg.sender_id,
        )
        out.append(await publish_message(group, copy))
    return out
