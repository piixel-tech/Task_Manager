import { api, getErrorMessage } from '../api';
import type { Approval } from './chatApi';
import type { Ref } from './portalApi';
import type { Requirement } from './requirementApi';
import type { Asset } from './taskApi';

/** The three states a client sees. */
export type ClientWorkStatus = 'pending' | 'in_progress' | 'completed';

/** Name and photo: all a client is told about a person. */
export interface ClientPerson {
  id: string;
  name: string;
  avatar_url: string | null;
}

export interface ClientTask {
  id: string;
  title: string;
  subfolder: Ref;
  assignees: ClientPerson[];
  due_date: string | null;
  status: ClientWorkStatus;
  updated_at: string;
  /** An approval of it is waiting for this client. */
  waiting_for_you?: boolean;
}

export type ClientApprovalStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

/** Someone else on the same approval. */
export interface ClientSigner {
  who: ClientPerson | null;
  type: 'head' | 'admin' | 'client';
  status: 'pending' | 'approved' | 'rejected';
}

export interface ClientApprovalVersion {
  version: number;
  asked_at: string;
  status: ClientApprovalStatus;
  note: string;
  note_html: boolean;
  files: Asset[];
  feedback: string | null;
  feedback_files: Asset[];
  decided_by: ClientPerson | null;
  decided_at: string | null;
}

/** A task submission, or a yes/no question asked in a chat. */
export interface ClientApproval {
  id: string;
  kind: 'task' | 'chat';
  status: ClientApprovalStatus;
  title: string;
  project: Ref | null;
  subfolder: Ref | null;
  task_id: string | null;
  submitted_by: ClientPerson | null;
  asked_at: string;
  approve_by: string | null;
  version: number | null;
  note: string;
  note_html: boolean;
  files: Asset[];
  can_answer: boolean;
  /** Approved, and can still be sent back. */
  can_rework?: boolean;
  decided_by: ClientPerson | null;
  decided_at: string | null;
  reason: string | null;
  others: ClientSigner[];
  history: ClientApprovalVersion[];
  group_id: string | null;
  group_name: string;
  chat: Approval | null;
}

/** A file from the work that was finally approved. */
export interface DeliveredFile {
  file: Asset;
  /** From a completed task, or ... */
  task_id: string | null;
  /** ... a final file of a deliverable (`task_title` is then its name). */
  deliverable_id?: string | null;
  month?: string | null;
  task_title: string;
  subfolder: Ref;
  delivered_at: string;
}

export interface ClientTaskDetail extends ClientTask {
  project: Ref;
  description: string;
  description_html: boolean;
  completed_at: string | null;
  deliverables: DeliveredFile[];
  requirements: Requirement[];
  approvals?: ClientApproval[];
}

export interface TaskCounts {
  pending: number;
  in_progress: number;
  completed: number;
  progress: number;
}

export interface ClientSubfolder {
  id: string;
  project: Ref;
  name: string;
  heads: ClientPerson[];
  counts: TaskCounts;
  waiting_approvals: number;
  next_deadline: string | null;
  updated_at: string | null;
}

export interface ClientSubfolderDetail extends ClientSubfolder {
  approvals: ClientApproval[];
}

export interface ComingUp {
  kind: 'task' | 'meeting' | 'deliverable' | 'approval';
  id: string;
  month?: string | null;
  title: string;
  date: string | null;
  start: string | null;
  subfolder: Ref | null;
  meet_url: string;
}

export interface ClientEvent {
  kind: 'task_added' | 'task_completed' | 'requirement_added' | 'deliverable_done';
  title: string;
  subfolder: Ref | null;
  task_id: string | null;
  at: string;
}

export interface ClientOverview {
  project: Ref;
  waiting_approvals: number;
  counts: TaskCounts;
  completed_this_month: number;
  subfolders: ClientSubfolder[];
  needs_action: ClientApproval[];
  recent_deliverables: DeliveredFile[];
  coming_up: ComingUp[];
  requirements: { new: number; acknowledged: number; in_progress: number; done: number; not_doing: number };
  team: ClientPerson[];
  activity: ClientEvent[];
}

async function call<T>(fn: () => Promise<{ data: T }>, fallback: string): Promise<T> {
  try {
    return (await fn()).data;
  } catch (err) {
    throw new Error(getErrorMessage(err, fallback));
  }
}

/** Read-only: what a client sees of the work in one of their projects. */
export const clientWorkApi = {
  overview: (projectId: string, subfolderId?: string) =>
    call<ClientOverview>(
      () => api.get(`/portal/projects/${projectId}/overview`, { params: { subfolder_id: subfolderId || undefined } }),
      'Could not load the overview'
    ),
  subfolders: (projectId: string) => call<ClientSubfolder[]>(() => api.get(`/portal/projects/${projectId}/subfolders`), 'Could not load the subfolders'),
  subfolder: (id: string) => call<ClientSubfolderDetail>(() => api.get(`/portal/subfolders/${id}`), 'Could not load the subfolder'),
  tasks: (projectId: string) => call<ClientTask[]>(() => api.get(`/portal/projects/${projectId}/tasks`), 'Could not load the work'),
  task: (id: string) => call<ClientTaskDetail>(() => api.get(`/portal/tasks/${id}`), 'Could not load the task'),
  approvals: (projectId?: string) =>
    call<ClientApproval[]>(() => api.get('/portal/approvals', { params: { project_id: projectId || undefined } }), 'Could not load approvals'),
  /** Answer a task submission. Chat questions go through `chatApi.answerApproval`. */
  answerApproval: async (id: string, input: { decision: 'approved' | 'rejected'; comment?: string; file_ids?: string[] }) => {
    const row = await call<ClientApproval>(() => api.post(`/portal/approvals/${id}/answer`, input), 'Could not send your answer');
    window.dispatchEvent(new Event(APPROVALS_CHANGED));
    return row;
  },
  /** Send work already approved back for changes. */
  rework: async (id: string, input: { comment: string; file_ids?: string[] }) => {
    const row = await call<ClientApproval>(() => api.post(`/portal/approvals/${id}/rework`, input), 'Could not send it for rework');
    window.dispatchEvent(new Event(APPROVALS_CHANGED));
    return row;
  }
};

/** Fired after this person answers, so the badge recounts without waiting for the server's push. */
export const APPROVALS_CHANGED = 'tm:client-approvals';
