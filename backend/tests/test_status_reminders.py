from datetime import date, datetime, time, timedelta

from app.core.timeutil import tz
from app.models import DailyStatus, EmailLog, LeaveRequest, Notification, Workspace
from app.models.status_reminder import StatusReminderSent
from app.services import email as mail
from app.services import status_reminders as sr
from tests.test_tasks import team  # noqa: F401  (team is a fixture)

DAY = date(2026, 12, 2)  # a Wednesday


def at(h: int, m: int = 0, day: date = DAY) -> datetime:
    return datetime.combine(day, time(h, m), tzinfo=tz())


async def start_at(value: str, **extra):
    ws = await Workspace.find_one() or await Workspace().insert()
    ws.work_start, ws.weekly_off, ws.holidays = value, extra.get("weekly_off", [6]), extra.get("holidays", [])
    await ws.save()
    return ws


async def sent_to(who) -> list[str]:
    await mail.wait_for_pending()
    return sorted(e.subject for e in await EmailLog.find({"to": who.user.email, "type": "status_reminder"}).to_list())


def test_times_follow_the_start_time_never_a_fixed_hour():
    ws10, ws930 = Workspace(work_start="10:00"), Workspace(work_start="09:30")
    assert [d.strftime("%H:%M") for d in sr.due_times(sr.work_start(ws10), DAY)] == ["10:15", "11:00", "12:00"]
    assert [d.strftime("%H:%M") for d in sr.due_times(sr.work_start(ws930), DAY)] == ["09:45", "10:30", "11:30"]
    assert sr.current_step(ws10, at(10, 14)) is None and sr.current_step(ws10, at(10, 15)) == 1
    assert sr.current_step(ws10, at(11, 0)) == 2 and sr.current_step(ws10, at(12, 5)) == 3
    assert sr.current_step(ws10, at(12, 21)) is None  # too late: skipped, not sent as a surprise
    assert sr.current_step(ws930, at(10, 15)) is None  # the old 10:15 slot is gone once the start moves


async def test_three_reminders_only_while_no_status_and_never_twice(client, team):
    await start_at("10:00")
    assert await sr.run_status_reminders(at(10, 14)) == 0
    assert await sr.run_status_reminders(at(10, 15)) >= 1
    assert await sr.run_status_reminders(at(10, 16)) == 0  # same step, same day: no duplicate
    assert await sent_to(team.mia) == ["Good morning, set your status for today"]
    note = await Notification.find({"user_id": team.mia.user.id, "type": "status_reminder"}).first_or_none()
    assert note and note.link == "/app/dashboard?status=open"

    await sr.run_status_reminders(at(11, 0))
    assert "You haven't set your status yet" in await sent_to(team.mia)

    # setting any status stops the rest
    await DailyStatus(user_id=team.mia.user.id, date=DAY.isoformat(), status="present", first_set_at=at(11, 30)).insert()
    await sr.run_status_reminders(at(12, 0))
    assert len(await sent_to(team.mia)) == 2
    assert "Last reminder: you're marked Absent until you set your status" in await sent_to(team.max)  # still no status: gets #3
    assert await StatusReminderSent.find({"user_id": team.mia.user.id}).count() == 2


async def test_admins_clients_and_the_systems_own_absent_rules(client, team):
    await start_at("10:00")
    await DailyStatus(user_id=team.max.user.id, date=DAY.isoformat(), status="absent").insert()  # the midnight default: not an answer
    await sr.run_status_reminders(at(10, 15))
    assert await sent_to(team.admin) == [] and await sent_to(team.cleo) == []
    assert len(await sent_to(team.max)) == 1 and len(await sent_to(team.hana)) == 1  # a head is an employee


async def test_off_days_and_approved_leave_are_skipped(client, team):
    from app.models.workspace import Holiday

    await start_at("10:00", weekly_off=[2])  # Wednesday is the weekly off
    assert await sr.run_status_reminders(at(10, 15)) == 0
    await start_at("10:00", holidays=[Holiday(id="h", date=DAY.isoformat(), name="Fest")])
    assert await sr.run_status_reminders(at(10, 15)) == 0
    await start_at("10:00")
    await LeaveRequest(
        user_id=team.mia.user.id, company_id=team.mia.user.company_id, type="leave", start_date=DAY.isoformat(), end_date=DAY.isoformat(),
        reason="x", admin_id=team.admin.user.id, status="approved",
    ).insert()
    await sr.run_status_reminders(at(10, 15))
    assert await sent_to(team.mia) == [] and len(await sent_to(team.max)) == 1
