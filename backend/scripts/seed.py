"""Seed companies and the initial admin. Run from backend/: python -m scripts.seed"""
import asyncio
import logging

from app.core.config import settings
from app.core.db import close_db, init_db
from app.models import User
from app.services.bootstrap import create_admin, ensure_companies


async def main() -> None:
    if not settings.ADMIN_EMAIL or not settings.ADMIN_PASSWORD:
        raise SystemExit("ADMIN_EMAIL and ADMIN_PASSWORD must be set in .env")

    await init_db()
    try:
        companies = await ensure_companies()

        email = settings.ADMIN_EMAIL.lower()
        if await User.find_one(User.email == email) is None:
            await create_admin(companies[0])
        else:
            print(f"Admin {email} already exists")
    finally:
        await close_db()


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    asyncio.run(main())
