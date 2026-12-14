import { AnimatePresence, motion } from 'motion/react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  addMinutes,
  addMonths,
  eachDayOfInterval,
  addDays,
  endOfMonth,
  endOfWeek,
  format,
  isBefore,
  isSameDay,
  isSameMonth,
  parseISO,
  startOfDay,
  startOfMonth,
  startOfWeek
} from 'date-fns';
import { ArrowDown, CalendarDays, CalendarPlus, ChevronLeft, ChevronRight, Clock, Pencil, Trash2 } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { Avatar } from '../../../components/ui/Avatar';
import { Input, Textarea } from '../../../components/ui/Input';
import { Select } from '../../../components/ui/Select';
import { StatusChip } from '../../../components/ui/StatusChip';
import { PageHeader } from '../../../components/ui/PageHeader';
import { useAuthStore } from '../../../store/authStore';
import { useDailyStatusStore } from '../../../store/useDailyStatusStore';
import { useWorkspaceStore } from '../../../store/useWorkspaceStore';
import { dayOffOn, type DayOff } from '../../workspace/dayOff';
import { clock12, halfTimes, hoursOr } from '../../workspace/halfDay';
import { dayHoursOn, rangesOf, useWorkingHours } from '../../workspace/workingHours';
import { UpcomingHolidays } from '../../workspace/UpcomingHolidays';
import { useConfirm } from '../../../hooks/useConfirm';
import { socket } from '../../../services/socket';
import { bookingApi, statusApi, type Booking, type StatusEntry } from '../../../services/http/calendarApi';
import { externalEventApi, type ExternalEvent } from '../../../services/http/integrationApi';
import { statusMeta } from '../../status/statusMeta';
import { EditDayModal, EditedTag, statusLabel } from '../../status/components/EditDayModal';
import { MonthStatusBoard } from '../components/MonthStatusBoard';
import { MiniMonth, type MiniDay } from '../components/MiniMonth';
import { DayTimeline } from '../components/DayTimeline';
import type { AgendaItem } from '../agenda';
import { MeetLink } from '../../google/MeetButtons';
import { Modal } from '../../../components/ui/Modal';
import { BookingConfirmedModal } from '../components/BookingConfirmedModal';
import { BookingAnswer, BookingResponses } from '../components/BookingAnswer';
import { EmailInvite, guestPayload, MemberSelect, type GuestPerson } from '../components/GuestFields';
import { directoryApi } from '../../../services/http/directoryApi';
import { KIND_META, type DayKind } from '../dayStatusMeta';

const STEP_MINUTES = 30;

/** The four kinds of start time in the slot picker, with the small legend under it. Past, mine and booked can't be clicked. */
type SlotKind = 'past' | 'booked' | 'mine' | 'available';
const SLOT_KINDS: Record<SlotKind, { label: string; className: string }> = {
  past: { label: 'Past', className: 'cursor-not-allowed border-transparent bg-[var(--tm-bg-sunken)] text-[var(--tm-ink-muted)] opacity-50' },
  booked: { label: 'Booked by others', className: 'cursor-not-allowed border-transparent bg-[var(--tm-warning-bg)] text-[var(--tm-warning)] line-through' },
  mine: { label: 'My bookings', className: 'cursor-not-allowed border-[var(--tm-primary)] bg-[var(--tm-primary-soft)] text-[var(--tm-primary-dark)]' },
  available: { label: 'Available', className: 'border-[var(--tm-border)] bg-[var(--tm-card)] text-[var(--tm-ink)] hover:border-[var(--tm-solid)]' }
};
const DURATIONS = [30, 60, 90, 120];

/** Soft tints for booking rows, from the status/accent tokens so dark mode follows. */
const PASTELS = [
  'color-mix(in srgb, var(--tm-primary-light) 38%, var(--tm-card))',
  'var(--tm-info-bg)',
  'var(--tm-warning-bg)',
  'var(--tm-success-bg)'
];

/** The mini month's legend: the four statuses and holidays, in fixed colours. */
const MINI_LEGEND: DayKind[] = ['present', 'wfh', 'half_day', 'leave', 'holiday'];

const ymd = (d: Date) => format(d, 'yyyy-MM-dd');

/** Soft pastel circle behind a date for a daily status, from the fixed status colours so every palette and dark mode follows. */
const statusTint = (kind: DayKind): React.CSSProperties => ({
  background: `color-mix(in srgb, var(--st-${kind}) 32%, var(--tm-card))`,
  color: `color-mix(in srgb, var(--st-${kind}) 80%, var(--tm-ink))`
});

