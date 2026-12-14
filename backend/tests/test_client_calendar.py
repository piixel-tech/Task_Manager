"""Phase C5: what a client reads on Deliverables and Calendar, and asking the heads for a meeting."""
import json
from datetime import datetime, timedelta

from app.core.timeutil import today_local, tz
from app.models import Booking, DailyStatus, File, Notification
from tests.test_chat import live, upload  # noqa: F401  (live is a fixture)
from tests.test_checklist_deliverables import MONTH, dl, set_counts
from tests.test_client_access import add, hide
from tests.test_tasks import make_task, team  # noqa: F401  (team is a fixture)


def day(n):
    return (today_local() + timedelta(days=n)).isoformat()


def slot(nth=1, hour=11, minutes=60):
    """The nth coming Monday-to-Thursday, in office time."""
    d, left = today_local(), nth
    while left:
        d += timedelta(days=1)
        left -= d.weekday() < 4
    start = datetime(d.year, d.month, d.day, hour, tzinfo=tz())
    return {"start": start.isoformat(), "end": (start + timedelta(minutes=minutes)).isoformat()}


async def notes(who, kind):
    return await Notification.find({"user_id": who.user.id, "type": kind}).to_list()


async def portal(client, who):
    r = await client.get("/portal/deliverables", params={"month": MONTH}, headers=who.headers)
    assert r.status_code == 200, r.text
    return {i["title"]: i for row in r.json() for i in row["deliverables"]["items"]}


# --- Deliverables -------------------------------------------------------------------------------------------------
async def test_expected_date_and_final_files_reach_the_client(client, team, live):
    await add(client, team)
    item = (await set_counts(client, team.hana, team.design, {"Reels": 1})).json()["items"][0]
    base = f"{dl(team.design)}/items/{item['id']}"

    r = await client.put(f"{base}/date", json={"expected_date": day(5)}, headers=team.mia.headers)
    assert r.status_code == 200, r.text
    assert r.json()["items"][0]["expected_date"] == day(5)
    assert (await client.put(f"{base}/date", json={"expected_date": "soon"}, headers=team.mia.headers)).status_code == 422
    for who in (team.cleo, team.vic, team.ollie):
        assert (await client.put(f"{base}/date", json={"expected_date": day(1)}, headers=who.headers)).status_code == 403

    first = await upload(client, team.mia, "v1.png", b"one", "image/png")
    r = await client.post(f"{base}/files", json={"file_ids": [first["id"]]}, headers=team.mia.headers)
    assert r.status_code == 201, r.text
    second = await upload(client, team.mia, "v2.png", b"two", "image/png")
    r = await client.post(f"{base}/files", json={"file_ids": [second["id"]], "note": "Brighter"}, headers=team.mia.headers)
    versions = r.json()["items"][0]["versions"]
    assert [v["number"] for v in versions] == [2, 1]
    assert len(await notes(team.cleo, "deliverables_uploaded")) == 2

    got = (await portal(client, team.cleo))[item["title"]]
    assert got["expected_date"] == day(5) and got["is_new"] is True and got["delivered"] is False
    assert [v["files"][0]["name"] for v in got["versions"]] == ["v2.png", "v1.png"]
    assert not any(v["can_delete"] for v in got["versions"]) and "email" not in json.dumps(got)
    for f in (first, second):
        assert (await client.get(f"/files/{f['id']}/download", headers=team.cleo.headers)).status_code == 200

    last = got["stages"][-1]["key"]
    assert (await client.patch(base, json={"stage": last}, headers=team.mia.headers)).status_code == 200
    assert len(await notes(team.cleo, "deliverables_delivered")) == 1
    got = (await portal(client, team.cleo))[item["title"]]
    assert got["delivered"] is True and got["delivered_at"]

    # Seen: nothing is new until something else happens.
    assert (await client.post("/portal/deliverables/seen", headers=team.cleo.headers)).json() == {"previous": None}
    assert (await portal(client, team.cleo))[item["title"]]["is_new"] is False
    assert (await client.post("/portal/deliverables/seen", headers=team.cleo.headers)).json()["previous"]

    # Taking a version back deletes its file; removing the item deletes the rest.
    newest = got["versions"][0]["id"]
    assert (await client.delete(f"{base}/files/{newest}", headers=team.max.headers)).status_code == 403
    assert (await client.delete(f"{base}/files/{newest}", headers=team.mia.headers)).status_code == 200
    assert await File.find({"name": "v2.png"}).count() == 0
    assert (await client.delete(base, headers=team.hana.headers)).status_code == 200
    assert await File.find({"name": "v1.png"}).count() == 0


