"""Mid-way changes for a client (CLIENT_REWORK 3): they add and read their own, the team is told, the team's own stay private."""
from app.models import Notification, TaskActivity
from tests.test_portal_availability import world  # noqa: F401
from tests.test_tasks import team  # noqa: F401


def path(w, sub=None):
    return f"/portal/subfolders/{(sub or w.design).id}/changes"


async def test_a_client_posts_a_change_and_the_heads_are_told(client, world):  # noqa: F811
    r = await client.post(path(world), json={"kind": "change_request", "body": "<p>Make the logo bigger</p>", "file_ids": []}, headers=world.cleo.headers)
    assert r.status_code == 201, r.text
    assert r.json()["can_resolve"] is False and r.json()["can_delete"] is False
    told = await Notification.find({"type": "change_request"}).to_list()
    assert told and all(str(n.user_id) != str(world.cleo.user.id) for n in told)


async def test_a_client_reads_only_client_requests(client, world):  # noqa: F811
    await client.post(path(world), json={"kind": "change_request", "body": "<p>From the client</p>", "file_ids": []}, headers=world.cleo.headers)
    r = await client.post(f"/subfolders/{world.design.id}/changes", json={"kind": "change_request", "body": "<p>TEAM-INTERNAL</p>", "file_ids": []}, headers=world.mia.headers)
    assert r.status_code == 201, r.text
    got = await client.get(path(world), headers=world.cleo.headers)
    assert got.status_code == 200
    texts = [i["text"] for i in got.json()["items"]]
    assert any("From the client" in t for t in texts) and not any("TEAM-INTERNAL" in t for t in texts)


async def test_a_client_cannot_reply_assign_or_comment(client, world):  # noqa: F811
    for body in ({"kind": "comment", "body": "<p>x</p>"}, {"kind": "change_request", "body": "<p>x</p>", "assigned_to": str(world.mia.user.id)}):
        r = await client.post(path(world), json={**body, "file_ids": []}, headers=world.cleo.headers)
        assert r.status_code == 422


async def test_a_hidden_subfolder_and_team_routes_stay_closed(client, world):  # noqa: F811
    assert (await client.get(path(world, world.video), headers=world.cleo.headers)).status_code == 404
    assert (await client.post(path(world, world.video), json={"kind": "change_request", "body": "<p>x</p>", "file_ids": []}, headers=world.cleo.headers)).status_code == 404
    assert (await client.get(f"/subfolders/{world.design.id}/changes", headers=world.cleo.headers)).status_code == 403
    assert (await client.post(f"/subfolders/{world.design.id}/changes", json={"kind": "change_request", "body": "<p>x</p>", "file_ids": []}, headers=world.cleo.headers)).status_code == 403
    assert await TaskActivity.find({"subfolder_id": world.video.id}).count() == 0
