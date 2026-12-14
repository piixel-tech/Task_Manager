import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { taskApi } from '../../../services/http/taskApi';
import { useTimerStore } from '../../../store/useTimerStore';
import { WorkingNow } from './WorkingNow';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const show = (state: 'running' | 'paused' | 'idle', onOpen = vi.fn()) => {
  useTimerStore.setState({
    current: { server_now: '', state, task: state === 'idle' ? null : { id: 't1', title: 'Homepage', subfolder_id: 's', progress: 0, total_seconds: 90 }, started_at: null, stopped_task: null },
    receivedAt: Date.now()
  });
  vi.spyOn(taskApi, 'get').mockResolvedValue({ id: 't1', project_id: 'p', project_name: 'Acme', subfolder_name: 'Design' } as never);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <WorkingNow onOpen={onOpen} />
    </QueryClientProvider>
  );
  return onOpen;
};

describe('what I am working on', () => {
  it('shows the task my timer is on, where it belongs, and lets me pause or open it', async () => {
    const pause = vi.fn(async () => {});
    useTimerStore.setState({ pause });
    const onOpen = show('running');
    expect(screen.getByText('You are working on')).toBeTruthy();
    expect(screen.getByText('Homepage')).toBeTruthy();
    expect(await screen.findByText('Acme › Design')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Pause timer on Homepage' }));
    expect(pause).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Open task/ }));
    expect(onOpen).toHaveBeenCalledWith('t1');
  });

  it('says so when paused, and when nothing is running', () => {
    show('paused');
    expect(screen.getByRole('button', { name: 'Resume timer on Homepage' })).toBeTruthy();
    cleanup();
    show('idle');
    expect(screen.getByText(/No timer running/)).toBeTruthy();
  });
});
