"""The signed-in person's own account: profile, settings and password."""
import re
from datetime import datetime, timedelta, timezone

from beanie import PydanticObjectId
from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials
from pydantic import BaseModel, Field, field_validator

from app.core.deps import bearer, get_current_user, user_for_token
from app.core.security import hash_password, verify_password
from app.core.permissions import require
from app.schemas.calendar import WorkingHours, WorkingHoursSet
from app.services import hours
from app.services.ws_manager import manager
from app.models import Workspace
from app.models import File, Session, User
from app.schemas.user import UserOut
from app.services.celebrations import apply_dates
from app.services.notify import is_muted
from app.services import mcp_tokens
from app.services.prefs import UserSettings, settings_of
from app.services.themes import CUSTOM_PALETTE

router = APIRouter(prefix="/me", tags=["me"])

MAX_PHOTO_BYTES = 2 * 1024 * 1024
_PHOTO = re.compile(r"^/api/v1/files/([0-9a-f]{24})/download$")
_PRESETS = ("initials:", "icon:", "emoji:")


class ProfileUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    title: str | None = Field(default=None, max_length=100)
    phone: str | None = Field(default=None, max_length=40)
    bio: str | None = Field(default=None, max_length=500)
    client_company: str | None = Field(default=None, max_length=100)  # clients only
    birthday: str | None = None  # "MM-DD", or "" to clear
    birth_year: int | None = None  # optional, private
    joined_on: str | None = None  # YYYY-MM-DD, or "" to clear
    avatar_url: str | None = Field(default=None, max_length=300)  # a preset (emoji / icon / initials), an uploaded photo, or "" to clear

    @field_validator("name", "title", "phone", "bio", "client_company")
    @classmethod
    def _tidy(cls, v: str | None) -> str | None:
        return None if v is None else v.strip()


class PasswordChange(BaseModel):
    current_password: str
    new_password: str = Field(min_length=8, max_length=200)


@router.patch("/profile", response_model=UserOut)
async def update_profile(body: ProfileUpdate, user: User = Depends(get_current_user)) -> User:
    """Your name, job title, phone, bio and photo. Role, email and company are changed by an admin."""
    data = body.model_dump(exclude_unset=True)
    if "title" in data and user.role != "admin" and (data["title"] or "") != (user.title or ""):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only an admin can change a job title (from Team)")
    if "client_company" in data and user.role != "client":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only clients have a client company")
    if data.get("name") == "":
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Your name can't be empty")
    if "avatar_url" in data:
        data["avatar_url"] = await _check_avatar(data["avatar_url"], user)
    apply_dates(user, data)
    for field, value in data.items():
        setattr(user, field, value if value is not None else "")
    if "avatar_url" in data and not data["avatar_url"]:
        user.avatar_url = None
    await user.save()
    return user


async def _check_avatar(value: str | None, user: User) -> str | None:
    if not value:
        return None
    if value.startswith(_PRESETS):
        return value
    found = _PHOTO.match(value)
    f = await File.get(PydanticObjectId(found.group(1))) if found else None
    if f is None or f.owner_id != user.id or f.kind != "upload" or not f.mime.startswith("image/"):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Upload a picture first, then choose it as your photo")
    if f.size > MAX_PHOTO_BYTES:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Pick a photo under 2 MB")
    return value


class MuteBody(BaseModel):
    key: str = Field(pattern=r"^(chat|subfolder):[0-9a-f]{24}$")
    duration: str = Field(pattern=r"^(8h|1w|always|off)$")


@router.get("/mutes")
async def my_mutes(user: User = Depends(get_current_user)) -> dict[str, str]:
    """Chats and subfolders this person muted (expired ones left out)."""
    now = datetime.now(timezone.utc)
    return {k: v for k, v in (user.mutes or {}).items() if is_muted(user, k, now)}


