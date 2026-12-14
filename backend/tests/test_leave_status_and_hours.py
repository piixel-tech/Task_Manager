"""An approved leave / WFH request is the day's status everywhere, and each person has their own working hours."""
from datetime import date, datetime, timedelta
from types import SimpleNamespace

import pytest_asyncio

from app.core.timeutil import today_local, tz
from app.models import Company, DailyStatus, LeaveRequest, Workspace
from app.services.attendance import apply_requests
from app.services.status_reminders import _still_to_ask
from app.services.workspace import get_workspace


def day(offset: int) -> str:
    return (today_local() + timedelta(days=offset)).isoformat()


@pytest_asyncio.fixture
async def team(make_user):
    company = await Company(name="Piixel").insert()
    ws = await get_workspace()
    ws.work_start, ws.work_end, ws.weekly_off, ws.holidays = "10:00", "18:00", [], []  # every day is a working day, whatever today is
    await ws.save()
    return SimpleNamespace(
        eva=await make_user("employee", "Eva Employee", company_id=company.id),
        ada=await make_user("admin", "Ada Admin", company_id=company.id),
        cleo=await make_user("client", "Cleo Client"),
    )


async def request(team, kind="leave", start=None, end=None, duration="full", status="approved") -> LeaveRequest:
    start = start or day(0)
    return await LeaveRequest(
        user_id=team.eva.user.id, company_id=team.eva.user.company_id, type=kind, start_date=start, end_date=end or start,
        duration=duration, reason="x", admin_id=team.ada.user.id, admin_ids=[team.ada.user.id], status=status,
    ).insert()


async def row_for(client, team, on: str) -> dict:
    rows = (await client.get(f"/daily-status?date={on}", headers=team.ada.headers)).json()
    return next(r for r in rows if r["user_id"] == team.eva.id)


async def test_approving_sets_the_days_and_cancelling_takes_them_back(client, team):
    r = await client.post("/leave-requests", json={"type": "wfh", "start_date": day(2), "end_date": day(3), "reason": "x", "admin_id": team.ada.id}, headers=team.eva.headers)
    rid = r.json()["id"]
    assert (await client.post(f"/leave-requests/{rid}/approve", headers=team.ada.headers)).status_code == 200
    # written at once, for days still to come
    assert [x.status for x in await DailyStatus.find({"user_id": team.eva.user.id}).sort("+date").to_list()] == ["wfh", "wfh"]
    assert (await row_for(client, team, day(2)))["status"] == "wfh"
    rows = (await client.get(f"/daily-status/users/{team.eva.id}?from={day(2)}&to={day(3)}", headers=team.eva.headers)).json()
    assert [(x["status"], x["login_at"]) for x in rows] == [("wfh", None), ("wfh", None)]

    assert (await client.post(f"/leave-requests/{rid}/cancel", headers=team.eva.headers)).status_code == 200
    assert await DailyStatus.find({"user_id": team.eva.user.id}).count() == 0
    assert (await row_for(client, team, day(2)))["status"] is None


async def test_full_leave_today_is_answered_closed_and_not_chased(client, team):
    await request(team)
    me = (await client.get("/daily-status/me/today", headers=team.eva.headers)).json()
    assert (me["status"], me["locked"], me["from_request"]) == ("leave", True, True)
    r = await client.put("/daily-status/today", json={"status": "wfh"}, headers=team.eva.headers)
    assert r.status_code == 409 and "approved leave" in r.json()["detail"]
    assert await _still_to_ask([team.eva.user], today_local(), await Workspace.find_one()) == []


async def test_wfh_and_half_day_can_still_be_changed_and_then_stay(client, team):
    req = await request(team, "wfh")
    me = (await client.get("/daily-status/me/today", headers=team.eva.headers)).json()
    assert (me["status"], me["locked"]) == ("wfh", False)
    assert await _still_to_ask([team.eva.user], today_local(), await Workspace.find_one()) == []
    r = await client.put("/daily-status/today", json={"status": "half_day", "half": "first"}, headers=team.eva.headers)
    assert r.status_code == 200 and r.json()["login_at"]
    req.status = "cancelled"
    await req.save()
    await apply_requests(today_local(), today_local())
    kept = await DailyStatus.find_one(DailyStatus.user_id == team.eva.user.id)
    assert (kept.status, kept.source) == ("half_day", None)  # they set it themselves


async def test_half_day_leave_and_the_default_absent(client, team):
    await client.get(f"/daily-status?date={day(0)}", headers=team.ada.headers)  # the day starts Absent
    await request(team, duration="first_half")
    row = await row_for(client, team, day(0))
    assert (row["status"], row["half"], row["login_at"]) == ("half_day", "second", None)
    summary = (await client.get(f"/daily-status/month-summary?month={day(0)[:7]}", headers=team.ada.headers)).json()
    mine = next(p for p in summary["people"] if p["user_id"] == team.eva.id)
    assert mine["days"][day(0)] == {"status": "half_day", "late_minutes": None, "login_time": None}


