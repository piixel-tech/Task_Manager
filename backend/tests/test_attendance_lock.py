"""A submitted day's attendance is locked for the employee; only an admin can correct it, with a reason that is kept."""
from app.core.timeutil import today_local
from app.models.daily_status import DailyStatus

LOCKED = "Your attendance has already been submitted. Please contact your administrator if you need to make any changes."


def today() -> str:
    return today_local().isoformat()


def edit_url(person, day=None):
    return f"/daily-status/users/{person.id}/{day or today()}"


async def submit(client, who, status="present", **extra):
    return await client.put("/daily-status/today", json={"status": status, **extra}, headers=who.headers)


async def test_after_submitting_the_employee_cannot_change_or_resubmit_through_the_api(client, alice):
    assert (await submit(client, alice, "wfh")).status_code == 200
    for body in ({"status": "present"}, {"status": "leave"}, {"status": "half_day", "half": "first"}, {"status": "wfh"}):
        r = await client.put("/daily-status/today", json=body, headers=alice.headers)
        assert r.status_code == 409 and r.json()["detail"] == LOCKED, body
    r = await client.put("/daily-status/today/present-slot", json={"from_time": "10:00", "to_time": "12:00"}, headers=alice.headers)
    assert r.status_code == 409 and r.json()["detail"] == LOCKED
    me = (await client.get("/daily-status/me/today", headers=alice.headers)).json()
    assert me["status"] == "wfh" and me["locked"] is True and me["present_minutes"] == 0  # nothing moved
    record = await DailyStatus.find_one(DailyStatus.user_id == alice.user.id)
    assert record.status == "wfh" and record.edits == []


async def test_the_lock_is_kept_by_the_server_so_it_survives_a_new_login_and_other_months(client, alice, make_user):
    await submit(client, alice)
    again = await client.post("/auth/login", json={"email": alice.user.email, "password": "password123"})
    assert again.status_code == 200
    fresh = {"Authorization": f"Bearer {again.json()['access_token']}"}
    assert (await client.get("/daily-status/me/today", headers=fresh)).json()["locked"] is True  # a fresh session
    assert (await client.put("/daily-status/today", json={"status": "leave"}, headers=fresh)).status_code == 409
    # Past days cannot be changed by the person at all (there is no endpoint that takes a date for them).
    r = await client.put(f"/daily-status/users/{alice.id}/2020-01-02", json={"status": "present"}, headers=alice.headers)
    assert r.status_code == 403


async def test_an_open_day_is_not_locked_and_submitting_it_locks_it(client, alice):
    assert (await client.get("/daily-status/me/today", headers=alice.headers)).json()["locked"] is False
    assert (await submit(client, alice)).status_code == 200
    assert (await client.get("/daily-status/me/today", headers=alice.headers)).json()["locked"] is True


async def test_an_admin_can_correct_to_any_status_with_a_reason_and_it_shows_at_once(client, alice, admin):
    await submit(client, alice, "present")
    for status, extra in (("wfh", {}), ("half_day", {"half": "first"}), ("half_day", {"half": "second"}), ("leave", {}), ("present", {})):
        r = await client.put(edit_url(alice), json={"status": status, "note": f"Fixing to {status}", **extra}, headers=admin.headers)
        assert r.status_code == 200 and r.json()["status"] == status and r.json()["locked"] is True, status
        assert r.json()["edited"] is True
        me = (await client.get("/daily-status/me/today", headers=alice.headers)).json()  # the employee's own view
        assert me["status"] == status
        row = next(x for x in (await client.get("/daily-status", headers=admin.headers)).json() if x["user_id"] == alice.id)
        assert row["status"] == status
        team = (await client.get(f"/daily-status/team?from={today()}&to={today()}", headers=admin.headers)).json()
        assert team[0]["status"] == status  # the month report reads the same record
    # ...and none of that unlocked the employee.
    assert (await client.get("/daily-status/me/today", headers=alice.headers)).json()["locked"] is True
    assert (await submit(client, alice, "wfh")).status_code == 409


async def test_correcting_a_submitted_day_needs_a_reason_but_filling_an_empty_one_does_not(client, alice, bob, admin):
    await submit(client, alice, "present")
    for body in ({"status": "leave"}, {"status": "leave", "note": "   "}):
        r = await client.put(edit_url(alice), json=body, headers=admin.headers)
        assert r.status_code == 422, body
    assert (await client.get("/daily-status/me/today", headers=alice.headers)).json()["status"] == "present"
    # Bob never submitted: the admin sets his day without a reason; it is locked for him from then on.
    assert (await client.put(edit_url(bob), json={"status": "wfh"}, headers=admin.headers)).status_code == 200
    assert (await submit(client, bob, "present")).status_code == 409


async def test_only_admins_edit_and_employees_cannot_edit_each_other_or_themselves(client, alice, bob, admin):
    await submit(client, alice)
    for who in (alice, bob):
        r = await client.put(edit_url(alice), json={"status": "leave", "note": "mine"}, headers=who.headers)
        assert r.status_code == 403
    assert (await client.get("/daily-status/audit", headers=alice.headers)).status_code == 403


async def test_every_correction_is_kept_with_who_when_from_to_and_why(client, alice, bob, admin):
    await submit(client, alice, "present")
    await submit(client, bob, "wfh")
    await client.put(edit_url(alice), json={"status": "leave", "note": "Was on approved leave"}, headers=admin.headers)
    await client.put(edit_url(alice), json={"status": "half_day", "half": "first", "note": "Leave was half"}, headers=admin.headers)
    await client.put(edit_url(bob), json={"status": "present", "note": "Came in after all"}, headers=admin.headers)

    rows = (await client.get("/daily-status/audit", headers=admin.headers)).json()
    assert len(rows) == 3
    first = [r for r in rows if r["user_id"] == alice.id]
    assert [(r["from_status"], r["to_status"], r["reason"]) for r in reversed(first)] == [
        ("present", "leave", "Was on approved leave"),
        ("leave", "half_day", "Leave was half"),
    ]
    assert all(r["date"] == today() and r["by"] == admin.id and r["by_name"] == admin.user.name and r["at"] for r in rows)
    only = (await client.get(f"/daily-status/audit?user_id={bob.id}", headers=admin.headers)).json()
    assert [(r["user_name"], r["from_status"], r["to_status"]) for r in only] == [(bob.user.name, "wfh", "present")]
    month = today()[:7]
    assert len((await client.get(f"/daily-status/audit?month={month}", headers=admin.headers)).json()) == 3
    assert (await client.get("/daily-status/audit?month=1999-01", headers=admin.headers)).json() == []
    # The employee sees that it was edited, but not the log.
    me = (await client.get("/daily-status", headers=alice.headers)).json()
    assert all(not row.get("edits") for row in me)
