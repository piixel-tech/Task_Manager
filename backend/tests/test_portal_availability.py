"""A client's view of their project team's time: free and busy only, never why, never who with; team routes stay closed to them."""
import json
from datetime import datetime, timedelta, timezone

import pytest_asyncio

from app.core.timeutil import tz
from app.models import Booking, LeaveRequest, Subfolder, User
from app.models.booking import Attendee
from app.models.daily_status import DailyStatus
from tests.test_bookings import slot
from tests.test_tasks import team  # noqa: F401  (team is a fixture)

TITLE, NOTE, REASON = "SECRET-TITLE", "SECRET-NOTE", "CANARY-LEAVE-REASON"


@pytest_asyncio.fixture
async def world(client, team):  # noqa: F811
    """Cleo is a client of the project. Video is hidden from clients. Hana hosts a meeting Mia booked with Max; Mia is on leave the next day."""
    r = await client.patch(f"/projects/{team.project.id}", json={"client_ids": [team.cleo.id]}, headers=team.admin.headers)
    assert r.status_code == 200, r.text
    await Subfolder.find({"_id": team.video.id}).update({"$set": {"client_visible": False}})
    start, end = (datetime.fromisoformat(s) for s in slot(days_ahead=3))
    team.day = start.date()
    await Booking(
        host_user_id=team.hana.user.id, booked_by=team.mia.user.id, start=start, end=end, title=TITLE, note=NOTE,
        attendees=[Attendee(email=team.max.user.email, name="Max Member", user_id=team.max.user.id)],
    ).insert()
    leave_day = (start + timedelta(days=1)).date().isoformat()
    team.leave_day = leave_day
    await DailyStatus(user_id=team.mia.user.id, date=leave_day, status="leave").insert()
    await LeaveRequest(
        user_id=team.mia.user.id, company_id=team.project.company_id, type="leave", start_date=leave_day, end_date=leave_day,
        reason=REASON, admin_id=team.admin.user.id, status="approved",
    ).insert()
    # Max works in two stretches: 10:00-12:00 and 13:00-17:00, so 12:00-13:00 is a break nobody can book.
    day = {"start": "10:00", "end": "17:00", "off": False, "slots": [{"start": "10:00", "end": "12:00"}, {"start": "13:00", "end": "17:00"}]}
    await User.find({"_id": team.max.user.id}).update({"$set": {"working_hours": [day] * 7}})
    return team


def url(w, extra=0):
    return f"/portal/team-availability?from={w.day - timedelta(days=extra)}&to={w.day + timedelta(days=2)}"


async def read(client, w, who=None):
    r = await client.get(url(w), headers=(who or w.cleo).headers)
    assert r.status_code == 200, r.text
    return r


def person(rows, name):
    return next(p for p in rows if p["name"] == name)


def day_of(p, iso):
    return next(d for d in p["days"] if d["date"] == iso)


async def test_a_client_sees_only_the_people_of_their_visible_subfolders(client, world):
    rows = (await read(client, world)).json()
    assert [p["name"] for p in rows] == ["Hana Head", "Max Member", "Mia Member"]  # not Vic (hidden Video), Ollie (another project) or the admin


async def test_other_peoples_meetings_are_only_busy_with_a_start_and_an_end(client, world):
    r = await read(client, world)
    text = r.text
    for secret in (TITLE, NOTE, "@example.com", "Sync", "attendees", "title", "note", "booked_by", "meet"):
        assert secret not in text, secret
    rows = r.json()
    hana_busy = [b for b in day_of(person(rows, "Hana Head"), world.day.isoformat())["blocks"] if b["kind"] == "busy"]
    assert len(hana_busy) == 1 and set(hana_busy[0]) == {"start", "end", "kind"}
    # The guest and the organizer are busy too, in the same words.
    for name in ("Max Member", "Mia Member"):
        assert [b["kind"] for b in day_of(person(rows, name), world.day.isoformat())["blocks"] if b["kind"] == "busy"] == ["busy"]


async def test_leave_is_only_unavailable_never_why(client, world):
    r = await read(client, world)
    assert REASON not in r.text and "leave" not in r.text.lower() and "reason" not in r.text.lower()
    mia = day_of(person(r.json(), "Mia Member"), world.leave_day)
    assert mia["off"] is True and mia["blocks"] == [] and mia["work_start"] is None


async def test_blocks_follow_working_hours_and_breaks(client, world):
    max_ = day_of(person((await read(client, world)).json(), "Max Member"), world.day.isoformat())
    assert (max_["work_start"], max_["work_end"], max_["off"]) == ("10:00", "17:00", False)
    gone = [b for b in max_["blocks"] if b["kind"] == "unavailable"]
    assert len(gone) == 1
    local = lambda s: datetime.fromisoformat(s.replace("Z", "+00:00")).astimezone(tz()).strftime("%H:%M")  # noqa: E731
    assert (local(gone[0]["start"]), local(gone[0]["end"])) == ("12:00", "13:00")


async def test_team_routes_stay_closed_to_a_client(client, world):
    for path in ("/daily-status/team?from=2026-01-01&to=2026-01-07", "/daily-status", "/tasks", "/users", "/projects", "/bookings/availability?host_user_id=x"):
        r = await client.get(path, headers=world.cleo.headers)
        assert r.status_code in (403, 422) and (r.status_code == 403 or "availability" in path), path
    # The new route is for clients only, and its range is capped.
    assert (await client.get(url(world), headers=world.mia.headers)).status_code == 403
    assert (await client.get(f"/portal/team-availability?from={world.day}&to={world.day + timedelta(days=30)}", headers=world.cleo.headers)).status_code == 422


async def test_a_client_can_invite_only_their_project_team(client, world):
    start, end = (s for s in slot(days_ahead=5))

    async def book(*guests):
        body = {"host_user_id": world.hana.id, "start": start, "end": end, "title": "Kick-off", "attendees": list(guests)}
        return await client.post("/bookings", json=body, headers=world.cleo.headers)

    before = await Booking.find_all().count()
    for guests in (
        [{"user_id": world.ollie.id}],  # someone from another project
        [{"user_id": world.vic.id}],  # a person only in a subfolder hidden from this client
        [{"email": "someone@outside.com"}],  # an address
        [{"user_id": world.mia.id}, {"email": world.mia.user.email}],  # a teammate plus an address: all or nothing
        [{"user_id": world.admin.id}],  # staff, but not on their project team
    ):
        r = await book(*guests)
        assert r.status_code == 403, (guests, r.text)
    assert await Booking.find_all().count() == before
    # A teammate passes the check: what stops it next is only that Google is not connected in this test.
    r = await book({"user_id": world.mia.id})
    assert r.status_code == 409 and "Google" in r.json()["detail"]
    # The booker's own list of bookings is unchanged: still full details for meetings they are in, nothing for others.
    day = world.day.isoformat()
    seen = (await client.get(f"/bookings?host_user_id={world.hana.id}&from={day}&to={day}", headers=world.cleo.headers)).json()
    assert seen == []  # the meeting of Mia and Max is not Cleo's: GET /bookings stays as it was
