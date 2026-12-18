"""Which linked files can still be reached: a link made through someone's own login stops working when they remove it."""
from beanie import PydanticObjectId

from app.models import AppLink, IntegrationConnection


def key_of(link: AppLink) -> tuple[str, str, str] | None:
    """Who the link depends on: (app, "personal", the person) or (app, "company", the company). None for a link made without a connection."""
    scope = link.meta.get("scope")
    owner = link.meta.get("owner_id") if scope == "personal" else link.meta.get("company_id") if scope == "company" else None
    return (link.provider, scope, str(owner)) if owner else None


async def link_states(links: list[AppLink]) -> dict[tuple[str, str, str], str]:
    """For each connection the links depend on: "ok", or "reconnect" when that login is gone or needs reconnecting. One query for all.
    A personal link is judged by the person, not by one stored row, so reconnecting heals it."""
    keys = {k for l in links if (k := key_of(l))}
    if not keys:
        return {}
    people = [PydanticObjectId(o) for _, sc, o in keys if sc == "personal"]
    companies = [PydanticObjectId(o) for _, sc, o in keys if sc == "company"]
    ors = ([{"user_id": {"$in": people}, "company_id": None}] if people else []) + ([{"company_id": {"$in": companies}}] if companies else [])
    rows = await IntegrationConnection.find({"provider": {"$in": list({k[0] for k in keys})}, "$or": ors}).to_list()
    working = {(r.provider, "personal", str(r.user_id)) if r.company_id is None else (r.provider, "company", str(r.company_id)) for r in rows if r.status == "connected"}
    return {k: "ok" if k in working else "reconnect" for k in keys}
