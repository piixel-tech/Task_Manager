import logging

from beanie import init_beanie
from motor.motor_asyncio import AsyncIOMotorClient

from app.core.config import settings
from app.models import Asset, AssetUpload, Booking, BookingResponse, ChatGroup, ChatMessage, ChecklistItem, ClientApproval, ClientChange, Company, DailyStatus, DeliverablePlan, EmailLog, EmailSender, ExternalEvent, File, FrameioEvent, GifPrefs, IntegrationConnection, IntegrationLink, Invite, LeaveRequest, MonthlyReport, Notification, OfficePost, PasswordReset, Project, PushSubscription, Requirement, ResetAttempt, ScheduledMessage, Subfolder, StatusReminderSent, Task, TaskActivity, TaskReview, TeamInvite, TimeLog, TrashItem, User, Workspace
from app.models import ClientInvite, McpLog, McpToken, OAuthClient, OAuthCode, OAuthGrant, MeetingRequest, ProjectClient, Session

client: AsyncIOMotorClient | None = None

# Register Beanie document classes here as models are added.
DOCUMENT_MODELS: list = [Asset, AssetUpload, Booking, BookingResponse, ChatGroup, ChatMessage, ChecklistItem, ClientApproval, ClientChange, Company, DailyStatus, DeliverablePlan, EmailLog, EmailSender, ExternalEvent, File, FrameioEvent, GifPrefs, IntegrationConnection, IntegrationLink, Invite, LeaveRequest, MonthlyReport, Notification, OfficePost, PasswordReset, Project, PushSubscription, Requirement, ResetAttempt, ScheduledMessage, Subfolder, StatusReminderSent, Task, TaskActivity, TaskReview, TeamInvite, TimeLog, TrashItem, User, Workspace, Session, ProjectClient, ClientInvite, MeetingRequest, McpToken, McpLog, OAuthClient, OAuthCode, OAuthGrant]


async def init_db() -> None:
    global client
    # tz_aware: Mongo stores UTC; without this it hands datetimes back naive, the API then sends them with no "Z",
    # and the browser reads them as local time (hours off). Aware UTC serializes as "...Z".
    client = AsyncIOMotorClient(settings.MONGO_URL, tz_aware=True)
    await init_beanie(database=client[settings.DB_NAME], document_models=DOCUMENT_MODELS)
    await migrate_subfolders()
    await migrate_remove_custom_greeting()
    await migrate_leaked_item_stages()
    await migrate_checklist_to_essentials()
    await migrate_booking_guests()
    await migrate_task_assignees()
    await migrate_project_clients()
    await migrate_client_companies()
    await migrate_frameio_links()
    await migrate_connection_index()


async def migrate_subfolders() -> None:
    """Visibility moves to hidden / everyone / selected (old: private -> hidden; company, read-only and open -> everyone), and every subfolder
    carries its project's companies. Safe to run on every start."""
    from app.models.project import Project, Subfolder

    coll = Subfolder.get_motor_collection()
    await coll.update_many({"visibility": {"$exists": False}}, {"$set": {"visibility": "hidden"}})
    await coll.update_many({"visibility": "private"}, {"$set": {"visibility": "hidden"}})
    await coll.update_many({"visibility": {"$in": ["view_only", "read_only", "open"]}}, {"$set": {"visibility": "everyone"}})
    await coll.update_many({"viewer_ids": {"$exists": False}}, {"$set": {"viewer_ids": []}})
    async for project in Project.find({}):
        companies = list(dict.fromkeys([project.company_id, *project.extra_company_ids]))
        await Subfolder.get_motor_collection().update_many(
            {"project_id": project.id, "$or": [{"company_ids": {"$exists": False}}, {"company_ids": {"$ne": companies}}]}, {"$set": {"company_ids": companies}}
        )


