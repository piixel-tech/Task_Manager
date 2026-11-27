"""Group icon and description, group admins with system messages, and the per-group notification choice."""
from app.models import Notification
from app.models.chat import ChatGroup, ChatMessage
from tests.test_chat import group, groups, live, msgs, sent, upload  # noqa: F401  (live is a fixture)
from tests.test_tasks import team  # noqa: F401  (team is a fixture)


def url(g, *rest):
    return "/".join([f"/chat/groups/{g['id']}", *rest])


async def lines(client, who, g):
    """The system lines of a chat, oldest first."""
    return [m["text"] for m in (await msgs(client, who, g))["items"] if m["type"] == "system"]


async def test_the_creator_is_the_admin_and_only_admins_manage_the_group(client, team, live):
    g = await group(client, team.mia, team.max, team.hana)
    assert g["admin_ids"] == [team.mia.id] and g["is_admin"] is True and g["can_manage"] is True
    mine = (await client.get(url(g), headers=team.max.headers)).json()
    assert mine["is_admin"] is False and mine["can_manage"] is False
    f = await upload(client, team.max, "pic.png", b"png", "image/png")
    for r in (
        await client.patch(url(g), json={"name": "Mine now"}, headers=team.max.headers),
        await client.patch(url(g), json={"description": "x"}, headers=team.max.headers),
        await client.put(url(g, "icon"), json={"file_id": f["id"]}, headers=team.max.headers),
        await client.delete(url(g, "icon"), headers=team.max.headers),
        await client.put(url(g, "admins", team.max.id), headers=team.max.headers),
        await client.delete(url(g, "admins", team.mia.id), headers=team.max.headers),
        await client.delete(url(g, "members", team.hana.id), headers=team.max.headers),
        await client.delete(url(g), headers=team.max.headers),
    ):
        assert r.status_code == 403, r.text
    # Non-admins can still add people and leave.
    assert (await client.post(url(g, "members"), json={"user_ids": [team.vic.id]}, headers=team.max.headers)).status_code == 200
    assert (await client.delete(url(g, "members", team.max.id), headers=team.max.headers)).status_code == 200


async def test_admins_make_and_remove_admins_and_the_chat_says_so(client, team, live):
    g = await group(client, team.mia, team.max)
    r = await client.put(url(g, "admins", team.max.id), headers=team.mia.headers)
    assert r.status_code == 200 and set(r.json()["admin_ids"]) == {team.mia.id, team.max.id}
    assert (await client.put(url(g, "admins", team.max.id), headers=team.mia.headers)).status_code == 200  # again: nothing new
    assert (await client.patch(url(g), json={"name": "Renamed"}, headers=team.max.headers)).status_code == 200  # the new admin can manage
    r = await client.delete(url(g, "admins", team.mia.id), headers=team.max.headers)
    assert r.status_code == 200 and r.json()["admin_ids"] == [team.max.id]
    assert (await client.delete(url(g, "admins", team.max.id), headers=team.max.headers)).status_code == 400  # the last admin stays
    assert (await client.delete(url(g, "admins", team.mia.id), headers=team.max.headers)).status_code == 404  # not an admin any more
    assert (await client.put(url(g, "admins", team.hana.id), headers=team.max.headers)).status_code == 422  # not in the group
    assert await lines(client, team.max, g) == [
        f"{team.mia.user.name} made {team.max.user.name} an admin",
        f'{team.max.user.name} renamed the group to “Renamed”',
        f"{team.max.user.name} removed {team.mia.user.name} as an admin",
    ]
    last = (await groups(client, team.mia))["Renamed"]["last_message"]
    assert last["preview"].endswith("as an admin")


async def test_description_is_saved_trimmed_and_announced_once(client, team, live):
    g = await group(client, team.mia, team.max)
    r = await client.patch(url(g), json={"description": "  Launch plans  "}, headers=team.mia.headers)
    assert r.json()["description"] == "Launch plans"
    await client.patch(url(g), json={"description": "Launch plans"}, headers=team.mia.headers)  # same again: quiet
    assert (await client.patch(url(g), json={"description": "x" * 501}, headers=team.mia.headers)).status_code == 422
    assert await lines(client, team.max, g) == [f"{team.mia.user.name} changed the group description"]
    assert (await client.patch(url(g), json={"description": ""}, headers=team.mia.headers)).json()["description"] == ""


async def test_icon_can_be_set_replaced_and_removed_by_an_admin(client, team, live):
    from app.models import File

    g = await group(client, team.mia, team.max)
    pic = await upload(client, team.mia, "a.png", b"png", "image/png")
    doc = await upload(client, team.mia, "a.txt", b"txt", "text/plain")
    theirs = await upload(client, team.max, "b.png", b"png", "image/png")
    assert (await client.put(url(g, "icon"), json={"file_id": doc["id"]}, headers=team.mia.headers)).status_code == 422  # not a picture
    assert (await client.put(url(g, "icon"), json={"file_id": theirs["id"]}, headers=team.mia.headers)).status_code == 422  # not hers
    r = await client.put(url(g, "icon"), json={"file_id": pic["id"]}, headers=team.mia.headers)
    assert r.status_code == 200 and r.json()["icon"]["id"] == pic["id"]
    assert (await client.get(url(g), headers=team.max.headers)).json()["icon"]["id"] == pic["id"]  # everyone sees it
    pic2 = await upload(client, team.mia, "c.png", b"png2", "image/png")
    await client.put(url(g, "icon"), json={"file_id": pic2["id"]}, headers=team.mia.headers)
    assert await File.find({"name": "a.png"}).count() == 0  # the old photo is not left behind
    r = await client.delete(url(g, "icon"), headers=team.mia.headers)
    assert r.json()["icon"] is None and await File.find({"name": "c.png"}).count() == 0
    assert await lines(client, team.max, g) == [
        f"{team.mia.user.name} changed the group icon",
        f"{team.mia.user.name} changed the group icon",
        f"{team.mia.user.name} removed the group icon",
    ]


