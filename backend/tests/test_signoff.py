"""Phase C3: sending work to an admin and/or the client, "Approve and send to client", the client's Approvals, reminders,
badges, and the chat card being the same record."""
from datetime import timedelta

from app.core.timeutil import today_local
from app.models import Notification, Project, Subfolder, TaskReview
from app.models.chat import ChatGroup, ChatMessage
from app.services.approvals import run_approval_reminders
from tests.test_chat import live, upload  # noqa: F401  (live is a fixture)
from tests.test_client_access import add, hide
from tests.test_reviews import get_task, submit
from tests.test_tasks import make_task, team  # noqa: F401  (team is a fixture)


def day(n):
    return (today_local() + timedelta(days=n)).isoformat()


async def send(client, who, task, **extra):
    return await client.post(f"/tasks/{task['id']}/submit", json={"note": "Please look.", "route": "external", **extra}, headers=who.headers)


async def rows(client, who, **params):
    r = await client.get("/portal/approvals", params=params, headers=who.headers)
    assert r.status_code == 200, r.text
    return r.json()


async def answer(client, who, review_id, decision="approved", **extra):
    return await client.post(f"/portal/approvals/{review_id}/answer", json={"decision": decision, **extra}, headers=who.headers)


async def notes(who, type_):
    return await Notification.find({"user_id": who.user.id, "type": type_}).to_list()


def badges(task):
    return [b["kind"] for b in task["approval_badges"]]


async def second_client(client, team, make_user):
    nina = await make_user("client", "Nina Client", client_company="Brand Co")
    await add(client, team, who=nina)
    return nina


async def test_the_submit_dialog_is_told_who_can_be_asked(client, team, live):
    t = await make_task(client, team)
    got = (await client.get(f"/tasks/{t['id']}/submit-options", headers=team.mia.headers)).json()
    assert got["has_clients"] is False and got["clients"] == [] and got["can_send_admin"] is True and got["previous"] is None
    assert (await send(client, team.mia, t, to_client=True)).status_code == 422  # no client on the project
    assert (await send(client, team.mia, t)).status_code == 422  # nobody picked
    await add(client, team)
    got = (await client.get(f"/tasks/{t['id']}/submit-options", headers=team.mia.headers)).json()
    assert got["has_clients"] is True and [c["id"] for c in got["clients"]] == [team.cleo.id]
    assert (await send(client, team.mia, t, to_client=True, approve_by=day(-1))).status_code == 422
    assert (await send(client, team.mia, t, to_client=True, client_ids=[team.max.id])).status_code == 422
    await hide(client, team.hana, "tasks", t["id"])
    got = (await client.get(f"/tasks/{t['id']}/submit-options", headers=team.mia.headers)).json()
    assert got["has_clients"] is True and got["clients"] == []
    assert (await send(client, team.mia, t, to_client=True)).status_code == 422
    assert await TaskReview.find_all().count() == 0


async def test_any_one_client_approval_completes_a_direct_submission(client, team, make_user, live):
    await add(client, team)
    nina = await second_client(client, team, make_user)
    t = await make_task(client, team)
    f = await upload(client, team.mia, "logo.png", b"final", "image/png")
    r = await send(client, team.mia, t, to_client=True, approve_by=day(3), file_ids=[f["id"]])
    assert r.status_code == 201, r.text
    rv = r.json()
    assert rv["route"] == "external" and rv["approver"] is None and rv["version"] == 1 and rv["waiting_for"] == ["client"]
    assert {a["user"]["id"] for a in rv["approvers"]} == {team.cleo.id, nina.id}
    assert len(await notes(team.hana, "review_sent_to_client")) == 1  # the head is told
    asked = await notes(team.cleo, "client_approval")
    assert len(asked) == 1 and asked[0].priority == "important" and asked[0].link == f"/client/approvals?item={rv['id']}"
    got = await get_task(client, team.mia, t)
    assert got["status"] == "submitted" and badges(got) == ["waiting_client"]
    assert (await get_task(client, team.hana, t))["can_review"] is False

    [row] = await rows(client, team.cleo, project_id=str(team.project.id))
    assert row["status"] == "pending" and row["can_answer"] and row["approve_by"] == day(3) and row["version"] == 1
    assert row["note"] == "Please look." and row["submitted_by"]["name"] == "Mia Member" and row["subfolder"]["name"] == "Design"
    assert (await client.get(f"/files/{f['id']}/download", headers=team.cleo.headers)).status_code == 200
    work = (await client.get(f"/portal/projects/{team.project.id}/tasks", headers=team.cleo.headers)).json()
    assert work[0]["waiting_for_you"] is True and work[0]["status"] == "in_progress"

    r = await answer(client, nina, rv["id"], comment="Lovely")
    assert r.status_code == 200, r.text
    assert (await answer(client, team.cleo, rv["id"], "rejected", comment="Too late")).status_code == 409
    got = await get_task(client, team.mia, t)
    assert got["status"] == "approved" and got["progress"] == 100 and badges(got) == ["client_approved"]
    [row] = await rows(client, team.cleo)
    assert row["status"] == "approved" and row["decided_by"]["name"] == "Nina Client" and not row["can_answer"]
    for who in (team.mia, team.hana):
        [n] = await notes(who, "approval_answered")
        assert n.priority == "important" and n.title.startswith("Client approved")
    assert not await notes(team.admin, "approval_answered")  # no admin was asked


