import { api, getErrorMessage } from '../api';
import type { UserBrief } from './projectApi';
import type { Asset } from './taskApi';

export type RequirementBadge = 'client' | 'head' | 'admin' | 'member';
export type RequirementPriority = 'low' | 'normal' | 'urgent';
export type RequirementStatus = 'new' | 'acknowledged' | 'in_progress' | 'done' | 'not_doing';

export interface SubfolderTag {
  id: string;
  name: string;
}

export interface RequirementTask {
  id: string;
  title: string;
  /** Clients only: where the task stands, as clients read it. */
  status?: 'pending' | 'in_progress' | 'completed' | null;
}

export interface Requirement {
  id: string;
  project_id: string;
  subfolder: SubfolderTag | null;
  title: string;
  details: string;
  details_html: boolean;
  priority: RequirementPriority;
  status: RequirementStatus;
  not_doing_reason: string | null;
  attachments: Asset[];
  author: UserBrief | null;
  author_badge: RequirementBadge;
  created_at: string;
  updated_at: string;
  /** Has earlier versions. */
  edited: boolean;
  version_count: number;
  /** The newest of `tasks`. */
  task: RequirementTask | null;
  /** Linked tasks the viewer can open, newest first. */
  tasks: RequirementTask[];
  comment_count: number;
  archived: boolean;
  can_edit: boolean;
  can_delete: boolean;
  can_set_status: boolean;
  can_convert: boolean;
  can_comment: boolean;
  can_restore: boolean;
}

export interface RequirementVersion {
  /** 1 = the original. */
  number: number;
  current: boolean;
  title: string;
  details: string;
  details_html: boolean;
  priority: RequirementPriority;
  attachments: Asset[];
  subfolder: SubfolderTag | null;
  edited_by: UserBrief | null;
  edited_at: string;
}

export interface RequirementComment {
  id: string;
  author: UserBrief | null;
  author_badge: RequirementBadge;
  text: string;
  created_at: string;
}

export interface RequirementDetail extends Requirement {
  /** Newest first, the current version on top. */
  versions: RequirementVersion[];
  /** Oldest first. */
  comments: RequirementComment[];
}

export interface RequirementList {
  total: number;
  can_add: boolean;
  /** May add one with no subfolder ("General"). */
  add_general: boolean;
  /** The subfolders this person may add to. */
  add_subfolders: string[];
  can_see_archived: boolean;
  /** For the "added by" filter. */
  authors: UserBrief[];
  items: Requirement[];
}

export interface RequirementInput {
  title: string;
  details: string;
  details_html?: boolean;
  priority?: RequirementPriority;
  attachment_ids: string[];
  subfolder_id: string | null;
}

export interface RequirementQuery {
  q?: string;
  subfolder_id?: string;
  general?: boolean;
  status?: RequirementStatus | '';
  priority?: RequirementPriority | '';
  added_by?: string;
  archived?: boolean;
  skip?: number;
  limit?: number;
}

async function call<T>(fn: () => Promise<{ data: T }>, fallback: string): Promise<T> {
  try {
    return (await fn()).data;
  } catch (err) {
    throw new Error(getErrorMessage(err, fallback));
  }
}

/** Empty filters are not sent. */
const clean = (params: RequirementQuery) =>
  Object.fromEntries(Object.entries({ ...params, q: params.q?.trim() }).filter(([, v]) => v !== undefined && v !== '' && v !== false));

export const requirementApi = {
  list: (projectId: string, params: RequirementQuery) =>
    call<RequirementList>(() => api.get(`/projects/${projectId}/requirements`, { params: clean(params) }), 'Could not load the requirements'),
  get: (id: string) => call<RequirementDetail>(() => api.get(`/requirements/${id}`), 'Could not load the requirement'),
  add: (projectId: string, input: RequirementInput) =>
    call<RequirementDetail>(() => api.post(`/projects/${projectId}/requirements`, input), 'Could not add the requirement'),
  edit: (id: string, input: Partial<RequirementInput>) =>
    call<RequirementDetail>(() => api.patch(`/requirements/${id}`, input), 'Could not save the requirement'),
  setStatus: (id: string, status: RequirementStatus, reason?: string) =>
    call<RequirementDetail>(() => api.patch(`/requirements/${id}/status`, { status, reason }), 'Could not change the status'),
  comment: (id: string, text: string) =>
    call<RequirementDetail>(() => api.post(`/requirements/${id}/comments`, { text }), 'Could not add the comment'),
  remove: (id: string) => call<void>(() => api.delete(`/requirements/${id}`), 'Could not delete the requirement'),
  restore: (id: string) => call<RequirementDetail>(() => api.post(`/requirements/${id}/restore`), 'Could not restore the requirement')
};
