import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarClock, Plus, Trash2, X } from 'lucide-react';
import { useAuthStore } from '../../../store/authStore';
import { basePath } from '../settingsMenu';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { TimePicker } from '../../../components/ui/TimePicker';
import { SkeletonRows } from '../../../components/ui/Skeleton';
import { useConfirm } from '../../../hooks/useConfirm';
import { hoursApi, type DayHours, type TimeRange } from '../../../services/http/hoursApi';
import { rangesOf, useWorkingHours } from '../../workspace/workingHours';
import { clock12 } from '../../workspace/halfDay';

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const MAX_TIMES = 6;

/** Days that share the same times. `days` are 0 (Monday) to 6. */
interface DaySet {
  id: number;
  days: number[];
  times: TimeRange[];
}

/** The week as sets: working days with the same times go together. */
function toSets(week: DayHours[]): DaySet[] {
  const sets = new Map<string, DaySet>();
  week.forEach((day, i) => {
    const times = rangesOf(day);
    if (!times.length) return;
    const key = JSON.stringify(times.map((t) => [t.start, t.end]));
    const set = sets.get(key) ?? { id: sets.size, days: [], times: times.map((t) => ({ ...t })) };
    set.days.push(i);
    sets.set(key, set);
  });
  return [...sets.values()];
}

const inOrder = (times: TimeRange[]) => [...times].sort((a, b) => a.start.localeCompare(b.start));

/** The sets as the seven days the server keeps. A day in no set is a day off. */
function toWeek(sets: DaySet[], base: DayHours[]): DayHours[] {
  return base.map((old, i) => {
    const set = sets.find((s) => s.days.includes(i));
    if (!set) return { start: old.start, end: old.end, off: true, slots: [] };
    const times = inOrder(set.times);
    return { start: times[0].start, end: times[times.length - 1].end, off: false, slots: times.length > 1 ? times : [] };
  });
}

const same = (a: DayHours[], b: DayHours[]) => JSON.stringify(a.map(rangesOf)) === JSON.stringify(b.map(rangesOf));

/** What stops these sets from being saved, in words. */
function problem(sets: DaySet[]): string | null {
  for (const [i, set] of sets.entries()) {
    const name = `Set ${i + 1}`;
    if (!set.days.length) return `${name}: choose at least one day, or remove it.`;
    if (set.times.some((t) => t.end <= t.start)) return `${name}: each time must end after it starts.`;
    const times = inOrder(set.times);
    if (times.some((t, k) => k > 0 && t.start < times[k - 1].end)) return `${name}: the times overlap.`;
  }
  return null;
}

/** One more time in the day. A single long day is split around a 1 to 2 PM lunch break; otherwise it goes after the last time. */
function addTime(times: TimeRange[]): TimeRange[] {
  const [first] = times;
  if (times.length === 1 && first.start < '13:00' && first.end > '14:00') return [{ start: first.start, end: '13:00' }, { start: '14:00', end: first.end }];
  const last = inOrder(times)[times.length - 1];
  const hour = Math.min(Number(last.end.slice(0, 2)) + 1, 23);
  const at = (h: number) => (h > 23 ? '23:55' : `${String(h).padStart(2, '0')}:00`);
  return [...times, { start: at(hour), end: at(hour + 2) }];
}

/** "Mon–Wed, Fri": days that follow each other are written as one run. */
function daysText(days: number[]): string {
  const runs: number[][] = [];
  for (const d of [...days].sort()) {
    const run = runs[runs.length - 1];
    if (run && d === run[run.length - 1] + 1) run.push(d);
    else runs.push([d]);
  }
  const short = (d: number) => DAYS[d].slice(0, 3);
  return runs.map((r) => (r.length > 2 ? `${short(r[0])}–${short(r[r.length - 1])}` : r.map(short).join(', '))).join(', ');
}

const timesText = (times: TimeRange[]) => inOrder(times).map((t) => `${clock12(t.start)} – ${clock12(t.end)}`).join(' and ');

const Step: React.FC<{ n: number; title: string; hint: string }> = ({ n, title, hint }) => (
  <div className="flex items-start gap-3">
    <span aria-hidden className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[var(--tm-solid)] text-[12px] font-bold text-[var(--tm-solid-ink)]">{n}</span>
    <span>
      <span className="block text-[13.5px] font-bold text-[var(--tm-ink)]">{title}</span>
      <span className="block text-[12.5px] text-[var(--tm-ink-muted)]">{hint}</span>
    </span>
  </div>
);

/** A stable ref callback, so a block is scrolled to once, when it appears. */
const reveal = (el: HTMLDivElement | null) => {
  el?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
};

