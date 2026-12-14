"""Helpers for chat groups and messages."""
from datetime import datetime, timedelta, timezone
from typing import Any, Iterable

from beanie import PydanticObjectId
from fastapi import HTTPException, status

from app.core.permissions import can, can_client_access, require
from app.core.timeutil import as_utc
from app.models import File, Project, Subfolder, Task, TrashItem, User
from app.models.approval import ClientApproval
from app.models.review import TaskReview
from app.models.invite import Invite
from app.models.chat import ChatGroup, ChatMessage, LinkRef, Poll, PollOption, Receipt
from app.schemas.chat import (
    PollOptionOut,
    PollOut,
    AlbumItemOut,
    ApprovalOut,
    GroupOut,
    LastMessage,
    MessageOut,
    PresenceOut,
    TaskRef,
    ReactionOut,
    ReceiptOut,
    ReplyOut,
    SubfolderBrief,
)
from app.schemas.file import FileOut
from app.services import richtext
from app.services.notify import notify
from app.services.checklist import delete_files
from app.services.projects import brief, client_team_ids, load_users, public_brief, unique
from app.services.storage import get_storage
from app.services.ws_manager import manager

DELIVER_WINDOW = timedelta(days=30)  # on connect, only recent messages are marked delivered
DELETED_PREVIEW = "This message was deleted"
MAX_TEXT = 4000


async def blockers_of(sender_id: PydanticObjectId, ids: Iterable[PydanticObjectId]) -> set[PydanticObjectId]:
    """Which of these people have blocked the sender: they receive nothing from them."""
    ids = [i for i in unique(ids) if i != sender_id]
    if not ids:
        return set()
    return {u.id for u in await User.find({"_id": {"$in": ids}, "blocked_user_ids": sender_id}).to_list()}


async def check_can_message(group: ChatGroup, sender: User) -> None:
    """In a one-to-one chat nobody can write to a person they blocked, or who blocked them. (In a group, the people who blocked the
    sender just don't receive it.)"""
    if not group.direct:
        return
    if group.client_ids and not await clients_in(group):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "You are no longer on a project together, so this chat is closed.")
    other = next((m for m in everyone(group) if m != sender.id), None)
    if other is None:
        return
    if other in sender.blocked_user_ids:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "You blocked this person. Unblock them in Settings > Blocked to write to them.")
    if await blockers_of(sender.id, [other]):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "You can't message this person.")


def everyone(group: ChatGroup) -> list[PydanticObjectId]:
    """Team members and clients: everyone who can read the group."""
    return unique([*group.member_ids, *group.client_ids])


def groups_of(user: User) -> dict:
    """The chats that list this person. For what someone may actually read, use `my_groups`."""
    return {"$or": [{"member_ids": user.id}, {"client_ids": user.id}]}


async def clients_in(group: ChatGroup) -> list[PydanticObjectId]:
    """The clients who may still read this chat: listed in it, still on the linked subfolder's project and, in a one-to-one chat,
    still on a project with that person."""
    allowed = list(group.client_ids)
    if allowed and group.subfolder_id:
        sub = await Subfolder.get(group.subfolder_id)
        if sub is not None:
            project = await Project.get(sub.project_id)
            allowed = [c for c in allowed if project is not None and c in project.client_ids]
    if allowed and group.direct:
        people = await load_users(allowed)
        # An admin may chat one to one with the client of any project; everyone else must be on a project with them.
        admin = any(m.role == "admin" for m in (await load_users(group.member_ids)).values())
        allowed = [
            c for c in allowed
            if c in people and (set(group.member_ids) & await client_team_ids(people[c]) or (admin and await Project.find({"client_ids": c}).count()))
        ]
    return allowed


async def audience(group: ChatGroup) -> list[PydanticObjectId]:
    """Who anything from this chat (live events, notifications) may be sent to."""
    return unique([*group.member_ids, *await clients_in(group)])


async def may_read(group: ChatGroup, user: User) -> bool:
    if not can(user, "chat.member", group):
        return False
    return user.role != "client" or user.id in await clients_in(group)


async def my_groups(user: User) -> list[ChatGroup]:
    """The chats this person may read."""
    groups = await ChatGroup.find(groups_of(user)).to_list()
    if user.role != "client":
        return groups
    return [g for g in groups if user.id in await clients_in(g)]


# --- Access ------------------------------------------------------------------------------------------------------
async def get_group_or_404(group_id: PydanticObjectId) -> ChatGroup:
    group = await ChatGroup.get(group_id)
    if group is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Group not found")
    return group


