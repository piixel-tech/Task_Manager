from datetime import datetime

from beanie import PydanticObjectId
from pymongo.errors import DuplicateKeyError
from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.core.deps import get_current_user
from app.core.permissions import is_head, require
from app.integrations.runner import schedule_push
from app.models import Subfolder, Task, TaskReview, User
from app.models.approval import REMIND_EVERY
from app.models.review import ReviewApprover, ReviewDecision, SubmissionRevision
from app.models.task import OPEN_STATUSES
from app.schemas.project import UserBrief
from app.schemas.review import ApproveBody, ChangesBody, ClientChoice, HideBody, PreviousTargets, ReviewEdit, ReviewOut, ReviewSubmit, ReworkBody, SendToClientBody
from app.services import email as mail
from app.services import richtext, signoff
from app.services.activity import log_task
from app.services.projects import brief, get_subfolder_or_404, load_users, subfolders_of
from app.services.reviews import eligible_approvers, get_review_or_404, review_outs
from app.services.task_access import require_task_access
from app.services.tasks import check_assets, get_task_or_404, link_for, notify_task, now_utc, stop_timers

router = APIRouter(tags=["reviews"])


def _rich(text: str, html: bool, empty: str) -> tuple[str, bool, str]:
    """(what to store, is it HTML, its plain text). Rich text is cleaned and must still say something."""
    if not html:
        return text, False, text
    clean = richtext.sanitize(text)
    plain = richtext.read(clean)[0]
    if not plain:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, empty)
    return clean, True, plain


def _short(text: str, limit: int = 240) -> str:
    text = " ".join(text.split())
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "…"


# --- Submitting (the assignee) ------------------------------------------------------------------
@router.get("/tasks/{task_id}/approvers", response_model=list[UserBrief])
async def approvers(task_id: PydanticObjectId, user: User = Depends(get_current_user)) -> list[UserBrief]:
    """Who this task can be submitted to: the heads of its subfolder."""
    task = await get_task_or_404(task_id)
    sub = await get_subfolder_or_404(task.subfolder_id)
    require(user, "task.view", sub, siblings=await subfolders_of(task.project_id), target_id=task.target_for(user.id))
    await require_task_access(task, user)
    return [brief(p) for p in await eligible_approvers(sub, task, user.id if user.id in task.assignee_ids else None)]


def _can_complete(user: User, sub: Subfolder) -> bool:
    return user.role == "admin" or (user.role == "employee" and is_head(user, sub))


async def _client_options(task: Task, user: User) -> dict:
    """The "Send to admin and/or client" side of the submit dialog."""
    project, _ = await signoff.context_of(task)
    clients = await signoff.project_clients(project)
    allowed = {c.id for c in await signoff.eligible_clients(task)}
    previous = await TaskReview.find({"task_id": task.id, "submitted_by": user.id}).sort("-round").first_or_none()
    if previous is not None and previous.decision != "changes_requested":
        previous = None
    return {
        "has_clients": bool(clients),
        "clients": [
            ClientChoice(id=c.id, name=c.name, avatar_url=c.avatar_url, client_company=c.client_company).model_dump(mode="json")
            for c in clients
            if c.id in allowed
        ],
        "can_send_admin": bool(await signoff.admin_approvers(user.id)),
        "previous": PreviousTargets(
            route=previous.route,
            approver_id=previous.approver_id,
            to_admin=bool(signoff.entries(previous, "admin")),
            client_ids=[a.user_id for a in signoff.entries(previous, "client") if a.user_id in allowed],
        ).model_dump(mode="json")
        if previous
        else None,
    }


@router.get("/tasks/{task_id}/submit-options")
async def submit_options(task_id: PydanticObjectId, user: User = Depends(get_current_user)) -> dict:
    """What the submit dialog offers: reviewers, and whether the viewer may complete it without review."""
    task = await get_task_or_404(task_id)
    sub = await get_subfolder_or_404(task.subfolder_id)
    require(user, "task.view", sub, siblings=await subfolders_of(task.project_id), target_id=task.target_for(user.id))
    await require_task_access(task, user)
    return {
        "can_complete": _can_complete(user, sub),
        "approvers": [brief(p).model_dump(mode="json") for p in await eligible_approvers(sub, task, user.id if user.id in task.assignee_ids else None)],
        **await _client_options(task, user),
    }