/** Someone's calendar: daily status, bookings, and free slots anyone on the team can book. */
export const CalendarPage: React.FC = () => {
  const navigate = useNavigate();
  const params = useParams<{ userId?: string }>();
  const me = useAuthStore((s) => s.user);
  const confirm = useConfirm();
  const { overview, overviewLoaded, loadOverview } = useDailyStatusStore();

  const hostId = params.userId ?? me?.id ?? '';
  const isOwn = hostId === me?.id;
  // Meeting a client: picked under "Clients", the time is booked on my own calendar with them as a guest.
  const [search] = useSearchParams();
  const [clients, setClients] = useState<{ id: string; name: string; avatar_url: string | null }[]>([]);
  const client = isOwn ? clients.find((c) => c.id === search.get('client')) : undefined;
  useEffect(() => {
    if (!me || me.role === 'client') return;
    directoryApi
      .team({ includeClients: true })
      .then((rows) => setClients(rows.filter((r) => r.role === 'client')))
      .catch(() => {});
  }, [me?.id, me?.role]); // eslint-disable-line react-hooks/exhaustive-deps
  const prefix = me?.role === 'admin' ? '/admin' : '/app';

  const [month, setMonth] = useState(() => startOfMonth(new Date()));
  const [selected, setSelected] = useState(() => startOfDay(new Date()));
  const [statuses, setStatuses] = useState<StatusEntry[]>([]);
  const [team, setTeam] = useState<StatusEntry[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [external, setExternal] = useState<ExternalEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Booking form
  const [slotStart, setSlotStart] = useState<Date | null>(null);
  /** The booking that was just saved: shows the confirmation popup. */
  const [confirmed, setConfirmed] = useState<Booking | null>(null);
  const [duration, setDuration] = useState(60);
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const [emails, setEmails] = useState<string[]>([]);
  const slotsRef = useRef<HTMLDivElement>(null);
  const location = useLocation();
  const scrolledToHash = useRef(false);
  const [team2, setTeam2] = useState<GuestPerson[] | null>(null);
  const [teamError, setTeamError] = useState<string | null>(null);
  const [scrolled, setScrolled] = useState(false);
  const [monthOpen, setMonthOpen] = useState(false); // phones: the month grid is hidden until asked for
  /** Mini month: a legend chip filters the grid to just those days. */
  const [legendFilter, setLegendFilter] = useState<DayKind | null>(null);
  /** Someone else's calendar: the "Book a slot" section flashes briefly after "Book meeting" or a day click scrolls to it. */
  const [flash, setFlash] = useState(false);
  const flashTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const gridDays = useMemo(
    () =>
      eachDayOfInterval({
        start: startOfWeek(startOfMonth(month), { weekStartsOn: 1 }),
        end: endOfWeek(endOfMonth(month), { weekStartsOn: 1 })
      }),
    [month]
  );

  useEffect(() => {
    if (!overviewLoaded) loadOverview();
  }, [overviewLoaded, loadOverview]);

  const people = useMemo(() => new Map(overview.map((r) => [r.user_id, r])), [overview]);
  const host = people.get(hostId) ?? (isOwn && me ? { name: me.name, avatar_url: me.avatarUrl ?? null } : undefined);

  const load = useCallback(async () => {
    if (!hostId) return;
    const from = ymd(gridDays[0]);
    const to = ymd(gridDays[gridDays.length - 1]);
    try {
      const [s, b, x, t] = await Promise.all([
        statusApi.range(hostId, from, to),
        bookingApi.list(hostId, from, to),
        // Connected calendars (Google) are optional: the calendar still works if they can't be loaded.
        externalEventApi.list(hostId, from, to).catch(() => [] as ExternalEvent[]),
        // The team view and day popover are extras: the calendar still works without them.
        statusApi.team(from, to).catch(() => [] as StatusEntry[])
      ]);
      setStatuses(s);
      setTeam(t);
      setBookings(b);
      setExternal(x);
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not load this calendar');
    } finally {
      setLoading(false);
    }
  }, [hostId, gridDays]);

  useEffect(() => {
    setLoading(true);
    load();
  }, [load]);

  // Someone's status changed: refresh this month.
  useEffect(() => socket.on('daily_status', () => load()), [load]);
  // A background sync pulled in new Google events.
  useEffect(() => socket.on('calendar_sync', () => load()), [load]);

  // Reset the booking form when the day or person changes.
  useEffect(() => {
    setSlotStart(null);
    setTitle('');
    setNote('');
    setMemberIds([]);
    setEmails([]);
  }, [selected, hostId]);

  const statusByDate = useMemo(() => new Map(statuses.map((s) => [s.date, s.status])), [statuses]);
  const dayBookings = useMemo(
    () =>
      bookings
        .filter((b) => isSameDay(parseISO(b.start), selected))
        .sort((a, b) => a.start.localeCompare(b.start)),
    [bookings, selected]
  );

  /** Connected-calendar events touching a day (all-day events end at midnight, exclusive). */
  const externalOn = useCallback(
    (day: Date) => external.filter((e) => parseISO(e.start) < addMinutes(startOfDay(day), 24 * 60) && parseISO(e.end) > startOfDay(day)),
    [external]
  );
  const dayExternal = useMemo(() => externalOn(selected), [externalOn, selected]);

  const selectedStatus = statusByDate.get(ymd(selected));
  const selectedEntry = statuses.find((s) => s.date === ymd(selected));
  const [editingDay, setEditingDay] = useState(false);
  const [zoomed, setZoomed] = useState(false); // the selected day, opened as a timeline
  const isPastDay = isBefore(selected, startOfDay(new Date()));
  const onLeave = selectedStatus === 'leave';
  // Holidays and weekly offs (workspace settings) are shown as a band on the day; booking stays open.
  const workspace = useWorkspaceStore((s) => s.workspace);
  useEffect(() => {
    if (!workspace) void useWorkspaceStore.getState().load();
  }, [workspace]);
  const hostCompany = people.get(hostId)?.company_id ?? (isOwn ? me?.companyId : null) ?? null;
  // Their own working hours (Settings > Calendar hours) decide their days off and the times offered.
  const { week } = useWorkingHours(hostId || null);
  /** The hours they work on a day: their own, else the workspace's. */
  const hoursOn = (day: Date) => {
    const own = dayHoursOn(week, day);
    return hoursOr(own && !own.off ? { work_start: own.start, work_end: own.end } : null, workspace);
  };
  // A weekly off the person marked Present or WFH is a normal working day; holidays stay off.
  const dayOff = (day: Date) => {
    let off: DayOff | null = dayOffOn(workspace, ymd(day), hostCompany);
    const own = dayHoursOn(week, day);
    if (own && off?.kind !== 'holiday') off = own.off ? { kind: 'weekoff', name: 'Week off' } : null;
    const st = statusByDate.get(ymd(day));
    return off?.kind === 'weekoff' && (st === 'present' || st === 'wfh') ? null : off;
  };
  const canBook = (!isOwn || !!client) && me?.role !== 'client' && !isPastDay && !onLeave;

  const approvedLeaveOn = (day: Date) => !!statuses.find((s) => s.date === ymd(day))?.approved_leave;
  /** What a day is, for the mini month's tooltip and summary line. */
  const dayDetail = (day: Date) => {
    const st = statusByDate.get(ymd(day));
    const off = dayOff(day);
    const parts = [
      off?.kind === 'holiday' ? `Holiday: ${off.name}` : off?.kind === 'weekoff' ? 'Weekly off' : '',
      st ? (approvedLeaveOn(day) ? 'Approved holiday' : KIND_META[st].label) : ''
    ].filter(Boolean);
    return parts.length ? parts.join(' · ') : 'No status';
  };
  /** This month's day counts per legend chip. */
  const monthCounts = new Map<DayKind, number>();
  for (const d of gridDays) {
    if (!isSameMonth(d, month)) continue;
    const st = statusByDate.get(ymd(d));
    if (st) monthCounts.set(st, (monthCounts.get(st) ?? 0) + 1);
    if (dayOff(d)?.kind === 'holiday') monthCounts.set('holiday', (monthCounts.get('holiday') ?? 0) + 1);
  }
  const describeDay = (day: Date, inMonth: boolean): MiniDay => {
    const status = inMonth ? statusByDate.get(ymd(day)) : undefined;
    const off = inMonth ? dayOff(day) : null;
    const holiday = off?.kind === 'holiday';
    const weekend = off?.kind === 'weekoff';
    return {
      label: `${format(day, 'EEEE d MMMM')}${holiday ? `, ${off.name}` : weekend ? ', weekly off' : ''}${status ? `, ${approvedLeaveOn(day) ? 'approved holiday' : KIND_META[status].long}` : ''}`,
      detail: dayDetail(day),
      circle: status ? statusTint(status) : undefined,
      colored: !!status,
      weekend,
      holiday,
      matches: !legendFilter || (legendFilter === 'holiday' ? holiday : status === legendFilter)
    };
  };

  // Which start times can be booked comes from the server: working hours and days and the host's off half are the backend's rules
  // (Settings > Workspace). It is asked again whenever the settings, the bookings or the statuses change.
  const [freeStarts, setFreeStarts] = useState<Set<number> | null>(null);
  const [slotNote, setSlotNote] = useState<string | null>(null);
  useEffect(() => {
    if (!canBook || !hostId) return;
    let live = true;
    bookingApi
      .availability(hostId, ymd(selected), duration)
      .then((r) => {
        if (!live) return;
        setFreeStarts(new Set(r.slots.map((s) => Date.parse(s.start))));
        setSlotNote(r.note);
      })
      .catch(() => {
        if (!live) return;
        setFreeStarts(new Set());
        setSlotNote('Could not load the free times');
      });
    return () => {
      live = false;
    };
  }, [canBook, hostId, selected, duration, bookings, statuses, workspace, week]);

  /** Every start time inside their working hours, each one of: past, booked by someone else, one of my meetings, or available. Times the
   *  host is simply off (their other half, hours that don't fit) are left out. */
  const slots = useMemo(() => {
    const result: { start: Date; kind: SlotKind }[] = [];
    const own = dayHoursOn(week, selected);
    const hours = hoursOr(own && !own.off ? { work_start: own.start, work_end: own.end } : null, workspace);
    if (!hours || own?.off) return result; // their day off: nothing to offer
    const mins = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
    const first = addMinutes(startOfDay(selected), mins(hours.work_start));
    const last = addMinutes(startOfDay(selected), mins(hours.work_end));
    const mine = (b: Booking) => b.booked_by === me?.id || b.host_user_id === me?.id || !!b.attendees?.some((a) => a.user_id === me?.id);
    for (let t = first; isBefore(t, last); t = addMinutes(t, STEP_MINUTES)) {
      const end = addMinutes(t, duration);
      const overlapping = bookings.filter((b) => parseISO(b.start) < end && parseISO(b.end) > t);
      const busyElsewhere = external.some((e) => e.busy && !e.all_day && parseISO(e.start) < end && parseISO(e.end) > t);
      const minute = (t.getTime() - startOfDay(selected).getTime()) / 60000;
      const inBreak = !!own?.slots?.length && !own.slots.some((s) => minute >= mins(s.start) && minute < mins(s.end));
      if (inBreak && isBefore(t, new Date())) continue;
      if (isBefore(t, new Date())) result.push({ start: t, kind: 'past' });
      else if (freeStarts?.has(t.getTime())) result.push({ start: t, kind: 'available' });
      else if (overlapping.some(mine)) result.push({ start: t, kind: 'mine' });
      else if (overlapping.length > 0 || busyElsewhere) result.push({ start: t, kind: 'booked' });
    }
    return result;
  }, [selected, duration, bookings, external, workspace, week, freeStarts, me?.id]);

  /** "Working 10:00 AM – 6:00 PM" for the picked day, following their hours and any leave. */
  const workingText = (): string | null => {
    const off = dayOff(selected);
    if (off) return off.kind === 'holiday' ? null : 'Day off';
    if (onLeave) return 'On leave';
    const hours = hoursOn(selected);
    if (!hours) return null;
    if (selectedStatus === 'half_day' && selectedEntry?.half) return `Working ${halfTimes(selectedEntry.half, hours)}`;
    const own = dayHoursOn(week, selected);
    const ranges = own && !own.off ? rangesOf(own) : [{ start: hours.work_start, end: hours.work_end }];
    return `Working ${ranges.map((r) => `${clock12(r.start)} – ${clock12(r.end)}`).join(', ')}`;
  };

  /** A day's meetings as I may see them: in full when I'm part of one (or an admin), otherwise only that the time is booked. The
   *  server hides the details too; this decides what to write instead. */
  const agendaOn = (day: Date): AgendaItem[] => {
    const nameOf = (id: string) => (id === me?.id ? 'you' : (people.get(id)?.name ?? 'a teammate'));
    const meetings: AgendaItem[] = bookings
      .filter((b) => isSameDay(parseISO(b.start), day))
      .map((b) => {
        const involved = b.host_user_id === me?.id || b.booked_by === me?.id || !!b.attendees?.some((a) => a.user_id === me?.id);
        const base = { id: b.id, start: parseISO(b.start), end: parseISO(b.end) };
        if (!involved && me?.role !== 'admin') return { ...base, title: 'Booked', private: true };
        return {
          ...base,
          title: b.title,
          private: false,
          who: `Booked by ${nameOf(b.booked_by ?? '')} · with ${nameOf(b.host_user_id)}`,
          guests: b.attendees?.map((a) => a.name || a.email),
          note: b.note,
          meetUrl: b.meet_url,
          canCancel: me?.role === 'admin' || b.host_user_id === me?.id || b.booked_by === me?.id
        };
      });
    const elsewhere: AgendaItem[] = externalOn(day)
      .filter((e) => e.busy || !e.private)
      .map((e) => ({ id: e.id, start: parseISO(e.start), end: parseISO(e.end), title: e.private ? 'Booked' : e.title, private: e.private, external: true, allDay: e.all_day }));
    return [...meetings, ...elsewhere].sort((a, b) => a.start.getTime() - b.start.getTime());
  };
  const meetingsByDay = new Map(gridDays.map((d) => [ymd(d), agendaOn(d).filter((i) => !i.allDay)]));

  const changeMonth = (delta: number) => {
    const next = addMonths(month, delta);
    setMonth(next);
    setSelected(isSameMonth(next, new Date()) ? startOfDay(new Date()) : next);
  };

  const submitBooking = async () => {
    if (!slotStart) return;
    const end = addMinutes(slotStart, duration);
    const label = `${format(slotStart, 'EEE d MMM, HH:mm')} - ${format(end, 'HH:mm')}`;
    const saved: { booking: Booking | null } = { booking: null };
    await confirm({
      title: `Book ${label}?`,
      message: `${client ? client.name : (host?.name ?? 'This person')} will be notified.`,
      confirmLabel: 'Book slot', send: true,
      action: async () => {
        saved.booking = await bookingApi.create({
          host_user_id: hostId,
          start: slotStart.toISOString(),
          end: end.toISOString(),
          title: title.trim(),
          note: note.trim(),
          attendees: guestPayload(memberIds, emails)
        });
      },
      successTitle: 'Slot booked',
      successMessage:
        !client && memberIds.length + emails.length
          ? `${label}. Google is emailing ${memberIds.length + emails.length} guest${memberIds.length + emails.length === 1 ? '' : 's'}.`
          : label
    }).then((ok) => {
      if (ok) {
        setSlotStart(null);
        setTitle('');
        setNote('');
        setMemberIds([]);
        setEmails([]);
        load();
        if (saved.booking) setConfirmed(saved.booking);
        if (client) navigate(`${prefix}/calendar`, { replace: true });
      }
    });
  };

  const cancelBooking = (b: Booking) =>
    confirm({
      title: 'Cancel this booking?',
      message: `${format(parseISO(b.start), 'EEE d MMM, HH:mm')} - ${format(parseISO(b.end), 'HH:mm')}. The other person will be notified.`,
      confirmLabel: 'Cancel booking',
      danger: true,
      action: () => bookingApi.cancel(b.id),
      successTitle: 'Booking cancelled'
    }).then((ok) => {
      if (ok) load();
    });

  // The guest picker needs everyone (admins, employees and clients of every company, no paging), so it comes from its own endpoint,
  // fetched each time the dialog opens: people added since the page loaded show up too.
  const dialogOpen = !!slotStart && canBook;
  useEffect(() => {
    if (client) setMemberIds((ids) => (ids.includes(client.id) ? ids : [client.id]));
    else setMemberIds([]);
  }, [client?.id, dialogOpen]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!dialogOpen) return;
    directoryApi
      .team({ includeClients: true })
      .then((rows) => {
        setTeam2(rows.map((r) => ({ id: r.id, name: r.name, avatar_url: r.avatar_url, title: r.title, role: r.role, company: r.company_name })));
        setTeamError(null);
      })
      .catch((err) => setTeamError(err instanceof Error ? err.message : 'Could not load the team'));
  }, [dialogOpen]);

  /** Everyone who can be invited: the whole team except you (excluded by the server) and the host, who already has the booking. */
  const guestPeople = useMemo(() => (team2 ?? []).filter((p) => p.id !== hostId), [team2, hostId]);

  // The "Scroll to book" cue goes away as soon as the page is scrolled (any scrolling container), and comes back on another calendar.
  useEffect(() => {
    setScrolled(false);
    const onScroll = (e: Event) => {
      const t = e.target;
      const top = t instanceof Element ? t.scrollTop : window.scrollY;
      if (top > 24) setScrolled(true);
    };
    window.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => window.removeEventListener('scroll', onScroll, true);
  }, [hostId]);

  /** Why a day can't be booked (shown instead of slots), or null when it can. */
  const unavailableReason = (day: Date): string | null => {
    if (isBefore(day, startOfDay(new Date()))) return 'This day has passed';
    const off = dayOff(day);
    if (off?.kind === 'holiday') return `Holiday: ${off.name}`;
    if (off?.kind === 'weekoff') return 'Weekly off';
    if (statusByDate.get(ymd(day)) === 'leave') return `${host?.name ?? 'They'} ${host ? 'is' : 'are'} on leave`;
    return null;
  };
  /** Today, or the next day that is a working day for them (not a weekly off, holiday or leave). */
  const firstBookableDay = () => {
    const today = startOfDay(new Date());
    for (let i = 0; i < 60; i++) {
      const d = addDays(today, i);
      if (!unavailableReason(d)) return d;
    }
    return today;
  };
  const canOpenPicker = !isOwn && me?.role !== 'client';
  const pickDate = (d: Date) => {
    setSelected(d);
    if (!isSameMonth(d, month)) setMonth(startOfMonth(d)); // load that month's bookings so its free slots are right
  };
  /** Scroll down to the "Book a slot" section and flash it, so it is clear where to pick a time. */
  const goToBook = (day?: Date) => {
    pickDate(day ?? firstBookableDay());
    setSlotStart(null);
    setFlash(true);
    clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(false), 1600);
    requestAnimationFrame(() => slotsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  };
  /** A click on a day in a month view: selects it and opens its timeline (where a free time can be booked straight away). */
  const pickDay = (day: Date) => {
    pickDate(startOfDay(day));
    setZoomed(true);
  };
  const workingRanges = (day: Date) => {
    const hours = hoursOn(day);
    if (!hours || dayOff(day) || statusByDate.get(ymd(day)) === 'leave') return [];
    const own = dayHoursOn(week, day);
    return own && !own.off ? rangesOf(own) : [{ start: hours.work_start, end: hours.work_end }];
  };
  const firstName = (host?.name ?? '').trim().split(/\s+/)[0] || 'them';

  const freeCount = slots.filter((s) => s.kind === 'available').length;
  const scrollToSlots = () => slotsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  // Arriving from a profile ("…/calendar/<id>#book") goes straight to the free slots, once the calendar has loaded.
  useEffect(() => {
    if (location.hash === '#book' && !loading && canBook && !scrolledToHash.current) {
      scrolledToHash.current = true;
      scrollToSlots();
    }
  }, [location.hash, loading, canBook]);

  const todayStatus = statusMeta(statusByDate.get(ymd(new Date())));

  const eyebrow = 'text-[10.5px] font-bold uppercase tracking-[0.14em] text-[var(--tm-ink-muted)]';

  return (
    <>
      <PageHeader
        title={
          <span className="flex items-center gap-3">
            {host && <Avatar name={host.name} src={host.avatar_url ?? undefined} size="md" />}
            {isOwn ? 'My calendar' : `${host?.name ?? 'Calendar'}`}
          </span>
        }
        description={
          isOwn
            ? 'Your daily status and bookings. Teammates can book your free slots.'
            : 'Daily status and bookings. Pick a day, then a free slot to book time.'
        }
        actions={
          <>
            {todayStatus && (
              <StatusChip tone={todayStatus.tone} dot>
                Today: {todayStatus.label}
              </StatusChip>
            )}
            {canOpenPicker && (
              <Button size="sm" onClick={() => goToBook()} leftIcon={<CalendarPlus className="h-4 w-4" />} className="max-sm:order-first max-sm:w-full">
                Book meeting with {firstName}
              </Button>
            )}
            {!isOwn && (
              <Button variant="outline" size="sm" onClick={() => navigate(`${prefix}/calendar`)}>
                My calendar
              </Button>
            )}
          </>
        }
      />

      {loadError && (
        <div className="tm-error px-4 py-3 text-xs font-semibold">
          {loadError}
        </div>
      )}


      {/* break-words: a long link in a booking, note or Google event must wrap, never push the page sideways. */}
      <div className="grid grid-cols-1 gap-6 break-words xl:grid-cols-[300px_minmax(0,1fr)]">
        {/* Left rail: mini month + people */}
        <div className="min-w-0 space-y-6 max-md:contents md:max-xl:order-last md:max-xl:grid md:max-xl:grid-cols-2 md:max-xl:items-start md:max-xl:gap-6 md:max-xl:space-y-0">
          <MiniMonth
            className={`max-md:order-1 ${monthOpen ? '' : 'max-md:hidden'}`}
            month={month}
            days={gridDays}
            selected={selected}
            loading={loading}
            onPick={pickDay}
            onMonth={changeMonth}
            onToday={() => {
              setMonth(startOfMonth(new Date()));
              setSelected(startOfDay(new Date()));
            }}
            describe={describeDay}
            legend={
              <div className="mt-3 flex flex-wrap justify-center gap-1.5 text-[11.5px] text-[var(--tm-ink-muted)]">
                {MINI_LEGEND.map((k) => {
                  const active = legendFilter === k;
                  return (
                    <button
                      key={k}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setLegendFilter(active ? null : k)}
                      className={`flex items-center gap-1.5 rounded-full border px-2 py-1 transition-colors ${
                        active ? 'border-[var(--tm-ink)] bg-[var(--tm-bg-sunken)] text-[var(--tm-ink)]' : 'border-[var(--tm-border)] hover:bg-[var(--tm-bg-sunken)]'
                      }`}
                    >
                      {k === 'holiday' ? (
                        <span aria-hidden className="h-4 w-4 rounded-full" style={{ outline: '1.5px dashed var(--st-holiday)', outlineOffset: -1 }} />
                      ) : (
                        <span aria-hidden className="h-4 w-4 rounded-full" style={statusTint(k)} />
                      )}
                      <span>{KIND_META[k].label}</span>
                      <span className="font-bold text-[var(--tm-ink)]">{monthCounts.get(k) ?? 0}</span>
                    </button>
                  );
                })}
              </div>
            }
          />

          <div className="space-y-6 max-md:order-3">
          <UpcomingHolidays />

          {overview.length > 0 && (
            <Card>
              <CardContent className="pt-6">
                <h4 className={`mb-3 ${eyebrow}`}>People</h4>
                <div className="flex flex-wrap gap-2.5">
                  {overview.map((r) => {
                    const meta = statusMeta(r.status);
                    return (
                      <button
                        key={r.user_id}
                        type="button"
                        title={`${r.name}${meta ? `, ${meta.label}` : ''}`}
                        aria-label={`${r.name}'s calendar`}
                        onClick={() => navigate(r.user_id === me?.id ? `${prefix}/calendar` : `${prefix}/calendar/${r.user_id}`)}
                        className={`relative rounded-full transition-transform hover:-translate-y-0.5 ${
                          r.user_id === hostId ? 'ring-2 ring-[var(--tm-accent)] ring-offset-2 ring-offset-[var(--tm-card)]' : ''
                        }`}
                      >
                        <Avatar name={r.name} src={r.avatar_url ?? undefined} size="md" />
                        {meta && (
                          <span
                            className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full ring-2 ring-[var(--tm-card)]"
                            style={{ background: meta.color }}
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              </CardContent>
            </Card>
          )}

          {clients.length > 0 && (
            <Card>
              <CardContent className="pt-6">
                <h4 className={`mb-3 ${eyebrow}`}>Clients</h4>
                <ul className="max-h-64 space-y-1 overflow-y-auto">
                  {clients.map((c) => (
                    <li key={c.id}>
                      <button
                        type="button"
                        aria-label={`Book a meeting with ${c.name}`}
                        aria-pressed={client?.id === c.id}
                        onClick={() => {
                          navigate(`${prefix}/calendar?client=${c.id}`);
                          setSlotStart(null);
                          setFlash(true);
                          clearTimeout(flashTimer.current);
                          flashTimer.current = setTimeout(() => setFlash(false), 1600);
                          requestAnimationFrame(() => slotsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
                        }}
                        className={`flex w-full items-center gap-2.5 rounded-[var(--tm-radius-md)] px-1.5 py-1.5 text-left hover:bg-[var(--tm-bg-sunken)] ${
                          client?.id === c.id ? 'bg-[var(--tm-bg-sunken)]' : ''
                        }`}
                      >
                        <Avatar name={c.name} src={c.avatar_url ?? undefined} size="sm" />
                        <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-[var(--tm-ink)]">{c.name}</span>
                        <CalendarPlus aria-hidden className="h-4 w-4 shrink-0 text-[var(--tm-ink-muted)]" />
                      </button>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}
          </div>
        </div>

        {/* Main: the month with every day's status, then the week grid and the selected day */}
        <div className="min-w-0 space-y-6 max-md:order-2">
          {/* Phones: step through the days; the month grid opens from the button */}
          <div className="flex items-center gap-2 md:hidden">
            <Button variant="outline" size="sm" aria-label="Previous day" onClick={() => { const d = addDays(selected, -1); setSelected(d); setMonth(startOfMonth(d)); }}>
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <span className="min-w-0 flex-1 truncate text-center text-[14px] font-extrabold text-[var(--tm-ink)]">{format(selected, 'EEE, d MMM')}</span>
            <Button variant="outline" size="sm" aria-label="Next day" onClick={() => { const d = addDays(selected, 1); setSelected(d); setMonth(startOfMonth(d)); }}>
              <ChevronRight className="h-4 w-4" />
            </Button>
            <Button variant={monthOpen ? 'solid' : 'outline'} size="sm" aria-expanded={monthOpen} onClick={() => setMonthOpen((o) => !o)}>
              Month
            </Button>
          </div>
          <div className="max-md:hidden">
          <MonthStatusBoard
            month={month}
            days={gridDays}
            selected={selected}
            onSelect={pickDay}
            onMonth={changeMonth}
            hostName={isOwn ? 'My status' : (host?.name ?? 'Person')}
            hostStatuses={statusByDate}
            team={team}
            people={people}
            dayOff={dayOff}
            loading={loading}
            meetings={meetingsByDay}
          />
          </div>
          <div className="relative grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* Selected day */}
            <Card>
              <CardHeader>
                <div>
                  <div className="min-w-0">
<CardTitle className="text-base font-extrabold">{format(selected, 'EEEE, d MMMM')}</CardTitle>
<CardDescription>Bookings and status for this day.</CardDescription>
</div>
                  <div className="mt-2">
                    {selectedStatus ? (
                      <span className="flex flex-wrap items-center gap-2">
                        <StatusChip tone={statusMeta(selectedStatus)?.tone} size="sm" dot>
                          {statusLabel(selectedStatus, selectedEntry?.half, selectedEntry)}
                        </StatusChip>
                        {selectedEntry?.login_at && selectedStatus !== 'leave' && (
                          <span className="text-[12px] tabular-nums text-[var(--tm-ink-muted)]">Login {format(parseISO(selectedEntry.login_at), 'h:mm a')}</span>
                        )}
                        {selectedEntry?.edited && <EditedTag by={selectedEntry.edited_by_name} note={selectedEntry.edit_note} />}
                      </span>
                    ) : (
                      <StatusChip tone="neutral" size="sm" dot>
                        No status set
                      </StatusChip>
                    )}
                    {workingText() && (
                      <p className="mt-2 flex items-center gap-1.5 text-[12px] font-semibold tabular-nums text-[var(--tm-ink-soft)]">
                        <Clock className="h-3.5 w-3.5 shrink-0" />
                        {workingText()}
                      </p>
                    )}
                    {me?.role === 'admin' && !isBefore(startOfDay(new Date()), selected) && host && (
                      <Button size="sm" variant="outline" className="ml-2" onClick={() => setEditingDay(true)} leftIcon={<Pencil className="h-3.5 w-3.5" />}>
                        Edit day
                      </Button>
                    )}
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-6">
                <section>
                  <h4 className={`mb-2 ${eyebrow}`}>Bookings</h4>
                  {dayBookings.length === 0 ? (
                    <p className="rounded-[var(--tm-radius-md)] bg-[var(--tm-card-muted)] px-4 py-5 text-center text-[13px] text-[var(--tm-ink-muted)]">
                      Nothing booked.
                    </p>
                  ) : (
                    <ul className="space-y-2">
                      {dayBookings.map((b, i) => {
                        const canCancel = me?.role === 'admin' || b.host_user_id === me?.id || b.booked_by === me?.id;
                        return (
                          <li
                            key={b.id}
                            className="flex items-start justify-between gap-3 rounded-[var(--tm-radius-md)] px-4 py-3"
                            style={{ background: PASTELS[i % PASTELS.length] }}
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 text-[12.5px] font-bold tabular-nums text-[var(--tm-ink-soft)]">
                                <Clock className="h-3.5 w-3.5" />
                                {format(parseISO(b.start), 'HH:mm')} - {format(parseISO(b.end), 'HH:mm')}
                              </div>
                              <div className="mt-0.5 truncate text-[13px] font-bold text-[var(--tm-ink)]">{b.title === 'Busy' ? 'Booked' : b.title}</div>
                              {b.note && <p className="mt-0.5 whitespace-pre-wrap break-words text-[12px] leading-snug text-[var(--tm-ink-soft)]">{b.note}</p>}
                              {b.title !== 'Busy' && (
                                <p className="mt-1 text-[11.5px] text-[var(--tm-ink-soft)]">
                                  Booked by {b.booked_by === me?.id ? 'you' : (b.booked_by_name || (people.get(b.booked_by ?? '')?.name ?? 'a teammate'))}
                                  {b.by_client && <span className="ml-1.5 rounded-full bg-[var(--tm-info-bg)] px-2 py-0.5 text-[10.5px] font-bold text-[var(--tm-info)]">Client</span>}
                                  {b.host_user_id !== hostId && ` · with ${people.get(b.host_user_id)?.name ?? 'a teammate'}`}
                                </p>
                              )}
                              <MeetLink url={b.meet_url} className="mt-2 inline-block" />
                              {b.title !== 'Busy' && <BookingResponses bookingId={b.id} />}
                              {b.title !== 'Busy' && !b.by_client && me?.role !== 'client' && b.booked_by !== me?.id && (b.host_user_id === me?.id || !!b.attendees?.some((a) => a.user_id === me?.id)) && (
                                <BookingAnswer booking={b} onAnswered={load} />
                              )}
                            </div>
                            {canCancel && (
                              <Button
                                variant="ghost"
                                size="sm"
                                aria-label="Cancel booking"
                                onClick={() => cancelBooking(b)}
                                className="text-[var(--tm-danger)]"
                              >
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>

                {dayExternal.length > 0 && (
                  <section>
                    <h4 className={`mb-2 ${eyebrow}`}>{isOwn ? 'Google Calendar' : 'Busy elsewhere'}</h4>
                    <ul className="space-y-2">
                      {dayExternal.map((e) => (
                        <li key={e.id} className="rounded-[var(--tm-radius-md)] bg-[var(--tm-card-muted)] px-4 py-3">
                          <div className="flex items-center gap-1.5 text-[12.5px] font-bold tabular-nums text-[var(--tm-ink-soft)]">
                            <CalendarDays className="h-3.5 w-3.5" />
                            {e.all_day ? 'All day' : `${format(parseISO(e.start), 'HH:mm')} - ${format(parseISO(e.end), 'HH:mm')}`}
                          </div>
                          <div className="mt-0.5 truncate text-[13px] font-bold text-[var(--tm-ink)]">{e.title}</div>
                          {e.location && <p className="mt-0.5 text-[12px] text-[var(--tm-ink-muted)]">{e.location}</p>}
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
              </CardContent>
            </Card>

            {/* Slot picker; the booking form itself floats over the week grid */}
            <div ref={slotsRef} id="book" className={`scroll-mt-24 rounded-[var(--tm-radius-card)] transition-shadow duration-500 ${flash ? "shadow-[0_0_0_3px_var(--tm-primary)]" : ""}`}>
            <Card>
              <CardHeader>
                <div className="min-w-0">
<CardTitle className="text-base font-extrabold">Book a slot</CardTitle>
<CardDescription>{client ? `Pick one of your free times to meet ${client.name}.` : 'Pick a free time to book.'}</CardDescription>
</div>
              </CardHeader>
              <CardContent>
                {isOwn && !client ? (
                  <p className="text-[13px] text-[var(--tm-ink-muted)]">
                    This is your calendar. Teammates book your free slots from here. To meet a client, pick one under Clients.
                  </p>
                ) : me?.role === 'client' ? (
                  <p className="text-[13px] text-[var(--tm-ink-muted)]">Booking isn’t available for your account yet.</p>
                ) : isPastDay ? (
                  <p className="text-[13px] text-[var(--tm-ink-muted)]">This day has passed.</p>
                ) : onLeave ? (
                  <p className="text-[13px] text-[var(--tm-ink-muted)]">{host?.name ?? 'They'} are on leave this day.</p>
                ) : (
                  canBook && (
                    <div className="space-y-4">
                      <Select
                        label="Length"
                        value={String(duration)}
                        onChange={(e) => {
                          setDuration(Number(e.target.value));
                          setSlotStart(null);
                        }}
                        options={DURATIONS.map((d) => ({ value: String(d), label: `${d} minutes` }))}
                      />
                      <div>
                        <span className="mb-1.5 block text-[12px] font-semibold text-[var(--tm-ink-soft)]">Start times</span>
                        {slots.length === 0 && <p className="text-[13px] text-[var(--tm-ink-muted)]">{slotNote ?? 'No free time that day'}</p>}
                        <div className="grid grid-cols-4 gap-1.5">
                          {slots.map(({ start, kind }) => {
                            const free = kind === 'available';
                            const active = slotStart !== null && isSameDay(start, slotStart) && start.getTime() === slotStart.getTime();
                            return (
                              <button
                                key={start.toISOString()}
                                type="button"
                                disabled={!free}
                                aria-label={free ? `Book ${format(start, 'HH:mm')}` : `${format(start, 'HH:mm')}: ${SLOT_KINDS[kind].label.toLowerCase()}`}
                                title={free ? `Book ${format(start, 'HH:mm')} - ${format(addMinutes(start, duration), 'HH:mm')}` : undefined}
                                onClick={() => setSlotStart(start)}
                                className={`rounded-full border py-2 text-[12px] font-semibold tabular-nums transition-colors ${
                                  active
                                    ? 'border-[var(--tm-solid)] bg-[var(--tm-solid)] text-[var(--tm-solid-ink)]'
                                    : SLOT_KINDS[kind].className
                                }`}
                              >
                                {format(start, 'HH:mm')}
                              </button>
                            );
                          })}
                        </div>
                        <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-[11.5px] text-[var(--tm-ink-soft)]" aria-label="Slot colours">
                          {(Object.keys(SLOT_KINDS) as SlotKind[]).map((k) => (
                            <li key={k} className="flex items-center gap-1.5">
                              <span className={`h-3 w-5 rounded-full border ${SLOT_KINDS[k].className.replace(/hover:\S+|cursor-\S+|line-through/g, '')}`} />
                              {SLOT_KINDS[k].label}
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  )
                )}
              </CardContent>
            </Card>
            </div>

            {/* Booking form: a dialog (portal), so it always opens centred and on top whatever the page layout does */}
            <BookingConfirmedModal
              booking={confirmed}
              host={host ? { name: host.name, avatar_url: host.avatar_url } : null}
              guests={(confirmed?.attendees ?? []).map((a) => ({
                name: a.name || a.email,
                avatar_url: (a.user_id && team2?.find((t) => t.id === a.user_id)?.avatar_url) || null
              }))}
              onClose={() => setConfirmed(null)}
            />
            <Modal
              isOpen={!!slotStart && canBook}
              onClose={() => setSlotStart(null)}
              title="New booking"
              description={
                slotStart
                  ? `${client ? `With ${client.name}` : (host?.name ?? 'This person')} · ${format(slotStart, 'EEE d MMM')}, ${format(slotStart, 'HH:mm')} - ${format(addMinutes(slotStart, duration), 'HH:mm')}`
                  : undefined
              }
              maxWidth="lg"
              footer={
                <>
                  <Button type="button" variant="secondary" size="sm" onClick={() => setSlotStart(null)}>
                    Cancel
                  </Button>
                  <Button type="button" size="sm" disabled={!title.trim()} onClick={submitBooking}>
                    Book slot
                  </Button>
                </>
              }
            >
              <form noValidate
                className="space-y-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (title.trim()) void submitBooking();
                }}
              >
                <Input label="Title" autoFocus placeholder="e.g. Design review" value={title} onChange={(e) => setTitle(e.target.value)} />
                <Textarea label="Note (optional)" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
                <MemberSelect people={guestPeople} value={memberIds} onChange={setMemberIds} loading={team2 === null && !teamError} error={teamError} />
                <EmailInvite value={emails} onChange={setEmails} />
              </form>
            </Modal>
          </div>
        </div>
      </div>
      {/* A small cue at the bottom of someone else's calendar; gone once they scroll. */}
      <AnimatePresence>
        {!isOwn && canBook && !loading && !scrolled && freeCount > 0 && (
          <motion.button
            key="scroll-to-book"
            type="button"
            onClick={scrollToSlots}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ duration: 0.25 }}
            className="fixed bottom-5 left-1/2 z-30 flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-[var(--tm-card)]/80 px-3.5 py-1.5 text-[12px] font-semibold text-[var(--tm-ink-soft)] shadow-soft-sm ring-1 ring-[var(--tm-border)] backdrop-blur hover:text-[var(--tm-ink)]"
          >
            Scroll to book
            <ArrowDown className="h-3.5 w-3.5 motion-safe:animate-bounce" />
          </motion.button>
        )}
      </AnimatePresence>

        <DayTimeline
          isOpen={zoomed}
          onClose={() => setZoomed(false)}
          day={selected}
          onDay={(delta) => pickDate(addDays(selected, delta))}
          title={isOwn ? 'Your day' : `${host?.name ?? 'Their'}${host ? '’s' : ''} day`}
          items={agendaOn(selected)}
          working={workingRanges(selected)}
          badges={
            <>
              <StatusChip tone={statusMeta(selectedStatus)?.tone ?? 'neutral'} size="sm" dot>
                {selectedStatus ? statusLabel(selectedStatus, selectedEntry?.half, selectedEntry) : 'No status set'}
              </StatusChip>
              {workingText() && <span className="text-[12px] font-semibold tabular-nums text-[var(--tm-ink-soft)]">{workingText()}</span>}
              {dayOff(selected)?.kind === 'holiday' && <StatusChip tone="neutral" size="sm">{dayOff(selected)?.name}</StatusChip>}
            </>
          }
          freeStarts={canBook ? slots.filter((s) => s.kind === 'available').map((s) => s.start) : undefined}
          duration={duration}
          durations={canBook ? DURATIONS : undefined}
          onDuration={setDuration}
          onBook={canBook ? setSlotStart : undefined}
          onCancel={(id) => {
            const booking = bookings.find((b) => b.id === id);
            if (booking) void cancelBooking(booking);
          }}
        />

      {editingDay && host && (
        <EditDayModal isOpen onClose={() => setEditingDay(false)} person={{ id: hostId, name: host.name }} date={ymd(selected)} current={selectedEntry ?? null} onSaved={load} />
      )}
    </>
  );
};
