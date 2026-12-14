"""Phase C2: what a client reads about the work (Overview, Subfolders, Work) and what never comes with it."""
import json
from datetime import timedelta

from beanie import PydanticObjectId

from app.core.timeutil import today_local
from app.models import ChecklistItem, Project, Task
from app.models.chat import ChatGroup
from tests.test_chat import live, upload  # noqa: F401  (live is a fixture)
from tests.test_client_access import add, hide
from tests.test_reviews import submit
from tests.test_tasks import create, make_task, team  # noqa: F401  (team is a fixture)

# Words that only a team response would carry.
SECRETS = ("total_seconds", "timer", "checklist", "comments", "approver", "email", "phone", "progress_pct", "priority", "round")


def day(n):
    return (today_local() + timedelta(days=n)).isoformat()


async def work(client, who, project):
    r = await client.get(f"/portal/projects/{project.id}/tasks", headers=who.headers)
    assert r.status_code == 200, r.text
    return {t["title"]: t for t in r.json()}


async def overview(client, who, project, **params):
    r = await client.get(f"/portal/projects/{project.id}/overview", params=params, headers=who.headers)
    assert r.status_code == 200, r.text
    return r.json()


async def delivered(client, team, title="Logo", file_name="logo.png", **extra):
    """A task Mia finished: sent back once, then approved. Returns (task, old file, final file)."""
    t = await make_task(client, team, title=title, **extra)
    old = await upload(client, team.mia, "draft-" + file_name, b"draft", "image/png")
    final = await upload(client, team.mia, file_name, b"final", "image/png")
    first = await submit(client, team.mia, t, team.hana, note="SECRET-NOTE one", file_ids=[old["id"]])
    assert first.status_code == 201, first.text
    r = await client.post(f"/reviews/{first.json()['id']}/request-changes", json={"comments": "SECRET-FEEDBACK"}, headers=team.hana.headers)
    assert r.status_code == 200, r.text
    second = await submit(client, team.mia, t, team.hana, note="SECRET-NOTE two", file_ids=[final["id"]])
    assert second.status_code == 201, second.text
    r = await client.post(f"/reviews/{second.json()['id']}/approve", json={"comments": "SECRET-PRAISE"}, headers=team.hana.headers)
    assert r.status_code == 200, r.text
    return t, old, final


async def test_a_client_sees_three_states_and_only_visible_work(client, team, live):
    await add(client, team)
    await make_task(client, team, title="Waiting to start", due_date=day(2))
    started = await make_task(client, team, title="Being made")
    await client.post(f"/tasks/{started['id']}/timer/start", headers=team.mia.headers)
    waiting = await make_task(client, team, title="With the head")
    await submit(client, team.mia, waiting, team.hana)
    await delivered(client, team, title="Finished")
    secret = await make_task(client, team, title="Hidden task")
    assert (await hide(client, team.hana, "tasks", secret["id"])).status_code == 200
    r = await create(client, team.vic, team.video, team.vic, title="In a hidden subfolder")
    assert r.status_code == 201, r.text
    buried = r.json()
    assert (await hide(client, team.vic, "subfolders", team.video.id)).status_code == 200

    tasks = await work(client, team.cleo, team.project)
    assert {k: t["status"] for k, t in tasks.items()} == {
        "Waiting to start": "pending", "Being made": "in_progress", "With the head": "in_progress", "Finished": "completed",
    }
    one = tasks["Waiting to start"]
    assert set(one) == {"id", "title", "subfolder", "assignees", "due_date", "status", "updated_at", "waiting_for_you"}
    assert set(one["assignees"][0]) == {"id", "name", "avatar_url"} and one["subfolder"]["name"] == "Design" and one["due_date"] == day(2)
    for t in (secret, buried):
        assert (await client.get(f"/portal/tasks/{t['id']}", headers=team.cleo.headers)).status_code == 404
    assert (await client.get(f"/portal/subfolders/{team.video.id}", headers=team.cleo.headers)).status_code == 404


async def test_the_task_page_gives_the_final_files_and_nothing_internal(client, team, live):
    await add(client, team)
    await ChecklistItem(subfolder_id=team.design.id, text="SECRET-CHECK", created_by=team.hana.user.id).insert()
    t, old, final = await delivered(client, team, description="Make the new logo.")
    await client.post(f"/tasks/{t['id']}/activity", json={"kind": "comment", "body": "<p>SECRET-COMMENT</p>"}, headers=team.hana.headers)
    await client.post(f"/tasks/{t['id']}/activity", json={"kind": "change_request", "body": "<p>SECRET-CHANGE</p>"}, headers=team.hana.headers)

    r = await client.get(f"/portal/tasks/{t['id']}", headers=team.cleo.headers)
    assert r.status_code == 200, r.text
    got = r.json()
    assert got["description"] == "Make the new logo." and got["status"] == "completed" and got["completed_at"]
    assert [d["file"]["name"] for d in got["deliverables"]] == ["logo.png"]  # not the version that was sent back
    for text in (r.text, json.dumps(await overview(client, team.cleo, team.project))):
        assert "SECRET" not in text
        for word in SECRETS:
            assert f'"{word}' not in text, word

    ok = await client.get(f"/files/{final['id']}/download", headers=team.cleo.headers)
    assert ok.status_code == 200 and ok.content == b"final"
    assert (await client.get(f"/files/{old['id']}/download", headers=team.cleo.headers)).status_code == 403

    # Hiding the task takes the file away too.
    await hide(client, team.hana, "tasks", t["id"])
    assert (await client.get(f"/files/{final['id']}/download", headers=team.cleo.headers)).status_code == 403


