"""Team Attendance > Month: one summary per employee, and the PDF of everyone's month."""
import io
from datetime import date, timedelta

from beanie import PydanticObjectId
from pydantic import BaseModel
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.units import mm
from reportlab.platypus import BaseDocTemplate, Frame, PageTemplate, Paragraph, Spacer, Table, TableStyle

from app.core.timeutil import as_utc, today_local, tz
from app.models import Company, DailyStatus
from app.services import attendance as att
from app.services.monthly_report import _bounds, _hhmm, _schedule, clock12, month_of
from app.services.report_pdf import AMBER, BLUE, GREEN, HEAD, INK, LINE, MUTED, P, RED, SOFT, make_canvas, month_name, plain, safe


class DaySummary(BaseModel):
    status: str
    login_time: str | None = None  # HH:MM
    late_minutes: int | None = None  # positive late, negative early, against the workspace start time


class PersonSummary(BaseModel):
    user_id: PydanticObjectId
    name: str
    company: str = ""
    working_days: int = 0  # working days of the month up to today (weekly offs and holidays taken out)
    present: int = 0
    wfh: int = 0
    half_day: int = 0
    leave: int = 0
    absent: int = 0
    late_count: int = 0
    avg_login: str | None = None  # HH:MM, over the days they were in (present, WFH, half day)
    days: dict[str, DaySummary] = {}


class MonthSummary(BaseModel):
    month: str
    work_start: str
    people: list[PersonSummary]


async def month_summary(month: str) -> MonthSummary:
    first, last, _, _ = _bounds(month)
    await att.fill_absent(first, last)
    start = await att.work_start()
    people = await att.employees()
    records = await DailyStatus.find({"user_id": {"$in": [u.id for u in people]}, "date": {"$gte": first.isoformat(), "$lte": last.isoformat()}}).to_list()
    by_user: dict[PydanticObjectId, list[DailyStatus]] = {}
    for r in records:
        by_user.setdefault(r.user_id, []).append(r)
    companies = {c.id: c.name for c in await Company.find_all().to_list()}
    today = today_local()
    out: list[PersonSummary] = []
    for u in people:
        row = PersonSummary(user_id=u.id, name=u.name, company=companies.get(u.company_id, ""))
        row.working_days, _ = await _schedule(u, first, last, today)
        minutes: list[int] = []
        for r in sorted(by_user.get(u.id, []), key=lambda r: r.date):
            login = None if r.status in ("absent", "leave") else as_utc(r.first_set_at or r.set_at)
            late = att.late_by(r.status, login, start)
            setattr(row, r.status, getattr(row, r.status) + 1)
            if late is not None and late > 0:
                row.late_count += 1
            if login is not None and r.status in att.WORKED:
                minutes.append(att.login_minutes(login))
            row.days[r.date] = DaySummary(
                status=r.status, late_minutes=late,
                login_time=login.astimezone(tz()).strftime("%H:%M") if login is not None else None,
            )
        row.avg_login = _hhmm(sum(minutes) / len(minutes)) if minutes else None
        out.append(row)
    return MonthSummary(month=month, work_start=start, people=out)


CODE = {"present": ("P", GREEN), "wfh": ("W", BLUE), "half_day": ("H", AMBER), "leave": ("L", RED), "absent": ("A", RED)}


def render_month_pdf(summary: MonthSummary, brand: str = "Task Manager") -> bytes:
    y, m = int(summary.month[:4]), int(summary.month[5:])
    n_days = (date(y + (m == 12), m % 12 + 1, 1) - timedelta(days=1)).day
    buf = io.BytesIO()
    page_w, page_h = landscape(A4)
    margin, bottom = 10 * mm, 16 * mm
    width = page_w - 2 * margin
    doc = BaseDocTemplate(buf, pagesize=landscape(A4), leftMargin=margin, rightMargin=margin, topMargin=margin, bottomMargin=bottom, title=f"Team attendance {summary.month}", author=brand)
    doc.addPageTemplates([PageTemplate(id="p", frames=[Frame(margin, bottom, width, page_h - margin - bottom, leftPadding=0, rightPadding=0, topPadding=0, bottomPadding=0)])])

    tail = ["Work", "Pres", "WFH", "Half", "Leave", "Abs", "Late"]
    name_w, tail_w = 34 * mm, [9 * mm, 9 * mm, 9 * mm, 9 * mm, 10 * mm, 9 * mm, 9 * mm]
    day_w = (width - name_w - sum(tail_w)) / n_days
    head = [P("Member", 7, True, INK)] + [P(str(d), 6.5, True, INK, align=1) for d in range(1, n_days + 1)] + [P(t, 6.5, True, INK, align=1) for t in tail]
    data = [head]
    style = [
        ("BACKGROUND", (0, 0), (-1, 0), HEAD), ("BOX", (0, 0), (-1, -1), 0.5, LINE), ("LINEBELOW", (0, 0), (-1, -1), 0.3, LINE),
        ("TOPPADDING", (0, 0), (-1, -1), 2.5), ("BOTTOMPADDING", (0, 0), (-1, -1), 2.5), ("LEFTPADDING", (0, 0), (-1, -1), 1.5), ("RIGHTPADDING", (0, 0), (-1, -1), 1.5),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"), ("LINEBEFORE", (n_days + 1, 0), (n_days + 1, -1), 0.8, MUTED),
    ]
    for i, p in enumerate(summary.people, start=1):
        cells = [P(safe(p.name), 7.5, True)]
        for d in range(1, n_days + 1):
            rec = p.days.get(f"{summary.month}-{d:02d}")
            if rec is None:
                cells.append(P('<font color="#B5B2C0">·</font>', 7, align=1))
            else:
                code, color = CODE[rec.status]
                cells.append(P(f'<font color="{color.hexval().replace("0x", "#")}"><b>{code}</b></font>', 7, align=1))
        late = f'<font color="{RED.hexval().replace("0x", "#")}"><b>{p.late_count}</b></font>' if p.late_count else "0"
        cells += [P(str(v), 7.5, align=1) for v in (p.working_days, p.present, p.wfh, p.half_day, p.leave)]
        cells += [P(f'<font color="{RED.hexval().replace("0x", "#")}"><b>{p.absent}</b></font>' if p.absent else "0", 7.5, align=1), P(late, 7.5, align=1)]
        data.append(cells)
        if i % 2 == 0:
            style.append(("BACKGROUND", (0, i), (-1, i), SOFT))
    table = Table(data, colWidths=[name_w] + [day_w] * n_days + tail_w, repeatRows=1)
    table.setStyle(TableStyle(style))

    story = [
        P("TEAM ATTENDANCE", 7.5, True, MUTED),
        P(safe(month_name(summary.month)), 20, True, leading=24),
        Spacer(1, 3),
        P(safe(f"Start time {clock12(summary.work_start)} · Late = login after the start time"), 8, color=MUTED),
        Spacer(1, 8),
        table,
        Spacer(1, 8),
        P("P present · W work from home · H half day · L leave · A absent · · no status (weekly off, holiday, or not yet)", 7.5, color=MUTED),
    ]
    today = today_local()
    doc.build(story, canvasmaker=make_canvas(f"{brand} · Team attendance", f"{month_name(summary.month)} · generated {today.day} {today:%b %Y}"))
    return buf.getvalue()
