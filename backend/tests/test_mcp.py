"""MCP: AI apps reading Task Manager with a personal access token (MCP_SPEC.md sections 1, 2, 3B and 4)."""
import json
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone

import httpx
import pytest
import pytest_asyncio

import app.mcp_server as mcp_server
from app.core.db import DOCUMENT_MODELS
from app.core.timeutil import today_local
from app.main import app
from app.models import Asset, McpLog, McpToken, Project, Subfolder, TimeLog, User
from tests.test_chat import group, live, sent  # noqa: F401  (live is a fixture)
from tests.test_tasks import make_task, team  # noqa: F401  (team is a fixture)

EVERYONE = {
    "whoami", "list_projects", "get_project", "list_tasks", "get_task", "list_approvals", "list_deliverables", "list_requirements",
    "get_calendar", "search_chats", "list_unread", "list_notifications",
}
TEAM_ONLY = {"my_timer", "my_time_log", "team_status_today", "my_leave", "list_assets"}
ADMIN_ONLY = {"working_now", "monthly_report_summary", "team_attendance", "pending_leave_requests"}


def day(offset=0):
    return (today_local() + timedelta(days=offset)).isoformat()


@pytest.fixture(autouse=True)
def fresh_limits():
    mcp_server._calls.clear()


class Ai:
    """An AI app talking to /mcp with one token."""

    def __init__(self, http, token):
        self.http, self.token = http, token

    async def raw(self, method, params=None):
        return await self.http.post(
            "/mcp",
            json={"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}},
            headers={"Authorization": f"Bearer {self.token}", "Accept": "application/json, text/event-stream", "User-Agent": "test-ai/1.0"},
        )

    async def tools(self):
        r = await self.raw("tools/list")
        assert r.status_code == 200, r.text
        return {t["name"]: t for t in r.json()["result"]["tools"]}

    async def call(self, name, **arguments):
        """(worked, answer): the parsed JSON, or the refusal text."""
        r = await self.raw("tools/call", {"name": name, "arguments": arguments})
        assert r.status_code == 200, r.text
        result = r.json()["result"]
        text = result["content"][0]["text"]
        return (False, text) if result.get("isError") else (True, json.loads(text))

    async def ok(self, name, **arguments):
        worked, answer = await self.call(name, **arguments)
        assert worked, (name, answer)
        return answer


@asynccontextmanager
async def server():
    async with mcp_server.endpoint.running():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as http:
            yield http


async def switch(client, team, enabled=True, **roles):
    r = await client.put("/ai/settings", json={"enabled": enabled, "roles": roles}, headers=team.admin.headers)
    assert r.status_code == 200, r.text


async def token_for(client, who, name="Claude Code", expires="90"):
    r = await client.post("/me/ai-tokens", json={"name": name, "expires": expires}, headers=who.headers)
    assert r.status_code == 201, r.text
    return r.json()


@pytest_asyncio.fixture
async def world(client, team, live):  # noqa: F811
    """AI apps on; Cleo is a client of the project; a task, a hidden task, a timer session, a link and a chat message."""
    long_ago = datetime.now(timezone.utc) - timedelta(days=70)
    await User.find_all().update({"$set": {"created_at": long_ago}})
    r = await client.patch(f"/projects/{team.project.id}", json={"client_ids": [team.cleo.id]}, headers=team.admin.headers)
    assert r.status_code == 200, r.text
    task = await make_task(client, team, due_date=day(3))
    r = await client.patch(f"/tasks/{task['id']}/client-visibility", json={"client_visible": True}, headers=team.admin.headers)  # new tasks start hidden
    assert r.status_code == 200, r.text
    secret = await make_task(client, team, title="Internal only")
    r = await client.patch(f"/tasks/{secret['id']}/client-visibility", json={"client_visible": False}, headers=team.admin.headers)
    assert r.status_code == 200, r.text
    await Subfolder.find({"_id": team.video.id}).update({"$set": {"client_visible": False}})
    started = datetime.now(timezone.utc) - timedelta(minutes=30)
    await TimeLog(task_id=task["id"], user_id=team.mia.user.id, subfolder_id=team.design.id, started_at=started, ended_at=started + timedelta(minutes=10), seconds=600, running=False).insert()
    await Asset(project_id=team.project.id, subfolder_id=team.design.id, name="Moodboard", source="link", group="link", url="https://example.com/board", uploaded_by=team.mia.user.id).insert()
    chat = await group(client, team.hana, team.mia)
    await sent(client, team.hana, chat, "the banner is ready")
    await switch(client, team)
    team.task, team.secret, team.chat = task, secret, chat
    return team


def every_call(w, who):
    """Arguments for each tool, so all of them can be run."""
    calls = {
        "whoami": {}, "list_projects": {}, "get_project": {"project_id": str(w.project.id)}, "list_tasks": {},
        "get_task": {"task_id": w.task["id"]}, "list_approvals": {"status": "all"}, "list_deliverables": {}, "list_requirements": {},
        "get_calendar": {"date_from": day(-10), "date_to": day(10)}, "search_chats": {"text": "banner"}, "list_unread": {}, "list_notifications": {},
    }
    if who != "client":
        calls |= {
            "my_timer": {}, "my_time_log": {"date_from": day(-7), "date_to": day()}, "team_status_today": {}, "my_leave": {},
            "list_assets": {"project_id": str(w.project.id)},
        }
    if who == "admin":
        last_month = (today_local().replace(day=1) - timedelta(days=1)).strftime("%Y-%m")
        calls |= {
            "working_now": {}, "monthly_report_summary": {"person": "Mia", "month": last_month},
            "team_attendance": {"date_from": day(-10), "date_to": day()}, "pending_leave_requests": {},
        }
    return calls


async def snapshot():
    """Every stored document, except the two things MCP may write."""
    shot = {}
    for model in DOCUMENT_MODELS:
        if model is McpLog:
            continue
        rows = await model.get_motor_collection().find({}).to_list(None)
        if model is McpToken:
            rows = [{k: v for k, v in r.items() if k != "last_used_at"} for r in rows]
        shot[model.__name__] = sorted(repr(r) for r in rows)
    return shot


# --- Tokens and the switch ----------------------------------------------------------------------------
async def test_off_until_an_admin_turns_it_on(client, team):
    assert (await client.get("/ai/settings", headers=team.admin.headers)).json()["enabled"] is False
    r = await client.post("/me/ai-tokens", json={"name": "x"}, headers=team.mia.headers)
    assert r.status_code == 403
    assert (await client.get("/me/ai-tokens", headers=team.mia.headers)).json() == {"enabled": False, "tokens": []}
    for who in (team.mia, team.cleo):
        assert (await client.get("/ai/settings", headers=who.headers)).status_code == 403
        assert (await client.put("/ai/settings", json={"enabled": True, "roles": {}}, headers=who.headers)).status_code == 403
        assert (await client.get("/ai/log", headers=who.headers)).status_code == 403


async def test_a_token_is_shown_once_stored_hashed_and_useless_elsewhere(client, world):
    made = await token_for(client, world.mia)
    assert made["token"].startswith("tm_pat_")
    row = await McpToken.get(made["id"])
    assert made["token"] not in repr(row.model_dump())
    listed = (await client.get("/me/ai-tokens", headers=world.mia.headers)).json()
    assert [t["name"] for t in listed["tokens"]] == ["Claude Code"]
    assert "token" not in listed["tokens"][0] and "token_hash" not in listed["tokens"][0]
    assert (await client.get("/auth/me", headers={"Authorization": f"Bearer {made['token']}"})).status_code == 401  # not for the app itself
    assert (await client.delete(f"/me/ai-tokens/{made['id']}", headers=world.max.headers)).status_code == 404  # not someone else's


async def test_no_token_a_bad_one_and_wrong_method(client, world):
    made = await token_for(client, world.mia)
    async with server() as http:
        for headers in ({}, {"Authorization": "Bearer tm_pat_nope"}, world.mia.headers):  # an app sign-in is not an AI token
            r = await http.post("/mcp", json={}, headers=headers)
            assert r.status_code == 401 and r.headers["www-authenticate"].startswith("Bearer")
        r = await http.get("/mcp", headers={"Authorization": f"Bearer {made['token']}"})
        assert r.status_code == 405
        r = await Ai(http, made["token"]).raw("initialize", {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "t", "version": "1"}})
        assert r.json()["result"]["serverInfo"]["name"] == "Task Manager"


