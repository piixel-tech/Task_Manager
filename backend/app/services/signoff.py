"""Who signs a submission off (CLIENT_SPEC 6): a head, an admin, the client, or a mix.

A submission (`TaskReview`) is the only record. The head's "To review", the client's Approvals page and the approval cards in
chat all read and answer that same record, so they can never disagree.

Each approver type is a "side". Any one person of a side answers for it; the round is approved when every side has approved, and
one rejection sends it back. A plain head review lists no approvers at all: `approver_id` alone decides it.
"""
from datetime import datetime, timezone
from typing import Iterable

from beanie import PydanticObjectId
from fastapi import HTTPException, status

from app.core.permissions import can, can_client_access
from app.core.timeutil import as_utc, today_local
from app.integrations.runner import schedule_push
from app.models import ChatGroup, ChatMessage, File, Project, Subfolder, Task, TaskReview, User
from app.models.approval import REMIND_EVERY
from app.models.review import ReviewApprover
from app.schemas.chat import ApprovalOut
from app.schemas.file import FileOut
from app.schemas.task import ApprovalBadge
from app.services import richtext
from app.services.activity import log_task
from app.services.notify import notify
from app.services.projects import load_users, unique
from app.services.tasks import notify_task, now_utc, stop_timers

SIDES = ("head", "admin", "client")
GONE_QUESTION = "This approval request is no longer available"


def short(text: str, limit: int = 240) -> str:
    text = " ".join(text.split())
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "…"


def plain(text: str | None, html: bool) -> str:
    if not text:
        return ""
    return richtext.read(text)[0] if html else text


# --- Reading a round -------------------------------------------------------------------------------------------------
def entries(review: TaskReview, side: str) -> list[ReviewApprover]:
    return [a for a in review.approvers if a.type == side]


def side_status(review: TaskReview, side: str) -> str | None:
    """None when this side wasn't asked."""
    found = [a.status for a in entries(review, side)]
    if not found:
        return None
    return "rejected" if "rejected" in found else "approved" if "approved" in found else "pending"


def side_decider(review: TaskReview, side: str) -> ReviewApprover | None:
    """The entry that answered for this side. A rejection outranks an approval (a second client may send approved work back)."""
    answered = [a for a in entries(review, side) if a.status != "pending"]
    return next((a for a in answered if a.status == "rejected"), answered[0] if answered else None)


def waiting_for(review: TaskReview) -> list[str]:
    """Whose answer a pending round is missing."""
    if review.decision != "pending":
        return []
    if not review.approvers:
        return ["head"]
    return [s for s in SIDES if side_status(review, s) == "pending"]


def my_side(review: TaskReview, user: User) -> str | None:
    """The team side this person can still answer for: "admin" on a round sent to admins."""
    if review.decision != "pending" or user.role != "admin" or not user.is_active:
        return None
    asked = any(a.user_id == user.id for a in entries(review, "admin"))
    return "admin" if asked and side_status(review, "admin") == "pending" else None


def can_decide(viewer: User, review: TaskReview, sub: Subfolder | None) -> bool:
    if review.decision != "pending":
        return False
    if not review.approvers:
        return can(viewer, "task.review", sub, approver_id=review.approver_id)
    return my_side(review, viewer) is not None


def version_of(review: TaskReview, rounds: Iterable[TaskReview]) -> int:
    """v1, v2... of one person's work on the task."""
    return sum(1 for r in rounds if r.task_id == review.task_id and r.submitted_by == review.submitted_by and r.round <= review.round)


def involved_query(user_id: PydanticObjectId) -> dict:
    """Every round that was sent to this team member."""
    return {"$or": [{"approver_id": user_id}, {"approvers": {"$elemMatch": {"user_id": user_id, "type": "admin"}}}]}


def actionable_query(user_id: PydanticObjectId) -> dict:
    """The pending rounds this team member can decide right now."""
    return {
        "decision": "pending",
        "$or": [
            {"approver_id": user_id, "approvers.0": {"$exists": False}},
            {
                "$and": [
                    {"approvers": {"$elemMatch": {"user_id": user_id, "type": "admin"}}},
                    {"approvers": {"$not": {"$elemMatch": {"type": "admin", "status": {"$ne": "pending"}}}}},
                ]
            },
        ],
    }


