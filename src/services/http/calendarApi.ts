import { api, getErrorMessage } from '../api';
import type { DayStatus } from '../../features/status/statusMeta';

/** Which half of a half day: the morning (first), or after lunch (second). */
export type HalfOfDay = 'first' | 'second';

/** The remaining hours worked on a WFH / half day (HH:MM, office time), recorded beside the status. */
export interface PresentSlot {
  present_from?: string | null;
  present_to?: string | null;
  present_minutes?: number;
}

/** Why the whole day can't be marked Present today. */
export interface DayRestriction {
  kind: DayStatus;
  source: 'status' | 'request';
  /** The half that is leave / WFH; null = the whole day. */
  off_half: HalfOfDay | null;
  allow_slot: boolean;
  message: string;
}

export interface MyToday extends PresentSlot {
  /** That person's hours that day: where a half day splits. */
  work_start?: string | null;
  work_end?: string | null;
  /** Set by an approved leave / WFH request, so nobody is asked. */
  from_request?: boolean;
  /** The day has been submitted: only an admin can change it now. */
  locked?: boolean;
  date: string;
  status: DayStatus | null;
  half?: HalfOfDay | null;
  restriction?: DayRestriction | null;
}

export interface TodayRow extends PresentSlot {
  /** That person's hours that day: where a half day splits. */
  work_start?: string | null;
  work_end?: string | null;
  user_id: string;
  name: string;
  avatar_url: string | null;
  company_id: string | null;
  role: string;
  /** Job title from their profile (may be empty). */
  title?: string;
  status: DayStatus | null;
  /** The login time that day (ISO). */
  login_at?: string | null;
  /** Present / half day: minutes after (+) or before (-) the workspace start time. */
  late_minutes?: number | null;
  /** Why there is no status: "Weekly off", "Holiday" or "Approved leave". */
  note?: string | null;
  half?: HalfOfDay | null;
  /** An admin changed this day. */
  edited?: boolean;
  is_head: boolean;
}

/** One admin edit of a day: what it was and what it became. */
export interface StatusEditLog {
  by_name: string;
  at: string;
  from_status: DayStatus | null;
  to_status: DayStatus;
  from_login_at: string | null;
  to_login_at: string | null;
  from_half: HalfOfDay | null;
  to_half: HalfOfDay | null;
  note: string | null;
}

export interface StatusEntry extends PresentSlot {
  /** That person's hours that day: where a half day splits. */
  work_start?: string | null;
  work_end?: string | null;
  user_id: string;
  date: string;
  status: DayStatus;
  login_at?: string | null;
  late_minutes?: number | null;
  half?: HalfOfDay | null;
  /** Not a stored status: the day is covered by approved leave (shown as an approved holiday). */
  approved_leave?: boolean;
  /** "Edited by admin": an admin changed this day. */
  edited?: boolean;
  edited_by_name?: string | null;
  edit_note?: string | null;
  /** The whole log; only admins get it. */
  edits?: StatusEditLog[];
}

export interface MonthPerson {
  user_id: string;
  name: string;
  company: string;
  working_days: number;
  present: number;
  wfh: number;
  half_day: number;
  leave: number;
  absent: number;
  late_count: number;
  avg_login: string | null;
}

export interface MonthSummary {
  month: string;
  work_start: string;
  people: MonthPerson[];
}

export interface StatusEditInput {
  status: DayStatus;
  /** HH:MM, office time. */
  login_time?: string;
  half?: HalfOfDay;
  note?: string;
}

export interface Booking {
  id: string;
  host_user_id: string;
  /** null when I am not in the meeting. */
  booked_by: string | null;
  /** A client booked it: confirmed, nobody is asked to answer. */
  by_client?: boolean;
  /** The client's name, when one booked it. */
  booked_by_name?: string;
  start: string;
  end: string;
  title: string;
  note: string;
  /** The Google Meet link, once Google has made one. Empty for people who are not in the meeting. */
  meet_url?: string;
  /** Guests invited through Google besides the host and the booker (only for people in the meeting). */
  attendees?: { email: string; name: string; user_id: string | null }[];
}

