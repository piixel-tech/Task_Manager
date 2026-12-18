import axios from 'axios';
import type { AppLink, LinkInput } from './appLinksApi';
import { api, API_URL, getErrorMessage, NetworkError, tokenStore } from '../api';
import { runJob } from '../jobs';
import { usePreviewStore } from '../../store/usePreviewStore';
import type { UserBrief } from './projectApi';
import type { DriveMeta } from './googleApi';

export type ApiTaskStatus = 'todo' | 'in_progress' | 'submitted' | 'changes_requested' | 'approved';
export type ApiPriority = 'low' | 'medium' | 'high' | 'urgent';

export interface ApprovalBadge {
  kind: 'waiting_head' | 'waiting_admin' | 'waiting_client' | 'client_approved' | 'client_rejected';
  /** Why the client rejected it. */
  reason: string | null;
}

export interface Asset {
  id: string;
  owner_id: string;
  name: string;
  mime: string;
  size: number;
  kind: 'upload' | 'link';
  /** Uploads: a path on the API (needs auth to download). Links: the external address. */
  url: string;
  /** Set for files attached from Google Drive (they are `link`s everywhere else). */
  drive?: DriveMeta | null;
  /** A chat sticker / GIF: what it was picked from (GIPHY), so it can be starred again. */
  giphy?: { id: string; kind: 'gif' | 'sticker'; title: string; preview_url: string; url: string; width: number; height: number } | null;
  created_at: string;
}

export interface ApiTask {
  id: string;
  project_id: string;
  project_name: string;
  subfolder_id: string;
  subfolder_name: string;
  title: string;
  /** HTML from the rich editor when `description_html`, otherwise plain text. */
  description: string;
  description_html: boolean;
  /** Always plain. */
  description_text: string;
  /** The chat message it was created from (only when you are in that chat). */
  source: { group_id: string; group_name: string; message_id: string } | null;
  /** The project requirement it was made from (only when you can open requirements). */
  requirement: { id: string; title: string; project_id: string } | null;
  /** Open mid-way changes: the badge on task cards. */
  unresolved_changes: number;
  /** Files from connected apps (Frame.io videos, Dropbox, ...) linked to this task. */
  app_links?: AppLink[];
  /** The first Frame.io video this task is about. */
  frameio?: { file_id: string; name: string; view_url: string } | null;
  /** Client change requests from Frame.io: still to do, and all of them. */
  client_changes_open?: number;
  client_changes_total?: number;
  /** The first assignee. */
  assignee: UserBrief | null;
  /** Everyone on the task, each with their own status, progress and timer. */
  assignees?: { user: UserBrief; status: ApiTaskStatus; progress: number; timer_running: boolean }[];
  /** How many assignees are approved ("2/3 done"), and how many there are. */
  assignees_done?: number;
  assignees_total?: number;
  /** The viewer's own status when they are one of several assignees. `status` is already theirs; this is the task's own. */
  my_status?: ApiTaskStatus | null;
  overall_status?: ApiTaskStatus | null;
  created_by: UserBrief | null;
  start_date?: string | null;
  due_date: string | null;
  priority: ApiPriority;
  status: ApiTaskStatus;
  progress: number;
  assets: Asset[];
  /** Includes a session that is running right now. */
  total_seconds: number;
  timer_running: boolean;
  timer_started_at: string | null;
  created_at: string;
  can_edit: boolean;
  /** Details and assets: also the task's creator and its assignee. Deleting and reassigning stay with `can_edit`. */
  can_edit_details?: boolean;
  /** False when the task is hidden from the project's clients; whoever may edit it can change that. */
  client_visible?: boolean;
  can_set_client_visibility?: boolean;
  can_work: boolean;
  /** The submission awaiting a decision, and whether the viewer may decide it. */
  pending_review_id: string | null;
  can_review: boolean;
  review_rounds: number;
  /** On the task (created it, assigned to it, or picked to review it): only they can open its details. Others see the card only. */
  can_open: boolean;
  /** Where its sign-off stands. */
  approval_badges?: ApprovalBadge[];
}

export interface TaskInput {
  subfolder_id: string;
  title: string;
  description: string;
  /** `description` is HTML from the rich editor. */
  html?: boolean;
  /** One or more people: each works, submits and is reviewed on their own. */
  assignee_ids: string[];
  start_date?: string | null;
  due_date: string | null;
  priority: ApiPriority;
  asset_ids: string[];
  /** Files from connected apps, read and saved by the server when the task is created. */
  app_links?: LinkInput[];
  /** Turn this chat message into the task (its file is attached as a copy). */
  from_message_id?: string;
  /** Turn this project requirement into the task: its files and links are shared (pass them in asset_ids), not copied. */
  from_requirement_id?: string;
}