async def test_each_role_sees_only_its_tools(client, world):
    tokens = {who: (await token_for(client, getattr(world, who)))["token"] for who in ("admin", "mia", "cleo")}
    async with server() as http:
        seen = {who: await Ai(http, t).tools() for who, t in tokens.items()}
        assert set(seen["admin"]) == EVERYONE | TEAM_ONLY | ADMIN_ONLY
        assert set(seen["mia"]) == EVERYONE | TEAM_ONLY
        assert set(seen["cleo"]) == EVERYONE
        assert all(t["annotations"]["readOnlyHint"] is True for t in seen["admin"].values())
        worked, text = await Ai(http, tokens["mia"]).call("working_now")
        assert not worked and "Unknown tool" in text
        worked, _ = await Ai(http, tokens["cleo"]).call("my_timer")
        assert not worked


# --- The tools ------------------------------------------------------------------------------------------
async def test_every_tool_answers_and_changes_nothing(client, world):
    tokens = {who: (await token_for(client, getattr(world, who)))["token"] for who in ("admin", "mia", "cleo")}
    before = await snapshot()
    async with server() as http:
        for who, role in (("admin", "admin"), ("mia", "employee"), ("cleo", "client")):
            ai = Ai(http, tokens[who])
            for name, arguments in every_call(world, role).items():
                answer = await ai.ok(name, **arguments)
                assert answer["timezone"] == "Asia/Kolkata", name
                if role == "client":
                    assert "@example.com" not in json.dumps(answer), name
    after = await snapshot()
    assert [k for k in before if before[k] != after[k]] == []  # no absent days, report snapshots or anything else
    assert await McpLog.find_all().count() > 40


