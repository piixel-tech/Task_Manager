from app.models import File, Notification, Project, Subfolder
from app.models.requirement import Requirement
from tests.test_tasks import team, upload  # noqa: F401  (team is a fixture)


async def put_client_on_project(team, who=None):
    who = who or team.cleo
    await Project.find({"_id": team.project.id}).update({"$addToSet": {"client_ids": who.user.id}})


def url(team):
    return f"/projects/{team.project.id}/requirements"


async def add(client, who, team, title="Homepage redesign", details="Make it pop.", **extra):
    return await client.post(url(team), json={"title": title, "details": details, **extra}, headers=who.headers)


async def made(client, who, team, **kw):
    r = await add(client, who, team, **kw)
    assert r.status_code == 201, r.text
    return r.json()


async def listing(client, who, team, **params):
    r = await client.get(url(team), params=params, headers=who.headers)
    assert r.status_code == 200, r.text
    return r.json()


# --- Adding ---------------------------------------------------------------------------------------------------------
async def test_the_client_admin_and_any_head_in_the_project_can_add(client, team):
    await put_client_on_project(team)
    expected = ((team.cleo, "client"), (team.admin, "admin"), (team.hana, "head"), (team.vic, "head"))  # Vic heads another subfolder of the project
    for who, badge in expected:
        r = await add(client, who, team, title=f"By {badge}")
        assert r.status_code == 201, (badge, r.text)
        body = r.json()
        assert body["author_badge"] == badge and body["author"]["id"] == who.id and body["title"] == f"By {badge}"
        assert body["version_count"] == 1 and body["edited"] is False and len(body["versions"]) == 1 and body["versions"][0]["current"] is True
        assert body["can_edit"] is True and body["can_delete"] is True  # your own
        assert (body["status"], body["priority"], body["comments"]) == ("new", "normal", [])


async def test_other_people_cannot_add(client, team, make_user):
    await put_client_on_project(team)
    stranger = await make_user("client", "Stranger Client")
    for who in (team.mia, team.max, team.ollie, stranger):  # plain members, an outsider's head, a client of no project
        assert (await add(client, who, team)).status_code == 403, who
    assert (await client.post(url(team), json={"title": "x", "details": "y"})).status_code == 401
    assert (await client.post(f"/projects/{team.design.id}/requirements", json={"title": "x", "details": "y"}, headers=team.admin.headers)).status_code == 404
    assert await Requirement.find_all().count() == 0


async def test_input_rules(client, team):
    await put_client_on_project(team)
    f = await upload(client, team.cleo, "brief.pdf", b"%PDF")
    link = (await client.post("/files/link", json={"title": "Figma", "url": "https://figma.com/x"}, headers=team.cleo.headers)).json()
    for body in ({}, {"title": "", "details": "x"}, {"title": "   ", "details": "x"}, {"title": "x" * 201, "details": "x"},
                 {"title": "T"}, {"title": "T", "details": "   "}, {"title": "T", "details": "x" * 10001},
                 {"title": "T", "details": "x", "subfolder_id": str(team.elsewhere.id)},  # another project's subfolder
                 {"title": "T", "details": "x", "subfolder_id": "nope"}):
        assert (await client.post(url(team), json=body, headers=team.cleo.headers)).status_code == 422, body
    theirs = await upload(client, team.hana, "h.txt")
    assert (await client.post(url(team), json={"title": "T", "details": "x", "attachment_ids": [theirs["id"]]}, headers=team.cleo.headers)).status_code == 422
    assert (await client.post(url(team), json={"title": "T", "details": "x", "attachment_ids": [str(team.design.id)]}, headers=team.cleo.headers)).status_code == 422

    only_files = await add(client, team.cleo, team, "Files only", "", attachment_ids=[f["id"], link["id"]])  # no written details is fine with attachments
    assert only_files.status_code == 201
    assert [(a["name"], a["kind"]) for a in only_files.json()["attachments"]] == [("brief.pdf", "upload"), ("Figma", "link")]
    tagged = await made(client, team.cleo, team, title="  Tagged   one ", subfolder_id=str(team.design.id))
    assert tagged["title"] == "Tagged one" and tagged["subfolder"] == {"id": str(team.design.id), "name": "Design"}
    assert (await made(client, team.cleo, team))["subfolder"] is None


