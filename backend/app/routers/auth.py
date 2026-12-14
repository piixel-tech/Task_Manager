from datetime import datetime, timezone

from beanie import PydanticObjectId
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials

from app.core.deps import bearer, get_current_user, user_for_token
from app.core.security import create_access_token, create_refresh_token, verify_password
from app.models import Session, User
from app.schemas.auth import (
    ForgotPasswordRequest,
    LoginRequest,
    MessageOut,
    RefreshRequest,
    ResetPasswordRequest,
    ResetTokenRequest,
    ResetTokenStatus,
    TokenResponse,
)
from app.services import devices, password_reset
from app.schemas.user import UserOut
from app.schemas.session import MySession, MySessions, SignedOut
from app.core.timeutil import as_utc
from app.services.ws_manager import manager
from app.services import mcp_tokens

router = APIRouter(prefix="/auth", tags=["auth"])


def _tokens(user: User, sid: str) -> TokenResponse:
    uid = str(user.id)
    return TokenResponse(access_token=create_access_token(uid, sid), refresh_token=create_refresh_token(uid, sid))


@router.post("/login", response_model=TokenResponse)
async def login(body: LoginRequest, request: Request, background: BackgroundTasks) -> TokenResponse:
    user = await User.find_one(User.email == body.email.lower())
    if user is None or not user.is_active or not verify_password(body.password, user.password_hash):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Incorrect email or password")
    agent = (request.headers.get("user-agent") or "")[:300]
    ip = devices.client_ip(request)
    # Every sign-in is recorded and stays on record (ending it only marks it ended): that is the history shown in Settings > Security.
    session = await Session(user_id=user.id, user_agent=agent, ip=ip, **devices.parse_agent(agent)).insert()
    background.add_task(_place, session.id, ip)  # after the answer: looking the address up must never slow or fail a sign-in
    return _tokens(user, str(session.id))


async def _place(session_id: PydanticObjectId, ip: str) -> None:
    place = await devices.locate(ip)
    if place:
        await Session.find({"_id": session_id}).update({"$set": {"location": place}})


@router.post("/refresh", response_model=TokenResponse)
async def refresh(body: RefreshRequest) -> TokenResponse:
    found = await user_for_token(body.refresh_token, "refresh")
    if found is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid or expired refresh token")
    user, claims = found
    if claims.get("sid"):
        return _tokens(user, claims["sid"])
    uid = str(user.id)  # an older token from before sign-ins were tracked
    return TokenResponse(access_token=create_access_token(uid), refresh_token=create_refresh_token(uid))


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
async def logout(creds: HTTPAuthorizationCredentials | None = Depends(bearer)) -> None:
    """End this sign-in so its tokens stop working everywhere. Already-invalid tokens are fine: the goal is reached."""
    found = await user_for_token(creds.credentials if creds else None)
    sid = found[1].get("sid") if found else None
    if sid and PydanticObjectId.is_valid(sid):
        await Session.find({"_id": PydanticObjectId(sid)}).update({"$set": {"revoked": True, "ended_at": datetime.now(timezone.utc)}})


@router.post("/forgot-password", response_model=MessageOut)
async def forgot_password(body: ForgotPasswordRequest, background: BackgroundTasks) -> MessageOut:
    """Always the same answer, instantly: it does not depend on the account existing, being allowed, or the hourly limit."""
    background.add_task(password_reset.request_by_email, body.email)
    return MessageOut(message=password_reset.GENERIC_MESSAGE)


@router.post("/reset-password/check", response_model=ResetTokenStatus)
async def check_reset_link(body: ResetTokenRequest) -> ResetTokenStatus:
    """Lets the reset page show the form, or the "expired / already used" page, before anything is typed."""
    row, why = await password_reset.check(body.token)
    return ResetTokenStatus(valid=row is not None, reason=why)


@router.post("/reset-password", status_code=status.HTTP_204_NO_CONTENT)
async def reset_password(body: ResetPasswordRequest) -> None:
    """Set a new password with a link from the email. The link works once; every device is signed out."""
    try:
        await password_reset.complete(body.token, body.new_password)
    except password_reset.ResetFailed as exc:
        code = status.HTTP_422_UNPROCESSABLE_CONTENT if exc.reason == "password" else status.HTTP_410_GONE
        raise HTTPException(code, exc.message) from exc


@router.get("/me", response_model=UserOut)
async def me(user: User = Depends(get_current_user)) -> User:
    return user


# --- My sign-ins (Settings > Security) -----------------------------------------------------------------------------
async def _current_sid(creds: HTTPAuthorizationCredentials | None) -> PydanticObjectId | None:
    found = await user_for_token(creds.credentials if creds else None)
    sid = found[1].get("sid") if found else None
    return PydanticObjectId(sid) if sid and PydanticObjectId.is_valid(sid) else None


def _mine(row: Session, current: PydanticObjectId | None) -> MySession:
    parsed = devices.parse_agent(row.user_agent)  # older sign-ins were saved before the device was read: read it now
    return MySession(
        id=row.id,
        browser=row.browser or parsed["browser"],
        os=row.os or parsed["os"],
        device=row.device or parsed["device"],
        ip=row.ip,
        location=row.location,
        created_at=as_utc(row.created_at),
        last_seen_at=as_utc(row.last_seen_at),
        ended_at=as_utc(row.ended_at) if row.ended_at else None,
        active=not row.revoked,
        current=row.id == current,
    )


@router.get("/sessions", response_model=MySessions)
async def my_sessions(user: User = Depends(get_current_user), creds: HTTPAuthorizationCredentials | None = Depends(bearer)) -> MySessions:
    """The places I am signed in (newest activity first) and my recent sign-ins that have ended. Only my own: nobody else's."""
    current = await _current_sid(creds)
    active = await Session.find({"user_id": user.id, "revoked": False}).sort("-last_seen_at").limit(50).to_list()
    ended = await Session.find({"user_id": user.id, "revoked": True}).sort("-created_at").limit(20).to_list()
    return MySessions(active=[_mine(r, current) for r in active], recent=[_mine(r, current) for r in ended])


async def _end(rows_filter: dict, user: User) -> int:
    result = await Session.find(rows_filter).update({"$set": {"revoked": True, "ended_at": datetime.now(timezone.utc)}})
    await manager.send_to_users([user.id], "session:check", {})  # their open devices find out straight away which one was ended
    return result.modified_count if result else 0


@router.delete("/sessions/{session_id}", response_model=SignedOut)
async def end_my_session(session_id: PydanticObjectId, user: User = Depends(get_current_user)) -> SignedOut:
    """Sign one of my devices out (this one too, if it is the one picked)."""
    row = await Session.get(session_id)
    if row is None or row.user_id != user.id or row.revoked:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "That sign-in is already over")
    return SignedOut(signed_out=await _end({"_id": row.id}, user))


@router.post("/sessions/logout-others", response_model=SignedOut)
async def end_my_other_sessions(user: User = Depends(get_current_user), creds: HTTPAuthorizationCredentials | None = Depends(bearer)) -> SignedOut:
    """Sign out everywhere except the device I am using now."""
    current = await _current_sid(creds)
    await mcp_tokens.revoke_all(user.id)  # "everywhere" includes connected AI apps
    scope: dict = {"user_id": user.id, "revoked": False}
    if current:
        scope["_id"] = {"$ne": current}
    return SignedOut(signed_out=await _end(scope, user))
