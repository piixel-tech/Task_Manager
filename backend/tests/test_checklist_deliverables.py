from app.models.deliverable import StageDef
from app.core.timeutil import today_local
from app.models import ChecklistItem, DeliverablePlan, File, Notification, Project, Subfolder
from tests.test_tasks import team, upload  # noqa: F401  (team is a fixture)

MONTH = "2026-11"


def cl(sub):
    return f"/subfolders/{sub.id}/checklist"


async def add(client, who, sub, text="Collect brand assets", **extra):
    return await client.post(cl(sub), json={"text": text, **extra}, headers=who.headers)


# --- Checklist: add / read ---------------------------------------------------------------------------------
async def test_any_member_adds_items_and_the_list_records_who_and_when(client, team):
    for who in (team.hana, team.mia, team.max):  # head and plain members alike
        r = await add(client, who, team.design, f"item by {who.user.name}")
        assert r.status_code == 201, r.text
        assert r.json()["created_by"]["id"] == who.id and "done" not in r.json() and r.json()["can_edit"] is True
    got = (await client.get(cl(team.design), headers=team.max.headers)).json()
    assert [i["text"] for i in got["items"]] == ["item by Hana Head", "item by Mia Member", "item by Max Member"]
    assert got["can_write"] is True and got["can_manage"] is False
    assert (await client.get(cl(team.design), headers=team.hana.headers)).json()["can_manage"] is True


async def test_text_validation(client, team):
    for body in ({}, {"text": ""}, {"text": "   "}, {"text": "x" * 501}):
        assert (await client.post(cl(team.design), json=body, headers=team.mia.headers)).status_code == 422, body


async def test_checklist_access_follows_the_roles_table(client, team):
    await add(client, team.mia, team.design)
    # Design is private: a member of the sibling subfolder cannot read it either, nor can an outsider
    assert (await client.get(cl(team.design), headers=team.vic.headers)).status_code == 403
    assert (await add(client, team.vic, team.design)).status_code == 403
    assert (await client.get(cl(team.design), headers=team.ollie.headers)).status_code == 403
    assert (await add(client, team.ollie, team.design)).status_code == 403
    assert (await client.get(cl(team.design), headers=team.cleo.headers)).status_code == 403
    assert (await add(client, team.cleo, team.design)).status_code == 403
    assert (await client.get(cl(team.design))).status_code == 401
    assert (await add(client, team.admin, team.design)).status_code == 201  # admin may do anything
    assert (await client.get(f"/subfolders/{team.design.id}x/checklist", headers=team.mia.headers)).status_code == 422


# --- Editing ---------------------------------------------------------------------------------------------------
async def test_only_the_author_edits_an_item_and_there_is_no_tick(client, team):
    item = (await add(client, team.mia, team.design, "Book studio")).json()
    assert item["updated_at"] is None
    r = await client.patch(f"/checklist/{item['id']}", json={"text": "  Book the big studio "}, headers=team.mia.headers)
    assert r.status_code == 200 and r.json()["text"] == "Book the big studio" and r.json()["updated_at"]
    assert r.json()["created_by"]["id"] == team.mia.id and r.json()["can_edit"] is True

    for who in (team.max, team.hana, team.admin):  # other members, even heads and admins, can't reword it
        assert (await client.patch(f"/checklist/{item['id']}", json={"text": "hijack"}, headers=who.headers)).status_code == 403, who
    assert (await client.patch(f"/checklist/{item['id']}", json={"text": "x"}, headers=team.vic.headers)).status_code == 403
    assert (await client.patch(f"/checklist/{item['id']}", json={"text": "x"})).status_code == 401
    for body in ({}, {"text": ""}, {"text": "   "}, {"text": "x" * 501}, {"done": True}):
        assert (await client.patch(f"/checklist/{item['id']}", json=body, headers=team.mia.headers)).status_code == 422, body
    assert (await client.patch(f"/checklist/{team.design.id}", json={"text": "x"}, headers=team.mia.headers)).status_code == 404

    got = (await client.get(cl(team.design), headers=team.max.headers)).json()["items"][0]
    assert got["text"] == "Book the big studio" and got["can_edit"] is False and got["can_delete"] is False
    assert (await client.get(cl(team.design), headers=team.hana.headers)).json()["items"][0]["can_delete"] is True


# --- Attachments -------------------------------------------------------------------------------------------------------
async def test_attach_files_and_links_and_show_who_attached(client, team):
    f = await upload(client, team.mia, "moodboard.txt", b"colours")
    link = (await client.post("/files/link", json={"title": "Brand guide", "url": "https://example.com/b"}, headers=team.max.headers)).json()
    item = (await add(client, team.mia, team.design, attachment_ids=[f["id"]])).json()
    assert [a["name"] for a in item["attachments"]] == ["moodboard.txt"] and item["attachments"][0]["owner"]["id"] == team.mia.id

    r = await client.post(f"/checklist/{item['id']}/attachments", json={"file_ids": [link["id"]]}, headers=team.max.headers)
    assert r.status_code == 200
    assert [(a["name"], a["kind"], a["owner"]["id"]) for a in r.json()["attachments"]] == [
        ("moodboard.txt", "upload", team.mia.id),
        ("Brand guide", "link", team.max.id),
    ]
    again = await client.post(f"/checklist/{item['id']}/attachments", json={"file_ids": [link["id"]]}, headers=team.max.headers)
    assert len(again.json()["attachments"]) == 2  # no duplicates


async def test_cannot_attach_someone_elses_or_missing_files_or_as_a_non_member(client, team):
    theirs = await upload(client, team.hana, "hers.txt")
    item = (await add(client, team.mia, team.design)).json()
    assert (await client.post(f"/checklist/{item['id']}/attachments", json={"file_ids": [theirs["id"]]}, headers=team.mia.headers)).status_code == 422
    assert (await client.post(f"/checklist/{item['id']}/attachments", json={"file_ids": [str(team.design.id)]}, headers=team.mia.headers)).status_code == 422
    assert (await client.post(f"/checklist/{item['id']}/attachments", json={"file_ids": []}, headers=team.mia.headers)).status_code == 422
    own = await upload(client, team.vic)
    assert (await client.post(f"/checklist/{item['id']}/attachments", json={"file_ids": [own["id"]]}, headers=team.vic.headers)).status_code == 403
    assert (await add(client, team.mia, team.design, attachment_ids=[theirs["id"]])).status_code == 422