async def member_group(group_id: PydanticObjectId, user: User) -> ChatGroup:
    """The group, if the user is in it. Admins get no special view: they see only groups they're in."""
    group = await get_group_or_404(group_id)
    require(user, "chat.member", group)
    if user.role == "client" and user.id not in await clients_in(group):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Insufficient permissions")
    return group


async def check_people(ids: Iterable[PydanticObjectId]) -> None:
    found = await load_users(ids)
    for uid in unique(ids):
        u = found.get(uid)
        if u is None or not u.is_active or u.role not in ("admin", "employee"):
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Every member must be an active team member")


async def reachable_clients(user: User, project_id: PydanticObjectId | None = None) -> dict[PydanticObjectId, User]:
    """The clients a team member may chat with or add to a group: an admin, any project's client; anyone else, the clients of
    projects whose client-visible team they are on. With a project: only that project's."""
    query: dict = {"client_ids.0": {"$exists": True}}
    if project_id:
        query["_id"] = project_id
    projects = await Project.find(query).to_list()
    if user.role != "admin":
        mine = await Subfolder.find(
            {"project_id": {"$in": [p.id for p in projects]}, "client_visible": {"$ne": False}, "$or": [{"head_ids": user.id}, {"member_ids": user.id}]}
        ).to_list()
        projects = [p for p in projects if p.id in {s.project_id for s in mine}]
    people = await load_users(unique(c for p in projects for c in p.client_ids))
    return {i: u for i, u in people.items() if u.role == "client" and u.is_active}


async def split_people(ids: list, user: User, subfolder_id: PydanticObjectId | None) -> tuple[list, list]:
    """The ids as (team members, clients), refusing anyone this person may not add."""
    found = await load_users(ids)
    clients = [i for i in unique(ids) if i in found and found[i].role == "client"]
    team = [i for i in unique(ids) if i not in clients]
    await check_people(team)
    if clients:
        linked = await Subfolder.get(subfolder_id) if subfolder_id else None
        allowed = await reachable_clients(user, linked.project_id if linked else None)
        if any(c not in allowed for c in clients):
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                "You can only add clients of your own projects" + (", and of this chat's linked project" if linked else ""),
            )
    return team, clients


async def check_subfolder_link(subfolder_id: PydanticObjectId, user: User) -> Subfolder:
    sub = await Subfolder.get(subfolder_id)
    if sub is None or not can(user, "chat.link", sub):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Pick a subfolder you are a member of")
    return sub


# --- Receipts and status ---------------------------------------------------------------------------------------
def joined_at(group: ChatGroup, uid: PydanticObjectId) -> datetime:
    when = (group.joined_at or {}).get(str(uid))
    return as_utc(when or group.created_at)


def recipients(msg: ChatMessage, group: ChatGroup) -> list[PydanticObjectId]:
    """Who should receive a message: everyone but the sender who was already in the group when it was sent."""
    sent = as_utc(msg.created_at)
    return [m for m in everyone(group) if m != msg.sender_id and joined_at(group, m) <= sent]


def status_of(msg: ChatMessage, group: ChatGroup) -> str:
    rec = recipients(msg, group)
    seen = {r.user_id for r in msg.seen_by}
    delivered = seen | {r.user_id for r in msg.delivered_to}
    if rec and all(u in seen for u in rec):
        return "seen"
    if rec and all(u in delivered for u in rec):
        return "delivered"
    return "sent"


def plain_of(msg: ChatMessage) -> str:
    """The message text without formatting."""
    return msg.text if msg.html else msg.body


def admins_of(group: ChatGroup) -> list[PydanticObjectId]:
    """Who runs the group. Groups made before admins existed have none stored: their creator is the admin."""
    return [a for a in (group.admin_ids or [group.created_by]) if a in group.member_ids]


def preview_of(msg: ChatMessage, file: File | None = None) -> str:
    if msg.deleted_for_all:
        return DELETED_PREVIEW
    if msg.type == "approval":
        return ("⏰ Reminder: " if msg.reminder else "✅ Approval: ") + plain_of(msg)
    if msg.type == "image":
        if msg.gif:
            return "🎞️ " + ("Sticker" if msg.gif.kind == "sticker" else "GIF")
        if len(msg.album) > 1:
            return f"📷 {len(msg.album)} photos" + (f": {plain_of(msg)}" if plain_of(msg) else "")
        return "📷 " + (plain_of(msg) or "Photo")
    if msg.type == "voice":
        return "🎤 Voice message"
    if msg.type == "poll" and msg.poll:
        return f"📊 Poll: {msg.poll.question}"
    if msg.type == "file":
        return "📎 " + (plain_of(msg) or (file.name if file else "File"))
    return plain_of(msg)


