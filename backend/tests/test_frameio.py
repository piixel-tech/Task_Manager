"""Frame.io integration. Only Adobe's and Frame.io's HTTP endpoints are faked (respx); our API, database and webhook code are real."""
import json
import re
import time
from datetime import datetime, timedelta, timezone
from urllib.parse import parse_qs, urlparse

import httpx
import jwt
import pytest
import respx
from beanie import PydanticObjectId

from app.core.config import settings
from app.integrations import crypto
from app.integrations.frameio import changes, client as fclient
from app.models import ClientChange, IntegrationConnection, Notification, Task
from tests.test_tasks import make_task, team  # noqa: F401  (team is a fixture)

ACCOUNT = "acc-1"
FILE_ID = "11111111-2222-3333-4444-555555555555"
SECRET = "whsec-test"
API = "https://api.frame.io/v4"


@pytest.fixture(autouse=True)
def _keys(monkeypatch):
    monkeypatch.setattr(settings, "FRAMEIO_CLIENT_ID", "fio-client")
    monkeypatch.setattr(settings, "FRAMEIO_CLIENT_SECRET", "fio-secret")
    monkeypatch.setattr(settings, "PUBLIC_BASE_URL", "https://tm.example.com")
    monkeypatch.setattr(fclient, "RETRY_DELAYS", ())


@pytest.fixture
def frame():
    with respx.mock(assert_all_called=False) as router:
        yield router


async def connect_company(team, expires_in=3600):
    """A connected Frame.io for the team's company, as if an admin had finished the OAuth flow."""
    team.admin.user.company_id = team.project.company_id
    await team.admin.user.save()
    conn = IntegrationConnection(
        user_id=team.admin.user.id, provider="frameio", company_id=team.project.company_id, account="admin@frame.io",
        access_token=crypto.encrypt("access-1"), refresh_token=crypto.encrypt("refresh-1"),
        token_expires_at=datetime.now(timezone.utc) + timedelta(seconds=expires_in),
        config={"account_id": ACCOUNT, "account_name": "Piixel", "webhooks": [{"id": "wh-1", "workspace_id": "ws-1", "secret": crypto.encrypt(SECRET)}], "webhook_error": None},
    )
    await conn.insert()
    return conn


async def linked_task(client, team, frame):
    await connect_company(team)
    frame.get(f"{API}/accounts/{ACCOUNT}/files/{FILE_ID}").mock(
        return_value=httpx.Response(200, json={"data": {"id": FILE_ID, "name": "Promo.mp4", "type": "file", "project_id": "p-1", "view_url": f"https://next.frame.io/project/p-1/view/{FILE_ID}"}})
    )
    task = await make_task(client, team)
    r = await client.put(f"/tasks/{task['id']}/frameio", json={"url": f"https://next.frame.io/project/p-1/view/{FILE_ID}"}, headers=team.hana.headers)
    assert r.status_code == 200, r.text
    return r.json()


def comment(cid, text="Make the logo bigger", email="cleo@brand.com", name="Cleo Brand", timestamp="00:01:23:12", **extra):
    return {"data": {"id": cid, "file_id": FILE_ID, "text": text, "timestamp": timestamp, "owner": {"name": name, "email": email}, "created_at": "2026-01-01T00:00:00Z", "updated_at": "2026-01-01T00:00:00Z", "completed_at": None, "parent_id": None, **extra}}


def mock_comment(frame, cid, no_parent_field=False, **kw):
    body = comment(cid, **kw)
    if no_parent_field:
        body["data"].pop("parent_id")
    frame.get(f"{API}/accounts/{ACCOUNT}/comments/{cid}").mock(return_value=httpx.Response(200, json=body))


async def deliver(client, etype, cid, secret=SECRET, ts=None, account=ACCOUNT):
    body = json.dumps({"type": etype, "resource": {"id": cid, "type": "comment"}, "account": {"id": account}, "workspace": {"id": "ws-1"}}).encode()
    stamp = str(ts if ts is not None else int(time.time()))
    return await client.post(
        "/integrations/frameio/webhook", content=body,
        headers={"x-frameio-request-timestamp": stamp, "x-frameio-signature": changes.sign(secret, stamp, body), "content-type": "application/json"},
    )


