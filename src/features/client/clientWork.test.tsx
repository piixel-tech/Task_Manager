import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { WorkView } from './components/WorkView';
import { dueThisWeek } from './format';
import type { ClientTask, ClientWorkStatus } from '../../services/http/clientWorkApi';

const task = (id: string, status: ClientWorkStatus, extra: Partial<ClientTask> = {}): ClientTask => ({
  id,
  title: `Task ${id}`,
  status,
  subfolder: { id: 'design', name: 'Design' },
  assignees: [{ id: 'mia', name: 'Mia', avatar_url: null }],
  due_date: null,
  updated_at: '2026-01-05T10:00:00Z',
  ...extra
});

const Where = () => <p data-testid="where">{useLocation().pathname}</p>;

const show = (tasks: ClientTask[], subfolderId?: string) =>
  render(
    <MemoryRouter>
      <WorkView tasks={tasks} subfolderId={subfolderId} />
      <Where />
    </MemoryRouter>
  );

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('the client work board', () => {
  it('puts each task in its column and links to it', () => {
    show([task('a', 'pending'), task('b', 'in_progress'), task('c', 'completed')]);
    for (const [column, id] of [['Pending', 'a'], ['In progress', 'b'], ['Completed', 'c']]) {
      fireEvent.click(within(screen.getByRole('region', { name: column })).getByRole('button', { name: /Task/ }));
      expect(screen.getByTestId('where').textContent).toBe(`/client/work/${id}`);
    }
  });

  it('never calls anything overdue, however old the date', () => {
    show([task('a', 'in_progress', { due_date: '2020-01-01' })]);
    expect(screen.getByText('1 Jan')).toBeTruthy(); // a plain date, no late wording
    expect(screen.queryByText(/late|overdue/i)).toBeNull();
  });

  it('follows the subfolder chip', () => {
    show([task('a', 'pending'), task('b', 'pending', { subfolder: { id: 'video', name: 'Video' } })], 'video');
    expect(screen.queryByText('Task a')).toBeNull();
    expect(screen.getByText('Task b')).toBeTruthy();
  });

});

describe('due this week', () => {
  const wednesday = new Date(2026, 11, 2);
  it('runs from Monday to Sunday', () => {
    expect(['2026-11-30', '2026-12-06'].map((d) => dueThisWeek(d, wednesday))).toEqual([true, true]);
    expect(['2026-11-29', '2026-12-07', null].map((d) => dueThisWeek(d, wednesday))).toEqual([false, false, false]);
  });
});
