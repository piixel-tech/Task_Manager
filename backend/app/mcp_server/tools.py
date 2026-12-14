"""The read-only tools (MCP_SPEC.md section 4). Each one asks the app's own endpoints (call.py) and keeps only the fields listed here,
so a new field added to the app never reaches an AI app by accident. Clients are served by the client portal's endpoints."""
from datetime import datetime, timedelta, timezone
from typing import Annotated, Literal

from beanie import PydanticObjectId
from pydantic import Field

from app.core.timeutil import as_utc, to_local_date, today_local, tz
from app.mcp_server.call import Refused, get, get_if_allowed, me
from app.mcp_server.shape import DEFAULT, Limit, Offset, a_date, a_range, answer, cut, name_of, page, pick
from app.services import richtext
from app.services.timer import logs_started_between

EVERYONE = ("admin", "employee", "client")
TEAM = ("admin", "employee")
ADMIN = ("admin",)
MOST_NESTED = 30  # the newest of a long history

TOOLS: list[tuple[tuple[str, ...], object]] = []  # (roles that get it, the function)


def tool(roles: tuple[str, ...]):
    def add(fn):
        TOOLS.append((roles, fn))
        return fn

    return add


Id = Annotated[str, Field(pattern=r"^[0-9a-f]{24}$")]
Month = Annotated[str, Field(pattern=r"^20\d\d-(0[1-9]|1[0-2])$", description="YYYY-MM")]
Day = Annotated[str, Field(description="YYYY-MM-DD")]
Search = Annotated[str, Field(max_length=100)]
LeaveStatus = Literal["pending", "approved", "rejected", "cancelled"]


def _client() -> bool:
    return me().role == "client"


def _plain(text: str | None, html: bool | None = True) -> str:
    return richtext.read(text or "")[0] if html else (text or "")


def _moment(value: str) -> datetime:
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


async def _projects() -> list[dict]:
    """The projects (with subfolders) this person can see: [{id, name, subfolders: [{id, name}]}]."""
    if _client():
        return await get("/portal/projects")
    return (await get("/sidebar/tree"))["projects"]


def _one(rows: list[dict], wanted: str | None) -> list[dict]:
    if wanted is None:
        return rows
    found = [r for r in rows if r["id"] == wanted]
    if not found:
        raise Refused(404, "Project not found")
    return found


async def _team_tasks(**filters) -> list[dict]:
    rows: list[dict] = []
    while True:
        chunk = await get("/tasks", **filters, limit=500, skip=len(rows))
        rows += chunk
        if len(chunk) < 500 or len(rows) >= 5000:
            return rows


async def _client_tasks(project_id: str | None) -> list[dict]:
    rows: list[dict] = []
    for p in _one(await _projects(), project_id):
        rows += [{**t, "project": {"id": p["id"], "name": p["name"]}} for t in await get(f"/portal/projects/{p['id']}/tasks")]
    return rows


def _team_card(t: dict) -> dict:
    return {
        "id": t["id"], "title": t["title"], "project": t["project_name"], "subfolder": t["subfolder_name"], "status": t["status"],
        "priority": t["priority"], "due_date": t.get("due_date"), "assigned_to": [name_of(a["user"]) for a in t.get("assignees", [])],
    }


def _client_card(t: dict) -> dict:
    return {
        "id": t["id"], "title": t["title"], "project": (t.get("project") or {}).get("name"), "subfolder": (t.get("subfolder") or {}).get("name"),
        "status": t["status"], "due_date": t.get("due_date"), "assigned_to": [name_of(a) for a in t.get("assignees", [])],
        "waiting_for_me": t.get("waiting_for_you"),
    }


def _round(r: dict) -> dict:
    return {
        "round": r["round"], "decision": r["decision"], "submitted_by": name_of(r.get("submitted_by")), "sent_to": name_of(r.get("approver")),
        "note": cut(_plain(r.get("note"), r.get("note_html")), 600),
        "reviewer_comments": cut(_plain(r.get("comments"), r.get("comments_html")), 600),
        "submitted_at": r.get("created_at"), "decided_by": name_of(r.get("decided_by")), "decided_at": r.get("decided_at"),
    }


