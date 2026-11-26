from app.core.timeutil import today_local
from app.models.daily_status import DailyStatus

TODAY = None


def today() -> str:
    return today_local().isoformat()


async def test_requires_login(client):
    assert (await client.get("/daily-status/me/today")).status_code == 401


async def test_status_is_null_until_set(client, alice):
    r = await client.get("/daily-status/me/today", headers=alice.headers)
    assert r.status_code == 200
    assert r.json()["status"] is None
    assert r.json()["date"] == today()


async def test_set_then_change_same_day_keeps_one_record(client, alice):
    r = await client.put("/daily-status/today", json={"status": "present"}, headers=alice.headers)
    assert r.status_code == 200 and r.json()["status"] == "present"

    r = await client.put("/daily-status/today", json={"status": "wfh"}, headers=alice.headers)
    assert r.json()["status"] == "wfh"

    assert (await client.get("/daily-status/me/today", headers=alice.headers)).json()["status"] == "wfh"
    assert await DailyStatus.find(DailyStatus.user_id == alice.user.id).count() == 1


async def test_invalid_status_rejected(client, alice):
    r = await client.put("/daily-status/today", json={"status": "napping"}, headers=alice.headers)
    assert r.status_code == 422


async def test_every_status_value_accepted(client, alice):
    for value in ["present", "wfh", "half_day", "leave"]:
        r = await client.put("/daily-status/today", json={"status": value}, headers=alice.headers)
        assert r.status_code == 200, value


async def test_clients_cannot_set_status(client, client_user):
    r = await client.put("/daily-status/today", json={"status": "present"}, headers=client_user.headers)
    assert r.status_code == 403


async def test_overview_lists_all_staff_with_null_for_unset(client, admin, alice, bob, client_user):
    await client.put("/daily-status/today", json={"status": "present"}, headers=alice.headers)
    await client.put("/daily-status/today", json={"status": "leave"}, headers=bob.headers)

    r = await client.get("/daily-status", headers=admin.headers)
    assert r.status_code == 200
    rows = {row["user_id"]: row for row in r.json()}
    assert set(rows) == {admin.id, alice.id, bob.id}  # clients are not part of the team
    assert rows[alice.id]["status"] == "present"
    assert rows[bob.id]["status"] == "leave"
    assert rows[admin.id]["status"] is None
    assert "password_hash" not in r.text


async def test_overview_hides_inactive_users(client, admin, alice, bob):
    bob.user.is_active = False
    await bob.user.save()
    ids = {row["user_id"] for row in (await client.get("/daily-status", headers=admin.headers)).json()}
    assert bob.id not in ids


async def test_overview_is_closed_to_clients(client, client_user):
    assert (await client.get("/daily-status", headers=client_user.headers)).status_code == 403


async def test_overview_bad_date(client, alice):
    r = await client.get("/daily-status?date=not-a-date", headers=alice.headers)
    assert r.status_code == 422


async def test_user_range_for_calendar(client, alice, bob):
    await DailyStatus(user_id=alice.user.id, date="2026-10-01", status="present").insert()
    await DailyStatus(user_id=alice.user.id, date="2026-10-15", status="leave").insert()
    await DailyStatus(user_id=alice.user.id, date="2026-11-02", status="wfh").insert()
    await DailyStatus(user_id=bob.user.id, date="2026-10-15", status="present").insert()

    r = await client.get(
        f"/daily-status/users/{alice.id}?from=2026-10-01&to=2026-10-31", headers=bob.headers
    )
    assert r.status_code == 200
    assert [(s["date"], s["status"]) for s in r.json()] == [("2026-10-01", "present"), ("2026-10-15", "leave")]


async def test_user_range_validation(client, alice):
    bad = await client.get(f"/daily-status/users/{alice.id}?from=2026-10-31&to=2026-10-01", headers=alice.headers)
    assert bad.status_code == 422
    too_long = await client.get(f"/daily-status/users/{alice.id}?from=2026-01-01&to=2026-12-31", headers=alice.headers)
    assert too_long.status_code == 422