# --- Connected apps ----------------------------------------------------------------------------------
async def test_only_admins_manage_the_company_frameio_but_everyone_on_the_team_can_connect_their_own(client, team):
    team.admin.user.company_id = team.project.company_id
    await team.admin.user.save()
    keys = lambda r: [a["key"] for a in r.json()]  # noqa: E731
    assert keys(await client.get("/integrations", headers=team.admin.headers)) == ["google", "frameio"]
    assert keys(await client.get("/integrations", headers=team.hana.headers)) == ["google", "frameio"]
    assert keys(await client.get("/integrations", headers=team.cleo.headers)) == ["google"]  # clients: Drive only
    card = next(a for a in (await client.get("/integrations", headers=team.hana.headers)).json() if a["key"] == "frameio")
    assert [(s["scope"], s["can_manage"]) for s in card["scopes"]] == [("personal", True)]  # no company connection yet, and not theirs to make
    assert (await client.post("/integrations/frameio/connect", params={"scope": "company"}, headers=team.hana.headers)).status_code == 403
    assert (await client.delete("/integrations/frameio", params={"scope": "company"}, headers=team.hana.headers)).status_code == 403
    assert (await client.delete("/integrations/frameio", headers=team.hana.headers)).status_code == 404  # their own: nothing connected yet


async def test_frameio_without_keys_says_so(client, team, monkeypatch):
    monkeypatch.setattr(settings, "FRAMEIO_CLIENT_ID", "")
    team.admin.user.company_id = team.project.company_id
    await team.admin.user.save()
    card = next(a for a in (await client.get("/integrations", headers=team.admin.headers)).json() if a["key"] == "frameio")
    assert card["configured"] is False and "Frame.io not configured" in card["setup_problem"]


async def test_connect_flow_stores_encrypted_tokens_and_makes_webhooks(client, team, frame):
    team.admin.user.company_id = team.project.company_id
    await team.admin.user.save()
    start = await client.post("/integrations/frameio/connect", headers=team.admin.headers)
    assert start.status_code == 200
    url = urlparse(start.json()["auth_url"])
    assert url.netloc == "ims-na1.adobelogin.com" and url.path == "/ims/authorize/v2"
    q = parse_qs(url.query)
    assert q["client_id"] == ["fio-client"] and "offline_access" in q["scope"][0]

    frame.post(fclient.TOKEN_URL).mock(return_value=httpx.Response(200, json={"access_token": "acc-tok", "refresh_token": "ref-tok", "expires_in": 86399}))
    frame.get(f"{API}/me").mock(return_value=httpx.Response(200, json={"data": {"id": "u1", "name": "Ada", "email": "ada@piixel.com"}}))
    frame.get(f"{API}/accounts").mock(return_value=httpx.Response(200, json={"data": [{"id": ACCOUNT, "display_name": "Piixel", "roles": ["admin"]}]}))
    frame.get(f"{API}/accounts/{ACCOUNT}/workspaces").mock(return_value=httpx.Response(200, json={"data": [{"id": "ws-1"}, {"id": "ws-2"}]}))
    made = frame.post(re.compile(rf"{API}/accounts/{ACCOUNT}/workspaces/ws-\d/webhooks")).mock(
        return_value=httpx.Response(201, json={"data": {"id": "wh-x", "secret": "shh"}})
    )
    r = await client.get("/integrations/frameio/callback", params={"code": "c", "state": q["state"][0]}, follow_redirects=False)
    assert r.status_code == 303 and "result=connected" in r.headers["location"]

    conn = await IntegrationConnection.find_one({"provider": "frameio"})
    assert conn.company_id == team.project.company_id and conn.account == "ada@piixel.com"
    assert "acc-tok" not in conn.access_token and crypto.decrypt(conn.access_token) == "acc-tok"
    assert crypto.decrypt(conn.config["webhooks"][0]["secret"]) == "shh" and len(conn.config["webhooks"]) == 2
    sent = json.loads(made.calls[0].request.content)["data"]
    assert sent["url"] == "https://tm.example.com/api/v1/integrations/frameio/webhook"
    assert sent["events"] == ["comment.created", "comment.updated", "comment.deleted", "comment.completed", "comment.uncompleted"]
    card = next(a for a in (await client.get("/integrations", headers=team.admin.headers)).json() if a["key"] == "frameio")
    assert card["connection"]["account"] == "ada@piixel.com" and "secret" not in json.dumps(card)