# --- Output ----------------------------------------------------------------------------------------------------------
def approval_out(a: ClientApproval, files: dict[PydanticObjectId, File], who) -> ApprovalOut:
    return ApprovalOut(
        id=a.id,
        question=a.question,
        files=[FileOut.model_validate(files[i], from_attributes=True) for i in a.file_ids if i in files],
        approve_label=a.approve_label,
        reject_label=a.reject_label,
        status=a.status,
        reason=a.reason,
        answered_by=who(a.answered_by) if a.answered_by else None,
        answered_at=as_utc(a.answered_at) if a.answered_at else None,
        created_at=as_utc(a.created_at),
        next_reminder_at=as_utc(a.next_reminder_at) if a.status == "pending" else None,
    )


async def message_outs(messages: list[ChatMessage], groups: dict[PydanticObjectId, ChatGroup]) -> list[MessageOut]:
    files = {f.id: f for f in await File.find({"_id": {"$in": unique([*(m.file_id for m in messages if m.file_id and not m.deleted_for_all), *(a.file_id for m in messages if not m.deleted_for_all for a in m.album)])}}).to_list()}
    approvals = {
        a.id: a
        for a in await ClientApproval.find(
            {"_id": {"$in": unique(m.approval_id for m in messages if m.approval_id and not m.deleted_for_all)}}
        ).to_list()
    }
    approval_files = {
        f.id: f for f in await File.find({"_id": {"$in": unique(i for a in approvals.values() for i in a.file_ids)}}).to_list()
    }
    # A card whose id is not a chat question is a task submission sent to the client: built from the submission itself.
    from app.services import signoff  # late: signoff posts its cards through this module

    other = unique(m.approval_id for m in messages if m.approval_id and not m.deleted_for_all and m.approval_id not in approvals)
    submissions = {r.id: r for r in await TaskReview.find({"_id": {"$in": other}}).to_list()} if other else {}
    card_tasks, rounds, hidden_cards = {}, [], set()
    if submissions:
        card_tasks = {t.id: t for t in await Task.find({"_id": {"$in": unique(r.task_id for r in submissions.values())}}).to_list()}
        rounds = await TaskReview.find({"task_id": {"$in": list(card_tasks)}}).to_list()
        shut = {s.id for s in await Subfolder.find({"_id": {"$in": unique(t.subfolder_id for t in card_tasks.values())}, "client_visible": False}).to_list()}
        hidden_cards = {t.id for t in card_tasks.values() if not t.client_visible or t.subfolder_id in shut}
        approval_files.update({f.id: f for f in await File.find({"_id": {"$in": unique(i for r in submissions.values() for i in r.file_ids)}}).to_list()})
    tasks = {t.id: t for t in await Task.find({"_id": {"$in": unique(m.task_id for m in messages if m.task_id)}}).to_list()}
    replies = {
        r.id: r for r in await ChatMessage.find({"_id": {"$in": unique(m.reply_to for m in messages if m.reply_to)}}).to_list()
    }
    # In a chat with clients, a "Task created" chip is shown only when every client there may see that task.
    shared = [(m.group_id, tasks[m.task_id]) for m in messages if m.task_id in tasks and groups[m.group_id].client_ids]
    secret: set[tuple] = set()
    if shared:
        subs = {s.id: s for s in await Subfolder.find({"_id": {"$in": unique(t.subfolder_id for _, t in shared)}}).to_list()}
        projects = {p.id: p for p in await Project.find({"_id": {"$in": unique(s.project_id for s in subs.values())}}).to_list()}
        readers = await load_users(c for gid, _ in shared for c in groups[gid].client_ids)
        for gid, t in shared:
            sub = subs.get(t.subfolder_id)
            if sub is None or not all(can_client_access(readers[c], projects.get(sub.project_id), sub, t) for c in groups[gid].client_ids if c in readers):
                secret.add((gid, t.id))
    people = await load_users(
        [m.sender_id for m in messages]
        + [m.forwarded_from for m in messages if m.forwarded_from]
        + [r.sender_id for r in replies.values()]
        + [a.answered_by for a in approvals.values() if a.answered_by]
        + [a.user_id for r in submissions.values() for a in r.approvers if a.type == "client"]
    )

    out = []
    for m in messages:
        group = groups[m.group_id]
        show = public_brief if group.client_ids else brief
        who = lambda uid: show(people[uid]) if uid in people else None  # noqa: E731, B023
        gone = m.deleted_for_all
        reply = None
        if m.reply_to and not gone and (r := replies.get(m.reply_to)):
            reply = ReplyOut(
                id=r.id,
                sender=who(r.sender_id),
                type=r.type,
                preview=preview_of(r, files.get(r.file_id) if r.file_id else None),
                deleted=r.deleted_for_all,
            )
        file = files.get(m.file_id) if m.file_id and not gone else None
        approval = approval_out(approvals[m.approval_id], approval_files, who) if m.approval_id in approvals else None
        if m.approval_id in submissions and (task := card_tasks.get(submissions[m.approval_id].task_id)):
            round_ = submissions[m.approval_id]
            approval = signoff.card_out(round_, task, signoff.version_of(round_, rounds), approval_files, who, bool(group.client_ids) and task.id in hidden_cards)
        out.append(
            MessageOut(
                id=m.id,
                group_id=m.group_id,
                sender=who(m.sender_id),
                type=m.type,
                body="" if gone else m.body,
                html=m.html and not gone,
                text="" if gone else plain_of(m),
                mentions=[] if gone else m.mentions,
                links=[] if gone else [link.url for link in m.links],
                file=FileOut.model_validate(file, from_attributes=True) if file else None,
                gif=None if gone else m.gif,
                poll=None
                if gone or not m.poll
                else PollOut(
                    question=m.poll.question,
                    multiple=m.poll.multiple,
                    options=[PollOptionOut(id=o.id, text=o.text, voter_ids=m.poll.votes.get(o.id, [])) for o in m.poll.options],
                ),
                album=[] if gone else [AlbumItemOut(file=FileOut.model_validate(files[a.file_id], from_attributes=True), caption=a.caption) for a in m.album if a.file_id in files],
                duration=None if gone else m.duration,
                reply=reply,
                forwarded_from=None if gone else (who(m.forwarded_from) if m.forwarded_from else None),
                approval=approval,
                reminder=m.reminder and not gone,
                task=TaskRef(id=m.task_id, title=tasks[m.task_id].title) if m.task_id in tasks and not gone and (m.group_id, m.task_id) not in secret else None,
                reactions=[] if gone else [ReactionOut(emoji=e, user_ids=ids) for e, ids in m.reactions.items() if ids],
                delivered_to=[ReceiptOut(user_id=r.user_id, at=as_utc(r.at)) for r in m.delivered_to],
                seen_by=[ReceiptOut(user_id=r.user_id, at=as_utc(r.at)) for r in m.seen_by],
                played_by=[ReceiptOut(user_id=r.user_id, at=as_utc(r.at)) for r in m.played_by],
                status=status_of(m, group),
                deleted=gone,
                edited_at=None if gone or not m.edited_at else as_utc(m.edited_at),
                client_id=m.client_id,
                created_at=as_utc(m.created_at),
            )
        )
    return out


