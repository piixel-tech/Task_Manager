"""Inviting someone with any email address: the emailed link, resend, cancel, and accepting it."""
from datetime import datetime, timedelta, timezone

import pytest

from app.models import Company, TeamInvite, User
from app.services import email as mail


@pytest.fixture
def sent(monkeypatch):
    box: list[tuple[str, str, dict]] = []

    async def fake(to, type, subject, **kw):
        box.append((to, type, {"subject": subject, **kw}))

    monkeypatch.setattr(mail, "send_email", fake)
    return box


def token_of(row) -> str:
    return row[2]["path"].rsplit("/", 1)[1]


async def make_company(name="Piixel"):
    return await Company.find_one(Company.name == name) or await Company(name=name).insert()


async def invite(client, admin, company, email="sam@gmail.com", **extra):
    body = {"name": "Sam Outside", "email": email, "company_id": str(company.id), "role": "employee", "title": "Editor", **extra}
    return await client.post("/team-invites", json=body, headers=admin.headers)


async def test_an_admin_invites_any_address_and_the_email_has_a_join_button(client, admin, sent):
    company = await make_company()
    r = await invite(client, admin, company)
    assert r.status_code == 201 and r.json()["status"] == "invited" and r.json()["email"] == "sam@gmail.com"
    (to, kind, mail_row), = sent
    assert to == "sam@gmail.com" and kind == "team_invite" and mail_row["button_label"] == "Join Task Manager"
    assert mail_row["path"].startswith("/join-team/") and "7 days" in mail_row["text"]
    stored = await TeamInvite.find_one(TeamInvite.email == "sam@gmail.com")
    assert token_of(sent[0]) != stored.token_hash  # only a hash is kept
    assert [i["email"] for i in (await client.get("/team-invites", headers=admin.headers)).json()] == ["sam@gmail.com"]


async def test_only_admins_invite_and_nobody_is_invited_twice(client, admin, alice, sent):
    company = await make_company()
    assert (await invite(client, alice, company)).status_code == 403
    assert (await invite(client, admin, company, email=alice.user.email)).status_code == 409  # already a user
    assert (await invite(client, admin, company)).status_code == 201
    assert (await invite(client, admin, company)).status_code == 409  # a live invitation: resend it instead
    assert (await invite(client, admin, company, email="not-an-email")).status_code == 422


async def test_accepting_makes_a_normal_employee_of_that_company(client, admin, sent):
    company = await make_company("Unwork")
    await invite(client, admin, company, email="Pat@Example.org", name="Pat Invited", title="Designer")
    token = token_of(sent[0])
    seen = (await client.post("/team-invites/preview", json={"token": token})).json()
    assert seen["valid"] and seen["email"] == "pat@example.org" and seen["company"] == "Unwork" and seen["title"] == "Designer"

    bad = await client.post("/team-invites/accept", json={"token": token, "name": "Pat I", "password": "short"})
    assert bad.status_code == 422
    ok = await client.post("/team-invites/accept", json={"token": token, "name": "Pat Confirmed", "password": "goodpass123"})
    assert ok.status_code == 204
    user = await User.find_one(User.email == "pat@example.org")
    assert user.role == "employee" and user.company_id == company.id and user.name == "Pat Confirmed" and user.external_email and not user.must_change_password
    login = await client.post("/auth/login", json={"email": "pat@example.org", "password": "goodpass123"})
    assert login.status_code == 200
    # the link works once, and the list no longer shows it
    assert (await client.post("/team-invites/accept", json={"token": token, "name": "X", "password": "goodpass123"})).status_code == 410
    assert (await client.post("/team-invites/preview", json={"token": token})).json() == {"valid": False, "reason": "used", "name": "", "email": "", "company": "", "role": "", "title": ""}
    assert (await client.get("/team-invites", headers=admin.headers)).json() == []
    me = (await client.get("/users", headers=admin.headers)).json()
    assert next(u for u in me if u["email"] == "pat@example.org")["external_email"] is True


async def test_expired_invitations_show_as_expired_and_resend_gives_a_new_link(client, admin, sent):
    company = await make_company()
    made = (await invite(client, admin, company)).json()
    old = token_of(sent[0])
    await TeamInvite.find({"email": "sam@gmail.com"}).update({"$set": {"expires_at": datetime.now(timezone.utc) - timedelta(minutes=1)}})
    assert (await client.get("/team-invites", headers=admin.headers)).json()[0]["status"] == "expired"
    assert (await client.post("/team-invites/preview", json={"token": old})).json()["reason"] == "expired"
    assert (await client.post("/team-invites/accept", json={"token": old, "name": "S", "password": "goodpass123"})).status_code == 410

    r = await client.post(f"/team-invites/{made['id']}/resend", headers=admin.headers)
    assert r.status_code == 200 and r.json()["status"] == "invited" and len(sent) == 2
    assert (await client.post("/team-invites/preview", json={"token": old})).json()["valid"] is False  # the old link is dead
    assert (await client.post("/team-invites/preview", json={"token": token_of(sent[1])})).json()["valid"] is True


async def test_cancelling_stops_the_link(client, admin, sent):
    company = await make_company()
    made = (await invite(client, admin, company)).json()
    assert (await client.delete(f"/team-invites/{made['id']}", headers=admin.headers)).status_code == 204
    assert (await client.post("/team-invites/preview", json={"token": token_of(sent[0])})).json()["valid"] is False
    assert (await client.get("/team-invites", headers=admin.headers)).json() == []
    assert (await client.post(f"/team-invites/{made['id']}/resend", headers=admin.headers)).status_code == 409
    assert (await invite(client, admin, company)).status_code == 201  # the address can be invited again
