"""A person's working hours: their own, per weekday (Settings > Working hours), or else the workspace's.

They decide when the person can be booked and where their two halves split. Attendance (Absent, lateness, status reminders) still
follows the workspace's weekly offs and start time, so nobody can move those by editing their own hours.
"""
from datetime import date

from app.models import User, Workspace
from app.services import halves
from app.services.attendance import OffDays


def default_week(ws: Workspace | None) -> list[dict]:
    """Seven days, Monday first, as the workspace has them."""
    start, end = halves.hours_of(ws)
    weekly = OffDays(ws).weekly
    return [{"start": start, "end": end, "off": d in weekly} for d in range(7)]


def week_of(user: User, ws: Workspace | None) -> list[dict]:
    return user.working_hours or default_week(ws)


def of(user: User | None, day: date, ws: Workspace | None) -> tuple[str, str]:
    """(start, end) of this person's day. On a day they have off there is nothing to split, so the workspace hours stand in."""
    if user is not None and user.working_hours:
        own = user.working_hours[day.weekday()]
        if not own["off"]:
            return own["start"], own["end"]
    return halves.hours_of(ws)


def breaks_of(user: User, day: date) -> list[tuple[str, str]]:
    """The gaps between the time ranges of a day worked in several stretches: nobody can be booked in them."""
    slots = user.working_hours[day.weekday()].get("slots") if user.working_hours else None
    return [(a["end"], b["start"]) for a, b in zip(slots, slots[1:]) if a["end"] < b["start"]] if slots else []


def why_off(user: User, day: date, ws: Workspace | None) -> str | None:
    """Why this person cannot be booked at all that day. A holiday applies to everyone it covers; their own week replaces the weekly offs."""
    off = OffDays(ws)
    if day in off.holidays(user.company_id):
        return "Holiday"
    if user.working_hours:
        return "Day off" if user.working_hours[day.weekday()]["off"] else None
    return "Weekly off" if day.weekday() in off.weekly else None


def on(user: User, day: date, ws: Workspace | None) -> tuple[str, str] | None:
    """(start, end) if they work that day, else None."""
    return None if why_off(user, day, ws) else of(user, day, ws)
