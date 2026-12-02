import pytest

from app.core.config import settings
from app.core.security import verify_password
from app.models import Company, User
from app.services.bootstrap import bootstrap_admin

@pytest.fixture(autouse=True)
def env(monkeypatch):
    monkeypatch.setattr(settings, "ADMIN_EMAIL", "Boss@Example.com")
    monkeypatch.setattr(settings, "ADMIN_PASSWORD", "first-password")
    monkeypatch.setattr(settings, "SEED_COMPANIES", " Acme , Globex,,Acme ")


async def test_creates_companies_and_admin_in_the_first():
    user = await bootstrap_admin()
    companies = {c.name: c.id for c in await Company.find_all().to_list()}
    assert sorted(companies) == ["Acme", "Globex"]
    assert (user.email, user.role, user.company_id) == ("boss@example.com", "admin", companies["Acme"])
    assert verify_password("first-password", user.password_hash)
    assert await bootstrap_admin() is None
    assert await User.count() == 1 and await Company.count() == 2


async def test_default_companies(monkeypatch):
    monkeypatch.setattr(settings, "SEED_COMPANIES", "")
    await bootstrap_admin()
    assert sorted(c.name for c in await Company.find_all().to_list()) == ["Piixel", "Unwork"]


async def test_existing_admin_is_never_touched(make_user):
    existing = await make_user("admin", "Boss", is_active=False)
    assert await bootstrap_admin() is None
    assert await User.count() == 1 and await Company.count() == 0
    assert (await User.get(existing.user.id)).password_hash == existing.user.password_hash


async def test_non_admin_with_the_admin_address_is_not_promoted(monkeypatch, make_user):
    person = await make_user("employee", "Boss")
    monkeypatch.setattr(settings, "ADMIN_EMAIL", person.user.email)
    assert await bootstrap_admin() is None
    assert (await User.get(person.user.id)).role == "employee"
    assert await Company.count() == 0


@pytest.mark.parametrize("missing", ["ADMIN_EMAIL", "ADMIN_PASSWORD"])
async def test_nothing_without_credentials(monkeypatch, missing):
    monkeypatch.setattr(settings, missing, None)
    assert await bootstrap_admin() is None
    assert await User.count() == 0 and await Company.count() == 0
