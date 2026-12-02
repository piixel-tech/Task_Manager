"""The two halves of a working day, split from Settings > Workspace (start and end), never from a fixed lunch hour.

    10:00 - 17:00  ->  first half 10:00 - 13:30, second half 13:30 - 17:00

The first half is the morning (workspace start to the middle), the second is after lunch (the middle to the end). A half day
records which half the person *works*; the other half is their time off. The frontend has the same arithmetic in
`src/features/workspace/halfDay.ts`; keep the two in step.
"""
from datetime import date, datetime, time, timedelta, timezone

from app.core.config import settings
from app.core.timeutil import tz
from app.models import Workspace

Half = str  # "first" | "second"


def _minutes(hhmm: str) -> int:
    return int(hhmm[:2]) * 60 + int(hhmm[3:5])


def _hhmm(minutes: int) -> str:
    return f"{minutes // 60:02d}:{minutes % 60:02d}"


def hours_of(ws: Workspace | None) -> tuple[str, str]:
    """(start, end) as "HH:MM", read from the workspace on every call."""
    return (ws.work_start, ws.work_end) if ws else (f"{settings.WORK_START_HOUR:02d}:00", f"{settings.WORK_END_HOUR:02d}:00")


def middle(start: str, end: str) -> str:
    return _hhmm((_minutes(start) + _minutes(end)) // 2)


def window(half: Half, start: str, end: str) -> tuple[str, str]:
    """The (from, to) of one half, "HH:MM"."""
    mid = middle(start, end)
    return (start, mid) if half == "first" else (mid, end)


def clock12(hhmm: str) -> str:
    h = int(hhmm[:2])
    return f"{h % 12 or 12}:{hhmm[3:5]} {'AM' if h < 12 else 'PM'}"


def times_text(half: Half, start: str, end: str) -> str:
    """"10:00 AM - 1:30 PM"."""
    a, b = window(half, start, end)
    return f"{clock12(a)} - {clock12(b)}"


def name(half: Half, start: str, end: str) -> str:
    """"First half (10:00 AM - 1:30 PM)"."""
    return f"{'First' if half == 'first' else 'Second'} half ({times_text(half, start, end)})"


def default_half(moment: datetime, ws: Workspace | None) -> Half:
    """A half day set without saying which half: from the middle of the working day on, they joined for the second half."""
    start, end = hours_of(ws)
    local = moment.astimezone(tz())
    return "second" if local.hour * 60 + local.minute >= _minutes(middle(start, end)) else "first"


def off_window_utc(half: Half, day: date, ws: Workspace | None) -> tuple[datetime, datetime]:
    """The UTC span of one half on a local day."""
    a, b = window(half, *hours_of(ws))
    at = lambda hhmm: datetime.combine(day, time(int(hhmm[:2]), int(hhmm[3:5])), tzinfo=tz()).astimezone(timezone.utc)  # noqa: E731
    return at(a), at(b)
