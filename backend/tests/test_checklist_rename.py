from app.core.db import migrate_checklist_to_essentials
from app.models import Notification


async def test_old_notifications_say_essentials_instead_of_checklist(alice):
    await Notification(user_id=alice.user.id, type="x", title="New checklist item", body="Ria added to the Checklist of Brand").insert()
    await Notification(user_id=alice.user.id, type="x", title="Nothing to change", body="Plain text").insert()
    assert await migrate_checklist_to_essentials() == 1
    rows = {n.title: n.body for n in await Notification.find(Notification.user_id == alice.user.id).to_list()}
    assert rows == {"New essentials item": "Ria added to the Essentials of Brand", "Nothing to change": "Plain text"}
    assert await migrate_checklist_to_essentials() == 0