async def test_remove_attachment_by_its_owner_or_a_head_and_the_file_is_deleted(client, team):
    mine = await upload(client, team.mia, "mine.txt")
    maxs = await upload(client, team.max, "maxs.txt")
    item = (await add(client, team.mia, team.design, attachment_ids=[mine["id"]])).json()
    await client.post(f"/checklist/{item['id']}/attachments", json={"file_ids": [maxs["id"]]}, headers=team.max.headers)

    assert (await client.delete(f"/checklist/{item['id']}/attachments/{maxs['id']}", headers=team.mia.headers)).status_code == 403  # not hers
    r = await client.delete(f"/checklist/{item['id']}/attachments/{mine['id']}", headers=team.mia.headers)
    assert r.status_code == 200 and [a["name"] for a in r.json()["attachments"]] == ["maxs.txt"]
    assert await File.get(mine["id"]) is None
    assert (await client.delete(f"/checklist/{item['id']}/attachments/{maxs['id']}", headers=team.hana.headers)).status_code == 200  # head
    assert await File.find_all().count() == 0
    assert (await client.delete(f"/checklist/{item['id']}/attachments/{maxs['id']}", headers=team.hana.headers)).status_code == 404


# --- Deleting ---------------------------------------------------------------------------------------------------
async def test_delete_by_creator_head_or_admin_only_and_removes_files(client, team):
    f = await upload(client, team.mia)
    a = (await add(client, team.mia, team.design, attachment_ids=[f["id"]])).json()
    b = (await add(client, team.mia, team.design)).json()
    c = (await add(client, team.mia, team.design)).json()
    assert (await client.delete(f"/checklist/{a['id']}", headers=team.max.headers)).status_code == 403  # another member
    assert (await client.delete(f"/checklist/{a['id']}", headers=team.vic.headers)).status_code == 403
    assert (await client.delete(f"/checklist/{a['id']}", headers=team.mia.headers)).status_code == 204
    assert await File.find_all().count() == 0
    assert (await client.delete(f"/checklist/{b['id']}", headers=team.hana.headers)).status_code == 204
    assert (await client.delete(f"/checklist/{c['id']}", headers=team.admin.headers)).status_code == 204
    assert await ChecklistItem.find_all().count() == 0
    assert (await client.delete(f"/checklist/{c['id']}", headers=team.admin.headers)).status_code == 404


async def test_essentials_changes_create_no_notification(client, team):
    await Notification.find_all().delete()
    item = (await add(client, team.mia, team.design, "Book studio")).json()
    await client.patch(f"/checklist/{item['id']}", json={"text": "Book the studio"}, headers=team.mia.headers)
    await client.post(f"/checklist/{item['id']}/pin", headers=team.mia.headers)
    await client.delete(f"/checklist/{item['id']}", headers=team.admin.headers)
    assert await Notification.find_all().count() == 0  # nobody is told: no bell, popup, push, sound or email


# --- Deliverables: counts ---------------------------------------------------------------------------------------
def dl(sub, month=MONTH):
    return f"/subfolders/{sub.id}/deliverables/{month}"


async def set_counts(client, who, sub, counts, month=MONTH):
    return await client.put(dl(sub, month), json={"counts": counts}, headers=who.headers)


async def test_head_sets_counts_and_numbered_items_appear(client, team):
    r = await set_counts(client, team.hana, team.design, {"Reels": 12, "Creatives": 8})
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["month"] == MONTH and d["total"] == 20 and d["progress"] == 0
    assert d["stages"] == ["writing", "shoot_pending", "shoot", "editing", "waiting_approval", "approved", "posted"]
    assert d["stage_labels"]["shoot_pending"] == "Shoot pending"
    assert [(t["type"], t["total"]) for t in d["types"]] == [("Reels", 12), ("Creatives", 8)] or sorted(
        (t["type"], t["total"]) for t in d["types"]
    ) == [("Creatives", 8), ("Reels", 12)]
    reels = [i for i in d["items"] if i["type"] == "Reels"]
    assert [i["number"] for i in reels] == list(range(1, 13)) and reels[2]["title"] == "Reels 3"
    assert all(i["stage"] == "writing" for i in d["items"]) and d["by_stage"]["writing"] == 20
    assert d["can_set_counts"] is True and d["can_set_stage"] is True


async def test_members_and_admin_may_set_counts_but_view_only_and_outsiders_may_not(client, team):
    assert (await set_counts(client, team.admin, team.design, {"Reels": 2})).status_code == 200
    for who in (team.vic, team.ollie, team.cleo):
        assert (await set_counts(client, who, team.design, {"Reels": 5})).status_code == 403, who
    assert (await set_counts(client, team.mia, team.design, {"Reels": 3})).status_code == 200  # a plain member adds
    assert (await client.put(dl(team.design), json={"counts": {"Reels": 5}})).status_code == 401
    assert (await set_counts(client, team.hana, team.video, {"Reels": 1})).status_code == 403  # head of a different subfolder


async def test_count_validation(client, team):
    for counts in ({}, {"Reels": -1}, {"Reels": 201}, {"": 3}, {"   ": 3}, {"x" * 41: 1}, {"Reels": 1, "reels": 2}):
        assert (await set_counts(client, team.hana, team.design, counts)).status_code == 422, counts
    assert (await set_counts(client, team.hana, team.design, {"Reels": 1}, month="2026-13")).status_code == 422
    assert (await set_counts(client, team.hana, team.design, {"Reels": 1}, month="nov")).status_code == 422
    assert (await set_counts(client, team.hana, team.design, {f"T{i}": 1 for i in range(21)})).status_code == 422
    assert await DeliverablePlan.find_all().count() == 0 or all(not p.items for p in await DeliverablePlan.find_all().to_list())