@router.post("/tasks/{task_id}/submit",response_model=ReviewOut, status_code=status.HTTP_201_CREATED)
async def submit_task(task_id: PydanticObjectId, body: ReviewSubmit, user: User = Depends(get_current_user)) -> ReviewOut:
    """The assignee hands the task in for review. Also used to resubmit after changes were requested."""
    task = await get_task_or_404(task_id)
    sub = await get_subfolder_or_404(task.subfolder_id)
    require(user, "task.work", sub, target_id=task.target_for(user.id))
    mine = task.status_of(user.id)  # with several assignees each hands in their own part
    if mine not in OPEN_STATUSES:
        raise HTTPException(status.HTTP_409_CONFLICT, f"This task is already {mine.replace('_', ' ')}")

    done = body.mode == "done"
    external = not done and body.route == "external"
    asked: list = []
    if external:
        asked = await signoff.external_approvers(
            task, user.id, to_admin=body.to_admin, to_client=body.to_client, client_ids=body.client_ids, approve_by=body.approve_by
        )
    elif done:
        if not _can_complete(user, sub):
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Only a head of this subfolder or an admin can mark it done without review")
    else:
        approvers_now = await eligible_approvers(sub, task, user.id)
        if not approvers_now:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "This subfolder has no head to review the work. Ask an admin to add one.")
        if body.approver_id not in [p.id for p in approvers_now]:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Pick a head of this subfolder as the approver")
    await check_assets(body.file_ids, user)
    note, note_html, _ = _rich(body.note, body.note_html, "Write a short note about what you did")

    # Claim the submission atomically so a double click or second tab can't create two rounds.
    new_status = "approved" if done else "submitted"
    if task.multi:
        claimed = await Task.find({"_id": task.id, "assignments": {"$elemMatch": {"user_id": user.id, "status": {"$in": list(OPEN_STATUSES)}}}}).update(
            {"$set": {"assignments.$.status": new_status, **({"assignments.$.progress": 100} if done else {})}}
        )
    else:
        claimed = await Task.find({"_id": task.id, "status": {"$in": list(OPEN_STATUSES)}}).update(
            {"$set": {"status": new_status, **({"progress": 100} if done else {})}}
        )
    if not claimed or claimed.modified_count != 1:
        raise HTTPException(status.HTTP_409_CONFLICT, "This task was just submitted")
    if task.multi:  # the task's own status and progress follow everyone's
        fresh = await get_task_or_404(task.id)
        fresh.recompute()
        await fresh.save()

    await stop_timers(task_id=task.id, user_id=user.id)  # the work is handed in: their timer stops
    review = await _insert_round(
        task,
        done=done,
        submitted_by=user.id,
        approver_id=user.id if done else None if external else body.approver_id,
        route="external" if external else "head",
        approvers=asked,
        approve_by=body.approve_by if external and body.to_client else None,
        next_reminder_at=now_utc() + REMIND_EVERY if external and body.to_client else None,
        note=note,
        note_html=note_html,
        file_ids=list(dict.fromkeys(body.file_ids)),
    )
    round_no = review.round
    if done:
        schedule_push([user.id])  # a finished task leaves their Google calendar
        await log_task(task, user, "completed this task (head, no review)")
        return (await review_outs([review], user))[0]

    again = " (resubmitted)" if round_no > 1 else ""
    if external:
        await _announce_external(review, task, sub, user, again)
        return (await review_outs([review], user))[0]

    await log_task(task, user, f"submitted this task for review (round {round_no})")
    await notify_task(
        [body.approver_id],
        type="review_requested",
        title=f"Review needed: {task.title}",
        body=f"{user.name} submitted this task{again} for your review.",
        task=task,
        actor=user,
        page="reviews",
    )
    head = await User.get(body.approver_id)
    if head is not None and head.is_active and head.id != user.id:
        await mail.send_quietly(
            head.email, "review_requested", f"Review needed: {task.title}",
            heading="A submission is waiting for your review",
            text=f"{user.name} submitted \u201c{task.title}\u201d{again} for your review.",
            button_label="Review submission", path=link_for(head, task.id),  # the task page, where the head approves or asks for changes
        )
    return (await review_outs([review], user))[0]


