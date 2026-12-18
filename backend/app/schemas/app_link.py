from typing import Literal

from pydantic import BaseModel, Field

MAX_APP_LINKS = 10


class AppLinkIn(BaseModel):
    """A file to link: a pasted address, or the id of a file picked in the app's browser. The server reads the rest from the app."""

    provider: str = Field(min_length=1, max_length=40)
    url: str | None = Field(default=None, max_length=1000)
    external_id: str | None = Field(default=None, max_length=500)
    source: Literal["company", "personal"] | None = None  # whose connection to read it with: the company's or the person's own (default: company, then own)


class AppLinkOut(BaseModel):
    provider: str
    provider_name: str
    external_id: str
    name: str = ""
    view_url: str = ""
    scope: str | None = None  # "company" / "personal": which kind of connection it was linked through
    state: str = "ok"  # "reconnect": the connection it was linked through was removed or needs reconnecting


class LinkAppOut(BaseModel):
    """A connected app the person can attach files from."""

    key: str
    name: str
    can_browse: bool
    sources: list[str]  # "company" and/or "personal": the connections this person can attach from
