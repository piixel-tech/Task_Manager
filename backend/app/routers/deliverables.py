import uuid
from datetime import datetime, timezone

from beanie import PydanticObjectId
from fastapi import APIRouter, Depends, HTTPException, Path, Query, status

from app.core.deps import get_current_user
from app.core.permissions import can, require
from app.core.timeutil import today_local
from app.models import DeliverablePlan, Project, Subfolder, User
from app.models.deliverable import DeliverableItem, FinalVersion, StageDef, TypeStages
from app.schemas.deliverable import MONTH_RE, CountsSet, DateSet, DeliverablesOut, FinalFiles, ItemsAdd, StageSet, StagesSet, StagesUsage
from app.services.checklist import (
    add_items,
    apply_counts,
    default_stages,
    delete_files,
    deliverables_out,
    first_stage,
    get_or_create_plan,
    get_plan,
    item_files,
    stages_for,
    stages_of,
    team_of,
    tell_clients_about,
    type_key,
    type_stages_of,
)
from app.services.live import refresh
from app.services.projects import get_subfolder_or_404, subfolders_of, unique
from app.services.tasks import check_assets

router = APIRouter(prefix="/subfolders/{subfolder_id}/deliverables", tags=["deliverables"])

Month = Path(pattern=MONTH_RE.pattern, description="YYYY-MM")


async def _live(sub: Subfolder, user: User) -> None:
    """Open Deliverables screens refresh. No notification: these changes are not announced."""
    await refresh("deliverables", team_of(sub), actor_id=user.id, subfolder_id=str(sub.id))


@router.get("", response_model=DeliverablesOut)
async def get_deliverables(
    subfolder_id: PydanticObjectId,
    month: str | None = Query(None, pattern=MONTH_RE.pattern, description="YYYY-MM, default this month"),
    user: User = Depends(get_current_user),
) -> DeliverablesOut:
    """Tracker for one month: items with stages, counts per stage per type, and progress."""
    sub = await get_subfolder_or_404(subfolder_id)
    project = await Project.get(sub.project_id)
    require(user, "deliverable.view", sub, siblings=await subfolders_of(sub.project_id), project=project)
    month = month or today_local().strftime("%Y-%m")
    return await deliverables_out(sub, month, await get_plan(sub.id, month), user)


async def _scoped(sub: Subfolder, scope: str, item_id: str | None, type_name: str | None = None) -> list[tuple[DeliverablePlan, DeliverableItem]]:
    """The items a stage list would apply to: one item, every item of a type (all months, whatever stages they hold), or those that
    still follow the subfolder's own list (an item that holds its own copy of the stages keeps it)."""
    pairs = [(p, i) for p in await DeliverablePlan.find(DeliverablePlan.subfolder_id == sub.id).to_list() for i in p.items]
    if scope == "item":
        pairs = [(p, i) for p, i in pairs if i.id == item_id]
    elif scope == "type":
        pairs = [(p, i) for p, i in pairs if type_key(i.type) == type_key(type_name or "")]
    else:
        pairs = [(p, i) for p, i in pairs if not i.stages and type_stages_of(sub, i.type) is None]
    return pairs


@router.get("/stages/usage", response_model=StagesUsage)
async def stages_usage(
    subfolder_id: PydanticObjectId,
    type: str | None = Query(None, description="Only this type's items"),
    item_id: str | None = Query(None, description="Only this item"),
    user: User = Depends(get_current_user),
) -> StagesUsage:
    """Heads and admins: how many deliverables are on each stage (all months), so deleting a busy stage can be warned about first."""
    sub = await get_subfolder_or_404(subfolder_id)
    require(user, "deliverable.edit", sub)
    pairs = await _scoped(sub, "item" if item_id else "type", item_id, type) if (item_id or type) else [
        (p, i) for p in await DeliverablePlan.find(DeliverablePlan.subfolder_id == sub.id).to_list() for i in p.items
    ]
    counts: dict[str, int] = {}
    for _, item in pairs:
        counts[item.stage] = counts.get(item.stage, 0) + 1
    return StagesUsage(counts=counts, items=len(pairs))


def _remap(item: DeliverableItem, old_keys: list[str], new_keys: list[str], user_id: PydanticObjectId, now: datetime) -> bool:
    """An item on a stage that is gone moves to the nearest stage before it that still exists (or the first one)."""
    if item.stage in new_keys:
        return False
    at = old_keys.index(item.stage) if item.stage in old_keys else 0
    item.stage = next((old_keys[j] for j in range(at - 1, -1, -1) if old_keys[j] in new_keys), new_keys[0])
    item.updated_by, item.updated_at = user_id, now
    return True