async def test_raising_counts_adds_the_next_numbers_and_keeps_existing_progress(client, team):
    d = (await set_counts(client, team.hana, team.design, {"Reels": 2})).json()
    first = d["items"][0]
    await client.patch(f"{dl(team.design)}/items/{first['id']}", json={"stage": "editing"}, headers=team.mia.headers)
    d = (await set_counts(client, team.hana, team.design, {"  reels ": 4})).json()  # case/space-insensitive, same type
    assert [i["number"] for i in d["items"]] == [1, 2, 3, 4] and {i["type"] for i in d["items"]} == {"Reels"}
    assert next(i for i in d["items"] if i["id"] == first["id"])["stage"] == "editing"
    assert (await set_counts(client, team.hana, team.design, {"Reels": 4})).json()["total"] == 4  # same count: no-op


async def test_lowering_counts_removes_the_highest_but_never_work_that_moved_on(client, team):
    d = (await set_counts(client, team.hana, team.design, {"Reels": 4, "Creatives": 2})).json()
    d = (await set_counts(client, team.hana, team.design, {"Reels": 2})).json()
    assert sorted((t["type"], t["total"]) for t in d["types"]) == [("Creatives", 2), ("Reels", 2)]  # Creatives untouched
    assert [i["number"] for i in d["items"] if i["type"] == "Reels"] == [1, 2]

    two = next(i for i in d["items"] if i["type"] == "Reels" and i["number"] == 2)
    await client.patch(f"{dl(team.design)}/items/{two['id']}", json={"stage": "shoot"}, headers=team.mia.headers)
    r = await set_counts(client, team.hana, team.design, {"Reels": 1})
    assert r.status_code == 409 and "Reels 2" in r.json()["detail"]
    assert (await client.get(f"/subfolders/{team.design.id}/deliverables?month={MONTH}", headers=team.hana.headers)).json()["total"] == 4

    gone = (await set_counts(client, team.hana, team.design, {"Creatives": 0})).json()  # zero removes the type
    assert [t["type"] for t in gone["types"]] == ["Reels"]


async def test_months_are_independent_and_default_is_the_current_month(client, team):
    await set_counts(client, team.hana, team.design, {"Reels": 3}, month="2026-11")
    await set_counts(client, team.hana, team.design, {"Reels": 5}, month="2026-12")
    now = today_local().strftime("%Y-%m")
    nov = (await client.get(f"/subfolders/{team.design.id}/deliverables?month=2026-11", headers=team.mia.headers)).json()
    dec = (await client.get(f"/subfolders/{team.design.id}/deliverables?month=2026-12", headers=team.mia.headers)).json()
    assert (nov["total"], dec["total"]) == (3, 5)
    default = (await client.get(f"/subfolders/{team.design.id}/deliverables", headers=team.mia.headers)).json()
    assert default["month"] == now
    empty = (await client.get(f"/subfolders/{team.design.id}/deliverables?month=2030-01", headers=team.mia.headers)).json()
    assert empty["total"] == 0 and empty["items"] == [] and empty["types"] == [] and empty["progress"] == 0
    assert await DeliverablePlan.find(DeliverablePlan.month == "2030-01").count() == 0  # reading doesn't create plans
    assert (await client.get(f"/subfolders/{team.design.id}/deliverables?month=bad", headers=team.mia.headers)).status_code == 422


# --- Deliverables: stages + tracker -----------------------------------------------------------------------------
async def test_any_member_changes_a_stage_and_the_tracker_counts_it(client, team):
    d = (await set_counts(client, team.hana, team.design, {"Reels": 4, "Creatives": 2})).json()
    reels = [i for i in d["items"] if i["type"] == "Reels"]
    moves = [(reels[0], "posted", team.mia), (reels[1], "editing", team.max), (reels[2], "editing", team.hana)]
    for item, stage, who in moves:
        r = await client.patch(f"{dl(team.design)}/items/{item['id']}", json={"stage": stage}, headers=who.headers)
        assert r.status_code == 200, r.text
    d = r.json()
    by = {t["type"]: t for t in d["types"]}
    assert by["Reels"]["by_stage"]["posted"] == 1 and by["Reels"]["by_stage"]["editing"] == 2 and by["Reels"]["by_stage"]["writing"] == 1
    assert by["Creatives"]["by_stage"]["writing"] == 2 and by["Creatives"]["progress"] == 0
    assert by["Reels"]["progress"] == round(100 * (6 + 3 + 3) / (4 * 6))  # average position along the 7 stages
    assert d["by_stage"]["editing"] == 2 and d["total"] == 6 and 0 < d["progress"] < 100
    moved = next(i for i in d["items"] if i["id"] == reels[1]["id"])
    assert moved["stage"] == "editing" and moved["updated_by"]["id"] == team.max.id and moved["updated_at"]


async def test_all_posted_is_100_percent_and_stages_can_move_backwards(client, team):
    d = (await set_counts(client, team.hana, team.design, {"Reels": 2})).json()
    for i in d["items"]:
        r = await client.patch(f"{dl(team.design)}/items/{i['id']}", json={"stage": "posted"}, headers=team.mia.headers)
    assert r.json()["progress"] == 100 and r.json()["types"][0]["progress"] == 100
    r = await client.patch(f"{dl(team.design)}/items/{d['items'][0]['id']}", json={"stage": "shoot_pending"}, headers=team.mia.headers)
    assert r.json()["items"][0]["stage"] == "shoot_pending" and r.json()["progress"] < 100


async def test_stage_permissions_and_validation(client, team):
    d = (await set_counts(client, team.hana, team.design, {"Reels": 1})).json()
    item = d["items"][0]["id"]
    for who in (team.vic, team.ollie, team.cleo):
        assert (await client.patch(f"{dl(team.design)}/items/{item}", json={"stage": "shoot"}, headers=who.headers)).status_code == 403, who
    assert (await client.patch(f"{dl(team.design)}/items/{item}", json={"stage": "shoot"})).status_code == 401
    assert (await client.patch(f"{dl(team.design)}/items/{item}", json={"stage": "done"}, headers=team.mia.headers)).status_code == 422
    assert (await client.patch(f"{dl(team.design)}/items/{item}", json={}, headers=team.mia.headers)).status_code == 422
    assert (await client.patch(f"{dl(team.design)}/items/nope", json={"stage": "shoot"}, headers=team.mia.headers)).status_code == 404
    assert (await client.patch(f"{dl(team.design, '2030-01')}/items/{item}", json={"stage": "shoot"}, headers=team.mia.headers)).status_code == 404
    assert (await client.patch(f"{dl(team.design)}/items/{item}", json={"stage": "shoot"}, headers=team.admin.headers)).status_code == 200