async def told(type):
    return {n.user_id for n in await Notification.find(Notification.type == type).to_list()}


async def test_a_new_requirement_tells_the_admins_and_the_heads_of_its_subfolder(client, team):
    await put_client_on_project(team)
    await Notification.find_all().delete()
    req = await made(client, team.cleo, team, title="Logo on dark backgrounds", subfolder_id=str(team.design.id))
    assert await told("requirement_new") == {team.admin.user.id, team.hana.user.id}  # not Vic, who heads Video
    note = await Notification.find_one(Notification.user_id == team.hana.user.id)
    assert note.link == f"/app/projects/{team.project.id}?tab=requirements&item={req['id']}"
    await Notification.find_all().delete()
    await made(client, team.cleo, team)  # General: every head in the project
    assert await told("requirement_new") == {team.admin.user.id, team.hana.user.id, team.vic.user.id}


# --- Viewing, search, filter ------------------------------------------------------------------------------------------
async def test_who_can_read_the_record(client, team, make_user):
    await put_client_on_project(team)
    await made(client, team.cleo, team)
    stranger = await make_user("client", "Stranger Client")
    for who in (team.cleo, team.admin, team.hana, team.mia, team.max, team.vic):  # a General one: anyone on the project
        assert (await listing(client, who, team))["total"] == 1, who
    for who in (team.ollie, stranger):
        assert (await client.get(url(team), headers=who.headers)).status_code == 403, who
    assert (await client.get(url(team))).status_code == 401
    assert (await listing(client, team.mia, team))["can_add"] is False and (await listing(client, team.hana, team))["can_add"] is True
    assert (await listing(client, team.cleo, team))["can_add"] is True


async def test_newest_first_with_search_and_subfolder_filter_and_paging(client, team):
    await put_client_on_project(team)
    await made(client, team.cleo, team, title="Brand colours", details="Use #FF5500 and navy", subfolder_id=str(team.design.id))
    await made(client, team.cleo, team, title="Video intro", details="10 seconds, upbeat", subfolder_id=str(team.video.id))
    await made(client, team.hana, team, title="Weekly (report) 100%", details="Every Friday")
    await made(client, team.admin, team, title="Misc", details="No tag")

    assert [r["title"] for r in (await listing(client, team.mia, team))["items"]] == ["Misc", "Weekly (report) 100%", "Brand colours"]  # not Video: Mia isn't in it
    got = await listing(client, team.admin, team)
    assert [r["title"] for r in got["items"]] == ["Misc", "Weekly (report) 100%", "Video intro", "Brand colours"] and got["total"] == 4

    assert [r["title"] for r in (await listing(client, team.mia, team, q="NAVY"))["items"]] == ["Brand colours"]  # case-insensitive, in the details
    assert [r["title"] for r in (await listing(client, team.admin, team, q="video"))["items"]] == ["Video intro"]
    assert (await listing(client, team.mia, team, q="(report)"))["total"] == 1 and (await listing(client, team.mia, team, q="100%"))["total"] == 1
    assert (await listing(client, team.mia, team, q=".*"))["total"] == 0  # regex characters are literal
    assert [r["title"] for r in (await listing(client, team.mia, team, subfolder_id=str(team.design.id)))["items"]] == ["Brand colours"]
    assert (await listing(client, team.mia, team, q="seconds", subfolder_id=str(team.design.id)))["total"] == 0  # both filters apply

    p1 = await listing(client, team.admin, team, limit=3)
    p2 = await listing(client, team.admin, team, limit=3, skip=3)
    assert p1["total"] == 4 and len(p1["items"]) == 3 and [r["title"] for r in p2["items"]] == ["Brand colours"]
    for params in ({"limit": 0}, {"limit": 101}, {"skip": -1}, {"subfolder_id": "nope"}):
        assert (await client.get(url(team), params=params, headers=team.mia.headers)).status_code == 422, params