/** My availability: sets of days, each with one or more times. It decides when I can be booked and where my half days split. */
export const WorkingHoursSection: React.FC = () => {
  const confirm = useConfirm();
  const mine = useWorkingHours('me');
  const role = useAuthStore((s) => s.user?.role);
  const [sets, setSets] = useState<DaySet[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const nextId = useRef(100);
  const [added, setAdded] = useState<number | null>(null); // the timing just added

  useEffect(() => {
    if (mine.week) setSets(toSets(mine.week));
  }, [mine.week]);

  if (!sets || !mine.week) return <SkeletonRows count={4} />;
  const saved = mine.week;

  const update = (next: DaySet[]) => {
    setError(null);
    setSets(next);
  };
  const change = (id: number, patch: Partial<DaySet>) => update(sets.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  /** A day belongs to one set: picking it here takes it from wherever it was. */
  const toggleDay = (id: number, day: number) =>
    update(
      sets.map((s) => {
        if (s.id === id) return { ...s, days: s.days.includes(day) ? s.days.filter((d) => d !== day) : [...s.days, day].sort() };
        return { ...s, days: s.days.filter((d) => d !== day) };
      })
    );
  const addSet = () => {
    const free = DAYS.map((_, i) => i).filter((i) => !sets.some((s) => s.days.includes(i)) && !saved[i].off);
    const id = nextId.current++;
    update([...sets, { id, days: free, times: [{ start: saved[0].start, end: saved[0].end }] }]);
    setAdded(id);
  };

  const offDays = DAYS.map((_, i) => i).filter((i) => !sets.some((s) => s.days.includes(i)));
  const several = sets.length > 1;
  const dirty = sets.some((s) => !s.days.length) || !same(toWeek(sets, saved), saved);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const wrong = problem(sets);
    if (wrong) return setError(wrong);
    await confirm({
      title: 'Save your calendar hours?',
      message: 'Teammates can only book you inside these times, and your half days split between your first start and last end. Bookings already made stay.',
      confirmLabel: 'Save',
      action: async () => mine.set(await hoursApi.save(toWeek(sets, saved))),
      successTitle: 'Calendar hours saved'
    });
  };

  const followWorkspace = () =>
    confirm({
      title: 'Use the workspace hours?',
      message: 'Your own hours are removed, and you follow the workspace again.',
      confirmLabel: 'Use workspace hours',
      action: async () => mine.set(await hoursApi.save(null)),
      successTitle: 'Now following the workspace hours'
    });

  return (
    <Card>
      <CardHeader>
        <div className="min-w-0">
          <CardTitle className="text-base font-extrabold">Set your calendar hours</CardTitle>
          <CardDescription>
            {mine.custom ? 'These are your own hours.' : 'Right now your calendar uses the office hours.'}
          </CardDescription>
        </div>
      </CardHeader>
      <CardContent>
        <form noValidate onSubmit={save} className="space-y-5">
          <div className="flex flex-wrap items-center gap-3 rounded-[var(--tm-radius-md)] bg-[var(--tm-card-muted)] px-4 py-3">
            <CalendarClock aria-hidden className="h-6 w-6 shrink-0 text-[var(--tm-ink-soft)]" />
            <p className="min-w-0 flex-1 basis-60 text-[13px] text-[var(--tm-ink-soft)]">
              <span className="block font-bold text-[var(--tm-ink)]">This sets the timing on your calendar</span>
              Teammates can book a meeting with you only in these hours.
            </p>
            <Link to={`${basePath(role)}/calendar`} className="inline-flex items-center text-[13px] font-semibold text-[var(--tm-ink)] underline underline-offset-4 max-lg:min-h-11">
              View my calendar
            </Link>
          </div>
          {sets.map((set, i) => (
            <div key={set.id} ref={set.id === added ? reveal : undefined} role="group" aria-label={`Set ${i + 1}`} className={`space-y-4 ${i > 0 ? 'border-t border-[var(--tm-border)] pt-5' : ''}`}>
              {several && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12px] font-bold uppercase tracking-wider text-[var(--tm-ink-muted)]">Timing {i + 1}</span>
                  <button type="button" aria-label={`Remove set ${i + 1}`} onClick={() => update(sets.filter((s) => s.id !== set.id))} className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-[var(--tm-ink-muted)] hover:text-[var(--tm-danger)]">
                    <Trash2 className="h-3.5 w-3.5" /> Remove
                  </button>
                </div>
              )}

              <Step n={1} title={i > 0 ? 'Pick the days for this timing' : 'Pick days that share one timing'} hint={i > 0 ? 'Tap a day to move it here from another timing.' : 'Dark days are picked. Days with other hours can get their own timing below.'} />
              <div className="flex flex-wrap gap-1.5 sm:pl-9">
                {DAYS.map((day, d) => (
                  <button
                    key={day}
                    type="button"
                    aria-label={day}
                    aria-pressed={set.days.includes(d)}
                    onClick={() => toggleDay(set.id, d)}
                    className={`h-10 w-12 rounded-full border text-[12.5px] font-semibold transition-colors ${
                      set.days.includes(d)
                        ? 'border-[var(--tm-solid)] bg-[var(--tm-solid)] text-[var(--tm-solid-ink)]'
                        : 'border-[var(--tm-border-strong)] text-[var(--tm-ink-muted)] hover:text-[var(--tm-ink)]'
                    }`}
                  >
                    {day.slice(0, 3)}
                  </button>
                ))}
              </div>

              <Step n={2} title="Set the hours for these days" hint="Every dark day above gets these hours." />
              <div className="space-y-3 sm:pl-9">
                {set.times.map((time, k) => {
                  const patch = (p: Partial<TimeRange>) => change(set.id, { times: set.times.map((t, n) => (n === k ? { ...t, ...p } : t)) });
                  return (
                    <div key={k} className="flex flex-wrap items-end gap-3">
                      <span className="block shrink-0">
                        <TimePicker id={`from-${set.id}-${k}`} label="From" value={time.start} onChange={(start) => patch({ start })} />
                      </span>
                      <span className="block shrink-0">
                        <TimePicker id={`to-${set.id}-${k}`} label="To" value={time.end} onChange={(end) => patch({ end })} />
                      </span>
                      {set.times.length > 1 && (
                        <button type="button" aria-label={`Remove time ${k + 1}`} onClick={() => change(set.id, { times: set.times.filter((_, n) => n !== k) })} className="grid h-11 w-11 place-items-center rounded-full text-[var(--tm-ink-muted)] hover:bg-[var(--tm-bg-sunken)] hover:text-[var(--tm-danger)]">
                          <X className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  );
                })}
                {set.times.length < MAX_TIMES && (
                  <button type="button" onClick={() => change(set.id, { times: addTime(set.times) })} className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-[var(--tm-ink-soft)] hover:text-[var(--tm-ink)]">
                    <Plus className="h-3.5 w-3.5" /> Add a break or second time
                  </button>
                )}
              </div>
            </div>
          ))}

          <button
            type="button"
            onClick={addSet}
            aria-label="Add different hours for other days"
            className="flex w-full items-center gap-3 rounded-[var(--tm-radius-md)] border-2 border-dashed border-[var(--tm-border-strong)] px-4 py-3 text-left transition-colors hover:border-[var(--tm-ink)] hover:bg-[var(--tm-bg-sunken)]"
          >
            <span aria-hidden className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[var(--tm-solid)] text-[var(--tm-solid-ink)]">
              <Plus className="h-4 w-4" />
            </span>
            <span>
              <span className="block text-[13.5px] font-bold text-[var(--tm-ink)]">Add different hours for other days</span>
              <span className="block text-[12.5px] text-[var(--tm-ink-muted)]">For example: Mon–Wed 11 AM – 7 PM, and Thu–Fri 2 PM – 8 PM.</span>
            </span>
          </button>

          <div aria-label="Your week" role="region" className="rounded-[var(--tm-radius-md)] bg-[var(--tm-card-muted)] px-4 py-3">
            <span className="block text-[12px] font-bold uppercase tracking-wider text-[var(--tm-ink-muted)]">Your week</span>
            {sets
              .filter((s) => s.days.length)
              .map((s) => (
                <p key={s.id} className="mt-1 text-[13.5px] text-[var(--tm-ink)]">
                  <span className="font-bold">{daysText(s.days)}</span> · {timesText(s.times)}
                </p>
              ))}
            {offDays.length > 0 && (
              <p className="mt-1 text-[13.5px] text-[var(--tm-ink-muted)]">
                <span className="font-bold">{daysText(offDays)}</span> · Day off
              </p>
            )}
          </div>

          {error && (
            <div className="tm-error px-4 py-3 text-xs font-semibold" role="alert">
              {error}
            </div>
          )}
          <div className="flex flex-wrap justify-end gap-3 border-t border-[var(--tm-border)] pt-4">
            {mine.custom && (
              <Button type="button" variant="outline" onClick={() => void followWorkspace()}>
                Use workspace hours
              </Button>
            )}
            <Button type="submit" disabled={!dirty}>
              Save hours
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
};