async def test_viewing_deliverables_follows_the_roles_table(client, team):
    await set_counts(client, team.hana, team.design, {"Reels": 1})
    url = f"/subfolders/{team.design.id}/deliverables?month={MONTH}"
    for who, code in ((team.hana, 200), (team.mia, 200), (team.vic, 403), (team.admin, 200), (team.ollie, 403), (team.cleo, 403)):
        r = await client.get(url, headers=who.headers)
        assert r.status_code == code, who

    await Project.find_all().update({"$addToSet": {"client_ids": team.cleo.user.id}})  # Cleo joins the project
    r = await client.get(url, headers=team.cleo.headers)
    assert r.status_code == 200 and r.json()["can_set_stage"] is False and r.json()["can_set_counts"] is False
    assert (await client.patch(f"{dl(team.design)}/items/{r.json()['items'][0]['id']}", json={"stage": "shoot"}, headers=team.cleo.headers)).status_code == 403


async def test_deliverable_changes_create_no_notification(client, team):
    await Notification.find_all().delete()
    d = (await set_counts(client, team.hana, team.design, {"Reels": 2})).json()
    await client.patch(f"{dl(team.design)}/items/{d['items'][0]['id']}", json={"stage": "shoot"}, headers=team.mia.headers)
    assert await Notification.find_all().count() == 0


# --- Deliverables: add more / delete one / remove a type ---------------------------------------------------------
async def test_head_adds_more_items_to_a_type_or_starts_a_new_one(client, team):
    await set_counts(client, team.hana, team.design, {"Reels": 2})
    r = await client.post(f"{dl(team.design)}/items", json={"type": " reels ", "count": 3}, headers=team.hana.headers)
    assert r.status_code == 201, r.text
    assert [i["number"] for i in r.json()["items"]] == [1, 2, 3, 4, 5] and {i["type"] for i in r.json()["items"]} == {"Reels"}
    r = await client.post(f"{dl(team.design)}/items", json={"type": "Stories"}, headers=team.admin.headers)  # count defaults to 1
    assert sorted((t["type"], t["total"]) for t in r.json()["types"]) == [("Reels", 5), ("Stories", 1)]
    # also works on a month with no plan yet
    r = await client.post(f"{dl(team.design, '2027-01')}/items", json={"type": "Reels", "count": 2}, headers=team.hana.headers)
    assert r.json()["total"] == 2

    for who in (team.vic, team.ollie, team.cleo):
        assert (await client.post(f"{dl(team.design)}/items", json={"type": "Reels"}, headers=who.headers)).status_code == 403, who
    assert (await client.post(f"{dl(team.design)}/items", json={"type": "Reels"})).status_code == 401
    assert (await client.post(f"{dl(team.video)}/items", json={"type": "Reels"}, headers=team.hana.headers)).status_code == 403
    for body in ({}, {"type": ""}, {"type": "x" * 41}, {"type": "Reels", "count": 0}, {"type": "Reels", "count": 201}):
        assert (await client.post(f"{dl(team.design)}/items", json=body, headers=team.hana.headers)).status_code == 422, body
    assert (await client.post(f"{dl(team.design)}/items", json={"type": "Reels", "count": 200}, headers=team.hana.headers)).status_code == 422  # 5 + 200 > cap


async def test_deleting_one_item_keeps_the_others_numbers_and_works_at_any_stage(client, team):
    d = (await set_counts(client, team.hana, team.design, {"Reels": 3})).json()
    two = d["items"][1]
    await client.patch(f"{dl(team.design)}/items/{two['id']}", json={"stage": "editing"}, headers=team.mia.headers)
    r = await client.delete(f"{dl(team.design)}/items/{two['id']}", headers=team.hana.headers)  # past writing is fine for an explicit delete
    assert r.status_code == 200 and [i["number"] for i in r.json()["items"]] == [1, 3] and r.json()["total"] == 2
    r = await client.post(f"{dl(team.design)}/items", json={"type": "Reels"}, headers=team.hana.headers)
    assert [i["title"] for i in r.json()["items"]] == ["Reels 1", "Reels 3", "Reels 4"]  # no number is reused

    assert (await client.delete(f"{dl(team.design)}/items/{two['id']}", headers=team.hana.headers)).status_code == 404  # already gone
    one = r.json()["items"][0]["id"]
    for who in (team.mia, team.vic, team.ollie, team.cleo):
        assert (await client.delete(f"{dl(team.design)}/items/{one}", headers=who.headers)).status_code == 403, who
    assert (await client.delete(f"{dl(team.design)}/items/{one}")).status_code == 401
    assert (await client.delete(f"{dl(team.design, '2030-01')}/items/{one}", headers=team.hana.headers)).status_code == 404
    assert (await client.delete(f"{dl(team.design)}/items/{one}", headers=team.admin.headers)).status_code == 200