# --- Half days: which half, and the login time --------------------------------------------------------------------------
async def test_a_half_day_records_which_half(client, alice):
    r = await client.put("/daily-status/today", json={"status": "half_day", "half": "first"}, headers=alice.headers)
    assert r.status_code == 200 and r.json()["half"] == "first"
    assert (await client.get("/daily-status/me/today", headers=alice.headers)).json()["half"] == "first"
    r = await client.put("/daily-status/today", json={"status": "wfh"}, headers=alice.headers)
    assert r.json()["half"] is None  # only a half day has a half
    assert (await client.put("/daily-status/today", json={"status": "half_day", "half": "third"}, headers=alice.headers)).status_code == 422


async def test_joining_after_lunch_makes_the_set_time_the_login(client, alice):
    from datetime import datetime, timedelta, timezone

    early = datetime.now(timezone.utc) - timedelta(hours=5)
    await client.put("/daily-status/today", json={"status": "present"}, headers=alice.headers)
    await DailyStatus.find({"user_id": alice.user.id}).update({"$set": {"first_set_at": early}})
    r = await client.put("/daily-status/today", json={"status": "half_day", "half": "second"}, headers=alice.headers)
    assert r.json()["half"] == "second"
    assert datetime.fromisoformat(r.json()["login_at"].replace("Z", "+00:00")) > early + timedelta(hours=4)  # now, not this morning

    r = await client.put("/daily-status/today", json={"status": "wfh"}, headers=alice.headers)  # on to WFH: login stays
    assert r.json()["login_at"]


# --- Admin edits ----------------------------------------------------------------------------------------------------
def edit_url(person, day=None):
    return f"/daily-status/users/{person.id}/{day or today()}"


async def test_only_an_admin_can_edit_a_day(client, alice, bob, admin):
    body = {"status": "present", "login_time": "09:15"}
    assert (await client.put(edit_url(alice), json=body, headers=alice.headers)).status_code == 403  # not even their own
    assert (await client.put(edit_url(alice), json=body, headers=bob.headers)).status_code == 403
    assert (await client.put(edit_url(alice), json=body, headers=admin.headers)).status_code == 200


async def test_an_admin_edit_sets_status_and_time_and_marks_the_day(client, alice, admin):
    await client.put("/daily-status/today", json={"status": "present"}, headers=alice.headers)
    original = (await client.get("/daily-status/me/today", headers=alice.headers)).json()

    r = await client.put(edit_url(alice), json={"status": "half_day", "login_time": "14:05", "note": "Joined after lunch"}, headers=admin.headers)
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["status"] == "half_day" and out["half"] == "second"  # worked out from the time
    assert out["edited"] is True and out["edited_by_name"] == "Ada Admin" and out["edit_note"] == "Joined after lunch"

    # everyone who sees the day sees it is edited; only admins get the log with the original
    seen = (await client.get(f"/daily-status/users/{alice.id}?from={today()}&to={today()}", headers=alice.headers)).json()[0]
    assert seen["edited"] is True and seen["edits"] == []
    log = (await client.get(f"/daily-status/users/{alice.id}?from={today()}&to={today()}", headers=admin.headers)).json()[0]["edits"]
    assert len(log) == 1 and log[0]["from_status"] == "present" and log[0]["to_status"] == "half_day" and log[0]["from_login_at"]
    assert (await client.get("/daily-status/me/today", headers=alice.headers)).json()["status"] == "half_day" and original["status"] == "present"

    # the person is told
    from app.models import Notification

    notes = await Notification.find(Notification.type == "status_edited").to_list()
    assert [n.user_id for n in notes] == [alice.user.id] and "14:05" in notes[0].body


