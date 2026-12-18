import { api, getErrorMessage } from '../api';
import type { ApiTask } from './taskApi';

export interface FrameioConfig {
  account_name: string;
  company: string;
  /** How many Frame.io workspaces send us comments. */
  webhooks: number;
  webhook_error: string | null;
}

export interface ChangeReply {
  comment_id: string;
  text: string;
  author_name: string;
  is_team: boolean;
  created_at: string;
}

/** One change a client asked for in a Frame.io comment. */
export interface ClientChange {
  id: string;
  task_id: string;
  /** Which linked video the comment is on. */
  file_id: string;
  text: string;
  author_name: string;
  author_email: string;
  /** hh:mm:ss, empty for a comment that isn't on a moment of the video. */
  timecode: string;
  seconds: number | null;
  /** Opens the video at that moment. */
  link: string;
  file_name: string;
  done: boolean;
  replies: ChangeReply[];
  created_at: string;
}

export interface BrowseItem {
  id: string;
  name: string;
  kind: 'workspace' | 'project' | 'folder' | 'file';
}

export interface BrowseResult {
  level: 'workspace' | 'project' | 'folder';
  items: BrowseItem[];
}

async function call<T>(fn: () => Promise<{ data: T }>, fallback: string): Promise<T> {
  try {
    return (await fn()).data;
  } catch (err) {
    throw new Error(getErrorMessage(err, fallback));
  }
}

export const frameioApi = {
  /** One level of the file picker: workspaces, then projects, then folders and files. */
  browse: (params: { workspace_id?: string; project_id?: string; folder_id?: string } = {}) =>
    call<BrowseResult>(() => api.get('/integrations/frameio/browse', { params }), 'Could not load Frame.io'),
  /** Link a video by pasted address or by the id of a picked file. */
  link: (taskId: string, input: { url?: string; file_id?: string }) =>
    call<ApiTask>(() => api.put(`/tasks/${taskId}/frameio`, input), 'Could not link the video'),
  unlink: (taskId: string) => call<ApiTask>(() => api.delete(`/tasks/${taskId}/frameio`), 'Could not unlink the video'),
  changes: (taskId: string) => call<ClientChange[]>(() => api.get(`/tasks/${taskId}/client-changes`), 'Could not load the client changes'),
  tick: (taskId: string, changeId: string, done: boolean) =>
    call<ClientChange>(() => api.patch(`/tasks/${taskId}/client-changes/${changeId}`, { done }), 'Could not update the change')
};
