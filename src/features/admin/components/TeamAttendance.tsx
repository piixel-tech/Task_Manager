import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, CalendarDays, Download, Pencil } from 'lucide-react';
import { format, parseISO } from 'date-fns';
import { Avatar } from '../../../components/ui/Avatar';
import { Badge } from '../../../components/ui/Badge';
import { Button } from '../../../components/ui/Button';
import { Card, CardContent } from '../../../components/ui/Card';
import { FilterBar, FilterSearch } from '../../../components/ui/FilterBar';
import { PillTabs } from '../../../components/ui/PillTabs';
import { SkeletonRows } from '../../../components/ui/Skeleton';
import { StatusChip } from '../../../components/ui/StatusChip';
import { statusApi, type MonthSummary, type StatusEntry, type TodayRow } from '../../../services/http/calendarApi';
import { reportApi } from '../../../services/http/reportApi';
import { toast } from '../../../store/useToastStore';
import { fetchCompanies } from '../../../services/http/mappers';
import { ABSENT_STATUS, DAY_STATUSES, clockText, hoursText, lateText, slotText, statusMeta, type DayStatus } from '../../status/statusMeta';
import { EditDayModal, EditedTag, statusLabel, type DayRecord } from '../../status/components/EditDayModal';
import { useWorkspaceStore } from '../../../store/useWorkspaceStore';
import { dayOffOn, weekdayIndex } from '../../workspace/dayOff';

type Filter = DayStatus | 'unset' | 'all';

// Local dates as YYYY-MM-DD (no time zones involved: attendance is by calendar day).
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const parse = (s: string) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const addDays = (s: string, n: number) => {
  const d = parse(s);
  d.setDate(d.getDate() + n);
  return iso(d);
};
const longDate = (s: string) => parse(s).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

// Chip order from the spec: Present · WFH · On leave · Half day · Absent · Not set.
const ORDER: DayStatus[] = ['present', 'wfh', 'leave', 'half_day', 'absent'];
const SHORT: Record<DayStatus, string> = { present: 'Present', wfh: 'WFH', leave: 'On leave', half_day: 'Half day', absent: 'Absent' };
/** "2h 28m late" in red, "1h early" in green. */
const lateTone = (m: number | null | undefined) => ((m ?? 0) > 0 ? 'text-[var(--tm-danger)]' : 'text-[var(--tm-success)]');
const NOT_SET_COLOR = 'var(--tm-border-strong)';
/** A weekly off: a soft grey of its own (not the Not set grey). A holiday keeps the holiday colour used on the calendar. */
const WEEKOFF_COLOR = '#5fb8b0';
const HOLIDAY_COLOR = 'var(--st-holiday)';
/** A day with the remaining hours marked: the status colour on the left, "present" green on the right. */
const splitDot = (color: string) => `linear-gradient(90deg, ${color} 50%, var(--tm-success) 50%)`;

const MiniCalendar: React.FC<{ value: string; today: string; onPick: (day: string) => void }> = ({ value, today, onPick }) => {
  const [month, setMonth] = useState(() => parse(value));
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const lead = (first.getDay() + 6) % 7; // weeks start on Monday
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];
  const nextDisabled = iso(new Date(month.getFullYear(), month.getMonth() + 1, 1)) > today;
  return (
    <div className="glass-strong absolute left-0 top-[calc(100%+8px)] z-30 w-72 rounded-[var(--tm-radius-lg)] p-3">
      <div className="mb-2 flex items-center justify-between">
        <button type="button" aria-label="Previous month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))} className="grid h-8 w-8 place-items-center rounded-full hover:bg-[var(--tm-bg-sunken)]">
          <ChevronLeft className="h-4 w-4" />
        </button>
        <span className="text-[13px] font-extrabold text-[var(--tm-ink)]">{month.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}</span>
        <button type="button" aria-label="Next month" disabled={nextDisabled} onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))} className="grid h-8 w-8 place-items-center rounded-full hover:bg-[var(--tm-bg-sunken)] disabled:opacity-30">
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center text-[10.5px] font-bold uppercase text-[var(--tm-ink-muted)]">
        {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => (
          <span key={i}>{d}</span>
        ))}
      </div>
      <div className="mt-1 grid grid-cols-7 gap-1">
        {cells.map((n, i) => {
          if (n === null) return <span key={i} />;
          const day = iso(new Date(month.getFullYear(), month.getMonth(), n));
          const future = day > today;
          return (
            <button
              key={i}
              type="button"
              disabled={future}
              onClick={() => onPick(day)}
              className={`h-8 rounded-full text-[12.5px] font-semibold tabular-nums transition-colors disabled:opacity-30 ${
                day === value ? 'bg-[var(--tm-primary)] text-[var(--tm-on-primary)]' : day === today ? 'text-[var(--tm-primary-dark)] ring-1 ring-[var(--tm-primary)]' : 'text-[var(--tm-ink)] hover:bg-[var(--tm-bg-sunken)]'
              }`}
            >
              {n}
            </button>
          );
        })}
      </div>
    </div>
  );
};

