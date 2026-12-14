import { format, startOfDay } from 'date-fns';

/** One thing in someone's day: a meeting booked here, or an event from a connected calendar. */
export interface AgendaItem {
  id: string;
  start: Date;
  end: Date;
  /** "Booked" when I may not see what it is. */
  title: string;
  private: boolean;
  external?: boolean;
  allDay?: boolean;
  /** "Booked by Asha · with Ravi". Never set on a private item. */
  who?: string;
  guests?: string[];
  note?: string;
  meetUrl?: string;
  canCancel?: boolean;
}

export const timeRange = (i: Pick<AgendaItem, 'start' | 'end'>) => `${format(i.start, 'h:mm a')} – ${format(i.end, 'h:mm a')}`;

/** Minutes from the day's midnight, cut to that day. */
export function minutesIn(i: Pick<AgendaItem, 'start' | 'end'>, day: Date): { from: number; to: number } {
  const zero = startOfDay(day).getTime();
  const clamp = (d: Date) => Math.min(24 * 60, Math.max(0, Math.round((d.getTime() - zero) / 60000)));
  return { from: clamp(i.start), to: clamp(i.end) };
}

/** "45m", "2h", "1h 30m". */
export function durationText(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h && m ? `${h}h ${m}m` : h ? `${h}h` : `${m}m`;
}

/** Minutes covered by the spans, counting an overlap once. */
export function totalMinutes(spans: { from: number; to: number }[]): number {
  let total = 0;
  let reached = 0;
  for (const s of [...spans].sort((a, b) => a.from - b.from)) {
    total += Math.max(0, s.to - Math.max(s.from, reached));
    reached = Math.max(reached, s.to);
  }
  return total;
}

/** Side-by-side columns for things that overlap: each gets its `lane` out of the `lanes` its group needs. */
export function layoutLanes<T extends { from: number; to: number }>(spans: T[]): (T & { lane: number; lanes: number })[] {
  const out: (T & { lane: number; lanes: number })[] = [];
  let group: (T & { lane: number; lanes: number })[] = [];
  let ends: number[] = [];
  let groupEnd = -1;
  const close = () => {
    group.forEach((g) => (g.lanes = ends.length));
    out.push(...group);
    group = [];
    ends = [];
  };
  for (const s of [...spans].sort((a, b) => a.from - b.from || b.to - a.to)) {
    if (s.from >= groupEnd) close();
    let lane = ends.findIndex((end) => end <= s.from);
    if (lane < 0) lane = ends.length;
    ends[lane] = s.to;
    groupEnd = Math.max(groupEnd, s.to);
    group.push({ ...s, lane, lanes: 1 });
  }
  close();
  return out;
}
