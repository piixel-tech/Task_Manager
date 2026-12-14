from datetime import date, datetime, time, timedelta, timezone

from beanie import PydanticObjectId
from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from pymongo.errors import DuplicateKeyError

from app.core.deps import get_current_user
from app.core.permissions import require
from app.core.config import settings
from app.core.timeutil import as_utc, today_local, tz
from app.models import User, Workspace
from app.models.daily_status import DailyStatus, StatusEdit
from app.models.leave_request import LeaveRequest
from app.models.project import Subfolder
from app.schemas.calendar import AuditRow, MyToday, PresentSlot, Restriction, StatusEditBody, StatusEditOut, StatusOut, StatusSet, TodayRow, slot_minutes
from app.services import attendance as att
from app.services import halves
from app.services import hours
from app.services.attendance_summary import MonthSummary, month_summary, render_month_pdf
from app.services.notify import notify
from app.services.storage import Storage, get_storage
from app.services.workspace import get_workspace
from app.services.projects import client_team_ids, load_users, unique
from app.services.ws_manager import manager

router = APIRouter(prefix="/daily-status", tags=["daily-status"])


def _parse_date(value: str | None) -> str:
    if value is None:
        return today_local().isoformat()
    try:
        return date.fromisoformat(value).isoformat()
    except ValueError:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "date must be YYYY-MM-DD")


async def _employee_ids() -> list[PydanticObjectId]:
    return [u.id for u in await att.employees()]


async def _staff_ids() -> list[PydanticObjectId]:
    staff = await User.find({"role": {"$in": ["admin", "employee"]}, "is_active": True}).to_list()
    return [u.id for u in staff]


STATUS_WORD = {"present": "Present", "wfh": "Work from home", "half_day": "Half day", "leave": "On leave", "absent": "Absent"}


async def status_outs(records: list[DailyStatus], viewer: User) -> list[StatusOut]:
    """Records as the API returns them: with the login time, the half, and "edited by admin" (the full log for admins only)."""
    start = await att.work_start()
    editors = {e.by for r in records for e in r.edits}
    people = await load_users([*editors, *(r.user_id for r in records)])
    ws = await Workspace.find_one()
    name = lambda uid: people[uid].name if uid in people else "An admin"  # noqa: E731
    out = []
    for r in records:
        last = r.edits[-1] if r.edits else None
        work_start, work_end = hours.of(people.get(r.user_id), date.fromisoformat(r.date), ws)
        out.append(
            StatusOut(
                user_id=r.user_id, date=r.date, status=r.status, set_at=r.set_at, login_at=att.login_of(r), half=r.half,
                approved_leave=r.source == "request" and r.status == "leave", locked=is_locked(r), work_start=work_start, work_end=work_end,
                late_minutes=att.late_by(r.status, att.login_of(r), start) if viewer.role == "admin" else None,  # admins only
                present_from=r.present_from, present_to=r.present_to, present_minutes=r.present_minutes,
                edited=last is not None, edited_by_name=name(last.by) if last else None, edited_at=last.at if last else None,
                edit_note=last.note if last else None,
                edits=[StatusEditOut(by_name=name(e.by), **e.model_dump(exclude={"by"})) for e in r.edits] if viewer.role == "admin" else [],
            )
        )
    return out


LOCKED_MESSAGE = "Your attendance has already been submitted. Please contact your administrator if you need to make any changes."
ON_LEAVE_MESSAGE = "You have approved leave today, so your status is Leave and can't be changed."


def is_locked(record: DailyStatus | None) -> bool:
    """Once the day's attendance has been submitted (by the person, or corrected by an admin) the person can't change it any more.
    Still open: the Absent a day starts with, and the WFH / half day an approved request set. Approved full-day leave is closed."""
    if record is None or att.is_default_absent(record):
        return False
    return record.status == "leave" if record.source == "request" else True


def locked_message(record: DailyStatus) -> str:
    return ON_LEAVE_MESSAGE if record.source == "request" else LOCKED_MESSAGE


def _taken_over(record: DailyStatus, login: datetime) -> None:
    """The person is setting a day an approved request had set: from now on it is theirs."""
    record.first_set_at = record.first_set_at or login
    record.source = record.request_id = None


WHY = {"wfh": "work from home", "half_day": "a half day", "leave": "leave"}