async def test_an_admin_can_fill_in_a_past_day_but_not_a_future_one(client, alice, admin):
    from datetime import timedelta

    past = (today_local() - timedelta(days=3)).isoformat()
    r = await client.put(edit_url(alice, past), json={"status": "present", "login_time": "09:40"}, headers=admin.headers)
    assert r.status_code == 200 and r.json()["edits"][0]["from_status"] is None  # created by the admin
    record = await DailyStatus.find_one(DailyStatus.user_id == alice.user.id, DailyStatus.date == past)
    assert record is not None and record.first_set_at is not None
    future = (today_local() + timedelta(days=2)).isoformat()
    assert (await client.put(edit_url(alice, future), json={"status": "present"}, headers=admin.headers)).status_code == 422
    assert (await client.put(edit_url(alice, past), json={"status": "present", "login_time": "9am"}, headers=admin.headers)).status_code == 422
    assert (await client.put(f"/daily-status/users/{admin.id}/{past}", json={"status": "leave"}, headers=admin.headers)).status_code == 404  # an admin has no daily status


# --- Present never overwrites WFH / leave / half day; the remaining hours are marked as a slot -----------------------
async def _approved(person, admin, **over):
    from app.models import LeaveRequest

    data = dict(user_id=person.user.id, company_id=person.user.company_id, type="leave", start_date=today(), end_date=today(), duration="full", reason="x", admin_id=admin.user.id, status="approved")
    data.update(over)
    return await LeaveRequest(**data).insert()


async def test_present_does_not_overwrite_wfh_leave_or_half_day(client, alice):
    for chosen in ("wfh", "half_day", "leave"):
        await client.put("/daily-status/today", json={"status": chosen}, headers=alice.headers)
        r = await client.put("/daily-status/today", json={"status": "present"}, headers=alice.headers)
        assert r.status_code == 409, chosen
        assert (await client.get("/daily-status/me/today", headers=alice.headers)).json()["status"] == chosen  # unchanged
    assert (await client.get("/daily-status/me/today", headers=alice.headers)).json()["restriction"]["allow_slot"] is False  # leave


async def test_remaining_hours_are_recorded_beside_the_half_day_and_the_hours_worked_out(client, alice, admin):
    await client.put("/daily-status/today", json={"status": "half_day", "half": "first"}, headers=alice.headers)
    assert (await client.put("/daily-status/today/present-slot", json={"from_time": "14:00", "to_time": "18:30"}, headers=alice.headers)).status_code == 200
    me = (await client.get("/daily-status/me/today", headers=alice.headers)).json()
    assert me["status"] == "half_day" and me["present_from"] == "14:00" and me["present_to"] == "18:30" and me["present_minutes"] == 270
    assert me["restriction"]["off_half"] == "second"  # they worked the first half, the rest is the leave
    row = next(x for x in (await client.get("/daily-status", headers=admin.headers)).json() if x["user_id"] == alice.id)
    assert row["status"] == "half_day" and row["present_minutes"] == 270
    team = (await client.get(f"/daily-status/team?from={today()}&to={today()}", headers=admin.headers)).json()
    assert team[0]["present_from"] == "14:00"


async def test_a_slot_needs_sensible_times_and_a_status_to_sit_beside(client, alice):
    assert (await client.put("/daily-status/today/present-slot", json={"from_time": "10:00", "to_time": "12:00"}, headers=alice.headers)).status_code == 409  # nothing set
    await client.put("/daily-status/today", json={"status": "wfh"}, headers=alice.headers)
    assert (await client.put("/daily-status/today/present-slot", json={"from_time": "12:00", "to_time": "10:00"}, headers=alice.headers)).status_code == 422
    assert (await client.put("/daily-status/today/present-slot", json={"from_time": "10:00", "to_time": "12:00"}, headers=alice.headers)).status_code == 200
    await client.put("/daily-status/today", json={"status": "leave"}, headers=alice.headers)  # changing the status drops the slot
    assert (await client.get("/daily-status/me/today", headers=alice.headers)).json()["present_minutes"] == 0
    assert (await client.put("/daily-status/today/present-slot", json={"from_time": "10:00", "to_time": "12:00"}, headers=alice.headers)).status_code == 409  # leave: no slot


