import re
from datetime import datetime, timezone

from beanie import PydanticObjectId
from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.core.deps import get_current_user
from app.core.permissions import can, require
from app.models import Project, Subfolder, User
from app.models.requirement import Comment, Priority, Requirement, Status, Version
from app.schemas.requirement import CommentCreate, RequirementCreate, RequirementDetail, RequirementList, RequirementUpdate, StatusChange
from app.services.projects import brief, get_project_or_404, load_users, subfolders_of, unique
from app.services.requirements import (
    STATUS_WORDS,
    announce_new,
    clean_details,
    requirement_detail,
    requirement_outs,
    tell_creator,
    tell_watchers,
)
from app.services.tasks import check_assets

router = APIRouter(tags=["requirements"])

NOT_FOUND = HTTPException(status.HTTP_404_NOT_FOUND, "Requirement not found")
EMPTY = "Write some details or attach a file or link"


def _tag_of(subfolder_id: PydanticObjectId | None, siblings: list[Subfolder]) -> Subfolder | None:
    return next((s for s in siblings if s.id == subfolder_id), None)


def _check_tag(subfolder_id: PydanticObjectId | None, siblings: list[Subfolder], user: User, project: Project, action: str = "requirement.add") -> None:
    """422 for a subfolder that isn't part of the project (or that this person can't see); 403 if they may not do `action` there."""
    sub = _tag_of(subfolder_id, siblings)
    if subfolder_id is not None:
        seen = sub is not None and (sub.client_visible if user.role == "client" else can(user, "subfolder.view", sub))
        if not seen:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "That subfolder is not part of this project")
    require(user, action, sub, siblings=siblings, project=project)


async def _project_ctx(project_id: PydanticObjectId, user: User) -> tuple[Project, list[Subfolder]]:
    """The project, for anyone who can read at least its General requirements."""
    project = await get_project_or_404(project_id)
    siblings = await subfolders_of(project.id)
    require(user, "requirement.view", siblings=siblings, project=project)
    return project, siblings


async def _open(requirement_id: PydanticObjectId, user: User, action: str = "requirement.view") -> tuple[Requirement, Project, list[Subfolder]]:
    """One requirement the user may do `action` on. 404 for what they can't even see: archived (unless an admin), or in a subfolder
    hidden from this client."""
    req = await Requirement.get(requirement_id)
    if req is None or (req.deleted_at is not None and not can(user, "requirement.archive")):
        raise NOT_FOUND
    project, siblings = await _project_ctx(req.project_id, user)
    sub = _tag_of(req.subfolder_id, siblings)
    if not can(user, "requirement.view", sub, siblings=siblings, project=project):
        if user.role == "client":
            raise NOT_FOUND
        require(user, "requirement.view", sub, siblings=siblings, project=project)
    require(user, action, sub, siblings=siblings, project=project, creator_id=req.created_by)
    if req.deleted_at is not None and action != "requirement.view" and action != "requirement.archive":
        raise HTTPException(status.HTTP_409_CONFLICT, "This requirement is archived. Restore it first")
    return req, project, siblings


def _readable(user: User, project: Project, siblings: list[Subfolder]) -> dict:
    """Only the tags this person may read (General included)."""
    if user.role == "admin":
        return {}
    shown = [s.id for s in siblings if can(user, "requirement.view", s, siblings=siblings, project=project)]
    return {"subfolder_id": {"$in": [None, *shown]}}


