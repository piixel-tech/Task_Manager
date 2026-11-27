from datetime import datetime, timedelta, timezone

from beanie import PydanticObjectId

from app.core.timeutil import today_local
from app.models import Task, TaskReview
from tests.test_tasks import create, make_task, team  # noqa: F401  (team is a fixture)


def names(r):
    return sorted(x["title"] for x in r.json()["rows"])


async def rows(client, who, team, **params):
    q = "&".join(f"{k}={v}" for k, v in params.items())
    return await client.get(f"/daily-tasks?project_id={team.project.id}" + (f"&{q}" if q else ""), headers=who.headers)


async def test_staff_only_and_login_required(client, team):
    assert (await client.get(f"/daily-tasks?project_id={team.project.id}")).status_code == 401
    assert (await client.get("/daily-tasks/projects", headers=team.cleo.headers)).status_code == 403
    assert (await rows(client, team.cleo, team)).status_code == 403


async def test_projects_are_the_ones_i_am_part_of(client, team):
    async def listing(who):
        return [p["name"] for p in (await client.get("/daily-tasks/projects", headers=who.headers)).json()]

    assert await listing(team.mia) == ["Acme"]
    assert await listing(team.ollie) == ["Other"]
    assert await listing(team.admin) == ["Acme", "Other"]


async def test_an_employee_sees_only_their_own_tasks(client, team):
    await create(client, team.hana, team.design, team.mia, title="Mia's task")
    await create(client, team.hana, team.design, team.max, title="Max's task")
    assert names(await rows(client, team.mia, team)) == ["Mia's task"]
    assert names(await rows(client, team.max, team)) == ["Max's task"]
    assert (await rows(client, team.ollie, team)).status_code == 403  # not part of this project


async def test_a_head_also_sees_the_members_of_the_subfolders_they_head(client, team):
    await create(client, team.hana, team.design, team.mia, title="Mia's task")
    await create(client, team.hana, team.design, team.max, title="Max's task")
    await create(client, team.vic, team.video, team.vic, title="Vic's own task")
    assert names(await rows(client, team.hana, team)) == ["Max's task", "Mia's task"]  # not Video's
    assert names(await rows(client, team.vic, team)) == ["Vic's own task"]


async def test_an_admin_sees_everyone(client, team):
    await create(client, team.hana, team.design, team.mia, title="A")
    await create(client, team.vic, team.video, team.vic, title="B")
    assert names(await rows(client, team.admin, team)) == ["A", "B"]


async def test_a_row_has_the_columns_and_plain_text_details(client, team):
    due = (today_local() + timedelta(days=3)).isoformat()
    t = await create(client, team.hana, team.design, team.mia, title="Homepage", description="<p>Hero &amp; <b>three</b> blurbs</p>", html=True, due_date=due, priority="urgent")
    assert t.status_code == 201
    row = (await rows(client, team.mia, team)).json()["rows"][0]
    assert row["date"] == today_local().isoformat() and row["title"] == "Homepage"
    assert row["details"] == "Hero & three blurbs"
    assert row["assignee"]["name"] == "Mia Member" and row["deadline"] == due
    assert row["status"] == "todo" and row["priority"] == "urgent" and row["completed_on"] is None
    assert "subfolder" not in row and "subfolder_id" not in row  # subfolder names are not shown


async def test_the_completion_date_is_when_it_was_approved(client, team):
    task = await make_task(client, team)
    await Task.find({"_id": PydanticObjectId(task["id"])}).update({"$set": {"status": "approved"}})
    t = await Task.get(PydanticObjectId(task["id"]))
    await TaskReview(task_id=t.id, round=1, submitted_by=t.assignee_id, approver_id=t.created_by, note="done", decision="approved", decided_at=datetime.now(timezone.utc)).insert()
    row = (await rows(client, team.mia, team)).json()["rows"][0]
    assert row["status"] == "approved" and row["completed_on"] == today_local().isoformat()


async def test_filters_by_date_range_person_and_status(client, team):
    await create(client, team.hana, team.design, team.mia, title="Mia")
    await create(client, team.hana, team.design, team.max, title="Max")
    today = today_local().isoformat()
    tomorrow = (today_local() + timedelta(days=1)).isoformat()
    yesterday = (today_local() - timedelta(days=1)).isoformat()
    assert names(await rows(client, team.admin, team, **{"from": today, "to": today})) == ["Max", "Mia"]
    assert names(await rows(client, team.admin, team, **{"from": tomorrow, "to": tomorrow})) == []
    assert names(await rows(client, team.admin, team, **{"from": yesterday, "to": yesterday})) == []
    assert names(await rows(client, team.admin, team, assignee_id=team.max.id)) == ["Max"]
    assert names(await rows(client, team.admin, team, status="approved")) == []
    assert names(await rows(client, team.admin, team, status="todo")) == ["Max", "Mia"]
    assert (await rows(client, team.admin, team, **{"from": tomorrow, "to": today})).status_code == 422


async def test_all_tab_is_every_project_i_can_see_with_the_same_visibility_rules(client, team):
    async def everything(who, **params):
        q = "&".join(f"{k}={v}" for k, v in params.items())
        return await client.get("/daily-tasks" + (f"?{q}" if q else ""), headers=who.headers)

    await create(client, team.hana, team.design, team.mia, title="Mia's task")
    await create(client, team.hana, team.design, team.max, title="Max's task")
    await create(client, team.vic, team.video, team.vic, title="Vic's own task")
    assert names(await everything(team.mia)) == ["Mia's task"]
    assert names(await everything(team.hana)) == ["Max's task", "Mia's task"]
    assert names(await everything(team.admin)) == ["Max's task", "Mia's task", "Vic's own task"]
    assert (await everything(team.cleo)).status_code == 403
    assert (await client.get("/daily-tasks")).status_code == 401

    got = (await everything(team.mia)).json()["rows"][0]
    assert got["project_name"] == "Acme" and got["project_id"] == str(team.project.id) and got["client_names"] == []
    # the same filters apply
    assert names(await everything(team.admin, assignee_id=team.max.id)) == ["Max's task"]
    today = today_local().isoformat()
    assert len((await everything(team.admin, **{"from": today, "to": today})).json()["rows"]) == 3
    assert (await everything(team.admin, **{"from": "2000-01-01", "to": "2000-01-02"})).json()["rows"] == []