async def test_an_approved_request_blocks_present_and_a_half_day_one_allows_the_remaining_hours(client, alice, admin):
    req = await _approved(alice, admin)  # a full day of leave
    me = (await client.get("/daily-status/me/today", headers=alice.headers)).json()
    assert me["status"] is None and me["restriction"]["kind"] == "leave" and me["restriction"]["source"] == "request"
    assert (await client.put("/daily-status/today", json={"status": "present"}, headers=alice.headers)).status_code == 409
    assert (await client.put("/daily-status/today/present-slot", json={"from_time": "10:00", "to_time": "12:00"}, headers=alice.headers)).status_code == 409
    await req.delete()

    await _approved(alice, admin, duration="first_half")  # leave in the morning
    assert (await client.put("/daily-status/today", json={"status": "present"}, headers=alice.headers)).status_code == 409
    assert (await client.put("/daily-status/today/present-slot", json={"from_time": "14:00", "to_time": "18:00"}, headers=alice.headers)).status_code == 200
    me = (await client.get("/daily-status/me/today", headers=alice.headers)).json()
    assert me["status"] == "half_day" and me["half"] == "second" and me["present_minutes"] == 240


# --- Admins have no status; lateness against the start time; Absent; the month summary ------------------------------------------------
from datetime import datetime, timedelta, timezone  # noqa: E402

from app.core.timeutil import tz  # noqa: E402
from app.models import LeaveRequest, Workspace  # noqa: E402
from app.services.attendance import fill_absent  # noqa: E402
from app.services.workspace import get_workspace  # noqa: E402


def local(day: str, hh: int, mm: int = 0) -> datetime:
    return datetime.fromisoformat(f"{day}T{hh:02d}:{mm:02d}:00").replace(tzinfo=tz()).astimezone(timezone.utc)


async def test_an_admin_has_no_daily_status(client, admin, alice):
    assert (await client.put("/daily-status/today", json={"status": "present"}, headers=admin.headers)).status_code == 403
    rows = (await client.get("/daily-status?attendance=true", headers=admin.headers)).json()
    assert admin.user.id.__str__() not in [r["user_id"] for r in rows] and alice.user.id.__str__() in [r["user_id"] for r in rows]
    everyone = (await client.get("/daily-status", headers=admin.headers)).json()
    assert admin.user.id.__str__() in [r["user_id"] for r in everyone]  # the meeting picker still lists admins
    assert (await client.get(f"/daily-status/month-summary?month={today()[:7]}", headers=alice.headers)).status_code == 403


async def test_login_is_compared_with_the_workspace_start_time(client, alice, admin):
    ws = await get_workspace()
    ws.work_start = "09:30"
    await ws.save()
    day = (today_local() - timedelta(days=1)).isoformat()
    await DailyStatus(user_id=alice.user.id, date=day, status="present", set_at=local(day, 9, 45), first_set_at=local(day, 9, 45)).insert()
    rows = (await client.get(f"/daily-status/team?from={day}&to={day}", headers=admin.headers)).json()
    assert next(r for r in rows if r["user_id"] == str(alice.user.id))["late_minutes"] == 15
    await DailyStatus.find(DailyStatus.user_id == alice.user.id).update({"$set": {"first_set_at": local(day, 9, 5)}})
    rows = (await client.get(f"/daily-status?date={day}", headers=admin.headers)).json()
    assert next(r for r in rows if r["user_id"] == str(alice.user.id))["late_minutes"] == -25  # 25 min early
    ws.work_start = "09:00"
    await ws.save()