async def test_a_hidden_subfolder_gives_the_client_no_deliverables_or_files(client, team, live):
    await add(client, team)
    item = (await set_counts(client, team.vic, team.video, {"Films": 1})).json()["items"][0]
    base = f"{dl(team.video)}/items/{item['id']}"
    assert (await hide(client, team.vic, "subfolders", team.video.id)).status_code == 200
    f = await upload(client, team.vic, "secret.png", b"x", "image/png")
    await client.put(f"{base}/date", json={"expected_date": day(3)}, headers=team.vic.headers)
    assert (await client.post(f"{base}/files", json={"file_ids": [f["id"]]}, headers=team.vic.headers)).status_code == 201
    assert await portal(client, team.cleo) == {}
    assert (await client.get(f"/files/{f['id']}/download", headers=team.cleo.headers)).status_code == 403
    assert await notes(team.cleo, "deliverables_uploaded") == []
    r = await client.get(f"/portal/projects/{team.project.id}/calendar", params={"from": day(0), "to": day(30)}, headers=team.cleo.headers)
    assert r.json() == []


# --- Calendar -----------------------------------------------------------------------------------------------------
async def test_the_calendar_has_dates_and_own_meetings_only(client, team, live):
    await add(client, team)
    await make_task(client, team, title="Shown task", due_date=day(2))
    secret = await make_task(client, team, title="Hidden task", due_date=day(2))
    assert (await hide(client, team.hana, "tasks", secret["id"])).status_code == 200
    item = (await set_counts(client, team.hana, team.design, {"Reels": 1})).json()["items"][0]
    await client.put(f"{dl(team.design)}/items/{item['id']}/date", json={"expected_date": day(3)}, headers=team.mia.headers)
    s = slot()
    mine = {"host_user_id": team.hana.id, **s, "title": "Our call"}
    assert (await client.post("/bookings", json=mine, headers=team.cleo.headers)).status_code == 201
    other = {"host_user_id": team.hana.id, **slot(hour=14), "title": "Internal call"}
    assert (await client.post("/bookings", json=other, headers=team.mia.headers)).status_code == 201
    await DailyStatus(user_id=team.mia.user.id, date=day(2), status="leave").insert()

    url = f"/portal/projects/{team.project.id}/calendar"
    r = await client.get(url, params={"from": day(0), "to": day(30)}, headers=team.cleo.headers)
    assert r.status_code == 200, r.text
    assert sorted((e["kind"], e["title"]) for e in r.json()) == [("deliverable", "Reels 1"), ("meeting", "Our call"), ("task", "Shown task")]
    r = await client.get(url, params={"from": day(0), "to": day(30), "subfolder_id": str(team.design.id)}, headers=team.cleo.headers)
    assert sorted(e["kind"] for e in r.json()) == ["deliverable", "task"]  # a meeting belongs to no subfolder
    assert (await client.get(url, params={"from": day(0), "to": day(200)}, headers=team.cleo.headers)).status_code == 422
    assert (await client.get(url, params={"from": day(0), "to": day(5)}, headers=team.mia.headers)).status_code == 403
    r = await client.get(f"/portal/projects/{team.elsewhere.project_id}/calendar", params={"from": day(0), "to": day(5)}, headers=team.cleo.headers)
    assert r.status_code == 404


# --- Meeting requests ---------------------------------------------------------------------------------------------
async def ask(client, team, *slots, who=None):
    body = {"project_id": str(team.project.id), "title": "Kick-off", "note": "About the logo", "slots": list(slots) or [slot()]}
    return await client.post("/meeting-requests", json=body, headers=(who or team.cleo).headers)