export interface BookingRespondInput {
  response: 'accepted' | 'declined' | 'suggested';
  note?: string;
  suggested_start?: string;
  suggested_end?: string;
}

export interface BookingResponse {
  user_id: string;
  name: string;
  response: 'accepted' | 'declined' | 'suggested';
  note: string;
  suggested_start: string | null;
  suggested_end: string | null;
  created_at: string;
}

export interface BookingInput {
  host_user_id: string;
  start: string;
  end: string;
  title: string;
  note: string;
  /** Teammates by id, anyone else by email. Google emails each an invitation with the Meet link. */
  attendees?: ({ user_id: string } | { email: string })[];
}

/** Run a request and surface the backend's message (e.g. "That slot overlaps...") as an Error. */
async function call<T>(fn: () => Promise<{ data: T }>, fallback: string): Promise<T> {
  try {
    return (await fn()).data;
  } catch (err) {
    throw new Error(getErrorMessage(err, fallback));
  }
}

export const statusApi = {
  myToday: () => call<MyToday>(() => api.get('/daily-status/me/today'), 'Could not load your status'),
  setToday: (status: DayStatus, half?: HalfOfDay) =>
    call<StatusEntry>(() => api.put('/daily-status/today', half ? { status, half } : { status }), 'Could not save your status'),
  /** Present for the remaining hours of a WFH / half day: the status stays, the slot is recorded beside it. */
  setPresentSlot: (from_time: string, to_time: string) =>
    call<StatusEntry>(() => api.put('/daily-status/today/present-slot', { from_time, to_time }), 'Could not save your hours'),
  /** Admin: set anyone's status and login time for a day. The day is marked "edited by admin". */
  editDay: (userId: string, day: string, input: StatusEditInput) =>
    call<StatusEntry>(() => api.put(`/daily-status/users/${userId}/${day}`, input), 'Could not edit this day'),
  /** `attendance`: employees only (an admin has no status). */
  overview: (date?: string, attendance?: boolean) =>
    call<TodayRow[]>(() => api.get('/daily-status', { params: { date, attendance: attendance || undefined } }), 'Could not load the team status'),
  /** Admin: one summary per employee for a month. */
  monthSummary: (month: string) => call<MonthSummary>(() => api.get('/daily-status/month-summary', { params: { month } }), 'Could not load the month summary'),
  /** Everyone's statuses in a date range (the calendar's team view and day popover). */
  team: (from: string, to: string) =>
    call<StatusEntry[]>(() => api.get('/daily-status/team', { params: { from, to } }), 'Could not load the team calendar'),
  range: (userId: string, from: string, to: string) =>
    call<StatusEntry[]>(
      () => api.get(`/daily-status/users/${userId}`, { params: { from, to } }),
      'Could not load statuses'
    )
};

export interface Availability {
  /** That person's hours that day: where a half day splits. */
  work_start?: string | null;
  work_end?: string | null;
  host_user_id: string;
  date: string;
  minutes: number;
  /** Start times the host can be booked at: inside the workspace hours, on a working day, not in their off half. */
  slots: { start: string; end: string }[];
  note: string | null;
}

export const bookingApi = {
  /** The free start times for one day, worked out by the server (the page never decides what can be booked). */
  availability: (hostUserId: string, date: string, minutes: number) =>
    call<Availability>(() => api.get('/bookings/availability', { params: { host_user_id: hostUserId, date, minutes } }), 'Could not load the free times'),
  list: (hostUserId: string, from: string, to: string) =>
    call<Booking[]>(
      () => api.get('/bookings', { params: { host_user_id: hostUserId, from, to } }),
      'Could not load bookings'
    ),
  create: (input: BookingInput) => call<Booking>(() => api.post('/bookings', input), 'Could not book the slot'),
  cancel: (id: string) => call<void>(() => api.delete(`/bookings/${id}`), 'Could not cancel the booking'),
  /** A person who was put in a booking accepts, declines or suggests another time. */
  respond: (id: string, input: BookingRespondInput) => call<BookingResponse>(() => api.post(`/bookings/${id}/respond`, input), 'Could not send your answer'),
  responses: (id: string) => call<BookingResponse[]>(() => api.get(`/bookings/${id}/responses`), 'Could not load the answers')
};