def week(start="12:00", end="20:00", off=()):
    return [{"start": start, "end": end, "off": d in off, "slots": []} for d in range(7)]


def local_hhmm(iso: str) -> str:
    return datetime.fromisoformat(iso.replace("Z", "+00:00")).astimezone(tz()).strftime("%H:%M")


async def free(client, team, on: str) -> dict:
    r = await client.get(f"/bookings/availability?host_user_id={team.eva.id}&date={on}&minutes=60", headers=team.ada.headers)
    return r.json()


async def test_own_working_hours_decide_the_free_times_and_the_halves(client, team):
    r = await client.get("/me/working-hours", headers=team.eva.headers)
    assert r.json() == {"days": week("10:00", "18:00"), "custom": False}
    off_day = date.fromisoformat(day(3)).weekday()
    assert (await client.put("/me/working-hours", json={"days": week(off=[off_day])}, headers=team.eva.headers)).status_code == 200

    a = await free(client, team, day(2))
    times = [local_hhmm(s["start"]) for s in a["slots"]]
    assert (times[0], times[-1], a["work_start"], a["work_end"]) == ("12:00", "19:00", "12:00", "20:00")
    off = await free(client, team, day(3))
    assert off["slots"] == [] and off["work_start"] is None and "doesn't work" in off["note"]
    r = await client.post("/bookings", json={"host_user_id": team.eva.id, "start": f"{day(2)}T10:00:00+05:30", "end": f"{day(2)}T11:00:00+05:30", "title": "Early"}, headers=team.ada.headers)
    assert r.status_code == 422

    await request(team, start=day(4), duration="first_half")  # their morning: 12:00 - 16:00
    assert local_hhmm((await free(client, team, day(4)))["slots"][0]["start"]) == "16:00"
    mine = (await client.get("/leave-requests/mine", headers=team.eva.headers)).json()
    assert (mine[0]["work_start"], mine[0]["work_end"]) == ("12:00", "20:00")
    await request(team, start=day(5))
    assert (await free(client, team, day(5)))["slots"] == []

    assert (await client.put("/me/working-hours", json={"days": None}, headers=team.eva.headers)).json()["custom"] is False
    assert local_hhmm((await free(client, team, day(2)))["slots"][0]["start"]) == "10:00"


async def test_a_day_in_several_time_ranges_leaves_the_breaks_unbookable(client, team):
    split = [{"start": "15:00", "end": "17:00"}, {"start": "10:00", "end": "12:00"}]
    days = [{"start": "10:00", "end": "17:00", "off": False, "slots": split} for _ in range(7)]
    r = await client.put("/me/working-hours", json={"days": days}, headers=team.eva.headers)
    assert r.status_code == 200 and r.json()["days"][0]["slots"] == split[::-1]  # kept in time order
    a = await free(client, team, day(2))
    assert [local_hhmm(s["start"]) for s in a["slots"]] == ["10:00", "10:30", "11:00", "15:00", "15:30", "16:00"]
    assert (a["work_start"], a["work_end"]) == ("10:00", "17:00")
    r = await client.post("/bookings", json={"host_user_id": team.eva.id, "start": f"{day(2)}T13:00:00+05:30", "end": f"{day(2)}T14:00:00+05:30", "title": "Lunch"}, headers=team.ada.headers)
    assert r.status_code == 422
    for bad in ([{"start": "10:00", "end": "13:00"}, {"start": "12:00", "end": "17:00"}], [{"start": "12:00", "end": "11:00"}]):
        days[0]["slots"] = bad
        assert (await client.put("/me/working-hours", json={"days": days}, headers=team.eva.headers)).status_code == 422, bad


async def test_who_may_set_hours_and_bad_ones_are_refused(client, team):
    assert (await client.put("/me/working-hours", json={"days": week()}, headers=team.ada.headers)).status_code == 200  # admins too
    assert (await client.put("/me/working-hours", json={"days": week()}, headers=team.cleo.headers)).status_code == 403
    assert (await client.put("/me/working-hours", json={"days": week("18:00", "09:00")}, headers=team.eva.headers)).status_code == 422
    assert (await client.put("/me/working-hours", json={"days": week()[:5]}, headers=team.eva.headers)).status_code == 422
    r = await client.get(f"/users/{team.ada.id}/working-hours", headers=team.eva.headers)
    assert r.status_code == 200 and r.json()["custom"] is True