async def test_when_the_last_admin_leaves_the_oldest_member_takes_over(client, team, live):
    from datetime import datetime, timedelta, timezone

    g = await group(client, team.mia, team.max, team.hana)
    old = await ChatGroup.get(g["id"])
    now = datetime.now(timezone.utc)
    old.joined_at = {team.mia.id: now - timedelta(days=9), team.max.id: now - timedelta(days=1), team.hana.id: now - timedelta(days=5)}
    await old.save()
    assert (await client.delete(url(g, "members", team.mia.id), headers=team.mia.headers)).status_code == 200
    after = (await client.get(url(g), headers=team.hana.headers)).json()
    assert after["admin_ids"] == [team.hana.id] and after["is_admin"] is True  # joined before Max
    assert await lines(client, team.hana, g) == [f"{team.mia.user.name} left", f"{team.hana.user.name} is now an admin"]
    # With another admin around nobody is promoted.
    await client.put(url(g, "admins", team.max.id), headers=team.hana.headers)
    await client.delete(url(g, "members", team.hana.id), headers=team.hana.headers)
    assert (await client.get(url(g), headers=team.max.headers)).json()["admin_ids"] == [team.max.id]
    # The only team member can't just walk away.
    r = await client.delete(url(g, "members", team.max.id), headers=team.max.headers)
    assert r.status_code == 400
    assert (await client.get(url(g), headers=team.max.headers)).status_code == 200


async def test_adding_and_removing_people_is_written_in_the_chat(client, team, live):
    g = await group(client, team.mia, team.max)
    await client.post(url(g, "members"), json={"user_ids": [team.hana.id]}, headers=team.max.headers)
    await client.delete(url(g, "members", team.hana.id), headers=team.mia.headers)
    assert await lines(client, team.mia, g) == [f"{team.max.user.name} added {team.hana.user.name}", f"{team.mia.user.name} removed {team.hana.user.name}"]


async def test_nobody_can_post_a_system_message_themselves(client, team, live):
    g = await group(client, team.mia, team.max)
    r = await client.post(url(g, "messages"), json={"type": "system", "body": "Mia made Max the boss"}, headers=team.mia.headers)
    assert r.status_code == 422
    assert await ChatMessage.find({"type": "system"}).count() == 0


async def test_mentions_only_keeps_group_chatter_out_of_the_bell_but_not_mentions(client, team, live):
    g = await group(client, team.mia, team.max, team.hana)
    r = await client.put(url(g, "notify"), json={"mode": "mentions"}, headers=team.max.headers)
    assert r.status_code == 200 and r.json()["notify_mode"] == "mentions"
    assert (await client.get(url(g), headers=team.hana.headers)).json()["notify_mode"] == "all"  # personal
    await Notification.find_all().delete()
    await client.patch(url(g), json={"name": "Renamed"}, headers=team.mia.headers)
    assert {n.user_id for n in await Notification.find_all().to_list()} == {team.hana.user.id}  # Max chose to hear only mentions
    await Notification.find_all().delete()
    mention = f'<p><span data-type="mention" data-id="{team.max.id}">@Max</span> hi</p>'
    await sent(client, team.mia, g, mention, html=True)
    assert [n.type for n in await Notification.find({"user_id": team.max.user.id}).to_list()] == ["mention"]
    assert (await client.put(url(g, "notify"), json={"mode": "all"}, headers=team.max.headers)).json()["notify_mode"] == "all"
    assert (await client.put(url(g, "notify"), json={"mode": "loud"}, headers=team.max.headers)).status_code == 422
    assert (await client.put(url(g, "notify"), json={"mode": "all"}, headers=team.cleo.headers)).status_code in (403, 404)


async def test_group_updates_cannot_be_forwarded_or_reacted_to_and_do_not_count_as_unread(client, team, live):
    g = await group(client, team.mia, team.max)
    other = await group(client, team.max, name="Elsewhere")
    await client.put(url(g, "admins", team.max.id), headers=team.mia.headers)
    (line,) = [m for m in (await msgs(client, team.max, g))["items"] if m["type"] == "system"]
    r = await client.post(f"/chat/messages/{line['id']}/forward", json={"group_ids": [other["id"]]}, headers=team.max.headers)
    assert r.status_code == 409
    r = await client.put(f"/chat/messages/{line['id']}/reactions", json={"emoji": "\U0001F44D"}, headers=team.max.headers)
    assert r.status_code == 409
    assert (await groups(client, team.max))["Design chat"]["unread_count"] == 0