async def test_admin_and_client_must_both_approve(client, team, live):
    await add(client, team)
    t = await make_task(client, team)
    rv = (await send(client, team.mia, t, to_admin=True, to_client=True)).json()
    assert rv["waiting_for"] == ["admin", "client"]
    assert (await client.get("/reviews/pending-count", headers=team.admin.headers)).json()["count"] == 1
    assert (await client.post(f"/reviews/{rv['id']}/approve", json={}, headers=team.hana.headers)).status_code == 403

    r = await client.post(f"/reviews/{rv['id']}/approve", json={"comments": "SECRET-ADMIN"}, headers=team.admin.headers)
    assert r.status_code == 200, r.text
    assert r.json()["decision"] == "pending" and r.json()["waiting_for"] == ["client"] and r.json()["can_decide"] is False
    assert (await client.get("/reviews/pending-count", headers=team.admin.headers)).json()["count"] == 0
    assert (await get_task(client, team.mia, t))["status"] == "submitted"
    [row] = await rows(client, team.cleo)
    assert [(o["type"], o["status"]) for o in row["others"]] == [("admin", "approved")] and "SECRET" not in str(row)

    assert (await answer(client, team.cleo, rv["id"])).status_code == 200
    assert (await get_task(client, team.mia, t))["status"] == "approved"
    assert len(await notes(team.admin, "approval_answered")) == 1


async def test_a_rejection_needs_a_reason_and_the_next_version_goes_to_the_same_people(client, team, live):
    await add(client, team)
    t = await make_task(client, team)
    rv = (await send(client, team.mia, t, to_admin=True, to_client=True)).json()
    assert (await answer(client, team.cleo, rv["id"], "rejected")).status_code == 422
    mark = await upload(client, team.cleo, "marked.png", b"x", "image/png")
    r = await answer(client, team.cleo, rv["id"], "rejected", comment="Wrong blue", file_ids=[mark["id"]])
    assert r.status_code == 200, r.text
    got = await get_task(client, team.mia, t)
    assert got["status"] == "changes_requested" and got["approval_badges"] == [{"kind": "client_rejected", "reason": "Wrong blue"}]
    assert (await client.get(f"/files/{mark['id']}/download", headers=team.mia.headers)).status_code == 200
    assert (await client.post(f"/reviews/{rv['id']}/approve", json={}, headers=team.admin.headers)).status_code == 409

    options = (await client.get(f"/tasks/{t['id']}/submit-options", headers=team.mia.headers)).json()
    assert options["previous"] == {"route": "external", "approver_id": None, "to_admin": True, "client_ids": [team.cleo.id]}
    again = (await send(client, team.mia, t, to_admin=True, to_client=True)).json()
    assert again["version"] == 2
    newest, first = await rows(client, team.cleo)
    assert newest["version"] == 2 and newest["history"][0]["feedback"] == "Wrong blue" and newest["history"][0]["status"] == "rejected"
    assert first["status"] == "rejected"

    # An admin rejection takes it back from the client too, and the client never reads the admin's words.
    r = await client.post(f"/reviews/{again['id']}/request-changes", json={"comments": "SECRET-ADMIN"}, headers=team.admin.headers)
    assert r.status_code == 200, r.text
    newest = (await rows(client, team.cleo))[0]
    assert newest["status"] == "cancelled" and "SECRET" not in str(newest)


async def test_a_head_approves_and_sends_to_the_client(client, team, live):
    t = await make_task(client, team)
    rv = (await submit(client, team.mia, t, team.hana)).json()
    assert badges(await get_task(client, team.mia, t)) == ["waiting_head"]
    url = f"/reviews/{rv['id']}/approve-and-send"
    assert (await client.post(url, json={}, headers=team.hana.headers)).status_code == 422  # no client yet
    await add(client, team)
    assert (await rows(client, team.cleo)) == []  # a head review is internal
    assert (await client.post(url, json={}, headers=team.mia.headers)).status_code == 403
    r = await client.post(url, json={"approve_by": day(2), "comments": "SECRET-HEAD"}, headers=team.hana.headers)
    assert r.status_code == 200, r.text
    assert r.json()["decision"] == "pending" and r.json()["waiting_for"] == ["client"] and r.json()["can_decide"] is False
    assert (await client.post(url, json={}, headers=team.hana.headers)).status_code == 409
    assert (await client.post(f"/reviews/{rv['id']}/request-changes", json={"comments": "no"}, headers=team.hana.headers)).status_code == 409
    assert badges(await get_task(client, team.mia, t)) == ["waiting_client"]
    [row] = await rows(client, team.cleo)
    assert row["others"][0]["type"] == "head" and row["others"][0]["status"] == "approved" and "SECRET" not in str(row)
    assert (await answer(client, team.cleo, rv["id"])).status_code == 200
    assert (await get_task(client, team.mia, t))["status"] == "approved"