async def _approved_request(user_id: PydanticObjectId, day: str) -> LeaveRequest | None:
    """The approved leave / WFH request that covers this day (a full day first: it is the stricter one)."""
    found = await LeaveRequest.find(
        {"user_id": user_id, "status": "approved", "deleted_at": None, "start_date": {"$lte": day}, "end_date": {"$gte": day}}
    ).to_list()
    return sorted(found, key=lambda r: r.duration != "full")[0] if found else None


async def restriction_for(user_id: PydanticObjectId, day: str, record: DailyStatus | None) -> Restriction | None:
    """Is the whole day already WFH / leave / half day (chosen on the day, or an approved request)? If so "Present" must not
    overwrite it. Only a half day or WFH can be followed by "present for the remaining hours"; a full day of leave cannot."""
    if record is not None and att.is_default_absent(record):
        record = None
    if record is not None and record.status in WHY:
        off = {"first": "second", "second": "first"}.get(record.half or "") if record.status == "half_day" else None
        allow = record.status != "leave"
        msg = f"You are on {WHY[record.status]} today, so you can't mark the whole day Present."
        return Restriction(kind=record.status, source="status", off_half=off, allow_slot=allow, message=msg + (" You can mark the remaining hours instead." if allow else ""))
    if record is not None:  # already Present: nothing to protect
        return None
    req = await _approved_request(user_id, day)
    if req is None:
        return None
    if req.type == "leave":
        if req.duration == "full":
            return Restriction(kind="leave", source="request", allow_slot=False, message="You have approved leave today, so you can't mark yourself Present.")
        return Restriction(
            kind="half_day", source="request", off_half=req.duration.removesuffix("_half"), allow_slot=True,
            message="You have approved half-day leave today, so you can't mark the whole day Present. You can mark the remaining hours instead.",
        )
    off = None if req.duration == "full" else req.duration.removesuffix("_half")
    return Restriction(
        kind="wfh", source="request", off_half=off, allow_slot=True,
        message="You have approved work from home today, so you can't mark the whole day Present. You can mark the hours you are in instead.",
    )


@router.get("/me/today", response_model=MyToday)
async def my_today(user: User = Depends(get_current_user)) -> MyToday:
    """Drives the first-login-of-the-day popup: status is null until it is set."""
    day = today_local()
    today = day.isoformat()
    if user.role == "employee":
        await att.apply_requests(day, day, [user.id])  # an approved day is already answered
    record = await DailyStatus.find_one(DailyStatus.user_id == user.id, DailyStatus.date == today)
    work_start, work_end = hours.of(user, day, await Workspace.find_one())
    if record is not None and att.is_default_absent(record):  # Absent by default = nothing chosen yet, so the popup still asks
        return MyToday(date=today, status=None, restriction=await restriction_for(user.id, today, None), work_start=work_start, work_end=work_end)
    return MyToday(
        locked=is_locked(record), from_request=record is not None and record.source == "request", work_start=work_start, work_end=work_end,
        date=today, status=record.status if record else None, set_at=record.set_at if record else None, half=record.half if record else None,
        present_from=record.present_from if record else None, present_to=record.present_to if record else None,
        present_minutes=record.present_minutes if record else 0, restriction=await restriction_for(user.id, today, record),
    )


@router.put("/today", response_model=StatusOut)
async def set_today(body: StatusSet, user: User = Depends(get_current_user)) -> StatusOut:
    """Set or change today's status. Past and future days can't be edited by the person (an admin can, see below).
    A half day records which half: the morning, or the second half after lunch, when the login time is the moment they set it."""
    require(user, "status.set")
    today = today_local().isoformat()
    now = datetime.now(timezone.utc)
    await att.apply_requests(today_local(), today_local(), [user.id])
    record = await DailyStatus.find_one(DailyStatus.user_id == user.id, DailyStatus.date == today)
    if is_locked(record):  # submitted already: no edit, update or second submission (the buttons are only a courtesy)
        raise HTTPException(status.HTTP_409_CONFLICT, locked_message(record))
    if record is not None and att.is_default_absent(record):
        record.first_set_at = now  # the day started Absent: this is the login
    if body.status == "present":  # the whole day Present never overwrites WFH / leave / half day
        blocked = await restriction_for(user.id, today, record)
        if blocked is not None:
            raise HTTPException(status.HTTP_409_CONFLICT, blocked.message)
    if record is None:
        record = DailyStatus(user_id=user.id, date=today, status=body.status, first_set_at=now)
        try:
            await record.insert()
        except DuplicateKeyError:  # two tabs answered the popup at once: the first answer stands
            raise HTTPException(status.HTTP_409_CONFLICT, LOCKED_MESSAGE)
    half = None
    if body.status == "half_day":
        half = body.half or halves.default_half(now, hours.of(user, today_local(), await Workspace.find_one()))
        if half == "second" and record.status != "half_day":
            record.first_set_at = now  # they joined after lunch: this is their login
    if body.status not in ("wfh", "half_day"):
        record.present_from = record.present_to = None  # a slot only belongs to WFH / half day
        record.present_minutes = 0
    _taken_over(record, now)
    record.status = body.status
    record.half = half
    record.set_at = now
    await record.save()

    # Live update for dashboards/calendars. A status isn't a "notification" for
    # anyone, so this is a plain WebSocket event rather than notify().
    await manager.send_to_users(
        await _staff_ids(),
        "daily_status",
        {"user_id": str(user.id), "date": today, "status": record.status},
    )
    return (await status_outs([record], user))[0]


