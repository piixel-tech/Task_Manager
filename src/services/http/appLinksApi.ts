import { api, getErrorMessage } from '../api';
import type { ApiTask } from './taskApi';

/** A connected app whose files can be attached to a task. */
export interface LinkApp {
  key: string;
  name: string;
  /** Offers a file picker; otherwise the person pastes the link. */
  can_browse: boolean;
  /** Which connections this person can attach from: the company's and/or their own. */
  sources: LinkSource[];
}

export type LinkSource = 'company' | 'personal';

/** A file in a connected app, linked to a task. */
export interface AppLink {
  provider: string;
  provider_name: string;
  external_id: string;
  name: string;
  view_url: string;
  scope?: LinkSource | null;
  /** "reconnect": the connection it was linked through was removed or needs reconnecting. */
  state?: 'ok' | 'reconnect';
}

/** What to link: a pasted address, or the id of a file picked in the app's browser. The server reads the rest from the app. */
export interface LinkInput {
  provider: string;
  url?: string;
  external_id?: string;
  source?: LinkSource;
}

/** One row of an app's file picker. A container (`kind` other than "file") opens with `{ <kind>_id: id }`. */
export interface PickItem {
  id: string;
  name: string;
  kind: string;
}

async function call<T>(fn: () => Promise<{ data: T }>, fallback: string): Promise<T> {
  try {
    return (await fn()).data;
  } catch (err) {
    throw new Error(getErrorMessage(err, fallback));
  }
}

export const appLinksApi = {
  /** The apps this company has connected and whose files can be attached. */
  apps: () => call<LinkApp[]>(() => api.get('/app-links/apps'), 'Could not load the connected apps'),
  browse: (provider: string, params: Record<string, string> = {}, source?: LinkSource) =>
    call<{ level: string; items: PickItem[] }>(() => api.get(`/app-links/${provider}/browse`, { params: { ...params, source } }), 'Could not load the files'),
  link: (taskId: string, input: LinkInput) => call<ApiTask>(() => api.post(`/tasks/${taskId}/app-links`, input), 'Could not link the file'),
  unlink: (taskId: string, provider: string, externalId: string) =>
    call<ApiTask>(() => api.delete(`/tasks/${taskId}/app-links`, { params: { provider, external_id: externalId } }), 'Could not unlink the file')
};
