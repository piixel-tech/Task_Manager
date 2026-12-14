import { useCallback, useEffect, useState } from 'react';
import { hoursApi, type DayHours, type TimeRange, type WorkingHours } from '../../services/http/hoursApi';
import { socket } from '../../services/socket';
import { useWorkspaceStore } from '../../store/useWorkspaceStore';
import { weekdayIndex } from './dayOff';

/**
 * Someone's week of working hours ('me' or a user id): their own, or the workspace's. Follows changes live.
 * `week` is null until it has loaded (or without an id); screens then fall back to the workspace hours.
 */
export function useWorkingHours(who: string | null | undefined) {
  const [data, setData] = useState<{ who: string; value: WorkingHours } | null>(null);
  const workspace = useWorkspaceStore((s) => s.workspace);

  const load = useCallback(() => {
    if (!who) return;
    (who === 'me' ? hoursApi.mine() : hoursApi.of(who))
      .then((value) => setData({ who, value }))
      .catch(() => {
        /* the workspace hours are used instead */
      });
  }, [who]);

  useEffect(() => {
    load();
    return socket.on('working_hours', load);
  }, [load, workspace]); // workspace hours changed: whoever follows them changed too

  const value = data && data.who === who ? data.value : null;
  return { week: value?.days ?? null, custom: value?.custom ?? false, reload: load, set: (v: WorkingHours) => who && setData({ who, value: v }) };
}

/** The stretches worked on a day: none on a day off. */
export const rangesOf = (day: DayHours): TimeRange[] => (day.off ? [] : day.slots?.length ? day.slots : [{ start: day.start, end: day.end }]);

/** That weekday of a week, for a date. */
export const dayHoursOn = (week: DayHours[] | null, day: Date): DayHours | null => week?.[weekdayIndex(day)] ?? null;