async def test_members_delete_only_what_they_added_while_heads_and_admins_delete_any(client, team):
    mine = (await client.post(f"{dl(team.design)}/items", json={"type": "Reels", "count": 2}, headers=team.mia.headers)).json()  # Mia (member) adds
    heads = (await client.post(f"{dl(team.design)}/items", json={"type": "Stories"}, headers=team.hana.headers)).json()
    by_type = {i["type"]: i for i in heads["items"]}
    assert all(i["can_delete"] for i in (await client.get(f"/subfolders/{team.design.id}/deliverables", params={"month": MONTH}, headers=team.mia.headers)).json()["items"] if i["type"] == "Reels")
    theirs = by_type["Stories"]["id"]
    # Mia can't delete the head's item, nor shrink or remove a type that has someone else's items in it
    assert (await client.delete(f"{dl(team.design)}/items/{theirs}", headers=team.mia.headers)).status_code == 403
    assert (await set_counts(client, team.mia, team.design, {"Stories": 0})).status_code == 403
    await client.post(f"{dl(team.design)}/items", json={"type": "Stories"}, headers=team.mia.headers)
    assert (await client.delete(f"{dl(team.design)}/types", params={"type": "Stories"}, headers=team.mia.headers)).status_code == 403  # mixed owners
    # View-only people (a sibling's head, an outsider, a client) can't delete anything, even Mia's own items
    first = mine["items"][0]["id"]
    for who in (team.vic, team.ollie, team.cleo):
        assert (await client.delete(f"{dl(team.design)}/items/{first}", headers=who.headers)).status_code == 403, who
    # Mia deletes her own item and her own whole type; the head deletes someone else's item
    assert (await client.delete(f"{dl(team.design)}/items/{first}", headers=team.mia.headers)).status_code == 200
    r = await client.delete(f"{dl(team.design)}/types", params={"type": "Reels"}, headers=team.mia.headers)
    assert r.status_code == 200 and {i["type"] for i in r.json()["items"]} == {"Stories"}
    mias_story = next(i for i in r.json()["items"] if i["number"] == 2)["id"]
    assert (await client.delete(f"{dl(team.design)}/items/{mias_story}", headers=team.hana.headers)).status_code == 200
    assert (await client.delete(f"{dl(team.design)}/items/{theirs}", headers=team.admin.headers)).status_code == 200


async def test_removing_a_whole_type_leaves_the_other_types(client, team):
    d = (await set_counts(client, team.hana, team.design, {"Reels": 3, "Creatives": 2})).json()
    reel = next(i for i in d["items"] if i["type"] == "Reels")
    await client.patch(f"{dl(team.design)}/items/{reel['id']}", json={"stage": "posted"}, headers=team.mia.headers)
    url = f"{dl(team.design)}/types"
    for who in (team.mia, team.vic, team.cleo):
        assert (await client.delete(url, params={"type": "Reels"}, headers=who.headers)).status_code == 403, who
    assert (await client.delete(url, params={"type": "Reels"})).status_code == 401
    assert (await client.delete(url, headers=team.hana.headers)).status_code == 422  # type is required
    assert (await client.delete(url, params={"type": "Nope"}, headers=team.hana.headers)).status_code == 404

    r = await client.delete(url, params={"type": " reels "}, headers=team.hana.headers)  # case/space-insensitive, any stage
    assert r.status_code == 200 and [(t["type"], t["total"]) for t in r.json()["types"]] == [("Creatives", 2)]
    assert r.json()["total"] == 2 and all(i["type"] == "Creatives" for i in r.json()["items"])
    assert (await client.delete(url, params={"type": "Reels"}, headers=team.hana.headers)).status_code == 404


async def test_each_type_reports_done_and_remaining(client, team):
    d = (await set_counts(client, team.hana, team.design, {"Reels": 4, "Creatives": 2})).json()
    reels = [i for i in d["items"] if i["type"] == "Reels"]
    for item, stage in ((reels[0], "posted"), (reels[1], "posted"), (reels[2], "approved")):  # approved is not done yet
        r = await client.patch(f"{dl(team.design)}/items/{item['id']}", json={"stage": stage}, headers=team.mia.headers)
    d = r.json()
    by = {t["type"]: t for t in d["types"]}
    assert (by["Reels"]["done"], by["Reels"]["remaining"]) == (2, 2) and (by["Creatives"]["done"], by["Creatives"]["remaining"]) == (0, 2)
    assert (d["done"], d["remaining"], d["total"]) == (2, 4, 6)


async def test_adding_and_deleting_deliverables_create_no_notification(client, team):
    d = (await set_counts(client, team.hana, team.design, {"Reels": 2})).json()
    await Notification.find_all().delete()
    await client.post(f"{dl(team.design)}/items", json={"type": "Reels", "count": 2}, headers=team.hana.headers)
    await client.delete(f"{dl(team.design)}/items/{d['items'][0]['id']}", headers=team.hana.headers)
    await client.delete(f"{dl(team.design)}/types", params={"type": "Reels"}, headers=team.hana.headers)
    assert await Notification.find_all().count() == 0


# --- Cascade ---------------------------------------------------------------------------------------------------
async def test_deleting_a_project_removes_its_checklists_files_and_plans(client, team):
    f = await upload(client, team.mia)
    await add(client, team.mia, team.design, attachment_ids=[f["id"]])
    await set_counts(client, team.hana, team.design, {"Reels": 2})
    assert (await client.delete(f"/projects/{team.project.id}", headers=team.admin.headers)).status_code == 204
    assert await ChecklistItem.find_all().count() == 0 and await DeliverablePlan.find_all().count() == 0
    assert await File.find_all().count() == 0 and await Subfolder.find(Subfolder.id == team.design.id).count() == 0


# --- Editable stages -------------------------------------------------------------------------------------------
def stages_url(sub):
    return f"/subfolders/{sub.id}/deliverables/stages"


def keep(d, *labels):
    """The current stages as a PUT body, in the order of `labels` (existing ones by name keep their key; others are new)."""
    by_label = {v: k for k, v in d["stage_labels"].items()}
    return [{"key": by_label[x], "label": x} if x in by_label else {"label": x} for x in labels]


async def test_new_subfolders_start_with_the_default_four_stages(client, team):
    r = await client.post(f"/projects/{team.project.id}/subfolders", json={"name": "Fresh", "head_ids": [team.hana.id]}, headers=team.admin.headers)
    assert r.status_code == 201, r.text
    d = (await client.get(f"/subfolders/{r.json()['id']}/deliverables", headers=team.admin.headers)).json()
    assert [d["stage_labels"][k] for k in d["stages"]] == ["Shooted", "Editing", "Reel", "Posted"]
    await client.put(f"/subfolders/{r.json()['id']}/deliverables/{MONTH}", json={"counts": {"Reels": 2}}, headers=team.admin.headers)
    d = (await client.get(f"/subfolders/{r.json()['id']}/deliverables", params={"month": MONTH}, headers=team.admin.headers)).json()
    assert {i["stage"] for i in d["items"]} == {"shooted"}  # items start on the first stage of THEIR subfolder