def presence_of(user: User) -> PresenceOut:
    return PresenceOut(online=manager.is_online(user.id), last_seen=as_utc(user.last_seen_at) if user.last_seen_at else None)


async def unread_count(group: ChatGroup, user: User) -> int:
    return await ChatMessage.find(
        {
            "group_id": group.id,
            "sender_id": {"$ne": user.id, "$nin": user.blocked_user_ids},
            "created_at": {"$gte": joined_at(group, user.id)},
            "seen_by.user_id": {"$ne": user.id},
            "deleted_for": {"$ne": user.id},
            "deleted_for_all": False,
            "type": {"$ne": "system"},  # "Mia made Max an admin" is not news worth a badge
        }
    ).count()


def _shown(person: User, viewer: User):
    return public_brief(person) if viewer.role == "client" else brief(person)


async def client_projects_of(client: User) -> list[tuple[PydanticObjectId, set[PydanticObjectId]]]:
    """Each of a client's projects with the team they see there."""
    projects = await Project.find({"client_ids": client.id}).to_list()
    subs = await Subfolder.find({"project_id": {"$in": [p.id for p in projects]}, "client_visible": {"$ne": False}}).to_list()
    return [(p.id, {u for s in subs if s.project_id == p.id for u in (*s.head_ids, *s.member_ids)}) for p in projects]


