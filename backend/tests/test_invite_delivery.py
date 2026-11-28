"""The first invitation email really goes out (through the Gmail API) when the admin invites someone: no resend needed."""
import base64
import json

import httpx
import pytest
import respx

from app.integrations import crypto
from app.models import Company, EmailLog, EmailSender
from app.services import email as mail
from tests.test_team_invites import invite  # noqa: F401  (also brings the fixtures it needs)


@pytest.fixture
def gmail(monkeypatch):
    monkeypatch.setattr(mail, "RETRY_DELAYS", (0, 0, 0))
    with respx.mock(assert_all_called=False, assert_all_mocked=True, using="httpcore") as router:
        router.route(host="test").pass_through()
        router.post("https://oauth2.googleapis.com/token").mock(return_value=httpx.Response(200, json={"access_token": "tok", "expires_in": 3600}))
        router.send = router.post(mail.SEND_URL).mock(return_value=httpx.Response(200, json={"id": "m1"}))
        yield router


async def test_the_first_invitation_is_delivered_without_a_resend(client, admin, gmail):
    await EmailSender(address="mailbox@piixelco.com", refresh_token=crypto.encrypt("r")).insert()
    company = await Company.find_one(Company.name == "Piixel") or await Company(name="Piixel").insert()
    r = await invite(client, admin, company, email="outsider@gmail.com")
    assert r.status_code == 201
    await mail.wait_for_pending()
    rows = await EmailLog.find({"type": "team_invite"}).to_list()
    assert [(x.to, x.status) for x in rows] == [("outsider@gmail.com", "sent")], [x.error for x in rows]
    raw = base64.urlsafe_b64decode(json.loads(gmail.send.calls.last.request.content)["raw"]).decode()
    assert "join-team/" in raw


async def test_a_failed_first_delivery_is_told_to_the_admin(client, admin, gmail):
    company = await Company.find_one(Company.name == "Piixel") or await Company(name="Piixel").insert()
    r = await invite(client, admin, company, email="nobody@gmail.com")  # no sender mailbox is connected
    assert r.status_code == 502 and "could not be sent" in r.json()["detail"]