def _client_approval(a: dict) -> dict:
    return {
        "id": a["id"], "title": a["title"], "status": a["status"], "project": (a.get("project") or {}).get("name"),
        "sent_by": name_of(a.get("submitted_by")), "asked_at": a.get("asked_at"), "approve_by": a.get("approve_by"), "version": a.get("version"),
        "waiting_for_me": a.get("can_answer"), "reason": cut(a.get("reason"), 600), "decided_at": a.get("decided_at"),
    }


def _tracker(project: str, sub: str, d: dict) -> dict:
    labels = d.get("stage_labels") or {}
    return {
        "project": project, "subfolder": sub, "month": d["month"], "total": d["total"], "done": d["done"], "progress_percent": d["progress"],
        "items": [
            {
                "type": i["type"], "number": i["number"], "title": i["title"], "stage": labels.get(i["stage"], i["stage"]),
                "delivered": i["delivered"], "expected_date": i.get("expected_date"),
            }
            for i in d["items"]
        ][:MOST_NESTED],
    }


def _leave(r: dict) -> dict:
    return {
        "id": r["id"], "person": name_of(r.get("user")), "type": r["type"], "start_date": r["start_date"], "end_date": r["end_date"],
        "duration": r.get("duration"), "reason": cut(r.get("reason"), 400), "status": r["status"], "reject_reason": r.get("reject_reason"),
        "requested_at": r["created_at"], "decided_at": r.get("decided_at"),
    }


# --- Everyone -----------------------------------------------------------------------------------
@tool(EVERYONE)
async def whoami() -> str:
    """Who I am in Task Manager: name, role, company, timezone and today's date."""
    user = await get("/auth/me")
    if user["role"] == "client":
        company = user.get("client_company")
    else:
        company = next((c["name"] for c in await get("/companies") if c["id"] == user.get("company_id")), None)
    return answer({"name": user["name"], "role": user["role"], "title": user.get("title"), "company": company, "today": today_local().isoformat()})


@tool(EVERYONE)
async def list_projects(limit: Limit = DEFAULT, offset: Offset = 0) -> str:
    """Projects I can see, each with the subfolders I can see."""
    rows = [{"id": p["id"], "name": p["name"], "subfolders": [pick(s, "id", "name") for s in p["subfolders"]]} for p in await _projects()]
    return answer(page(rows, limit, offset))


@tool(EVERYONE)
async def get_project(project_id: Id) -> str:
    """One project's overview: subfolders, task counts by status, progress and the team (name and role)."""
    if _client():
        o = await get(f"/portal/projects/{project_id}/overview")
        return answer({
            "project": pick(o["project"], "id", "name"),
            "counts": o["counts"],
            "completed_this_month": o["completed_this_month"],
            "waiting_for_my_approval": o["waiting_approvals"],
            "subfolders": [
                {**pick(s, "id", "name", "counts", "next_deadline"), "heads": [name_of(h) for h in s.get("heads", [])]}
                for s in o["subfolders"]
            ],
            "team": [{"name": t["name"], "role": "Head" if t["id"] in {h["id"] for s in o["subfolders"] for h in s["heads"]} else "Team"} for t in o["team"]],
        })
    p = await get(f"/projects/{project_id}")
    tasks = await _team_tasks(project_id=project_id)
    counts: dict[str, int] = {}
    for t in tasks:
        counts[t["overall_status"]] = counts.get(t["overall_status"], 0) + 1
    team: dict[str, str] = {}
    for s in p["subfolders"]:
        for person in s.get("members", []):
            team.setdefault(person["name"], "Member")
        for person in s.get("heads", []):
            team[person["name"]] = "Head"
    return answer({
        "project": pick(p, "id", "name", "description", "start_date"),
        "subfolders": [{**pick(s, "id", "name"), "heads": [h["name"] for h in s.get("heads", [])]} for s in p["subfolders"]],
        "task_counts": counts,
        "total_tasks": len(tasks),
        "progress_percent": round(100 * counts.get("approved", 0) / len(tasks)) if tasks else 0,
        "team": [{"name": n, "role": r} for n, r in sorted(team.items())],
    })