@router.put("/stages", response_model=DeliverablesOut)
async def set_stages(
    subfolder_id: PydanticObjectId,
    body: StagesSet,
    month: str | None = Query(None, pattern=MONTH_RE.pattern, description="YYYY-MM of the tracker to answer with, default this month"),
    user: User = Depends(get_current_user),
) -> DeliverablesOut:
    """Heads and admins set one item's own stages (nothing else changes), every item of a type (and the ones added to it later), or the
    subfolder's default list.

    Stages with a `key` are kept (a changed label is a rename, a changed position a reorder); entries without one are new; stages left
    out are deleted. Items on a deleted stage move to the nearest stage before it that still exists (or the first one), but only once
    the caller confirms with `move_items`: otherwise the answer is 409 `stage_in_use` listing what would move.
    """
    sub = await get_subfolder_or_404(subfolder_id)
    require(user, "deliverable.edit", sub)
    targets = await _scoped(sub, body.scope, body.item_id, body.type)
    if body.scope in ("item", "type") and not targets:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Deliverable not found")
    base = stages_of(sub)
    if body.scope == "item":
        current = stages_for(sub, targets[0][1])
    elif body.scope == "type":
        current = type_stages_of(sub, body.type or "") or base
    else:
        current = base
    known = {s.key for s in current} | {s.key for _, i in targets for s in stages_for(sub, i)}

    new: list[StageDef] = []
    for s in body.stages:
        if s.key is not None and (s.key not in known or s.key in {n.key for n in new}):
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Unknown or repeated stage")
        new.append(StageDef(key=s.key or f"s_{uuid.uuid4().hex[:8]}", label=s.label))
    new_keys = [s.key for s in new]

    labels = {s.key: s.label for s in current}
    for _, i in targets:
        labels.update({s.key: s.label for s in stages_for(sub, i)})
    moving: dict[str, int] = {}
    for _, i in targets:
        if i.stage not in new_keys:
            moving[i.stage] = moving.get(i.stage, 0) + 1
    if moving and not body.move_items:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            detail={
                "code": "stage_in_use",
                "message": "Deliverables are on a stage you are deleting: " + ", ".join(f"{labels.get(k, k)} ({n})" for k, n in moving.items()),
                "stages": [{"key": k, "label": labels.get(k, k), "count": n} for k, n in moving.items()],
            },
        )

    now = datetime.now(timezone.utc)
    same_as = lambda lst: [s.model_dump() for s in lst] == [s.model_dump() for s in new]  # noqa: E731
    touched: dict[PydanticObjectId, DeliverablePlan] = {}
    for plan, item in targets:
        old_keys = [s.key for s in stages_for(sub, item)]
        if _remap(item, old_keys, new_keys, user.id, now):
            touched[plan.id] = plan
        if body.scope in ("item", "type"):
            item.stages = [StageDef(**s.model_dump()) for s in new]  # always its own copy, even when it matches the default
            touched[plan.id] = plan
    for plan in touched.values():
        await plan.save()

    changed = bool(touched)
    if body.scope == "type":  # items added to this type later start with the same list
        key = type_key(body.type or "")
        rest = [t for t in sub.deliverable_type_stages if t.type != key]
        if not same_as(base):
            rest.append(TypeStages(type=key, stages=list(new)))
        if rest != list(sub.deliverable_type_stages):
            await Subfolder.find_one(Subfolder.id == sub.id).update({"$set": {"deliverable_type_stages": [t.model_dump() for t in rest]}})
            changed = True
    elif body.scope == "subfolder" and not same_as(current):
        await Subfolder.find_one(Subfolder.id == sub.id).update({"$set": {"deliverable_stages": [s.model_dump() for s in new]}})
        changed = True
    if changed:
        await _live(sub, user)

    sub = await get_subfolder_or_404(subfolder_id)
    month = month or today_local().strftime("%Y-%m")
    return await deliverables_out(sub, month, await get_plan(sub.id, month), user)


@router.put("/{month}", response_model=DeliverablesOut)
async def set_counts(
    subfolder_id: PydanticObjectId, body: CountsSet, month: str = Month, user: User = Depends(get_current_user)
) -> DeliverablesOut:
    """Members, heads and admins set how many of each type this month; numbered items are created (or removed) to match. A member can only remove items they added."""
    sub = await get_subfolder_or_404(subfolder_id)
    require(user, "deliverable.add", sub)
    plan = await get_or_create_plan(sub.id, month)
    before = item_files(plan.items)
    changes = await apply_counts(
        plan, body.counts, user, stages_of(sub)[0], lambda i: can(user, "deliverable.delete", sub, creator_id=i.created_by),
        first_of=lambda t: first_stage(sub, t), stages_of_new=lambda t: default_stages(sub, t),
    )
    if changes:
        if before:
            await delete_files(before)  # only the ones no item holds any more
        await _live(sub, user)
    return await deliverables_out(sub, month, await get_plan(sub.id, month), user)


