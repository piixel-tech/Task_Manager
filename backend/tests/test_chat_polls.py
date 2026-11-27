"""Polls in chats: create, vote (one answer or several), who voted for what, live updates, previews."""
from tests.test_chat import group, groups, live, msgs  # noqa: F401  (live is a fixture)
from tests.test_tasks import team  # noqa: F401  (team is a fixture)


def base(g):
    return f"/chat/groups/{g['id']}"


async def poll(client, who, g, question="Lunch?", options=("Pizza", "Sushi", "Salad"), **extra):
    r = await client.post(f"{base(g)}/polls", json={"question": question, "options": list(options), **extra}, headers=who.headers)
    assert r.status_code == 201, r.text
    return r.json()


async def vote(client, who, message, *option_ids):
    return await client.put(f"/chat/messages/{message['id']}/poll/vote", json={"option_ids": list(option_ids)}, headers=who.headers)


async def test_a_poll_is_a_message_with_options_and_no_votes(client, team, live):
    g = await group(client, team.mia, team.max)
    m = await poll(client, team.mia, g)
    assert m["type"] == "poll" and m["poll"]["question"] == "Lunch?" and m["poll"]["multiple"] is False
    assert [(o["id"], o["text"], o["voter_ids"]) for o in m["poll"]["options"]] == [("o1", "Pizza", []), ("o2", "Sushi", []), ("o3", "Salad", [])]
    assert (await groups(client, team.max))["Design chat"]["last_message"]["preview"] == "\U0001F4CA Poll: Lunch?"
    pushed = live.events("chat:message")
    assert pushed and pushed[-1][1]["poll"]["question"] == "Lunch?"


async def test_polls_are_checked(client, team, live):
    g = await group(client, team.mia, team.max)
    bad = [
        {"question": "", "options": ["a", "b"]},
        {"question": "Q", "options": ["only one"]},
        {"question": "Q", "options": [str(i) for i in range(11)]},
        {"question": "Q", "options": ["a", "A"]},  # same option twice
        {"question": "Q", "options": ["a", "  "]},
    ]
    for body in bad:
        assert (await client.post(f"{base(g)}/polls", json=body, headers=team.mia.headers)).status_code == 422, body
    ten = await poll(client, team.mia, g, options=[f"Option {i}" for i in range(10)])
    assert len(ten["poll"]["options"]) == 10
    # Polls are not made through the ordinary send, and outsiders cannot start one.
    assert (await client.post(f"{base(g)}/messages", json={"type": "poll", "body": "x"}, headers=team.mia.headers)).status_code == 422
    assert (await client.post(f"{base(g)}/polls", json={"question": "Q", "options": ["a", "b"]}, headers=team.cleo.headers)).status_code in (403, 404)


async def test_voting_changes_and_takes_back_a_vote_and_everyone_sees_it_live(client, team, live):
    g = await group(client, team.mia, team.max, team.hana)
    m = await poll(client, team.mia, g)
    live.sent.clear()
    r = await vote(client, team.max, m, "o2")
    assert r.status_code == 200
    by = {o["id"]: o["voter_ids"] for o in r.json()["poll"]["options"]}
    assert by == {"o1": [], "o2": [team.max.id], "o3": []}
    (to, data), = live.events("chat:message_update")
    assert to == {team.mia.user.id, team.max.user.id, team.hana.user.id} and data["poll"]["options"][1]["voter_ids"] == [team.max.id]

    await vote(client, team.mia, m, "o2")
    r = await vote(client, team.max, m, "o1")  # changes his mind
    by = {o["id"]: o["voter_ids"] for o in r.json()["poll"]["options"]}
    assert by["o1"] == [team.max.id] and by["o2"] == [team.mia.id]
    again = await vote(client, team.max, m, "o1")  # the same vote twice counts once
    assert [o["voter_ids"] for o in again.json()["poll"]["options"]][0] == [team.max.id]
    r = await vote(client, team.max, m)  # takes it back
    assert all(team.max.id not in o["voter_ids"] for o in r.json()["poll"]["options"])
    seen = (await msgs(client, team.hana, g))["items"][0]["poll"]["options"]
    assert seen[1]["voter_ids"] == [team.mia.id]


async def test_one_answer_unless_the_poll_allows_several(client, team, live):
    g = await group(client, team.mia, team.max)
    single = await poll(client, team.mia, g)
    assert (await vote(client, team.max, single, "o1", "o2")).status_code == 422
    assert (await vote(client, team.max, single, "o9")).status_code == 422  # not an option
    multi = await poll(client, team.mia, g, question="Which days?", multiple=True)
    r = await vote(client, team.max, multi, "o1", "o3")
    assert [o["voter_ids"] for o in r.json()["poll"]["options"]] == [[team.max.id], [], [team.max.id]]
    r = await vote(client, team.max, multi, "o2", "o3")  # replaces the earlier set
    assert [o["voter_ids"] for o in r.json()["poll"]["options"]] == [[], [team.max.id], [team.max.id]]


async def test_only_people_in_the_chat_vote_and_deleted_or_other_messages_are_refused(client, team, live):
    g = await group(client, team.mia, team.max)
    m = await poll(client, team.mia, g)
    assert (await vote(client, team.cleo, m, "o1")).status_code in (403, 404)
    text = (await client.post(f"{base(g)}/messages", json={"body": "hi"}, headers=team.mia.headers)).json()
    assert (await vote(client, team.max, text, "o1")).status_code == 409
    assert (await client.post(f"/chat/messages/{m['id']}/forward", json={"group_ids": [g["id"]]}, headers=team.max.headers)).status_code == 409
    await client.delete(f"/chat/messages/{m['id']}", params={"scope": "everyone"}, headers=team.mia.headers)
    assert (await vote(client, team.max, m, "o1")).status_code == 409
    shown = (await msgs(client, team.max, g))["items"]
    assert shown[0]["deleted"] is True and shown[0]["poll"] is None


async def test_a_retried_poll_is_not_posted_twice(client, team, live):
    g = await group(client, team.mia, team.max)
    a = await poll(client, team.mia, g, client_id="poll-12345678")
    b = await poll(client, team.mia, g, client_id="poll-12345678")
    assert a["id"] == b["id"] and len((await msgs(client, team.max, g))["items"]) == 1