@tool(EVERYONE)
async def list_tasks(
    project_id: Id | None = None, subfolder_id: Id | None = None, status: str | None = None, assigned_to_me: bool = False,
    due_before: Day | None = None, due_after: Day | None = None, search: Search | None = None, limit: Limit = DEFAULT, offset: Offset = 0,
) -> str:
    """Tasks I can see. status: todo, in_progress, submitted, approved or changes_requested (a client: the status words their portal shows).
    due_before and due_after are inclusive; search looks in titles."""
    before, after = a_date(due_before, "due_before"), a_date(due_after, "due_after")
    if _client():
        rows = [] if assigned_to_me else await _client_tasks(project_id)
        if subfolder_id:
            rows = [t for t in rows if (t.get("subfolder") or {}).get("id") == subfolder_id]
        if status:
            rows = [t for t in rows if t["status"] == status]
        if search:
            rows = [t for t in rows if search.lower() in t["title"].lower()]
        card = _client_card
    else:
        rows = await _team_tasks(project_id=project_id, subfolder_id=subfolder_id, status=status, mine=assigned_to_me or None, q=search)
        card = _team_card
    if before:
        rows = [t for t in rows if t.get("due_date") and t["due_date"][:10] <= before.isoformat()]
    if after:
        rows = [t for t in rows if t.get("due_date") and t["due_date"][:10] >= after.isoformat()]
    return answer(page([card(t) for t in rows], limit, offset))


@tool(EVERYONE)
async def get_task(task_id: Id) -> str:
    """One task: its details, approval history and the comments I can see."""
    if _client():
        t = await get(f"/portal/tasks/{task_id}")
        return answer({
            **_client_card(t),
            "description": cut(_plain(t.get("description"), t.get("description_html")), 4000),
            "completed_at": t.get("completed_at"),
            "approvals": [_client_approval(a) for a in t.get("approvals", [])][:MOST_NESTED],
        })
    t = await get(f"/tasks/{task_id}")
    rounds = await get_if_allowed(f"/tasks/{task_id}/reviews") or []
    activity = await get_if_allowed(f"/tasks/{task_id}/activity") or {"items": []}
    comments = [a for a in activity["items"] if a["kind"] == "comment"]
    return answer({
        **_team_card(t),
        "start_date": t.get("start_date"),
        "given_by": name_of(t.get("created_by")),
        "description": cut(t.get("description_text"), 4000),
        "i_can_open_it": t["can_open"],
        "total_tracked_seconds": t["total_seconds"],
        "attachments": [f["name"] for f in t.get("assets", [])][:MOST_NESTED],
        "approval_history": [_round(r) for r in rounds][-MOST_NESTED:],
        "comments": [{"by": name_of(c.get("author")), "text": cut(c.get("text"), 600), "at": c["created_at"]} for c in comments][-MOST_NESTED:],
        "comment_count": len(comments),
    })


@tool(EVERYONE)
async def list_approvals(
    direction: Literal["waiting_for_me", "sent_by_me"] = "waiting_for_me",
    status: Literal["pending", "approved", "changes_requested", "rejected", "all"] = "pending",
    limit: Limit = DEFAULT, offset: Offset = 0,
) -> str:
    """Approvals waiting for me, or the ones I sent for approval."""
    mine = str(me().id)
    if _client():
        rows = [] if direction == "sent_by_me" else await get("/portal/approvals")
        if status != "all":
            rows = [a for a in rows if a["status"] == status and (status != "pending" or a.get("can_answer"))]
        return answer(page([_client_approval(a) for a in rows], limit, offset))

    wanted = None if status == "all" else status
    rows = []
    if direction == "waiting_for_me":
        for r in await get("/reviews", decision=None if wanted == "rejected" else wanted, limit=300):
            if (wanted is None or r["decision"] == wanted) and (wanted != "pending" or r["can_decide"]):
                rows.append({"kind": "task", "task_id": r["task_id"], "task": r["task_title"], "project": r["project_name"], **_round(r)})
        for item in await get("/chat/approvals", status="pending" if status == "pending" else "all"):
            a = item["approval"]
            if mine in (a.get("answerable_by") or []) and (wanted is None or a["status"] == wanted):
                rows.append({"kind": "chat", "question": cut(a["question"]), "chat": item["group_name"], "decision": a["status"], "asked_at": a["created_at"]})
    else:  # as the Reviews page does it: my tasks, then each one's rounds
        for t in [t for t in await _team_tasks(mine=True) if t["review_rounds"]][:60]:
            for r in await get_if_allowed(f"/tasks/{t['id']}/reviews") or []:
                if (r.get("submitted_by") or {}).get("id") == mine and (wanted is None or r["decision"] == wanted):
                    rows.append({"kind": "task", "task_id": t["id"], "task": t["title"], "project": t["project_name"], **_round(r)})
        rows.sort(key=lambda r: r["submitted_at"], reverse=True)
    return answer(page(rows, limit, offset))


