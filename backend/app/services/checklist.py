"""Helpers for checklists and deliverables."""
import uuid
from datetime import datetime, timezone

from beanie import PydanticObjectId
from fastapi import HTTPException, status

from app.core.permissions import can, can_client_access
from app.core.timeutil import as_utc
from app.models import ChecklistItem, DeliverablePlan, File, Project, Requirement, Subfolder, Task, TrashItem, User
from app.models.deliverable import LEGACY_STAGES, DeliverableItem, StageDef
from app.schemas.file import FileOut
from app.schemas.checklist import ChecklistFileOut, ChecklistItemOut
from app.schemas.deliverable import MAX_COUNT, MAX_TYPES, DeliverableItemOut, DeliverablesOut, FinalVersionOut, StageOut, TypeSummary
from app.services.notify import notify
from app.services.projects import brief, load_users, unique
from app.services.storage import get_storage


def team_of(sub: Subfolder) -> list[PydanticObjectId]:
    return unique([*sub.head_ids, *sub.member_ids])


# --- Checklist ---------------------------------------------------------------------------------------
async def checklist_outs(items: list[ChecklistItem], sub: Subfolder, viewer: User) -> list[ChecklistItemOut]:
    files = {f.id: f for f in await File.find({"_id": {"$in": unique(a for i in items for a in i.attachment_ids)}}).to_list()}
    people = await load_users([i.created_by for i in items] + [f.owner_id for f in files.values()])
    manage = can(viewer, "deliverable.edit", sub)  # heads and admins
    out = []
    for i in items:
        attachments = []
        for a in i.attachment_ids:
            f = files.get(a)
            if f:
                attachments.append(
                    ChecklistFileOut(
                        **FileOut.model_validate(f, from_attributes=True).model_dump(), owner=brief(people[f.owner_id]) if f.owner_id in people else None
                    )
                )
        out.append(
            ChecklistItemOut(
                id=i.id,
                subfolder_id=i.subfolder_id,
                text=i.text,
                created_by=brief(people[i.created_by]) if i.created_by in people else None,
                created_at=i.created_at,
                updated_at=i.updated_at,
                pinned=i.pinned,
                attachments=attachments,
                can_edit=i.created_by == viewer.id and can(viewer, "checklist.write", sub),
                can_delete=manage or i.created_by == viewer.id,
            )
        )
    return out


async def files_in_use(file_ids: list[PydanticObjectId], ignore_trash: PydanticObjectId | None = None) -> set[PydanticObjectId]:
    """Which of these files something else still points at. A task made from a requirement shares the requirement's files
    (and its links) instead of copying them, so one of the two going away must not take them with it."""
    ids = unique(file_ids)
    if not ids:
        return set()
    used: set[PydanticObjectId] = set()
    for r in await Requirement.find({"$or": [{"attachment_ids": {"$in": ids}}, {"history.attachment_ids": {"$in": ids}}]}).to_list():
        used.update(a for a in [*r.attachment_ids, *(x for v in r.history for x in v.attachment_ids)] if a in ids)
    for t in await Task.find({"asset_ids": {"$in": ids}}).to_list():
        used.update(a for a in t.asset_ids if a in ids)
    for plan in await DeliverablePlan.find({"items.versions.file_ids": {"$in": ids}}).to_list():
        used.update(a for a in plan_files(plan) if a in ids)
    waiting: dict = {"file_ids": {"$in": ids}}
    if ignore_trash:
        waiting["_id"] = {"$ne": ignore_trash}
    for item in await TrashItem.find(waiting).to_list():
        used.update(a for a in item.file_ids if a in ids)
    return used


async def delete_files(file_ids: list[PydanticObjectId], ignore_trash: PydanticObjectId | None = None) -> None:
    """Delete the files nothing else uses."""
    storage = get_storage()
    keep = await files_in_use(file_ids, ignore_trash)
    for f in await File.find({"_id": {"$in": [i for i in unique(file_ids) if i not in keep]}}).to_list():
        if f.storage_key:
            await storage.delete(f.storage_key)
        await f.delete()