@router.get("/projects/{project_id}/requirements", response_model=RequirementList)
async def list_requirements(
    project_id: PydanticObjectId,
    q: str | None = Query(None, max_length=100, description="Search the title and details"),
    subfolder_id: PydanticObjectId | None = Query(None, description="Only requirements tagged with this subfolder"),
    general: bool = Query(False, description="Only requirements with no subfolder tag"),
    state: Status | None = Query(None, alias="status"),
    priority: Priority | None = Query(None),
    added_by: PydanticObjectId | None = Query(None),
    archived: bool = Query(False, description="The archived ones (admins)"),
    limit: int = Query(50, ge=1, le=100),
    skip: int = Query(0, ge=0),
    user: User = Depends(get_current_user),
) -> RequirementList:
    """Newest first. Admins, the project's clients, and the team: General ones plus the subfolders they are in."""
    project, siblings = await _project_ctx(project_id, user)
    if archived:
        require(user, "requirement.archive")
    scope: list[dict] = [{"project_id": project.id, "deleted_at": {"$ne": None} if archived else None}, _readable(user, project, siblings)]
    filters: list[dict] = []
    if subfolder_id:
        _check_tag(subfolder_id, siblings, user, project, "requirement.view")
        filters.append({"subfolder_id": subfolder_id})
    elif general:
        filters.append({"subfolder_id": None})
    if state:  # ones saved before requirements had a status are New
        filters.append({"status": {"$in": ["new", None]}} if state == "new" else {"status": state})
    if priority:
        filters.append({"priority": {"$in": ["normal", None]}} if priority == "normal" else {"priority": priority})
    if added_by:
        filters.append({"created_by": added_by})
    if q and q.strip():
        rx = {"$regex": re.escape(q.strip()), "$options": "i"}
        filters.append({"$or": [{"title": rx}, {"details": rx}]})
    query = {"$and": [*scope, *filters]}
    total = await Requirement.find(query).count()
    rows = await Requirement.find(query).sort([("created_at", -1), ("_id", -1)]).skip(skip).limit(limit).to_list()
    authors = await load_users(await Requirement.get_motor_collection().distinct("created_by", {"$and": scope}))
    may_add = [s.id for s in siblings if can(user, "requirement.add", s, siblings=siblings, project=project)]
    add_general = can(user, "requirement.add", siblings=siblings, project=project)
    return RequirementList(
        total=total,
        can_add=add_general or bool(may_add),
        add_general=add_general,
        add_subfolders=may_add,
        can_see_archived=can(user, "requirement.archive"),
        authors=[brief(p) for p in sorted(authors.values(), key=lambda p: p.name.lower())],
        items=await requirement_outs(rows, user, project, siblings),
    )


@router.post("/projects/{project_id}/requirements", response_model=RequirementDetail, status_code=status.HTTP_201_CREATED)
async def add_requirement(project_id: PydanticObjectId, body: RequirementCreate, user: User = Depends(get_current_user)) -> RequirementDetail:
    """The project's clients and admins add anywhere; a head adds to the subfolder they head (or General)."""
    project, siblings = await _project_ctx(project_id, user)
    _check_tag(body.subfolder_id, siblings, user, project)
    details, is_html = clean_details(body.details, body.details_html)
    if not details and not body.attachment_ids:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, EMPTY)
    await check_assets(body.attachment_ids, user)
    req = await Requirement(
        project_id=project.id,
        subfolder_id=body.subfolder_id,
        title=body.title,
        details=details,
        details_html=is_html,
        priority=body.priority,
        attachment_ids=unique(body.attachment_ids),
        created_by=user.id,
    ).insert()
    await tell_watchers(project, siblings, user)
    await announce_new(req, project, siblings, user)
    return await requirement_detail(req, user, project, siblings)


@router.get("/requirements/{requirement_id}", response_model=RequirementDetail)
async def get_requirement(requirement_id: PydanticObjectId, user: User = Depends(get_current_user)) -> RequirementDetail:
    """One requirement with its comments and every earlier version of it."""
    req, project, siblings = await _open(requirement_id, user)
    return await requirement_detail(req, user, project, siblings)


@router.patch("/requirements/{requirement_id}", response_model=RequirementDetail)
async def edit_requirement(requirement_id: PydanticObjectId, body: RequirementUpdate, user: User = Depends(get_current_user)) -> RequirementDetail:
    """The author, or an admin. The version being replaced is kept in the history."""
    req, project, siblings = await _open(requirement_id, user, "requirement.edit")
    sent = body.model_fields_set

    title = body.title if body.title is not None else req.title
    details, is_html = (req.details, req.details_html) if body.details is None else clean_details(body.details, body.details_html)
    priority = body.priority or req.priority
    attachments = req.attachment_ids if body.attachment_ids is None else unique(body.attachment_ids)
    tag = body.subfolder_id if "subfolder_id" in sent else req.subfolder_id
    if not details and not attachments:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, EMPTY)
    if tag != req.subfolder_id:  # moving it needs the right to add where it goes
        _check_tag(tag, siblings, user, project)
    new_files = [a for a in attachments if a not in req.attachment_ids]
    await check_assets(new_files, user)

    if (title, details, priority, attachments, tag) != (req.title, req.details, req.priority, req.attachment_ids, req.subfolder_id):
        now = datetime.now(timezone.utc)
        last_editor = req.history_editor or req.created_by
        snapshot = Version(
            title=req.title,
            details=req.details,
            details_html=req.details_html,
            priority=req.priority,
            attachment_ids=req.attachment_ids,
            subfolder_id=req.subfolder_id,
            edited_by=last_editor,
            edited_at=req.updated_at,
        )
        await Requirement.find({"_id": req.id}).update(
            {
                "$push": {"history": snapshot.model_dump()},
                "$set": {
                    "title": title, "details": details, "details_html": is_html, "priority": priority,
                    "attachment_ids": attachments, "subfolder_id": tag, "updated_at": now, "history_editor": user.id,
                },
            }
        )
        await tell_watchers(project, siblings, user, extra=[req.created_by])
        req = await Requirement.get(req.id)
    return await requirement_detail(req, user, project, siblings)