@tool(EVERYONE)
async def list_deliverables(
    project_id: Id | None = None, subfolder_id: Id | None = None, month: Month | None = None, limit: Limit = DEFAULT, offset: Offset = 0
) -> str:
    """Deliverables with their stage progress, one entry per subfolder, for a month (this month if not given)."""
    month = month or today_local().strftime("%Y-%m")
    rows = []
    if _client():
        for row in await get("/portal/deliverables", month=month):
            if project_id in (None, row["project"]["id"]) and subfolder_id in (None, row["subfolder"]["id"]):
                rows.append(_tracker(row["project"]["name"], row["subfolder"]["name"], row["deliverables"]))
    else:
        for p in _one(await _projects(), project_id):
            for s in p["subfolders"]:
                if subfolder_id not in (None, s["id"]):
                    continue
                d = await get_if_allowed(f"/subfolders/{s['id']}/deliverables", month=month)
                if d and d["total"]:
                    rows.append(_tracker(p["name"], s["name"], d))
    return answer(page(rows, limit, offset))


@tool(EVERYONE)
async def list_requirements(
    project_id: Id | None = None, subfolder_id: Id | None = None, status: str | None = None, limit: Limit = DEFAULT, offset: Offset = 0
) -> str:
    """Requirements (what was asked for) across my projects, or filtered by project, subfolder or status."""
    rows = []
    for p in _one(await _projects(), project_id):
        found = await get_if_allowed(f"/projects/{p['id']}/requirements", subfolder_id=subfolder_id, status=status)
        for r in (found or {}).get("items", []):
            rows.append({
                "id": r["id"], "project": p["name"], "subfolder": (r.get("subfolder") or {}).get("name"), "title": r["title"],
                "details": cut(_plain(r.get("details"), r.get("details_html")), 400), "priority": r["priority"], "status": r["status"],
                "by": name_of(r.get("author")), "created_at": r["created_at"], "comments": r.get("comment_count"),
            })
    rows.sort(key=lambda r: r["created_at"], reverse=True)
    return answer(page(rows, limit, offset))


@tool(EVERYONE)
async def get_calendar(date_from: Day, date_to: Day, limit: Limit = DEFAULT, offset: Offset = 0) -> str:
    """My calendar between two dates (at most 92 days): meetings, due dates, holidays and, for the team, my day statuses."""
    start, end = a_range(date_from, date_to)
    span = {"from": start.isoformat(), "to": end.isoformat()}
    rows: list[dict] = []
    if _client():
        seen = set()
        for p in await _projects():
            for e in await get(f"/portal/projects/{p['id']}/calendar", **span):
                if (e["kind"], e["id"], e["date"]) not in seen:
                    seen.add((e["kind"], e["id"], e["date"]))
                    rows.append({"date": e["date"], "kind": e["kind"], "title": e["title"], "start": e.get("start"), "end": e.get("end"), "done": e.get("done")})
    else:
        user_id = str(me().id)
        for kind, path in (("meeting", "/bookings"), ("google_event", "/external-events")):
            for e in await get(path, host_user_id=user_id, **span):
                rows.append({"date": to_local_date(_moment(e["start"])).isoformat(), "kind": kind, "title": e["title"], "start": e["start"], "end": e["end"]})
        for s in await get(f"/daily-status/users/{user_id}", **span):
            rows.append({"date": s["date"], "kind": "my_status", "title": s["status"], "half": s.get("half")})
        for t in await _team_tasks(mine=True):
            due = (t.get("due_date") or "")[:10]
            if span["from"] <= due <= span["to"]:
                rows.append({"date": due, "kind": "task_due", "title": t["title"], "done": t["status"] == "approved"})
    company = None if me().company_id is None else str(me().company_id)
    for h in (await get("/workspace")).get("holidays", []):
        first, last = h["date"], h.get("end_date") or h["date"]
        companies = h.get("company_ids") or []
        if first <= span["to"] and last >= span["from"] and (_client() or not companies or company in companies):
            rows.append({"date": first, "kind": "holiday", "title": h["name"], "until": h.get("end_date")})
    rows.sort(key=lambda r: (r["date"], r.get("start") or ""))
    return answer(page(rows, limit, offset))


