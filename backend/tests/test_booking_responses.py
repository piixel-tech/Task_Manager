"""A team member put in a client's booking can accept, decline or suggest another time; the client is told (CLIENT_REWORK 6)."""
from datetime import datetime

from app.models import Notification
from app.models.booking import Attendee, Booking
from tests.test_bookings import slot
from tests.test_portal_availability import world  # noqa: F401
from tests.test_tasks import team  # noqa: F401


async def book(client, w):
    """Booked straight into the database: a real booking needs Google connected, which these tests do not have."""
    start, end = (datetime.fromisoformat(x) for x in slot(days_ahead=5))
    row = await Booking(
        host_user_id=w.hana.user.id, booked_by=w.cleo.user.id, start=start, end=end, title="Kick-off",
        attendees=[Attendee(email=w.max.user.email, name="Max Member", user_id=w.max.user.id)],
    ).insert()
    return {"id": str(row.id)}


async def test_a_guest_declines_and_the_client_is_told(client, world):  # noqa: F811
    b = await book(client, world)
    r = await client.post(f"/bookings/{b['id']}/respond", json={"response": "declined", "note": "Out that day"}, headers=world.max.headers)
    assert r.status_code == 200, r.text
    assert r.json()["response"] == "declined"
    told = await Notification.find({"type": "booking_response", "user_id": world.cleo.user.id}).to_list()
    assert told and "declined" in told[0].title and told[0].link == "/client/calendar"


async def test_the_host_suggests_another_time_and_the_client_reads_it(client, world):  # noqa: F811
    b = await book(client, world)
    start, end = slot(days_ahead=6)
    bad = await client.post(f"/bookings/{b['id']}/respond", json={"response": "suggested"}, headers=world.hana.headers)
    assert bad.status_code == 422
    ok = await client.post(f"/bookings/{b['id']}/respond", json={"response": "suggested", "suggested_start": start, "suggested_end": end}, headers=world.hana.headers)
    assert ok.status_code == 200, ok.text
    seen = await client.get(f"/bookings/{b['id']}/responses", headers=world.cleo.headers)
    assert seen.status_code == 200 and [x["response"] for x in seen.json()] == ["suggested"]
    again = await client.post(f"/bookings/{b['id']}/respond", json={"response": "accepted"}, headers=world.hana.headers)
    assert again.status_code == 200
    seen = await client.get(f"/bookings/{b['id']}/responses", headers=world.cleo.headers)
    assert [x["response"] for x in seen.json()] == ["accepted"]  # one answer per person: the latest


async def test_only_invited_team_members_answer_and_strangers_cannot_read(client, world):  # noqa: F811
    b = await book(client, world)
    assert (await client.post(f"/bookings/{b['id']}/respond", json={"response": "declined"}, headers=world.cleo.headers)).status_code == 403  # the client
    assert (await client.post(f"/bookings/{b['id']}/respond", json={"response": "declined"}, headers=world.mia.headers)).status_code == 404  # not in it
    assert (await client.get(f"/bookings/{b['id']}/responses", headers=world.mia.headers)).status_code == 404


async def test_the_team_calendar_names_the_client_who_booked(client, world):  # noqa: F811
    await book(client, world)
    day = slot(days_ahead=5)[0][:10]
    got = (await client.get("/bookings", params={"host_user_id": world.hana.id, "from": day, "to": day}, headers=world.hana.headers)).json()
    assert [(x["by_client"], x["booked_by_name"]) for x in got] == [(True, world.cleo.user.name)]


async def test_a_team_member_books_a_meeting_with_a_client(client, world):  # noqa: F811
    start, end = slot(days_ahead=5)
    body = {"host_user_id": world.hana.id, "start": start, "end": end, "title": "Review", "attendees": [{"user_id": world.cleo.id}]}
    r = await client.post("/bookings", json=body, headers=world.hana.headers)  # own calendar, no Google needed
    assert r.status_code == 201, r.text
    told = await Notification.find({"type": "booking_invited", "user_id": world.cleo.user.id}).to_list()
    assert [n.link for n in told] == ["/client/calendar"]
    alone = await client.post("/bookings", json={**body, "attendees": []}, headers=world.hana.headers)
    assert alone.status_code == 400  # your own calendar is only for meeting a client
