"""Meeting requests: who they go to, and how the people asked and asking read them."""
from beanie import PydanticObjectId

from app.core.permissions import can_client_access
from app.core.timeutil import as_utc, tz
from app.models import Booking, MeetingRequest, Project, Subfolder, User
from app.schemas.client_work import Ref
from app.schemas.meeting import MeetingRequestOut, SlotOut
from app.services.client_access import visible_to_client
from app.services.client_work import person
from app.services.notify import notify
from app.services.projects import load_users, subfolders_of, unique


async def recipients(client: User, project: Project) -> list[PydanticObjectId]:
    """The heads of the project's subfolders this client can see; with none, the admins."""
    subs = visible_to_client(client, project, await subfolders_of(project.id))
    heads = [u for u in (await load_users(unique(h for s in subs for h in s.head_ids))).values() if u.is_active]
    if heads:
        return [u.id for u in heads]
    return [u.id for u in await User.find({"role": "admin", "is_active": True}).to_list()]


async def projects_answered_by(user: User) -> list[PydanticObjectId] | None:
    """The projects whose meeting requests this team member answers. None: all of them (admins)."""
    if user.role == "admin":
        return None
    return unique(s.project_id for s in await Subfolder.find({"head_ids": user.id, "client_visible": {"$ne": False}}).to_list())


def when(slot) -> str:
    return as_utc(slot.start).astimezone(tz()).strftime("%a %d %b, %H:%M")


def team_link(user: User, request: MeetingRequest) -> str:
    return f"{'/admin' if user.role == 'admin' else '/app'}/calendar?request={request.id}"


async def tell_team(ids: list[PydanticObjectId], request: MeetingRequest, actor: User, *, type: str, title: str, body: str) -> None:
    for u in (await load_users([i for i in ids if i != actor.id])).values():
        if u.is_active:
            await notify([u.id], type=type, title=title, body=body, link=team_link(u, request), actor_id=actor.id)


async def tell_client(request: MeetingRequest, actor: User, *, title: str, body: str) -> None:
    client = await User.get(request.client_id)
    project = await Project.get(request.project_id)
    if client is not None and can_client_access(client, project):
        await notify(
            [client.id], type="meeting_request_answered", title=title, body=body, actor_id=actor.id,
            link=f"/client/calendar?request={request.id}",
        )


async def outs(rows: list[MeetingRequest], viewer: User) -> list[MeetingRequestOut]:
    projects = {p.id: p for p in await Project.find({"_id": {"$in": unique(r.project_id for r in rows)}}).to_list()}
    people = await load_users(unique(i for r in rows for i in (r.client_id, r.suggested_by, r.answered_by) if i))
    bookings = {b.id: b for b in await Booking.find({"_id": {"$in": [r.booking_id for r in rows if r.booking_id]}}).to_list()}
    out = []
    for r in rows:
        project, client = projects.get(r.project_id), people.get(r.client_id)
        if project is None or client is None:
            continue
        open_ = r.status in ("pending", "suggested")
        mine = viewer.id == r.client_id
        booked = bookings.get(r.booking_id) if r.booking_id else None
        out.append(
            MeetingRequestOut(
                id=r.id,
                project=Ref(id=project.id, name=project.name),
                client=person(client),
                client_company=client.client_company or "",
                title=r.title,
                note=r.note,
                slots=[SlotOut(start=as_utc(s.start), end=as_utc(s.end)) for s in r.slots],
                status=r.status,
                suggested_by=person(people[r.suggested_by]) if r.suggested_by in people else None,
                suggested_slots=[SlotOut(start=as_utc(s.start), end=as_utc(s.end)) for s in r.suggested_slots],
                reply=r.reply,
                answered_by=person(people[r.answered_by]) if r.answered_by in people else None,
                meeting=SlotOut(start=as_utc(booked.start), end=as_utc(booked.end)) if booked else None,
                meet_url=booked.meet_url if booked and (viewer.role == "admin" or booked.involves(viewer.id)) else "",
                created_at=as_utc(r.created_at),
                can_accept=(mine and r.status == "suggested") or (viewer.role != "client" and r.status == "pending"),
                can_suggest=viewer.role != "client" and open_,
                can_cancel=mine and open_,
            )
        )
    return out
