import { api, getErrorMessage } from '../api';
import { runJob } from '../jobs';
import type { UserBrief } from './projectApi';
import type { Asset } from './taskApi';

export type ReviewDecision = 'pending' | 'approved' | 'changes_requested';
/** Which of my lists: "To review" (inbox) or "My submissions" (mine). */
export type ReviewScope = 'inbox' | 'mine';

export type ReviewRoute = 'head' | 'external';
export type ApproverType = 'head' | 'admin' | 'client';

/** Someone asked to sign a round off. One person of a type answers for that side. */
export interface Approver {
  user: UserBrief | null;
  type: ApproverType;
  status: 'pending' | 'approved' | 'rejected';
  comment: string | null;
  comment_html?: boolean;
  decided_at: string | null;
}

/** One submission round of a task. */
export interface Review {
  id: string;
  task_id: string;
  task_title: string;
  project_id: string | null;
  project_name: string;
  subfolder_name: string;
  round: number;
  submitted_by: UserBrief | null;
  approver: UserBrief | null;
  /** HTML from the rich editor when `note_html`, otherwise plain text. */
  note: string;
  note_html?: boolean;
  files: Asset[];
  decision: ReviewDecision;
  /** Completed directly by a head/admin, nobody reviewed it. */
  no_review?: boolean;
  /** The reviewer's feedback: HTML when `comments_html`. */
  comments: string | null;
  comments_html?: boolean;
  /** Files and links the reviewer attached to the feedback. */
  comment_files?: Asset[];
  decided_by: UserBrief | null;
  decided_at: string | null;
  created_at: string;
  /** `external`: sent straight to an admin and/or the client. */
  route?: ReviewRoute;
  /** v1, v2... of this person's work on the task. */
  version?: number;
  /** YYYY-MM-DD asked of the client. */
  approve_by?: string | null;
  /** Empty for a plain head review. */
  approvers?: Approver[];
  /** While pending: whose answer is missing. */
  waiting_for?: ApproverType[];
  /** The viewer is the picked head and the project's clients can see this task. */
  can_send_to_client?: boolean;
  /** The viewer cleared this from their "My submissions" list. */
  hidden_in_mine?: boolean;
  /** The submitter edited it while it waited for review. */
  edited_at?: string | null;
  /** Earlier versions kept on this round. */
  revision_count?: number;
  /** Pending, and the viewer is the reviewer this was sent to. */
  can_decide: boolean;
  /** The reviewer reopened this approved round ("sent for re-work"). It then reads as changes requested. */
  rework?: boolean;
  rework_reason?: string | null;
  rework_at?: string | null;
  /** Approved, and the viewer is its reviewer (not the assignee): they may send it back. */
  can_rework?: boolean;
  /** Sent back, with no new submission yet: the reviewer may change it back to Approved. */
  can_undo_rework?: boolean;
}

export interface SubmitInput {
  /** HTML from the rich editor. */
  note: string;
  note_html?: boolean;
  approver_id?: string;
  /** 'done' completes the task without review (heads and admins only). */
  mode?: 'review' | 'done';
  file_ids: string[];
  route?: ReviewRoute;
  to_admin?: boolean;
  to_client?: boolean;
  /** Empty: all of the project's clients. */
  client_ids?: string[];
  approve_by?: string;
}

export interface ClientChoice {
  id: string;
  name: string;
  avatar_url: string | null;
  client_company: string | null;
}

export interface SubmitOptions {
  can_complete: boolean;
  approvers: UserBrief[];
  /** The project has clients (even if this task is hidden from them). */
  has_clients?: boolean;
  /** The clients who can see this task. */
  clients?: ClientChoice[];
  can_send_admin?: boolean;
  /** Who the last sent-back version went to. */
  previous?: { route: ReviewRoute; approver_id: string | null; to_admin: boolean; client_ids: string[] } | null;
}

async function call<T>(fn: () => Promise<{ data: T }>, fallback: string): Promise<T> {
  try {
    return (await fn()).data;
  } catch (err) {
    throw new Error(getErrorMessage(err, fallback));
  }
}

/** Tells the nav badges to recount after this person decides a review. */
const changed = <T,>(p: Promise<T>) => p.then((r) => (window.dispatchEvent(new Event('tm:nav-counts')), r));

export const reviewApi = {
  approvers: (taskId: string) =>
    call<UserBrief[]>(() => api.get(`/tasks/${taskId}/approvers`), 'Could not load the approvers'),
  submitOptions: (taskId: string) =>
    call<SubmitOptions>(() => api.get(`/tasks/${taskId}/submit-options`), 'Could not load the submit options'),
  submit: (taskId: string, input: SubmitInput) =>
    runJob({ title: 'Submitting task', run: () => call<Review>(() => api.post(`/tasks/${taskId}/submit`, input), 'Could not submit the task') }),
  /** Edit a submission that is still waiting for review (note, files, approver): the reviewer is told. */
  editSubmission: (reviewId: string, input: { note: string; note_html?: boolean; approver_id?: string; file_ids: string[] }) =>
    runJob({ title: 'Updating submission', run: () => call<Review>(() => api.patch(`/reviews/${reviewId}/submission`, input), 'Could not update the submission') }),
  rounds: (taskId: string) => call<Review[]>(() => api.get(`/tasks/${taskId}/reviews`), 'Could not load the review history'),

  list: (decision?: ReviewDecision) =>
    call<Review[]>(() => api.get('/reviews', { params: { decision } }), 'Could not load reviews'),
  pendingCount: async () => (await call<{ count: number }>(() => api.get('/reviews/pending-count'), 'Could not load')).count,
  /** The head approves and passes the same submission on to the client. */
  approveAndSend: (id: string, input: { client_ids: string[]; approve_by?: string; comments?: string }) =>
    changed(call<Review>(() => api.post(`/reviews/${id}/approve-and-send`, input), 'Could not send it to the client')),
  /** Remove one item from my own list. The task and its history are untouched. */
  hide: (id: string, scope: ReviewScope) => changed(call<{ ok: boolean }>(() => api.post(`/reviews/${id}/hide`, { scope }), 'Could not remove it from your list')),
  /** Clear every finished item from my own list. */
  clearFinished: (scope: ReviewScope) => changed(call<{ cleared: number }>(() => api.post('/reviews/clear', { scope }), 'Could not clear your list')),
  approve: (id: string, comments?: string) =>
    changed(call<Review>(() => api.post(`/reviews/${id}/approve`, { comments: comments || null }), 'Could not approve the task')),
  /** Reopen approved work: back to In progress for the assignee, who is told why. The reason is required. */
  rework: (id: string, reason: string) => changed(call<Review>(() => api.post(`/reviews/${id}/rework`, { reason }), 'Could not send it back for re-work')),
  /** Change a re-work back to Approved (only before the assignee submits again). */
  undoRework: (id: string) => changed(call<Review>(() => api.post(`/reviews/${id}/undo-rework`), 'Could not change it back to approved')),
  /** `comments` is the rich editor's HTML; `fileIds` are files or links attached to the feedback. */
  requestChanges: (id: string, comments: string, fileIds: string[] = []) =>
    changed(call<Review>(() => api.post(`/reviews/${id}/request-changes`, { comments, comments_html: true, file_ids: fileIds }), 'Could not request changes'))
};