@router.put("/today/present-slot", response_model=StatusOut)
async def mark_present_slot(body: PresentSlot, user: User = Depends(get_current_user)) -> StatusOut:
    """Present for the remaining hours of a WFH / half day: records the time slot worked (From to To) beside the status, which stays as it
    is. The hours are worked out from the two times. Not allowed on a full day of leave, or when nothing is set to be present around."""
    require(user, "status.set")
    today = today_local().isoformat()
    now = datetime.now(timezone.utc)
    await att.apply_requests(today_local(), today_local(), [user.id])
    record = await DailyStatus.find_one(DailyStatus.user_id == user.id, DailyStatus.date == today)
    if is_locked(record):
        raise HTTPException(status.HTTP_409_CONFLICT, locked_message(record))
    rule = await restriction_for(user.id, today, record)
    default_absent = record is not None and att.is_default_absent(record)
    if rule is None:
        raise HTTPException(status.HTTP_409_CONFLICT, "Choose Half day or Work from home first, or mark yourself Present for the whole day.")
    if not rule.allow_slot:
        raise HTTPException(status.HTTP_409_CONFLICT, rule.message)
    if record is not None and record.source == "request":  # the approved day, with their hours beside it
        _taken_over(record, datetime.combine(date.fromisoformat(today), time(int(body.from_time[:2]), int(body.from_time[3:])), tzinfo=tz()).astimezone(timezone.utc))
    if record is None or default_absent:  # an approved request with nothing chosen yet: the day becomes that status, with the slot beside it
        worked = {"first": "second", "second": "first"}.get(rule.off_half or "") if rule.kind == "half_day" else None
        login = datetime.combine(date.fromisoformat(today), time(int(body.from_time[:2]), int(body.from_time[3:])), tzinfo=tz()).astimezone(timezone.utc)
        if default_absent:
            record.status, record.first_set_at, record.half = rule.kind, login, worked
        else:
            record = DailyStatus(user_id=user.id, date=today, status=rule.kind, first_set_at=login, set_at=now, half=worked)
            try:
                await record.insert()
            except DuplicateKeyError:
                raise HTTPException(status.HTTP_409_CONFLICT, LOCKED_MESSAGE)
    record.present_from, record.present_to = body.from_time, body.to_time
    record.present_minutes = slot_minutes(body.from_time, body.to_time)
    record.set_at = now
    await record.save()
    await manager.send_to_users(await _staff_ids(), "daily_status", {"user_id": str(user.id), "date": today, "status": record.status})
    return (await status_outs([record], user))[0]


