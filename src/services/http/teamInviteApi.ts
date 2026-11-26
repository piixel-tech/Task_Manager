import { api, getErrorMessage } from '../api';

export interface TeamInvite {
  id: string;
  name: string;
  email: string;
  role: 'admin' | 'employee';
  company_id: string;
  title: string;
  /** Invited = the link still works; Expired = its 7 days are over (resend makes a new one). */
  status: 'invited' | 'expired';
  expires_at: string;
  sent_at: string;
  created_at: string;
}

export interface TeamInviteInput {
  name: string;
  email: string;
  company_id: string;
  role: 'admin' | 'employee';
  title: string;
}

export type InvitePreview =
  | { valid: true; name: string; email: string; company: string; role: string; title: string }
  | { valid: false; reason: 'invalid' | 'used' | 'expired' };

/** The invitation link is no longer usable (expired, cancelled or already used). */
export class InviteGoneError extends Error {}

async function call<T>(fn: () => Promise<{ data: T }>, fallback: string): Promise<T> {
  try {
    return (await fn()).data;
  } catch (err) {
    throw new Error(getErrorMessage(err, fallback));
  }
}

export const teamInviteApi = {
  /** Admin: invitations that are waiting or expired. */
  list: () => call<TeamInvite[]>(() => api.get('/team-invites'), 'Could not load the invitations'),
  create: (input: TeamInviteInput) => call<TeamInvite>(() => api.post('/team-invites', input), 'Could not send the invitation'),
  resend: (id: string) => call<TeamInvite>(() => api.post(`/team-invites/${id}/resend`), 'Could not resend the invitation'),
  cancel: (id: string) => call<void>(() => api.delete(`/team-invites/${id}`), 'Could not cancel the invitation'),

  /** Public: what the emailed link is for. */
  preview: async (token: string): Promise<InvitePreview> => {
    const d = await call<{ valid: boolean; reason: 'invalid' | 'used' | 'expired' | null; name: string; email: string; company: string; role: string; title: string }>(
      () => api.post('/team-invites/preview', { token }),
      'Could not check this link. Try again.'
    );
    return d.valid ? { valid: true, name: d.name, email: d.email, company: d.company, role: d.role, title: d.title } : { valid: false, reason: d.reason ?? 'invalid' };
  },
  /** Public: confirm the name, choose a password. They sign in afterwards. */
  accept: async (token: string, name: string, password: string): Promise<void> => {
    try {
      await api.post('/team-invites/accept', { token, name, password });
    } catch (err) {
      if ((err as { response?: { status?: number } }).response?.status === 410) throw new InviteGoneError('This invitation has expired, was cancelled or was already used.');
      throw new Error(getErrorMessage(err, 'Could not join. Try again.'));
    }
  }
};
