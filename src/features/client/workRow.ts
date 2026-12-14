import type { ApiTask } from '../../services/http/taskApi';
import type { ClientTask, ClientWorkStatus } from '../../services/http/clientWorkApi';

/** The colour of the edge of a work card, from the same tokens the team's list uses. */
export const WORK_LOOK: Record<ClientWorkStatus, { label: string; color: string }> = {
  pending: { label: 'Pending', color: 'var(--tm-ink-muted)' },
  in_progress: { label: 'In progress', color: 'var(--tm-primary)' },
  completed: { label: 'Completed', color: 'var(--tm-success)' }
};

/**
 * A client's task in the shape the team's task row draws. Only what the row reads is filled in: there is no timer, no priority and no
 * review data here, because the API never sends a client those. The row is shown `readOnly`.
 */
export function asRowTask(t: ClientTask): ApiTask {
  const row: Partial<ApiTask> = {
    id: t.id,
    project_id: '',
    project_name: '',
    subfolder_id: t.subfolder.id,
    subfolder_name: t.subfolder.name,
    title: t.title,
    due_date: t.due_date,
    priority: 'medium',
    status: t.status === 'pending' ? 'todo' : t.status === 'completed' ? 'approved' : 'in_progress',
    assignee: null,
    assignees: t.assignees.map((a) => ({ user: { id: a.id, name: a.name, avatar_url: a.avatar_url, role: 'employee', company_id: null }, status: 'todo', progress: 0, timer_running: false })),
    timer_running: false,
    can_work: false,
    review_rounds: 0,
    approval_badges: []
  };
  return row as ApiTask;
}