async def delete_subfolder_content(subfolder_ids: list[PydanticObjectId]) -> None:
    """Checklist items (with their files) and deliverable plans of subfolders that are going away."""
    if not subfolder_ids:
        return
    from app.services.activity import delete_activity  # late: activity imports this module

    await delete_activity(subfolder_ids=subfolder_ids)
    items = await ChecklistItem.find({"subfolder_id": {"$in": subfolder_ids}}).to_list()
    await delete_files([a for i in items for a in i.attachment_ids])
    await ChecklistItem.find({"subfolder_id": {"$in": subfolder_ids}}).delete()
    final = [a for p in await DeliverablePlan.find({"subfolder_id": {"$in": subfolder_ids}}).to_list() for a in plan_files(p)]
    await DeliverablePlan.find({"subfolder_id": {"$in": subfolder_ids}}).delete()
    await delete_files(final)


# --- Deliverables ----------------------------------------------------------------------------------------
def item_files(items: list[DeliverableItem]) -> list[PydanticObjectId]:
    """Every final file of these items, all versions."""
    return unique(a for i in items for v in i.versions for a in v.file_ids)


def plan_files(plan: DeliverablePlan) -> list[PydanticObjectId]:
    return item_files(plan.items)
def stages_of(sub: Subfolder) -> list[StageDef]:
    """The subfolder's stages in order. Subfolders that never edited them keep the legacy seven."""
    return list(sub.deliverable_stages) if sub.deliverable_stages else list(LEGACY_STAGES)


def type_key(name: str) -> str:
    return " ".join(name.split()).lower()


def type_stages_of(sub: Subfolder, type_name: str) -> list[StageDef] | None:
    """Stages set for a whole type, if any."""
    key = type_key(type_name)
    return next((list(t.stages) for t in sub.deliverable_type_stages if t.type == key), None)


def stages_for(sub: Subfolder, item: DeliverableItem) -> list[StageDef]:
    """An item's own stages, else its type's, else the subfolder's."""
    return list(item.stages) if item.stages else (type_stages_of(sub, item.type) or stages_of(sub))


def default_stages(sub: Subfolder, type_name: str) -> list[StageDef]:
    """The stages a new item of this type starts with: its type's default, else the subfolder's. The item gets its own copy."""
    return type_stages_of(sub, type_name) or stages_of(sub)


def first_stage(sub: Subfolder, type_name: str) -> StageDef:
    """Where a new item of this type starts."""
    return default_stages(sub, type_name)[0]


def is_custom(sub: Subfolder, item: DeliverableItem) -> bool:
    """Has this item's own copy of the stages been edited away from the default?"""
    return bool(item.stages) and [s.model_dump() for s in item.stages] != [s.model_dump() for s in default_stages(sub, item.type)]


def is_delivered(item: DeliverableItem, sub: Subfolder) -> bool:
    return item.stage == stages_for(sub, item)[-1].key


def delivered_when(item: DeliverableItem, sub: Subfolder) -> datetime | None:
    """Items delivered before this was recorded count from their last change."""
    return as_utc(item.delivered_at or item.updated_at) if is_delivered(item, sub) else None


async def tell_clients_about(sub: Subfolder, month: str, item: DeliverableItem, actor: User, *, type: str, title: str, body: str) -> None:
    """The project's clients who can see this subfolder."""
    project = await Project.get(sub.project_id)
    if project is None or not project.client_ids:
        return
    for person in (await load_users(project.client_ids)).values():
        if person.id != actor.id and can_client_access(person, project, sub):
            await notify(
                [person.id], type=type, title=title, body=body, actor_id=actor.id,
                link=f"/client/subfolders/{sub.id}?tab=deliverables&month={month}&item={item.id}",
            )


def _done(items: list[DeliverableItem], sub: Subfolder) -> int:
    """An item is done once it reaches the last of its own stages."""
    return sum(1 for i in items if i.stage == stages_for(sub, i)[-1].key)


