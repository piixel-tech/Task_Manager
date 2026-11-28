"""Stickers and GIFs in the chat box: search through Giphy, import the picked one as an image, and send it like a photo."""
import httpx
import pytest
import respx

from app.core.config import settings
from app.models import File
from tests.test_chat import group  # noqa: F401
from tests.test_tasks import team  # noqa: F401  (team is a fixture)

GIF = b"GIF89a\x01\x00\x01\x00\x00\x00\x00;"
MEDIA = "https://media2.giphy.com/media/abc/giphy.gif"


@pytest.fixture
def giphy(monkeypatch):
    monkeypatch.setattr(settings, "GIPHY_API_KEY", "test-key")
    with respx.mock(assert_all_called=False, assert_all_mocked=True, using="httpcore") as router:
        router.route(host="test").pass_through()
        yield router


def listing(n=2):
    return {
        "data": [{"id": f"g{i}", "title": f"Cat {i}", "images": {"downsized": {"url": MEDIA, "width": "200", "height": "100"}, "fixed_width_small": {"url": MEDIA}}} for i in range(n)],
        "pagination": {"total_count": 100},
    }


async def test_search_and_trending(client, team, giphy):
    route = giphy.get("https://api.giphy.com/v1/gifs/search").mock(return_value=httpx.Response(200, json=listing()))
    trending = giphy.get("https://api.giphy.com/v1/stickers/trending").mock(return_value=httpx.Response(200, json=listing(1)))
    r = await client.get("/chat/gifs", params={"q": "cat"}, headers=team.mia.headers)
    assert r.status_code == 200 and [i["id"] for i in r.json()["items"]] == ["g0", "g1"] and r.json()["next"] == 24
    assert route.calls.last.request.url.params["q"] == "cat" and route.calls.last.request.url.params["rating"] == "g"
    r = await client.get("/chat/gifs", params={"kind": "sticker"}, headers=team.mia.headers)  # no words: trending stickers
    assert r.status_code == 200 and len(r.json()["items"]) == 1 and trending.called


async def test_without_a_key_the_picker_says_so(client, team, monkeypatch):
    monkeypatch.setattr(settings, "GIPHY_API_KEY", "")
    r = await client.get("/chat/gifs", headers=team.mia.headers)
    assert r.status_code == 503 and r.json()["detail"] == "GIFs aren’t available right now."  # nothing technical for an employee
    r = await client.get("/chat/gifs", headers=team.admin.headers)
    assert r.status_code == 503 and "GIPHY_API_KEY" in r.json()["detail"]  # the admin is told what to set


async def test_a_picked_gif_becomes_an_image_everyone_in_the_chat_can_see(client, team, giphy):
    giphy.get(MEDIA).mock(return_value=httpx.Response(200, content=GIF, headers={"content-type": "image/gif"}))
    r = await client.post("/chat/gifs/import", json={"url": MEDIA, "kind": "gif", "title": "Cat 1"}, headers=team.mia.headers)
    assert r.status_code == 201, r.text
    asset = r.json()
    assert asset["mime"] == "image/gif" and asset["name"].startswith("gif-Cat-1") and (await File.get(asset["id"])).owner_id == team.mia.user.id
    g = await group(client, team.mia, team.max)
    sent = await client.post(f"/chat/groups/{g['id']}/messages", json={"type": "image", "file_id": asset["id"]}, headers=team.mia.headers)
    assert sent.status_code == 201 and sent.json()["file"]["id"] == asset["id"]
    got = (await client.get(f"/chat/groups/{g['id']}/messages", headers=team.max.headers)).json()["items"]
    assert [m["file"]["id"] for m in got if m["type"] == "image"] == [asset["id"]]  # the other person sees it too


async def test_only_giphy_files_can_be_imported(client, team, giphy):
    for url in ("https://evil.example.com/a.gif", "http://media.giphy.com/a.gif", "https://media.giphy.com.evil.com/a.gif", "file:///etc/passwd"):
        r = await client.post("/chat/gifs/import", json={"url": url}, headers=team.mia.headers)
        assert r.status_code == 422, url


def entry(i, kind="gif"):
    return {"id": f"g{i}", "kind": kind, "title": f"Cat {i}", "preview_url": MEDIA, "url": MEDIA, "width": 200, "height": 100}


async def test_favourites_are_kept_per_person_and_can_be_removed(client, team):
    mine = "/chat/gifs/mine"
    assert (await client.get(mine, headers=team.mia.headers)).json() == {"recent": [], "favourites": []}
    await client.put("/chat/gifs/favourites", json=entry(1), headers=team.mia.headers)
    r = await client.put("/chat/gifs/favourites", json=entry(2, "sticker"), headers=team.mia.headers)
    assert [f["id"] for f in r.json()["favourites"]] == ["g2", "g1"]  # newest first
    again = await client.put("/chat/gifs/favourites", json=entry(1), headers=team.mia.headers)
    assert [f["id"] for f in again.json()["favourites"]] == ["g1", "g2"]  # adding twice just moves it to the front
    assert (await client.get(mine, headers=team.max.headers)).json()["favourites"] == []  # someone else's list is their own
    gone = await client.delete("/chat/gifs/favourites/sticker/g2", headers=team.mia.headers)
    assert [f["id"] for f in gone.json()["favourites"]] == ["g1"]
    bad = {**entry(3), "url": "https://evil.example.com/a.gif"}
    assert (await client.put("/chat/gifs/favourites", json=bad, headers=team.mia.headers)).status_code == 422


async def test_sending_remembers_the_last_30_and_the_message_can_be_starred(client, team, giphy):
    giphy.get(MEDIA).mock(return_value=httpx.Response(200, content=GIF, headers={"content-type": "image/gif"}))
    last = None
    for i in range(32):
        body = {"url": MEDIA, "kind": "gif", "title": f"Cat {i}", "id": f"g{i}", "preview_url": MEDIA, "width": 200, "height": 100}
        last = await client.post("/chat/gifs/import", json=body, headers=team.mia.headers)
        assert last.status_code == 201
    assert last.json()["giphy"]["id"] == "g31"  # the file says which GIPHY item it is, so a chat message can offer the star
    recent = (await client.get("/chat/gifs/mine", headers=team.mia.headers)).json()["recent"]
    assert len(recent) == 30 and recent[0]["id"] == "g31" and recent[-1]["id"] == "g2"
    body = {"url": MEDIA, "kind": "gif", "id": "g5", "preview_url": MEDIA}
    await client.post("/chat/gifs/import", json=body, headers=team.mia.headers)  # sent again: moves to the front, no duplicate
    ids = [r["id"] for r in (await client.get("/chat/gifs/mine", headers=team.mia.headers)).json()["recent"]]
    assert ids[0] == "g5" and ids.count("g5") == 1
