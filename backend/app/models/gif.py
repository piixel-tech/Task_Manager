from typing import Annotated, Literal

from beanie import Document, Indexed, PydanticObjectId
from pydantic import BaseModel, Field

MAX_RECENT = 30
MAX_FAVOURITES = 200


class GifEntry(BaseModel):
    """One GIPHY sticker or GIF: its id and the addresses needed to show and send it again."""

    id: str  # the GIPHY id
    kind: Literal["gif", "sticker"] = "gif"
    title: str = ""
    preview_url: str
    url: str
    width: int = 0
    height: int = 0


class GifPrefs(Document):
    """One person's recently sent and favourite stickers / GIFs (kept on the account, so every device sees the same)."""

    user_id: Annotated[PydanticObjectId, Indexed(unique=True)]
    recent: list[GifEntry] = Field(default_factory=list)  # newest first, at most MAX_RECENT
    favourites: list[GifEntry] = Field(default_factory=list)  # newest first

    class Settings:
        name = "gif_prefs"