export interface TaskFilters {
  project_id?: string;
  subfolder_id?: string;
  assignee_id?: string;
  status?: ApiTaskStatus;
  priority?: ApiPriority;
  mine?: boolean;
  /** A Tasks page view: the server decides which tasks belong to it. */
  scope?: TaskScope;
  /** Title search. */
  q?: string;
  due?: 'overdue' | 'today' | 'week' | 'none';
  limit?: number;
}

/** `mine` and `team` are the admin's views: their own work, and everyone else's. */
export type TaskScope = 'created' | 'assigned' | 'by_me' | 'review' | 'all' | 'mine' | 'team';

/** The four counted groups of a view (completed tasks are not counted) and their sum. */
export interface TaskCounts {
  pending: number;
  upcoming: number;
  in_progress: number;
  overdue: number;
  total: number;
}

/** What the My Tasks filters offer: only the projects and subfolders that hold a task assigned to me. */
export interface MyTaskFilterOptions {
  projects: { id: string; name: string }[];
  subfolders: { id: string; name: string; project_id: string }[];
  /** Admin only: everyone else who holds a task (the Team tasks "Person" filter). */
  people?: { id: string; name: string }[];
}

async function call<T>(fn: () => Promise<{ data: T }>, fallback: string): Promise<T> {
  try {
    return (await fn()).data;
  } catch (err) {
    throw new Error(getErrorMessage(err, fallback));
  }
}

export const taskApi = {
  list: (filters: TaskFilters = {}) => call<ApiTask[]>(() => api.get('/tasks', { params: filters }), 'Could not load tasks'),
  counts: () => call<Record<TaskScope, TaskCounts>>(() => api.get('/tasks/counts'), 'Could not load the task counts'),
  filterOptions: () => call<MyTaskFilterOptions>(() => api.get('/tasks/filter-options'), 'Could not load the filters'),
  get: (id: string) => call<ApiTask>(() => api.get(`/tasks/${id}`), 'Could not load the task'),
  create: (input: TaskInput) =>
    runJob({ title: 'Creating task', run: () => call<ApiTask>(() => api.post('/tasks', input), 'Could not create the task') }),
  update: (id: string, input: Partial<Omit<TaskInput, 'subfolder_id'>>) => {
    const save = () => call<ApiTask>(() => api.patch(`/tasks/${id}`, input), 'Could not save the task');
    // Handing a task to someone is shown in the progress card; other edits stay quiet.
    return input.assignee_ids?.length ? runJob({ title: 'Assigning task', run: save }) : save();
  },
  /** Tasks someone else gave you that you haven't opened yet (the nav badge). */
  unseenCount: async () => (await call<{ count: number }>(() => api.get('/tasks/unseen-count'), 'Could not load')).count,
  markSeen: async (id: string) => {
    await call<void>(() => api.post(`/tasks/${id}/seen`), 'Could not save');
    window.dispatchEvent(new Event('tm:nav-counts'));
  },
  remove: (id: string) => call<void>(() => api.delete(`/tasks/${id}`), 'Could not delete the task'),
  setClientVisible: (id: string, visible: boolean) =>
    call<ApiTask>(() => api.patch(`/tasks/${id}/client-visibility`, { client_visible: visible }), 'Could not change what clients see'),

  setProgress: (id: string, progress: number) =>
    call<ApiTask>(() => api.patch(`/tasks/${id}/progress`, { progress }), 'Could not save the progress'),
  startTimer: (id: string) =>
    call<{ task: ApiTask; stopped_task_id: string | null }>(() => api.post(`/tasks/${id}/timer/start`), 'Could not start the timer'),
  stopTimer: (id: string) => call<ApiTask>(() => api.post(`/tasks/${id}/timer/stop`), 'Could not stop the timer')
};

// --- Attachments (the shared file service) -----------------------------------------------------------
const directLinks = new Map<string, { url: string; until: number }>();

