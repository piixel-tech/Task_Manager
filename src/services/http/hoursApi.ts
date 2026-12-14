import { api, getErrorMessage } from '../api';

export interface TimeRange {
  /** "HH:MM", office time. */
  start: string;
  end: string;
}

export interface DayHours extends TimeRange {
  off: boolean;
  /** Only for a day worked in several stretches; `start` and `end` are then the first start and the last end. */
  slots?: TimeRange[];
}

export interface WorkingHours {
  /** Seven days, Monday first. */
  days: DayHours[];
  /** False: these are the workspace's hours. */
  custom: boolean;
}

async function call<T>(fn: () => Promise<{ data: T }>, fallback: string): Promise<T> {
  try {
    return (await fn()).data;
  } catch (err) {
    throw new Error(getErrorMessage(err, fallback));
  }
}

export const hoursApi = {
  mine: () => call<WorkingHours>(() => api.get('/me/working-hours'), 'Could not load your working hours'),
  /** `null` goes back to following the workspace hours. */
  save: (days: DayHours[] | null) => call<WorkingHours>(() => api.put('/me/working-hours', { days }), 'Could not save your working hours'),
  of: (userId: string) => call<WorkingHours>(() => api.get(`/users/${userId}/working-hours`), 'Could not load the working hours')
};
