from datetime import datetime
from typing import Literal

from beanie import PydanticObjectId
from pydantic import BaseModel, Field, field_validator, model_validator

from app.models.chat import MessageType
from app.models.gif import GifEntry
from app.models.office import REACTIONS
from app.schemas.file import FileOut
from app.schemas.project import UserBrief

MAX_BODY = 4000  # characters of text
MAX_HTML = 20000  # the same text with its formatting
MAX_SCHEDULED_FILES = 5
MAX_MEMBERS = 50
MAX_VOICE_SECONDS = 60 * 60
MAX_APPROVAL_FILES = 10
MAX_ALBUM = 10

Status = Literal["sent", "delivered", "seen"]


def _name(v: str) -> str:
    v = " ".join(v.split())
    if not v:
        raise ValueError("must not be empty")
    return v


class GroupCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    member_ids: list[PydanticObjectId] = Field(default_factory=list, max_length=MAX_MEMBERS)
    subfolder_id: PydanticObjectId | None = None

    clean_name = field_validator("name")(_name)


class GroupUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    description: str | None = Field(default=None, max_length=500)
    subfolder_id: PydanticObjectId | None = None  # send null to unlink

    clean_name = field_validator("name")(lambda v: _name(v) if v is not None else v)


class PollCreate(BaseModel):
    question: str = Field(min_length=1, max_length=300)
    options: list[str] = Field(min_length=2, max_length=10)
    multiple: bool = False
    client_id: str | None = Field(default=None, min_length=8, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")

    @model_validator(mode="after")
    def _clean(self) -> "PollCreate":
        self.question = " ".join(self.question.split())
        self.options = [" ".join(o.split()) for o in self.options]
        if not self.question:
            raise ValueError("A poll needs a question")
        if any(not o or len(o) > 100 for o in self.options):
            raise ValueError("Every option needs some text (up to 100 characters)")
        if len({o.lower() for o in self.options}) != len(self.options):
            raise ValueError("Two options are the same")
        return self


class PollVote(BaseModel):
    option_ids: list[str] = Field(default_factory=list, max_length=10)  # empty takes my vote back


class DirectOpen(BaseModel):
    user_id: PydanticObjectId  # the one person to chat with


class GroupIcon(BaseModel):
    file_id: PydanticObjectId  # an image the admin uploaded


class NotifyMode(BaseModel):
    mode: Literal["all", "mentions"]


class MembersAdd(BaseModel):
    user_ids: list[PydanticObjectId] = Field(min_length=1, max_length=MAX_MEMBERS)


class AlbumItemIn(BaseModel):
    file_id: PydanticObjectId
    caption: str = Field(default="", max_length=300)


class AlbumItemOut(BaseModel):
    file: FileOut
    caption: str = ""


class MessageCreate(BaseModel):
    type: MessageType = "text"
    body: str = Field(default="", max_length=MAX_HTML)
    html: bool = False  # body is HTML from the rich editor
    file_id: PydanticObjectId | None = None
    gif: GifEntry | None = None  # a sticker / GIF picked in the chat (type "image"): its Giphy id and addresses, no file
    album: list[AlbumItemIn] = Field(default_factory=list, max_length=MAX_ALBUM)  # 2 to 10 pictures as one message (type "image")
    duration: int | None = Field(default=None, ge=0, le=MAX_VOICE_SECONDS)
    reply_to: PydanticObjectId | None = None
    client_id: str | None = Field(default=None, min_length=8, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")  # made by the sender's app; the same id is never posted twice

    @model_validator(mode="after")
    def _shape(self) -> "MessageCreate":
        if self.type in ("system", "poll"):
            raise ValueError("Group updates and polls are made through their own endpoints")
        if self.gif:
            if self.type != "image" or self.file_id or self.album:
                raise ValueError("A sticker or GIF is an image message with no file")
            self.body = self.body.strip()
            return self
        if self.album:
            if self.type != "image" or len(self.album) < 2:
                raise ValueError("An album is two or more pictures sent as an image message")
            if len({a.file_id for a in self.album}) != len(self.album):
                raise ValueError("The same picture is in the album twice")
            self.file_id = self.album[0].file_id
            for a in self.album:
                a.caption = " ".join(a.caption.split())
        if not self.html and len(self.body) > MAX_BODY:
            raise ValueError(f"Keep messages under {MAX_BODY} characters")
        self.body = self.body.strip()
        if self.type == "text":
            if not self.body:
                raise ValueError("A text message needs some text")
            if self.file_id:
                raise ValueError("A text message has no file")
        elif self.type == "approval":
            raise ValueError("Send approvals with the approvals endpoint")
        elif not self.file_id:
            raise ValueError(f"A {self.type} message needs a file_id")
        if self.type != "voice":
            self.duration = None
        return self


class ApprovalCreate(BaseModel):
    question: str = Field(min_length=1, max_length=1000)
    file_ids: list[PydanticObjectId] = Field(default_factory=list, max_length=MAX_APPROVAL_FILES)
    approve_label: str = Field(default="Approve", min_length=1, max_length=30)
    reject_label: str = Field(default="Reject", min_length=1, max_length=30)

    clean_question = field_validator("question")(_name)
    clean_approve = field_validator("approve_label")(_name)
    clean_reject = field_validator("reject_label")(_name)


class ApprovalAnswer(BaseModel):
    decision: Literal["approved", "rejected"]
    reason: str | None = Field(default=None, max_length=1000)

    @model_validator(mode="after")
    def _reason(self) -> "ApprovalAnswer":
        reason = (self.reason or "").strip()
        if self.decision == "rejected" and not reason:
            raise ValueError("Say why you are rejecting this")
        self.reason = reason if self.decision == "rejected" else None
        return self


class ReactionSet(BaseModel):
    emoji: str

    @field_validator("emoji")
    @classmethod
    def _emoji(cls, v: str) -> str:
        if v not in REACTIONS:
            raise ValueError(f"Pick one of {' '.join(REACTIONS)}")
        return v


class ForwardBody(BaseModel):
    group_ids: list[PydanticObjectId] = Field(min_length=1, max_length=10)


class SubfolderBrief(BaseModel):
    id: PydanticObjectId
    name: str
    project_id: PydanticObjectId


class LastMessage(BaseModel):
    preview: str  # for a reaction, the whole line ("Rahul reacted 👍 to “…”")
    kind: Literal["message", "reaction"] = "message"
    sender: UserBrief | None
    at: datetime
    mine: bool


class PresenceOut(BaseModel):
    online: bool
    last_seen: datetime | None = None


class MessageEdit(BaseModel):
    body: str = Field(max_length=MAX_HTML)
    html: bool = False


class GroupOut(BaseModel):
    id: PydanticObjectId
    name: str
    members: list[UserBrief]
    joined_at: dict[str, datetime]  # user id -> when they joined: messages sent earlier don't wait on them for ticks
    created_by: PydanticObjectId
    direct: bool = False  # one-to-one: `name` is the other person's name
    description: str = ""
    icon: FileOut | None = None  # the group's photo
    admin_ids: list[PydanticObjectId] = Field(default_factory=list)
    is_admin: bool = False  # the viewer is a group admin
    notify_mode: Literal["all", "mentions"] = "all"  # the viewer's choice: every message, or only @mentions and approvals
    subfolder: SubfolderBrief | None
    last_message: LastMessage | None
    unread_count: int
    can_manage: bool  # a group admin: rename, icon, description, admins, remove people, delete
    can_invite: bool  # admins and heads of the linked subfolder: make client invite links
    can_pin: bool  # team members: pin and unpin messages
    pinned_ids: list[PydanticObjectId]  # newest pin first
    pinned: bool = False  # the viewer pinned this chat to the top of their list
    archived: bool = False  # the viewer archived it
    marked_unread: bool = False  # the viewer marked it unread by hand
    presence: dict[str, "PresenceOut"] = Field(default_factory=dict)  # member id -> online / last seen
    created_at: datetime


class ApprovalOut(BaseModel):
    id: PydanticObjectId
    question: str
    files: list[FileOut]
    approve_label: str
    reject_label: str
    status: Literal["pending", "approved", "rejected", "cancelled"]
    reason: str | None
    answered_by: UserBrief | None
    answered_at: datetime | None
    created_at: datetime
    next_reminder_at: datetime | None  # only while pending


class ApprovalItem(BaseModel):
    """An approval with where it lives, for the pending-approvals list."""

    approval: ApprovalOut
    group_id: PydanticObjectId
    group_name: str
    message_id: PydanticObjectId | None


class TaskRef(BaseModel):
    id: PydanticObjectId
    title: str


class ReplyOut(BaseModel):
    id: PydanticObjectId
    sender: UserBrief | None
    type: MessageType
    preview: str
    deleted: bool


class ReactionOut(BaseModel):
    emoji: str
    user_ids: list[PydanticObjectId]


class ReceiptOut(BaseModel):
    user_id: PydanticObjectId
    at: datetime


class PollOptionOut(BaseModel):
    id: str
    text: str
    voter_ids: list[PydanticObjectId]  # who chose it (the count is its length)


class PollOut(BaseModel):
    question: str
    multiple: bool
    options: list[PollOptionOut]


class MessageOut(BaseModel):
    """Same for every viewer, so one copy can be pushed to the whole group."""

    id: PydanticObjectId
    group_id: PydanticObjectId
    sender: UserBrief | None
    type: MessageType
    body: str  # HTML when `html`, otherwise plain text
    html: bool
    text: str  # always plain: previews, search hits
    mentions: list[PydanticObjectId]
    links: list[str]
    file: FileOut | None
    gif: GifEntry | None = None  # a sticker / GIF: shown straight from Giphy
    album: list[AlbumItemOut] = Field(default_factory=list)  # two or more pictures in one message
    poll: PollOut | None = None  # type "poll"
    duration: int | None
    reply: ReplyOut | None
    forwarded_from: UserBrief | None
    approval: ApprovalOut | None
    reminder: bool  # a repeat of an approval card that is still waiting
    task: TaskRef | None  # a task was created from this message
    reactions: list[ReactionOut]
    delivered_to: list[ReceiptOut]
    seen_by: list[ReceiptOut]
    played_by: list[ReceiptOut] = Field(default_factory=list)  # voice notes: who has played it
    status: Status  # ✓ sent, ✓✓ delivered to everyone, blue ✓✓ seen by everyone
    deleted: bool  # deleted for everyone
    edited_at: datetime | None = None
    client_id: str | None = None  # echoed to the sender so the app can match its own pending message
    created_at: datetime


class StarredItem(BaseModel):
    group_id: PydanticObjectId
    group_name: str
    message: MessageOut  # after MessageOut: Python before 3.14 reads annotations the moment the class is made


class MessagePage(BaseModel):
    items: list[MessageOut]  # oldest first
    has_more: bool  # older messages exist
    has_newer: bool = False  # newer ones exist (only when the page doesn't end at the latest message)


class SharedPage(BaseModel):
    """Media or docs of a group, newest first."""

    items: list[MessageOut]
    has_more: bool


class LinkItem(BaseModel):
    url: str
    title: str | None
    message_id: PydanticObjectId
    sender: UserBrief | None
    created_at: datetime


class LinkPage(BaseModel):
    items: list[LinkItem]  # newest first
    has_more: bool
    next_before: PydanticObjectId | None  # pass as `before` for the next page


class SearchHit(BaseModel):
    group_id: PydanticObjectId
    group_name: str
    message: MessageOut


class SearchPage(BaseModel):
    items: list[SearchHit]  # newest first
    has_more: bool


class PinOut(BaseModel):
    message: MessageOut
    pinned_by: UserBrief | None
    pinned_at: datetime


class ScheduledCreate(BaseModel):
    body: str = Field(default="", max_length=MAX_HTML)
    file_ids: list[PydanticObjectId] = Field(default_factory=list, max_length=MAX_SCHEDULED_FILES)
    send_at: datetime


class ScheduledUpdate(BaseModel):
    body: str | None = Field(default=None, max_length=MAX_HTML)
    file_ids: list[PydanticObjectId] | None = Field(default=None, max_length=MAX_SCHEDULED_FILES)
    send_at: datetime | None = None


class ScheduledOut(BaseModel):
    id: PydanticObjectId
    group_id: PydanticObjectId
    body: str
    text: str
    files: list[FileOut]
    send_at: datetime
    created_at: datetime


class ReadOut(BaseModel):
    unread_count: int


class UnreadOut(BaseModel):
    total: int
    by_group: dict[str, int]
