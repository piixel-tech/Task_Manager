"""Phase C1: project invites, client management, Hide from client, and what a client can never reach."""
import re
from datetime import datetime, timedelta, timezone

from beanie import PydanticObjectId

from app.core import client_gate
from app.core.db import migrate_project_clients
from app.main import app
from app.models import ClientInvite, DailyStatus, Notification, Project, ProjectClient, Requirement, Subfolder, Task, User
from app.models.chat import ChatGroup
from tests.test_chat import group, live, sent, upload  # noqa: F401  (live is a fixture)
from tests.test_checklist_deliverables import MONTH
from tests.test_portal import local, tomorrow
from tests.test_tasks import make_task, team  # noqa: F401  (team is a fixture)

PASSWORD = "Sunny-day-42!"


def now():
    return datetime.now(timezone.utc)


async def invite(client, who, project, email="nina@brand.com", name="Nina Client", company="Brand Co"):
    return await client.post(f"/projects/{project.id}/client-invites", json={"email": email, "name": name, "client_company": company}, headers=who.headers)


async def accept(client, token, name="Nina Client", password=PASSWORD):
    return await client.post("/client-invites/accept", json={"token": token, "name": name, "password": password})


async def login(client, email, password=PASSWORD):
    r = await client.post("/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


async def add(client, team, who=None, project=None):
    """Put an existing client on a project the way the project form does."""
    who, project = who or team.cleo, project or team.project
    ids = [str(i) for i in (await Project.get(project.id)).client_ids] + [who.id]
    r = await client.patch(f"/projects/{project.id}", json={"client_ids": ids}, headers=team.admin.headers)
    assert r.status_code == 200, r.text


async def hide(client, who, kind, thing, visible=False):
    return await client.patch(f"/{kind}/{thing}/client-visibility", json={"client_visible": visible}, headers=who.headers)


# --- Team routes are closed ------------------------------------------------------------------------------------------
async def test_every_route_that_is_not_listed_refuses_a_client(client, team):
    await add(client, team)
    closed = 0
    for template, operations in app.openapi()["paths"].items():
        for method, operation in operations.items():
            if not operation.get("security") or client_gate.allowed(method.upper(), template):  # public, or listed
                continue
            path = re.sub(r"\{[^}]+\}", "64b000000000000000000000", template.removeprefix("/api/v1"))
            r = await client.request(method.upper(), path, headers=team.cleo.headers)
            assert r.status_code == 403, f"{method} {template} -> {r.status_code}"
            closed += 1
    assert closed > 100  # the sweep really ran


async def test_the_named_team_areas_are_closed(client, team):
    await add(client, team)
    for path in (
        "/users", f"/projects/{team.project.id}", f"/subfolders/{team.design.id}", "/tasks", "/daily-status", f"/daily-status/users/{team.hana.id}",
        "/external-events", "/timer", "/leave-requests", "/reports/monthly", "/office/posts", "/clients",
    ):
        r = await client.get(path, headers=team.cleo.headers)
        assert r.status_code in (403, 404), (path, r.status_code)  # 404: no such route


async def test_the_screens_a_client_has_still_load(client, team):
    await add(client, team)
    for path in (
        "/auth/me", "/portal/projects", "/portal/summary", "/portal/deliverables", "/chat/groups", "/notifications", "/themes", "/workspace",
        "/companies", "/festival/active", "/celebrations/today", "/reviews/pending-count", "/bookings/mine", "/me/mutes",
        f"/projects/{team.project.id}/requirements", f"/subfolders/{team.design.id}/deliverables", f"/users/{team.hana.id}/profile",
    ):
        r = await client.get(path, headers=team.cleo.headers)
        assert r.status_code == 200, (path, r.status_code, r.text)


# --- Invitations -----------------------------------------------------------------------------------------------------
async def test_who_may_invite_and_manage(client, team):
    for who in (team.mia, team.ollie, team.cleo):
        assert (await invite(client, who, team.project)).status_code == 403
        assert (await client.get(f"/projects/{team.project.id}/clients", headers=who.headers)).status_code == 403
    for n, who in enumerate((team.admin, team.hana, team.vic)):  # admin, and the head of either subfolder
        assert (await invite(client, who, team.project, email=f"c{n}@brand.com")).status_code == 201
    detail = (await client.get(f"/projects/{team.project.id}", headers=team.hana.headers)).json()
    assert detail["can_manage_clients"] is True
    assert (await client.get(f"/projects/{team.project.id}", headers=team.mia.headers)).json()["can_manage_clients"] is False


async def test_a_new_client_accepts_sets_a_password_and_gets_the_project(client, team):
    r = await invite(client, team.hana, team.project, email="Nina@Brand.com")
    assert r.status_code == 201, r.text
    token = r.json()["token"]
    assert r.json()["email"] == "nina@brand.com" and r.json()["project_name"] == "Acme"
    stored = await ClientInvite.find_one({})
    assert token not in stored.token_hash  # only the hash is kept
    left = stored.expires_at.replace(tzinfo=timezone.utc) - now()
    assert timedelta(days=6, hours=23) < left <= timedelta(days=7)

    row = (await client.get(f"/projects/{team.project.id}/clients", headers=team.admin.headers)).json()[0]
    assert row["status"] == "invited" and row["client_company"] == "Brand Co" and row["invited_by"]["id"] == team.hana.id and row["joined_at"] is None
    assert (await invite(client, team.admin, team.project, email="nina@brand.com")).status_code == 409  # already invited

    preview = await client.post("/client-invites/preview", json={"token": token})
    assert preview.status_code == 200 and preview.json()["has_account"] is False and preview.json()["invited_by"] == team.hana.user.name
    assert (await accept(client, token, password="no-numbers-here")).status_code == 422  # the usual password rules apply
    assert (await accept(client, token)).status_code == 201
    assert (await login(client, "nina@brand.com"))

    nina = await User.find_one(User.email == "nina@brand.com")
    assert nina.role == "client" and nina.company_id is None and nina.client_company == "Brand Co"
    assert nina.id in (await Project.get(team.project.id)).client_ids
    assert (await accept(client, token)).status_code == 410  # once only

    row = (await client.get(f"/projects/{team.project.id}/clients", headers=team.admin.headers)).json()[0]
    assert row["status"] == "active" and row["user_id"] == str(nina.id) and row["joined_at"]
    assert {n.user_id for n in await Notification.find(Notification.type == "client_joined").to_list()} == {team.hana.user.id, team.vic.user.id}
    assert "password" not in str(row)


async def test_an_existing_client_joins_a_second_project(client, team):
    await add(client, team)
    other = await Project.find_one(Project.name == "Other")
    assert (await invite(client, team.admin, team.project, email=team.cleo.user.email)).status_code == 409  # already on it
    assert (await invite(client, team.admin, team.project, email=team.mia.user.email)).status_code == 409  # a team member

    token = (await invite(client, team.admin, other, email=team.cleo.user.email)).json()["token"]
    assert (await client.post("/client-invites/preview", json={"token": token})).json()["has_account"] is True
    assert (await accept(client, token)).status_code == 409  # log in instead
    assert (await client.post("/client-invites/join", json={"token": token}, headers=team.mia.headers)).status_code == 403
    r = await client.post("/client-invites/join", json={"token": token}, headers=team.cleo.headers)
    assert r.status_code == 200 and r.json()["project_id"] == str(other.id)
    names = [p["name"] for p in (await client.get("/portal/projects", headers=team.cleo.headers)).json()]
    assert names == ["Acme", "Other"]


async def test_only_the_invited_email_can_use_a_link(client, team):
    token = (await invite(client, team.admin, team.project)).json()["token"]
    r = await client.post("/client-invites/join", json={"token": token}, headers=team.cleo.headers)
    assert r.status_code == 403 and "nina@brand.com" in r.json()["detail"]


async def test_resend_revoke_and_expiry(client, team):
    first = (await invite(client, team.admin, team.project)).json()
    assert (await client.post(f"/client-invites/{first['invite_id']}/resend", headers=team.mia.headers)).status_code == 403
    second = (await client.post(f"/client-invites/{first['invite_id']}/resend", headers=team.hana.headers)).json()
    assert second["token"] != first["token"]
    assert (await client.post("/client-invites/preview", json={"token": first["token"]})).status_code == 404  # the old link is dead

    await ClientInvite.find({}).update({"$set": {"expires_at": now() - timedelta(minutes=1)}})
    assert (await accept(client, second["token"])).status_code == 410
    assert (await client.get(f"/projects/{team.project.id}/clients", headers=team.admin.headers)).json()[0]["expired"] is True
    third = (await client.post(f"/client-invites/{first['invite_id']}/resend", headers=team.admin.headers)).json()

    assert (await client.delete(f"/client-invites/{first['invite_id']}", headers=team.admin.headers)).status_code == 204
    r = await accept(client, third["token"])
    assert r.status_code == 410 and "revoked" in r.json()["detail"]
    assert (await client.get(f"/projects/{team.project.id}/clients", headers=team.admin.headers)).json() == []


# --- Removing --------------------------------------------------------------------------------------------------------
async def test_removing_a_client_blocks_them_at_once_and_keeps_the_history(client, team, live):
    await add(client, team)
    g = await group(client, team.hana, team.mia, name="Acme design", subfolder_id=str(team.design.id))
    await ChatGroup.find({"_id": PydanticObjectId(g["id"])}).update({"$set": {"client_ids": [team.cleo.user.id]}})
    link = (await client.post(f"/chat/groups/{g['id']}/invites", headers=team.hana.headers)).json()["token"]
    await sent(client, team.cleo, g, "Looks good")
    made = await client.post(f"/projects/{team.project.id}/requirements", json={"title": "Blue logo", "details": "Navy"}, headers=team.cleo.headers)
    assert made.status_code == 201, made.text

    url = f"/projects/{team.project.id}/clients/{team.cleo.id}"
    assert (await client.delete(url, headers=team.mia.headers)).status_code == 403
    assert (await client.delete(url, headers=team.hana.headers)).status_code == 204

    assert (await client.get("/portal/projects", headers=team.cleo.headers)).json() == []
    assert (await client.get(f"/chat/groups/{g['id']}/messages", headers=team.cleo.headers)).status_code in (403, 404)
    assert (await client.get(f"/projects/{team.project.id}/requirements", headers=team.cleo.headers)).status_code == 403
    assert (await client.get(f"/subfolders/{team.design.id}/deliverables", headers=team.cleo.headers)).status_code == 403
    assert (await client.post(f"/invites/{link}/join", headers=team.cleo.headers)).status_code == 403  # the old chat link can't undo it
    assert len((await client.get(f"/projects/{team.project.id}/requirements", headers=team.admin.headers)).json()["items"]) == 1
    assert any(to == {team.cleo.user.id} for to, _ in live.events("client:access"))
    row = (await client.get(f"/projects/{team.project.id}/clients", headers=team.admin.headers)).json()[0]
    assert row["status"] == "removed"
    assert await Notification.find({"user_id": team.cleo.user.id, "type": "client_removed"}).count() == 1


async def test_the_admin_clients_page(client, team):
    await add(client, team)
    other = await Project.find_one(Project.name == "Other")
    await add(client, team, project=other)
    for who in (team.hana, team.cleo):
        assert (await client.get("/clients", headers=who.headers)).status_code == 403
    row = (await client.get("/clients", headers=team.admin.headers)).json()[0]
    assert row["email"] == team.cleo.user.email and [p["name"] for p in row["projects"]] == ["Acme", "Other"] and "password_hash" not in row

    assert (await client.delete(f"/clients/{team.cleo.id}/projects/{other.id}", headers=team.admin.headers)).status_code == 204
    assert (await client.delete(f"/clients/{team.cleo.id}/access", headers=team.admin.headers)).status_code == 204
    assert (await client.get("/clients", headers=team.admin.headers)).json()[0]["projects"] == []
    assert (await client.delete(f"/clients/{team.mia.id}/access", headers=team.admin.headers)).status_code == 404


async def test_existing_clients_get_a_record(client, team):
    await Project.find({"_id": team.project.id}).update({"$set": {"client_ids": [team.cleo.user.id]}})
    assert await migrate_project_clients() == 1
    assert await migrate_project_clients() == 0
    r = await ProjectClient.find_one({})
    assert r.status == "active" and r.invited_by == team.admin.user.id


# --- Hide from client --------------------------------------------------------------------------------------------------
async def test_who_may_hide(client, team):
    for who in (team.mia, team.vic, team.cleo):
        assert (await hide(client, who, "subfolders", team.design.id)).status_code == 403
    r = await hide(client, team.hana, "subfolders", team.design.id)
    assert r.status_code == 200 and r.json()["client_visible"] is False and r.json()["can_set_client_visibility"] is True
    task = await make_task(client, team, assignee=team.mia)
    assert task["client_visible"] is True
    assert (await hide(client, team.vic, "tasks", task["id"])).status_code == 403
    r = await hide(client, team.hana, "tasks", task["id"])
    assert r.status_code == 200 and r.json()["client_visible"] is False
    assert (await Task.get(task["id"])).client_visible is False


async def test_a_hidden_subfolder_is_nowhere_for_a_client(client, team, live):
    await add(client, team)
    url = f"/projects/{team.project.id}/requirements"
    secret = (await client.post(url, json={"title": "Secret cut", "details": "d", "subfolder_id": str(team.video.id)}, headers=team.admin.headers)).json()
    await client.post(url, json={"title": "Open ask", "details": "d"}, headers=team.admin.headers)
    g = await group(client, team.vic, team.hana, name="Video chat", subfolder_id=str(team.video.id))
    await ChatGroup.find({"_id": PydanticObjectId(g["id"])}).update({"$set": {"client_ids": [team.cleo.user.id]}})
    assert (await hide(client, team.vic, "subfolders", team.video.id)).status_code == 200

    project = (await client.get("/portal/projects", headers=team.cleo.headers)).json()[0]
    assert [s["name"] for s in project["subfolders"]] == ["Design"]
    assert team.vic.id not in {t["user"]["id"] for t in project["team"]}
    for path in ("/portal/summary", "/portal/deliverables", "/chat/groups", url):
        body = (await client.get(path, headers=team.cleo.headers)).text
        assert str(team.video.id) not in body and "Secret cut" not in body, path
    listed = (await client.get(url, headers=team.cleo.headers)).json()
    assert [i["title"] for i in listed["items"]] == ["Open ask"]
    assert (await client.get(f"/requirements/{secret['id']}", headers=team.cleo.headers)).status_code == 404
    assert (await client.patch(f"/requirements/{secret['id']}", json={"title": "x"}, headers=team.cleo.headers)).status_code in (403, 404)
    assert (await client.post(url, json={"title": "Sneaky", "details": "d", "subfolder_id": str(team.video.id)}, headers=team.cleo.headers)).status_code == 422
    assert (await client.get(f"/subfolders/{team.video.id}/deliverables?month={MONTH}", headers=team.cleo.headers)).status_code == 403
    assert (await client.get(f"/users/{team.vic.id}/profile", headers=team.cleo.headers)).status_code == 404
    assert (await client.get(f"/bookings/availability?host_user_id={team.vic.id}&date={tomorrow()}", headers=team.cleo.headers)).status_code == 403
    # the team still sees everything
    assert len((await client.get(url, headers=team.admin.headers)).json()["items"]) == 2


async def test_a_hidden_task_gets_no_chip_in_a_client_chat(client, team, live):
    await add(client, team)
    g = await group(client, team.hana, team.mia, name="Acme design", subfolder_id=str(team.design.id))
    await ChatGroup.find({"_id": PydanticObjectId(g["id"])}).update({"$set": {"client_ids": [team.cleo.user.id]}})
    msg = await sent(client, team.mia, g, "Please draft this")
    task = await make_task(client, team, assignee=team.mia, from_message_id=msg["id"])
    seen = (await client.get(f"/chat/groups/{g['id']}/messages", headers=team.cleo.headers)).json()["items"]
    assert any(m["task"] for m in seen)
    await hide(client, team.hana, "tasks", task["id"])
    r = await client.get(f"/chat/groups/{g['id']}/messages", headers=team.cleo.headers)
    assert not any(m["task"] for m in r.json()["items"]) and task["title"] not in r.text


# --- Files, profiles, bookings -------------------------------------------------------------------------------------
async def test_a_client_only_downloads_files_they_can_see(client, team, live):
    await add(client, team)
    private = await upload(client, team.mia, "internal.txt")
    shared = await upload(client, team.mia, "shared.txt")
    g = await group(client, team.hana, team.mia, name="Acme design", subfolder_id=str(team.design.id))
    await ChatGroup.find({"_id": PydanticObjectId(g["id"])}).update({"$set": {"client_ids": [team.cleo.user.id]}})
    await sent(client, team.mia, g, "", type="file", file_id=shared["id"])
    for path in ("", "/download"):
        assert (await client.get(f"/files/{private['id']}{path}", headers=team.cleo.headers)).status_code == 403
        assert (await client.get(f"/files/{shared['id']}{path}", headers=team.cleo.headers)).status_code == 200
    own = await upload(client, team.cleo, "mine.txt")
    assert (await client.get(f"/files/{own['id']}", headers=team.cleo.headers)).status_code == 200
    # attaching someone else's file to a requirement does not open it
    r = await client.post(f"/projects/{team.project.id}/requirements", json={"title": "Grab", "attachment_ids": [private["id"]]}, headers=team.cleo.headers)
    assert r.status_code == 422
    assert (await client.get(f"/files/{private['id']}", headers=team.cleo.headers)).status_code == 403
    r = await client.post(f"/chat/groups/{g['id']}/messages", json={"type": "file", "file_id": private["id"]}, headers=team.cleo.headers)
    assert r.status_code == 422


async def test_a_client_never_sees_status_birthdays_or_leave(client, team):
    await add(client, team)
    team.hana.user.birthday = "05-05"
    await team.hana.user.save()
    day = tomorrow()
    await DailyStatus(user_id=team.hana.user.id, date=day.isoformat(), status="leave", set_at=now()).insert()
    profile = (await client.get(f"/users/{team.hana.id}/profile", headers=team.cleo.headers)).json()
    assert profile["status"] is None and profile["birthday"] == ""
    data = (await client.get(f"/bookings/availability?host_user_id={team.hana.id}&date={day}", headers=team.cleo.headers)).json()
    assert data["slots"] == [] and "leave" not in (data["note"] or "")
    staff = (await client.get(f"/bookings/availability?host_user_id={team.hana.id}&date={day}", headers=team.mia.headers)).json()
    assert "on leave" in staff["note"]


async def test_a_client_sees_only_meetings_they_are_in(client, team):
    await add(client, team)
    day = tomorrow()
    base = {"host_user_id": team.hana.id, "title": "Internal", "note": ""}
    r = await client.post("/bookings", json={**base, "start": local(day, 11).isoformat(), "end": local(day, 11, 30).isoformat()}, headers=team.mia.headers)
    assert r.status_code == 201, r.text
    r = await client.post("/bookings", json={**base, "title": "Kickoff", "start": local(day, 14).isoformat(), "end": local(day, 14, 30).isoformat()}, headers=team.cleo.headers)
    assert r.status_code == 201, r.text
    rows = (await client.get(f"/bookings?host_user_id={team.hana.id}&from={day}&to={day}", headers=team.cleo.headers)).json()
    assert [b["title"] for b in rows] == ["Kickoff"] and rows[0]["attendees"] == []


async def test_only_clients_have_a_client_company(client, team):
    r = await client.patch("/me/profile", json={"client_company": "  Brand Co ", "phone": "123"}, headers=team.cleo.headers)
    assert r.status_code == 200 and r.json()["client_company"] == "Brand Co"
    assert (await client.patch("/me/profile", json={"client_company": "x"}, headers=team.mia.headers)).status_code == 403
