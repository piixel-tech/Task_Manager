from beanie import PydanticObjectId
from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.core.deps import get_current_user
from app.core.permissions import is_head, require
from app.integrations.runner import schedule_push
from app.models import Subfolder, Task, TaskReview, User
from app.models.review import ReviewDecision, SubmissionRevision
from app.models.task import OPEN_STATUSES
from app.schemas.project import UserBrief
from app.schemas.review import ApproveBody, ChangesBody, HideBody, ReviewEdit, ReviewOut, ReviewSubmit
from app.services import email as mail
from app.services import richtext
from app.services.activity import log_task
from app.services.projects import brief, get_subfolder_or_404, subfolders_of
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
    require(user, "task.view", sub, siblings=await subfolders_of(task.project_id), target_id=task.assignee_id)
    await require_task_access(task, user)
    return [brief(p) for p in await eligible_approvers(sub, task)]


def _can_complete(user: User, sub: Subfolder) -> bool:
    return user.role == "admin" or (user.role == "employee" and is_head(user, sub))


@router.get("/tasks/{task_id}/submit-options")
async def submit_options(task_id: PydanticObjectId, user: User = Depends(get_current_user)) -> dict:
    """What the submit dialog offers: reviewers, and whether the viewer may complete it without review."""
    task = await get_task_or_404(task_id)
    sub = await get_subfolder_or_404(task.subfolder_id)
    require(user, "task.view", sub, siblings=await subfolders_of(task.project_id), target_id=task.assignee_id)
    await require_task_access(task, user)
    return {
        "can_complete": _can_complete(user, sub),
        "approvers": [brief(p).model_dump(mode="json") for p in await eligible_approvers(sub, task)],
    }


@router.post("/tasks/{task_id}/submit",response_model=ReviewOut, status_code=status.HTTP_201_CREATED)
async def submit_task(task_id: PydanticObjectId, body: ReviewSubmit, user: User = Depends(get_current_user)) -> ReviewOut:
    """The assignee hands the task in for review. Also used to resubmit after changes were requested."""
    task = await get_task_or_404(task_id)
    sub = await get_subfolder_or_404(task.subfolder_id)
    require(user, "task.work", sub, target_id=task.assignee_id)
    if task.status not in OPEN_STATUSES:
        raise HTTPException(status.HTTP_409_CONFLICT, f"This task is already {task.status.replace('_', ' ')}")

    done = body.mode == "done"
    if done:
        if not _can_complete(user, sub):
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Only a head of this subfolder or an admin can mark it done without review")
    else:
        if not await eligible_approvers(sub, task):
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "This subfolder has no head to review the work. Ask an admin to add one.")
        if body.approver_id not in [p.id for p in await eligible_approvers(sub, task)]:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Pick a head of this subfolder as the approver")
    await check_assets(body.file_ids, user)
    note, note_html, _ = _rich(body.note, body.note_html, "Write a short note about what you did")

    # Claim the submission atomically so a double click or second tab can't create two rounds.
    new_status = "approved" if done else "submitted"
    claimed = await Task.find({"_id": task.id, "status": {"$in": list(OPEN_STATUSES)}}).update(
        {"$set": {"status": new_status, **({"progress": 100} if done else {})}}
    )
    if not claimed or claimed.modified_count != 1:
        raise HTTPException(status.HTTP_409_CONFLICT, "This task was just submitted")

    await stop_timers(task_id=task.id)  # the work is handed in: the timer stops
    round_no = await TaskReview.find(TaskReview.task_id == task.id).count() + 1
    if done:
        review = TaskReview(
            task_id=task.id,
            round=round_no,
            submitted_by=user.id,
            approver_id=user.id,
            note=note,
            note_html=note_html,
            file_ids=list(dict.fromkeys(body.file_ids)),
            decision="approved",
            no_review=True,
            decided_by=user.id,
            decided_at=now_utc(),
        )
        await review.insert()
        schedule_push([task.assignee_id])  # a finished task leaves their Google calendar
        await log_task(task, user, "completed this task (head, no review)")
        return (await review_outs([review], user))[0]

    review = TaskReview(
        task_id=task.id,
        round=round_no,
        submitted_by=user.id,
        approver_id=body.approver_id,
        note=note,
        note_html=note_html,
        file_ids=list(dict.fromkeys(body.file_ids)),
    )
    await review.insert()
    await log_task(task, user, f"submitted this task for review (round {round_no})")

    again = " (resubmitted)" if round_no > 1 else ""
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


