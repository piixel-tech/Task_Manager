import { addMinutes, isBefore, startOfDay } from 'date-fns';
import type { AgendaItem } from '../calendar/agenda';
import type { PersonAvailability } from '../../services/http/portalApi';

const mins = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
export const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const dayOf = (p: PersonAvailability, day: Date) => p.days.find((d) => d.date === iso(day));

/** The hours any of these people work that day (the widest span), for the timeline's background. Empty when none of them works. */
export function workingSpan(people: PersonAvailability[], day: Date): { start: string; end: string }[] {
  const on = people.map((p) => dayOf(p, day)).filter((d) => d && !d.off && d.work_start && d.work_end);
  if (on.length === 0) return [];
  const start = Math.min(...on.map((d) => mins(d!.work_start!)));
  const end = Math.max(...on.map((d) => mins(d!.work_end!)));
  const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  return [{ start: hhmm(start), end: hhmm(end) }];
}

/** Other people's time as the timeline draws it: the person's name and "Booked" or "Unavailable", never a title, guest or reason. */
export function busyItems(people: PersonAvailability[], day: Date): AgendaItem[] {
  return people.flatMap((p) =>
    (dayOf(p, day)?.blocks ?? []).map((b, i) => ({
      id: `${p.id}:${i}:${b.start}`,
      start: new Date(b.start),
      end: new Date(b.end),
      title: `${p.name.split(' ')[0]} · ${b.kind === 'busy' ? 'Booked' : 'Unavailable'}`,
      private: true
    }))
  );
}

/** Start times (every 30 minutes) when everyone picked is at work and free for `minutes`. Nothing in the past. */
export function commonFreeStarts(people: PersonAvailability[], day: Date, minutes: number, now = new Date()): Date[] {
  if (people.length === 0) return [];
  const days = people.map((p) => dayOf(p, day));
  if (days.some((d) => !d || d.off || !d.work_start || !d.work_end)) return [];
  const first = Math.max(...days.map((d) => mins(d!.work_start!)));
  const last = Math.min(...days.map((d) => mins(d!.work_end!)));
  const out: Date[] = [];
  for (let m = first; m + minutes <= last; m += 30) {
    const start = addMinutes(startOfDay(day), m);
    const end = addMinutes(start, minutes);
    if (isBefore(start, now)) continue;
    const clash = days.some((d) => d!.blocks.some((b) => new Date(b.start) < end && new Date(b.end) > start));
    if (!clash) out.push(start);
  }
  return out;
}
