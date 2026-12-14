import type { Workspace } from '../../services/http/adminApi';
import { useWorkspaceStore } from '../../store/useWorkspaceStore';

export type Half = 'first' | 'second';

/**
 * The two halves of a working day, split from Settings > Workspace (never a fixed lunch hour):
 * 10:00 - 17:00 gives a first half of 10:00 - 13:30 and a second half of 13:30 - 17:00.
 * The backend has the same arithmetic in `app/services/halves.py`; keep the two in step.
 */
const mins = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** "9:30 AM" from "09:30". */
export const clock12 = (t: string): string => {
  const h = Number(t.slice(0, 2));
  return `${h % 12 || 12}:${t.slice(3, 5)} ${h < 12 ? 'AM' : 'PM'}`;
};

type Hours = Pick<Workspace, 'work_start' | 'work_end'> | null | undefined;

/** A person's own hours when the record carries them, otherwise the fallback (the workspace's). */
export const hoursOr = (own: { work_start?: string | null; work_end?: string | null } | null | undefined, fallback: Hours): Hours =>
  own?.work_start && own.work_end ? { work_start: own.work_start, work_end: own.work_end } : fallback;

/** The (from, to) of one half as "HH:MM", or null until the workspace has loaded. */
export function halfWindow(half: Half, ws: Hours): { from: string; to: string } | null {
  if (!ws) return null;
  const mid = hhmm(Math.floor((mins(ws.work_start) + mins(ws.work_end)) / 2));
  return half === 'first' ? { from: ws.work_start, to: mid } : { from: mid, to: ws.work_end };
}

/** "10:00 AM – 1:30 PM", or '' until the workspace has loaded. */
export function halfTimes(half: Half, ws: Hours): string {
  const w = halfWindow(half, ws);
  return w ? `${clock12(w.from)} – ${clock12(w.to)}` : '';
}

export const halfName = (half: Half): string => (half === 'first' ? 'First half' : 'Second half');

/** "First half (10:00 AM – 1:30 PM)". */
export function halfLabel(half: Half, ws: Hours): string {
  const t = halfTimes(half, ws);
  return t ? `${halfName(half)} (${t})` : halfName(half);
}

/** Which half "now" falls in: from the middle of the working day on, a half day is the second half. */
export function halfAt(now: Date, ws: Hours): Half {
  const w = halfWindow('second', ws);
  const minutes = now.getHours() * 60 + now.getMinutes();
  return minutes >= (w ? mins(w.from) : 13 * 60) ? 'second' : 'first';
}

/** The half labels that follow Settings > Workspace live: components using this re-render when the hours change. */
export function useHalfLabels() {
  const ws = useWorkspaceStore((s) => s.workspace);
  return {
    ws,
    label: (half: Half) => halfLabel(half, ws),
    times: (half: Half) => halfTimes(half, ws),
    window: (half: Half) => halfWindow(half, ws)
  };
}
