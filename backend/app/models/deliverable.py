from datetime import datetime, timezone

from beanie import Document, PydanticObjectId
from pydantic import BaseModel, Field
from pymongo import IndexModel


class StageDef(BaseModel):
    """One stage of a subfolder's deliverables. `key` never changes (items point at it), `label` is what people read and can be renamed."""

    key: str
    label: str


# What a subfolder had before stages became editable: it keeps these until someone edits its stages.
LEGACY_STAGES = [
    StageDef(key="writing", label="Writing"),
    StageDef(key="shoot_pending", label="Shoot pending"),
    StageDef(key="shoot", label="Shoot"),
    StageDef(key="editing", label="Editing"),
    StageDef(key="waiting_approval", label="Waiting approval"),
    StageDef(key="approved", label="Approved"),
    StageDef(key="posted", label="Posted"),
]
# What a new subfolder starts with.
DEFAULT_STAGES = [
    StageDef(key="shooted", label="Shooted"),
    StageDef(key="editing", label="Editing"),
    StageDef(key="reel", label="Reel"),
    StageDef(key="posted", label="Posted"),
]
MIN_STAGES = 2
MAX_STAGES = 12


class TypeStages(BaseModel):
    """Stages for one type of a subfolder (`type` is the lowercased name): they replace the subfolder's for that type's items."""

    type: str
    stages: list[StageDef]


class FinalVersion(BaseModel):
    """One upload of a deliverable's final files and links. The newest is the current one; the project's clients see them all."""

    id: str
    file_ids: list[PydanticObjectId]
    note: str = ""
    uploaded_by: PydanticObjectId
    uploaded_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))


class DeliverableItem(BaseModel):
    id: str  # stable handle for the stage dropdown
    type: str  # e.g. "Reels"
    number: int  # 1-based within the type
    title: str  # e.g. "Reels 3"
    stage: str = "writing"  # a StageDef.key of this item's stages
    stages: list[StageDef] | None = None  # this item's own stages (None = its type's, else the subfolder's)
    created_by: PydanticObjectId | None = None  # who added it (None on older items: only heads and admins can delete those)
    updated_by: PydanticObjectId | None = None
    updated_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    expected_date: str | None = None  # YYYY-MM-DD: when it should be delivered
    delivered_at: datetime | None = None  # when it reached its last stage
    versions: list[FinalVersion] = Field(default_factory=list)  # final files, oldest first


class DeliverablePlan(Document):
    """One subfolder's deliverables for one month (YYYY-MM)."""

    subfolder_id: PydanticObjectId
    month: str
    items: list[DeliverableItem] = Field(default_factory=list)

    class Settings:
        name = "deliverable_plans"
        indexes = [IndexModel([("subfolder_id", 1), ("month", 1)], unique=True)]