@router.patch("/reviews/{review_id}/submission", response_model=ReviewOut)
async def edit_submission(review_id: PydanticObjectId, body: ReviewEdit, user: User = Depends(get_current_user)) -> ReviewOut:
    """The person who submitted edits a round that is still waiting for its review (note, files, approver) and so resubmits it.
    The earlier version is kept on the round and the approver is told it changed."""
    review = await get_review_or_404(review_id)
    task = await get_task_or_404(review.task_id)
    sub = await get_subfolder_or_404(task.subfolder_id)
    if review.submitted_by != user.id:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the person who submitted it can edit it")
    require(user, "task.work", sub, target_id=task.assignee_id)
    if review.decision != "pending" or task.status != "submitted":
        raise HTTPException(status.HTTP_409_CONFLICT, "Only a submission that is waiting for review can be edited")
    approver_id = body.approver_id or review.approver_id
    if approver_id != review.approver_id and approver_id not in [p.id for p in await eligible_approvers(sub, task)]:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Pick a head of this subfolder as the approver")
    await check_assets([f for f in body.file_ids if f not in review.file_ids], user)
    note, note_html, _ = _rich(body.note, body.note_html, "Write a short note about what you did")
    files = list(dict.fromkeys(body.file_ids))

    # Only while it is still pending: a decision made a moment ago wins.
    now = now_utc()
    revision = SubmissionRevision(at=now, note=review.note, note_html=review.note_html, file_ids=list(review.file_ids), approver_id=review.approver_id)
    won = await TaskReview.find({"_id": review.id, "decision": "pending"}).update(
        {"$set": {"note": note, "note_html": note_html, "file_ids": files, "approver_id": approver_id, "edited_at": now}, "$push": {"revisions": revision.model_dump()}}
    )
    if not won or won.modified_count != 1:
        raise HTTPException(status.HTTP_409_CONFLICT, "This submission was just decided. Refresh and try again")
    review = await get_review_or_404(review.id)
    await log_task(task, user, f"edited and resubmitted this task (round {review.round})")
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
    head = await User.get(approver_id)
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
    require(user, "task.view", sub, siblings=await subfolders_of(task.project_id), target_id=task.assignee_id)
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
    """Reviews waiting on you (heads), or every review (admins). Oldest pending first."""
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
    return {"count": await TaskReview.find({**_inbox_scope(user), "decision": "pending"}).count()}


# --- Clearing from my own list (view-only; never touches the task or its history) -----------------------
def _inbox_scope(user: User) -> dict:
    """The reviews on this person's "To review" list: theirs (all, for an admin), minus what they cleared."""
    return {**({} if user.role == "admin" else {"approver_id": user.id}), "inbox_hidden_for": {"$ne": user.id}}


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
    inbox = body.scope == "inbox" and user.role != "client" and (user.role == "admin" or review.approver_id == user.id)
    if not (mine or inbox):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Insufficient permissions")
    await TaskReview.find({"_id": review.id}).update({"$addToSet": {_hide_field(body.scope): user.id}})
    return {"ok": True}


# --- Deciding (the approver, or an admin) -------------------------------------------------------------
async def _decide(
    review_id: PydanticObjectId, user: User, decision: str, comments: str | None, *, html: bool = False, file_ids: list[PydanticObjectId] | None = None
) -> tuple[TaskReview, Task]:
    review = await get_review_or_404(review_id)
    task = await get_task_or_404(review.task_id)
    sub = await Subfolder.get(task.subfolder_id)
    require(user, "task.review", sub, approver_id=review.approver_id)

    claimed = await TaskReview.find({"_id": review.id, "decision": "pending"}).update(
        {"$set": {"decision": decision, "comments": comments, "comments_html": html, "comment_file_ids": file_ids or [], "decided_by": user.id, "decided_at": now_utc()}}
    )
    if not claimed or claimed.modified_count != 1:
        raise HTTPException(status.HTTP_409_CONFLICT, "This review was already decided")
    return await get_review_or_404(review.id), task


@router.post("/reviews/{review_id}/approve", response_model=ReviewOut)
async def approve(review_id: PydanticObjectId, body: ApproveBody | None = None, user: User = Depends(get_current_user)) -> ReviewOut:
    """Approve: the task goes to 100% and is complete."""
    review, task = await _decide(review_id, user, "approved", body.comments if body else None)
    await Task.find({"_id": task.id}).update({"$set": {"status": "approved", "progress": 100}})
    await stop_timers(task_id=task.id)
    schedule_push([task.assignee_id])  # an approved task leaves their Google calendar
    await log_task(task, user, "approved the task")
    await notify_task(
        [review.submitted_by, task.assignee_id],
        type="review_approved",
        title=f"Approved: {task.title}",
        body=f"{user.name} approved your work." + (f" “{_short(richtext.read(review.comments)[0] if review.comments_html else review.comments)}”" if review.comments else ""),
        task=task,
        actor=user,
    )
    return (await review_outs([review], user))[0]


@router.post("/reviews/{review_id}/request-changes", response_model=ReviewOut)
async def request_changes(review_id: PydanticObjectId, body: ChangesBody, user: User = Depends(get_current_user)) -> ReviewOut:
    """Send it back with comments. The assignee fixes it and resubmits (a new round)."""
    await check_assets(body.file_ids, user)
    comments, html, plain = _rich(body.comments, body.comments_html, "Say what needs to change")
    review, task = await _decide(review_id, user, "changes_requested", comments, html=html, file_ids=list(dict.fromkeys(body.file_ids)))
    await Task.find({"_id": task.id}).update({"$set": {"status": "changes_requested"}})
    schedule_push([task.assignee_id])  # back on their calendar
    await log_task(task, user, "requested changes")
    await notify_task(
        [review.submitted_by, task.assignee_id],
        type="review_changes_requested",
        title=f"Changes requested: {task.title}",
        body=f"{user.name}: “{_short(plain)}”",
        task=task,
        actor=user,
    )
    return (await review_outs([review], user))[0]