@router.put("/users/{user_id}/{day}", response_model=StatusOut)
async def edit_day(user_id: PydanticObjectId, day: str, body: StatusEditBody, admin: User = Depends(get_current_user)) -> StatusOut:
    """Admin: set anyone's status and login time for a day (not a future day), with an optional note. The day is marked
    "edited by admin" for everyone who sees it, the original status and login time are kept in its log, and the person is told."""
    require(admin, "status.edit")
    when = _parse_date(day)
    if when > today_local().isoformat():
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "A day that has not come yet can't be edited")
    person = await User.get(user_id)
    if person is None or person.role != "employee":  # an admin has no daily status
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Person not found")

    now = datetime.now(timezone.utc)
    record = await DailyStatus.find_one(DailyStatus.user_id == user_id, DailyStatus.date == when)
    created = record is None
    if is_locked(record) and not body.note:  # a correction of a submitted day is kept in the audit history with its reason
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Give a reason for correcting a submitted day")
    before_login = None if created else att.login_of(record)  # an auto-made Absent day has no login to keep
    if body.login_time:
        hh, mm = int(body.login_time[:2]), int(body.login_time[3:])
        new_login = datetime.combine(date.fromisoformat(when), time(hh, mm), tzinfo=tz()).astimezone(timezone.utc)
    elif before_login:
        new_login = before_login
    elif when == today_local().isoformat():  # a new day with no time given: now for today, the opening hour for an earlier day
        new_login = now
    else:
        opening = await att.work_start()  # Settings > Workspace, never a fixed hour
        new_login = datetime.combine(date.fromisoformat(when), time(int(opening[:2]), int(opening[3:5])), tzinfo=tz()).astimezone(timezone.utc)
    half = None
    if body.status == "half_day":
        half = body.half or (None if created else record.half) or halves.default_half(new_login, hours.of(person, date.fromisoformat(when), await Workspace.find_one()))

    entry = StatusEdit(
        by=admin.id, at=now, from_status=None if created else record.status, to_status=body.status,
        from_login_at=before_login, to_login_at=new_login, from_half=None if created else record.half, to_half=half, note=body.note,
    )
    if created:
        record = DailyStatus(user_id=user_id, date=when, status=body.status, set_at=now, first_set_at=new_login, half=half, edits=[entry])
        try:
            await record.insert()
        except DuplicateKeyError:  # the person set it at the same moment: edit what they set
            created = False
            record = await DailyStatus.find_one(DailyStatus.user_id == user_id, DailyStatus.date == when)
            entry.from_status, entry.from_login_at, entry.from_half = record.status, att.login_of(record), record.half
    if not created:
        record.status, record.half, record.first_set_at, record.set_at = body.status, half, new_login, now
        record.source = record.request_id = None
        if body.status not in ("wfh", "half_day"):  # the remaining-hours slot only belongs to WFH / half day
            record.present_from = record.present_to = None
            record.present_minutes = 0
        record.edits.append(entry)
        await record.save()

    await manager.send_to_users(await _staff_ids(), "daily_status", {"user_id": str(user_id), "date": when, "status": record.status})
    if person.id != admin.id:
        at = new_login.astimezone(tz()).strftime("%H:%M")
        await notify(
            [person.id], type="status_edited", title=f"{admin.name} edited your attendance for {when}",
            body=f"{STATUS_WORD[body.status]}, login {at}." + (f" {body.note}" if body.note else ""),
            link="/app/calendar", actor_id=admin.id,
        )
    return (await status_outs([record], admin))[0]


@router.get("/audit", response_model=list[AuditRow])
async def correction_history(
    user_id: PydanticObjectId | None = Query(None),
    month: str | None = Query(None, pattern=r"^\d{4}-\d{2}$", description="YYYY-MM"),
    admin: User = Depends(get_current_user),
) -> list[AuditRow]:
    """Admin: every correction made to a submitted day (newest first): who, when, from what to what, and why."""
    require(admin, "status.edit")
    query: dict = {"edits.0": {"$exists": True}}
    if user_id:
        query["user_id"] = user_id
    if month:
        query["date"] = {"$regex": f"^{month}-"}
    records = await DailyStatus.find(query).to_list()
    people = await load_users(unique([r.user_id for r in records] + [e.by for r in records for e in r.edits]))
    name = lambda uid: people[uid].name if uid in people else "Former member"  # noqa: E731
    rows = [
        AuditRow(user_id=r.user_id, user_name=name(r.user_id), date=r.date, from_status=e.from_status, to_status=e.to_status, by=e.by, by_name=name(e.by), at=as_utc(e.at), reason=e.note)
        for r in records
        for e in r.edits
    ]
    return sorted(rows, key=lambda x: x.at, reverse=True)


