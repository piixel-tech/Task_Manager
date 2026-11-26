"""?w= on a photo download: a smaller WebP; everything else is sent unchanged."""
import io

from PIL import Image


def _png(size=(800, 600)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", size, (200, 40, 40)).save(buf, "PNG")
    return buf.getvalue()


async def _upload(client, who, name, data, mime):
    r = await client.post("/files", files=[("files", (name, data, mime))], headers=who.headers)
    assert r.status_code == 201, r.text
    return r.json()[0]["id"]


async def test_photo_thumbnail_is_smaller_webp(client, alice):
    fid = await _upload(client, alice, "p.png", _png(), "image/png")
    full = await client.get(f"/files/{fid}/download", headers=alice.headers)
    small = await client.get(f"/files/{fid}/download?w=200", headers=alice.headers)
    assert small.status_code == 200 and small.headers["content-type"] == "image/webp"
    assert Image.open(io.BytesIO(small.content)).width == 200
    assert len(small.content) < len(full.content)
    assert "max-age" in small.headers["cache-control"]


async def test_small_images_and_other_files_are_sent_as_they_are(client, alice):
    fid = await _upload(client, alice, "tiny.png", _png((100, 80)), "image/png")
    r = await client.get(f"/files/{fid}/download?w=400", headers=alice.headers)
    assert r.headers["content-type"] == "image/png"
    txt = await _upload(client, alice, "a.txt", b"hello", "text/plain")
    r = await client.get(f"/files/{txt}/download?w=400", headers=alice.headers)
    assert r.content == b"hello"
    assert (await client.get(f"/files/{fid}/download?w=5", headers=alice.headers)).status_code == 422