async def test_the_badge_follows_what_the_author_is_today(client, team):
    await put_client_on_project(team)
    await made(client, team.hana, team)
    assert (await listing(client, team.mia, team))["items"][0]["author_badge"] == "head"
    await Subfolder.find({"_id": team.design.id}).update({"$set": {"head_ids": [team.vic.user.id]}})  # Hana is no longer a head
    assert (await listing(client, team.mia, team))["items"][0]["author_badge"] == "member"


# --- Editing and history -----------------------------------------------------------------------------------------------
async def test_the_author_or_an_admin_edits_and_every_edit_keeps_the_old_version(client, team):
    await put_client_on_project(team)
    old_file = await upload(client, team.cleo, "v1.pdf", b"%PDF")
    new_file = await upload(client, team.cleo, "v2.pdf", b"%PDF")
    req = await made(client, team.cleo, team, title="Logo", details="Blue logo", attachment_ids=[old_file["id"]])
    one = f"/requirements/{req['id']}"

    for who in (team.hana, team.mia, team.vic):  # not the author, and not an admin
        assert (await client.patch(one, json={"details": "hijack"}, headers=who.headers)).status_code == 403, who
    assert (await client.patch(one, json={"details": "x"})).status_code == 401

    r = await client.patch(one, json={"details": "  Green logo  ", "attachment_ids": [new_file["id"]], "title": "Logo v2"}, headers=team.cleo.headers)
    assert r.status_code == 200, r.text
    body = r.json()
    assert (body["title"], body["details"], body["edited"], body["version_count"]) == ("Logo v2", "Green logo", True, 2)
    assert [a["name"] for a in body["attachments"]] == ["v2.pdf"]
    assert [(v["number"], v["current"], v["title"], v["details"]) for v in body["versions"]] == [(2, True, "Logo v2", "Green logo"), (1, False, "Logo", "Blue logo")]
    assert [a["name"] for a in body["versions"][1]["attachments"]] == ["v1.pdf"]  # the old file is still there
    assert body["versions"][1]["edited_by"]["id"] == team.cleo.id and body["versions"][1]["edited_at"]

    await client.patch(one, json={"details": "Red logo"}, headers=team.cleo.headers)
    got = (await client.get(one, headers=team.mia.headers)).json()  # anyone who can view sees the history
    assert [v["details"] for v in got["versions"]] == ["Red logo", "Green logo", "Blue logo"] and got["version_count"] == 3
    assert got["can_edit"] is False and (await client.get(one, headers=team.cleo.headers)).json()["can_edit"] is True
    assert await File.get(old_file["id"]) is not None
    r = await client.patch(one, json={"priority": "urgent"}, headers=team.admin.headers)  # an admin edits anything
    assert r.json()["priority"] == "urgent" and r.json()["versions"][0]["edited_by"]["id"] == team.admin.id
    assert r.json()["versions"][1]["edited_by"]["id"] == team.cleo.id


async def test_edits_can_move_or_clear_the_subfolder_tag_and_must_leave_something(client, team):
    await put_client_on_project(team)
    req = await made(client, team.cleo, team, subfolder_id=str(team.design.id))
    one = f"/requirements/{req['id']}"
    r = await client.patch(one, json={"subfolder_id": str(team.video.id)}, headers=team.cleo.headers)
    assert r.json()["subfolder"]["name"] == "Video" and r.json()["version_count"] == 2  # a tag change is an edit too
    assert r.json()["versions"][1]["subfolder"]["name"] == "Design"
    r = await client.patch(one, json={"subfolder_id": None}, headers=team.cleo.headers)
    assert r.json()["subfolder"] is None
    r = await client.patch(one, json={"title": "Only the title"}, headers=team.cleo.headers)  # untouched fields stay
    assert r.json()["details"] == "Make it pop." and r.json()["subfolder"] is None

    assert (await client.patch(one, json={"subfolder_id": str(team.elsewhere.id)}, headers=team.cleo.headers)).status_code == 422
    assert (await client.patch(one, json={"title": ""}, headers=team.cleo.headers)).status_code == 422
    assert (await client.patch(one, json={"details": "   "}, headers=team.cleo.headers)).status_code == 422  # nothing left to say
    assert (await client.patch(one, json={"attachment_ids": [str(team.design.id)]}, headers=team.cleo.headers)).status_code == 422
    assert (await client.patch(f"/requirements/{team.design.id}", json={"title": "x"}, headers=team.cleo.headers)).status_code == 404