async def test_state_of_another_app_is_refused(client, team):
    team.admin.user.company_id = team.project.company_id
    await team.admin.user.save()
    now = datetime.now(timezone.utc)
    state = jwt.encode({"type": "integration_state", "sub": str(team.admin.user.id), "app": "google", "iat": now, "exp": now + timedelta(minutes=5)}, settings.JWT_SECRET, algorithm=settings.JWT_ALGORITHM)
    r = await client.get("/integrations/frameio/callback", params={"code": "c", "state": state}, follow_redirects=False)
    assert "result=error" in r.headers["location"]


async def test_expired_token_is_refreshed_and_rotated(client, team, frame):
    conn = await connect_company(team, expires_in=10)
    frame.post(fclient.TOKEN_URL).mock(return_value=httpx.Response(200, json={"access_token": "new-access", "refresh_token": "new-refresh", "expires_in": 3600}))
    seen = frame.get(f"{API}/accounts/{ACCOUNT}/files/{FILE_ID}").mock(return_value=httpx.Response(200, json={"data": {"id": FILE_ID, "name": "a.mp4", "type": "file"}}))
    from app.integrations.frameio import service

    await service.file_facts(conn, FILE_ID)
    assert seen.calls[0].request.headers["authorization"] == "Bearer new-access"
    fresh = await IntegrationConnection.get(conn.id)
    assert crypto.decrypt(fresh.refresh_token) == "new-refresh"


async def test_dead_login_marks_needs_reconnect(client, team, frame):
    conn = await connect_company(team, expires_in=0)
    frame.post(fclient.TOKEN_URL).mock(return_value=httpx.Response(400, json={"error": "invalid_grant"}))
    r = await client.post("/integrations/frameio/sync", headers=team.admin.headers)
    assert r.status_code == 200 and r.json()["status"] == "needs_reconnect"
    assert (await IntegrationConnection.get(conn.id)).status == "needs_reconnect"


# --- Linking a video ---------------------------------------------------------------------------------
async def test_link_a_video_by_url_reads_name_from_frameio(client, team, frame):
    task = await linked_task(client, team, frame)
    assert task["frameio"]["name"] == "Promo.mp4" and task["frameio"]["file_id"] == FILE_ID
    assert (await client.get(f"/tasks/{task['id']}", headers=team.mia.headers)).json()["frameio"]["name"] == "Promo.mp4"


async def test_link_rejects_junk_and_outsiders(client, team, frame):
    await connect_company(team)
    task = await make_task(client, team)
    assert (await client.put(f"/tasks/{task['id']}/frameio", json={"url": "https://example.com/x"}, headers=team.hana.headers)).status_code == 422
    assert (await client.put(f"/tasks/{task['id']}/frameio", json={"file_id": FILE_ID}, headers=team.ollie.headers)).status_code == 403
    assert (await client.put(f"/tasks/{task['id']}/frameio", json={"file_id": FILE_ID}, headers=team.cleo.headers)).status_code in (403, 404)


async def test_link_needs_a_connected_company(client, team):
    task = await make_task(client, team)
    r = await client.put(f"/tasks/{task['id']}/frameio", json={"file_id": FILE_ID}, headers=team.hana.headers)
    assert r.status_code == 409 and "Frame.io isn't connected" in r.json()["detail"]


async def test_unlink_keeps_collected_changes(client, team, frame):
    task = await linked_task(client, team, frame)
    mock_comment(frame, "c1")
    assert (await deliver(client, "comment.created", "c1")).status_code == 200
    r = await client.delete(f"/tasks/{task['id']}/frameio", headers=team.hana.headers)
    assert r.status_code == 200 and r.json()["frameio"] is None
    assert len(await ClientChange.find_all().to_list()) == 1


