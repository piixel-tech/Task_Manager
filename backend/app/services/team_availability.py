"""What a client may know about their project team's time: when each person can be booked, and nothing about why they cannot.

Per person and day this gives their working window, whether they are off all day, and blocks that are either "busy" (a meeting or a
busy event on their calendar: start and end only, never a title, a guest or an address) or "unavailable" (leave, a half day, a break or a
day off: never the reason). It reads the same rules as booking (`bookable_spans`), so what is drawn free is exactly what can be booked.
"""
import asyncio
from datetime import date, datetime, time, timedelta, timezone

from beanie import PydanticObjectId

from app.core.timeutil import as_utc, tz
from app.models import ExternalEvent, User, Workspace
from app.models.booking import Booking
from app.models.daily_status import DailyStatus
from app.schemas.portal import AvailabilityBlock, AvailabilityDay, PersonAvailability
from app.services import attendance as att
from app.services import hours
from app.services.projects import client_team_ids

MAX_DAYS = 14


def _at(day: date, hhmm: str) -> datetime:
    return datetime.combine(day, time.fromisoformat(hhmm), tzinfo=tz()).astimezone(timezone.utc)


def _gaps(window: tuple[datetime, datetime], spans: list[tuple[datetime, datetime]]) -> list[tuple[datetime, datetime]]:
    """The parts of the working window that are not bookable."""
    out, at = [], window[0]
    for a, z in sorted(spans):
        a, z = max(a, window[0]), min(z, window[1])
        if a >= z:
            continue
        if a > at:
            out.append((at, a))
        at = max(at, z)
    if at < window[1]:
        out.append((at, window[1]))
    return out


async def team_availability(user: User, start: date, end: date) -> list[PersonAvailability]:
    from app.routers.bookings import bookable_spans  # late: the router imports a lot, and this is only a reader of its rules

    ids = await client_team_ids(user)  # members and heads of the subfolders this client may see, in their own projects
    if not ids:
        return []
    people = await User.find({"_id": {"$in": list(ids)}, "is_active": True, "role": {"$ne": "client"}}).sort("+name").to_list()
    days = [start + timedelta(days=i) for i in range((end - start).days + 1)]
    lo = datetime.combine(start, time.min, tzinfo=tz()).astimezone(timezone.utc)
    hi = datetime.combine(end + timedelta(days=1), time.min, tzinfo=tz()).astimezone(timezone.utc)

    await att.apply_requests(start, end, [p.id for p in people])  # once for the range, not once per person and day
    ws = await Workspace.find_one()
    leave = {
        (r.user_id, r.date)
        for r in await DailyStatus.find({"user_id": {"$in": [p.id for p in people]}, "status": "leave", "date": {"$gte": start.isoformat(), "$lte": end.isoformat()}}).to_list()
    }
    meetings = await Booking.find(
        {"start": {"$lt": hi}, "end": {"$gt": lo}, "$or": [{"host_user_id": {"$in": list(ids)}}, {"booked_by": {"$in": list(ids)}}, {"attendees.user_id": {"$in": list(ids)}}]}
    ).to_list()
    events = await ExternalEvent.find(
        {"user_id": {"$in": list(ids)}, "busy": True, "all_day": False, "start": {"$lt": hi}, "end": {"$gt": lo}}
    ).to_list()

    def busy_of(person_id: PydanticObjectId) -> list[AvailabilityBlock]:
        spans = [(as_utc(b.start), as_utc(b.end)) for b in meetings if person_id in (b.host_user_id, b.booked_by) or any(a.user_id == person_id for a in b.attendees)]
        spans += [(as_utc(e.start), as_utc(e.end)) for e in events if e.user_id == person_id]
        return [AvailabilityBlock(start=a, end=z, kind="busy") for a, z in sorted(spans)]  # start and end: nothing else is ever copied

    async def one(person: User) -> PersonAvailability:
        busy = busy_of(person.id)
        rows: list[AvailabilityDay] = []
        for day in days:
            iso = day.isoformat()
            if (person.id, iso) in leave or hours.why_off(person, day, ws):
                rows.append(AvailabilityDay(date=iso, off=True))  # leave, a holiday or a day off: all just "unavailable"
                continue
            work_start, work_end = hours.of(person, day, ws)
            spans, _ = await bookable_spans(person, day, ws=ws, fresh=False)
            if not spans:
                rows.append(AvailabilityDay(date=iso, off=True))
                continue
            gone = [AvailabilityBlock(start=a, end=z, kind="unavailable") for a, z in _gaps((_at(day, work_start), _at(day, work_end)), spans)]
            same_day = [b for b in busy if to_day(b.start) == day or to_day(b.end - timedelta(seconds=1)) == day]
            rows.append(AvailabilityDay(date=iso, work_start=work_start, work_end=work_end, blocks=sorted([*gone, *same_day], key=lambda b: b.start)))
        return PersonAvailability(id=person.id, name=person.name, avatar_url=person.avatar_url, days=rows)

    return list(await asyncio.gather(*(one(p) for p in people)))


def to_day(moment: datetime) -> date:
    return as_utc(moment).astimezone(tz()).date()