def badges(rounds: Iterable[TaskReview], with_reason: bool) -> list[ApprovalBadge]:
    """The badges of a task, from each person's newest round."""
    latest: dict = {}
    for r in sorted(rounds, key=lambda r: r.round):
        latest[r.submitted_by] = r
    out: dict[str, ApprovalBadge] = {}
    for r in latest.values():
        client = side_status(r, "client")
        for side in waiting_for(r):
            out.setdefault(f"waiting_{side}", ApprovalBadge(kind=f"waiting_{side}"))
        if client == "approved":
            out.setdefault("client_approved", ApprovalBadge(kind="client_approved"))
        if client == "rejected" and r.decision == "changes_requested":
            no = side_decider(r, "client")
            reason = plain(no.comment, no.comment_html) if no and with_reason else None
            out.setdefault("client_rejected", ApprovalBadge(kind="client_rejected", reason=reason))
    return list(out.values())


# --- Who can be asked ------------------------------------------------------------------------------------------------
async def context_of(task: Task) -> tuple[Project | None, Subfolder | None]:
    sub = await Subfolder.get(task.subfolder_id)
    return (await Project.get(sub.project_id) if sub else None), sub


async def project_clients(project: Project | None) -> list[User]:
    if project is None or not project.client_ids:
        return []
    people = await load_users(project.client_ids)
    return sorted((u for u in people.values() if u.role == "client" and u.is_active), key=lambda u: u.name.lower())


async def eligible_clients(task: Task) -> list[User]:
    """The project's clients who may see this task. None when the task or its subfolder is hidden from clients."""
    project, sub = await context_of(task)
    if sub is None:
        return []
    return [u for u in await project_clients(project) if can_client_access(u, project, sub, task)]


async def admin_approvers(submitter: PydanticObjectId) -> list[User]:
    return [u for u in await User.find({"role": "admin", "is_active": True}).to_list() if u.id != submitter]


async def client_targets(task: Task, picked: list[PydanticObjectId], approve_by: str | None) -> list[ReviewApprover]:
    """The client side of a round: the picked clients, or all of them."""
    allowed = await eligible_clients(task)
    if not allowed:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "No client of this project can see this task")
    ids = [u.id for u in allowed]
    if any(i not in ids for i in picked):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Pick clients of this project")
    if approve_by and approve_by < today_local().isoformat():
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "The “Approve by” date is in the past")
    return [ReviewApprover(user_id=i, type="client") for i in (unique(picked) or ids)]


async def external_approvers(task: Task, submitter: PydanticObjectId, *, to_admin: bool, to_client: bool, client_ids: list, approve_by: str | None) -> list[ReviewApprover]:
    if not (to_admin or to_client):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Pick Admin, Client or both")
    out: list[ReviewApprover] = []
    if to_admin:
        admins = await admin_approvers(submitter)
        if not admins:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "There is no other admin to approve this")
        out += [ReviewApprover(user_id=a.id, type="admin") for a in admins]
    if to_client:
        out += await client_targets(task, client_ids, approve_by)
    return out


# --- Cards in chat (8b) ----------------------------------------------------------------------------------------------
def card_question(task: Task, version: int) -> str:
    return f"Please approve “{task.title}” (v{version})"


def card_out(review: TaskReview, task: Task, version: int, files: dict, who, hidden: bool) -> ApprovalOut:
    """The chat card of a submission: the same record, seen as the question put to the client."""
    answer = side_status(review, "client")
    state = answer if answer in ("approved", "rejected") else "pending" if review.decision == "pending" else "cancelled"
    done = side_decider(review, "client")
    if hidden:  # hidden from clients since it was posted: the card in their chat says nothing any more
        state, done = "cancelled", None
    return ApprovalOut(
        id=review.id,
        question=GONE_QUESTION if hidden else card_question(task, version),
        files=[] if hidden else [FileOut.model_validate(files[i], from_attributes=True) for i in review.file_ids if i in files],
        approve_label="Approve",
        reject_label="Rework",
        status=state,
        reason=plain(done.comment, done.comment_html) or None if done and done.status == "rejected" else None,
        answered_by=who(done.user_id) if done else None,
        answered_at=as_utc(done.decided_at) if done and done.decided_at else None,
        created_at=as_utc(review.created_at),
        next_reminder_at=as_utc(review.next_reminder_at) if state == "pending" and review.next_reminder_at else None,
        review_id=review.id,
        answerable_by=[] if hidden else [a.user_id for a in entries(review, "client")],
    )


