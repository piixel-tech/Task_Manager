"""Attendance rules shared by the daily-status API, the monthly report and the team PDF.

- The workspace start time (Settings > Workspace) is the reference for "X min late / early".
- Admins have no daily status: only employees are listed, marked absent, summarised or reported.
- An approved leave / WFH request becomes the day's status (`apply_requests`), so every screen and report reads the same record.
- Every working day starts as Absent for every employee, until they set their own status (never a weekly off, a holiday, or a
  day with approved leave). `fill_absent` does it; the scheduler runs it just after midnight and every read of attendance runs it
  first, so a missed run (server down) is made up. Setting a status changes the day and records the login time. An admin can
  edit an Absent day like any other.
"""
from datetime import date, datetime, timedelta, timezone

from beanie import PydanticObjectId
from pymongo.errors import DuplicateKeyError

from app.core.config import settings
from app.core.readonly import read_only
from app.core.timeutil import as_utc, today_local, tz
from app.models import DailyStatus, LeaveRequest, User, Workspace

# Statuses that have a login time worth comparing with the start time.
TIMED = ("present", "half_day")
# Statuses that count as a day worked.
WORKED = ("present", "wfh", "half_day")


def clock_minutes(hhmm: str) -> int:
    return int(hhmm[:2]) * 60 + int(hhmm[3:5])


async def work_start() -> str:
    ws = await Workspace.find_one()
    return ws.work_start if ws else f"{settings.WORK_START_HOUR:02d}:00"


def login_minutes(login: datetime) -> int:
    local = as_utc(login).astimezone(tz())
    return local.hour * 60 + local.minute


def late_by(status: str, login: datetime | None, start: str) -> int | None:
    """Minutes after (positive) or before (negative) the workspace start time; None when the day has no comparable login."""
    if status not in TIMED or login is None:
        return None
    return login_minutes(login) - clock_minutes(start)


def duration_text(minutes: int) -> str:
    """"2h 28m", "1h", "45m"."""
    h, m = divmod(minutes, 60)
    return " ".join(p for p in (f"{h}h" if h else "", f"{m}m" if m else "") if p) or "0m"


def late_text(minutes: int | None) -> str | None:
    if minutes is None:
        return None
    return "On time" if minutes == 0 else f"{duration_text(minutes)} late" if minutes > 0 else f"{duration_text(-minutes)} early"


def is_default_absent(record) -> bool:
    """An Absent day made by the system: the person has not set anything yet and no admin has touched it."""
    return record.status == "absent" and record.first_set_at is None and not record.edits


class OffDays:
    """Which days are not working days for people of one company: weekly offs and the holidays that apply to them."""

    def __init__(self, ws: Workspace | None):
        self.weekly = set(ws.weekly_off) if ws else {6}
        self.ws = ws

    def holidays(self, company_id: PydanticObjectId | None) -> set[date]:
        out: set[date] = set()
        for h in (self.ws.holidays if self.ws else []):
            if h.type == "optional" or (h.company_ids and company_id not in h.company_ids):
                continue
            d, end = date.fromisoformat(h.date), date.fromisoformat(h.end_date or h.date)
            while d <= end:
                out.add(d)
                d += timedelta(days=1)
        return out

    def why(self, day: date, company_id: PydanticObjectId | None) -> str | None:
        if day.weekday() in self.weekly:
            return "Weekly off"
        if day in self.holidays(company_id):
            return "Holiday"
        return None


async def employees() -> list[User]:
    return await User.find({"role": "employee", "is_active": True}).sort("+name").to_list()


def login_of(record) -> datetime | None:
    """When the person logged in that day: never for an Absent day, nor for one an approved request set and they have not touched."""
    if record.status == "absent" or (record.source == "request" and record.first_set_at is None):
        return None
    return as_utc(record.first_set_at or record.set_at)


def _day_from(requests: list) -> tuple[str, str | None, PydanticObjectId]:
    """(status, half worked, request id) for one day covered by these approved requests. Leave outranks work from home."""
    leave = [r for r in requests if r.type == "leave"]
    full = [r for r in leave if r.duration == "full"]
    if full or {"first_half", "second_half"} <= {r.duration for r in leave}:
        return "leave", None, (full or leave)[0].id
    if leave:  # `half` is the half they work: the other one is the leave
        return "half_day", "second" if leave[0].duration == "first_half" else "first", leave[0].id
    return "wfh", None, requests[0].id