@tool(EVERYONE)
async def search_chats(
    text: Search = "", chat_id: Id | None = None, date_from: Day | None = None, date_to: Day | None = None,
    before_message_id: Id | None = None, limit: Limit = DEFAULT,
) -> str:
    """Search messages in the chats I am a member of, newest first. For older results pass before_message_id from the last answer."""
    a_date(date_from, "date_from")
    a_date(date_to, "date_to")
    found = await get("/chat/search", q=text, group_id=chat_id, date_from=date_from, date_to=date_to, before=before_message_id, limit=limit)
    items = [
        {
            "chat_id": h["group_id"], "chat": h["group_name"], "message_id": h["message"]["id"], "from": name_of(h["message"].get("sender")),
            "text": "(deleted)" if h["message"].get("deleted") else cut(h["message"].get("text") or h["message"].get("body"), 500),
            "type": h["message"]["type"], "at": h["message"]["created_at"],
        }
        for h in found["items"]
    ]
    return answer({"items": items, "next_before_message_id": items[-1]["message_id"] if found.get("has_more") and items else None})


@tool(EVERYONE)
async def list_unread(limit: Limit = DEFAULT, offset: Offset = 0) -> str:
    """My chats with unread messages, with the last message of each."""
    rows = []
    for g in await get("/chat/groups"):
        if g["unread_count"] > 0 or g.get("marked_unread"):
            last = g.get("last_message") or {}
            rows.append({
                "chat_id": g["id"], "chat": g["name"], "unread": g["unread_count"], "last_from": name_of(last.get("sender")),
                "last_message": cut(last.get("preview"), 200), "last_at": last.get("at"),
            })
    return answer(page(rows, limit, offset))


@tool(EVERYONE)
async def list_notifications(unread_only: bool = False, limit: Limit = DEFAULT, offset: Offset = 0) -> str:
    """My recent notifications, newest first."""
    found = await get("/notifications", unread_only=unread_only or None, limit=limit, skip=offset)
    items = [{**pick(n, "title", "type", "read", "created_at"), "body": cut(n.get("body"), 300)} for n in found["items"]]
    more = offset + len(items) < found["total"]
    return answer({"total": found["total"], "offset": offset, "next_offset": offset + len(items) if more else None, "items": items})


# --- Admin and employee -------------------------------------------------------------------------
async def _my_sessions(start, end) -> list[dict]:
    """My timer sessions that started between two local dates, only on tasks I can still open in the app."""
    lo = datetime.combine(start, datetime.min.time(), tzinfo=tz()).astimezone(timezone.utc)
    hi = datetime.combine(end + timedelta(days=1), datetime.min.time(), tzinfo=tz()).astimezone(timezone.utc)
    logs = await logs_started_between(PydanticObjectId(me().id), lo, hi)
    tasks: dict[str, dict | None] = {}
    now = datetime.now(timezone.utc)
    rows = []
    for log in sorted(logs, key=lambda e: as_utc(e.started_at), reverse=True):
        key = str(log.task_id)
        if key not in tasks:
            t = await get_if_allowed(f"/tasks/{key}")  # the app's own check: can I still see this task?
            tasks[key] = t if t and t["can_open"] else None
        task = tasks[key]
        if task is None:
            continue
        seconds = max(0, int((now - as_utc(log.started_at)).total_seconds())) if log.running else log.seconds
        rows.append({
            "date": to_local_date(log.started_at).isoformat(), "task_id": key, "task": task["title"], "project": task["project_name"],
            "started_at": as_utc(log.started_at).isoformat(), "ended_at": as_utc(log.ended_at).isoformat() if log.ended_at else None,
            "seconds": seconds, "running": log.running,
        })
    return rows


@tool(TEAM)
async def my_timer() -> str:
    """The task my timer is on and how much time I have tracked today."""
    state = await get("/timer/current")
    task = state.get("task")
    today = today_local()
    return answer({
        "state": state["state"],
        "task": pick(task, "id", "title") if task else None,
        "started_at": state.get("started_at"),
        "tracked_today_seconds": sum(r["seconds"] for r in await _my_sessions(today, today)),
    })


@tool(TEAM)
async def my_time_log(date_from: Day, date_to: Day, limit: Limit = DEFAULT, offset: Offset = 0) -> str:
    """My own timer sessions between two dates (at most 92 days), newest first, with the total."""
    rows = await _my_sessions(*a_range(date_from, date_to))
    return answer({"total_seconds": sum(r["seconds"] for r in rows), **page(rows, limit, offset)})