async def _cards(review_id: PydanticObjectId) -> list[ChatMessage]:
    return await ChatMessage.find({"approval_id": review_id, "deleted_for_all": False}).sort("_id").to_list()


async def refresh_cards(review_id: PydanticObjectId) -> None:
    from app.services.chat import publish_message  # late: chat builds its cards with this module

    for msg in await _cards(review_id):
        group = await ChatGroup.get(msg.group_id)
        if group:
            await publish_message(group, msg, "chat:message_update")


async def post_cards(review: TaskReview, task: Task, sender: User) -> None:
    """Put the card in the chats of this subfolder that the sender is in and whose clients were all asked."""
    from app.services.chat import create_message, publish_message

    asked = {a.user_id for a in entries(review, "client")}
    groups = await ChatGroup.find({"subfolder_id": task.subfolder_id, "member_ids": sender.id}).to_list()
    rounds = await TaskReview.find({"task_id": task.id}).to_list()
    for group in groups:
        if not group.client_ids or not set(group.client_ids) <= asked:
            continue  # someone in it wasn't asked: they must not see the work
        msg = await create_message(group, sender, type="approval", body=card_question(task, version_of(review, rounds)), approval_id=review.id)
        await publish_message(group, msg)


# --- Telling people ---------------------------------------------------------------------------------------------------
async def tell_clients(review: TaskReview, task: Task, actor: User | None, user_ids: list, *, type: str, title: str, body: str) -> None:
    if user_ids:
        await notify(user_ids, type=type, title=title, body=body, link=f"/client/approvals?item={review.id}", actor_id=actor.id if actor else None)


async def ask_clients(review: TaskReview, task: Task, actor: User) -> None:
    """A new approval is waiting: the picked clients are told, and the card goes into their chat."""
    by = f" Please answer by {review.approve_by}." if review.approve_by else ""
    await tell_clients(
        review, task, actor, [a.user_id for a in entries(review, "client")],
        type="client_approval", title=f"Approval needed: {task.title}", body=f"{actor.name} is waiting for your approval.{by}",
    )
    await post_cards(review, task, actor)


# --- Deciding ---------------------------------------------------------------------------------------------------------
async def approved_effects(review: TaskReview, task: Task, actor: User, *, tell_submitter: bool = True) -> Task:
    """The round is approved: that person's part of the task is done."""
    task = await Task.get(task.id)
    task.set_state(review.submitted_by, "approved", 100)  # this person's part; the task is Done when everyone's is
    await task.save()
    await stop_timers(task_id=task.id, user_id=review.submitted_by)
    schedule_push([review.submitted_by])  # an approved task leaves their Google calendar
    who = await User.get(review.submitted_by)
    await log_task(task, actor, "approved the task" if not task.multi else f"approved {who.name if who else 'someone'}'s part of the task")
    if task.multi and task.status == "approved" and task.created_by not in (actor.id, review.submitted_by):
        await notify_task([task.created_by], type="review_approved", title=f"Done: {task.title}", body="Every assignee's work is approved.", task=task, actor=actor)
    if tell_submitter:
        said = plain(review.comments, review.comments_html)
        await notify_task(
            [review.submitted_by], type="review_approved", title=f"Approved: {task.title}",
            body=f"{actor.name} approved your work." + (f" “{short(said)}”" if said else ""), task=task, actor=actor,
        )
    return task