def _pct(items: list[DeliverableItem], sub: Subfolder) -> int:
    if not items:
        return 0
    total = 0.0
    for i in items:
        keys = [s.key for s in stages_for(sub, i)]
        top = len(keys) - 1
        total += (keys.index(i.stage) / top) if top > 0 and i.stage in keys else 0
    return round(100 * total / len(items))


async def deliverables_out(sub: Subfolder, month: str, plan: DeliverablePlan | None, viewer: User) -> DeliverablesOut:
    stages = stages_of(sub)
    keys = [s.key for s in stages]
    items = sorted(plan.items if plan else [], key=lambda i: (i.type.lower(), i.number))
    people = await load_users([i.updated_by for i in items if i.updated_by] + [v.uploaded_by for i in items for v in i.versions])
    wanted = item_files(items)
    files = {f.id: f for f in await File.find({"_id": {"$in": wanted}}).to_list()} if wanted else {}
    manage = can(viewer, "deliverable.edit", sub)

    def versions_of(i: DeliverableItem) -> list[FinalVersionOut]:
        return [
            FinalVersionOut(
                id=v.id,
                number=n,
                files=[FileOut.model_validate(files[a], from_attributes=True) for a in v.file_ids if a in files],
                note=v.note,
                uploaded_by=brief(people[v.uploaded_by]) if v.uploaded_by in people else None,
                uploaded_at=as_utc(v.uploaded_at),
                can_delete=manage or (v.uploaded_by == viewer.id and can(viewer, "deliverable.stage", sub)),
            )
            for n, v in reversed(list(enumerate(i.versions, 1)))
        ]
    types: dict[str, list[DeliverableItem]] = {}
    for i in items:
        types.setdefault(i.type, []).append(i)

    # Names for every key in play (a custom list can add keys the subfolder's own does not have), the subfolder's first.
    labels = {s.key: s.label for s in stages}
    for i in items:
        for s in stages_for(sub, i):
            labels.setdefault(s.key, s.label)
    all_keys = list(labels)

    def by_stage(group: list[DeliverableItem]) -> dict[str, int]:
        return {s: sum(1 for i in group if i.stage == s) for s in all_keys}

    def out(lst: list[StageDef]) -> list[StageOut]:
        return [StageOut(key=s.key, label=s.label) for s in lst]

    return DeliverablesOut(
        subfolder_id=sub.id,
        month=month,
        stages=keys,
        stage_labels=labels,
        total=len(items),
        done=_done(items, sub),
        remaining=len(items) - _done(items, sub),
        progress=_pct(items, sub),
        by_stage=by_stage(items),
        types=[
            TypeSummary(
                type=t,
                total=len(g),
                by_stage=by_stage(g),
                done=_done(g, sub),
                remaining=len(g) - _done(g, sub),
                progress=_pct(g, sub),
                stages=out(type_stages_of(sub, t) or stages),
                custom_stages=type_stages_of(sub, t) is not None,
            )
            for t, g in types.items()
        ],
        items=[
            DeliverableItemOut(
                id=i.id,
                type=i.type,
                number=i.number,
                title=i.title,
                stage=i.stage,
                stages=out(stages_for(sub, i)),
                custom_stages=is_custom(sub, i),
                updated_by=brief(people[i.updated_by]) if i.updated_by in people else None,
                updated_at=i.updated_at,
                can_delete=can(viewer, "deliverable.delete", sub, creator_id=i.created_by),
                expected_date=i.expected_date,
                delivered=is_delivered(i, sub),
                delivered_at=delivered_when(i, sub),
                versions=versions_of(i),
            )
            for i in items
        ],
        can_set_counts=can(viewer, "deliverable.add", sub),
        can_set_stage=can(viewer, "deliverable.stage", sub),
        can_edit_stages=can(viewer, "deliverable.edit", sub),
    )


async def get_plan(sub_id: PydanticObjectId, month: str) -> DeliverablePlan | None:
    return await DeliverablePlan.find_one(DeliverablePlan.subfolder_id == sub_id, DeliverablePlan.month == month)


