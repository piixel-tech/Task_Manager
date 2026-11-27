"""One-to-one chats: start or reopen with one person; no group settings; each side sees the other's name."""
from app.models.chat import ChatGroup
from tests.test_chat import groups, live, msgs, sent  # noqa: F401  (live is a fixture)
from tests.test_tasks import team  # noqa: F401  (team is a fixture)


async def open_dm(client, who, other):
    return await client.post("/chat/direct", json={"user_id": other.id}, headers=who.headers)


async def test_starting_a_direct_chat_shows_each_person_the_other_ones_name(client, team, live):
    r = await open_dm(client, team.mia, team.max)
    assert r.status_code == 200
    g = r.json()
    assert g["direct"] is True and g["name"] == team.max.user.name and {m["id"] for m in g["members"]} == {team.mia.id, team.max.id}
    assert g["can_manage"] is False and g["is_admin"] is False
    mine = (await client.get(f"/chat/groups/{g['id']}", headers=team.max.headers)).json()
    assert mine["name"] == team.mia.user.name  # Max sees Mia
    assert [x["name"] for x in (await client.get("/chat/groups", headers=team.max.headers)).json()] == [team.mia.user.name]
    assert live.events("chat:group")  # both apps hear about it


async def test_asking_again_opens_the_same_chat_from_either_side(client, team, live):
    a = (await open_dm(client, team.mia, team.max)).json()
    b = (await open_dm(client, team.mia, team.max)).json()
    c = (await open_dm(client, team.max, team.mia)).json()
    assert a["id"] == b["id"] == c["id"]
    assert await ChatGroup.find({"direct": True}).count() == 1
    other = (await open_dm(client, team.mia, team.hana)).json()
    assert other["id"] != a["id"]  # a different person is a different chat


async def test_you_can_write_in_it_and_only_the_two_of_you_can_read_it(client, team, live):
    g = (await open_dm(client, team.mia, team.max)).json()
    await sent(client, team.mia, g, "just us")
    assert [m["text"] for m in (await msgs(client, team.max, g))["items"]] == ["just us"]
    assert (await client.get(f"/chat/groups/{g['id']}/messages", headers=team.hana.headers)).status_code in (403, 404)
    assert (await groups(client, team.max))[team.mia.user.name]["last_message"]["preview"] == "just us"


async def test_a_direct_chat_is_checked(client, team, live):
    assert (await open_dm(client, team.mia, team.mia)).status_code == 422  # yourself
    assert (await client.post("/chat/direct", json={"user_id": "000000000000000000000000"}, headers=team.mia.headers)).status_code == 422
    assert (await client.post("/chat/direct", json={"user_id": team.max.id})).status_code == 401
    assert (await open_dm(client, team.vic, team.mia)).status_code in (200, 403)  # staff only: see the next test for clients


async def test_a_direct_chat_has_no_group_settings(client, team, live):
    g = (await open_dm(client, team.mia, team.max)).json()
    url = f"/chat/groups/{g['id']}"
    for r in (
        await client.patch(url, json={"name": "Renamed"}, headers=team.mia.headers),
        await client.post(f"{url}/members", json={"user_ids": [team.hana.id]}, headers=team.mia.headers),
        await client.delete(f"{url}/members/{team.mia.id}", headers=team.mia.headers),
        await client.put(f"{url}/admins/{team.max.id}", headers=team.mia.headers),
        await client.delete(url, headers=team.mia.headers),
    ):
        assert r.status_code in (403, 409), r.text
    assert (await client.get(url, headers=team.mia.headers)).status_code == 200  # still there
    assert (await client.put(f"{url}/archive", headers=team.mia.headers)).json()["archived"] is True  # archive is how you tidy it