@router.patch("/{month}/items/{item_id}", response_model=DeliverablesOut)
async def set_stage(
    subfolder_id: PydanticObjectId, body: StageSet, item_id: str, month: str = Month, user: User = Depends(get_current_user)
) -> DeliverablesOut:
    """Any member moves an item to any stage (forwards or back)."""
    sub = await get_subfolder_or_404(subfolder_id)
    require(user, "deliverable.stage", sub)
    plan = await get_plan(sub.id, month)
    item = next((i for i in plan.items if i.id == item_id), None) if plan else None
    if item is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Deliverable not found")
    labels = {s.key: s.label for s in stages_for(sub, item)}
    if body.stage not in labels:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Unknown stage")
    if item.stage != body.stage:
        now = datetime.now(timezone.utc)
        delivered = body.stage == stages_for(sub, item)[-1].key
        await DeliverablePlan.find({"_id": plan.id, "items.id": item_id}).update(
            {"$set": {"items.$.stage": body.stage, "items.$.updated_by": user.id, "items.$.updated_at": now, "items.$.delivered_at": now if delivered else None}}
        )
        await _live(sub, user)
        if delivered:
            await tell_clients_about(
                sub, month, item, user, type="deliverables_delivered", title=f"Delivered: {item.title}", body=f"{sub.name}: it is ready."
            )
    return await deliverables_out(sub, month, await get_plan(sub.id, month), user)


@router.post("/{month}/items", response_model=DeliverablesOut, status_code=status.HTTP_201_CREATED)
async def add_more(
    subfolder_id: PydanticObjectId, body: ItemsAdd, month: str = Month, user: User = Depends(get_current_user)
) -> DeliverablesOut:
    """Members, heads and admins add more items to a type (or start a new type) without restating every count."""
    sub = await get_subfolder_or_404(subfolder_id)
    require(user, "deliverable.add", sub)
    plan = await get_or_create_plan(sub.id, month)
    label = await add_items(plan, body.type, body.count, user, first_stage(sub, body.type), default_stages(sub, body.type))
    await _live(sub, user)
    return await deliverables_out(sub, month, await get_plan(sub.id, month), user)


@router.delete("/{month}/items/{item_id}", response_model=DeliverablesOut)
async def delete_item(
    subfolder_id: PydanticObjectId, item_id: str, month: str = Month, user: User = Depends(get_current_user)
) -> DeliverablesOut:
    """Heads and admins delete any item, a member the ones they added, whatever stage it is in. Other items keep their numbers."""
    sub = await get_subfolder_or_404(subfolder_id)
    require(user, "deliverable.add", sub)  # view-only readers are out before we look at the item
    plan = await get_plan(sub.id, month)
    item = next((i for i in plan.items if i.id == item_id), None) if plan else None
    if item is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Deliverable not found")
    require(user, "deliverable.delete", sub, creator_id=item.created_by)
    await DeliverablePlan.find({"_id": plan.id}).update({"$pull": {"items": {"id": item_id}}})
    await delete_files(item_files([item]))
    await _live(sub, user)
    return await deliverables_out(sub, month, await get_plan(sub.id, month), user)


@router.delete("/{month}/items/{item_id}/stages", response_model=DeliverablesOut)
async def reset_item_stages(
    subfolder_id: PydanticObjectId, item_id: str, month: str = Month, user: User = Depends(get_current_user)
) -> DeliverablesOut:
    """Heads and admins: an item's stages go back to a fresh copy of the default. A stage it no longer has moves it to the one before."""
    sub = await get_subfolder_or_404(subfolder_id)
    require(user, "deliverable.edit", sub)
    plan = await get_plan(sub.id, month)
    item = next((i for i in plan.items if i.id == item_id), None) if plan else None
    if item is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Deliverable not found")
    default = default_stages(sub, item.type)
    if [s.model_dump() for s in stages_for(sub, item)] != [s.model_dump() for s in default] or not item.stages:
        old_keys = [s.key for s in stages_for(sub, item)]
        item.stages = [StageDef(**s.model_dump()) for s in default]
        _remap(item, old_keys, [s.key for s in default], user.id, datetime.now(timezone.utc))
        await plan.save()
        await _live(sub, user)
    return await deliverables_out(sub, month, await get_plan(sub.id, month), user)