async def test_a_change_that_changes_nothing_adds_no_history_and_no_notice(client, team):
    await put_client_on_project(team)
    req = await made(client, team.cleo, team)
    await Notification.find_all().delete()
    r = await client.patch(f"/requirements/{req['id']}", json={"title": req["title"], "details": req["details"]}, headers=team.cleo.headers)
    assert r.status_code == 200 and r.json()["version_count"] == 1 and r.json()["edited"] is False
    assert await Notification.find_all().count() == 0


async def test_editing_a_requirement_creates_no_notification(client, team):
    await put_client_on_project(team)
    req = await made(client, team.cleo, team)
    await Notification.find_all().delete()
    await client.patch(f"/requirements/{req['id']}", json={"details": "Changed my mind"}, headers=team.cleo.headers)
    assert await Notification.find_all().count() == 0


async def test_a_client_removed_from_the_project_loses_access(client, team):
    await put_client_on_project(team)
    req = await made(client, team.cleo, team)
    await Project.find({"_id": team.project.id}).update({"$pull": {"client_ids": team.cleo.user.id}})
    assert (await client.get(url(team), headers=team.cleo.headers)).status_code == 403
    assert (await client.get(f"/requirements/{req['id']}", headers=team.cleo.headers)).status_code == 403
    assert (await client.patch(f"/requirements/{req['id']}", json={"details": "x"}, headers=team.cleo.headers)).status_code == 403


# --- Deleting (archiving) --------------------------------------------------------------------------------------------------
async def test_deleting_archives_it_for_the_admins_and_it_can_be_restored(client, team):
    await put_client_on_project(team)
    f = await upload(client, team.cleo, "old.pdf", b"%PDF")
    req = await made(client, team.cleo, team, title="Doomed", attachment_ids=[f["id"]])
    one = f"/requirements/{req['id']}"
    for who in (team.hana, team.vic, team.mia):  # not their own
        assert (await client.delete(one, headers=who.headers)).status_code == 403, who
    assert (await client.delete(one)).status_code == 401

    mine = await made(client, team.hana, team, title="Hana own")  # a head deletes their own
    assert (await client.delete(f"/requirements/{mine['id']}", headers=team.vic.headers)).status_code == 403
    assert (await client.delete(f"/requirements/{mine['id']}", headers=team.hana.headers)).status_code == 204
    assert (await client.delete(one, headers=team.cleo.headers)).status_code == 204  # and a client their own

    assert (await listing(client, team.admin, team))["total"] == 0
    archived = await listing(client, team.admin, team, archived=True)
    assert {r["title"] for r in archived["items"]} == {"Doomed", "Hana own"}
    assert all(r["archived"] and r["can_restore"] and not r["can_edit"] for r in archived["items"])
    for who in (team.cleo, team.hana):  # only admins see archived ones
        assert (await client.get(url(team), params={"archived": True}, headers=who.headers)).status_code == 403, who
        assert (await client.get(one, headers=who.headers)).status_code == 404, who
    assert await File.find_all().count() == 1  # nothing is destroyed
    assert (await client.delete(one, headers=team.admin.headers)).status_code == 409
    assert (await client.post(f"{one}/restore", headers=team.cleo.headers)).status_code == 403
    assert (await client.post(f"{one}/restore", headers=team.admin.headers)).status_code == 200
    assert (await client.get(one, headers=team.cleo.headers)).status_code == 200


