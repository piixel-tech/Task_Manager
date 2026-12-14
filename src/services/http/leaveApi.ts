import { api, getErrorMessage } from '../api';
import type { UserBrief } from './projectApi';

export type LeaveType = 'leave' | 'wfh';
export type LeaveDuration = 'full' | 'first_half' | 'second_half';
export type LeaveStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

export interface LeaveRequest {
  id: string;
  user: UserBrief;
  company_id: string;
  company_name: string;
  type: LeaveType;
  /** YYYY-MM-DD */
  start_date: string;
  /** YYYY-MM-DD, never before start_date. */
  end_date: string;
  /** A half day only when start_date === end_date. */
  duration: LeaveDuration;
  reason: string;
  /** The admin it was sent to. */
  admin: UserBrief;
  /** Everyone it was sent to; any one of them can decide it. */
  admins?: UserBrief[];
  status: LeaveStatus;
  reject_reason: string | null;
  created_at: string;
  decided_at: string | null;
  decided_by: UserBrief | null;
  /** What it was when it was cancelled. */
  cancelled_from?: 'pending' | 'approved' | null;
  /** The person's hours on the first day: where a half day splits. */
  work_start?: string | null;
  work_end?: string | null;
  /** When the employee was shown the decision popup (set once, so no device shows it again). */
  decision_seen_at?: string | null;
}

/** An admin a request can be sent to, with their company (the picker groups by it). */
export interface LeaveApprover extends UserBrief {
  company_name: string;
}

export interface LeaveRequestInput {
  type: LeaveType;
  start_date: string;
  end_date: string;
  duration: LeaveDuration;
  reason: string;
  /** One or more admins; any one of them can decide. */
  admin_ids: string[];
}

async function call<T>(fn: () => Promise<{ data: T }>, fallback: string): Promise<T> {
  try {
    return (await fn()).data;
  } catch (err) {
    throw new Error(getErrorMessage(err, fallback));
  }
}

export const leaveApi = {
  /** Every active admin, all companies, my own company first: the "send to" choices. */
  admins: () => call<LeaveApprover[]>(() => api.get('/leave-requests/admins'), 'Could not load the admins'),
  create: (input: LeaveRequestInput) => call<LeaveRequest>(() => api.post('/leave-requests', input), 'Could not send the request'),
  /** My requests, newest first. */
  mine: () => call<LeaveRequest[]>(() => api.get('/leave-requests/mine'), 'Could not load your requests'),
  /** Admin: the requests sent to me, newest first. */
  inbox: (filter: { status?: LeaveStatus; companyId?: string; limit?: number } = {}) =>
    call<LeaveRequest[]>(
      () => api.get('/leave-requests', { params: { status: filter.status, company_id: filter.companyId, limit: filter.limit } }),
      'Could not load the leave requests'
    ),
  /** Admin: only the admin it was sent to, only while pending. */
  approve: (id: string) => call<LeaveRequest>(() => api.post(`/leave-requests/${id}/approve`), 'Could not approve the request'),
  /** Admin: the reason is required and goes to the employee. */
  reject: (id: string, reason: string) => call<LeaveRequest>(() => api.post(`/leave-requests/${id}/reject`, { reason }), 'Could not reject the request'),
  /** Only while it is pending. */
  /** Remove my own request from my list (pending, rejected or cancelled). An approved one has to be cancelled first. */
  remove: async (id: string): Promise<void> => {
    await call(() => api.delete(`/leave-requests/${id}`), 'Could not delete the request');
  },
  /** The decision popup was shown or dismissed: remembered on the server so it never appears again. */
  markSeen: async (id: string): Promise<void> => {
    await call(() => api.post(`/leave-requests/${id}/seen`), 'Could not save that');
  },
  /** Pending, or approved but not started yet. It stays on record as "cancelled". */
  cancel: async (id: string): Promise<void> => {
    await call(() => api.post(`/leave-requests/${id}/cancel`), 'Could not cancel the request');
  }
};