@router.put("/mutes")
async def set_mute(body: MuteBody, user: User = Depends(get_current_user)) -> dict[str, str]:
    """Mute a chat or subfolder for 8 hours, a week or always (or "off"). Mentions and approvals still come through."""
    mutes = {k: v for k, v in (user.mutes or {}).items() if is_muted(user, k)}
    if body.duration == "off":
        mutes.pop(body.key, None)
    elif body.duration == "always":
        mutes[body.key] = "always"
    else:
        mutes[body.key] = (datetime.now(timezone.utc) + timedelta(hours=8 if body.duration == "8h" else 24 * 7)).isoformat()
    user.mutes = mutes
    await user.save()
    return mutes


async def _hours(user: User) -> WorkingHours:
    return WorkingHours(days=hours.week_of(user, await Workspace.find_one()), custom=bool(user.working_hours))


@router.get("/working-hours", response_model=WorkingHours)
async def my_working_hours(user: User = Depends(get_current_user)) -> WorkingHours:
    require(user, "hours.set")
    return await _hours(user)


@router.put("/working-hours", response_model=WorkingHours)
async def save_working_hours(body: WorkingHoursSet, user: User = Depends(get_current_user)) -> WorkingHours:
    """My own hours per weekday; null goes back to following the workspace. Bookings already made stay as they are."""
    require(user, "hours.set")
    user.working_hours = [d.model_dump() for d in body.days] if body.days else None
    await user.save()
    # Open calendars (anyone looking at mine) ask again for the free times.
    team = await User.find({"is_active": True, "role": {"$ne": "client"}}).to_list()
    await manager.send_to_users([u.id for u in team], "working_hours", {"user_id": str(user.id)})
    return await _hours(user)


@router.put("/settings", response_model=UserSettings)
async def save_settings(body: UserSettings, user: User = Depends(get_current_user)) -> UserSettings:
    """Appearance, sound and which notifications you want. Notifications you switch off are not saved or shown at all."""
    if CUSTOM_PALETTE.match(body.palette):
        from app.routers.themes import can_use  # a custom theme must be yours, or shared with you

        if not await can_use(user, body.palette.split(":", 1)[1]):
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "That theme isn't available to you")
    body.celebrated = settings_of(user).celebrated  # not the client's copy: it only changes through /me/celebrated
    user.settings = body.model_dump()
    await user.save()
    return body


class CelebratedBody(BaseModel):
    key: str = Field(min_length=1, max_length=80)


@router.post("/celebrated", response_model=UserSettings)
async def mark_celebrated(body: CelebratedBody, user: User = Depends(get_current_user)) -> UserSettings:
    """A one-time celebration burst was shown: remember it on the account (any device) so it is not played again."""
    current = settings_of(user)
    if body.key not in current.celebrated:
        current.celebrated = [*current.celebrated, body.key][-30:]
        user.settings = current.model_dump()
        await user.save()
    return current


@router.post("/password", status_code=status.HTTP_204_NO_CONTENT)
async def change_password(
    body: PasswordChange, user: User = Depends(get_current_user), creds: HTTPAuthorizationCredentials | None = Depends(bearer)
) -> None:
    """Needs your current password. Every other device is signed out; this one stays."""
    if not verify_password(body.current_password, user.password_hash):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Your current password is not right")
    if verify_password(body.new_password, user.password_hash):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Choose a password you have not used just now")
    user.password_hash = hash_password(body.new_password)
    user.must_change_password = False
    await user.save()
    await mcp_tokens.revoke_all(user.id)
    found = await user_for_token(creds.credentials if creds else None)
    keep = found[1].get("sid") if found else None
    others: dict = {"user_id": user.id, "revoked": False}
    if keep and PydanticObjectId.is_valid(keep):
        others["_id"] = {"$ne": PydanticObjectId(keep)}
    await Session.find(others).update({"$set": {"revoked": True, "ended_at": datetime.now(timezone.utc)}})
    from app.services.password_reset import send_changed_notice

    await send_changed_notice(user, "You changed it in Settings.")