@router.get("", response_model=list[TodayRow])
async def overview(
    on: str | None = Query(None, alias="date"),
    attendance: bool = Query(False, description="Attendance lists: employees only"),
    user: User = Depends(get_current_user),
) -> list[TodayRow]:
    """Everyone's status for a day (default today): the dashboard's Today overview."""
    require(user, "calendar.view")
    day = _parse_date(on)
    # Everyone for the meeting picker and the calendar; `attendance` leaves the admins out (they have no status).
    roles = ["employee"] if attendance else ["admin", "employee"]
    staff = await User.find({"role": {"$in": roles}, "is_active": True}).sort("+name").to_list()
    await att.fill_absent(date.fromisoformat(day), date.fromisoformat(day))  # a working day starts Absent until the person sets it
    records = await DailyStatus.find(DailyStatus.date == day).to_list()
    by_user = {r.user_id: r for r in records}
    head_ids = {h for s in await Subfolder.find_all().to_list() for h in s.head_ids}
    start = await att.work_start()
    ws = await Workspace.find_one()
    off = att.OffDays(ws)

    def note(u: User) -> str | None:
        if u.role != "employee" or u.id in by_user:
            return None
        return off.why(date.fromisoformat(day), u.company_id)

    worked = {u.id: hours.of(u, date.fromisoformat(day), ws) for u in staff}

    return [
        TodayRow(
            user_id=u.id,
            name=u.name,
            avatar_url=u.avatar_url,
            company_id=u.company_id,
            role=u.role,
            title=u.title,
            status=by_user[u.id].status if u.id in by_user else None,
            set_at=by_user[u.id].set_at if u.id in by_user else None,
            login_at=att.login_of(by_user[u.id]) if u.id in by_user else None,
            late_minutes=att.late_by(by_user[u.id].status, att.login_of(by_user[u.id]), start) if u.id in by_user and user.role == "admin" else None,  # admins only
            note=note(u),
            half=by_user[u.id].half if u.id in by_user else None,
            present_from=by_user[u.id].present_from if u.id in by_user else None,
            present_to=by_user[u.id].present_to if u.id in by_user else None,
            present_minutes=by_user[u.id].present_minutes if u.id in by_user else 0,
            edited=bool(by_user[u.id].edits) if u.id in by_user else False,
            work_start=worked[u.id][0],
            work_end=worked[u.id][1],
            is_head=u.id in head_ids,
        )
        for u in staff
    ]


@router.get("/team", response_model=list[StatusOut])
async def team_range(
    start: date = Query(..., alias="from"),
    end: date = Query(..., alias="to"),
    user: User = Depends(get_current_user),
) -> list[StatusOut]:
    """Everyone's statuses between two dates (inclusive): who is in the office, working from home, on half days or on leave, per day."""
    require(user, "calendar.view")
    if end < start or (end - start).days > 92:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Range must be 0-92 days")
    await att.fill_absent(start, end)
    records = await DailyStatus.find(
        {"user_id": {"$in": await _employee_ids()}, "date": {"$gte": start.isoformat(), "$lte": end.isoformat()}}
    ).sort("+date").to_list()
    return await status_outs(records, user)


@router.get("/month-summary", response_model=MonthSummary)
async def month_summary_view(month: str = Query(..., pattern=r"^20\d\d-(0[1-9]|1[0-2])$"), user: User = Depends(get_current_user)) -> MonthSummary:
    """Admins: one summary per employee for a month (working days, present, WFH, half days, leave, absent, late count, average login)."""
    require(user, "status.edit")
    if month > today_local().strftime("%Y-%m"):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "That month has not started")
    return await month_summary(month)


@router.get("/month.pdf")
async def month_pdf(
    month: str = Query(..., pattern=r"^20\d\d-(0[1-9]|1[0-2])$"), user: User = Depends(get_current_user), storage: Storage = Depends(get_storage)
) -> Response:
    """Admins: everyone's attendance for the month, one row each, with their summary."""
    require(user, "status.edit")
    if month > today_local().strftime("%Y-%m"):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "That month has not started")
    ws = await get_workspace()
    pdf = render_month_pdf(await month_summary(month), ws.name or "Task Manager")
    return Response(pdf, media_type="application/pdf", headers={"Content-Disposition": f'attachment; filename="Team-Attendance-{month}.pdf"'})


@router.get("/users/{user_id}", response_model=list[StatusOut])
async def user_range(
    user_id: PydanticObjectId,
    start: date = Query(..., alias="from"),
    end: date = Query(..., alias="to"),
    user: User = Depends(get_current_user),
) -> list[StatusOut]:
    """One person's statuses between two dates (inclusive), for their calendar."""
    require(user, "calendar.view", target_id=user_id, team_ids=await client_team_ids(user))
    if end < start or (end - start).days > 92:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Range must be 0-92 days")
    await att.fill_absent(start, end, only=user_id)
    records = await DailyStatus.find(
        DailyStatus.user_id == user_id,
        DailyStatus.date >= start.isoformat(),
        DailyStatus.date <= end.isoformat(),
    ).sort("+date").to_list()
    return await status_outs(records, user)