async def test_a_request_goes_to_the_heads_and_one_of_them_accepts(client, team, live):
    await add(client, team)
    assert (await ask(client, team, who=team.mia)).status_code == 403
    past = {"start": "2020-01-01T10:00:00+00:00", "end": "2020-01-01T11:00:00+00:00"}
    assert (await ask(client, team, past)).status_code == 422
    r = await ask(client, team, slot(), slot(2))
    assert r.status_code == 201, r.text
    req = r.json()
    assert req["status"] == "pending" and req["can_cancel"] and not req["can_accept"]
    assert len(await notes(team.hana, "meeting_request")) == 1 and len(await notes(team.vic, "meeting_request")) == 1
    assert await notes(team.mia, "meeting_request") == []
    assert (await client.get("/meeting-requests", headers=team.mia.headers)).json() == []
    assert len((await client.get("/meeting-requests", headers=team.hana.headers)).json()) == 1

    url = f"/meeting-requests/{req['id']}/accept"
    pick = {"start": req["slots"][1]["start"]}
    assert (await client.post(url, json=pick, headers=team.mia.headers)).status_code == 403
    assert (await client.post(url, json=pick, headers=team.cleo.headers)).status_code == 409  # nothing was suggested to them
    assert (await client.post(url, json={"start": slot(3)["start"]}, headers=team.hana.headers)).status_code == 422
    r = await client.post(url, json=pick, headers=team.hana.headers)
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "accepted" and r.json()["meeting"]
    booking = await Booking.find_one()
    assert booking.host_user_id == team.hana.user.id and booking.booked_by == team.cleo.user.id and booking.title == "Kick-off"
    assert len(await notes(team.cleo, "meeting_request_answered")) == 1
    assert (await client.post(url, json=pick, headers=team.vic.headers)).status_code == 409


async def test_a_head_suggests_another_time_and_the_client_takes_it(client, team, live):
    await add(client, team)
    req = (await ask(client, team)).json()
    other = slot(3, hour=15)
    r = await client.post(f"/meeting-requests/{req['id']}/suggest", json={"slots": [other], "note": "Better for us"}, headers=team.hana.headers)
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "suggested"
    assert (await client.post(f"/meeting-requests/{req['id']}/suggest", json={"slots": [other]}, headers=team.cleo.headers)).status_code == 403
    mine = (await client.get("/meeting-requests", headers=team.cleo.headers)).json()[0]
    assert mine["can_accept"] and mine["reply"] == "Better for us" and "email" not in json.dumps(mine)
    r = await client.post(f"/meeting-requests/{req['id']}/accept", json={"start": mine["suggested_slots"][0]["start"]}, headers=team.cleo.headers)
    assert r.status_code == 200, r.text
    assert (await Booking.find_one()).host_user_id == team.hana.user.id
    assert len(await notes(team.hana, "booking_created")) == 1


async def test_a_taken_time_stays_open_and_the_client_can_withdraw(client, team, make_user, live):
    await add(client, team)
    s = slot()
    assert (await client.post("/bookings", json={"host_user_id": team.hana.id, **s, "title": "Busy"}, headers=team.mia.headers)).status_code == 201
    req = (await ask(client, team, s)).json()
    r = await client.post(f"/meeting-requests/{req['id']}/accept", json={"start": req["slots"][0]["start"]}, headers=team.hana.headers)
    assert r.status_code == 409 and "overlaps" in r.json()["detail"]
    assert (await client.get("/meeting-requests", headers=team.cleo.headers)).json()[0]["status"] == "pending"

    stranger = await make_user("client", "Other Client")
    assert (await client.delete(f"/meeting-requests/{req['id']}", headers=stranger.headers)).status_code == 404
    assert (await ask(client, team, who=stranger)).status_code == 404
    r = await client.delete(f"/meeting-requests/{req['id']}", headers=team.cleo.headers)
    assert r.status_code == 200 and r.json()["status"] == "cancelled"
