import { api, API_URL, getErrorMessage } from '../api';
import type { UserRole } from '../../types';

/** One of my personal access tokens for AI apps. The token itself is only ever in the answer that creates it. */
export interface AiToken {
  id: string;
  name: string;
  /** Its last four characters. */
  hint: string;
  created_at: string;
  expires_at: string | null;
  last_used_at: string | null;
  expired: boolean;
}

export interface MyAi {
  /** May I use AI apps right now (an admin turns this on)? */
  enabled: boolean;
  tokens: AiToken[];
}

export type TokenExpiry = '30' | '90' | 'never';

export interface AiSettings {
  enabled: boolean;
  roles: Record<UserRole, boolean>;
}

export interface AiLogRow {
  id: string;
  user_id: string;
  user_name: string;
  role: UserRole;
  app: string;
  tool: string;
  at: string;
}

async function call<T>(fn: () => Promise<{ data: T }>, fallback: string): Promise<T> {
  try {
    return (await fn()).data;
  } catch (err) {
    throw new Error(getErrorMessage(err, fallback));
  }
}

/** Where an AI app connects: the API server's own address, at /mcp. */
export const mcpUrl = (apiUrl: string = API_URL): string => new URL(`${apiUrl.replace(/\/api\/v1\/?$/, '')}/mcp`, window.location.origin).toString();

export const aiApi = {
  mine: () => call<MyAi>(() => api.get('/me/ai-tokens'), 'Could not load your AI tokens'),
  create: (name: string, expires: TokenExpiry) => call<AiToken & { token: string }>(() => api.post('/me/ai-tokens', { name, expires }), 'Could not create the token'),
  revoke: (id: string) => call<void>(() => api.delete(`/me/ai-tokens/${id}`), 'Could not revoke the token'),
  settings: () => call<AiSettings>(() => api.get('/ai/settings'), 'Could not load the AI settings'),
  saveSettings: (settings: AiSettings) => call<AiSettings>(() => api.put('/ai/settings', settings), 'Could not save the AI settings'),
  log: (skip: number, limit: number) => call<{ items: AiLogRow[]; total: number }>(() => api.get('/ai/log', { params: { skip, limit } }), 'Could not load the AI access log')
};
