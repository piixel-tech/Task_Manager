from datetime import datetime, timezone
from typing import Literal

from beanie import Document, PydanticObjectId
from pydantic import BaseModel, Field
from pymongo import IndexModel

from app.models.gif import GifEntry

MessageType = Literal["text", "file", "image", "voice", "approval", "system", "poll"]  # "system": "X made Y an admin"


class Receipt(BaseModel):
    user_id: PydanticObjectId
    at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))


class LinkRef(BaseModel):
    url: str
    title: str | None = None
    checked: bool = False  # the page has been looked at (title may still be empty)


class AlbumItem(BaseModel):
    file_id: PydanticObjectId
    caption: str = ""  # plain text, per picture


class Pin(BaseModel):
    message_id: PydanticObjectId
    pinned_by: PydanticObjectId
    pinned_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))


class PollOption(BaseModel):
    id: str  # "o1", "o2", ...
    text: str


class Poll(BaseModel):
    question: str
    options: list[PollOption]
    multiple: bool = False  # people may pick more than one answer
    votes: dict[str, list[PydanticObjectId]] = Field(default_factory=dict)  # option id -> who voted for it


class ChatGroup(Document):
    name: str
    member_ids: list[PydanticObjectId] = Field(default_factory=list)  # employees and admins
    client_ids: list[PydanticObjectId] = Field(default_factory=list)  # filled in by the client chat (8b)
    subfolder_id: PydanticObjectId | None = None  # optional link, no effect on who is in the group
    created_by: PydanticObjectId
    direct: bool = False  # a one-to-one chat: no name, no admins; each person sees the other's name
    description: str = ""
    icon_file_id: PydanticObjectId | None = None  # the group's photo (an uploaded image)
    admin_ids: list[PydanticObjectId] = Field(default_factory=list)  # empty on older groups: then the creator is the admin
    mentions_only_by: list[PydanticObjectId] = Field(default_factory=list)  # people who only want to hear about @mentions and approvals
    joined_at: dict[str, datetime] = Field(default_factory=dict)  # user id -> when they joined; unread counts start there
    nicknames: dict[str, str] = Field(default_factory=dict)  # one-to-one: user id -> what they call the other person (only they see it)
    pins: list[Pin] = Field(default_factory=list)  # newest last
    pinned_by: list[PydanticObjectId] = Field(default_factory=list)  # people who pinned this chat to the top of their own list
    archived_by: list[PydanticObjectId] = Field(default_factory=list)  # people who archived it (it comes back when a new message arrives, unless they muted it)
    marked_unread_by: list[PydanticObjectId] = Field(default_factory=list)  # people who marked it unread by hand (cleared when they open it)
    last_message_at: datetime | None = None
    last_reaction: dict | None = None  # the newest reaction: message_id, user_id, emoji, at (shown in the chat list)
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))

    class Settings:
        name = "chat_groups"
        indexes = [IndexModel([("member_ids", 1)])]


class ChatMessage(Document):
    group_id: PydanticObjectId
    sender_id: PydanticObjectId
    type: MessageType = "text"
    body: str = ""  # the text, or an optional caption for a file, image or voice note (sanitized HTML when `html`)
    html: bool = False  # body came from the rich editor; older messages are plain text
    text: str = ""  # plain version of an html body, for search and previews
    mentions: list[PydanticObjectId] = Field(default_factory=list)
    links: list[LinkRef] = Field(default_factory=list)
    task_id: PydanticObjectId | None = None  # a task was created from this message
    file_kind: Literal["media", "doc"] | None = None  # which shared tab a file belongs in
    file_id: PydanticObjectId | None = None
    gif: GifEntry | None = None  # a sticker / GIF from the picker: sent by its Giphy address, nothing is downloaded or uploaded again
    album: list[AlbumItem] = Field(default_factory=list)  # several pictures sent as one message (file_id is the first of them)
    poll: Poll | None = None  # type "poll": the question, the options and who voted
    duration: int | None = None  # voice notes: seconds
    reply_to: PydanticObjectId | None = None
    forwarded_from: PydanticObjectId | None = None  # the original sender, when this is a forward
    approval_id: PydanticObjectId | None = None  # type "approval": the card this message shows
    reminder: bool = False  # a re-post of an approval card that is still waiting for an answer
    reactions: dict[str, list[PydanticObjectId]] = Field(default_factory=dict)  # emoji -> who reacted
    delivered_to: list[Receipt] = Field(default_factory=list)
    seen_by: list[Receipt] = Field(default_factory=list)
    played_by: list[Receipt] = Field(default_factory=list)  # voice notes: who has listened (never the sender)
    deleted_for: list[PydanticObjectId] = Field(default_factory=list)  # "delete for me"
    deleted_for_all: bool = False
    edited_at: datetime | None = None  # the sender changed the text (allowed for 15 minutes)
    starred_by: list[PydanticObjectId] = Field(default_factory=list)  # private: never sent to anyone else
    client_id: str | None = None  # made by the sender's app: a retry of the same send is recognised and not posted twice
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))

    class Settings:
        name = "messages"
        indexes = [
            IndexModel([("group_id", 1), ("_id", -1)]),
            IndexModel([("group_id", 1), ("sender_id", 1), ("client_id", 1)], unique=True, partialFilterExpression={"client_id": {"$type": "string"}}),
        ]


class ScheduledMessage(Document):
    """A message waiting for its time; a job sends it as an ordinary message from the author."""

    group_id: PydanticObjectId
    author_id: PydanticObjectId
    body: str = ""  # sanitized HTML
    file_ids: list[PydanticObjectId] = Field(default_factory=list)
    send_at: datetime
    status: Literal["scheduled", "sent", "cancelled", "failed"] = "scheduled"
    error: str | None = None
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))

    class Settings:
        name = "scheduled_messages"
        indexes = [IndexModel([("status", 1), ("send_at", 1)]), IndexModel([("group_id", 1), ("author_id", 1)])]
