"""Daily status reminders (employees and heads; never admins or clients).

Three emails plus the same in-app notification, at working-day start + 15 min, + 1 hour and + 2 hours, to people who have not set
today's status. The start time is read from the workspace settings on every run (never cached or hardcoded), in the workspace
timezone, so an admin's change applies to the next reminder. Which reminders went out is kept in MongoDB (`status_reminders_sent`).
Weekly offs, holidays and full days of approved leave are skipped; setting any status stops the rest.
"""
import logging
from datetime import date, datetime, time, timedelta

from pymongo.errors import DuplicateKeyError

from app.core.timeutil import today_local, tz
from app.models import DailyStatus, LeaveRequest, User, Workspace
from app.models.status_reminder import StatusReminderSent
from app.services import email as mail
from app.services import halves
from app.services.attendance import OffDays, is_default_absent
from app.services.notify import notify

log = logging.getLogger(__name__)

TYPE = "status_reminder"
OFFSETS = (timedelta(minutes=15), timedelta(hours=1), timedelta(hours=2))  # after the working day starts
GRACE = timedelta(minutes=20)  # a reminder that is later than this (the server was down) is skipped, not sent as a surprise
PATH = "/app/dashboard?status=open"  # the dashboard opens the status picker for this link

_COPY = {
    1: ("Good morning, set your status for today", "Good morning, {first}", "Take a moment to set your status for today (Present, work from home, half day or leave) so your team knows how you're working."),
    2: ("You haven't set your status yet", "You haven't set your status yet", "It takes a few seconds. Please let the team know how you're working today."),
    3: ("Last reminder: you're marked Absent until you set your status", "Last reminder", "You are marked Absent today until you set your status. Set it now and it is corrected straight away."),
}


def work_start(ws: Workspace | None) -> time:
    """The working-day start from Workspace settings ("HH:MM"). Read fresh on every call."""
    try:
        h, m = (ws.work_start if ws else "09:00").split(":")
        return time(int(h), int(m))
    except (ValueError, AttributeError):
        return time(9, 0)


def due_times(start: time, day: date) -> list[datetime]:
    """When reminders 1, 2 and 3 are due on `day`, in the workspace timezone."""
    base = datetime.combine(day, start, tzinfo=tz())
    return [base + o for o in OFFSETS]


def current_step(ws: Workspace | None, now: datetime) -> int | None:
    """The reminder (1-3) that is due right now (its time has passed, and not by more than GRACE), or None."""
    local = now.astimezone(tz())
    due = due_times(work_start(ws), local.date())
    for step in (3, 2, 1):
        t = due[step - 1]
        if t <= local < t + GRACE:
            return step
    return None


async def _still_to_ask(users: list[User], day: date, ws: Workspace | None) -> list[User]:
    """Who has not set today's status and is working today."""
    iso = day.isoformat()
    ids = [u.id for u in users]
    records = {r.user_id: r for r in await DailyStatus.find({"user_id": {"$in": ids}, "date": iso}).to_list()}
    on_leave = {
        r.user_id
        for r in await LeaveRequest.find(
            {"user_id": {"$in": ids}, "type": "leave", "duration": "full", "status": "approved", "deleted_at": None, "start_date": {"$lte": iso}, "end_date": {"$gte": iso}}
        ).to_list()
    }
    off = OffDays(ws)
    return [
        u
        for u in users
        if u.id not in on_leave
        and (u.id not in records or is_default_absent(records[u.id]))  # the system's own "Absent" does not count as an answer
        and off.why(day, u.company_id) is None
    ]


async def send_step(user: User, step: int, day: date) -> bool:
    """Claim and send one reminder. False when it was already sent (or claimed by another run)."""
    try:
        await StatusReminderSent(user_id=user.id, date=day.isoformat(), step=step).insert()
    except DuplicateKeyError:
        return False
    subject, heading, text = _COPY[step]
    start, end = halves.hours_of(await Workspace.find_one())
    if step == 1:  # the first reminder says what a half day means today
        text += f" A half day is the first half ({halves.times_text('first', start, end)}) or the second half ({halves.times_text('second', start, end)})."
    first = user.name.split()[0] if user.name.strip() else "there"
    await mail.send_quietly(user.email, TYPE, subject, heading=heading.format(first=first), text=text, button_label="Set my status", path=PATH)
    await notify([user.id], TYPE, subject, text, link=PATH)
    return True


async def run_status_reminders(now: datetime | None = None) -> int:
    """The scheduled job (every minute). Cheap when nothing is due. One person's failure never stops the others."""
    now = now or datetime.now(tz())
    ws = await Workspace.find_one()
    step = current_step(ws, now)
    if step is None:
        return 0
    day = now.astimezone(tz()).date() if now.tzinfo else today_local()
    people = await User.find({"role": "employee", "is_active": True}).to_list()
    sent = 0
    for user in await _still_to_ask(people, day, ws):
        try:
            sent += await send_step(user, step, day)
        except Exception:  # noqa: BLE001
            log.exception("Status reminder for one person failed")
    return sent
