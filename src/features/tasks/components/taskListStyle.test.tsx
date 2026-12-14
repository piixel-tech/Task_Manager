import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ApiTask } from '../../../services/http/taskApi';
import { TaskListRow } from './TaskListRow';
import { ListGroupHeader } from './ListGroupHeader';
import { NowTracking } from './NowTracking';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { taskApi } from '../../../services/http/taskApi';
import { timerApi } from '../../../services/http/timerApi';
import { useTimerStore } from '../../../store/useTimerStore';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const task = (over: Partial<ApiTask> = {}) =>
  ({ id: 't', title: 'Homepage', project_name: 'Acme', subfolder_name: 'Design', priority: 'high', status: 'todo', review_rounds: 0, due_date: null, can_work: true, timer_running: false, approval_badges: [], ...over }) as unknown as ApiTask;
const row = (t: ApiTask) => render(<TaskListRow task={t} selected={false} heat={null} onSelect={() => {}} />);

describe('a task row', () => {
  it('has a priority dot and the place as plain text, and shows no date, late or "No date" text', () => {
    row(task({ due_date: '2020-01-01' }));
    expect(screen.getByLabelText('High priority')).toBeTruthy();
    expect(screen.getByText('Acme › Design')).toBeTruthy();
    expect(screen.queryByText(/late|Today|No date|Jan/)).toBeNull();
  });

  it('shows the dot colour by priority', () => {
    row(task({ priority: 'low' }));
    expect(screen.getByLabelText('Low priority')).toBeTruthy();
  });

  it('gives every workable task a play button in a fixed slot, running one shows pause', () => {
    row(task());
    const play = screen.getByRole('button', { name: /Start timer/ });
    expect(play.parentElement!.className).toContain('w-8');
    expect(play.parentElement!.className).toContain('shrink-0');
    cleanup();
    row(task({ timer_running: true }));
    expect(screen.getByRole('button', { name: /Pause timer/ })).toBeTruthy();
  });

  it('truncates a long title instead of running under the button', () => {
    row(task({ title: 'A very long task name '.repeat(10) }));
    expect(screen.getByText(/A very long task name/).className).toContain('truncate');
  });
});

describe('a group header', () => {
  it('folds: open is a label and a line, folded is a dashed row with the count', () => {
    const toggle = vi.fn();
    const { rerender } = render(<ListGroupHeader label="Overdue" count={3} open onToggle={toggle} />);
    const b = screen.getByRole('button', { name: /Overdue/ });
    expect(b.getAttribute('aria-expanded')).toBe('true');
    expect(b.className).not.toContain('border-dashed');
    fireEvent.click(b);
    expect(toggle).toHaveBeenCalled();
    rerender(<ListGroupHeader label="Overdue" count={3} open={false} onToggle={toggle} />);
    expect(screen.getByRole('button', { name: /Overdue/ }).className).toContain('border-dashed');
    expect(screen.getByText('3')).toBeTruthy();
  });
});

describe('the Now tracking card', () => {
  const show = (state: 'running' | 'paused' | 'idle', onOpen = vi.fn()) => {
    useTimerStore.setState({
      current: { server_now: '', state, task: state === 'idle' ? null : { id: 't1', title: 'Homepage', subfolder_id: 's', progress: 0, total_seconds: 3725 } } as never,
      receivedAt: Date.now()
    });
    vi.spyOn(taskApi, 'get').mockResolvedValue({ id: 't1', project_id: 'p', project_name: 'Acme', subfolder_name: 'Design' } as never);
    vi.spyOn(timerApi, 'log').mockRejectedValue(new Error('no'));
    render(
      <QueryClientProvider client={new QueryClient()}>
        <NowTracking onOpen={onOpen} />
      </QueryClientProvider>
    );
    return onOpen;
  };

  it('is absent without a timer', () => {
    show('idle');
    expect(screen.queryByText(/Now tracking/)).toBeNull();
  });

  it('shows the task, its place and the clock, and opens the task when clicked', async () => {
    const onOpen = show('running');
    expect(screen.getByText('Now tracking')).toBeTruthy();
    expect(screen.getByLabelText('Time tracked').textContent).toMatch(/^1:02:0\d$/);
    expect(screen.queryByText(/today/i)).toBeNull(); // only the clock, no "today Xh Ym"
    expect(await screen.findByText('Acme › Design')).toBeTruthy();
    fireEvent.click(screen.getByText('Homepage'));
    expect(onOpen).toHaveBeenCalledWith('t1');
  });

  it('pauses with its own button without opening the task', () => {
    const pause = vi.fn(async () => {});
    useTimerStore.setState({ pause });
    const onOpen = show('running');
    fireEvent.click(screen.getByRole('button', { name: 'Pause timer on Homepage' }));
    expect(pause).toHaveBeenCalled();
    expect(onOpen).not.toHaveBeenCalled();
  });
});
