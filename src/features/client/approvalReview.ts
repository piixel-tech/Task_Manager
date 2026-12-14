import type { Review } from '../../services/http/reviewApi';
import type { ClientApproval, ClientPerson } from '../../services/http/clientWorkApi';
import type { UserBrief } from '../../services/http/projectApi';

const brief = (p: ClientPerson | null): UserBrief | null => (p ? { id: p.id, name: p.name, avatar_url: p.avatar_url, role: 'employee', company_id: null } : null);

/**
 * An approval a client was asked for, in the shape the team's review card draws. Only what the card reads is filled in: the API gives a
 * client no timer, head or internal review data, and nothing here is invented. A "no" is what the team calls "changes requested".
 */
export function approvalAsReview(a: ClientApproval): Review {
  const row: Partial<Review> = {
    id: a.id,
    task_id: a.task_id ?? '',
    task_title: a.title,
    project_id: a.project?.id ?? null,
    project_name: a.project?.name ?? '',
    subfolder_name: a.subfolder?.name ?? (a.group_name || 'Chat'),
    round: a.version ?? 1,
    submitted_by: brief(a.submitted_by),
    approver: null,
    note: a.note,
    note_html: a.note_html,
    files: a.files,
    decision: a.status === 'approved' ? 'approved' : a.status === 'rejected' ? 'changes_requested' : 'pending',
    rework: a.status === 'rejected',
    comments: a.reason,
    decided_by: brief(a.decided_by),
    decided_at: a.decided_at,
    created_at: a.asked_at,
    approve_by: a.approve_by,
    can_decide: (a.can_answer && a.status === 'pending') || Boolean(a.can_rework) // either way the card shows the client's buttons
  };
  return row as Review;
}
