import type { ChipTone } from '../../components/ui/StatusChip';

/** `absent` is never picked: it is made when a working day ends with nothing set (an admin can edit it). */
export type DayStatus = 'present' | 'wfh' | 'half_day' | 'leave' | 'absent';

export const DAY_STATUSES: {
  value: Exclude<DayStatus, 'absent'>;
  label: string;
  hint: string;
  tone: ChipTone;
  /** CSS colour for dots and calendar accents. */
  color: string;
}[] = [
  { value: 'present', label: 'Present', hint: 'Working from the office', tone: 'ok', color: 'var(--tm-success)' },
  { value: 'wfh', label: 'Work from home', hint: 'Working remotely today', tone: 'info', color: 'var(--tm-info)' },
  { value: 'half_day', label: 'Half day', hint: 'Available for part of the day', tone: 'warn', color: 'var(--tm-warning)' },
  { value: 'leave', label: 'On leave', hint: 'Not working today', tone: 'bad', color: 'var(--tm-danger)' }
];

/** "9:30 AM" from "09:30". */
export const clockText = (hhmm: string): string => {
  const h = Number(hhmm.slice(0, 2));
  return `${h % 12 || 12}:${hhmm.slice(3, 5)} ${h < 12 ? 'AM' : 'PM'}`;
};

/** "4h 30m". */
export const hoursText = (minutes: number): string => {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h ? `${h}h` : '', m ? `${m}m` : ''].filter(Boolean).join(' ') || '0m';
};

/** "Present 2:00 PM – 6:30 PM (4h 30m)", or null when there is no slot. */
export const slotText = (s: { present_from?: string | null; present_to?: string | null; present_minutes?: number }): string | null =>
  s.present_from && s.present_to ? `Present ${clockText(s.present_from)} – ${clockText(s.present_to)}${s.present_minutes ? ` (${hoursText(s.present_minutes)})` : ''}` : null;

export const ABSENT_STATUS = { value: 'absent' as const, label: 'Absent', hint: 'Nothing was set on a working day', tone: 'bad' as ChipTone, color: 'var(--tp-red)' };

export const statusMeta = (status: DayStatus | null | undefined) =>
  status === 'absent' ? ABSENT_STATUS : DAY_STATUSES.find((s) => s.value === status);

/** "2h 28m late", "45m late", "1h early" or "On time" against the workspace start time; null when there is nothing to compare. */
export const lateText = (minutes: number | null | undefined): string | null =>
  minutes === null || minutes === undefined ? null : minutes === 0 ? 'On time' : minutes > 0 ? `${hoursText(minutes)} late` : `${hoursText(-minutes)} early`;