# --- The webhook -------------------------------------------------------------------------------------
async def test_webhook_rejects_bad_signature_old_timestamp_and_unknown_account(client, team, frame):
    task = await linked_task(client, team, frame)
    mock_comment(frame, "c1")
    assert (await deliver(client, "comment.created", "c1", secret="wrong")).status_code == 401
    assert (await deliver(client, "comment.created", "c1", ts=int(time.time()) - 3600)).status_code == 401
    assert (await deliver(client, "comment.created", "c1", account="someone-else")).status_code == 401
    assert (await client.post("/integrations/frameio/webhook", content=b"not json")).status_code == 400
    assert await ClientChange.find({"task_id": PydanticObjectId(task["id"])}).count() == 0


async def test_client_comment_becomes_a_checklist_item_and_tells_assignee_and_head(client, team, frame):
    task = await linked_task(client, team, frame)
    mock_comment(frame, "c1")
    assert (await deliver(client, "comment.created", "c1")).status_code == 200

    items = (await client.get(f"/tasks/{task['id']}/client-changes", headers=team.mia.headers)).json()
    assert len(items) == 1
    item = items[0]
    assert item["text"] == "Make the logo bigger" and item["author_name"] == "Cleo Brand"
    assert item["timecode"] == "00:01:23" and item["seconds"] == 83 and item["done"] is False
    assert item["link"] == f"https://next.frame.io/project/p-1/view/{FILE_ID}?t=83"

    got = await Notification.find({"type": "client_change"}).to_list()
    assert {n.user_id for n in got} == {team.mia.user.id, team.hana.user.id}  # assignee + the subfolder's head
    assert got[0].body == "Cleo Brand requested a change at 01:23 on Promo.mp4: Make the logo bigger"
    assert all(n.link.endswith(f"/tasks/{task['id']}?change={item['id']}") for n in got)

    shown = (await client.get(f"/tasks/{task['id']}", headers=team.hana.headers)).json()  # the head can open it
    assert shown["client_changes_open"] == 1 and shown["client_changes_total"] == 1


async def test_comment_from_a_company_email_is_ignored(client, team, frame):
    task = await linked_task(client, team, frame)
    mock_comment(frame, "c1", email=team.mia.user.email)
    await deliver(client, "comment.created", "c1")
    domain = team.mia.user.email.split("@")[1]
    mock_comment(frame, "c2", email=f"someone@{domain}")
    await deliver(client, "comment.created", "c2")
    assert await ClientChange.find({"task_id": PydanticObjectId(task["id"])}).count() == 0
    assert await Notification.find({"type": "client_change"}).count() == 0


async def test_redelivery_does_nothing_twice(client, team, frame):
    task = await linked_task(client, team, frame)
    mock_comment(frame, "c1")
    for _ in range(3):
        assert (await deliver(client, "comment.created", "c1")).status_code == 200
    assert await ClientChange.find({"task_id": PydanticObjectId(task["id"])}).count() == 1
    assert await Notification.find({"type": "client_change"}).count() == 2


async def test_unlinked_video_is_ignored(client, team, frame):
    await connect_company(team)
    mock_comment(frame, "c1")
    assert (await deliver(client, "comment.created", "c1")).status_code == 200
    assert await ClientChange.find_all().count() == 0


async def test_replies_are_threaded_and_team_replies_make_no_items(client, team, frame):
    task = await linked_task(client, team, frame)
    mock_comment(frame, "c1")
    await deliver(client, "comment.created", "c1")
    mock_comment(frame, "r1", text="Also the colour", parent_id="c1", timestamp=None)
    await deliver(client, "comment.created", "r1")
    mock_comment(frame, "r2", text="On it", parent_id="c1", email=team.mia.user.email, name="Mia", timestamp=None)
    await deliver(client, "comment.created", "r2")
    items = (await client.get(f"/tasks/{task['id']}/client-changes", headers=team.mia.headers)).json()
    assert len(items) == 1
    assert [(r["text"], r["is_team"]) for r in items[0]["replies"]] == [("Also the colour", False), ("On it", True)]
    assert await Notification.find({"type": "client_change"}).count() == 2  # only the item itself told anyone