async def test_the_chat_card_and_the_approvals_page_are_one_record(client, team, make_user, live):
    await add(client, team)
    group = await ChatGroup(
        name="Design chat", member_ids=[team.mia.user.id, team.max.user.id], client_ids=[team.cleo.user.id], subfolder_id=team.design.id,
        created_by=team.mia.user.id,
    ).insert()
    t = await make_task(client, team)
    f = await upload(client, team.mia, "logo.png", b"final", "image/png")
    rv = (await send(client, team.mia, t, to_client=True, file_ids=[f["id"]])).json()

    messages = (await client.get(f"/chat/groups/{group.id}/messages", headers=team.cleo.headers)).json()
    items = messages if isinstance(messages, list) else messages["items"]
    [card] = [m["approval"] for m in items if m["type"] == "approval"]
    assert card["review_id"] == rv["id"] and card["status"] == "pending" and card["answerable_by"] == [team.cleo.id]
    assert [x["name"] for x in card["files"]] == ["logo.png"]
    assert (await client.get(f"/files/{f['id']}/download", headers=team.max.headers)).status_code == 200  # shared in his chat

    r = await client.post(f"/chat/approvals/{rv['id']}/answer", json={"decision": "approved"}, headers=team.cleo.headers)
    assert r.status_code == 200, r.text
    assert r.json()["approval"]["status"] == "approved"
    assert (await rows(client, team.cleo))[0]["status"] == "approved"
    assert (await get_task(client, team.mia, t))["status"] == "approved"


async def test_pending_clients_are_reminded_every_24_hours_and_nobody_else(client, team, live):
    await add(client, team)
    t = await make_task(client, team)
    rv = (await send(client, team.mia, t, to_client=True)).json()
    assert await run_approval_reminders() == 0
    later = (await TaskReview.get(rv["id"])).next_reminder_at + timedelta(minutes=1)
    before = await Notification.find_all().count()
    assert await run_approval_reminders(later) == 1
    assert await run_approval_reminders(later) == 0
    assert len(await notes(team.cleo, "approval_reminder")) == 1 and await Notification.find_all().count() == before + 1
    await answer(client, team.cleo, rv["id"])
    assert await run_approval_reminders(force=True) == 0
    assert await ChatMessage.find_all().count() == 0  # no chat for this subfolder: no cards


async def test_what_a_client_cannot_see_or_answer(client, team, make_user, live):
    await add(client, team)
    nina = await second_client(client, team, make_user)
    t = await make_task(client, team)
    f = await upload(client, team.mia, "logo.png", b"final", "image/png")
    rv = (await send(client, team.mia, t, to_client=True, client_ids=[team.cleo.id], file_ids=[f["id"]])).json()
    assert await rows(client, nina) == []  # not asked
    assert (await answer(client, nina, rv["id"])).status_code == 404
    assert (await client.get(f"/files/{f['id']}/download", headers=nina.headers)).status_code == 403
    await hide(client, team.hana, "tasks", t["id"])
    assert await rows(client, team.cleo) == []
    assert (await answer(client, team.cleo, rv["id"])).status_code == 404
    assert (await client.get(f"/files/{f['id']}/download", headers=team.cleo.headers)).status_code == 403


async def test_removing_the_only_asked_client_sends_the_work_back(client, team, live):
    await add(client, team)
    t = await make_task(client, team)
    await send(client, team.mia, t, to_client=True)
    r = await client.patch(f"/projects/{team.project.id}", json={"client_ids": []}, headers=team.admin.headers)
    assert r.status_code == 200, r.text
    assert (await get_task(client, team.mia, t))["status"] == "changes_requested"


async def test_a_client_can_send_approved_work_back(client, team, live):
    await add(client, team)
    t = await make_task(client, team, client_visible=True)
    rv = (await send(client, team.mia, t, to_client=True)).json()
    url = f"/portal/approvals/{rv['id']}/rework"
    assert (await client.post(url, json={"comment": "Early"}, headers=team.cleo.headers)).status_code == 409  # not approved yet
    assert (await answer(client, team.cleo, rv["id"])).json()["can_rework"] is True
    assert (await client.post(url, json={"comment": "  "}, headers=team.cleo.headers)).status_code == 422
    r = await client.post(url, json={"comment": "New logo"}, headers=team.cleo.headers)
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "rejected" and r.json()["reason"] == "New logo" and r.json()["can_rework"] is False
    assert (await get_task(client, team.mia, t))["status"] == "in_progress"
    assert (await client.post(url, json={"comment": "Again"}, headers=team.cleo.headers)).status_code == 409
    assert (await client.post(f"/reviews/{rv['id']}/undo-rework", headers=team.admin.headers)).status_code in (403, 409)  # the team cannot undo it