async def test_files_of_unfinished_work_stay_closed(client, team, live):
    await add(client, team)
    brief = await upload(client, team.hana, "brief.pdf", b"brief", "application/pdf")
    t = await make_task(client, team, asset_ids=[brief["id"]])
    sent = await upload(client, team.mia, "wip.png", b"wip", "image/png")
    await submit(client, team.mia, t, team.hana, file_ids=[sent["id"]])
    for f in (brief, sent):
        assert (await client.get(f"/files/{f['id']}/download", headers=team.cleo.headers)).status_code == 403


async def test_the_overview_counts_only_what_the_client_can_see(client, team, live):
    await add(client, team)
    await make_task(client, team, title="Soon", due_date=day(1))
    await make_task(client, team, title="Past", due_date=day(-3))
    await delivered(client, team)
    secret = await make_task(client, team, title="Hidden task", due_date=day(1))
    await hide(client, team.hana, "tasks", secret["id"])
    group = await ChatGroup(
        name="Design chat", member_ids=[team.hana.user.id], client_ids=[team.cleo.user.id], subfolder_id=team.design.id, created_by=team.hana.user.id
    ).insert()
    asked = await client.post(f"/chat/groups/{group.id}/approvals", json={"question": "Is this the logo?"}, headers=team.hana.headers)
    assert asked.status_code == 201, asked.text
    await client.post(f"/projects/{team.project.id}/requirements", json={"title": "Blue", "details": "Navy"}, headers=team.cleo.headers)

    o = await overview(client, team.cleo, team.project)
    assert o["project"]["name"] == "Acme" and o["waiting_approvals"] == 1 and o["completed_this_month"] == 1
    assert o["counts"] == {"pending": 2, "in_progress": 0, "completed": 1, "progress": 33}
    assert [s["name"] for s in o["subfolders"]] == ["Design", "Video"]
    assert o["needs_action"][0]["title"] == "Is this the logo?"
    assert [d["file"]["name"] for d in o["recent_deliverables"]] == ["logo.png"]
    assert [c["title"] for c in o["coming_up"]] == ["Soon"]  # nothing past, nothing hidden
    assert o["requirements"] == {"new": 1, "acknowledged": 0, "in_progress": 0, "done": 0, "not_doing": 0}
    assert {"task_added", "task_completed", "requirement_added"} <= {e["kind"] for e in o["activity"]}
    assert "Hidden task" not in json.dumps(o)
    assert all(set(p) == {"id", "name", "avatar_url"} for p in o["team"]) and "Hana Head" in {p["name"] for p in o["team"]}

    design = (await client.get(f"/portal/subfolders/{team.design.id}", headers=team.cleo.headers)).json()
    assert design["waiting_approvals"] == 1 and len(design["approvals"]) == 1 and design["next_deadline"] == day(1)
    assert [p["name"] for p in design["heads"]] == ["Hana Head"] and design["updated_at"]

    only = await overview(client, team.cleo, team.project, subfolder_id=str(team.video.id))
    assert only["waiting_approvals"] == 0 and only["counts"]["completed"] == 0 and [s["name"] for s in only["subfolders"]] == ["Video"]

    # Hiding the subfolder takes its work, its approvals and its people out.
    await hide(client, team.hana, "subfolders", team.design.id)
    o = await overview(client, team.cleo, team.project)
    assert o["waiting_approvals"] == 0 and o["recent_deliverables"] == [] and o["coming_up"] == [] and [p["name"] for p in o["team"]] == ["Vic Video"]
    assert [s["name"] for s in (await client.get(f"/portal/projects/{team.project.id}/subfolders", headers=team.cleo.headers)).json()] == ["Video"]


async def test_other_projects_and_other_people_get_nothing(client, team, live):
    t = await make_task(client, team)
    paths = (
        f"/portal/projects/{team.project.id}/overview", f"/portal/projects/{team.project.id}/tasks",
        f"/portal/projects/{team.project.id}/subfolders", f"/portal/subfolders/{team.design.id}", f"/portal/tasks/{t['id']}",
    )
    for path in paths:
        assert (await client.get(path, headers=team.cleo.headers)).status_code == 404, path  # not on the project
        for who in (team.admin, team.hana, team.mia):
            assert (await client.get(path, headers=who.headers)).status_code == 403, path  # the portal is the clients'
        assert (await client.get(path)).status_code == 401

    await add(client, team)
    for path in paths:
        assert (await client.get(path, headers=team.cleo.headers)).status_code == 200, path
    assert (await client.get(f"/portal/projects/{team.elsewhere.project_id}/tasks", headers=team.cleo.headers)).status_code == 404
    missing = PydanticObjectId()
    assert (await client.get(f"/portal/tasks/{missing}", headers=team.cleo.headers)).status_code == 404
    # Reading only: the same addresses take no writes.
    assert (await client.patch(f"/portal/tasks/{t['id']}", json={}, headers=team.cleo.headers)).status_code in (403, 405)
    assert await Task.find_all().count() == 1 and (await Project.get(team.project.id)) is not None
