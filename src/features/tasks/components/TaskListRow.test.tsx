import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiTask } from '../../../services/http/taskApi';
import { TaskListRow } from './TaskListRow';

afterEach(cleanup);

const sentBack = {
  id: 't1', title: 'Homepage', project_name: 'Acme', subfolder_name: 'Design', priority: 'high', status: 'changes_requested', review_rounds: 2,
  due_date: '2026-11-20', can_work: true, timer_running: false
} as unknown as ApiTask;

describe('a sent-back task in the list', () => {
  it('shows round, reviewer and feedback, and Fix & resubmit instead of play', () => {
    const fix = vi.fn();
    const select = vi.fn();
    render(<TaskListRow task={sentBack} selected={false} heat={null} onSelect={select} onFix={fix} feedback={{ reviewer: 'Hal Head', comments: 'Logo is off-centre' }} />);
    expect(screen.getByText(/Acme › Design · round 2/)).toBeTruthy();
    expect(screen.getByText('Hal Head:')).toBeTruthy();
    expect(screen.getByText(/Logo is off-centre/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Start timer/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Fix & resubmit' }));
    expect(fix).toHaveBeenCalled();
    expect(select).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Homepage'));
    expect(select).toHaveBeenCalled();
  });
});

describe('who a task is for (the admin views)', () => {
  const open = (assignee: { id: string; name: string }) =>
    ({ id: 't2', title: 'Logo', project_name: 'Acme', subfolder_name: 'Design', priority: 'low', status: 'todo', review_rounds: 0, due_date: null, can_work: false, timer_running: false, assignee: { ...assignee, role: 'employee' } }) as unknown as ApiTask;

  it('shows the assignee, and a You tag only on the viewer\u2019s own task', () => {
    const { rerender } = render(<TaskListRow task={open({ id: 'u1', name: 'Mia Maker' })} selected={false} heat={null} onSelect={() => undefined} showAssignee meId="admin1" />);
    expect(screen.getByText('Mia Maker')).toBeTruthy();
    expect(screen.queryByText('You')).toBeNull();
    rerender(<TaskListRow task={open({ id: 'admin1', name: 'Ada Admin' })} selected={false} heat={null} onSelect={() => undefined} showAssignee meId="admin1" />);
    expect(screen.getByText('Ada Admin')).toBeTruthy();
    expect(screen.getByText('You')).toBeTruthy();
  });

  it('shows no assignee line unless asked to', () => {
    render(<TaskListRow task={open({ id: 'u1', name: 'Mia Maker' })} selected={false} heat={null} onSelect={() => undefined} />);
    expect(screen.queryByText('Mia Maker')).toBeNull();
  });
});