async def _announce_external(review: TaskReview, task: Task, sub: Subfolder, user: User, again: str) -> None:
    """Sent straight to an admin and/or the client: tell them, and tell the subfolder's heads what went out."""
    admins = [a.user_id for a in signoff.entries(review, "admin")]
    to_client = bool(signoff.entries(review, "client"))
    sides = " and ".join([*(["an admin"] if admins else []), *(["the client"] if to_client else [])])
    await log_task(task, user, f"sent this task to {sides} for approval (round {review.round})")
    if admins:
        await notify_task(
            admins, type="review_requested", title=f"Approval needed: {task.title}",
            body=f"{user.name} submitted this task{again} for admin approval.", task=task, actor=user, page="reviews",
        )
        for person in (await load_users(admins)).values():
            await mail.send_quietly(
                person.email, "review_requested", f"Approval needed: {task.title}",
                heading="A submission is waiting for your approval",
                text=f"{user.name} submitted \u201c{task.title}\u201d{again} for your approval.",
                button_label="Review submission", path=link_for(person, task.id),
            )
    if to_client:
        await notify_task(
            [h for h in sub.head_ids if h not in admins], type="review_sent_to_client", title=f"Sent to the client: {task.title}",
            body=f"{user.name} sent this task{again} straight to {sides}.", task=task, actor=user,
        )
        await signoff.ask_clients(review, task, user)


async def _insert_round(task: Task, *, done: bool, submitted_by, approver_id, note: str, note_html: bool, file_ids: list, **sign_off) -> TaskReview:
    """The next round of the task. Two assignees handing in at the same moment would pick the same number: the unique index refuses
    the second, which simply takes the next one."""
    for _ in range(5):
        review = TaskReview(
            task_id=task.id,
            round=await TaskReview.find(TaskReview.task_id == task.id).count() + 1,
            submitted_by=submitted_by,
            approver_id=approver_id,
            note=note,
            note_html=note_html,
            file_ids=file_ids,
            **sign_off,
            **({"decision": "approved", "no_review": True, "decided_by": submitted_by, "decided_at": now_utc()} if done else {}),
        )
        try:
            return await review.insert()
        except DuplicateKeyError:
            continue
    raise HTTPException(status.HTTP_409_CONFLICT, "Could not save the submission. Try again")