async def test_heads_rename_add_and_reorder_stages_and_items_keep_their_place(client, team):
    await set_counts(client, team.hana, team.design, {"Reels": 3})
    d = (await client.get(f"/subfolders/{team.design.id}/deliverables", params={"month": MONTH}, headers=team.hana.headers)).json()
    first = d["items"][0]
    await client.patch(f"{dl(team.design)}/items/{first['id']}", json={"stage": "editing"}, headers=team.mia.headers)

    body = {"stages": keep(d, "Writing", "Shoot", "Cut", "Posted", "Archived")}  # drop 3, rename Editing, add Archived
    body["stages"] = [{"key": "writing", "label": "Script"}, {"key": "editing", "label": "Cut"}, {"key": "shoot", "label": "Filming"}, {"label": "Archive"}]
    body["move_items"] = True
    r = await client.put(stages_url(team.design), params={"month": MONTH}, json=body, headers=team.hana.headers)
    assert r.status_code == 200, r.text
    out = r.json()
    assert [out["stage_labels"][k] for k in out["stages"]] == ["Script", "Cut", "Filming", "Archive"]
    assert out["stages"][:3] == ["writing", "editing", "shoot"] and out["stages"][3].startswith("s_")
    moved = next(i for i in out["items"] if i["id"] == first["id"])
    assert moved["stage"] == "editing"  # renamed, not moved: the tick stays
    assert out["done"] == 0  # the last stage is now the new one


async def test_deleting_a_busy_stage_warns_first_then_moves_items_to_the_stage_before(client, team):
    await set_counts(client, team.hana, team.design, {"Reels": 2})
    d = (await client.get(f"/subfolders/{team.design.id}/deliverables", params={"month": MONTH}, headers=team.hana.headers)).json()
    a, b = d["items"]
    await client.patch(f"{dl(team.design)}/items/{a['id']}", json={"stage": "editing"}, headers=team.mia.headers)
    await client.patch(f"{dl(team.design)}/items/{b['id']}", json={"stage": "posted"}, headers=team.mia.headers)

    usage = await client.get(f"{stages_url(team.design)}/usage", headers=team.hana.headers)
    assert usage.json()["counts"] == {"editing": 1, "posted": 1}

    stages = [{"key": k, "label": v} for k, v in d["stage_labels"].items() if k != "editing"]
    own = {"scope": "item", "item_id": a["id"]}  # every item holds its own stages: deleting one only touches that item
    r = await client.put(stages_url(team.design), json={"stages": stages, **own}, headers=team.hana.headers)
    assert r.status_code == 409 and r.json()["detail"]["code"] == "stage_in_use"
    assert r.json()["detail"]["stages"] == [{"key": "editing", "label": "Editing", "count": 1}]
    still = (await client.get(f"/subfolders/{team.design.id}/deliverables", params={"month": MONTH}, headers=team.hana.headers)).json()
    assert "editing" in still["stages"]  # nothing changed

    r = await client.put(stages_url(team.design), params={"month": MONTH}, json={"stages": stages, "move_items": True, **own}, headers=team.hana.headers)
    assert r.status_code == 200 and "editing" in r.json()["stages"]  # the default list is untouched
    by_id = {i["id"]: i for i in r.json()["items"]}
    assert by_id[a["id"]]["stage"] == "shoot" and by_id[b["id"]]["stage"] == "posted"  # editing -> the stage before it, only for that item
    assert "editing" not in [x["key"] for x in by_id[a["id"]]["stages"]] and "editing" in [x["key"] for x in by_id[b["id"]]["stages"]]


async def test_stages_permissions_and_validation(client, team):
    d = (await client.get(f"/subfolders/{team.design.id}/deliverables", params={"month": MONTH}, headers=team.hana.headers)).json()
    good = {"stages": [{"key": k, "label": v} for k, v in d["stage_labels"].items()]}
    for who in (team.mia, team.vic, team.ollie, team.cleo):  # members, siblings, outsiders, clients
        assert (await client.put(stages_url(team.design), json=good, headers=who.headers)).status_code == 403, who
        assert (await client.get(f"{stages_url(team.design)}/usage", headers=who.headers)).status_code == 403, who
    assert (await client.put(stages_url(team.design), json=good)).status_code == 401
    assert (await client.put(stages_url(team.design), json=good, headers=team.admin.headers)).status_code == 200
    for bad in (
        {"stages": [{"label": "Only one"}]},
        {"stages": [{"label": "A"}, {"label": "a"}]},
        {"stages": [{"label": "A"}, {"label": "  "}]},
        {"stages": [{"label": "A"}, {"label": "x" * 31}]},
        {"stages": [{"label": f"S{i}"} for i in range(13)]},
        {"stages": [{"key": "nope", "label": "A"}, {"label": "B"}]},
        {"stages": [{"key": "writing", "label": "A"}, {"key": "writing", "label": "B"}]},
    ):
        assert (await client.put(stages_url(team.design), json=bad, headers=team.hana.headers)).status_code == 422, bad


async def test_a_stage_change_creates_no_notification_and_a_move_to_an_unknown_stage_is_refused(client, team):
    d = (await client.get(f"/subfolders/{team.design.id}/deliverables", params={"month": MONTH}, headers=team.hana.headers)).json()
    await Notification.find_all().delete()
    await client.put(stages_url(team.design), json={"stages": [{"key": "writing", "label": "Script"}, {"key": "posted", "label": "Posted"}], "move_items": True}, headers=team.hana.headers)
    assert await Notification.find_all().count() == 0
    await set_counts(client, team.hana, team.design, {"Reels": 1})
    item = (await client.get(f"/subfolders/{team.design.id}/deliverables", params={"month": MONTH}, headers=team.hana.headers)).json()["items"][0]
    assert (await client.patch(f"{dl(team.design)}/items/{item['id']}", json={"stage": "shoot"}, headers=team.mia.headers)).status_code == 422  # deleted stage


