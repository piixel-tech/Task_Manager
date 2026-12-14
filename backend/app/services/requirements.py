"""Helpers for client requirements."""
from typing import Iterable

from beanie import PydanticObjectId

from app.core.permissions import can, can_client_access, is_head
from app.core.timeutil import as_utc
from app.models import File, Project, Subfolder, Task, User
from app.models.requirement import Requirement
from app.schemas.file import FileOut
from app.schemas.requirement import Badge, CommentOut, RequirementDetail, RequirementOut, SubfolderTag, TaskRef, VersionOut
from app.services import richtext
from app.services.checklist import delete_files
from app.services.live import refresh
from app.services.notify import notify
from app.services.projects import brief, load_users, unique
from app.services.task_access import participants_of

STATUS_WORDS = {"new": "New", "acknowledged": "Acknowledged", "in_progress": "In progress", "done": "Done", "not_doing": "Not doing"}


def badge_for(author: User | None, siblings: list[Subfolder]) -> Badge:
    """What to call the author today: Client, Head (of a subfolder in this project), Admin, or just a team member."""
    if author is None:
        return "member"
    if author.role == "admin":
        return "admin"
    if author.role == "client":
        return "client"
    return "head" if any(is_head(author, s) for s in siblings) else "member"


def _files(ids: Iterable[PydanticObjectId], found: dict[PydanticObjectId, File]) -> list[FileOut]:
    return [FileOut.model_validate(found[i], from_attributes=True) for i in ids if i in found]


async def _lookups(reqs: list[Requirement], with_history: bool):
    versions = [v for r in reqs for v in r.history] if with_history else []
    editors = [r.history_editor for r in reqs if r.history_editor] if with_history else []
    commenters = [c.author_id for r in reqs for c in r.comments] if with_history else []
    file_ids = unique([*(a for r in reqs for a in r.attachment_ids), *(a for v in versions for a in v.attachment_ids)])
    files = {f.id: f for f in await File.find({"_id": {"$in": file_ids}}).to_list()} if file_ids else {}
    people = await load_users([r.created_by for r in reqs] + [v.edited_by for v in versions] + editors + commenters)
    return files, people


def _tag(sub_id: PydanticObjectId | None, names: dict[PydanticObjectId, str]) -> SubfolderTag | None:
    return SubfolderTag(id=sub_id, name=names[sub_id]) if sub_id in names else None


def _out(r: Requirement, viewer: User, project: Project, siblings: list[Subfolder], files, people, names, tasks=None) -> RequirementOut:
    author = people.get(r.created_by)
    linked = (tasks or {}).get(r.id, [])
    tag = next((s for s in siblings if s.id == r.subfolder_id), None)  # a tag whose subfolder is gone counts as General
    live = r.deleted_at is None
    ctx = {"siblings": siblings, "project": project, "creator_id": r.created_by}

    def may(action: str) -> bool:
        return live and can(viewer, action, tag, **ctx)

    return RequirementOut(
        id=r.id,
        project_id=r.project_id,
        subfolder=_tag(r.subfolder_id, names),
        title=r.title,
        details=r.details,
        details_html=r.details_html,
        priority=r.priority,
        status=r.status,
        not_doing_reason=r.not_doing_reason,
        attachments=_files(r.attachment_ids, files),
        task=linked[0] if linked else None,
        tasks=linked,
        author=brief(author) if author else None,
        author_badge=badge_for(author, siblings),
        created_at=as_utc(r.created_at),
        updated_at=as_utc(r.updated_at),
        edited=bool(r.history),
        version_count=len(r.history) + 1,
        comment_count=len(r.comments),
        archived=not live,
        can_edit=may("requirement.edit"),
        can_delete=may("requirement.delete"),
        can_set_status=may("requirement.status"),
        can_convert=may("requirement.convert"),
        can_comment=may("requirement.comment"),
        can_restore=not live and can(viewer, "requirement.archive"),
    )


def _names(siblings: list[Subfolder], viewer: User) -> dict[PydanticObjectId, str]:
    """Subfolder names the viewer may see: for clients the ones not hidden from them, for the team the ones they can open."""
    return {s.id: s.name for s in siblings if (s.client_visible if viewer.role == "client" else can(viewer, "subfolder.view", s))}


async def _made_tasks(reqs: list[Requirement], viewer: User, project: Project, siblings: list[Subfolder]) -> dict[PydanticObjectId, list[TaskRef]]:
    """The tasks made from each requirement, newest first, for the viewers who may open them. A client gets the ones that are not
    hidden from them, with the status as clients read it."""
    if not reqs:
        return {}
    by_sub = {s.id: s for s in siblings}
    made = await Task.find({"requirement_id": {"$in": [r.id for r in reqs]}}).sort("-created_at").to_list()
    out: dict[PydanticObjectId, list[TaskRef]] = {}
    if viewer.role == "client":
        from app.services.client_work import client_status  # late: client_work imports this module

        for t in made:
            if t.subfolder_id in by_sub and can_client_access(viewer, project, by_sub[t.subfolder_id], t):
                out.setdefault(t.requirement_id, []).append(TaskRef(id=t.id, title=t.title, status=client_status(t)))
        return out
    on_task = await participants_of(made)
    for t in made:
        sees_it = viewer.role == "admin" or viewer.id in on_task[t.id]
        if sees_it and can(viewer, "task.view", by_sub.get(t.subfolder_id), siblings=siblings, target_id=t.target_for(viewer.id)):
            out.setdefault(t.requirement_id, []).append(TaskRef(id=t.id, title=t.title))
    return out