# --- Status, comments, permissions per subfolder ---------------------------------------------------------------------------
async def test_status_belongs_to_admins_and_the_tagged_subfolders_heads(client, team):
    await put_client_on_project(team)
    req = await made(client, team.cleo, team, subfolder_id=str(team.design.id))
    one = f"/requirements/{req['id']}/status"
    for who in (team.cleo, team.mia, team.vic):
        assert (await client.patch(one, json={"status": "done"}, headers=who.headers)).status_code == 403, who
    assert (await client.patch(one, json={"status": "not_doing"}, headers=team.hana.headers)).status_code == 422  # say why
    assert (await client.patch(one, json={"status": "later"}, headers=team.hana.headers)).status_code == 422

    await Notification.find_all().delete()
    r = await client.patch(one, json={"status": "not_doing", "reason": "Out of scope"}, headers=team.hana.headers)
    assert r.status_code == 200, r.text
    assert (r.json()["status"], r.json()["not_doing_reason"]) == ("not_doing", "Out of scope")
    assert await told("requirement_status") == {team.cleo.user.id}  # the creator
    note = await Notification.find_one(Notification.type == "requirement_status")
    assert note.link == f"/client/subfolders?tab=requirements&item={req['id']}" and "Out of scope" in note.body
    r = await client.patch(one, json={"status": "in_progress", "reason": "ignored"}, headers=team.admin.headers)
    assert r.json()["not_doing_reason"] is None
    assert (await listing(client, team.cleo, team, status="in_progress"))["total"] == 1
    assert (await listing(client, team.cleo, team, status="new"))["total"] == 0


async def test_comments_come_from_anyone_who_can_read_it_and_tell_the_creator(client, team):
    await put_client_on_project(team)
    req = await made(client, team.cleo, team, subfolder_id=str(team.design.id))
    one = f"/requirements/{req['id']}/comments"
    await Notification.find_all().delete()
    for who in (team.mia, team.hana, team.admin):
        assert (await client.post(one, json={"text": f"  From {who.id}  "}, headers=who.headers)).status_code == 201, who
    assert (await client.post(one, json={"text": "Nope"}, headers=team.vic.headers)).status_code == 403  # not in Design
    assert (await client.post(one, json={"text": "   "}, headers=team.mia.headers)).status_code == 422
    assert await Notification.find(Notification.type == "requirement_comment", Notification.user_id == team.cleo.user.id).count() == 3
    assert await Notification.find(Notification.type == "requirement_comment").count() == 3
    await Notification.find_all().delete()
    r = await client.post(one, json={"text": "Thanks"}, headers=team.cleo.headers)  # your own comment tells nobody
    assert r.status_code == 201 and await Notification.find_all().count() == 0
    assert r.json()["comment_count"] == 4 and r.json()["comments"][0]["text"] == f"From {team.mia.id}"


async def test_what_each_person_may_do(client, team):
    await put_client_on_project(team)
    video = await made(client, team.cleo, team, title="Video", subfolder_id=str(team.video.id))
    design = await made(client, team.admin, team, title="Design", subfolder_id=str(team.design.id))
    # a head adds to the subfolder they head, not to another
    assert (await add(client, team.hana, team, subfolder_id=str(team.video.id))).status_code in (403, 422)
    assert (await client.get(f"/requirements/{video['id']}", headers=team.mia.headers)).status_code == 403
    mine = await listing(client, team.hana, team)
    assert mine["add_general"] is True and mine["add_subfolders"] == [str(team.design.id)] and mine["can_see_archived"] is False
    row = next(r for r in mine["items"] if r["id"] == design["id"])
    assert (row["can_set_status"], row["can_convert"], row["can_edit"], row["can_delete"]) == (True, True, False, False)
    got = (await listing(client, team.mia, team))["items"][0]
    assert (got["can_set_status"], got["can_convert"], got["can_comment"]) == (False, False, True)
    theirs = await listing(client, team.cleo, team, added_by=team.admin.id)
    assert [r["title"] for r in theirs["items"]] == ["Design"] and {a["id"] for a in theirs["authors"]} == {team.cleo.id, team.admin.id}
    assert [r["title"] for r in (await listing(client, team.cleo, team, general=True))["items"]] == []


async def test_rich_details_are_cleaned_and_the_client_sees_linked_tasks(client, team):
    await put_client_on_project(team)
    req = await made(client, team.cleo, team, details="<p><strong>Blue</strong><script>x()</script></p>", details_html=True, priority="urgent")
    assert req["details"] == "<p><strong>Blue</strong></p>" and req["details_html"] is True
    assert (await add(client, team.cleo, team, details="<p> </p>", details_html=True)).status_code == 422
    assert (await listing(client, team.cleo, team, priority="urgent"))["total"] == 1
    body = {"subfolder_id": str(team.design.id), "title": "Make it blue", "description": "x", "assignee_id": team.mia.id, "from_requirement_id": req["id"]}
    assert (await client.post("/tasks", json={**body}, headers=team.mia.headers)).status_code == 403  # members can't convert
    task = await client.post("/tasks", json=body, headers=team.hana.headers)
    assert task.status_code == 201, task.text
    seen = (await client.get(f"/requirements/{req['id']}", headers=team.cleo.headers)).json()
    assert seen["tasks"] == [{"id": task.json()["id"], "title": "Make it blue", "status": "pending"}]
    assert (await client.patch(f"/tasks/{task.json()['id']}/client-visibility", json={"client_visible": False}, headers=team.hana.headers)).status_code == 200
    assert (await client.get(f"/requirements/{req['id']}", headers=team.cleo.headers)).json()["tasks"] == []


