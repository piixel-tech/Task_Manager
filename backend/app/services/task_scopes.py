"""The Tasks page views (My tasks, Assigned to me, ...) as database queries, so lists, counts, search and filters all agree.

For the signed-in person `me`:
- created:  tasks I made for myself.
- assigned: tasks someone else gave me.
- by_me:    tasks I gave to someone else (heads handing work to members included).
- review:   tasks waiting for review that involve me: I submitted them, or I am the picked reviewer.
- all:      everything above. An admin sees every task of everyone.
- mine:     (admin's page) every task on my own plate, whoever gave it to me.
- team:     (admin only) the tasks of everyone else: assigned to anyone but me.
"""
import re
from datetime import date, timedelta
from typing import Literal

from beanie import PydanticObjectId

from app.core.timeutil import today_local
from app.models import Task, TaskReview, User

Scope = Literal["created", "assigned", "by_me", "review", "all", "mine", "team"]
SCOPES: tuple[str, ...] = ("created", "assigned", "by_me", "review", "all", "mine", "team")
Due = Literal["overdue", "today", "week", "none"]
OPEN = ["todo", "in_progress", "changes_requested"]


async def _review_task_ids(user: User) -> list[PydanticObjectId]:
    rounds = await TaskReview.find({"decision": "pending", "$or": [{"approver_id": user.id}, {"submitted_by": user.id}]}).to_list()
    return [r.task_id for r in rounds]


async def scope_query(user: User, scope: str, review_ids: list[PydanticObjectId] | None = None) -> dict:
    me = user.id
    if scope == "created":
        return {"created_by": me, "assignee_id": me}
    if scope == "assigned":
        return {"assignee_id": me, "created_by": {"$ne": me}}
    if scope == "by_me":
        return {"created_by": me, "assignee_id": {"$ne": me}}
    if scope == "mine":
        return {"assignee_id": me}
    if scope == "team":
        return {"assignee_id": {"$ne": me}} if user.role == "admin" else {"_id": {"$in": []}}  # only an admin has a team view
    ids = review_ids if review_ids is not None else await _review_task_ids(user)
    if scope == "review":
        return {"_id": {"$in": ids}, "status": "submitted"}
    if user.role == "admin":
        return {}
    return {"$or": [{"created_by": me}, {"assignee_id": me}, {"_id": {"$in": ids}, "status": "submitted"}]}


def due_query(due: str, today: date | None = None) -> dict:
    today = today or today_local()
    start = today - timedelta(days=today.weekday())  # the week runs Monday to Sunday
    if due == "overdue":
        return {"status": {"$in": OPEN}, "due_date": {"$nin": [None, ""], "$lt": today.isoformat()}}
    if due == "today":
        return {"due_date": today.isoformat()}
    if due == "week":
        return {"due_date": {"$gte": start.isoformat(), "$lte": (start + timedelta(days=6)).isoformat()}}
    return {"$or": [{"due_date": None}, {"due_date": ""}]}  # none


def search_query(q: str) -> dict:
    return {"title": {"$regex": re.escape(q.strip()), "$options": "i"}}


def bucket(status: str, due_date: str | None, today: str) -> str | None:
    """Which of the four counted groups a task is in (the groups of the list): None for a completed task."""
    if status == "approved":
        return None
    if status in ("submitted", "changes_requested"):
        return "pending"
    if due_date and due_date < today:
        return "overdue"
    return "in_progress" if status == "in_progress" else "upcoming"


async def counts(user: User) -> dict[str, dict[str, int]]:
    """Per view: pending, upcoming, in_progress, overdue, and `total` (their sum; completed tasks are not counted)."""
    today = today_local().isoformat()
    ids = await _review_task_ids(user)
    coll = Task.get_motor_collection()
    out: dict[str, dict[str, int]] = {}
    for scope in SCOPES:
        row = {"pending": 0, "upcoming": 0, "in_progress": 0, "overdue": 0}
        async for t in coll.find(await scope_query(user, scope, ids), {"status": 1, "due_date": 1}):
            b = bucket(t["status"], t.get("due_date"), today)
            if b:
                row[b] += 1
        out[scope] = {**row, "total": sum(row.values())}
    return out
