"""Review helpers: building output and picking approvers."""
from beanie import PydanticObjectId
from fastapi import HTTPException, status

from app.core.permissions import can
from app.models import File, Project, Subfolder, Task, TaskReview, User
from app.schemas.file import FileOut
from app.schemas.review import ReviewOut
from app.services.projects import brief, load_users, unique


async def eligible_approvers(sub: Subfolder, task: Task, submitter: PydanticObjectId | None = None) -> list[User]:
    """Active heads of the task's subfolder, other than the person handing in (no approving your own work). With several assignees a head
    who is on the task can still review a colleague's part."""
    ids = [h for h in sub.head_ids if h != (submitter or task.assignee_id)]
    people = await load_users(ids)
    return [p for p in people.values() if p.is_active and p.role in ("admin", "employee")]


async def review_outs(reviews: list[TaskReview], viewer: User) -> list[ReviewOut]:
    if not reviews:
        return []
    tasks = {t.id: t for t in await Task.find({"_id": {"$in": unique(r.task_id for r in reviews)}}).to_list()}
    subs = {s.id: s for s in await Subfolder.find({"_id": {"$in": unique(t.subfolder_id for t in tasks.values())}}).to_list()}
    projects = {p.id: p for p in await Project.find({"_id": {"$in": unique(t.project_id for t in tasks.values())}}).to_list()}
    people = await load_users([i for r in reviews for i in (r.submitted_by, r.approver_id, r.decided_by) if i])
    later = {}  # (task, person) -> their newest round: a re-work can only be undone while nothing newer was submitted
    for r in await TaskReview.find({"task_id": {"$in": list(tasks)}}).to_list():
        later[(r.task_id, r.submitted_by)] = max(later.get((r.task_id, r.submitted_by), 0), r.round)
    files = {f.id: f for f in await File.find({"_id": {"$in": unique(x for r in reviews for x in [*r.file_ids, *r.comment_file_ids])}}).to_list()}

    out = []
    for r in reviews:
        task = tasks.get(r.task_id)
        sub = subs.get(task.subfolder_id) if task else None
        project = projects.get(task.project_id) if task else None
        out.append(
            ReviewOut(
                id=r.id,
                task_id=r.task_id,
                task_title=task.title if task else "(deleted task)",
                project_id=task.project_id if task else None,
                project_name=project.name if project else "",
                subfolder_name=sub.name if sub else "",
                round=r.round,
                submitted_by=brief(people[r.submitted_by]) if r.submitted_by in people else None,
                approver=brief(people[r.approver_id]) if r.approver_id in people else None,
                note=r.note,
                note_html=r.note_html,
                files=[FileOut.model_validate(files[f], from_attributes=True) for f in r.file_ids if f in files],
                decision=r.decision,
                no_review=r.no_review,
                comments=r.comments,
                comments_html=r.comments_html,
                comment_files=[FileOut.model_validate(files[f], from_attributes=True) for f in r.comment_file_ids if f in files],
                decided_by=brief(people[r.decided_by]) if r.decided_by in people else None,
                decided_at=r.decided_at,
                created_at=r.created_at,
                edited_at=r.edited_at,
                revision_count=len(r.revisions),
                can_decide=r.decision == "pending" and can(viewer, "task.review", sub, approver_id=r.approver_id),
                rework=r.rework,
                rework_reason=r.rework_reason,
                rework_at=r.rework_at,
                can_rework=_may_rework(viewer, r, task, sub) and r.decision == "approved" and task.status_of(r.submitted_by) == "approved" and later.get((r.task_id, r.submitted_by)) == r.round,
                can_undo_rework=_may_rework(viewer, r, task, sub) and r.rework and r.decision == "changes_requested" and later.get((r.task_id, r.submitted_by)) == r.round,
                hidden_in_mine=viewer.id in r.mine_hidden_for,
            )
        )
    return out


def _may_rework(viewer: User, r: TaskReview, task: Task | None, sub: Subfolder | None) -> bool:
    """The reviewer of a round, who is not one of the task's assignees, and the round was a real review."""
    return task is not None and not r.no_review and viewer.id not in task.assignee_ids and can(viewer, "task.review", sub, approver_id=r.approver_id)


async def get_review_or_404(review_id: PydanticObjectId) -> TaskReview:
    review = await TaskReview.get(review_id)
    if review is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Review not found")
    return review