async def migrate_remove_custom_greeting() -> int:
    """The custom dashboard greeting (a chosen name and a whole custom line) no longer exists: delete what people saved.
    Only the daily-opener switch is kept. Safe to run on every start; it does nothing once they are gone."""
    from app.models.user import User

    result = await User.get_motor_collection().update_many(
        {"$or": [{"settings.greeting.name": {"$exists": True}}, {"settings.greeting.line": {"$exists": True}}]},
        {"$unset": {"settings.greeting.name": "", "settings.greeting.line": ""}},
    )
    return result.modified_count


async def migrate_leaked_item_stages() -> int:
    """An old bug copied one item's custom stages onto the other items of its type. A stage an item added gets a random key, so the same
    random key on several items of one type can only be a copy. The earliest item (by month, then number) keeps it; the others lose it
    (an item sitting on a lost stage moves to the one before it), and an item whose list is then the same as its type's follows the
    type again. Safe to run on every start: it does nothing once the data is clean. Returns how many items it fixed."""
    from app.models.deliverable import DeliverablePlan
    from app.models.project import Subfolder

    subs = {s.id: s for s in await Subfolder.find({}).to_list()}
    plans = await DeliverablePlan.find({}).to_list()
    by_group: dict = {}
    for plan in sorted(plans, key=lambda p: p.month):
        for item in sorted(plan.items, key=lambda i: i.number):
            if item.stages:
                by_group.setdefault((plan.subfolder_id, " ".join(item.type.split()).lower()), []).append((plan, item))
    fixed, touched = 0, {}
    for (sub_id, type_name), group in by_group.items():
        sub = subs.get(sub_id)
        base = list(sub.deliverable_stages) if sub and sub.deliverable_stages else None
        typed = next((list(t.stages) for t in sub.deliverable_type_stages if t.type == type_name), None) if sub else None
        follows = typed or base
        # Every new item now starts with its own copy of the default stages, so a generated key that belongs to the default is shared on
        # purpose and is never a leak.
        shared = {s.key for s in (follows or [])}
        owner: dict[str, str] = {}  # generated stage key -> id of the item that keeps it
        for _, item in group:
            for s in item.stages:
                if s.key.startswith("s_") and s.key not in shared:
                    owner.setdefault(s.key, item.id)
        for plan, item in group:
            kept = [s for s in item.stages if not (s.key.startswith("s_") and s.key not in shared and owner[s.key] != item.id)]
            if len(kept) == len(item.stages):
                continue
            if item.stage not in {s.key for s in kept}:
                at = next((i for i, s in enumerate(item.stages) if s.key == item.stage), 0)
                item.stage = next((s.key for s in reversed(item.stages[:at]) if s in kept), kept[0].key)
            item.stages = None if follows and [s.model_dump() for s in kept] == [s.model_dump() for s in follows] else kept
            touched[plan.id] = plan
            fixed += 1
    for plan in touched.values():
        await plan.save()
    return fixed


async def migrate_checklist_to_essentials() -> int:
    """The subfolder's "Checklist" is called "Essentials": rewrite the word in notifications that were already sent.
    Safe to run on every start; it does nothing once they are rewritten. Returns how many notifications changed."""
    import re

    from app.models.notification import Notification

    word = re.compile(r"check-?lists?", re.IGNORECASE)

    def fix(text: str) -> str:
        return word.sub(lambda m: "Essentials" if m.group(0)[0].isupper() else "essentials", text)

    coll = Notification.get_motor_collection()
    changed = 0
    async for doc in coll.find({"$or": [{"title": {"$regex": "check-?list", "$options": "i"}}, {"body": {"$regex": "check-?list", "$options": "i"}}]}):
        update = {k: fix(doc[k]) for k in ("title", "body") if isinstance(doc.get(k), str) and word.search(doc[k])}
        if update:
            await coll.update_one({"_id": doc["_id"]}, {"$set": update})
            changed += 1
    return changed


async def close_db() -> None:
    if client is not None:
        client.close()


async def ping_db() -> None:
    assert client is not None
    await client.admin.command("ping")