async def sent_back_effects(review: TaskReview, task: Task, actor: User, *, tell_submitter: bool = True) -> Task:
    task = await Task.get(task.id)
    task.set_state(review.submitted_by, "changes_requested")
    await task.save()
    schedule_push([review.submitted_by])  # back on their calendar
    who = await User.get(review.submitted_by)
    await log_task(task, actor, "requested changes" if not task.multi else f"requested changes from {who.name if who else 'someone'}")
    if tell_submitter:
        await notify_task(
            [review.submitted_by], type="review_changes_requested", title=f"Changes requested: {task.title}",
            body=f"{actor.name}: “{short(plain(review.comments, review.comments_html))}”", task=task, actor=actor,
        )
    return task


async def _answer(review: TaskReview, user: User, side: str, state: str, comment: str | None, html: bool, files: list) -> None:
    """Record one person's answer, only while their side is still open: the first answer of a side wins."""
    result = await TaskReview.get_motor_collection().update_one(
        {
            "_id": review.id,
            "decision": "pending",
            "approvers": {"$elemMatch": {"user_id": user.id, "type": side, "status": "pending"}},
            "$nor": [{"approvers": {"$elemMatch": {"type": side, "status": {"$ne": "pending"}}}}],
        },
        {
            "$set": {
                "approvers.$[me].status": state,
                "approvers.$[me].comment": comment,
                "approvers.$[me].comment_html": html,
                "approvers.$[me].attachment_ids": files,
                "approvers.$[me].decided_at": now_utc(),
                **({"next_reminder_at": None} if side == "client" else {}),
            }
        },
        array_filters=[{"me.user_id": user.id, "me.type": side}],
    )
    if result.modified_count != 1:
        raise HTTPException(status.HTTP_409_CONFLICT, "This approval was already answered")


async def _settle(review_id: PydanticObjectId, actor: User) -> tuple[TaskReview, bool]:
    """Close the round if the answers now decide it. Returns it, and whether this call is the one that closed it."""
    review = await TaskReview.get(review_id)
    if review.decision != "pending":
        return review, False
    no = next((a for a in review.approvers if a.status == "rejected"), None)
    if no is None and waiting_for(review):
        return review, False
    last = no or max((a for a in review.approvers if a.decided_at), key=lambda a: as_utc(a.decided_at))
    result = await TaskReview.get_motor_collection().update_one(
        {"_id": review.id, "decision": "pending"},
        {
            "$set": {
                "decision": "changes_requested" if no else "approved",
                "comments": last.comment,
                "comments_html": last.comment_html,
                "comment_file_ids": no.attachment_ids if no else [],
                "decided_by": no.user_id if no else actor.id,
                "decided_at": now_utc(),
                "next_reminder_at": None,
            }
        },
    )
    return await TaskReview.get(review.id), result.modified_count == 1


async def admin_answer(review: TaskReview, task: Task, admin: User, approve: bool, comment: str | None, html: bool = False, files: list | None = None) -> TaskReview:
    await _answer(review, admin, "admin", "approved" if approve else "rejected", comment, html, files or [])
    review, closed = await _settle(review.id, admin)
    if closed:
        effects = approved_effects if review.decision == "approved" else sent_back_effects
        await effects(review, task, admin)
    elif approve:
        await log_task(task, admin, "approved as admin; still waiting for the client")
        await notify_task(
            [review.submitted_by], type="review_progress", title=f"Admin approved: {task.title}",
            body=f"{admin.name} approved. Still waiting for the client.", task=task, actor=admin,
        )
    await refresh_cards(review.id)
    return review


async def client_round(user: User, review_id: PydanticObjectId) -> tuple[TaskReview, Task]:
    """A round this client was asked about and can still see. 404 otherwise: others are not even confirmed to exist."""
    review = await TaskReview.get(review_id)
    task = await Task.get(review.task_id) if review else None
    if review is None or task is None or not any(a.user_id == user.id for a in entries(review, "client")):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Approval not found")
    project, sub = await context_of(task)
    if sub is None or not can_client_access(user, project, sub, task):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Approval not found")
    return review, task