/** Admin only: who was in, working from home, on leave or on a half day, for a day or a whole month. An admin can edit anyone's status and login time for a day. */
export const TeamAttendance: React.FC = () => {
  const today = iso(new Date());
  const [view, setView] = useState<'day' | 'month'>('day');
  const [date, setDate] = useState(today);
  const [calOpen, setCalOpen] = useState(false);
  const calRef = useRef<HTMLDivElement>(null);
  const [rows, setRows] = useState<TodayRow[] | null>(null);
  const [month, setMonth] = useState<StatusEntry[] | null>(null);
  const [summary, setSummary] = useState<MonthSummary | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [companyNames, setCompanyNames] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [company, setCompany] = useState('all');
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<{ userId: string; day: string } | null>(null);
  const [editing, setEditing] = useState<{ person: { id: string; name: string }; date: string; current: DayRecord | null } | null>(null);
  const [tick, setTick] = useState(0); // bumped after an edit, so both views load again
  const workspace = useWorkspaceStore((s) => s.workspace);

  const monthKey = date.slice(0, 7);
  const monthStart = `${monthKey}-01`;
  const monthEnd = iso(new Date(parse(monthStart).getFullYear(), parse(monthStart).getMonth() + 1, 0));

  useEffect(() => {
    if (!useWorkspaceStore.getState().workspace) void useWorkspaceStore.getState().load();
    fetchCompanies()
      .then((cs) => setCompanyNames(Object.fromEntries(cs.map((c) => [c.id, c.name.toLowerCase()]))))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    let live = true;
    setRows(null);
    statusApi
      .overview(date, true)
      .then((r) => live && (setRows(r), setError(null)))
      .catch((e) => live && setError(e instanceof Error ? e.message : 'Could not load attendance'));
    return () => {
      live = false;
    };
  }, [date, tick]);

  useEffect(() => {
    if (view !== 'month') return;
    let live = true;
    setMonth(null);
    statusApi
      .team(monthStart, monthEnd)
      .then((m) => live && setMonth(m))
      .catch((e) => live && setError(e instanceof Error ? e.message : 'Could not load the month'));
    return () => {
      live = false;
    };
  }, [view, monthStart, monthEnd, tick]);

  useEffect(() => {
    if (view !== 'month') return;
    let live = true;
    setSummary(null);
    statusApi
      .monthSummary(monthKey)
      .then((s) => live && setSummary(s))
      .catch((e) => live && setError(e instanceof Error ? e.message : 'Could not load the month summary'));
    return () => {
      live = false;
    };
  }, [view, monthKey, tick]);

  const downloadPdf = async () => {
    setDownloading(true);
    try {
      await reportApi.downloadAttendancePdf(monthKey);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not download the PDF');
    } finally {
      setDownloading(false);
    }
  };

  useEffect(() => {
    if (!calOpen) return;
    const away = (e: MouseEvent) => !calRef.current?.contains(e.target as Node) && setCalOpen(false);
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [calOpen]);

  const byCell = useMemo(() => {
    const m = new Map<string, DayStatus>();
    for (const e of month ?? []) m.set(`${e.user_id}|${e.date}`, e.status);
    return m;
  }, [month]);
  const entryByCell = useMemo(() => new Map((month ?? []).map((e) => [`${e.user_id}|${e.date}`, e])), [month]);
  /** Minutes marked present on WFH / half days, per person, for the shown month. */
  const slotMinutes = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of month ?? []) if (e.present_minutes) m.set(e.user_id, (m.get(e.user_id) ?? 0) + e.present_minutes);
    return m;
  }, [month]);

  /** Opens the edit form with the full record (and its edit log) for that person and day. */
  const openEdit = async (person: { id: string; name: string }, day: string) => {
    try {
      const [entry] = await statusApi.range(person.id, day, day);
      setEditing({ person, date: day, current: entry ?? null });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not open this day');
    }
  };
  const days = useMemo(() => Array.from({ length: parse(monthEnd).getDate() }, (_, i) => `${monthKey}-${String(i + 1).padStart(2, '0')}`), [monthKey, monthEnd]);

  // Company and name filters apply everywhere; the status filter on the day view picks that day's status, and on the month view picks people who had it that month.
  const people = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (rows ?? []).filter((r) => (company === 'all' || (r.company_id && companyNames[r.company_id] === company)) && (!q || r.name.toLowerCase().includes(q)));
  }, [rows, company, companyNames, query]);

  const dayStatus = (r: TodayRow): DayStatus | null => r.status;
  const counts = {
    present: people.filter((r) => dayStatus(r) === 'present').length,
    wfh: people.filter((r) => dayStatus(r) === 'wfh').length,
    leave: people.filter((r) => dayStatus(r) === 'leave').length,
    half_day: people.filter((r) => dayStatus(r) === 'half_day').length,
    absent: people.filter((r) => dayStatus(r) === 'absent').length,
    unset: people.filter((r) => dayStatus(r) === null).length
  };
  const shown = people.filter((r) => {
    if (filter === 'all') return true;
    if (view === 'day') return filter === 'unset' ? r.status === null : r.status === filter;
    const mine = days.map((d) => byCell.get(`${r.user_id}|${d}`));
    return filter === 'unset' ? mine.some((s) => !s) : mine.includes(filter);
  });

  const step = (n: number) => {
    const next = view === 'month' ? iso(new Date(parse(date).getFullYear(), parse(date).getMonth() + n, 1)) : addDays(date, n);
    if (next <= today || view === 'month') setDate(next > today ? today : next);
    setPicked(null);
  };
  const atPresent = view === 'month' ? monthKey >= today.slice(0, 7) : date >= today;
  const heading = view === 'month' ? parse(monthStart).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }) : date === today ? 'Today' : longDate(date);

  const chip = (label: string, value: Filter, count: number | null, tone: React.ComponentProps<typeof StatusChip>['tone']) => (
    <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(filter === value ? 'all' : value)} className={`rounded-full transition-shadow ${filter === value ? 'ring-2 ring-[var(--tm-primary)]' : ''}`}>
      <StatusChip tone={tone} size="sm" dot>
        {count !== null && <span className="tabular-nums">{count}</span>} {label}
      </StatusChip>
    </button>
  );

  const pickedPerson = picked && (rows ?? []).find((r) => r.user_id === picked.userId);
  const pickedStatus = picked ? byCell.get(`${picked.userId}|${picked.day}`) : undefined;
  const pickedEntry = picked ? entryByCell.get(`${picked.userId}|${picked.day}`) : undefined;
  const pickedOffDay = picked && !pickedStatus ? dayOffOn(workspace, picked.day, pickedPerson ? pickedPerson.company_id : null) : null;
  const pickedOff = pickedOffDay ? (pickedOffDay.kind === 'holiday' ? `Holiday: ${pickedOffDay.name}` : 'Weekly off') : null;

  return (
    <div className="space-y-5">
      <Card>
        <CardContent className="space-y-4 py-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <button type="button" aria-label={view === 'month' ? 'Previous month' : 'Previous day'} onClick={() => step(-1)} className="grid h-9 w-9 place-items-center rounded-full border border-[var(--tm-border)] hover:bg-[var(--tm-bg-sunken)]">
                <ChevronLeft className="h-4 w-4" />
              </button>
              <div ref={calRef} className="relative">
                <button type="button" aria-expanded={calOpen} onClick={() => setCalOpen((o) => !o)} className="flex h-9 items-center gap-2 rounded-full border border-[var(--tm-border)] px-4 text-[13.5px] font-extrabold text-[var(--tm-ink)] hover:bg-[var(--tm-bg-sunken)]">
                  <CalendarDays className="h-4 w-4 text-[var(--tm-primary-dark)]" /> {heading}
                </button>
                {calOpen && (
                  <MiniCalendar
                    value={date}
                    today={today}
                    onPick={(d) => {
                      setDate(d);
                      setPicked(null);
                      setCalOpen(false);
                    }}
                  />
                )}
              </div>
              <button type="button" aria-label={view === 'month' ? 'Next month' : 'Next day'} disabled={atPresent} onClick={() => step(1)} className="grid h-9 w-9 place-items-center rounded-full border border-[var(--tm-border)] hover:bg-[var(--tm-bg-sunken)] disabled:opacity-30">
                <ChevronRight className="h-4 w-4" />
              </button>
              <Button size="sm" variant="outline" disabled={date === today} onClick={() => (setDate(today), setPicked(null))}>
                Today
              </Button>
            </div>
            <PillTabs size="sm" activeTab={view} onChange={(v) => (setView(v as 'day' | 'month'), setPicked(null))} tabs={[{ id: 'day', label: 'Day' }, { id: 'month', label: 'Month' }]} />
          </div>

          <div className="flex flex-wrap gap-2" aria-label="Attendance summary">
            {ORDER.map((s) => chip(SHORT[s], s, view === 'day' ? counts[s] : null, statusMeta(s)!.tone))}
            {chip(view === 'day' && date === today ? 'Not set yet' : 'Not set', 'unset', view === 'day' ? counts.unset : null, 'neutral')}
          </div>
        </CardContent>
      </Card>

      <FilterBar activeCount={(company !== 'all' ? 1 : 0) + (filter !== 'all' ? 1 : 0) + (query.trim() ? 1 : 0)} onClear={() => (setCompany('all'), setFilter('all'), setQuery(''))}>
        <PillTabs
          activeTab={company}
          onChange={setCompany}
          tabs={[{ id: 'all', label: 'All companies' }, ...Object.values(companyNames).map((n) => ({ id: n, label: n.charAt(0).toUpperCase() + n.slice(1) }))]}
        />
        <FilterSearch value={query} onChange={setQuery} placeholder="Search by name" />
      </FilterBar>

      {error && <div className="tm-error px-4 py-3 text-xs font-semibold">{error}</div>}

      {rows === null || (view === 'month' && month === null) ? (
        error ? null : <SkeletonRows count={6} />
      ) : shown.length === 0 ? (
        <p className="py-10 text-center text-[13px] text-[var(--tm-ink-muted)]">No one matches these filters.</p>
      ) : view === 'day' ? (
        <ul className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
          {shown.map((r) => {
            const meta = statusMeta(r.status);
            const co = r.company_id ? companyNames[r.company_id] : undefined;
            return (
              <li key={r.user_id} className="flex items-center justify-between gap-3 rounded-full bg-[var(--tm-card-muted)] py-2 pl-2 pr-3">
                <span className="flex min-w-0 items-center gap-3">
                  <Avatar name={r.name} src={r.avatar_url ?? undefined} size="md" />
                  <span className="min-w-0 leading-tight">
                    <span className="flex items-center gap-1.5">
                      <span className="block truncate text-[13px] font-bold text-[var(--tm-ink)]">{r.name}</span>
                      {r.edited && <EditedTag />}
                    </span>
                    {co && (
                      <Badge variant={co === 'unwork' ? 'unwork' : 'piixel'} size="sm" className="mt-1 capitalize">
                        {co}
                      </Badge>
                    )}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-1.5">
                  <span className="text-right leading-tight">
                    <StatusChip tone={meta?.tone ?? 'neutral'} size="sm">
                      {r.status ? statusLabel(r.status, r.half, r) : date === today ? 'Not set yet' : (r.note ?? 'Not set')}
                    </StatusChip>
                    {r.status && r.status !== 'leave' && r.status !== 'absent' && r.login_at && (
                      <span className="mt-0.5 block text-[11px] tabular-nums text-[var(--tm-ink-muted)]">
                        Login {format(parseISO(r.login_at), 'h:mm a')}
                        {lateText(r.late_minutes) && <span className={`ml-1 font-semibold ${lateTone(r.late_minutes)}`}>· {lateText(r.late_minutes)}</span>}
                      </span>
                    )}
                    {slotText(r) && <span className="mt-0.5 block text-[11px] font-semibold tabular-nums text-[var(--tm-success)]">{slotText(r)}</span>}
                  </span>
                  <button
                    type="button"
                    aria-label={`Edit ${r.name}'s day`}
                    title="Edit status and login time"
                    onClick={() => void openEdit({ id: r.user_id, name: r.name }, date)}
                    className="grid h-8 w-8 place-items-center rounded-full text-[var(--tm-ink-muted)] transition-colors hover:bg-[var(--tm-bg-sunken)] hover:text-[var(--tm-ink)]"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <Card>
          <CardContent className="space-y-4 px-0 py-3">
            <div className="overflow-x-auto px-3">
              <table className="border-separate border-spacing-0 text-[11px]">
                <thead>
                  <tr>
                    <th className="sticky left-0 z-10 min-w-[10rem] bg-[var(--tm-card)] px-2 py-1.5 text-left text-[11px] font-extrabold uppercase tracking-wider text-[var(--tm-ink-muted)]">Member</th>
                    <th className="whitespace-nowrap px-2 py-1.5 text-right text-[10.5px] font-extrabold uppercase tracking-wider text-[var(--tm-ink-muted)]" title="Hours marked present on WFH and half days">Slot hrs</th>
                    {days.map((d) => {
                      const weekend = !!workspace?.weekly_off.includes(weekdayIndex(parse(d)));
                      return (
                        <th key={d} className={`w-7 min-w-7 py-1.5 text-center font-bold tabular-nums ${d === today ? 'text-[var(--tm-primary-dark)]' : weekend ? 'text-[var(--tm-ink-muted)]' : 'text-[var(--tm-ink-soft)]'}`}>
                          {Number(d.slice(8))}
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r) => (
                    <tr key={r.user_id}>
                      <td className="sticky left-0 z-10 bg-[var(--tm-card)] px-2 py-1">
                        <span className="flex items-center gap-2">
                          <Avatar name={r.name} src={r.avatar_url ?? undefined} size="md" className="!h-6 !w-6 !text-[10px]" />
                          <span className="max-w-[8rem] truncate text-[12.5px] font-bold text-[var(--tm-ink)]">{r.name}</span>
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-2 py-1 text-right text-[11.5px] font-bold tabular-nums text-[var(--tm-ink-soft)]">{slotMinutes.get(r.user_id) ? hoursText(slotMinutes.get(r.user_id)!) : '—'}</td>
                      {days.map((d) => {
                        const s = byCell.get(`${r.user_id}|${d}`);
                        const slot = slotText(entryByCell.get(`${r.user_id}|${d}`) ?? {});
                        const meta = statusMeta(s);
                        const off = s ? null : dayOffOn(workspace, d, r.company_id); // a day someone set keeps its status
                        const offLabel = off ? (off.kind === 'holiday' ? `Holiday: ${off.name}` : 'Weekly off') : null;
                        const selected = picked?.userId === r.user_id && picked.day === d;
                        return (
                          <td key={d} className="p-0 text-center">
                            <button
                              type="button"
                              aria-label={`${r.name}, ${longDate(d)}: ${meta?.label ?? offLabel ?? 'Not set'}${slot ? `, ${slot}` : ''}`}
                              title={slot ? `${meta?.label}. ${slot}` : (offLabel ?? undefined)}
                              disabled={d > today}
                              onClick={() => setPicked({ userId: r.user_id, day: d })}
                              className={`grid h-7 w-7 place-items-center rounded-full hover:bg-[var(--tm-bg-sunken)] disabled:cursor-default disabled:opacity-30 disabled:hover:bg-transparent ${selected ? 'bg-[var(--tm-primary-soft)]' : ''}`}
                            >
                              <span className={`h-2.5 rounded-full ${slot ? 'w-4' : 'w-2.5'}`} style={{ background: slot && meta ? splitDot(meta.color) : (meta?.color ?? (off ? (off.kind === 'holiday' ? HOLIDAY_COLOR : WEEKOFF_COLOR) : NOT_SET_COLOR)), opacity: meta || off ? 1 : 0.45 }} />
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--tm-border)] px-4 pt-3 text-[12px] text-[var(--tm-ink-soft)]">
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {[...DAY_STATUSES, ABSENT_STATUS].map((s) => (
                  <span key={s.value} className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ background: s.color }} /> {s.label}
                  </span>
                ))}
                <span className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ background: WEEKOFF_COLOR }} /> Weekly off
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ background: HOLIDAY_COLOR }} /> Holiday
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full opacity-45" style={{ background: NOT_SET_COLOR }} /> Not set
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-2.5 w-4 rounded-full" style={{ background: splitDot('var(--tm-info)') }} /> WFH / half day + present hours
                </span>
              </div>
              <p role="status" className="flex flex-wrap items-center gap-2 font-semibold text-[var(--tm-ink)]">
                {picked && pickedPerson ? (
                  <>
                    <span>
                      {pickedPerson.name} · {longDate(picked.day)}: {!pickedStatus && pickedOff ? pickedOff : statusLabel(pickedStatus, pickedEntry?.half, pickedEntry)}
                      {pickedEntry?.login_at && pickedStatus !== 'leave' && pickedStatus !== 'absent' ? ` · login ${format(parseISO(pickedEntry.login_at), 'h:mm a')}` : ''}
                    </span>
                    {lateText(pickedEntry?.late_minutes) && <span className={`font-semibold ${lateTone(pickedEntry?.late_minutes)}`}>{lateText(pickedEntry?.late_minutes)}</span>}
                    {pickedEntry && slotText(pickedEntry) && <span className="font-semibold text-[var(--tm-success)]">+ {slotText(pickedEntry)}</span>}
                    {pickedEntry?.edited && <EditedTag by={pickedEntry.edited_by_name} note={pickedEntry.edit_note} />}
                    <Button size="sm" variant="outline" leftIcon={<Pencil className="h-3.5 w-3.5" />} onClick={() => void openEdit({ id: pickedPerson.user_id, name: pickedPerson.name }, picked.day)}>
                      Edit
                    </Button>
                  </>
                ) : (
                  'Select a day to see the status.'
                )}
              </p>
            </div>
          </CardContent>
        </Card>
      )}

      {view === 'month' && rows !== null && month !== null && shown.length > 0 && (
        <Card>
          <CardContent className="space-y-3 py-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-[15px] font-semibold text-[var(--tm-ink)]">Month summary</h3>
                <p className="text-[12px] text-[var(--tm-ink-muted)]">
                  Late = login after the start time{summary ? ` (${clockText(summary.work_start)})` : ''}.
                </p>
              </div>
              <Button size="sm" variant="outline" leftIcon={<Download className="h-4 w-4" />} isLoading={downloading} onClick={() => void downloadPdf()}>
                Download PDF
              </Button>
            </div>
            {summary === null ? (
              <SkeletonRows count={3} />
            ) : (
              <div className="overflow-x-auto">
                <table className="tm-stack w-full min-w-[560px] text-[12.5px]" aria-label="Month summary">
                  <thead>
                    <tr className="text-left text-[11px] font-extrabold uppercase tracking-wider text-[var(--tm-ink-muted)]">
                      {['Member', 'Working days', 'Present', 'WFH', 'Half days', 'Leave', 'Absent', 'Late'].map((h, i) => (
                        <th key={h} scope="col" className={`px-2 py-1.5 ${i > 0 ? 'text-right' : ''}`}>
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {summary.people
                      .filter((p) => shown.some((r) => r.user_id === p.user_id))
                      .map((p) => (
                        <tr key={p.user_id} className="border-t border-[var(--tm-border)]">
                          <th scope="row" className="max-w-[10rem] truncate px-2 py-1.5 text-left font-bold text-[var(--tm-ink)]">
                            {p.name}
                          </th>
                          {[p.working_days, p.present, p.wfh, p.half_day, p.leave, p.absent, p.late_count].map((n, i) => (
                            <td key={i} className={`px-2 py-1.5 text-right tabular-nums ${(i === 5 || i === 6) && n > 0 ? 'font-bold text-[var(--tm-danger)]' : 'text-[var(--tm-ink-soft)]'}`}>
                              {n}
                            </td>
                          ))}
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {editing && <EditDayModal isOpen onClose={() => setEditing(null)} person={editing.person} date={editing.date} current={editing.current} onSaved={() => setTick((t) => t + 1)} />}
    </div>
  );
};