export const assetApi = {
  /**
   * Uploads one file at a time so the progress card can show each (percent, time left, pause, cancel, retry). Resolves when all
   * are in; if the person gives up, whatever was already uploaded is removed again, as the old all-or-nothing upload did.
   */
  upload: async (files: File[]): Promise<Asset[]> => {
    const done: (Asset | undefined)[] = [];
    try {
      return await runJob({
        title: files.length === 1 ? `Uploading ${files[0].name}` : `Uploading ${files.length} files`,
        items: files.map((f) => ({ name: f.name, size: f.size })),
        pausable: true,
        run: async (ctl) => {
          for (let i = 0; i < files.length; i++) {
            while (!done[i]) {
              await ctl.checkpoint();
              try {
                const form = new FormData();
                form.append('files', files[i]);
                const { data } = await api.post<Asset[]>('/files', form, {
                  signal: ctl.signal,
                  onUploadProgress: (e) => ctl.progress(i, e.loaded)
                });
                done[i] = data[0];
                ctl.finish(i);
              } catch (err) {
                if (ctl.interrupted(err)) continue; // paused: the same file starts again after Resume
                if (axios.isAxiosError(err) && !err.response) throw new NetworkError(getErrorMessage(err, `Could not upload ${files[i].name}`));
                throw new Error(getErrorMessage(err, `Could not upload ${files[i].name}`));
              }
            }
          }
          return done as Asset[];
        }
      });
    } catch (err) {
      await Promise.all(done.filter((a): a is Asset => !!a).map((a) => api.delete(`/files/${a.id}`).catch(() => undefined)));
      throw err;
    }
  },
  addLink: (title: string, url: string) =>
    call<Asset>(() => api.post('/files/link', { title, url }), 'Could not add the link'),
  remove: (id: string) => call<void>(() => api.delete(`/files/${id}`), 'Could not remove the attachment'),

  /**
   * Open an attachment. A link opens in a new tab; an upload opens in the shared preview (nothing is downloaded). With `siblings`
   * (the other files shown next to it) the preview can step to the next and previous one.
   */
  open: async (asset: Asset, siblings?: Asset[]): Promise<void> => {
    if (asset.kind === 'link') {
      window.open(asset.url, '_blank', 'noopener,noreferrer');
      return;
    }
    const files = (siblings ?? [asset]).filter((a) => a.kind !== 'link');
    const at = files.findIndex((a) => a.id === asset.id);
    if (at < 0) usePreviewStore.getState().show([asset], 0);
    else usePreviewStore.getState().show(files, at);
  },

  /**
   * A one-hour address of an upload that the browser can load by itself (it shows or saves as it arrives). Null when there is none, and
   * the caller then fetches the bytes the slow way. Remembered for a while, so opening the same file again does not wait.
   */
  directUrl: async (url: string): Promise<string | null> => {
    const id = /^\/api\/v1\/files\/([^/?]+)\/download$/.exec(url)?.[1];
    if (!id) return null;
    const key = `${tokenStore.access}:${id}`; // never reused by another sign-in
    const known = directLinks.get(key);
    if (known && known.until > Date.now()) return known.url;
    try {
      const { data } = await api.get<{ url?: string }>(`/files/${id}/link`);
      if (!data?.url) return null;
      const full = `${API_URL}${data.url}`;
      directLinks.set(key, { url: full, until: Date.now() + 45 * 60_000 });
      return full;
    } catch {
      return null;
    }
  },

  /** Save an upload to the computer. Only the Download buttons call this. A link opens in a new tab. */
  download: async (asset: Pick<Asset, 'url' | 'name'> & { kind?: Asset['kind'] }, onProgress?: (percent: number | null) => void): Promise<void> => {
    if (asset.kind === 'link') {
      window.open(asset.url, '_blank', 'noopener,noreferrer');
      return;
    }
    const direct = await assetApi.directUrl(asset.url);
    if (direct) {
      const link = document.createElement('a'); // the browser starts saving at once and shows its own progress
      link.href = `${direct}&download=true`;
      link.download = asset.name;
      link.click();
      return;
    }
    const { data } = await api.get<Blob>(asset.url.replace(/^\/api\/v1/, ''), {
      responseType: 'blob',
      // The size is unknown when the server does not send Content-Length: the button then shows a spinning ring.
      onDownloadProgress: onProgress ? (e) => onProgress(e.total ? (100 * e.loaded) / e.total : null) : undefined
    });
    const href = URL.createObjectURL(data);
    const a = document.createElement('a');
    a.href = href;
    a.download = asset.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(href), 10_000);
  }
};
