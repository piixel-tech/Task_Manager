"""Attendance rules shared by the daily-status API, the monthly report and the team PDF.

- The workspace start time (Settings > Workspace) is the reference for "X min late / early".
- Admins have no daily status: only employees are listed, marked absent, summarised or reported.
- Every working day starts as Absent for every employee, until they set their own status (never a weekly off, a holiday, or a
  day with approved leave). `fill_absent` does it; the scheduler runs it just after midnight and every read of attendance runs it
  first, so a missed run (server down) is made up. Setting a status changes the day and records the login time. An admin can
  edit an Absent day like any other.
"""
from datetime import date, datetime, timedelta, timezone

from beanie import PydanticObjectId
from pymongo.errors import DuplicateKeyError

from app.core.config import settings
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


async def fill_absent(start: date, end: date, only: PydanticObjectId | None = None) -> int:
    """Mark every employee who set nothing on a working day in start..end as Absent (today included: a day starts Absent).
    Returns how many were made."""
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
    leave = await LeaveRequest.find(
        {"user_id": {"$in": ids}, "type": "leave", "status": "approved", "deleted_at": None, "start_date": {"$lte": end.isoformat()}, "end_date": {"$gte": start.isoformat()}}
    ).to_list()
    off = OffDays(await Workspace.find_one())
    holidays: dict = {}
    made, now = 0, datetime.now(timezone.utc)
    for u in people:
        joined = as_utc(u.created_at).astimezone(tz()).date()
        mine = [r for r in leave if r.user_id == u.id]
        hols = holidays.setdefault(u.company_id, off.holidays(u.company_id))
        day = max(start, joined)
        while day <= end:
            iso = day.isoformat()
            if (u.id, iso) not in have and day.weekday() not in off.weekly and day not in hols and not any(r.start_date <= iso <= r.end_date for r in mine):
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