def client_may_rework(review: TaskReview, task: Task, rounds: Iterable[TaskReview]) -> bool:
    """The client side approved, nothing newer was submitted, and the work has not moved on since."""
    if side_status(review, "client") != "approved":
        return False
    if any(r.task_id == review.task_id and r.submitted_by == review.submitted_by and r.round > review.round for r in rounds):
        return False
    return review.decision == "pending" or (review.decision == "approved" and task.status_of(review.submitted_by) == "approved")


async def client_rework(user: User, review_id: PydanticObjectId, comment: str, file_ids: list) -> TaskReview:
    """A client has changes after approving: the same round is reopened and the work goes back to In progress."""
    review, task = await client_round(user, review_id)
    if not client_may_rework(review, task, await TaskReview.find({"task_id": task.id}).to_list()):
        raise HTTPException(status.HTTP_409_CONFLICT, "This can no longer be sent for rework")
    now = now_utc()
    result = await TaskReview.get_motor_collection().update_one(
        {"_id": review.id, "decision": review.decision, "approvers": {"$not": {"$elemMatch": {"type": "client", "status": "rejected"}}}},
        {
            "$set": {
                "approvers.$[me].status": "rejected",
                "approvers.$[me].comment": comment,
                "approvers.$[me].comment_html": False,
                "approvers.$[me].attachment_ids": file_ids,
                "approvers.$[me].decided_at": now,
                "decision": "changes_requested",
                "comments": comment,
                "comments_html": False,
                "comment_file_ids": file_ids,
                "decided_by": user.id,
                "decided_at": now,
                "next_reminder_at": None,
                "rework": True,
                "rework_reason": comment,
                "rework_by": user.id,
                "rework_at": now,
                "rework_prev": {"client": True},  # the team cannot undo a client's rework
            }
        },
        array_filters=[{"me.user_id": user.id, "me.type": "client"}],
    )
    if result.modified_count != 1:
        raise HTTPException(status.HTTP_409_CONFLICT, "This was just changed. Refresh and try again")
    task = await Task.get(task.id)
    task.set_state(review.submitted_by, "in_progress", 99)
    await task.save()
    schedule_push([review.submitted_by])  # back on their calendar
    await log_task(task, user, f"sent this task back for rework: {short(comment)}")
    _, sub = await context_of(task)
    await notify_task(
        unique([review.submitted_by, *(sub.head_ids if sub else []), *(a.user_id for a in entries(review, "admin"))]),
        type="approval_answered",
        title=f"Client asked for rework: {task.title}",
        body=f"{user.name} had approved it and now asks for changes. “{short(comment)}”",
        task=task,
        actor=user,
    )
    await refresh_cards(review.id)
    return await TaskReview.get(review.id)


async def client_answer(user: User, review_id: PydanticObjectId, approve: bool, comment: str | None, file_ids: list) -> TaskReview:
    review, task = await client_round(user, review_id)
    if review.decision != "pending":
        raise HTTPException(status.HTTP_409_CONFLICT, "This approval is no longer waiting")
    await _answer(review, user, "client", "approved" if approve else "rejected", comment, False, file_ids)
    review, closed = await _settle(review.id, user)
    if closed:  # the submitter hears it in the one message below
        effects = approved_effects if review.decision == "approved" else sent_back_effects
        task = await effects(review, task, user, tell_submitter=False)
    else:
        await log_task(task, user, "approved as client; still waiting for the admin")
    _, sub = await context_of(task)
    after = "" if not approve else " The task is complete." if closed and task.status == "approved" else "" if closed else " Still waiting for the admin."
    said = f" “{short(comment)}”" if comment else ""
    await notify_task(
        unique([review.submitted_by, *(sub.head_ids if sub else []), *(a.user_id for a in entries(review, "admin"))]),
        type="approval_answered",
        title=f"{'Client approved' if approve else 'Client asked for rework'}: {task.title}",
        body=f"{user.name} {'approved it' if approve else 'asked for rework'}.{said}{after}",
        task=task,
        actor=user,
    )
    await refresh_cards(review.id)
    return review