@router.patch("/requirements/{requirement_id}/status", response_model=RequirementDetail)
async def set_status(requirement_id: PydanticObjectId, body: StatusChange, user: User = Depends(get_current_user)) -> RequirementDetail:
    """Admins and the heads of its subfolder. "Not doing" needs a reason, which the author (and the client) can read."""
    req, project, siblings = await _open(requirement_id, user, "requirement.status")
    if (body.status, body.reason) != (req.status, req.not_doing_reason):
        await Requirement.find({"_id": req.id}).update({"$set": {"status": body.status, "not_doing_reason": body.reason}})
        req = await Requirement.get(req.id)
        word = STATUS_WORDS[req.status]
        await tell_watchers(project, siblings, user, extra=[req.created_by])
        await tell_creator(
            req, project, siblings, user, type="requirement_status", title=f"{word}: {req.title}",
            body=f"{user.name} marked your requirement {word}." + (f" “{body.reason[:200]}”" if body.reason else ""),
        )
    return await requirement_detail(req, user, project, siblings)


@router.post("/requirements/{requirement_id}/comments", response_model=RequirementDetail, status_code=status.HTTP_201_CREATED)
async def add_comment(requirement_id: PydanticObjectId, body: CommentCreate, user: User = Depends(get_current_user)) -> RequirementDetail:
    """Everyone who can read it can comment, and everyone who can read it reads the comments (the client too)."""
    req, project, siblings = await _open(requirement_id, user, "requirement.comment")
    await Requirement.find({"_id": req.id}).update({"$push": {"comments": Comment(author_id=user.id, text=body.text).model_dump()}})
    req = await Requirement.get(req.id)
    await tell_watchers(project, siblings, user, extra=[req.created_by, *(c.author_id for c in req.comments)])
    await tell_creator(
        req, project, siblings, user, type="requirement_comment", title=f"Comment on: {req.title}",
        body=f"{user.name}: “{body.text[:200]}”",
    )
    return await requirement_detail(req, user, project, siblings)


@router.delete("/requirements/{requirement_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_requirement(requirement_id: PydanticObjectId, user: User = Depends(get_current_user)) -> None:
    """The author or an admin. A soft delete: it moves to the admins' Archived list, files and comments included."""
    req, project, siblings = await _open(requirement_id, user, "requirement.delete")
    await Requirement.find({"_id": req.id}).update({"$set": {"deleted_at": datetime.now(timezone.utc), "deleted_by": user.id}})
    await tell_watchers(project, siblings, user, extra=[req.created_by])


@router.post("/requirements/{requirement_id}/restore", response_model=RequirementDetail)
async def restore_requirement(requirement_id: PydanticObjectId, user: User = Depends(get_current_user)) -> RequirementDetail:
    """An admin brings an archived one back."""
    require(user, "requirement.archive")
    req, project, siblings = await _open(requirement_id, user, "requirement.archive")
    if req.deleted_at is None:
        raise HTTPException(status.HTTP_409_CONFLICT, "This requirement is not archived")
    await Requirement.find({"_id": req.id}).update({"$set": {"deleted_at": None, "deleted_by": None}})
    req = await Requirement.get(req.id)
    await tell_watchers(project, siblings, user, extra=[req.created_by])
    return await requirement_detail(req, user, project, siblings)
