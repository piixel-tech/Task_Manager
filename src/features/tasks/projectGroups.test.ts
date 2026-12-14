import { describe, expect, it } from 'vitest';
import type { ApiTask } from '../../services/http/taskApi';
import { byProject, projectColor } from './projectGroups';

const t = (id: string, project: string, status: ApiTask['status'], due: string | null = null) =>
  ({ id, project_id: project, project_name: project.toUpperCase(), status, due_date: due }) as ApiTask;

describe('tasks by project', () => {
  it('counts each project and puts the one that needs attention first', () => {
    const [first, second] = byProject(
      [t('1', 'calm', 'todo', '2026-12-20'), t('2', 'calm', 'in_progress'), t('3', 'calm', 'approved'), t('4', 'late', 'todo', '2026-12-01')],
      '2026-12-08'
    );
    expect([first.id, first.open, first.overdue]).toEqual(['late', 1, 1]);
    expect([second.open, second.done, second.inProgress, second.upcoming, second.nextDue]).toEqual([2, 1, 1, 1, '2026-12-20']);
  });

  it('gives a project the same colour every time', () => {
    expect(projectColor('abc')).toBe(projectColor('abc'));
    expect(projectColor('abc')).toMatch(/^var\(--tm-proj-[1-8]\)$/);
  });
});