async def test_members_pin_and_unpin_items_for_the_whole_team(client, team):
    item = (await add(client, team.mia, team.design, "Brand kit")).json()
    assert item["pinned"] is False
    r = await client.post(f"/checklist/{item['id']}/pin", headers=team.max.headers)  # any member, not just the author
    assert r.status_code == 200 and r.json()["pinned"] is True
    got = (await client.get(cl(team.design), headers=team.mia.headers)).json()
    assert got["items"][0]["pinned"] is True
    r = await client.post(f"/checklist/{item['id']}/pin", headers=team.hana.headers)
    assert r.json()["pinned"] is False
    assert (await client.post(f"/checklist/{item['id']}/pin", headers=team.vic.headers)).status_code == 403
    assert (await client.post(f"/checklist/{item['id']}/pin")).status_code == 401


# --- Stages for one item or a whole type -------------------------------------------------------------------------
async def board(client, team):
    return (await client.get(f"/subfolders/{team.design.id}/deliverables", params={"month": MONTH}, headers=team.hana.headers)).json()


async def test_stages_can_be_set_for_one_item_which_then_uses_its_own_last_stage(client, team):
    await set_counts(client, team.hana, team.design, {"Reels": 2})
    d = await board(client, team)
    a, b = d["items"]
    await client.patch(f"{dl(team.design)}/items/{a['id']}", json={"stage": "shoot"}, headers=team.mia.headers)
    base = [{"key": k, "label": v} for k, v in d["stage_labels"].items()]
    mine = [s for s in base if s["key"] != "shoot"] + [{"label": "Review"}]  # drop the stage it is on, add one after Posted
    r = await client.put(stages_url(team.design), params={"month": MONTH}, json={"stages": mine, "scope": "item", "item_id": a["id"], "move_items": True}, headers=team.hana.headers)
    assert r.status_code == 200, r.text
    out = {i["id"]: i for i in r.json()["items"]}
    assert out[a["id"]]["custom_stages"] and not out[b["id"]]["custom_stages"]
    assert [s["label"] for s in out[a["id"]]["stages"]][-1] == "Review" and len(out[b["id"]]["stages"]) == len(base)
    assert out[a["id"]]["stage"] == "shoot_pending"  # the stage it was on is gone: it moves to the one before
    assert r.json()["stages"] == [s["key"] for s in base]  # the subfolder's own list is untouched

    # done / remaining use each item's own last stage: "posted" is no longer the finish line for the custom item
    await client.patch(f"{dl(team.design)}/items/{a['id']}", json={"stage": "posted"}, headers=team.mia.headers)
    r = await client.patch(f"{dl(team.design)}/items/{b['id']}", json={"stage": "posted"}, headers=team.mia.headers)
    assert r.json()["done"] == 1 and r.json()["remaining"] == 1
    r = await client.patch(f"{dl(team.design)}/items/{a['id']}", json={"stage": out[a["id"]]["stages"][-1]["key"]}, headers=team.mia.headers)
    assert r.json()["done"] == 2

    # back to the type's stages
    r = await client.delete(f"{dl(team.design)}/items/{a['id']}/stages", headers=team.hana.headers)
    assert r.status_code == 200 and not any(i["custom_stages"] for i in r.json()["items"])
    assert next(i for i in r.json()["items"] if i["id"] == a["id"])["stage"] == "posted"  # its Review stage is gone: it moves to the one before


async def test_new_items_start_with_their_own_copy_of_the_default_stages(client, team):
    await set_counts(client, team.hana, team.design, {"Reels": 2, "Posts": 1})
    d = await board(client, team)
    default = [s["label"] for s in next(i for i in d["items"] if i["type"] == "Posts")["stages"]]
    reels = [i for i in d["items"] if i["type"] == "Reels"]
    assert all(not i["custom_stages"] for i in d["items"])  # a copy of the default is not "custom"
    one = (await client.get(f"{stages_url(team.design)}/usage", params={"item_id": reels[0]["id"]}, headers=team.hana.headers)).json()
    assert one["items"] == 1

    # editing one Reel changes only that Reel: not the other Reel, the Post, the default, or items added later
    mine = [{"key": s["key"], "label": s["label"]} for s in reels[0]["stages"]] + [{"label": "Live"}]
    r = await client.put(stages_url(team.design), params={"month": MONTH}, json={"stages": mine, "scope": "item", "item_id": reels[0]["id"]}, headers=team.hana.headers)
    assert r.status_code == 200, r.text
    items = {i["id"]: i for i in r.json()["items"]}
    assert [s["label"] for s in items[reels[0]["id"]]["stages"]] == [*default, "Live"] and items[reels[0]["id"]]["custom_stages"]
    assert [s["label"] for s in items[reels[1]["id"]]["stages"]] == default and not items[reels[1]["id"]]["custom_stages"]
    assert [s["label"] for i in items.values() if i["type"] == "Posts" for s in i["stages"]] == default
    assert r.json()["stages"] == [s["key"] for s in reels[1]["stages"]]  # the subfolder's default list is untouched

    await client.post(f"{dl(team.design)}/items", json={"type": "Reels", "count": 1}, headers=team.hana.headers)
    new = next(i for i in (await board(client, team))["items"] if i["title"] == "Reels 3")
    assert [s["label"] for s in new["stages"]] == default and new["stage"] == new["stages"][0]["key"]  # the default, not Reel 1's edit

    # saving an edit that matches the default still leaves the item with its own copy
    same = [{"key": s["key"], "label": s["label"]} for s in reels[0]["stages"]]
    await client.put(stages_url(team.design), params={"month": MONTH}, json={"stages": [*same[:-1]] + [same[-1]], "scope": "item", "item_id": reels[1]["id"]}, headers=team.hana.headers)

    # permissions: only heads and admins; a stage list for a whole type no longer exists
    for who in (team.mia, team.cleo):
        assert (await client.put(stages_url(team.design), json={"stages": mine, "scope": "item", "item_id": reels[0]["id"]}, headers=who.headers)).status_code == 403
        assert (await client.delete(f"{dl(team.design)}/items/{reels[0]['id']}/stages", headers=who.headers)).status_code == 403
    assert (await client.put(stages_url(team.design), json={"stages": mine, "scope": "type"}, headers=team.hana.headers)).status_code == 422
    assert (await client.put(stages_url(team.design), json={"stages": mine, "scope": "item"}, headers=team.hana.headers)).status_code == 422


