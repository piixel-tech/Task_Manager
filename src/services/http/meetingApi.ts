import { api, getErrorMessage } from '../api';
import type { ClientPerson } from './clientWorkApi';
import type { Ref, Slot } from './portalApi';

export type MeetingRequestStatus = 'pending' | 'suggested' | 'accepted' | 'cancelled';

/** A client asking a project's heads for a meeting. The `can_*` flags say what the signed-in person may do with it. */
export interface MeetingRequest {
  id: string;
  project: Ref;
  client: ClientPerson;
  client_company: string;
  title: string;
  note: string;
  slots: Slot[];
  status: MeetingRequestStatus;
  suggested_by: ClientPerson | null;
  suggested_slots: Slot[];
  reply: string;
  answered_by: ClientPerson | null;
  meeting: Slot | null;
  meet_url: string;
  created_at: string;
  can_accept: boolean;
  can_suggest: boolean;
  can_cancel: boolean;
}

async function call<T>(fn: () => Promise<{ data: T }>, fallback: string): Promise<T> {
  try {
    return (await fn()).data;
  } catch (err) {
    throw new Error(getErrorMessage(err, fallback));
  }
}

export const meetingApi = {
  list: (projectId?: string) =>
    call<MeetingRequest[]>(() => api.get('/meeting-requests', { params: { project_id: projectId } }), 'Could not load the meeting requests'),
  create: (body: { project_id: string; title: string; note: string; slots: Slot[] }) =>
    call<MeetingRequest>(() => api.post('/meeting-requests', body), 'Could not send the request'),
  accept: (id: string, start: string) => call<MeetingRequest>(() => api.post(`/meeting-requests/${id}/accept`, { start }), 'Could not accept that time'),
  suggest: (id: string, slots: Slot[], note: string) =>
    call<MeetingRequest>(() => api.post(`/meeting-requests/${id}/suggest`, { slots, note }), 'Could not suggest another time'),
  withdraw: (id: string) => call<MeetingRequest>(() => api.delete(`/meeting-requests/${id}`), 'Could not withdraw the request')
};
