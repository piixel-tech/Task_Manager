"""Keeping answers small: pages of 20 (50 at most), short text, times in the workspace timezone."""
import json
import re
from datetime import date, datetime, timedelta
from typing import Annotated, Any

from pydantic import Field

from app.core.config import settings
from app.core.timeutil import tz
from app.mcp_server.call import Refused

DEFAULT = 20
MOST = 50
Limit = Annotated[int, Field(ge=1, le=MOST, description="How many items to return")]
Offset = Annotated[int, Field(ge=0, description="Skip this many items (use next_offset from the last answer)")]
_MOMENT = re.compile(r"^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$")


def page(rows: list, limit: int, offset: int) -> dict:
    chunk = rows[offset : offset + limit]
    more = offset + len(chunk) < len(rows)
    return {"total": len(rows), "offset": offset, "next_offset": offset + len(chunk) if more else None, "items": chunk}


def cut(text: str | None, length: int = 300) -> str:
    text = (text or "").strip()
    return text if len(text) <= length else text[: length - 1].rstrip() + "…"


def name_of(person: dict | None) -> str | None:
    """Only the name of a person: never their email, phone or anything else."""
    return person.get("name") if person else None


def pick(row: dict, *keys: str) -> dict:
    return {k: row.get(k) for k in keys}


def a_date(value: str | None, what: str) -> date | None:
    if not value:
        return None
    try:
        return date.fromisoformat(value)
    except ValueError:
        raise Refused(422, f"{what} must be a date like 2026-12-31")


def a_range(date_from: str, date_to: str, most_days: int = 92) -> tuple[date, date]:
    start, end = a_date(date_from, "date_from"), a_date(date_to, "date_to")
    if start is None or end is None:
        raise Refused(422, "Give both date_from and date_to")
    if end < start or end - start > timedelta(days=most_days):
        raise Refused(422, f"date_to must be on or after date_from, at most {most_days} days later")
    return start, end


def _local(value: Any) -> Any:
    if isinstance(value, dict):
        return {k: _local(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_local(v) for v in value]
    if isinstance(value, str) and _MOMENT.match(value):
        return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(tz()).isoformat(timespec="seconds")
    return value


def answer(data: dict) -> str:
    """Compact JSON, with every moment written in the workspace timezone."""
    return json.dumps({"timezone": settings.TIMEZONE, **_local(data)}, ensure_ascii=False, separators=(",", ":"), default=str)
