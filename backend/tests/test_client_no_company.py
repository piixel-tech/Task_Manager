"""Clients belong to none of our companies: older accounts are cleared, and everything a client does works without one."""
from beanie import PydanticObjectId

from app.core.db import migrate_client_companies
from app.integrations.runner import wait_for_pushes
from app.models import Company, Notification, Project, User
from app.models.chat import ChatGroup
from app.services.alerts import run_meeting_reminders
from tests.test_chat import live, say, sent  # noqa: F401  (live is a fixture)
from tests.test_chat_clients import design_group, join, make_invite
from tests.test_client_access import add
from tests.test_client_calendar import day, slot
from tests.test_google_integration import _let_background_work_finish, _no_retry_sleep, connect_user, google, in_company  # noqa: F401
from tests.test_tasks import team  # noqa: F401  (team is a fixture)


async def test_older_client_accounts_are_cleared_and_keep_their_work(client, team, live):
    await add(client, team)
    g = await design_group(client, team)
    invite = await make_invite(client, team.hana, g)
    assert (await join(client, team.cleo, invite["token"])).status_code == 200
    piixel = await Company.find_one()
    await team.cleo.user.set({"company_id": piixel.id, "client_company": "Globex"})
    await team.mia.user.set({"company_id": piixel.id})

    assert await migrate_client_companies() == 1
    assert await migrate_client_companies() == 0  # safe on every start
    cleo = await User.get(team.cleo.user.id)
    assert cleo.company_id is None and cleo.client_company == "Globex"
    assert (await User.get(team.mia.user.id)).company_id == piixel.id  # the team keeps theirs
    assert cleo.id in (await Project.get(team.project.id)).client_ids
    assert cleo.id in (await ChatGroup.get(g["id"])).client_ids
    assert [p["name"] for p in (await client.get("/portal/projects", headers=team.cleo.headers)).json()] == ["Acme"]
    assert (await say(client, team.cleo, g, "still here")).status_code == 201


async def test_an_admin_cannot_give_a_client_a_company(client, team):
    piixel = await Company.find_one()
    body = {"name": "Nina", "email": "nina@brand.com", "password": "password123", "role": "client", "company_id": str(piixel.id)}
    r = await client.post("/users", json=body, headers=team.admin.headers)
    assert r.status_code == 201 and r.json()["company_id"] is None, r.text
    url = f"/users/{r.json()['id']}"
    assert (await client.patch(url, json={"company_id": str(piixel.id)}, headers=team.admin.headers)).json()["company_id"] is None
    staff = await client.patch(url, json={"role": "employee", "company_id": str(piixel.id)}, headers=team.admin.headers)
    assert staff.json()["company_id"] == str(piixel.id)
    assert (await client.patch(url, json={"role": "client"}, headers=team.admin.headers)).json()["company_id"] is None


async def test_chat_invite_links_and_notifications_work_without_a_company(client, team, live):
    g = await design_group(client, team)
    invite = await make_invite(client, team.hana, g)
    body = {"name": "New Client", "email": "new@brand.com", "password": "Password123!"}
    r = await client.post(f"/invites/{invite['token']}/signup", json=body)
    assert r.status_code == 201, r.text
    new = await User.find_one(User.email == "new@brand.com")
    assert new.company_id is None and new.id in (await ChatGroup.get(g["id"])).client_ids
    second = await make_invite(client, team.hana, g)
    assert (await join(client, team.cleo, second["token"])).status_code == 200  # an existing client

    await Notification.find_all().delete()
    html = ''.join(f'<span data-type="mention" data-id="{i}">@x</span>' for i in (new.id, team.cleo.id))
    await sent(client, team.mia, g, f"<p>{html} news</p>", html=True)
    told = {n.user_id for n in await Notification.find_all().to_list() if n.link.startswith("/client/")}
    assert {new.id, team.cleo.user.id} <= told
    r = await client.get("/notifications", headers=team.cleo.headers)
    assert r.status_code == 200 and r.json()["total"] >= 1


async def test_bookings_with_google_meet_invite_a_client_with_no_company(client, team, live, google):
    await add(client, team)
    await in_company(team.hana, "AcmeTest")  # the host's company picks the Google keys; the client needs none
    assert team.cleo.user.company_id is None
    await connect_user(team.hana, write_calendar="alice@example.com")
    when = slot(1, 11)

    r = await client.get("/bookings/availability", params={"host_user_id": team.hana.id, "date": when["start"][:10]}, headers=team.cleo.headers)
    assert r.status_code == 200 and r.json()["slots"], r.text
    r = await client.post("/bookings", json={"host_user_id": team.hana.id, "title": "Kickoff", **when}, headers=team.cleo.headers)
    assert r.status_code == 201, r.text
    await wait_for_pushes()
    event = next(c["json"] for c in google.of("POST", "/events") if c["json"].get("id") == f"tmb{r.json()['id']}")
    assert event["conferenceData"]["createRequest"]["conferenceSolutionKey"]["type"] == "hangoutsMeet"
    assert [a["email"] for a in event["attendees"]] == [team.cleo.user.email]  # Google sends the client the invitation

    asked = await client.post(
        "/meeting-requests", json={"project_id": str(team.project.id), "title": "Review", "slots": [slot(2, 14)]}, headers=team.cleo.headers
    )
    assert asked.status_code == 201, asked.text
    ok = await client.post(f"/meeting-requests/{asked.json()['id']}/accept", json={"start": slot(2, 14)["start"]}, headers=team.hana.headers)
    assert ok.status_code == 200, ok.text
    await wait_for_pushes()
    assert any(c["json"].get("summary") == "Review" and [a["email"] for a in c["json"]["attendees"]] == [team.cleo.user.email] for c in google.of("POST", "/events"))

    from datetime import datetime, timedelta

    assert await run_meeting_reminders(datetime.fromisoformat(when["start"]) - timedelta(minutes=5)) == 1
    note = await Notification.find_one({"user_id": team.cleo.user.id, "type": "booking_starting"})
    assert note.link == "/client/meetings"
    for path in ("/bookings/mine", "/meeting-requests", "/portal/summary", "/workspace", "/themes", "/celebrations/today", f"/users/{team.hana.id}/profile"):
        assert (await client.get(path, headers=team.cleo.headers)).status_code == 200, path