@router.patch("/reviews/{review_id}/submission", response_model=ReviewOut)
async def edit_submission(review_id: PydanticObjectId, body: ReviewEdit, user: User = Depends(get_current_user)) -> ReviewOut:
    """The person who submitted edits a round that is still waiting for its review (note, files, approver) and so resubmits it.
    The earlier version is kept on the round and the approver is told it changed."""
    review = await get_review_or_404(review_id)
    task = await get_task_or_404(review.task_id)
    sub = await get_subfolder_or_404(task.subfolder_id)
    if review.submitted_by != user.id:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the person who submitted it can edit it")
    require(user, "task.work", sub, target_id=task.target_for(user.id))
    if review.decision != "pending" or task.status_of(review.submitted_by) != "submitted":
        raise HTTPException(status.HTTP_409_CONFLICT, "Only a submission that is waiting for review can be edited")
    if any(a.status != "pending" for a in review.approvers):
        raise HTTPException(status.HTTP_409_CONFLICT, "Someone has already approved this version, so it can't be changed")
    # A submission sent to an admin / client keeps the people it went to.
    approver_id = review.approver_id if review.approvers else body.approver_id or review.approver_id
    if approver_id != review.approver_id and approver_id not in [p.id for p in await eligible_approvers(sub, task, review.submitted_by)]:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Pick a head of this subfolder as the approver")
    await check_assets([f for f in body.file_ids if f not in review.file_ids], user)
    note, note_html, _ = _rich(body.note, body.note_html, "Write a short note about what you did")
    files = list(dict.fromkeys(body.file_ids))

    # Only while it is still pending: a decision made a moment ago wins.
    now = now_utc()
    revision = SubmissionRevision(at=now, note=review.note, note_html=review.note_html, file_ids=list(review.file_ids), approver_id=review.approver_id)
    won = await TaskReview.find({"_id": review.id, "decision": "pending", "approvers.status": {"$nin": ["approved", "rejected"]}}).update(
        {"$set": {"note": note, "note_html": note_html, "file_ids": files, "approver_id": approver_id, "edited_at": now}, "$push": {"revisions": revision.model_dump()}}
    )
    if not won or won.modified_count != 1:
        raise HTTPException(status.HTTP_409_CONFLICT, "This submission was just decided. Refresh and try again")
    review = await get_review_or_404(review.id)
    await log_task(task, user, f"edited and resubmitted this task (round {review.round})")
    if review.approvers:
        await notify_task(
            [a.user_id for a in signoff.entries(review, "admin")], type="review_requested", title=f"Updated submission: {task.title}",
            body=f"{user.name} edited their submission (round {review.round}).", task=task, actor=user, page="reviews",
        )
        await signoff.tell_clients(
            review, task, user, [a.user_id for a in signoff.entries(review, "client")], type="client_approval",
            title=f"Updated: {task.title}", body=f"{user.name} changed what is waiting for your approval.",
        )
        await signoff.refresh_cards(review.id)
    for who in {approver_id, revision.approver_id} - {None, user.id}:
        await notify_task(
            [who],
            type="review_requested",
            title=f"Updated submission: {task.title}",
            body=f"{user.name} edited their submission (round {review.round})." if who == approver_id else f"{user.name} moved this submission to someone else.",
            task=task,
            actor=user,
            page="reviews",
        )
    head = await User.get(approver_id) if approver_id else None
    if head is not None and head.is_active and head.id != user.id:
        await mail.send_quietly(
            head.email, "review_requested", f"Updated submission: {task.title}",
            heading="A submission was updated",
            text=f"{user.name} edited \u201c{task.title}\u201d while it waited for your review.",
            button_label="Review submission", path=link_for(head, task.id),
        )
    return (await review_outs([review], user))[0]


@router.get("/tasks/{task_id}/reviews", response_model=list[ReviewOut])
async def task_reviews(task_id: PydanticObjectId, user: User = Depends(get_current_user)) -> list[ReviewOut]:
    """Every round of a task, oldest first: note, files, decision, comments, who and when."""
    task = await get_task_or_404(task_id)
    sub = await get_subfolder_or_404(task.subfolder_id)
    require(user, "task.view", sub, siblings=await subfolders_of(task.project_id), target_id=task.target_for(user.id))
    await require_task_access(task, user)
    return await review_outs(await TaskReview.find(TaskReview.task_id == task.id).sort("round").to_list(), user)


# --- Inbox ------------------------------------------------------------------------------------------
@router.get("/reviews", response_model=list[ReviewOut])
async def list_reviews(
    decision: ReviewDecision | None = None,
    limit: int = Query(100, ge=1, le=300),
    skip: int = Query(0, ge=0),
    user: User = Depends(get_current_user),
) -> list[ReviewOut]:
    """Reviews picked for you, whatever your role: a submission goes only to the reviewer it was sent to. Oldest pending first."""
    if user.role == "client":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Insufficient permissions")
    conditions: dict = _inbox_scope(user)
    if decision:
        conditions["decision"] = decision
    order = "created_at" if decision == "pending" else "-created_at"
    reviews = await TaskReview.find(conditions).sort(order).skip(skip).limit(limit).to_list()
    return await review_outs(reviews, user)


