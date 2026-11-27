import logging
from datetime import datetime

from apscheduler.schedulers.asyncio import AsyncIOScheduler
from apscheduler.triggers.cron import CronTrigger
from apscheduler.triggers.interval import IntervalTrigger

from app.core.config import settings
from app.core.timeutil import tz
from app.integrations.runner import run_integration_sync
from app.services.attendance import fill_yesterday
from app.services.alerts import run_digest, run_late_timers, run_meeting_reminders, run_snoozed
from app.services.approvals import run_approval_reminders
from app.services.celebrations import run_celebration_notifications
from app.services.daily_summary import run_daily_summary
from app.services.monthly_report import finalize_previous_month
from app.services.reminders import run_reminders
from app.services.scheduled import run_scheduled_sends
from app.services.status_reminders import run_status_reminders
from app.services.trash import purge_expired

log = logging.getLogger(__name__)
scheduler = AsyncIOScheduler(timezone=settings.TIMEZONE)
# 9:30 AM India time. The zone is explicit: a trigger object does not inherit the scheduler's, it would use the server's (UTC on Render).
DAILY_SUMMARY_TRIGGER = CronTrigger(hour=9, minute=30, timezone="Asia/Kolkata")


async def _reminder_job() -> None:
    try:
        sent = await run_reminders()
        log.info("Task reminders sent: %s", sent)
    except Exception:  # a failed run must not kill the scheduler
        log.exception("Task reminder job failed")


async def _safely(name: str, job) -> None:
    try:
        n = await job()
        if n:
            log.info("%s: %s", name, n)
    except Exception:
        log.exception("%s failed", name)


async def _digest_job() -> None:
    await _safely("Daily digest", run_digest)


async def _daily_summary_job() -> None:
    await _safely("Morning summary emails", run_daily_summary)


async def _celebrations_job() -> None:
    await _safely("Celebration notifications", run_celebration_notifications)


async def _absent_job() -> None:
    await _safely("Absent marked", fill_yesterday)


async def _month_end_job() -> None:
    await _safely("Monthly reports finalized", finalize_previous_month)


async def _minute_job() -> None:
    # Snoozed notifications coming back, meetings starting within 10 minutes, timers left on after 8 PM.
    await _safely("Snoozed notifications", run_snoozed)
    await _safely("Meeting reminders", run_meeting_reminders)
    await _safely("Late timers", run_late_timers)
    await _safely("Status reminders", run_status_reminders)


async def _approval_reminder_job() -> None:
    try:
        sent = await run_approval_reminders()
        if sent:
            log.info("Approval reminders sent: %s", sent)
    except Exception:
        log.exception("Approval reminder job failed")


async def _scheduled_send_job() -> None:
    try:
        sent = await run_scheduled_sends()
        if sent:
            log.info("Scheduled messages sent: %s", sent)
    except Exception:
        log.exception("Scheduled message job failed")


async def _integration_sync_job() -> None:
    try:
        n = await run_integration_sync()
        if n:
            log.info("Connected apps synced: %s", n)
    except Exception:
        log.exception("Connected apps sync failed")


async def _trash_job() -> None:
    try:
        purged = await purge_expired()
        if purged:
            log.info("Trash items purged: %s", purged)
    except Exception:
        log.exception("Trash purge failed")


def start_scheduler() -> None:
    if not settings.SCHEDULER_ENABLED or scheduler.running:
        return
    scheduler.add_job(
        _reminder_job,
        CronTrigger(hour=settings.REMINDER_HOUR, minute=0),
        id="task_reminders",
        replace_existing=True,
        coalesce=True,
        misfire_grace_time=3600,
    )
    # Checked often, but each approval is only due once every 24 hours.
    scheduler.add_job(
        _approval_reminder_job,
        IntervalTrigger(minutes=10),
        id="approval_reminders",
        replace_existing=True,
        coalesce=True,
        max_instances=1,
    )
    scheduler.add_job(
        _digest_job, CronTrigger(hour=9, minute=30), id="daily_digest", replace_existing=True, coalesce=True, misfire_grace_time=3600
    )
    # 9:30 IST (TIMEZONE): the morning summary email. A restart up to 3 hours late still sends it; each person gets at most one a day.
    scheduler.add_job(
        _daily_summary_job, DAILY_SUMMARY_TRIGGER, id="daily_summary_email", replace_existing=True, coalesce=True, misfire_grace_time=3 * 3600
    )
    # Just after midnight: yesterday's working days nobody set a status on become Absent (a missed run is made up on the next read).
    scheduler.add_job(
        _absent_job, CronTrigger(hour=0, minute=5), id="mark_absent", replace_existing=True, coalesce=True, misfire_grace_time=6 * 3600
    )
    # On the 1st, last month's reports are frozen. A later request makes any that were missed (server down), once.
    scheduler.add_job(
        _month_end_job, CronTrigger(day=1, hour=0, minute=30), id="monthly_reports", replace_existing=True, coalesce=True, misfire_grace_time=6 * 3600
    )
    # From 8 AM each day (and for anything added later that day); every item is only sent once.
    scheduler.add_job(
        _celebrations_job, IntervalTrigger(minutes=10), id="celebrations", replace_existing=True, coalesce=True, max_instances=1
    )
    scheduler.add_job(
        _minute_job, IntervalTrigger(minutes=1), id="alerts_minute", replace_existing=True, coalesce=True, max_instances=1
    )
    scheduler.add_job(
        _trash_job,
        CronTrigger(hour=3, minute=30),
        id="trash_purge",
        replace_existing=True,
        coalesce=True,
        misfire_grace_time=3600,
    )
    scheduler.add_job(
        _scheduled_send_job,
        IntervalTrigger(seconds=30),
        id="scheduled_messages",
        replace_existing=True,
        coalesce=True,
        max_instances=1,
    )
    scheduler.add_job(
        _integration_sync_job,
        IntervalTrigger(minutes=max(1, settings.GOOGLE_SYNC_MINUTES)),
        id="integrations_sync",
        replace_existing=True,
        coalesce=True,
        max_instances=1,
    )
    scheduler.start()
    # Catch-up if the server was down at the usual time. Safe to repeat: reminders are once per task per day.
    if datetime.now(tz()).hour >= settings.REMINDER_HOUR:
        scheduler.add_job(_reminder_job, id="task_reminders_startup", replace_existing=True)


def stop_scheduler() -> None:
    if scheduler.running:
        scheduler.shutdown(wait=False)