async def get_or_create_plan(sub_id: PydanticObjectId, month: str) -> DeliverablePlan:
    plan = await get_plan(sub_id, month)
    if plan:
        return plan
    try:
        return await DeliverablePlan(subfolder_id=sub_id, month=month).insert()
    except Exception:  # unique index: someone created it a moment ago
        plan = await get_plan(sub_id, month)
        if plan is None:
            raise
        return plan


async def apply_counts(plan: DeliverablePlan, counts: dict[str, int], user: User, first: StageDef, may_remove=lambda item: True, first_of=None, stages_of_new=None) -> list[str]:
    """Grow or shrink each named type to the requested count. Returns a readable list of what changed.

    Growing adds the next numbers. Shrinking removes the highest numbers, but only items still in
    the first stage: work that has moved on is never deleted silently. Types not mentioned are left alone.
    `may_remove(item)` says whether the caller may delete that item (a member only the ones they added).
    `stages_of_new(type)` is the default stages every new item gets as its own copy.
    """
    now = datetime.now(timezone.utc)
    existing: dict[str, list[DeliverableItem]] = {}
    for i in plan.items:
        existing.setdefault(i.type.lower(), []).append(i)

    add: list[dict] = []
    drop: list[str] = []
    changes: list[str] = []
    for name, n in counts.items():
        group = sorted(existing.get(name.lower(), []), key=lambda i: i.number)
        label = group[0].type if group else name  # keep the first spelling used
        have = len(group)
        first_here = first_of(label) if first_of else first
        if n > have:
            top = group[-1].number if group else 0
            for k in range(1, n - have + 1):
                add.append(
                    DeliverableItem(
                        id=uuid.uuid4().hex, type=label, number=top + k, title=f"{label} {top + k}", stage=first_here.key, created_by=user.id, updated_by=user.id, updated_at=now,
                        stages=[StageDef(**s.model_dump()) for s in stages_of_new(label)] if stages_of_new else None,
                    ).model_dump()
                )
        elif n < have:
            doomed = group[n:]
            moved = [d.title for d in doomed if d.stage != first_here.key]
            if moved:
                raise HTTPException(
                    status.HTTP_409_CONFLICT,
                    f"Can't remove {', '.join(moved)}: already past {first_here.label.lower()}. Keep the count or move it back first.",
                )
            blocked = [d.title for d in doomed if not may_remove(d)]
            if blocked:
                raise HTTPException(status.HTTP_403_FORBIDDEN, "You can only remove deliverables you added. Not yours: " + ", ".join(blocked) + ".")
            drop.extend(d.id for d in doomed)
        if n != have:
            changes.append(f"{label}: {have} → {n}")

    if drop:
        await DeliverablePlan.find({"_id": plan.id}).update({"$pull": {"items": {"id": {"$in": drop}}}})
    if add:
        await DeliverablePlan.find({"_id": plan.id}).update({"$push": {"items": {"$each": add}}})
    return changes


async def add_items(plan: DeliverablePlan, type_name: str, count: int, user: User, first: StageDef, stages: list[StageDef] | None = None) -> str:
    """Append `count` items to a type (created if new), numbered after the highest existing one. Returns the type label."""
    group = [i for i in plan.items if i.type.lower() == type_name.lower()]
    label = group[0].type if group else type_name  # keep the first spelling used
    top = max((i.number for i in group), default=0)
    if len(group) + count > MAX_COUNT:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, f"At most {MAX_COUNT} items per type")
    if not group and len({i.type.lower() for i in plan.items}) >= MAX_TYPES:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, f"At most {MAX_TYPES} types")
    now = datetime.now(timezone.utc)
    new = [
        DeliverableItem(
            id=uuid.uuid4().hex, type=label, number=top + k, title=f"{label} {top + k}", stage=first.key, created_by=user.id, updated_by=user.id, updated_at=now,
            stages=[StageDef(**s.model_dump()) for s in stages] if stages else None,  # its own copy: editing it never changes the default or other items
        ).model_dump()
        for k in range(1, count + 1)
    ]
    await DeliverablePlan.find({"_id": plan.id}).update({"$push": {"items": {"$each": new}}})
    return label
