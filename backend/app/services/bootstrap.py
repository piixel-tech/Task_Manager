"""The first companies and admin, shared by backend startup and scripts/seed.py."""
import logging

from app.core.config import settings
from app.core.security import hash_password
from app.models import Company, User

log = logging.getLogger(__name__)

DEFAULT_COMPANIES = "Piixel,Unwork"


def seed_company_names() -> list[str]:
    names = [n.strip() for n in settings.SEED_COMPANIES.split(",") if n.strip()]
    return list(dict.fromkeys(names)) or DEFAULT_COMPANIES.split(",")


async def ensure_companies() -> list[Company]:
    """Create the SEED_COMPANIES that do not exist yet; return all of them in the listed order."""
    companies = []
    for name in seed_company_names():
        company = await Company.find_one(Company.name == name)
        if company is None:
            company = await Company(name=name).insert()
            log.info("Created company %s", name)
        companies.append(company)
    return companies


async def create_admin(company: Company) -> User:
    """Insert the admin from ADMIN_EMAIL / ADMIN_PASSWORD. The caller checks that the address is free."""
    user = await User(
        name="Admin",
        email=settings.ADMIN_EMAIL.lower(),
        password_hash=hash_password(settings.ADMIN_PASSWORD),
        role="admin",
        company_id=company.id,
    ).insert()
    log.info("Created admin %s", user.email)
    return user


async def bootstrap_admin() -> User | None:
    """On startup: when there is no admin at all, create the companies and the admin. Existing users are never changed."""
    if not settings.ADMIN_EMAIL or not settings.ADMIN_PASSWORD:
        return None
    if await User.find_one(User.role == "admin") is not None:
        return None
    if await User.find_one(User.email == settings.ADMIN_EMAIL.lower()) is not None:
        log.warning("No admin was created: ADMIN_EMAIL already belongs to a user who is not an admin")
        return None
    companies = await ensure_companies()
    return await create_admin(companies[0])
