"""Live refresh without a notification.

Changes to a subfolder's Essentials, Deliverables and Mid-way changes, and to a project's Requirements, no longer create a
notification (no bell entry, popup, push, sound or email). Screens that are open still need to hear that something changed,
so they get this WebSocket event instead: nothing is stored and nothing is shown.
"""
from typing import Any, Iterable

from beanie import PydanticObjectId

from app.services.projects import unique
from app.services.ws_manager import manager

EVENT = "subfolder:changed"


async def refresh(area: str, user_ids: Iterable[PydanticObjectId], *, actor_id: PydanticObjectId | None = None, **data: Any) -> None:
    """Tell these people's open screens that `area` (checklist, deliverables, requirements or midway) changed. The actor already knows."""
    await manager.send_to_users([i for i in unique(user_ids) if i != actor_id], EVENT, {"area": area, **data})