@router.get("/reviews/pending-count")
async def pending_count(user: User = Depends(get_current_user)) -> dict[str, int]:
    if user.role == "client":
        return {"count": 0}
    return {"count": await TaskReview.find({"$and": [signoff.actionable_query(user.id), {"inbox_hidden_for": {"$ne": user.id}}]}).count()}


# --- Clearing from my own list (view-only; never touches the task or its history) -----------------------
def _inbox_scope(user: User) -> dict:
    """The reviews on this person's "To review" list: the ones sent to them (an admin included: not every review), minus what they cleared."""
    return {"$and": [signoff.involved_query(user.id), {"inbox_hidden_for": {"$ne": user.id}}]}


def _hide_field(scope: str) -> str:
    return "inbox_hidden_for" if scope == "inbox" else "mine_hidden_for"


@router.post("/reviews/clear")
async def clear_finished(body: HideBody, user: User = Depends(get_current_user)) -> dict[str, int]:
    """Clear every finished item from my list: decided reviews in "inbox", approved submissions in "mine"."""
    if user.role == "client":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Insufficient permissions")
    if body.scope == "inbox":
        conditions: dict = {**_inbox_scope(user), "decision": {"$in": ["approved", "changes_requested"]}}
    else:
        conditions = {"submitted_by": user.id, "decision": "approved", "mine_hidden_for": {"$ne": user.id}}
    result = await TaskReview.get_motor_collection().update_many(conditions, {"$addToSet": {_hide_field(body.scope): user.id}})
    return {"cleared": result.modified_count}


@router.post("/reviews/{review_id}/hide")
async def hide_review(review_id: PydanticObjectId, body: HideBody, user: User = Depends(get_current_user)) -> dict[str, bool]:
    """Remove one item from my list. The task and its review history stay as they are."""
    review = await get_review_or_404(review_id)
    mine = body.scope == "mine" and review.submitted_by == user.id
    asked = review.approver_id == user.id or any(a.user_id == user.id for a in signoff.entries(review, "admin"))
    inbox = body.scope == "inbox" and user.role != "client" and asked
    if not (mine or inbox):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Insufficient permissions")
    await TaskReview.find({"_id": review.id}).update({"$addToSet": {_hide_field(body.scope): user.id}})
    return {"ok": True}


# --- Deciding (the approver, or an admin) -------------------------------------------------------------
async def _decide(
    review_id: PydanticObjectId, user: User, decision: str, comments: str | None, *, html: bool = False, file_ids: list[PydanticObjectId] | None = None
) -> TaskReview:
    """A head's decision on a plain review, or an admin's answer on a round sent to admins."""
    review = await get_review_or_404(review_id)
    task = await get_task_or_404(review.task_id)
    approve = decision == "approved"
    if review.approvers:
        if not (user.role == "admin" and any(a.user_id == user.id for a in signoff.entries(review, "admin"))):
            if review.approver_id == user.id:
                raise HTTPException(status.HTTP_409_CONFLICT, "You already approved this and sent it to the client")
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Insufficient permissions")
        if signoff.my_side(review, user) is None:
            raise HTTPException(status.HTTP_409_CONFLICT, "This review was already decided")
        return await signoff.admin_answer(review, task, user, approve, comments, html, file_ids)

    sub = await Subfolder.get(task.subfolder_id)
    require(user, "task.review", sub, approver_id=review.approver_id)
    claimed = await TaskReview.find({"_id": review.id, "decision": "pending", "approvers.0": {"$exists": False}}).update(
        {"$set": {"decision": decision, "comments": comments, "comments_html": html, "comment_file_ids": file_ids or [], "decided_by": user.id, "decided_at": now_utc()}}
    )
    if not claimed or claimed.modified_count != 1:
        raise HTTPException(status.HTTP_409_CONFLICT, "This review was already decided")
    review = await get_review_or_404(review.id)
    await (signoff.approved_effects if approve else signoff.sent_back_effects)(review, task, user)
    return review