async def test_a_working_day_with_nothing_set_becomes_absent_when_it_ends(client, make_user, admin):
    person = await make_user("employee", "Dana Late", created_at=local((today_local() - timedelta(days=12)).isoformat(), 8))
    ws = await get_workspace()
    off = set(ws.weekly_off)
    days = [today_local() - timedelta(days=n) for n in range(1, 8)]
    workdays = [d for d in days if d.weekday() not in off]
    kept, leave_day = workdays[0], workdays[1]
    await DailyStatus(user_id=person.user.id, date=kept.isoformat(), status="wfh", set_at=local(kept.isoformat(), 10), first_set_at=local(kept.isoformat(), 10)).insert()
    await LeaveRequest(user_id=person.user.id, company_id=person.user.company_id, type="leave", start_date=leave_day.isoformat(), end_date=leave_day.isoformat(), duration="full", reason="x", admin_id=admin.user.id, status="approved").insert()

    await fill_absent(days[-1], today_local())
    await fill_absent(days[-1], today_local())  # again: nothing is made twice
    records = {r.date: r.status for r in await DailyStatus.find(DailyStatus.user_id == person.user.id).to_list()}
    assert records[kept.isoformat()] == "wfh"  # what the person set is never overwritten
    assert leave_day.isoformat() not in records  # approved leave is never Absent
    if today_local().weekday() in off:
        assert today() not in records  # a weekly off is never Absent
    else:
        assert records[today()] == "absent"  # a working day starts Absent
    for d in days:
        if d.weekday() in off:
            assert d.isoformat() not in records  # weekly off
        elif d not in (kept, leave_day):
            assert records[d.isoformat()] == "absent"
    # an admin can still edit an absent day
    gone = next(d for d in workdays if records.get(d.isoformat()) == "absent").isoformat()
    r = await client.put(edit_url(person, gone), json={"status": "present", "login_time": "09:10"}, headers=admin.headers)
    assert r.status_code == 200 and r.json()["status"] == "present" and r.json()["edits"][0]["from_status"] == "absent"
    # the report counts it
    summary = (await client.get(f"/daily-status/month-summary?month={today()[:7]}", headers=admin.headers)).json()
    row = next(p for p in summary["people"] if p["user_id"] == str(person.user.id))
    assert row["absent"] >= 0 and row["present"] >= 1 and row["wfh"] == 1
    assert (await client.get(f"/daily-status/month.pdf?month={today()[:7]}", headers=admin.headers)).headers["content-type"] == "application/pdf"


async def test_a_working_day_starts_absent_until_the_person_sets_it(client, make_user, admin):
    person = await make_user("employee", "Early Bird", created_at=local((today_local() - timedelta(days=3)).isoformat(), 8))
    if today_local().weekday() in set((await get_workspace()).weekly_off):
        return  # nothing to check on a weekly off
    # the day starts Absent for the employee, never for an admin
    rows = (await client.get(f"/daily-status?date={today()}&attendance=true", headers=admin.headers)).json()
    mine = next(r for r in rows if r["user_id"] == str(person.user.id))
    assert mine["status"] == "absent" and mine["login_at"] is None and mine["late_minutes"] is None
    assert str(admin.user.id) not in {r["user_id"] for r in rows}
    # ...but the login popup still asks (Absent by default is not a choice)
    assert (await client.get("/daily-status/me/today", headers=person.headers)).json()["status"] is None
    # setting a status changes the day and records the login time
    r = await client.put("/daily-status/today", json={"status": "present"}, headers=person.headers)
    assert r.status_code == 200 and r.json()["status"] == "present" and r.json()["login_at"] is not None
    first_login = r.json()["login_at"]
    r = await client.put("/daily-status/today", json={"status": "wfh"}, headers=person.headers)
    assert r.json()["status"] == "wfh" and r.json()["login_at"] == first_login  # the login stays the first time they set it
    assert await DailyStatus.find(DailyStatus.user_id == person.user.id, DailyStatus.date == today()).count() == 1
    rows = (await client.get(f"/daily-status?date={today()}&attendance=true", headers=admin.headers)).json()
    assert next(r for r in rows if r["user_id"] == str(person.user.id))["status"] == "wfh"


def test_late_and_early_are_hours_and_minutes():
    from app.services.attendance import late_text

    assert late_text(148) == "2h 28m late"
    assert late_text(45) == "45m late"
    assert late_text(-60) == "1h early"
    assert late_text(-25) == "25m early"
    assert late_text(0) == "On time"
