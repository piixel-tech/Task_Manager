import { api, getErrorMessage } from '../api';

/** One of my own sign-ins. */
export interface MySession {
  id: string;
  browser: string;
  os: string;
  /** Desktop, Mobile or Tablet. */
  device: string;
  ip: string;
  /** Roughly where the address is ("Mumbai, India"); empty when unknown. */
  location: string;
  /** When I signed in. */
  created_at: string;
  last_seen_at: string;
  ended_at: string | null;
  active: boolean;
  /** The device this was asked from. */
  current: boolean;
}

export interface MySessions {
  active: MySession[];
  /** Sign-ins that have ended, newest first: the login history. */
  recent: MySession[];
}

async function call<T>(fn: () => Promise<{ data: T }>, fallback: string): Promise<T> {
  try {
    return (await fn()).data;
  } catch (err) {
    throw new Error(getErrorMessage(err, fallback));
  }
}

export const sessionApi = {
  mine: () => call<MySessions>(() => api.get('/auth/sessions'), 'Could not load your sign-ins'),
  end: (id: string) => call<{ signed_out: number }>(() => api.delete(`/auth/sessions/${id}`), 'Could not sign that device out'),
  endOthers: () => call<{ signed_out: number }>(() => api.post('/auth/sessions/logout-others'), 'Could not sign out the other devices')
};