@router.post("/reviews/{review_id}/approve", response_model=ReviewOut)
async def approve(review_id: PydanticObjectId, body: ApproveBody | None = None, user: User = Depends(get_current_user)) -> ReviewOut:
    """Approve. The task is complete once everyone asked has approved (a plain head review: at once)."""
    review = await _decide(review_id, user, "approved", body.comments if body else None)
    return (await review_outs([review], user))[0]


@router.post("/reviews/{review_id}/approve-and-send", response_model=ReviewOut)
async def approve_and_send(review_id: PydanticObjectId, body: SendToClientBody, user: User = Depends(get_current_user)) -> ReviewOut:
    """The head approves and passes the same submission on to the client: it is done when the client approves too."""
    review = await get_review_or_404(review_id)
    task = await get_task_or_404(review.task_id)
    sub = await Subfolder.get(task.subfolder_id)
    require(user, "task.review", sub, approver_id=review.approver_id)
    if review.decision != "pending" or review.approvers:
        raise HTTPException(status.HTTP_409_CONFLICT, "This review was already decided")
    clients = await signoff.client_targets(task, body.client_ids, body.approve_by)
    now = now_utc()
    head = ReviewApprover(user_id=user.id, type="head", status="approved", comment=body.comments, decided_at=now)
    claimed = await TaskReview.find({"_id": review.id, "decision": "pending", "approvers.0": {"$exists": False}}).update(
        {"$set": {"approvers": [a.model_dump() for a in [head, *clients]], "approve_by": body.approve_by, "next_reminder_at": now + REMIND_EVERY}}
    )
    if not claimed or claimed.modified_count != 1:
        raise HTTPException(status.HTTP_409_CONFLICT, "This review was already decided")
    review = await get_review_or_404(review.id)
    await log_task(task, user, "approved the task and sent it to the client")
    await notify_task(
        [review.submitted_by], type="review_progress", title=f"Sent to the client: {task.title}",
        body=f"{user.name} approved your work and sent it to the client.", task=task, actor=user,
    )
    await signoff.ask_clients(review, task, user)
    return (await review_outs([review], user))[0]


async def _name(user_id: PydanticObjectId) -> str:
    person = await User.get(user_id)
    return person.name if person else "someone"


async def _reworkable(review_id: PydanticObjectId, user: User) -> tuple[TaskReview, Task]:
    """Load a round for a re-work action: only its reviewer (never the assignee) may touch it."""
    review = await get_review_or_404(review_id)
    task = await get_task_or_404(review.task_id)
    sub = await Subfolder.get(task.subfolder_id)
    require(user, "task.review", sub, approver_id=review.approver_id)
    if user.id in task.assignee_ids or review.no_review:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the reviewer can send approved work back, and not for work they did themselves")
    return review, task


async def _newer_round(review: TaskReview) -> bool:
    return await TaskReview.find({"task_id": review.task_id, "submitted_by": review.submitted_by, "round": {"$gt": review.round}}).count() > 0


