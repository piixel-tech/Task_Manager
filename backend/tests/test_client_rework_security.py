"""The whole client rework in one place (CLIENT_REWORK 9): no one else's titles, guests or leave reasons reach a client, hidden places stay
hidden, and every team route stays closed."""
import json

from app.models import Task
from tests.test_portal_availability import REASON, NOTE, TITLE, day_of, person, url, world  # noqa: F401
from tests.test_booking_responses import book
from tests.test_tasks import team  # noqa: F401


async def test_no_client_endpoint_leaks_a_title_a_guest_or_a_leave_reason(client, world):  # noqa: F811
    await book(client, world)  # a meeting the client is in, so its own details are allowed; the canary meeting is not theirs
    everything = ""
    for path in (
        url(world),
        f"/portal/projects/{world.project.id}/calendar?from={world.day}&to={world.day}",
        f"/bookings?host_user_id={world.hana.user.id}&from={world.day}&to={world.day}",
        "/bookings/mine",
        f"/portal/subfolders/{world.design.id}/changes",
    ):
        r = await client.get(path, headers=world.cleo.headers)
        assert r.status_code == 200, (path, r.text)
        everything += json.dumps(r.json())
    for secret in (TITLE, NOTE, REASON, world.max.user.email, world.mia.user.email):
        assert secret not in everything, secret


async def test_hidden_subfolders_and_their_tasks_never_come_back(client, world):  # noqa: F811
    r = await client.get(f"/portal/subfolders/{world.video.id}", headers=world.cleo.headers)
    assert r.status_code == 404
    listed = await client.get(f"/portal/projects/{world.project.id}/subfolders", headers=world.cleo.headers)
    assert str(world.video.id) not in json.dumps(listed.json())
    tasks = await client.get(f"/portal/projects/{world.project.id}/tasks", headers=world.cleo.headers)
    hidden = {str(t.id) for t in await Task.find({"subfolder_id": world.video.id}).to_list()}
    assert not hidden & {t["id"] for t in tasks.json()}


async def test_team_routes_and_the_new_team_actions_stay_closed(client, world):  # noqa: F811
    b = await book(client, world)
    for method, path in (
        ("GET", "/daily-status/team?from=2026-01-01&to=2026-01-07"),
        ("GET", f"/subfolders/{world.design.id}/changes"),
        ("POST", f"/bookings/{b['id']}/respond"),
        ("GET", "/users"),
        ("GET", "/projects"),
    ):
        r = await client.request(method, path, json={"response": "accepted"} if method == "POST" else None, headers=world.cleo.headers)
        assert r.status_code == 403, (path, r.status_code)
