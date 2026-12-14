"""The signed address a browser opens by itself (preview as it arrives, instant download)."""


async def test_signed_file_address(client, admin):
    up = await client.post("/files", files=[("files", ("note.pdf", b"%PDF-1.4 hello", "application/pdf")), ("files", ("page.html", b"<b>x</b>", "text/html"))], headers=admin.headers)
    assert up.status_code == 201, up.text
    pdf, page = up.json()
    try:
        assert (await client.get(f"/files/{pdf['id']}/link")).status_code in (401, 403)  # signing needs a sign-in

        url = (await client.get(f"/files/{pdf['id']}/link", headers=admin.headers)).json()["url"]
        shown = await client.get(url)  # no header: the address is the permission
        assert shown.status_code == 200 and shown.content == b"%PDF-1.4 hello"
        assert shown.headers["content-disposition"].startswith("inline")
        assert (await client.get(url + "&download=true")).headers["content-disposition"].startswith("attachment")

        other = url.replace(pdf["id"], page["id"])  # one file's address does not open another
        assert (await client.get(other)).status_code == 403

        html = (await client.get(f"/files/{page['id']}/link", headers=admin.headers)).json()["url"]
        assert (await client.get(html)).headers["content-disposition"].startswith("attachment")  # never run as a page
    finally:
        for f in (pdf, page):
            await client.delete(f"/files/{f['id']}", headers=admin.headers)