def _last_line(g: ChatGroup, last: ChatMessage | None, files: dict, people: dict, reaction, viewer: User) -> LastMessage | None:
    """What the chat list shows under the name: the last message, or, when someone reacted after it, "Rahul reacted 👍 to “…”"."""
    if last is None:
        return None
    if reaction:
        r, target = reaction
        who = "You" if r["user_id"] == viewer.id else (people[r["user_id"]].name.split()[0] if r["user_id"] in people else "Someone")
        quoted = (preview_of(target, files.get(target.file_id) if target.file_id else None) or "message")[:40]
        return LastMessage(
            id=last.id, preview=f"{who} reacted {r['emoji']} to “{quoted}”", kind="reaction",
            sender=_shown(people[r["user_id"]], viewer) if r["user_id"] in people else None, at=as_utc(last.created_at), mine=r["user_id"] == viewer.id,
        )
    return LastMessage(
        id=last.id,
        preview=preview_of(last, files.get(last.file_id) if last.file_id else None),
        sender=_shown(people[last.sender_id], viewer) if last.sender_id in people else None,
        at=as_utc(last.created_at),
        mine=last.sender_id == viewer.id,
    )


async def group_outs(groups: list[ChatGroup], viewer: User) -> list[GroupOut]:
    subs = {s.id: s for s in await Subfolder.find({"_id": {"$in": unique(g.subfolder_id for g in groups if g.subfolder_id)}}).to_list()}
    lasts: dict[PydanticObjectId, ChatMessage | None] = {}
    for g in groups:
        lasts[g.id] = await ChatMessage.find({"group_id": g.id, "deleted_for": {"$ne": viewer.id}, "sender_id": {"$nin": viewer.blocked_user_ids}}).sort("-_id").first_or_none()
    last_files = {
        f.id: f for f in await File.find({"_id": {"$in": [m.file_id for m in lasts.values() if m and m.file_id]}}).to_list()
    }
    # The newest reaction counts as the latest thing in the chat when it came after the last message and is on a message this person can see.
    reacted: dict = {}
    for g in groups:
        r = g.last_reaction
        if r and lasts[g.id] and as_utc(r["at"]) > as_utc(lasts[g.id].created_at) and r["user_id"] not in viewer.blocked_user_ids:
            target = await ChatMessage.get(r["message_id"])
            if target and not target.deleted_for_all and viewer.id not in target.deleted_for:
                reacted[g.id] = (r, target)
    people = await load_users([m for g in groups for m in everyone(g)] + [m.sender_id for m in lasts.values() if m] + [r["user_id"] for r, _ in reacted.values()])
    icons = {f.id: f for f in await File.find({"_id": {"$in": [g.icon_file_id for g in groups if g.icon_file_id]}}).to_list()}

    clients = {u.id: u for u in people.values() if u.role == "client"}
    projects = await client_projects_of(viewer) if viewer.role == "client" else []
    out = []
    for g in groups:
        last = lasts[g.id]
        sub = subs.get(g.subfolder_id) if g.subfolder_id else None
        show = public_brief if viewer.role == "client" else brief
        here: list[PydanticObjectId] = []  # a client's view: the projects this chat belongs under (none: all of them)
        if viewer.role == "client":
            if sub is not None:
                here = [sub.project_id]
            elif g.direct:
                here = [pid for pid, team in projects if set(g.member_ids) & team]
            if sub is not None and not can_client_access(viewer, await Project.get(sub.project_id), sub):
                sub = None  # hidden from clients: not even its name
        elif sub is not None and viewer.id not in g.client_ids and not can(viewer, "subfolder.view", sub):
            sub = None  # a subfolder they cannot open is not named to them
        out.append(
            GroupOut(
                id=g.id,
                name=(g.nicknames.get(str(viewer.id)) or next((people[m].name for m in everyone(g) if m != viewer.id and m in people), g.name)) if g.direct else g.name,
                real_name=next((people[m].name for m in everyone(g) if m != viewer.id and m in people), "") if g.direct and g.nicknames.get(str(viewer.id)) else "",
                direct=g.direct,
                members=[show(people[m]) for m in everyone(g) if m in people],
                has_client=bool(g.client_ids),
                client_companies={} if viewer.role == "client" else {str(c): clients[c].client_company for c in g.client_ids if c in clients and clients[c].client_company},
                project_ids=here,
                joined_at={str(m): joined_at(g, m) for m in everyone(g)},
                created_by=g.created_by,
                description=g.description,
                icon=FileOut.model_validate(icons[g.icon_file_id], from_attributes=True) if g.icon_file_id in icons else None,
                admin_ids=admins_of(g),
                is_admin=False if g.direct else viewer.id in admins_of(g),
                notify_mode="mentions" if viewer.id in g.mentions_only_by else "all",
                subfolder=SubfolderBrief(id=sub.id, name=sub.name, project_id=sub.project_id) if sub else None,
                last_message=_last_line(g, last, last_files, people, reacted.get(g.id), viewer),
                unread_count=await unread_count(g, viewer),
                can_manage=False if g.direct else can(viewer, "chat.manage", g, creator_id=g.created_by),
                can_invite=can(viewer, "chat.invite", sub),
                can_pin=can(viewer, "chat.pin", g),
                pinned_ids=[p.message_id for p in reversed(g.pins)],
                pinned=viewer.id in g.pinned_by,
                archived=viewer.id in g.archived_by,
                marked_unread=viewer.id in g.marked_unread_by,
                presence={str(m): presence_of(people[m]) for m in everyone(g) if m in people},
                created_at=as_utc(g.created_at),
            )
        )
    return out