async def test_an_employee_gets_their_own_data(client, world):
    token = (await token_for(client, world.mia))["token"]
    async with server() as http:
        ai = Ai(http, token)
        assert (await ai.ok("whoami"))["name"] == "Mia Member"
        tasks = await ai.ok("list_tasks", assigned_to_me=True, limit=1)
        assert tasks["total"] == 2 and len(tasks["items"]) == 1 and tasks["next_offset"] == 1
        log = await ai.ok("my_time_log", date_from=day(-7), date_to=day())
        assert log["total_seconds"] == 600 and log["items"][0]["started_at"].endswith("+05:30")
        assert (await ai.ok("my_timer"))["tracked_today_seconds"] in (0, 600)  # 0 only just after midnight
        assets = await ai.ok("list_assets", project_id=str(world.project.id))
        assert assets["items"][0]["link"] == "https://example.com/board"
        found = await ai.ok("search_chats", text="banner")
        assert found["items"][0]["from"] == "Hana Head"
        worked, _ = await ai.call("list_tasks", limit=51)
        assert not worked


async def test_an_outsider_sees_none_of_it(client, world):
    token = (await token_for(client, world.ollie))["token"]
    async with server() as http:
        ai = Ai(http, token)
        assert [p["name"] for p in (await ai.ok("list_projects"))["items"]] == ["Other"]
        assert (await ai.ok("list_tasks"))["total"] == 0
        assert (await ai.ok("search_chats", text="banner"))["items"] == []
        for name, arguments in (("get_project", {"project_id": str(world.project.id)}), ("list_assets", {"project_id": str(world.project.id)})):
            worked, _ = await ai.call(name, **arguments)
            assert not worked, name
        worked, answer = await ai.call("get_task", task_id=world.task["id"])
        assert not worked or answer["i_can_open_it"] is False and answer["description"] == ""


