from datetime import datetime
from typing import Literal

from beanie import PydanticObjectId
from pydantic import BaseModel, Field

from app.schemas.chat import ApprovalItem
from app.schemas.deliverable import DeliverablesOut
from app.schemas.project import UserBrief
from app.schemas.requirement import RequirementOut


class Ref(BaseModel):
    id: PydanticObjectId
    name: str


class PortalPerson(BaseModel):
    user: UserBrief
    is_head: bool  # head of a subfolder in this project


class PortalProject(BaseModel):
    """A client's view of one of their projects: its subfolders and the team they can meet."""

    id: PydanticObjectId
    name: str
    company_id: PydanticObjectId
    subfolders: list[Ref]
    team: list[PortalPerson]


class DeliverablesTotals(BaseModel):
    total: int
    done: int  # items that reached the last stage (posted)
    remaining: int
    progress: int  # 0-100: how far every item has moved along the stages


class ProjectProgress(BaseModel):
    id: PydanticObjectId
    name: str
    total: int
    done: int
    progress: int  # 0-100


class PortalSummary(BaseModel):
    month: str
    pending_approvals: int
    approvals: list[ApprovalItem]  # the newest few
    deliverables: DeliverablesTotals
    latest_requirements: list[RequirementOut]
    stages: dict[str, int] = {}  # deliverables per stage across the client's projects
    projects: list[ProjectProgress] = []


class PortalDeliverables(BaseModel):
    project: Ref
    subfolder: Ref
    deliverables: DeliverablesOut


class AvailabilityBlock(BaseModel):
    """A stretch of someone's day. "busy" is a meeting or a busy event, "unavailable" is leave, a half day, a break or a day off.
    There is nothing else on it by design: no title, no guests, no reason."""

    start: datetime
    end: datetime
    kind: Literal["busy", "unavailable"]


class AvailabilityDay(BaseModel):
    date: str  # YYYY-MM-DD
    work_start: str | None = None  # HH:MM, office time
    work_end: str | None = None
    off: bool = False  # not available at all that day (leave, holiday or day off: the reason is never given)
    blocks: list[AvailabilityBlock] = Field(default_factory=list)


class PersonAvailability(BaseModel):
    id: PydanticObjectId
    name: str
    avatar_url: str | None = None
    days: list[AvailabilityDay]