async def test_deleting_a_project_removes_its_requirements_and_files(client, team):
    await put_client_on_project(team)
    f = await upload(client, team.cleo, "spec.pdf", b"%PDF")
    await made(client, team.cleo, team, attachment_ids=[f["id"]])
    assert (await client.delete(f"/projects/{team.project.id}", headers=team.admin.headers)).status_code == 204
    assert await Requirement.find_all().count() == 0  # it waits in the Trash with the project; its files stay until it is purged
    assert await File.find_all().count() == 1


async def test_a_task_made_from_a_requirement_shares_its_files_and_links(client, team):
    await put_client_on_project(team)
    f = await upload(client, team.cleo)
    link = (await client.post("/files/link", json={"title": "Brief", "url": "https://example.com/brief"}, headers=team.cleo.headers)).json()
    req = await made(client, team.cleo, team, title="Logo files", details="Use the blue one", attachment_ids=[f["id"], link["id"]])
    body = {
        "subfolder_id": str(team.design.id),
        "title": "Prepare logo",
        "description": "From the client",
        "assignee_id": team.hana.id,
        "from_requirement_id": req["id"],
        "asset_ids": [f["id"], link["id"]],
    }
    r = await client.post("/tasks", json=body, headers=team.hana.headers)
    assert r.status_code == 201, r.text
    task = r.json()
    assert [a["id"] for a in task["assets"]] == [f["id"], link["id"]]  # the same stored records: nothing copied or re-uploaded
    assert await File.find_all().count() == 2
    assert task["requirement"]["id"] == req["id"] and task["requirement"]["title"] == "Logo files"
    listed = (await client.get(url(team), headers=team.hana.headers)).json()["items"]
    assert listed[0]["task"] == {"id": task["id"], "title": "Prepare logo", "status": None}  # "Task created" on the requirement
    assert (await client.post("/tasks", json={**body, "from_requirement_id": "0" * 24}, headers=team.hana.headers)).status_code == 404
    # Someone else's file that is not part of the requirement is still refused.
    other = await upload(client, team.cleo, "other.pdf", b"%PDF")
    assert (await client.post("/tasks", json={**body, "asset_ids": [other["id"]]}, headers=team.hana.headers)).status_code == 422


async def test_shared_requirement_files_survive_either_side_going_away(client, team):
    await put_client_on_project(team)
    f = await upload(client, team.cleo)
    req = await made(client, team.cleo, team, title="Logo files", attachment_ids=[f["id"]])
    body = {
        "subfolder_id": str(team.design.id), "title": "Prepare logo", "description": "x",
        "assignee_id": team.hana.id, "from_requirement_id": req["id"], "asset_ids": [f["id"]],
    }
    task = (await client.post("/tasks", json=body, headers=team.hana.headers)).json()
    # Dropping it from the task and deleting the task leave the requirement's file in place.
    assert (await client.patch(f"/tasks/{task['id']}", json={"asset_ids": []}, headers=team.hana.headers)).status_code == 200
    assert (await client.delete(f"/files/{f['id']}", headers=team.cleo.headers)).status_code == 204
    assert await File.find_all().count() == 1
    again = (await client.post("/tasks", json=body, headers=team.hana.headers)).json()
    assert (await client.delete(f"/tasks/{again['id']}", headers=team.admin.headers)).status_code == 204
    assert await File.find_all().count() == 1
    assert (await client.get(url(team), headers=team.cleo.headers)).json()["items"][0]["attachments"][0]["id"] == f["id"]