async def apply_requests(start: date, end: date, only: list[PydanticObjectId] | None = None) -> None:
    """Make the days start..end agree with the approved requests: set them (past and future), and take back what a request that is
    no longer approved had set. A day the person or an admin set is never touched. Safe to run again and again."""
    span = {"$gte": start.isoformat(), "$lte": end.isoformat()}
    who = {} if only is None else {"user_id": {"$in": only}}
    requests = await LeaveRequest.find(
        {**who, "status": "approved", "deleted_at": None, "start_date": {"$lte": span["$lte"]}, "end_date": {"$gte": span["$gte"]}}
    ).to_list()
    automatic = await DailyStatus.find({**who, "source": "request", "date": span}).to_list()
    if not requests and not automatic:
        return
    off = OffDays(await Workspace.find_one())
    people = {u.id: u for u in await User.find({"_id": {"$in": list({r.user_id for r in requests})}}).to_list()} if requests else {}
    wanted: dict[tuple[PydanticObjectId, str], list] = {}
    for r in requests:
        person = people.get(r.user_id)
        if person is None:
            continue
        holidays = off.holidays(person.company_id)
        day, last = max(date.fromisoformat(r.start_date), start), min(date.fromisoformat(r.end_date), end)
        while day <= last:
            if day.weekday() not in off.weekly and day not in holidays:
                wanted.setdefault((r.user_id, day.isoformat()), []).append(r)
            day += timedelta(days=1)

    have = {}
    if wanted:
        dates = [d for _, d in wanted]
        rows = await DailyStatus.find({"user_id": {"$in": list({u for u, _ in wanted})}, "date": {"$gte": min(dates), "$lte": max(dates)}}).to_list()
        have = {(r.user_id, r.date): r for r in rows}
    now = datetime.now(timezone.utc)
    for (user_id, iso), covering in wanted.items():
        status, half, request_id = _day_from(covering)
        record = have.get((user_id, iso))
        if record is None:
            try:
                await DailyStatus(user_id=user_id, date=iso, status=status, half=half, set_at=now, source="request", request_id=request_id).insert()
            except DuplicateKeyError:  # set by someone at the same moment
                pass
        elif record.source == "request" or is_default_absent(record):
            if (record.status, record.half, record.source, record.request_id) != (status, half, "request", request_id):
                record.status, record.half, record.source, record.request_id, record.set_at = status, half, "request", request_id, now
                await record.save()
    for record in automatic:
        if (record.user_id, record.date) not in wanted:  # cancelled, or the day has since become a holiday
            await record.delete()


async def fill_absent(start: date, end: date, only: PydanticObjectId | None = None) -> int:
    """Mark every employee who set nothing on a working day in start..end as Absent (today included: a day starts Absent).
    Returns how many were made."""
    if read_only():  # an AI app is only looking
        return 0
    await apply_requests(start, end, None if only is None else [only])  # approved days first (future ones too)
    end = min(end, today_local())  # a future day has not started
    if end < start:
        return 0
    people = [u for u in await employees() if only is None or u.id == only]
    if not people:
        return 0
    ids = [u.id for u in people]
    have = {
        (r.user_id, r.date)
        for r in await DailyStatus.find({"user_id": {"$in": ids}, "date": {"$gte": start.isoformat(), "$lte": end.isoformat()}}).to_list()
    }
    off = OffDays(await Workspace.find_one())
    holidays: dict = {}
    made, now = 0, datetime.now(timezone.utc)
    for u in people:
        joined = as_utc(u.created_at).astimezone(tz()).date()
        hols = holidays.setdefault(u.company_id, off.holidays(u.company_id))
        day = max(start, joined)
        while day <= end:
            iso = day.isoformat()
            if (u.id, iso) not in have and day.weekday() not in off.weekly and day not in hols:
                try:
                    await DailyStatus(user_id=u.id, date=iso, status="absent", set_at=now).insert()
                    made += 1
                except DuplicateKeyError:  # the person (or another request) set it at the same moment
                    pass
            day += timedelta(days=1)
    return made


async def fill_yesterday() -> int:
    """The midnight job: the new day starts Absent for everyone (and yesterday is made up if a run was missed)."""
    today = today_local()
    return await fill_absent(today - timedelta(days=1), today)