async def one_group(group_id: PydanticObjectId, viewer: User) -> GroupOut:
    return (await group_outs([await ChatGroup.get(group_id)], viewer))[0]


# --- Live events -----------------------------------------------------------------------------------------------
async def publish(user_ids: Iterable[PydanticObjectId], event: str, data: Any) -> None:
    await manager.send_to_users(user_ids, event, data)


async def publish_message(group: ChatGroup, msg: ChatMessage, event: str = "chat:message") -> MessageOut:
    out = (await message_outs([msg], {group.id: group}))[0]
    readers = await audience(group)
    blocked = await blockers_of(msg.sender_id, readers)  # no live message from someone they blocked
    await publish([m for m in readers if m not in blocked], event, out.model_dump(mode="json"))
    return out


async def publish_receipts(group: ChatGroup, user: User, kind: str, ids: list[PydanticObjectId], at: datetime) -> None:
    if ids:
        await publish(
            await audience(group),
            "chat:receipts",
            {"group_id": str(group.id), "user_id": str(user.id), "kind": kind, "message_ids": [str(i) for i in ids], "at": at.isoformat()},
        )


async def notify_members(
    user_ids: Iterable[PydanticObjectId],
    actor: User,
    *,
    type: str,
    title: str,
    body: str,
    group_id: PydanticObjectId | None,
    message_id: PydanticObjectId | None = None,
) -> None:
    """notify() with a link that suits each person's area of the app. The actor isn't told about their own action."""
    user_ids = list(user_ids)
    if group_id is not None and not type.startswith(("mention", "approval", "client_approval")):
        group = await ChatGroup.get(group_id)  # "mentions only": nothing but @mentions and approvals reaches them
        if group and group.mentions_only_by:
            user_ids = [u for u in user_ids if u not in group.mentions_only_by]
        if group and group.client_ids:  # a client who lost access is told nothing about the chat
            shut = set(group.client_ids) - set(await clients_in(group))
            user_ids = [u for u in user_ids if u not in shut]
    people = await load_users([u for u in unique(user_ids) if u != actor.id])
    for role, base in (("admin", "/admin/chat"), ("employee", "/app/chat"), ("client", "/client/portal")):
        ids = [u.id for u in people.values() if u.role == role and u.is_active]
        link = base + (f"?group={group_id}" if group_id else "") + (f"&message={message_id}" if group_id and message_id else "")
        await notify(ids, type=type, title=title, body=body, link=link, actor_id=actor.id, mute_key=f"chat:{group_id}" if group_id else None)


async def add_receipts(
    group: ChatGroup, user: User, *, seen: bool, message_ids: list[PydanticObjectId] | None = None
) -> list[PydanticObjectId]:
    """Record that `user` received (and, with seen=True, read) messages. Returns ids newly marked."""
    now = datetime.now(timezone.utc)
    since = joined_at(group, user.id)
    if not seen:
        since = max(since, now - DELIVER_WINDOW)  # on connect, don't walk the whole history
    base: dict = {"group_id": group.id, "sender_id": {"$ne": user.id}, "created_at": {"$gte": since}}
    if message_ids is not None:
        base["_id"] = {"$in": message_ids}

    newly_delivered = await ChatMessage.find({**base, "delivered_to.user_id": {"$ne": user.id}}).to_list()
    if newly_delivered:
        ids = [m.id for m in newly_delivered]
        await ChatMessage.find({"_id": {"$in": ids}, "delivered_to.user_id": {"$ne": user.id}}).update(
            {"$push": {"delivered_to": Receipt(user_id=user.id, at=now).model_dump()}}
        )
        await publish_receipts(group, user, "delivered", ids, now)
    if not seen:
        return [m.id for m in newly_delivered]

    unseen = await ChatMessage.find({**base, "seen_by.user_id": {"$ne": user.id}}).to_list()
    ids = [m.id for m in unseen]
    if ids:
        await ChatMessage.find({"_id": {"$in": ids}, "seen_by.user_id": {"$ne": user.id}}).update(
            {"$push": {"seen_by": Receipt(user_id=user.id, at=now).model_dump()}}
        )
        await publish_receipts(group, user, "seen", ids, now)
    return ids