async def test_reply_found_through_the_comment_list_when_the_comment_has_no_parent_field(client, team, frame):
    task = await linked_task(client, team, frame)
    mock_comment(frame, "c1")
    await deliver(client, "comment.created", "c1")
    mock_comment(frame, "r1", text="Reply text", timestamp=None, no_parent_field=True)
    frame.get(f"{API}/accounts/{ACCOUNT}/files/{FILE_ID}/comments").mock(
        return_value=httpx.Response(200, json={"data": [{"id": "c1", "replies": [{"id": "r1"}]}], "links": {}})
    )
    await deliver(client, "comment.created", "r1")
    items = (await client.get(f"/tasks/{task['id']}/client-changes", headers=team.mia.headers)).json()
    assert len(items) == 1 and items[0]["replies"][0]["text"] == "Reply text"


async def test_completed_uncompleted_updated_deleted_keep_the_item_in_step(client, team, frame):
    task = await linked_task(client, team, frame)
    mock_comment(frame, "c1")
    await deliver(client, "comment.created", "c1")
    path = f"/tasks/{task['id']}/client-changes"
    get = lambda: client.get(path, headers=team.mia.headers)  # noqa: E731

    mock_comment(frame, "c1", completed_at="2026-01-02T00:00:00Z")
    await deliver(client, "comment.completed", "c1")
    assert (await get()).json()[0]["done"] is True
    mock_comment(frame, "c1", completed_at=None, updated_at="2026-01-03T00:00:00Z")
    await deliver(client, "comment.uncompleted", "c1")
    assert (await get()).json()[0]["done"] is False

    mock_comment(frame, "c1", text="Logo bigger, and red", timestamp="00:02:05:00", updated_at="2026-01-04T00:00:00Z", text_edited_at="2026-01-04T00:00:00Z")
    await deliver(client, "comment.updated", "c1")
    row = (await get()).json()[0]
    assert row["text"] == "Logo bigger, and red" and row["timecode"] == "00:02:05" and row["link"].endswith("?t=125")

    await deliver(client, "comment.deleted", "c1")
    assert (await get()).json() == []


async def test_ticking_in_task_manager_is_local(client, team, frame):
    task = await linked_task(client, team, frame)
    mock_comment(frame, "c1")
    await deliver(client, "comment.created", "c1")
    item = (await client.get(f"/tasks/{task['id']}/client-changes", headers=team.mia.headers)).json()[0]
    r = await client.patch(f"/tasks/{task['id']}/client-changes/{item['id']}", json={"done": True}, headers=team.mia.headers)
    assert r.json()["done"] is True
    assert (await client.patch(f"/tasks/{task['id']}/client-changes/{item['id']}", json={"done": True}, headers=team.ollie.headers)).status_code == 403


async def test_deleting_the_task_removes_its_changes(client, team, frame):
    task = await linked_task(client, team, frame)
    mock_comment(frame, "c1")
    await deliver(client, "comment.created", "c1")
    assert (await client.delete(f"/tasks/{task['id']}", headers=team.hana.headers)).status_code == 204
    assert await ClientChange.find_all().count() == 0
    assert await Task.find_all().count() == 0


# --- Pure helpers ------------------------------------------------------------------------------------
def test_timecodes():
    assert changes.seconds_of("01:02:03:04") == 3723 and changes.hms(3723) == "01:02:03"
    assert changes.seconds_of(48 * 5) == 10 and changes.seconds_of("120") == 5
    assert changes.seconds_of(None) is None and changes.seconds_of("garbage") is None
    assert changes.short(83) == "01:23" and changes.short(3723) == "1:02:03"


def test_signature_window():
    body = b"{}"
    sig = changes.sign("s", "1000", body)
    assert changes.signature_ok(["s"], "1000", sig, body, now=1200)
    assert not changes.signature_ok(["s"], "1000", sig, body, now=1400)
    assert not changes.signature_ok(["other"], "1000", sig, body, now=1000)
    assert not changes.signature_ok(["s"], None, sig, body)