@router.delete("/{month}/types", response_model=DeliverablesOut)
async def delete_type(
    subfolder_id: PydanticObjectId,
    type: str = Query(min_length=1, max_length=40, description="Type name, e.g. Reels"),
    month: str = Month,
    user: User = Depends(get_current_user),
) -> DeliverablesOut:
    """Remove a whole type with all of its items: heads and admins always, a member only when every item is theirs."""
    sub = await get_subfolder_or_404(subfolder_id)
    require(user, "deliverable.add", sub)
    plan = await get_plan(sub.id, month)
    doomed = [i for i in plan.items if i.type.lower() == " ".join(type.split()).lower()] if plan else []
    if not doomed:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Deliverable type not found")
    for item in doomed:
        require(user, "deliverable.delete", sub, creator_id=item.created_by)
    await DeliverablePlan.find({"_id": plan.id}).update({"$pull": {"items": {"id": {"$in": [i.id for i in doomed]}}}})
    await delete_files(item_files(doomed))
    await _live(sub, user)
    return await deliverables_out(sub, month, await get_plan(sub.id, month), user)


# --- Expected date and final files -----------------------------------------------------------------------------------
async def _item(subfolder_id: PydanticObjectId, month: str, item_id: str, user: User) -> tuple[Subfolder, DeliverablePlan, DeliverableItem]:
    """One item, for someone who works on this subfolder's deliverables (members, heads, admins)."""
    sub = await get_subfolder_or_404(subfolder_id)
    require(user, "deliverable.stage", sub)
    plan = await get_plan(sub.id, month)
    item = next((i for i in plan.items if i.id == item_id), None) if plan else None
    if item is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Deliverable not found")
    return sub, plan, item


@router.put("/{month}/items/{item_id}/date", response_model=DeliverablesOut)
async def set_expected_date(
    subfolder_id: PydanticObjectId, body: DateSet, item_id: str, month: str = Month, user: User = Depends(get_current_user)
) -> DeliverablesOut:
    """When it should be delivered. The client sees this on their deliverables and calendar."""
    sub, plan, item = await _item(subfolder_id, month, item_id, user)
    if item.expected_date != body.expected_date:
        await DeliverablePlan.find({"_id": plan.id, "items.id": item_id}).update(
            {"$set": {"items.$.expected_date": body.expected_date, "items.$.updated_by": user.id, "items.$.updated_at": datetime.now(timezone.utc)}}
        )
        await _live(sub, user)
    return await deliverables_out(sub, month, await get_plan(sub.id, month), user)


@router.post("/{month}/items/{item_id}/files", response_model=DeliverablesOut, status_code=status.HTTP_201_CREATED)
async def add_final_files(
    subfolder_id: PydanticObjectId, body: FinalFiles, item_id: str, month: str = Month, user: User = Depends(get_current_user)
) -> DeliverablesOut:
    """Upload the final files (or links): a new version, which the project's clients are told about."""
    sub, plan, item = await _item(subfolder_id, month, item_id, user)
    await check_assets(body.file_ids, user)
    version = FinalVersion(id=uuid.uuid4().hex, file_ids=unique(body.file_ids), note=body.note.strip(), uploaded_by=user.id)
    await DeliverablePlan.find({"_id": plan.id, "items.id": item_id}).update(
        {"$push": {"items.$.versions": version.model_dump()}, "$set": {"items.$.updated_by": user.id, "items.$.updated_at": version.uploaded_at}}
    )
    await _live(sub, user)
    again = " (new version)" if item.versions else ""
    await tell_clients_about(
        sub, month, item, user, type="deliverables_uploaded", title=f"Files ready: {item.title}", body=f"{user.name} uploaded files for {sub.name}{again}."
    )
    return await deliverables_out(sub, month, await get_plan(sub.id, month), user)


@router.delete("/{month}/items/{item_id}/files/{version_id}", response_model=DeliverablesOut)
async def delete_final_version(
    subfolder_id: PydanticObjectId, item_id: str, version_id: str, month: str = Month, user: User = Depends(get_current_user)
) -> DeliverablesOut:
    """Take back an upload: heads and admins, or whoever uploaded it."""
    sub, plan, item = await _item(subfolder_id, month, item_id, user)
    version = next((v for v in item.versions if v.id == version_id), None)
    if version is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Version not found")
    if version.uploaded_by != user.id:
        require(user, "deliverable.edit", sub)
    await DeliverablePlan.find({"_id": plan.id, "items.id": item_id}).update({"$pull": {"items.$.versions": {"id": version_id}}})
    await delete_files(list(version.file_ids))
    await _live(sub, user)
    return await deliverables_out(sub, month, await get_plan(sub.id, month), user)