async def requirement_outs(reqs: list[Requirement], viewer: User, project: Project, siblings: list[Subfolder]) -> list[RequirementOut]:
    files, people = await _lookups(reqs, with_history=False)
    names = _names(siblings, viewer)
    tasks = await _made_tasks(reqs, viewer, project, siblings)
    return [_out(r, viewer, project, siblings, files, people, names, tasks) for r in reqs]


async def requirement_detail(r: Requirement, viewer: User, project: Project, siblings: list[Subfolder]) -> RequirementDetail:
    files, people = await _lookups([r], with_history=True)
    names = _names(siblings, viewer)
    base = _out(r, viewer, project, siblings, files, people, names, await _made_tasks([r], viewer, project, siblings))
    versions = [
        VersionOut(
            number=i + 1,
            current=False,
            title=v.title,
            details=v.details,
            details_html=v.details_html,
            priority=v.priority,
            attachments=_files(v.attachment_ids, files),
            subfolder=_tag(v.subfolder_id, names),
            edited_by=brief(people[v.edited_by]) if v.edited_by in people else None,
            edited_at=as_utc(v.edited_at),
        )
        for i, v in enumerate(r.history)
    ]
    versions.append(
        VersionOut(
            number=len(r.history) + 1,
            current=True,
            title=r.title,
            details=r.details,
            details_html=r.details_html,
            priority=r.priority,
            attachments=base.attachments,
            subfolder=base.subfolder,
            edited_by=brief(people[r.history_editor]) if r.history_editor in people else base.author,
            edited_at=as_utc(r.updated_at),
        )
    )
    comments = [
        CommentOut(
            id=c.id,
            author=brief(people[c.author_id]) if c.author_id in people else None,
            author_badge=badge_for(people.get(c.author_id), siblings),
            text=c.text,
            created_at=as_utc(c.created_at),
        )
        for c in r.comments
    ]
    return RequirementDetail(**base.model_dump(), versions=list(reversed(versions)), comments=comments)


async def watchers(siblings: list[Subfolder]) -> list[PydanticObjectId]:
    """Who hears about requirement changes: every head in the project, and every admin."""
    admins = await User.find(User.role == "admin", User.is_active == True).to_list()  # noqa: E712
    return unique([*(h for s in siblings for h in s.head_ids), *(a.id for a in admins)])


async def tell_watchers(project: Project, siblings: list[Subfolder], actor: User, *, extra: Iterable[PydanticObjectId] = ()) -> None:
    """Open Requirements screens of the project's heads and admins refresh (no notification of its own)."""
    await refresh("requirements", [*await watchers(siblings), *extra], actor_id=actor.id, project_id=str(project.id))


# --- Words, links and notifications -------------------------------------------------------------------------------
def clean_details(text: str, html: bool) -> tuple[str, bool]:
    """Rich text is cleaned; one with no words in it is stored as empty. Plain text is just trimmed."""
    if not html:
        return text.strip(), False
    clean = richtext.sanitize(text)
    return (clean, True) if richtext.read(clean)[0].strip() else ("", False)


def link_to(person: User, req: Requirement) -> str:
    if person.role == "client":
        return f"/client/subfolders?tab=requirements&item={req.id}"
    area = "/admin" if person.role == "admin" else "/app"
    return f"{area}/projects/{req.project_id}?tab=requirements&item={req.id}"


async def _tell(people: Iterable[PydanticObjectId], req: Requirement, actor: User, *, type: str, title: str, body: str) -> None:
    found = await load_users([i for i in unique(people) if i != actor.id])
    for person in found.values():
        if person.is_active:
            await notify(
                [person.id], type=type, title=title, body=body, link=link_to(person, req), actor_id=actor.id,
                mute_key=f"subfolder:{req.subfolder_id}" if req.subfolder_id else None,
            )


async def announce_new(req: Requirement, project: Project, siblings: list[Subfolder], actor: User) -> None:
    """A new requirement: the admins and the heads of its subfolder (a General one: every head in the project)."""
    tagged = [s for s in siblings if s.id == req.subfolder_id] or siblings
    await _tell(await watchers(tagged), req, actor, type="requirement_new", title=f"New requirement: {req.title}", body=f"{actor.name} added it to {project.name}.")


async def tell_creator(req: Requirement, project: Project, siblings: list[Subfolder], actor: User, *, type: str, title: str, body: str) -> None:
    """Status changes and comments go to whoever added it, as long as they can still read it."""
    creator = await User.get(req.created_by)
    tag = next((s for s in siblings if s.id == req.subfolder_id), None)
    if creator is not None and can(creator, "requirement.view", tag, siblings=siblings, project=project):
        await _tell([creator.id], req, actor, type=type, title=title, body=body)


async def delete_project_requirements(project_ids: list[PydanticObjectId]) -> None:
    """Requirements (with every file ever attached) of projects that are going away."""
    reqs = await Requirement.find({"project_id": {"$in": project_ids}}).to_list()
    await Requirement.find({"project_id": {"$in": project_ids}}).delete()
    await delete_files(unique(a for r in reqs for a in [*r.attachment_ids, *(x for v in r.history for x in v.attachment_ids)]))
