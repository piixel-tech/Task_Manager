"""Links: the title is optional, for attachments and for the Assets Dump."""
from app.models import Asset, File
from tests.test_tasks import team  # noqa: F401  (fixture)


async def test_attachment_link_without_a_title(client, team):  # noqa: F811
    url = "https://example.com/" + "a" * 400
    res = await client.post("/files/link", json={"title": "", "url": url}, headers=team.mia.headers)
    assert res.status_code == 201
    assert res.json()["url"] == url and res.json()["name"] == url[:200]
    await File.find_all().delete()  # the test database is shared: leave nothing behind


async def test_dump_link_title_is_optional_and_kept_as_typed(client, team):  # noqa: F811
    body = {"subfolder_id": str(team.design.id), "url": "example.com/folder"}
    res = await client.post("/assets/links", json=body, headers=team.mia.headers)
    assert res.status_code == 201
    link = res.json()
    assert link["name"] == "example.com" and link["url"] == "https://example.com/folder"

    named = await client.patch(f"/assets/{link['id']}", json={"name": "Q&A: intro / outro?"}, headers=team.mia.headers)
    assert named.json()["name"] == "Q&A: intro / outro?"
    emptied = await client.patch(f"/assets/{link['id']}", json={"name": "  "}, headers=team.mia.headers)
    assert emptied.json()["name"] == "example.com"

    bad = await client.post("/assets/links", json={**body, "url": "not a link"}, headers=team.mia.headers)
    assert bad.status_code == 422
    await Asset.find_all().delete()