async def test_a_client_never_sees_hidden_work(client, world):
    token = (await token_for(client, world.cleo))["token"]
    async with server() as http:
        ai = Ai(http, token)
        tasks = await ai.ok("list_tasks")
        assert [t["title"] for t in tasks["items"]] == ["Write homepage copy"]
        projects = await ai.ok("list_projects")
        assert [s["name"] for s in projects["items"][0]["subfolders"]] == ["Design"]
        overview = await ai.ok("get_project", project_id=str(world.project.id))
        assert "Video" not in json.dumps(overview)
        worked, _ = await ai.call("get_task", task_id=world.secret["id"])
        assert not worked
        detail = await ai.ok("get_task", task_id=world.task["id"])
        assert "comments" not in detail and "total_tracked_seconds" not in detail
        assert (await ai.ok("search_chats", text="banner"))["items"] == []  # not in that chat
        for name, arguments in every_call(world, "client").items():
            text = json.dumps(await ai.ok(name, **arguments))
            assert "Internal only" not in text and "tracked" not in text, name


async def test_time_logs_follow_what_the_person_can_still_see(client, world):
    token = (await token_for(client, world.mia))["token"]
    await Subfolder.find({"_id": world.design.id}).update({"$pull": {"member_ids": world.mia.user.id}})
    for task_id in (world.task["id"], world.secret["id"]):
        r = await client.patch(f"/tasks/{task_id}", json={"assignee_id": world.max.id}, headers=world.admin.headers)
        assert r.status_code == 200, r.text
    async with server() as http:
        log = await Ai(http, token).ok("my_time_log", date_from=day(-7), date_to=day())
        assert log["total"] == 0 and log["total_seconds"] == 0


# --- Stopping access ------------------------------------------------------------------------------------
async def works(http, token):
    return (await Ai(http, token).raw("tools/list")).status_code


async def test_revoking_expiry_and_the_switch_stop_it_at_once(client, world):
    first, second = await token_for(client, world.mia, "One"), await token_for(client, world.mia, "Two", "never")
    async with server() as http:
        assert await works(http, first["token"]) == 200
        assert (await client.delete(f"/me/ai-tokens/{first['id']}", headers=world.mia.headers)).status_code == 204
        assert await works(http, first["token"]) == 401

        await switch(client, world, employee=False)
        assert await works(http, second["token"]) == 403
        await switch(client, world, False, employee=True)
        assert await works(http, second["token"]) == 403
        await switch(client, world)
        assert await works(http, second["token"]) == 200

        await McpToken.find({"name": "Two"}).update({"$set": {"expires_at": datetime.now(timezone.utc) - timedelta(seconds=1)}})
        assert await works(http, second["token"]) == 401


async def test_password_changes_and_signing_out_everywhere_revoke_tokens(client, world):
    async def check(person, do):
        token = (await token_for(client, person))["token"]
        r = await do()
        assert r.status_code < 300, r.text
        assert await McpToken.find({"user_id": person.user.id}).count() == 0
        assert await works(http, token) == 401

    async with server() as http:
        await check(world.mia, lambda: client.post("/me/password", json={"current_password": "password123", "new_password": "Sunny-day-42!"}, headers=world.mia.headers))
        await check(world.hana, lambda: client.post("/auth/sessions/logout-others", headers=world.hana.headers))
        await check(world.max, lambda: client.post(f"/security/users/{world.max.id}/logout", headers=world.admin.headers))
        await check(world.vic, lambda: client.post(f"/users/{world.vic.id}/temporary-password", json={"password": "Sunny-day-42!"}, headers=world.admin.headers))
        await check(world.ollie, lambda: client.delete(f"/users/{world.ollie.id}", headers=world.admin.headers))


async def test_calls_are_limited_and_logged(client, world, monkeypatch):
    monkeypatch.setattr(mcp_server, "CALLS_PER_MINUTE", 2)
    token = (await token_for(client, world.mia, "Laptop"))["token"]
    async with server() as http:
        ai = Ai(http, token)
        await ai.ok("whoami")
        await ai.ok("whoami")
        worked, text = await ai.call("whoami")
        assert not worked and "Too many calls" in text
    page = (await client.get("/ai/log", headers=world.admin.headers)).json()
    assert page["total"] == 2
    row = page["items"][0]
    assert (row["user_name"], row["app"], row["tool"]) == ("Mia Member", "Laptop (test-ai/1.0)", "whoami")
    assert (await McpToken.find_one({"name": "Laptop"})).last_used_at is not None
    assert await Project.find_all().count() == 2