@tool(TEAM)
async def team_status_today(limit: Limit = DEFAULT, offset: Offset = 0) -> str:
    """Today's status (present, working from home, leave, half day) of the people I can see. No status means not set yet."""
    rows = [{**pick(r, "name", "title", "status", "half"), "note": cut(r.get("note"), 200) or None} for r in await get("/daily-status")]
    return answer({"date": today_local().isoformat(), **page(rows, limit, offset)})


@tool(TEAM)
async def my_leave(status: LeaveStatus | None = None, limit: Limit = DEFAULT, offset: Offset = 0) -> str:
    """My leave and work-from-home requests and what happened to them. (Admins do not file requests, so theirs is empty.)"""
    rows = await get_if_allowed("/leave-requests/mine", status=status, limit=200) or []
    return answer(page([_leave(r) for r in rows], limit, offset))


@tool(TEAM)
async def list_assets(project_id: Id, search: Search = "", limit: Limit = DEFAULT, offset: Offset = 0) -> str:
    """A project's Assets Dump items: name, type and link."""
    found = await get("/assets", project_id=project_id, q=search, limit=limit, skip=offset)
    items = [
        {
            "name": a["name"], "type": a["group"], "subfolder": a["subfolder_name"], "added_by": name_of(a.get("uploaded_by")), "added_at": a["created_at"],
            # Only a link a person pasted in. The app's own file addresses carry a pass to the file, so they are never given out.
            "link": a["url"] if a["source"] == "link" else None,
        }
        for a in found["items"]
    ]
    more = offset + len(items) < found["total"]
    return answer({"total": found["total"], "offset": offset, "next_offset": offset + len(items) if more else None, "items": items})


# --- Admin only ---------------------------------------------------------------------------------
@tool(ADMIN)
async def working_now(limit: Limit = DEFAULT, offset: Offset = 0) -> str:
    """Who is working on what right now (running timers)."""
    rows = [
        {"person": name_of(i["user"]), "task_id": i["task"]["id"], "task": i["task"]["title"], "project": i["task"]["project_name"], "since": i["started_at"]}
        for i in (await get("/timer/active"))["items"]
    ]
    return answer(page(rows, limit, offset))


@tool(ADMIN)
async def monthly_report_summary(person: Annotated[str, Field(min_length=1, max_length=100, description="Employee's name or id")], month: Month) -> str:
    """One employee's month, the same figures as the Monthly Report."""
    people = await get("/users/directory")
    wanted = person.strip().lower()
    found = (
        [p for p in people if p["id"] == wanted]
        or [p for p in people if p["name"].lower() == wanted]
        or [p for p in people if wanted in p["name"].lower()]
    )
    if len(found) != 1:
        raise Refused(404, "No one matches that name" if not found else "More than one person matches: " + ", ".join(p["name"] for p in found[:10]))
    r = await get(f"/reports/monthly/{found[0]['id']}", month=month)
    return answer({
        "person": r["person"]["name"], "month": r["month"], "state": r["state"], "summary": r["summary"],
        "attendance": pick(r["attendance"], "present", "wfh", "half_day", "leave", "absent", "late_count", "avg_login", "scheduled_days", "present_minutes"),
        "tasks": r["tasks"], "time": r["time"], "changes_requested": r["changes_requested"],
        "top_tasks": [pick(t, "task_id", "title", "seconds") for t in r["top_tasks"]],
    })


@tool(ADMIN)
async def team_attendance(date_from: Day, date_to: Day, limit: Limit = DEFAULT, offset: Offset = 0) -> str:
    """The team's attendance, one line per person per day, between two dates (at most 92 days)."""
    start, end = a_range(date_from, date_to)
    names = {p["id"]: p["name"] for p in await get("/users/directory")}
    records = await get("/daily-status/team", **{"from": start.isoformat(), "to": end.isoformat()})
    rows = [{"person": names.get(r["user_id"], "Former member"), **pick(r, "date", "status", "half", "late_minutes", "present_minutes")} for r in records]
    return answer(page(rows, limit, offset))


@tool(ADMIN)
async def pending_leave_requests(limit: Limit = DEFAULT, offset: Offset = 0) -> str:
    """Leave and work-from-home requests waiting for my decision."""
    return answer(page([_leave(r) for r in await get("/leave-requests", status="pending", limit=200)], limit, offset))
