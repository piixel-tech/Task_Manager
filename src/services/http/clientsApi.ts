import { api, getErrorMessage } from '../api';
import type { UserBrief } from './projectApi';

export type ClientStatus = 'invited' | 'active' | 'removed';

/** One line of a project's Clients tab: an open invitation, or someone who is (or was) on the project. */
export interface ProjectClientRow {
  status: ClientStatus;
  invite_id: string | null;
  user_id: string | null;
  name: string;
  email: string;
  client_company: string;
  invited_by: UserBrief | null;
  joined_at: string | null;
  last_active: string | null;
  expires_at: string | null;
  expired: boolean;
}

/** Sent once, when an invitation is made or resent: the link can't be shown again afterwards. */
export interface ClientInviteLink {
  invite_id: string;
  token: string;
  name: string;
  email: string;
  project_name: string;
  expires_at: string;
}

export interface AdminClient {
  id: string;
  name: string;
  email: string;
  avatar_url: string | null;
  client_company: string;
  is_active: boolean;
  projects: { id: string; name: string }[];
  last_active: string | null;
}

export interface ClientInvitePreview {
  name: string;
  email: string;
  project_name: string;
  invited_by: string | null;
  expires_at: string;
  has_account: boolean;
}

async function call<T>(fn: () => Promise<{ data: T }>, fallback: string): Promise<T> {
  try {
    return (await fn()).data;
  } catch (err) {
    throw new Error(getErrorMessage(err, fallback));
  }
}

export const clientInviteUrl = (token: string) => `${window.location.origin}/client-invite/${token}`;

export const clientsApi = {
  forProject: (projectId: string) => call<ProjectClientRow[]>(() => api.get(`/projects/${projectId}/clients`), 'Could not load the clients'),
  invite: (projectId: string, body: { name: string; email: string; client_company: string }) =>
    call<ClientInviteLink>(() => api.post(`/projects/${projectId}/client-invites`, body), 'Could not create the invitation'),
  resend: (inviteId: string) => call<ClientInviteLink>(() => api.post(`/client-invites/${inviteId}/resend`), 'Could not make a new link'),
  revoke: (inviteId: string) => call<void>(() => api.delete(`/client-invites/${inviteId}`), 'Could not revoke the invitation'),
  remove: (projectId: string, userId: string) => call<void>(() => api.delete(`/projects/${projectId}/clients/${userId}`), 'Could not remove the client'),

  /** Admin > Clients. */
  all: () => call<AdminClient[]>(() => api.get('/clients'), 'Could not load the clients'),
  removeFromProject: (userId: string, projectId: string) => call<void>(() => api.delete(`/clients/${userId}/projects/${projectId}`), 'Could not remove the client'),
  removeAccess: (userId: string) => call<void>(() => api.delete(`/clients/${userId}/access`), 'Could not remove the access'),

  /** The invite link's own page. */
  preview: (token: string) => call<ClientInvitePreview>(() => api.post('/client-invites/preview', { token }), 'This invite link is not valid'),
  accept: (token: string, name: string, password: string) =>
    call<{ project_id: string }>(() => api.post('/client-invites/accept', { token, name, password }), 'Could not create your account'),
  join: (token: string) => call<{ project_id: string }>(() => api.post('/client-invites/join', { token }), 'Could not add the project'),

  setSubfolderVisible: (subfolderId: string, visible: boolean) =>
    call<unknown>(() => api.patch(`/subfolders/${subfolderId}/client-visibility`, { client_visible: visible }), 'Could not change what clients see')
};
