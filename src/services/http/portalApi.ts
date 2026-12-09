import { api, getErrorMessage } from '../api';
import type { UserBrief } from './projectApi';
import type { ApprovalItem } from './chatApi';
import type { Deliverables } from './deliverableApi';
import type { Requirement } from './requirementApi';
import type { ActivityEntry, ActivityInput, ActivityList } from './activityApi';

export interface Ref {
  id: string;
  name: string;
}

export interface PortalProject {
  id: string;
  name: string;
  company_id: string;
  subfolders: Ref[];
  /** The team a client can book meetings with. */
  team: { user: UserBrief; is_head: boolean }[];
}

export interface PortalSummary {
  month: string;
  pending_approvals: number;
  approvals: ApprovalItem[];
  deliverables: { total: number; done: number; remaining: number; progress: number };
  latest_requirements: Requirement[];
  /** Deliverables per stage across all of the client's projects. */
  stages: Record<string, number>;
  projects: { id: string; name: string; total: number; done: number; progress: number }[];
}

export interface PortalDeliverables {
  project: Ref;
  subfolder: Ref;
  deliverables: Deliverables;
}

/** One dated thing on the client's calendar. */
export interface CalendarEvent {
  kind: 'task' | 'deliverable' | 'approval' | 'meeting';
  id: string;
  title: string;
  /** YYYY-MM-DD */
  date: string;
  start: string | null;
  end: string | null;
  subfolder: Ref | null;
  done: boolean;
  meet_url: string;
  /** Deliverables: the tracker month they are in. */
  month: string | null;
}

export interface Slot {
  start: string;
  end: string;
}

export interface Availability {
  host_user_id: string;
  date: string;
  minutes: number;
  slots: Slot[];
  /** Why there are no slots, when that is the case. */
  note: string | null;
}

async function call<T>(fn: () => Promise<{ data: T }>, fallback: string): Promise<T> {
  try {
    return (await fn()).data;
  } catch (err) {
    throw new Error(getErrorMessage(err, fallback));
  }
}

export interface AvailabilityBlock {
  start: string;
  end: string;
  /** "busy": a meeting or busy event (no title, no guests). "unavailable": leave, a half day, a break or a day off (no reason). */
  kind: 'busy' | 'unavailable';
}
export interface AvailabilityDay {
  date: string;
  /** "HH:MM", office time. */
  work_start: string | null;
  work_end: string | null;
  off: boolean;
  blocks: AvailabilityBlock[];
}
export interface PersonAvailability {
  id: string;
  name: string;
  avatar_url: string | null;
  days: AvailabilityDay[];
}

export const portalApi = {
  /** When the project team (the people of the subfolders this client can see) is free or busy: never why, never with whom. At most 14 days. */
  teamAvailability: (from: string, to: string) =>
    call<PersonAvailability[]>(() => api.get('/portal/team-availability', { params: { from, to } }), 'Could not load the team calendar'),
  projects: () => call<PortalProject[]>(() => api.get('/portal/projects'), 'Could not load your projects'),
  /** The client's own mid-way changes for a subfolder (with the team's replies). */
  changes: (subfolderId: string) => call<ActivityList>(() => api.get(`/portal/subfolders/${subfolderId}/changes`), 'Could not load the mid-way changes'),
  postChange: (subfolderId: string, input: ActivityInput) =>
    call<ActivityEntry>(() => api.post(`/portal/subfolders/${subfolderId}/changes`, input), 'Could not post that'),
  summary: () => call<PortalSummary>(() => api.get('/portal/summary'), 'Could not load your summary'),
  deliverables: (month: string, since?: string) =>
    call<PortalDeliverables[]>(() => api.get('/portal/deliverables', { params: { month, since } }), 'Could not load the deliverables'),
  /** Records this visit and says when the one before was (null: never). */
  deliverablesSeen: () => call<{ previous: string | null }>(() => api.post('/portal/deliverables/seen'), 'Could not load the deliverables'),
  calendar: (projectId: string, from: string, to: string, subfolderId?: string) =>
    call<CalendarEvent[]>(
      () => api.get(`/portal/projects/${projectId}/calendar`, { params: { from, to, subfolder_id: subfolderId } }),
      'Could not load the calendar'
    ),
  availability: (hostUserId: string, date: string, minutes: number) =>
    call<Availability>(
      () => api.get('/bookings/availability', { params: { host_user_id: hostUserId, date, minutes } }),
      'Could not load free times'
    )
};
