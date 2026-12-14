from datetime import date, datetime
import re
from typing import Literal

from beanie import PydanticObjectId
from pydantic import BaseModel, Field, field_validator, model_validator

from app.models.deliverable import MAX_STAGES, MIN_STAGES
from app.schemas.file import FileOut
from app.schemas.project import UserBrief

MONTH_RE = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")
MAX_TYPES = 20
MAX_COUNT = 200


class CountsSet(BaseModel):
    counts: dict[str, int]  # {"Reels": 12, "Creatives": 8}

    @field_validator("counts")
    @classmethod
    def _counts(cls, v: dict[str, int]) -> dict[str, int]:
        if not v:
            raise ValueError("Give at least one type")
        if len(v) > MAX_TYPES:
            raise ValueError(f"At most {MAX_TYPES} types")
        clean: dict[str, int] = {}
        for name, n in v.items():
            name = " ".join(name.split())
            if not name or len(name) > 40:
                raise ValueError("Type names must be 1-40 characters")
            if name.lower() in {k.lower() for k in clean}:
                raise ValueError(f"Duplicate type: {name}")
            if not 0 <= n <= MAX_COUNT:
                raise ValueError(f"Counts must be between 0 and {MAX_COUNT}")
            clean[name] = n
        return clean


def clean_type_name(name: str) -> str:
    name = " ".join(name.split())
    if not name or len(name) > 40:
        raise ValueError("Type names must be 1-40 characters")
    return name


class ItemsAdd(BaseModel):
    """Add `count` more items to a type (new or existing); numbering carries on from the highest."""

    type: str
    count: int = Field(default=1, ge=1, le=MAX_COUNT)

    clean_type = field_validator("type")(clean_type_name)


class StageSet(BaseModel):
    stage: str


class DateSet(BaseModel):
    expected_date: str | None = None  # YYYY-MM-DD; null or "" clears it

    @field_validator("expected_date")
    @classmethod
    def _day(cls, v: str | None) -> str | None:
        if not v:
            return None
        if not re.match(r"^\d{4}-\d{2}-\d{2}$", v):
            raise ValueError("Use a date like 2026-11-30")
        date.fromisoformat(v)
        return v


class FinalFiles(BaseModel):
    file_ids: list[PydanticObjectId] = Field(min_length=1, max_length=20)
    note: str = Field(default="", max_length=500)


class FinalVersionOut(BaseModel):
    id: str
    number: int  # 1 = the first upload
    files: list[FileOut]
    note: str
    uploaded_by: UserBrief | None
    uploaded_at: datetime
    can_delete: bool = False  # heads and admins, or whoever uploaded it


class StageIn(BaseModel):
    """One stage in the new list. A `key` keeps an existing stage (a rename or a move); no key makes a new one."""

    key: str | None = None
    label: str

    @field_validator("label")
    @classmethod
    def _label(cls, v: str) -> str:
        v = " ".join(v.split())
        if not v or len(v) > 30:
            raise ValueError("Stage names must be 1-30 characters")
        return v


class StagesSet(BaseModel):
    """The whole list of stages, in order. Stages left out are deleted; items on them move to the stage before.

    `scope` says who gets the list: one item (`item_id`; it keeps its own copy, other items and the defaults are never touched), every
    item of a type in all months and the items added to it later (`type`), or, by default, the subfolder's default list (items that
    already hold their own copy keep it).
    """

    stages: list[StageIn]
    move_items: bool = False  # confirm that items sitting on deleted stages may be moved
    scope: Literal["subfolder", "type", "item"] = "subfolder"
    type: str | None = None
    item_id: str | None = None

    @model_validator(mode="after")
    def _scope(self) -> "StagesSet":
        if self.scope == "type" and not self.type:
            raise ValueError("Say which type")
        if self.scope == "item" and not self.item_id:
            raise ValueError("Say which item")
        return self

    @field_validator("stages")
    @classmethod
    def _stages(cls, v: list[StageIn]) -> list[StageIn]:
        if not MIN_STAGES <= len(v) <= MAX_STAGES:
            raise ValueError(f"Between {MIN_STAGES} and {MAX_STAGES} stages")
        names = [s.label.lower() for s in v]
        if len(set(names)) != len(names):
            raise ValueError("Two stages have the same name")
        return v


class StagesUsage(BaseModel):
    counts: dict[str, int]  # items on each stage key, across every month
    items: int = 0  # how many items the count covers


class StageOut(BaseModel):
    key: str
    label: str


class DeliverableItemOut(BaseModel):
    id: str
    type: str
    number: int
    title: str
    stage: str
    stages: list[StageOut] = []  # this item's stages in order (its own, its type's or the subfolder's)
    custom_stages: bool = False  # has stages of its own
    updated_by: UserBrief | None
    updated_at: datetime
    can_delete: bool = False  # heads and admins, or the member who added it
    expected_date: str | None = None
    delivered: bool = False  # on its last stage
    delivered_at: datetime | None = None
    versions: list[FinalVersionOut] = []  # newest first, the current files on top
    is_new: bool = False  # clients: delivered, or given new files, since their last visit


class TypeSummary(BaseModel):
    type: str
    total: int
    by_stage: dict[str, int]  # every stage present, zeros included
    done: int  # items that reached the last stage (posted)
    remaining: int  # total - done
    progress: int  # 0-100
    stages: list[StageOut] = []  # this type's stages
    custom_stages: bool = False  # the type has stages of its own


class DeliverablesOut(BaseModel):
    subfolder_id: PydanticObjectId
    month: str
    stages: list[str]  # keys, in order; the last one is the finish line
    stage_labels: dict[str, str] = {}  # key -> name
    total: int
    done: int
    remaining: int
    progress: int  # 0-100: average position of the items along the stages
    by_stage: dict[str, int]
    types: list[TypeSummary]
    items: list[DeliverableItemOut]
    can_set_counts: bool  # heads and admins
    can_set_stage: bool  # any member
    can_edit_stages: bool = False  # heads and admins: rename, add, delete and reorder the stages