async def publish_presence(user: User, online: bool) -> None:
    """Tell everyone who is connected that this person came online or went offline (with when they were last seen)."""
    seen = datetime.now(timezone.utc)
    await manager.send_to_users(
        await _presence_audience(user), "chat:presence", {"user_id": str(user.id), "online": online, "last_seen": seen.isoformat() if not online else None}
    )


async def _presence_audience(user: User) -> list[PydanticObjectId]:
    """The team hears about everyone; a client only about the people they share a chat with."""
    online = manager.online_ids()
    clients = {u.id for u in await User.find({"_id": {"$in": online}, "role": "client"}).to_list()}
    if not clients:
        return online
    shared: set[PydanticObjectId] = set()
    for group in await ChatGroup.find(groups_of(user)).to_list():
        people = await audience(group)
        if user.id in people:
            shared.update(people)
    return [i for i in online if i not in clients or i in shared]


async def on_connect(user: User) -> None:
    """A device came online: everything waiting for it counts as delivered."""
    for group in await my_groups(user):
        await add_receipts(group, user, seen=False)


async def typing(user: User, group_id: Any) -> None:
    """Tell the rest of the group that `user` is typing. Silently ignores anything invalid."""
    if not PydanticObjectId.is_valid(group_id):
        return
    group = await ChatGroup.get(PydanticObjectId(group_id))
    if group is None or not await may_read(group, user):
        return
    await publish(
        [m for m in await audience(group) if m != user.id],
        "chat:typing",
        {"group_id": str(group.id), "user_id": str(user.id), "name": user.name, "avatar_url": user.avatar_url},
    )


async def recording(user: User, group_id: Any, active: Any) -> None:
    """Tell the rest of the group that `user` is recording a voice note (or has stopped). Silently ignores anything invalid."""
    if not PydanticObjectId.is_valid(group_id):
        return
    group = await ChatGroup.get(PydanticObjectId(group_id))
    if group is None or not await may_read(group, user):
        return
    await publish(
        [m for m in await audience(group) if m != user.id],
        "chat:recording",
        {"group_id": str(group.id), "user_id": str(user.id), "name": user.name, "active": active is not False},
    )


# --- Files -------------------------------------------------------------------------------------------------------------
async def check_attachment(msg_type: str, file_id: PydanticObjectId, user: User) -> File:
    """The file must be the sender's own upload and match the message type."""
    f = await File.get(file_id)
    if f is None or (f.owner_id != user.id and user.role != "admin"):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Invalid file: upload it first")
    drive_file = f.kind == "link" and f.drive is not None and msg_type == "file"  # a Google Drive file shares as a card
    if f.kind != "upload" and not drive_file:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Send an uploaded file, not a link")
    if msg_type == "image" and not f.mime.startswith("image/"):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "That file is not an image")
    if msg_type == "voice" and not f.mime.startswith("audio/"):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "That file is not audio")
    return f


async def drop_file_if_unused(file_id: PydanticObjectId | None, ignore_trash: PydanticObjectId | None = None) -> None:
    """Delete a message's file once nothing uses it: no live message (a forward shares the same file) and no deleted
    message still waiting in the trash. `ignore_trash` is the trash item being purged right now."""
    if file_id is None:
        return
    if await ChatMessage.find({"$or": [{"file_id": file_id}, {"album.file_id": file_id}], "deleted_for_all": False}).count():
        return
    waiting = {"kind": "message", "$or": [{"payload.message.file_id": file_id}, {"payload.message.album.file_id": file_id}]}
    if ignore_trash:
        waiting["_id"] = {"$ne": ignore_trash}
    if await TrashItem.find(waiting).count():
        return
    f = await File.get(file_id)
    if f:
        if f.storage_key:
            await get_storage().delete(f.storage_key)
        await f.delete()


