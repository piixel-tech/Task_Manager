import { differenceInCalendarDays, eachDayOfInterval, format, parseISO } from 'date-fns';
import type { LeaveDuration, LeaveRequest, LeaveStatus, LeaveType } from '../../services/http/leaveApi';
import { useWorkspaceStore } from '../../store/useWorkspaceStore';
import { halfLabel } from '../workspace/halfDay';

export const TYPE_LABEL: Record<LeaveType, string> = { leave: 'Leave', wfh: 'Work from home' };
export const DURATION_LABEL: Record<LeaveDuration, string> = { full: 'Full day', first_half: 'First half', second_half: 'Second half' };

/** "First half (10:00 AM – 1:30 PM)": the half with its times from Settings > Workspace. */
export const durationText = (d: LeaveDuration): string =>
  d === 'full' ? DURATION_LABEL.full : halfLabel(d === 'first_half' ? 'first' : 'second', useWorkspaceStore.getState().workspace);
export const STATUS_LABEL: Record<LeaveStatus, string> = { pending: 'Pending', approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled' };

export const iso = (d: Date): string => format(d, 'yyyy-MM-dd');

const nice = (day: string) => format(parseISO(day), 'd MMM');

/** "20 Nov", "20 Nov · First half" or "20 Nov – 22 Nov". */
export function datesText(r: Pick<LeaveRequest, 'start_date' | 'end_date' | 'duration'>): string {
  if (r.start_date === r.end_date) return nice(r.start_date) + (r.duration === 'full' ? '' : ` · ${durationText(r.duration)}`);
  return `${nice(r.start_date)} – ${nice(r.end_date)}`;
}

/** What is already asked for on one day (pending or approved only: rejected ones free the day). */
export interface DayMark {
  status: 'pending' | 'approved';
  type: LeaveType;
  duration: LeaveDuration;
}

export function marksByDay(requests: LeaveRequest[]): Map<string, DayMark[]> {
  const marks = new Map<string, DayMark[]>();
  for (const r of requests) {
    if (r.status === 'rejected' || r.status === 'cancelled') continue;
    for (const d of eachDayOfInterval({ start: parseISO(r.start_date), end: parseISO(r.end_date) })) {
      const key = iso(d);
      marks.set(key, [...(marks.get(key) ?? []), { status: r.status, type: r.type, duration: r.duration }]);
    }
  }
  return marks;
}

/** A day cannot be asked for again when a full day is taken, or both halves are. (One free half can still be asked for.) */
export function isTaken(marks: DayMark[] | undefined): boolean {
  if (!marks?.length) return false;
  if (marks.some((m) => m.duration === 'full')) return true;
  return marks.some((m) => m.duration === 'first_half') && marks.some((m) => m.duration === 'second_half');
}

export interface Selection {
  start: string | null;
  /** Empty while only the first day was clicked (then it counts as that one day). */
  end: string | null;
}

/** Click start, click end, click again to start over. A day before the start becomes the new start. */
export function nextSelection(sel: Selection, day: string): Selection {
  if (!sel.start || sel.end) return { start: day, end: null };
  if (day < sel.start) return { start: day, end: null };
  return { start: sel.start, end: day };
}

/** Calendar days from the first to the last day, both counted (28 Nov to 28 Nov = 1); a half day is 0.5. */
export function calendarDays(start: string, end: string, duration: LeaveDuration = 'full'): number {
  const n = differenceInCalendarDays(parseISO(end), parseISO(start)) + 1;
  return start === end && duration !== 'full' ? 0.5 : n;
}

/** Days between two dates that are not off (a half day counts 0.5). `isOff` follows the workspace weekly off and holidays; without it only Sunday, the default weekly off, is skipped. */
export function workingDays(start: string, end: string, duration: LeaveDuration = 'full', isOff?: (isoDay: string) => boolean): number {
  const off = isOff ?? ((day: string) => parseISO(day).getDay() === 0);
  const n = eachDayOfInterval({ start: parseISO(start), end: parseISO(end) }).filter((d) => !off(iso(d))).length;
  return start === end && duration !== 'full' && n > 0 ? 0.5 : n;
}

export const effectiveEnd = (sel: Selection): string | null => (sel.start ? (sel.end ?? sel.start) : null);

export function daysIn(sel: Selection): string[] {
  const end = effectiveEnd(sel);
  if (!sel.start || !end) return [];
  return eachDayOfInterval({ start: parseISO(sel.start), end: parseISO(end) }).map(iso);
}

export const todayIso = (): string => format(new Date(), 'yyyy-MM-dd');

/** Approved and not over yet: still to come, or under way. */
export const isUpcoming = (r: Pick<LeaveRequest, 'status' | 'end_date'>, today: string = todayIso()): boolean => r.status === 'approved' && r.end_date >= today;

export interface MyGroups {
  pending: LeaveRequest[];
  upcoming: LeaveRequest[];
  past: LeaveRequest[];
  /** Rejected and cancelled. */
  closed: LeaveRequest[];
}

/** "My requests" in four groups: waiting, approved and still to come (soonest first), approved and over, rejected/cancelled (newest first). */
export function groupMine(requests: LeaveRequest[], today: string = todayIso()): MyGroups {
  const newest = (a: LeaveRequest, b: LeaveRequest) => b.created_at.localeCompare(a.created_at);
  return {
    pending: requests.filter((r) => r.status === 'pending').sort(newest),
    upcoming: requests.filter((r) => isUpcoming(r, today)).sort((a, b) => a.start_date.localeCompare(b.start_date)),
    past: requests.filter((r) => r.status === 'approved' && r.end_date < today).sort((a, b) => b.start_date.localeCompare(a.start_date)),
    closed: requests.filter((r) => r.status === 'rejected' || r.status === 'cancelled').sort(newest)
  };
}

export interface Step {
  label: string;
  /** done: ticked, current: waiting here, bad: it ended here badly (rejected), muted: cancelled. */
  state: 'done' | 'current' | 'bad' | 'muted';
}

/** The little progress line on a card: Sent → Approved / Rejected (→ Cancelled when it was cancelled). */
export function stepsFor(r: Pick<LeaveRequest, 'status' | 'cancelled_from'>): Step[] {
  const sent: Step = { label: 'Sent', state: 'done' };
  switch (r.status) {
    case 'pending':
      return [sent, { label: 'Approved / Rejected', state: 'current' }];
    case 'approved':
      return [sent, { label: 'Approved', state: 'done' }];
    case 'rejected':
      return [sent, { label: 'Rejected', state: 'bad' }];
    default:
      return r.cancelled_from === 'approved' ? [sent, { label: 'Approved', state: 'done' }, { label: 'Cancelled', state: 'muted' }] : [sent, { label: 'Cancelled', state: 'muted' }];
  }
}
