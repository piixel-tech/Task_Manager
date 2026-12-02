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


def _login(r: DailyStatus) -> datetime:
    return as_utc(r.first_set_at or r.set_at)


def _login_of(r: DailyStatus) -> datetime | None:
    """The login time of a day; an Absent day has none (the record was made by the system, not by the person)."""
    return None if r.status == "absent" else _login(r)


async def status_outs(records: list[DailyStatus], viewer: User) -> list[StatusOut]:
    """Records as the API returns them: with the login time, the half, and "edited by admin" (the full log for admins only)."""
    start = await att.work_start()
    editors = {e.by for r in records for e in r.edits}
    people = await load_users(list(editors)) if editors else {}
    name = lambda uid: people[uid].name if uid in people else "An admin"  # noqa: E731
    out = []
    for r in records:
        last = r.edits[-1] if r.edits else None
        out.append(
            StatusOut(
                user_id=r.user_id, date=r.date, status=r.status, set_at=r.set_at, login_at=_login_of(r), half=r.half,
                late_minutes=att.late_by(r.status, _login_of(r), start) if viewer.role == "admin" else None,  # admins only
                present_from=r.present_from, present_to=r.present_to, present_minutes=r.present_minutes,
                edited=last is not None, edited_by_name=name(last.by) if last else None, edited_at=last.at if last else None,
                edit_note=last.note if last else None,
                edits=[StatusEditOut(by_name=name(e.by), **e.model_dump(exclude={"by"})) for e in r.edits] if viewer.role == "admin" else [],
            )
        )
    return out


async def with_approved_leave(outs: list[StatusOut], user_ids: list[PydanticObjectId], start: date, end: date) -> list[StatusOut]:
    """Add a "leave" day for every working day covered by approved full-day leave that has no stored status yet, so the calendar shows it
    as an approved holiday at once (also for dates still to come). Weekly offs and holidays stay as they are."""
    if not user_ids:
        return outs
    reqs = await LeaveRequest.find(
        {"user_id": {"$in": user_ids}, "type": "leave", "duration": "full", "status": "approved", "deleted_at": None,
         "start_date": {"$lte": end.isoformat()}, "end_date": {"$gte": start.isoformat()}}
    ).to_list()
    if not reqs:
        return outs
    have = {(o.user_id, o.date) for o in outs}
    off = att.OffDays(await Workspace.find_one())
    companies = {u.id: u.company_id for u in await User.find({"_id": {"$in": list({r.user_id for r in reqs})}}).to_list()}
    extra: list[StatusOut] = []
    for r in reqs:
        day, last = max(date.fromisoformat(r.start_date), start), min(date.fromisoformat(r.end_date), end)
        while day <= last:
            iso = day.isoformat()
            if (r.user_id, iso) not in have and off.why(day, companies.get(r.user_id)) is None:
                have.add((r.user_id, iso))
                extra.append(StatusOut(user_id=r.user_id, date=iso, status="leave", set_at=r.decided_at or r.created_at, approved_leave=True))
            day += timedelta(days=1)
    return sorted(outs + extra, key=lambda o: o.date)


LOCKED_MESSAGE = "Your attendance has already been submitted. Please contact your administrator if you need to make any changes."


def is_locked(record: DailyStatus | None) -> bool:
    """Once the day's attendance has been submitted (by the person, or corrected by an admin) the person can't change it any more.
    Only the Absent a day starts with, before anything is chosen, is still open."""
    return record is not None and not att.is_default_absent(record)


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
    today = today_local().isoformat()
    record = await DailyStatus.find_one(DailyStatus.user_id == user.id, DailyStatus.date == today)
    if record is not None and att.is_default_absent(record):  # Absent by default = nothing chosen yet, so the popup still asks
        return MyToday(date=today, status=None, restriction=await restriction_for(user.id, today, None))
    return MyToday(
        locked=is_locked(record),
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
    record = await DailyStatus.find_one(DailyStatus.user_id == user.id, DailyStatus.date == today)
    if is_locked(record):  # submitted already: no edit, update or second submission (the buttons are only a courtesy)
        raise HTTPException(status.HTTP_409_CONFLICT, LOCKED_MESSAGE)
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
        half = body.half or halves.default_half(now, await Workspace.find_one())
        if half == "second" and record.status != "half_day":
            record.first_set_at = now  # they joined after lunch: this is their login
    if body.status not in ("wfh", "half_day"):
        record.present_from = record.present_to = None  # a slot only belongs to WFH / half day
        record.present_minutes = 0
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
    record = await DailyStatus.find_one(DailyStatus.user_id == user.id, DailyStatus.date == today)
    if is_locked(record):
        raise HTTPException(status.HTTP_409_CONFLICT, LOCKED_MESSAGE)
    rule = await restriction_for(user.id, today, record)
    default_absent = record is not None and att.is_default_absent(record)
    if rule is None:
        raise HTTPException(status.HTTP_409_CONFLICT, "Choose Half day or Work from home first, or mark yourself Present for the whole day.")
    if not rule.allow_slot:
        raise HTTPException(status.HTTP_409_CONFLICT, rule.message)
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
    before_login = None if created else _login_of(record)  # an auto-made Absent day has no login to keep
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
        half = body.half or (None if created else record.half) or halves.default_half(new_login, await Workspace.find_one())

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
            entry.from_status, entry.from_login_at, entry.from_half = record.status, _login_of(record), record.half
    if not created:
        record.status, record.half, record.first_set_at, record.set_at = body.status, half, new_login, now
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
    leave_ids = {r.user_id for r in await LeaveRequest.find({"type": "leave", "status": "approved", "deleted_at": None, "start_date": {"$lte": day}, "end_date": {"$gte": day}}).to_list()}

    def note(u: User) -> str | None:
        if u.role != "employee" or u.id in by_user:
            return None
        return off.why(date.fromisoformat(day), u.company_id) or ("Approved leave" if u.id in leave_ids else None)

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
            login_at=_login_of(by_user[u.id]) if u.id in by_user else None,
            late_minutes=att.late_by(by_user[u.id].status, _login_of(by_user[u.id]), start) if u.id in by_user and user.role == "admin" else None,  # admins only
            note=note(u),
            half=by_user[u.id].half if u.id in by_user else None,
            present_from=by_user[u.id].present_from if u.id in by_user else None,
            present_to=by_user[u.id].present_to if u.id in by_user else None,
            present_minutes=by_user[u.id].present_minutes if u.id in by_user else 0,
            edited=bool(by_user[u.id].edits) if u.id in by_user else False,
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
    return await with_approved_leave(await status_outs(records, user), await _employee_ids(), start, end)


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
    return await with_approved_leave(await status_outs(records, user), [user_id], start, end)