@router.post("/reviews/{review_id}/rework", response_model=ReviewOut)
async def send_for_rework(review_id: PydanticObjectId, body: ReworkBody, user: User = Depends(get_current_user)) -> ReviewOut:
    """The reviewer reopens approved work: back to In progress for that assignee, who is told why. The round keeps the history."""
    review, task = await _reworkable(review_id, user)
    if review.decision != "approved" or task.status_of(review.submitted_by) != "approved":
        raise HTTPException(status.HTTP_409_CONFLICT, "Only approved work can be sent back for re-work")
    if await _newer_round(review):
        raise HTTPException(status.HTTP_409_CONFLICT, "A newer submission exists for this task")
    prev = {"comments": review.comments, "comments_html": review.comments_html, "comment_file_ids": [str(f) for f in review.comment_file_ids], "decided_by": str(review.decided_by) if review.decided_by else None, "decided_at": review.decided_at.isoformat() if review.decided_at else None}
    claimed = await TaskReview.find({"_id": review.id, "decision": "approved", "rework": False}).update(
        {"$set": {"decision": "changes_requested", "rework": True, "rework_reason": body.reason, "rework_by": user.id, "rework_at": now_utc(), "rework_prev": prev,
                  "comments": body.reason, "comments_html": False, "comment_file_ids": [], "decided_by": user.id, "decided_at": now_utc()}}
    )
    if not claimed or claimed.modified_count != 1:
        raise HTTPException(status.HTTP_409_CONFLICT, "This was just changed. Refresh and try again")
    task = await get_task_or_404(task.id)
    task.set_state(review.submitted_by, "in_progress", 99)  # approval had set 100
    await task.save()
    schedule_push([review.submitted_by])  # back on their calendar
    await log_task(task, user, f"sent this task back for re-work{'' if not task.multi else f' ({await _name(review.submitted_by)})'}: {_short(body.reason)}")
    await notify_task(
        [review.submitted_by],
        type="review_rework",
        title=f"Re-work needed: {task.title}",
        body=f"{user.name} sent it back: “{_short(body.reason)}”",
        task=task,
        actor=user,
    )
    return (await review_outs([await get_review_or_404(review.id)], user))[0]


@router.post("/reviews/{review_id}/undo-rework", response_model=ReviewOut)
async def undo_rework(review_id: PydanticObjectId, user: User = Depends(get_current_user)) -> ReviewOut:
    """The reviewer changes a re-work back to Approved, as long as the assignee has not submitted again."""
    review, task = await _reworkable(review_id, user)
    if not review.rework or review.decision != "changes_requested":
        raise HTTPException(status.HTTP_409_CONFLICT, "This was not sent back for re-work")
    if (review.rework_prev or {}).get("client"):
        raise HTTPException(status.HTTP_409_CONFLICT, "The client asked for this rework")
    if await _newer_round(review):
        raise HTTPException(status.HTTP_409_CONFLICT, "The assignee has already submitted again")
    prev = review.rework_prev or {}
    claimed = await TaskReview.find({"_id": review.id, "rework": True, "decision": "changes_requested"}).update(
        {"$set": {"decision": "approved", "rework": False, "rework_reason": None, "rework_prev": None,
                  "comments": prev.get("comments"), "comments_html": bool(prev.get("comments_html")),
                  "comment_file_ids": [PydanticObjectId(f) for f in prev.get("comment_file_ids") or []],
                  "decided_by": PydanticObjectId(prev["decided_by"]) if prev.get("decided_by") else user.id,
                  "decided_at": datetime.fromisoformat(prev["decided_at"]) if prev.get("decided_at") else now_utc()}}
    )
    if not claimed or claimed.modified_count != 1:
        raise HTTPException(status.HTTP_409_CONFLICT, "This was just changed. Refresh and try again")
    task = await get_task_or_404(task.id)
    task.set_state(review.submitted_by, "approved", 100)
    await task.save()
    await stop_timers(task_id=task.id, user_id=review.submitted_by)  # re-work they may have started is over
    schedule_push([review.submitted_by])
    await log_task(task, user, f"changed the re-work back to approved{'' if not task.multi else f' ({await _name(review.submitted_by)})'}")
    await notify_task(
        [review.submitted_by],
        type="review_approved",
        title=f"Approved again: {task.title}",
        body=f"{user.name} changed the re-work back to approved.",
        task=task,
        actor=user,
    )
    return (await review_outs([await get_review_or_404(review.id)], user))[0]


@router.post("/reviews/{review_id}/request-changes", response_model=ReviewOut)
async def request_changes(review_id: PydanticObjectId, body: ChangesBody, user: User = Depends(get_current_user)) -> ReviewOut:
    """Send it back with comments. The assignee fixes it and resubmits (a new round)."""
    await check_assets(body.file_ids, user)
    comments, html, _ = _rich(body.comments, body.comments_html, "Say what needs to change")
    review = await _decide(review_id, user, "changes_requested", comments, html=html, file_ids=list(dict.fromkeys(body.file_ids)))
    return (await review_outs([review], user))[0]
