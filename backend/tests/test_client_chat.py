"""Phase C6: what a client can do in chat, what travels to them, and the socket's own membership checks."""
import json
from datetime import datetime, timedelta, timezone

from app.models import Notification, Project
from app.models.chat import ChatGroup
from app.services import chat as chat_service
from tests.test_chat import group, groups, live, msgs, say, sent, upload  # noqa: F401  (live is a fixture)
from tests.test_chat_clients import design_group, join, make_invite
from tests.test_client_access import add, hide
from tests.test_tasks import make_task, team  # noqa: F401  (team is a fixture)


async def with_client(client, team):
    """A chat linked to Design that Cleo joined with an invite link."""
    g = await design_group(client, team)
    invite = await make_invite(client, team.hana, g)
    assert (await join(client, team.cleo, invite["token"])).status_code == 200
    return g


async def test_a_client_can_talk_but_not_run_chats(client, team, live):
    g = await with_client(client, team)
    assert (await say(client, team.cleo, g, "hello")).status_code == 201
    m = await sent(client, team.mia, g, "hi")
    base = f"/chat/groups/{g['id']}"
    later = {"body": "later", "send_at": (datetime.now(timezone.utc) + timedelta(days=2)).isoformat()}
    refused = [
        await client.post("/chat/groups", json={"name": "Mine", "member_ids": [team.mia.id]}, headers=team.cleo.headers),
        await client.post(f"{base}/members", json={"user_ids": [team.vic.id]}, headers=team.cleo.headers),
        await client.patch(base, json={"name": "Renamed"}, headers=team.cleo.headers),
        await client.post(f"{base}/scheduled", json=later, headers=team.cleo.headers),
        await client.get(f"{base}/scheduled", headers=team.cleo.headers),
        await client.post(f"{base}/meet", headers=team.cleo.headers),
        await client.put(f"/chat/messages/{m['id']}/pin", headers=team.cleo.headers),
        await client.post(f"{base}/invites", headers=team.cleo.headers),
        await client.post("/tasks", json={}, headers=team.cleo.headers),  # message -> task
    ]
    assert [r.status_code for r in refused] == [403] * len(refused)
    assert (await client.post(f"{base}/scheduled", json=later, headers=team.mia.headers)).status_code == 201


async def test_a_client_dms_only_their_project_team(client, team, live, make_user):
    await add(client, team)
    r = await client.post("/chat/direct", json={"user_id": team.mia.id}, headers=team.cleo.headers)
    assert r.status_code == 200, r.text
    dm = r.json()
    assert dm["direct"] and dm["name"] == "Mia Member" and dm["project_ids"] == [str(team.project.id)]
    assert (await client.post("/chat/direct", json={"user_id": team.mia.id}, headers=team.cleo.headers)).json()["id"] == dm["id"]
    other = await make_user("client", "Other Client")
    for who in (team.ollie, team.admin, other):  # not on a team in their project
        assert (await client.post("/chat/direct", json={"user_id": who.id}, headers=team.cleo.headers)).status_code == 404, who.id
    assert (await say(client, team.cleo, dm, "question")).status_code == 201
    assert (await groups(client, team.mia))["Cleo Client"]["has_client"] is True

    # Mia leaves the team: the one-to-one chat closes for the client, and nothing more reaches them.
    await team.design.set({"member_ids": [i for i in team.design.member_ids if i != team.mia.user.id]})
    assert (await client.get(f"/chat/groups/{dm['id']}/messages", headers=team.cleo.headers)).status_code == 403
    assert (await client.get("/chat/groups", headers=team.cleo.headers)).json() == []
    assert (await say(client, team.mia, dm, "still there?")).status_code == 403
    assert (await client.put(f"/chat/blocks/users/{team.ollie.id}", headers=team.cleo.headers)).status_code == 404  # can't look people up


