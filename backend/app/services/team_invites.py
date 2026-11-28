"""Invitations for people with any email address (not just a company one).

The admin fills in name, email, company, role and job title; we email a "Join Task Manager" link that works for 7 days. The person
confirms their name, chooses a password, and becomes a normal employee (or admin) of that company. Only the hash of the token is stored.
An admin can resend (a new link, the old one stops) or cancel.
"""
import asyncio
import hashlib
import secrets
from datetime import datetime, timedelta, timezone

from fastapi import HTTPException, status
from pymongo.errors import DuplicateKeyError

from app.core.security import hash_password
from app.core.timeutil import as_utc
from app.models import Company, EmailLog, TeamInvite, User
from app.models.team_invite import INVITE_DAYS
from app.services import email as mail
from app.services.notify import notify
from app.services.password_reset import rule_problems

FIRST_TRY_POLLS = 40  # x FIRST_TRY_WAIT seconds: how long the admin waits to hear how the first try went
FIRST_TRY_WAIT = 0.4
GONE = "This invitation has expired, was cancelled or was already used."


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def state_of(invite: TeamInvite) -> str:
    """invited | expired (for a pending one), else the stored state."""
    if invite.state != "pending":
        return invite.state
    return "expired" if as_utc(invite.expires_at) <= datetime.now(timezone.utc) else "invited"


async def _company_name(company_id) -> str:
    company = await Company.get(company_id)
    return company.name if company else "the team"


async def _send(invite: TeamInvite, token: str, inviter: str):
    company = await _company_name(invite.company_id)
    role = "an admin" if invite.role == "admin" else "a team member"
    return await mail.send_email(
        invite.email,
        "team_invite",
        f"{inviter} invited you to join {company} on Task Manager",
        heading="You are invited to Task Manager",
        text=(
            f"Hi {invite.name},\n{inviter} invited you to join {company} as {role}"
            + (f" ({invite.title})" if invite.title else "")
            + f".\nThe link works for {INVITE_DAYS} days. You will confirm your name and choose a password, then sign in."
        ),
        button_label="Join Task Manager",
        path=f"/join-team/{token}",
    )


async def create(admin: User, *, name: str, email: str, company_id, role: str, title: str) -> TeamInvite:
    email = email.strip().lower()
    if await Company.get(company_id) is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Company not found")
    if await User.find_one(User.email == email):
        raise HTTPException(status.HTTP_409_CONFLICT, "Email already in use")
    open_one = await TeamInvite.find_one({"email": email, "state": "pending"})
    if open_one and state_of(open_one) == "invited":
        raise HTTPException(status.HTTP_409_CONFLICT, "This email already has an invitation. Resend it instead.")
    if open_one:  # an old expired one: the new invitation replaces it
        open_one.state = "cancelled"
        await open_one.save()
    token = secrets.token_urlsafe(32)
    invite = await TeamInvite(
        email=email, name=name, role=role, company_id=company_id, title=title, token_hash=_hash(token), created_by=admin.id,
        expires_at=datetime.now(timezone.utc) + timedelta(days=INVITE_DAYS),
    ).insert()
    entry = await _send(invite, token, admin.name)
    await _confirm_first_delivery(invite, entry)
    return invite


async def _confirm_first_delivery(invite: TeamInvite, entry) -> None:
    """The first invitation goes out in the background; wait for its first try so a failure is told to the admin at once instead of the
    person simply never getting it. A slow or retrying send is not an error: it keeps going."""
    if entry is None or getattr(entry, "id", None) is None:
        return
    for _ in range(FIRST_TRY_POLLS):
        row = await EmailLog.get(entry.id)
        if row is None or row.status == "sent":
            return
        if row.status == "failed":
            raise HTTPException(
                status.HTTP_502_BAD_GATEWAY,
                f"The invitation for {invite.email} was saved but the email could not be sent ({row.error}). Use Resend once the email problem is fixed.",
            )
        await asyncio.sleep(FIRST_TRY_WAIT)


async def resend(admin: User, invite: TeamInvite) -> TeamInvite:
    if invite.state != "pending":
        raise HTTPException(status.HTTP_409_CONFLICT, "This invitation was already used or cancelled")
    if await User.find_one(User.email == invite.email):
        raise HTTPException(status.HTTP_409_CONFLICT, "Email already in use")
    token = secrets.token_urlsafe(32)  # the old link stops working
    now = datetime.now(timezone.utc)
    invite.token_hash, invite.expires_at, invite.sent_at = _hash(token), now + timedelta(days=INVITE_DAYS), now
    await invite.save()
    await _send(invite, token, admin.name)
    return invite


async def cancel(invite: TeamInvite) -> None:
    if invite.state != "pending":
        raise HTTPException(status.HTTP_409_CONFLICT, "This invitation was already used or cancelled")
    invite.state = "cancelled"
    await invite.save()


async def find(token: str) -> tuple[TeamInvite | None, str | None]:
    """(the invitation, None) when it can be used, else (None, "invalid" | "used" | "expired")."""
    row = await TeamInvite.find_one({"token_hash": _hash(token)}) if token else None
    if row is None:
        return None, "invalid"
    if row.state != "pending":
        return None, "used"
    if state_of(row) == "expired":
        return None, "expired"
    return row, None


async def accept(token: str, name: str, password: str) -> User:
    invite, _ = await find(token)
    if invite is None:
        raise HTTPException(status.HTTP_410_GONE, GONE)
    problems = rule_problems(password)
    if problems:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Your password needs " + ", ".join(problems) + ".")
    claimed = await TeamInvite.find({"_id": invite.id, "state": "pending"}).update({"$set": {"state": "accepted"}})
    if not getattr(claimed, "modified_count", 0):  # used a moment ago
        raise HTTPException(status.HTTP_410_GONE, GONE)
    user = User(
        name=name, email=invite.email, password_hash=hash_password(password), role=invite.role, company_id=invite.company_id,
        title=invite.title, external_email=True, must_change_password=False,
    )
    try:
        await user.insert()
    except DuplicateKeyError:
        await TeamInvite.find({"_id": invite.id}).update({"$set": {"state": "pending"}})  # nothing was made: let them try again
        raise HTTPException(status.HTTP_409_CONFLICT, "Email already in use")
    await TeamInvite.find({"_id": invite.id}).update({"$set": {"accepted_user_id": user.id}})
    admins = await User.find(User.role == "admin", User.is_active == True).to_list()  # noqa: E712
    await notify([a.id for a in admins], type="user_created", title="Invitation accepted", body=f"{user.name} ({user.email}) joined as {user.role}.", link="/admin/users", actor_id=user.id)
    return user
