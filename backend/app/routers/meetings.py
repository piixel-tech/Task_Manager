from datetime import datetime, timezone

from beanie import PydanticObjectId
from fastapi import APIRouter, Depends, HTTPException, status

from app.core.deps import get_current_user
from app.core.permissions import can_client_access
from app.integrations.runner import schedule_push
from app.models import MeetingRequest, Project, User
from app.models.meeting import MeetingSlot
from app.routers.bookings import reserve
from app.schemas.meeting import AcceptBody, MeetingRequestCreate, MeetingRequestOut, SlotIn, SuggestBody
from app.services import meetings

router = APIRouter(prefix="/meeting-requests", tags=["meeting requests"])

NOT_FOUND = HTTPException(status.HTTP_404_NOT_FOUND, "Meeting request not found")
ANSWERED = HTTPException(status.HTTP_409_CONFLICT, "This request was already answered. Refresh and try again")


def _future(slots: list[SlotIn]) -> list[MeetingSlot]:
    if any(s.start <= datetime.now(timezone.utc) for s in slots):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Pick times in the future")
    return [MeetingSlot(start=s.start, end=s.end) for s in sorted(slots, key=lambda s: s.start)]


async def _open(request_id: PydanticObjectId, user: User) -> tuple[MeetingRequest, Project]:
    """One request, for its client or for whoever answers that project's requests."""
    request = await MeetingRequest.get(request_id)
    project = await Project.get(request.project_id) if request else None
    if request is None or project is None:
        raise NOT_FOUND
    if user.role == "client":
        if request.client_id != user.id or not can_client_access(user, project):
            raise NOT_FOUND
    else:
        mine = await meetings.projects_answered_by(user)
        if mine is not None and project.id not in mine:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Only a head in this project or an admin can answer it")
    return request, project


async def _one(request_id: PydanticObjectId, user: User) -> MeetingRequestOut:
    return (await meetings.outs([await MeetingRequest.get(request_id)], user))[0]


async def _claim(request: MeetingRequest, changes: dict) -> None:
    """Only if nobody answered it in the meantime."""
    done = await MeetingRequest.find({"_id": request.id, "status": request.status, "updated_at": request.updated_at}).update(
        {"$set": {**changes, "updated_at": datetime.now(timezone.utc)}}
    )
    if not done or done.modified_count != 1:
        raise ANSWERED


@router.get("", response_model=list[MeetingRequestOut])
async def list_requests(project_id: PydanticObjectId | None = None, user: User = Depends(get_current_user)) -> list[MeetingRequestOut]:
    """A client's own requests; for the team, the ones in projects they head (admins: all). Newest first."""
    query: dict = {}
    if user.role == "client":
        shown = [p.id for p in await Project.find({"client_ids": user.id}).to_list()]
        query = {"client_id": user.id, "project_id": {"$in": [i for i in shown if project_id in (None, i)]}}
    else:
        mine = await meetings.projects_answered_by(user)
        if mine is not None:
            query["project_id"] = {"$in": [i for i in mine if project_id in (None, i)]}
        elif project_id:
            query["project_id"] = project_id
    rows = await MeetingRequest.find(query).sort([("created_at", -1)]).limit(100).to_list()
    return await meetings.outs(rows, user)


@router.post("", response_model=MeetingRequestOut, status_code=status.HTTP_201_CREATED)
async def create_request(body: MeetingRequestCreate, user: User = Depends(get_current_user)) -> MeetingRequestOut:
    """A client asks the project's heads for a meeting, offering the times that suit them."""
    if user.role != "client":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only clients request meetings; the team books them directly")
    project = await Project.get(body.project_id)
    if not can_client_access(user, project):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Project not found")
    request = await MeetingRequest(project_id=project.id, client_id=user.id, title=body.title, note=body.note.strip(), slots=_future(body.slots)).insert()
    await meetings.tell_team(
        await meetings.recipients(user, project), request, user, type="meeting_request",
        title=f"Meeting request: {request.title}", body=f"{user.name} would like to meet about {project.name}.",
    )
    return await _one(request.id, user)