async def test_the_team_sees_the_tag_and_company_a_client_sees_no_internal_fields(client, team, live):
    await team.cleo.user.set({"client_company": "Globex"})
    g = await with_client(client, team)
    plain = await group(client, team.mia, team.max, name="Internal")
    mine = await groups(client, team.mia) if "Acme design" in await groups(client, team.mia) else None
    assert mine and mine["Acme design"]["has_client"] and mine["Acme design"]["client_companies"] == {team.cleo.id: "Globex"}
    assert (await groups(client, team.mia))["Internal"]["has_client"] is False
    await sent(client, team.mia, g, "hello")
    seen = (await client.get("/chat/groups", headers=team.cleo.headers)).json()
    assert [x["name"] for x in seen] == ["Acme design"] and seen[0]["client_companies"] == {} and seen[0]["project_ids"] == [str(team.project.id)]
    page = await msgs(client, team.cleo, g)
    for payload in (seen[0]["members"], [m["sender"] for m in page["items"]]):
        assert all(p["company_id"] is None and p["focus_until"] is None for p in payload if p)
    assert "@" not in json.dumps([seen, page])  # no email addresses
    assert (await client.get(f"/chat/groups/{plain['id']}/messages", headers=team.cleo.headers)).status_code == 403
    assert (await client.get("/chat/search", params={"group_id": plain["id"]}, headers=team.cleo.headers)).status_code == 403


async def test_sockets_and_events_follow_membership(client, team, live):
    g = await with_client(client, team)
    plain = await group(client, team.mia, team.max, name="Internal")
    live.sent.clear()
    await chat_service.typing(team.cleo.user, plain["id"])
    await chat_service.recording(team.cleo.user, plain["id"], True)
    assert live.sent == []
    await chat_service.typing(team.mia.user, g["id"])
    assert team.cleo.user.id in live.events("chat:typing")[0][0]

    # Presence: the client hears about people they share a chat with, nobody else.
    live.online.update({team.cleo.user.id, team.ollie.user.id})
    import app.services.ws_manager as ws

    ws.manager._connections.update({team.cleo.user.id: set(), team.ollie.user.id: set()})
    try:
        live.sent.clear()
        await chat_service.publish_presence(team.ollie.user, True)
        assert team.cleo.user.id not in live.events("chat:presence")[0][0]
        live.sent.clear()
        await chat_service.publish_presence(team.mia.user, True)
        assert team.cleo.user.id in live.events("chat:presence")[0][0]
    finally:
        ws.manager._connections.clear()

    # A client taken off the linked project, but left in the list by mistake, gets nothing.
    await Project.find({"_id": team.project.id}).update({"$set": {"client_ids": []}})
    assert team.cleo.user.id in (await ChatGroup.get(g["id"])).client_ids
    live.sent.clear()
    await Notification.find({"user_id": team.cleo.user.id}).delete()
    await sent(client, team.mia, g, "after")
    await chat_service.typing(team.mia.user, g["id"])
    assert not any(team.cleo.user.id in to for to, _, _ in live.sent)
    assert (await client.get(f"/chat/groups/{g['id']}/messages", headers=team.cleo.headers)).status_code == 403
    assert (await say(client, team.cleo, g, "let me in")).status_code == 403
    assert (await client.get("/chat/unread", headers=team.cleo.headers)).json()["total"] == 0


async def test_linking_a_subfolder_and_task_chips(client, team, live):
    await add(client, team)
    g = await group(client, team.hana, team.mia, name="Loose")
    invite = await client.post(f"/chat/groups/{g['id']}/invites", headers=team.admin.headers)
    assert invite.status_code == 403  # admin not in it
    await ChatGroup.find({"name": "Loose"}).update({"$addToSet": {"client_ids": team.cleo.user.id}})
    r = await client.patch(f"/chat/groups/{g['id']}", json={"subfolder_id": str(team.design.id)}, headers=team.hana.headers)
    assert r.status_code == 200, r.text
    await Project.find({"_id": team.project.id}).update({"$set": {"client_ids": []}})
    await client.patch(f"/chat/groups/{g['id']}", json={"subfolder_id": None}, headers=team.hana.headers)
    r = await client.patch(f"/chat/groups/{g['id']}", json={"subfolder_id": str(team.design.id)}, headers=team.hana.headers)
    assert r.status_code == 409