async def migrate_booking_guests() -> int:
    """Older bookings stored a guest as a bare email even when the address belongs to someone on Task Manager, so that person was
    not recognised as part of the meeting (no details, no Join, not on their calendar). Link each such guest to their account.
    Safe to run on every start: it only touches guests still without an account."""
    users = {u.email.lower(): u for u in await User.find({"is_active": True, "role": {"$ne": "client"}}).to_list()}
    fixed = 0
    async for b in Booking.find({"attendees": {"$elemMatch": {"user_id": None}}}):
        changed = False
        for a in b.attendees:
            person = users.get(a.email.lower())
            if a.user_id is None and person is not None:
                a.user_id, a.name = person.id, a.name or person.name
                changed = True
        if changed:
            await b.save()
            fixed += 1
    return fixed


async def migrate_task_assignees() -> int:
    """Tasks used to have one assignee. Give every older task the `assignee_ids` list (just that person) so the lists, filters and
    calendars that look people up by it find it. The task's own status stays as it is: one assignee needs nothing more. Safe to repeat."""
    result = await Task.get_motor_collection().update_many(
        {"assignee_ids": {"$exists": False}}, [{"$set": {"assignee_ids": ["$assignee_id"], "assignments": []}}]
    )
    return result.modified_count


async def migrate_client_companies() -> int:
    """Clients belong to none of our companies (their own business is `client_company`). Clear the company older client accounts
    were given; their projects, chats and meetings are untouched. What was cleared is logged. Safe to repeat."""
    users = User.get_motor_collection()
    held = await users.find({"role": "client", "company_id": {"$ne": None}}, {"company_id": 1}).to_list(None)
    for row in held:
        logging.getLogger(__name__).warning("clearing company %s from client account %s", row["company_id"], row["_id"])
    if held:
        await users.update_many({"_id": {"$in": [r["_id"] for r in held]}, "role": "client"}, {"$set": {"company_id": None}})
    return len(held)


async def migrate_project_clients() -> int:
    """Clients used to be only a list on the project. Give each of them a `project_clients` record (active), so the Clients tab and
    Admin > Clients can show who they are and when they joined. Safe to repeat: existing records are left as they are."""
    from app.models.client import ProjectClient
    from app.models.project import Project

    have = {(r.project_id, r.user_id) for r in await ProjectClient.find({}).to_list()}
    made = 0
    async for project in Project.find({"client_ids.0": {"$exists": True}}):
        for user_id in dict.fromkeys(project.client_ids):
            if (project.id, user_id) not in have:
                await ProjectClient(project_id=project.id, user_id=user_id, invited_by=project.created_by, joined_at=project.created_at).insert()
                made += 1
    return made


async def migrate_frameio_links() -> int:
    """A task used to hold one Frame.io video in `frameio`; it now holds any number of app files in `app_links`. Move the old block over
    (one atomic update per task) and drop it. Safe to run on every start: it does nothing once no task has the old block."""
    from app.models.task import Task

    keep = lambda f: {"$ifNull": [f"$frameio.{f}", ""]}  # noqa: E731
    result = await Task.get_motor_collection().update_many(
        {"frameio": {"$type": "object"}},
        [
            {
                "$set": {
                    "app_links": {
                        "$concatArrays": [
                            {"$ifNull": ["$app_links", []]},
                            [{"provider": "frameio", "external_id": "$frameio.file_id", "name": keep("name"), "view_url": keep("view_url"), "meta": {"account_id": keep("account_id"), "project_id": keep("project_id")}}],
                        ]
                    }
                }
            },
            {"$unset": "frameio"},
        ],
    )
    return result.modified_count


async def migrate_connection_index() -> None:
    """A person may now hold a company and a personal connection to the same app, so the old unique (user, app) index goes; the new one
    also includes the company. Safe to run on every start."""
    from app.models.integration import IntegrationConnection

    try:
        await IntegrationConnection.get_motor_collection().drop_index("user_id_1_provider_1")
    except Exception:  # noqa: BLE001  (already gone, or the collection is new)
        pass
