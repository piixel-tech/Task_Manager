import type { ApiTask } from '../../services/http/taskApi';

/** A steady colour per project (the same everywhere and on every visit), from the --tm-proj-* tokens. */
export const projectColor = (projectId = ''): string => {
  let n = 0;
  for (const c of projectId) n = (n * 31 + c.charCodeAt(0)) % 100_000;
  return `var(--tm-proj-${(n % 8) + 1})`;
};

export interface ProjectWork {
  id: string;
  name: string;
  tasks: ApiTask[];
  open: number;
  overdue: number;
  changes: number;
  inProgress: number;
  waiting: number;
  upcoming: number;
  done: number;
  /** The earliest due date still ahead among the open tasks. */
  nextDue: string | null;
}

/** The tasks split by project, the projects that need attention first (late or sent back, then the most open work, then name). */
export function byProject(tasks: ApiTask[], today: string): ProjectWork[] {
  const map = new Map<string, ProjectWork>();
  for (const t of tasks) {
    let p = map.get(t.project_id);
    if (!p) {
      p = { id: t.project_id, name: t.project_name, tasks: [], open: 0, overdue: 0, changes: 0, inProgress: 0, waiting: 0, upcoming: 0, done: 0, nextDue: null };
      map.set(t.project_id, p);
    }
    p.tasks.push(t);
    if (t.status === 'approved') {
      p.done += 1;
      continue;
    }
    p.open += 1;
    if (t.status === 'changes_requested') p.changes += 1;
    else if (t.status === 'submitted') p.waiting += 1;
    else if (t.due_date && t.due_date < today) p.overdue += 1;
    else if (t.status === 'in_progress') p.inProgress += 1;
    else p.upcoming += 1;
    if (t.due_date && t.due_date >= today && (!p.nextDue || t.due_date < p.nextDue)) p.nextDue = t.due_date;
  }
  return [...map.values()].sort((a, b) => b.overdue + b.changes - (a.overdue + a.changes) || b.open - a.open || a.name.localeCompare(b.name));
}