async def delete_group_content(group: ChatGroup) -> None:
    from app.services.trash import purge_group_messages  # late: the trash service imports this module

    if group.icon_file_id:
        await drop_file_if_unused(group.icon_file_id)

    await purge_group_messages(group.id)
    msgs = await ChatMessage.find({"group_id": group.id}).to_list()
    await ChatMessage.find({"group_id": group.id}).delete()
    for fid in unique([*(m.file_id for m in msgs if m.file_id), *(a.file_id for m in msgs for a in m.album)]):
        await drop_file_if_unused(fid)
    approvals = await ClientApproval.find({"group_id": group.id}).to_list()
    await ClientApproval.find({"group_id": group.id}).delete()
    await delete_files(unique(i for a in approvals for i in a.file_ids))
    await Invite.find({"group_id": group.id}).delete()


async def create_message(group: ChatGroup, sender: User, **fields) -> ChatMessage:
    """Store a message and bump the group's activity. Anyone with the app open already has it: that's "delivered"."""
    now = datetime.now(timezone.utc)
    if fields.get("file_id") and fields.get("type") in ("image", "file") and "file_kind" not in fields:
        f = await File.get(fields["file_id"])
        fields["file_kind"] = "media" if f and f.mime.startswith(("image/", "video/")) else "doc"
    msg = ChatMessage(group_id=group.id, sender_id=sender.id, created_at=now, **fields)
    blocked = await blockers_of(sender.id, everyone(group))  # people who blocked the sender are not told anything
    msg.delivered_to = [Receipt(user_id=m, at=now) for m in everyone(group) if m != sender.id and m not in blocked and manager.is_online(m)]
    await msg.insert()
    await ChatGroup.find({"_id": group.id}).update({"$set": {"last_message_at": now}})
    await _unarchive_for_new_message(group, sender)
    return msg


async def post_system(group: ChatGroup, actor: User, text: str) -> MessageOut:
    """A line in the conversation about the group itself (\"Mia made Max an admin\"). It does not bring archived chats back."""
    now = datetime.now(timezone.utc)
    msg = ChatMessage(group_id=group.id, sender_id=actor.id, type="system", body=text, created_at=now)
    msg.delivered_to = [Receipt(user_id=m, at=now) for m in everyone(group) if m != actor.id and manager.is_online(m)]
    await msg.insert()
    await ChatGroup.find({"_id": group.id}).update({"$set": {"last_message_at": now}})
    return await publish_message(group, msg)


async def _unarchive_for_new_message(group: ChatGroup, sender: User) -> None:
    """An archived chat comes back to the list when a new message arrives, unless that person muted it."""
    from app.services.notify import is_muted  # late: keeps this module's import list as it was

    waiting = [m for m in group.archived_by if m != sender.id]
    if not waiting:
        return
    people = await load_users(waiting)
    back = [uid for uid in waiting if uid in people and not is_muted(people[uid], f"chat:{group.id}")]
    if not back:
        return
    await ChatGroup.find({"_id": group.id}).update({"$pull": {"archived_by": {"$in": back}}})
    await publish(back, "chat:group", {"group_id": str(group.id)})


# --- Rich text, mentions and sending ------------------------------------------------------------------------------------
def compose(body: str, html: bool, *, required: bool) -> dict:
    """Message fields for a body: clean HTML plus the plain text, mentions and links read from it."""
    if not html:
        text = body.strip()
        return {"body": text, "html": False, "text": "", "mentions": [], "links": [LinkRef(url=u) for u in richtext.links_in(text)]}
    clean = richtext.sanitize(body)
    text, mentions, links = richtext.read(clean)
    if required and not text:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "A text message needs some text")
    if len(text) > MAX_TEXT:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, f"Keep messages under {MAX_TEXT} characters")
    return {"body": clean if text else "", "html": bool(text), "text": text, "mentions": mentions, "links": [LinkRef(url=u) for u in links]}


async def post_message(group: ChatGroup, sender: User, **fields) -> MessageOut:
    """Create, publish and notify: what every normal send does, whether typed now or scheduled earlier."""
    await check_can_message(group, sender)
    blocked = await blockers_of(sender.id, everyone(group))
    allowed = {m for m in everyone(group) if m != sender.id and m not in blocked}
    fields["mentions"] = [m for m in fields.get("mentions", []) if m in allowed]  # only people who can read it
    msg = await create_message(group, sender, **fields)
    out = await publish_message(group, msg)
    if msg.mentions:
        await notify_members(
            msg.mentions,
            sender,
            type="mention",
            title=f"{sender.name} mentioned you in {group.name}",
            body=plain_of(msg)[:140],
            group_id=group.id,
            message_id=msg.id,
        )
    return out