@router.post("/{request_id}/suggest", response_model=MeetingRequestOut)
async def suggest(request_id: PydanticObjectId, body: SuggestBody, user: User = Depends(get_current_user)) -> MeetingRequestOut:
    """A head (or admin) offers other times, which the client can accept."""
    request, _ = await _open(request_id, user)
    if user.role == "client":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Insufficient permissions")
    if request.status not in ("pending", "suggested"):
        raise ANSWERED
    slots = _future(body.slots)
    await _claim(request, {"status": "suggested", "suggested_by": user.id, "suggested_slots": [s.model_dump() for s in slots], "reply": body.note.strip()})
    await meetings.tell_client(
        request, user, title=f"Another time suggested: {request.title}",
        body=f"{user.name} suggested {', '.join(meetings.when(s) for s in slots)}.",
    )
    return await _one(request.id, user)


@router.post("/{request_id}/accept", response_model=MeetingRequestOut)
async def accept(request_id: PydanticObjectId, body: AcceptBody, user: User = Depends(get_current_user)) -> MeetingRequestOut:
    """A head takes one of the client's times (and hosts it), or the client takes a suggested one. Books the meeting, which goes
    to the host's Google Calendar with a Meet link and an invitation to the client."""
    request, project = await _open(request_id, user)
    client_side = user.role == "client"
    if request.status != ("suggested" if client_side else "pending"):
        raise ANSWERED
    offered = request.suggested_slots if client_side else request.slots
    slot = next((s for s in offered if abs((s.start - body.start).total_seconds()) < 1), None)
    if slot is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Pick one of the offered times")
    client = await User.get(request.client_id)
    if client is None or not can_client_access(client, project):
        raise HTTPException(status.HTTP_409_CONFLICT, "This client no longer has access to the project")
    host = await User.get(request.suggested_by) if client_side else user
    if host is None or not host.is_active:
        raise HTTPException(status.HTTP_409_CONFLICT, "The person who suggested this time is no longer available. Send a new request")

    before = {"status": request.status, "answered_by": request.answered_by, "updated_at": request.updated_at}
    await _claim(request, {"status": "accepted", "answered_by": host.id})
    try:
        booking = await reserve(host, client, slot.start, slot.end, request.title, request.note, [])
    except Exception:
        await MeetingRequest.find({"_id": request.id}).update({"$set": before})  # the time couldn't be booked: still open
        raise
    await MeetingRequest.find({"_id": request.id}).update({"$set": {"booking_id": booking.id}})
    schedule_push([client.id, host.id])  # the host's calendar event carries the Meet link and invites the client
    if client_side:
        await meetings.tell_team(
            [host.id], request, user, type="booking_created", title=f"Meeting confirmed: {request.title}",
            body=f"{user.name} accepted {meetings.when(slot)}.",
        )
    else:
        await meetings.tell_client(request, user, title=f"Meeting accepted: {request.title}", body=f"{user.name} accepted {meetings.when(slot)}.")
    return await _one(request.id, user)


@router.delete("/{request_id}", response_model=MeetingRequestOut)
async def cancel_request(request_id: PydanticObjectId, user: User = Depends(get_current_user)) -> MeetingRequestOut:
    """The client withdraws a request that isn't booked yet. (A booked meeting is cancelled like any booking.)"""
    request, project = await _open(request_id, user)
    if request.client_id != user.id:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the client who asked can withdraw it")
    if request.status not in ("pending", "suggested"):
        raise ANSWERED
    told = [request.suggested_by] if request.suggested_by else await meetings.recipients(user, project)
    await _claim(request, {"status": "cancelled"})
    await meetings.tell_team(told, request, user, type="meeting_request", title=f"Request withdrawn: {request.title}", body=f"{user.name} withdrew their meeting request.")
    return await _one(request.id, user)