async def drop_client(project_id: PydanticObjectId, user_id: PydanticObjectId, actor: User) -> None:
    """A client lost the project: they are taken off what is still waiting. If nobody is left to answer for the client, the work
    goes back to its submitter to send again (otherwise it would wait for ever)."""
    asked = await TaskReview.find({"decision": "pending", "approvers": {"$elemMatch": {"user_id": user_id, "type": "client", "status": "pending"}}}).to_list()
    for review in asked:
        task = await Task.get(review.task_id)
        if task is None or task.project_id != project_id or side_status(review, "client") != "pending":
            continue
        await TaskReview.get_motor_collection().update_one(
            {"_id": review.id, "decision": "pending"}, {"$pull": {"approvers": {"user_id": user_id, "type": "client", "status": "pending"}}}
        )
        review = await TaskReview.get(review.id)
        if not entries(review, "client"):
            result = await TaskReview.get_motor_collection().update_one(
                {"_id": review.id, "decision": "pending"},
                {
                    "$set": {
                        "decision": "changes_requested",
                        "comments": "The client who was asked to approve this no longer has access to the project. Please send it again.",
                        "comments_html": False,
                        "comment_file_ids": [],
                        "decided_by": actor.id,
                        "decided_at": now_utc(),
                        "next_reminder_at": None,
                    }
                },
            )
            if result.modified_count == 1:
                await sent_back_effects(await TaskReview.get(review.id), task, actor)
        await refresh_cards(review.id)


# --- Reminders --------------------------------------------------------------------------------------------------------
async def run_review_reminders(now: datetime | None = None, *, force: bool = False) -> int:
    """Remind the clients a submission is waiting for, every 24 hours. Only them: there is no escalation."""
    from app.services.chat import create_message, publish_message

    now = now or datetime.now(timezone.utc)
    query: dict = {"decision": "pending", "next_reminder_at": {"$ne": None} if force else {"$lte": now}}
    sent = 0
    for review in await TaskReview.find(query).to_list():
        # Claimed before anything is sent, so two runs never send the same reminder twice.
        claimed = await TaskReview.find({"_id": review.id, "decision": "pending", "next_reminder_at": review.next_reminder_at}).update(
            {"$set": {"next_reminder_at": now + REMIND_EVERY}, "$inc": {"reminders_sent": 1}}
        )
        if not claimed or claimed.modified_count != 1:
            continue
        task = await Task.get(review.task_id)
        if task is None or side_status(review, "client") != "pending":
            await TaskReview.find({"_id": review.id}).update({"$set": {"next_reminder_at": None}})
            continue
        seeing = {u.id for u in await eligible_clients(task)}
        waiting = [a.user_id for a in entries(review, "client") if a.user_id in seeing]
        if not waiting:
            continue  # hidden or no access right now: try again in 24 hours
        by = f" Please answer by {review.approve_by}." if review.approve_by else ""
        await tell_clients(
            review, task, None, waiting, type="approval_reminder", title=f"Reminder: your approval is needed for {task.title}",
            body=f"It is still waiting for your answer.{by}",
        )
        asker = await User.get(review.submitted_by)
        seen_groups: set = set()
        for card in await _cards(review.id):
            group = await ChatGroup.get(card.group_id)
            if asker is None or group is None or group.id in seen_groups:
                continue
            seen_groups.add(group.id)
            repeat = await create_message(group, asker, type="approval", body=card.body, approval_id=review.id, reminder=True)
            await publish_message(group, repeat)
        sent += 1
    return sent


# --- Files ------------------------------------------------------------------------------------------------------------
async def client_review_file(user: User, file: File) -> bool:
    """A file of a submission this client was asked to approve (the work, or what a client attached to an answer)."""
    found = await TaskReview.find(
        {"approvers": {"$elemMatch": {"user_id": user.id, "type": "client"}}, "$or": [{"file_ids": file.id}, {"approvers.attachment_ids": file.id}]}
    ).to_list()
    for review in found:
        if file.id not in review.file_ids and not any(file.id in a.attachment_ids for a in entries(review, "client")):
            continue
        task = await Task.get(review.task_id)
        project, sub = await context_of(task) if task else (None, None)
        if task is not None and sub is not None and can_client_access(user, project, sub, task):
            return True
    return False
