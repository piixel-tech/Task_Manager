import { api, getErrorMessage } from '../api';
import type { UserBrief } from './projectApi';
import type { ApiPriority, ApiTaskStatus } from './taskApi';

export interface DailyProject {
  id: string;
  name: string;
}

/** One row of the Daily tasks sheet. */
export interface DailyTaskRow {
  id: string;
  project_id: string;
  project_name: string;
  /** The project's clients, empty when it has none. */
  client_names: string[];
  /** YYYY-MM-DD: the day the task was created and handed out. */
  date: string;
  title: string;
  /** Plain text, shortened. */
  details: string;
  assignee: UserBrief;
  deadline: string | null;
  status: ApiTaskStatus;
  priority: ApiPriority;
  /** YYYY-MM-DD: when it was approved. */
  completed_on: string | null;
}

export interface DailyTasks {
  rows: DailyTaskRow[];
  /** More tasks matched than are shown: narrow the dates. */
  truncated: boolean;
}

export interface DailyTasksFilter {
  /** Leave out for every project I can see (the "All" tab). */
  projectId?: string;
  from?: string;
  to?: string;
  assigneeId?: string;
  status?: ApiTaskStatus;
}

async function call<T>(fn: () => Promise<{ data: T }>, fallback: string): Promise<T> {
  try {
    return (await fn()).data;
  } catch (err) {
    throw new Error(getErrorMessage(err, fallback));
  }
}

export const dailyTasksApi = {
  /** The projects I am part of (an admin: all). */
  projects: () => call<DailyProject[]>(() => api.get('/daily-tasks/projects'), 'Could not load your projects'),
  /** One project's tasks as rows. What comes back already follows who I am: my own, my subfolders' (heads), or everyone's (admin). */
  list: (f: DailyTasksFilter) =>
    call<DailyTasks>(
      () => api.get('/daily-tasks', { params: { project_id: f.projectId, from: f.from, to: f.to, assignee_id: f.assigneeId, status: f.status } }),
      'Could not load the tasks'
    )
};
