"""Permanent delete of an inactive team member."""
from app.models import Notification, TimeLog, User


async def test_only_inactive_members_can_be_deleted(client, admin, alice):
    url = f"/users/{alice.id}/permanent"
    r = await client.delete(url, headers=admin.headers)
    assert r.status_code == 409  # still active
    await client.delete(f"/users/{alice.id}", headers=admin.headers)  # deactivate
    await Notification(user_id=alice.user.id, type="x", title="t", body="b").insert()
    r = await client.delete(url, headers=admin.headers)
    assert r.status_code == 204
    assert await User.get(alice.user.id) is None
    assert await Notification.find({"user_id": alice.user.id}).count() == 0


async def test_admin_only_and_not_yourself(client, admin, alice, bob):
    await client.delete(f"/users/{bob.id}", headers=admin.headers)
    assert (await client.delete(f"/users/{bob.id}/permanent", headers=alice.headers)).status_code == 403
    assert (await client.delete(f"/users/{admin.id}/permanent", headers=admin.headers)).status_code == 400


async def test_member_with_history_is_deleted_too(client, admin, alice, bob):
    from datetime import datetime, timezone

    from beanie import PydanticObjectId

    task_id = PydanticObjectId()
    await TimeLog(task_id=task_id, user_id=bob.user.id, started_at=datetime.now(timezone.utc), running=True).insert()
    await client.delete(f"/users/{bob.id}", headers=admin.headers)
    r = await client.delete(f"/users/{bob.id}/permanent", headers=admin.headers)
    assert r.status_code == 204
    assert await User.get(bob.user.id) is None
    log = await TimeLog.find_one({"task_id": task_id})
    assert log is not None and log.running is False  # kept as history, timer stopped