async def test_removing_the_stage_an_item_is_on_moves_it_back_and_only_it(client, team):
    await set_counts(client, team.hana, team.design, {"Reels": 2})
    a, b = (await board(client, team))["items"]
    stages = a["stages"]
    await client.patch(f"{dl(team.design)}/items/{a['id']}", json={"stage": stages[2]["key"]}, headers=team.mia.headers)
    await client.patch(f"{dl(team.design)}/items/{b['id']}", json={"stage": stages[2]["key"]}, headers=team.mia.headers)
    keep = [{"key": s["key"], "label": s["label"]} for k, s in enumerate(stages) if k != 2]
    body = {"stages": keep, "scope": "item", "item_id": a["id"]}
    r = await client.put(stages_url(team.design), params={"month": MONTH}, json=body, headers=team.hana.headers)
    assert r.status_code == 409 and r.json()["detail"]["stages"][0]["count"] == 1  # asks first: it is on the stage being removed
    r = await client.put(stages_url(team.design), params={"month": MONTH}, json={**body, "move_items": True}, headers=team.hana.headers)
    out = {i["id"]: i for i in r.json()["items"]}
    assert out[a["id"]]["stage"] == stages[1]["key"]  # moved to the previous stage
    assert out[b["id"]]["stage"] == stages[2]["key"] and len(out[b["id"]]["stages"]) == len(stages)  # the other Reel is untouched


async def test_custom_stages_stay_with_their_own_item(client, team):
    await set_counts(client, team.hana, team.design, {"Reels": 3})
    reels = [i for i in (await board(client, team))["items"] if i["type"] == "Reels"]
    base = [s_["label"] for s_ in reels[0]["stages"]]
    put = lambda stages, **kw: client.put(stages_url(team.design), params={"month": MONTH}, json={"stages": stages, "move_items": True, **kw}, headers=team.hana.headers)  # noqa: E731
    keys = [{"key": s_["key"], "label": s_["label"]} for s_ in reels[0]["stages"]]
    r = await put([*keys, {"label": "Done"}], scope="item", item_id=reels[0]["id"])
    assert r.status_code == 200, r.text
    # editing the second Reel's stages never brings the first one's "Done" along
    r = await put([*keys[:-1], {"label": "Wrapped"}], scope="item", item_id=reels[1]["id"])
    items = {i["id"]: i for i in r.json()["items"]}
    labels = lambda i: [x["label"] for x in items[i["id"]]["stages"]]  # noqa: E731
    assert labels(reels[0]) == [*base, "Done"] and labels(reels[1])[-1] == "Wrapped" and "Done" not in labels(reels[1])
    assert labels(reels[2]) == base and not items[reels[2]["id"]]["custom_stages"]


async def test_the_migration_takes_copied_custom_stages_off_the_other_items(client, team):
    from app.core.db import migrate_leaked_item_stages
    from app.models import DeliverablePlan

    await set_counts(client, team.hana, team.design, {"Reels": 2})
    plan = await DeliverablePlan.find_one(DeliverablePlan.subfolder_id == team.design.id)
    plan.items[0].stages = [StageDef(key="shooted", label="Shooted"), StageDef(key="posted", label="Posted"), StageDef(key="s_leak0001", label="Done")]
    plan.items[1].stages = list(plan.items[0].stages)  # the bug: the same custom list copied onto the second Reel
    await plan.save()
    assert await migrate_leaked_item_stages() == 1
    plan = await DeliverablePlan.get(plan.id)
    assert [s.label for s in plan.items[0].stages][-1] == "Done"  # the original keeps it
    assert not plan.items[1].stages or "Done" not in [s.label for s in plan.items[1].stages]
    assert await migrate_leaked_item_stages() == 0  # nothing left to fix


async def test_stages_can_be_saved_for_all_items_of_a_type_and_new_ones(client, team):
    await set_counts(client, team.hana, team.design, {"Reels": 3, "Posts": 1})
    d = await board(client, team)
    reels = [i for i in d["items"] if i["type"] == "Reels"]
    posts = next(i for i in d["items"] if i["type"] == "Posts")
    usage = (await client.get(f"{stages_url(team.design)}/usage", params={"type": "Reels"}, headers=team.hana.headers)).json()
    assert usage["items"] == 3
    # one Reel already has its own list; "all Reels" still replaces it, and the Post is left alone
    own = [{"key": s["key"], "label": s["label"]} for s in reels[0]["stages"]]
    await client.put(stages_url(team.design), params={"month": MONTH}, json={"stages": [*own, {"label": "Extra"}], "scope": "item", "item_id": reels[0]["id"]}, headers=team.hana.headers)
    shared = [*own[:-1], {"label": "Live"}]
    shared[-1] = {"label": "Live"}
    r = await client.put(stages_url(team.design), params={"month": MONTH}, json={"stages": shared, "scope": "type", "type": "Reels", "move_items": True}, headers=team.hana.headers)
    assert r.status_code == 200, r.text
    items = r.json()["items"]
    for i in items:
        labels = [s["label"] for s in i["stages"]]
        if i["type"] == "Reels":
            assert labels[-1] == "Live" and len(labels) == len(shared)
        else:
            assert labels == [s["label"] for s in posts["stages"]]
    # items added to the type later start with the same list; other types keep the default
    await client.post(f"{dl(team.design)}/items", json={"type": "Reels", "count": 1}, headers=team.hana.headers)
    new = next(i for i in (await board(client, team))["items"] if i["title"] == "Reels 4")
    assert [s["label"] for s in new["stages"]][-1] == "Live"
    # editing one Reel afterwards still touches nobody else
    only = [{"key": s["key"], "label": s["label"]} for s in new["stages"]] + [{"label": "Archive"}]
    r = await client.put(stages_url(team.design), params={"month": MONTH}, json={"stages": only, "scope": "item", "item_id": new["id"]}, headers=team.hana.headers)
    assert [s["label"] for i in r.json()["items"] if i["id"] == reels[1]["id"] for s in i["stages"]][-1] == "Live"
    assert (await client.put(stages_url(team.design), json={"stages": shared, "scope": "type", "type": "Nope"}, headers=team.hana.headers)).status_code == 404
    assert (await client.put(stages_url(team.design), json={"stages": shared, "scope": "type", "type": "Reels"}, headers=team.mia.headers)).status_code == 403
