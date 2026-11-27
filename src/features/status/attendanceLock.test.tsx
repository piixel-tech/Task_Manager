import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { statusApi } from '../../services/http/calendarApi';
import { LOCKED_MESSAGE, useDailyStatusStore } from '../../store/useDailyStatusStore';
import { useToastStore } from '../../store/useToastStore';
import { EditDayModal } from './components/EditDayModal';

vi.mock('../../hooks/useConfirm', () => ({
  useConfirm: () => async (o: { action: () => Promise<void> }) => {
    await o.action();
    return true;
  }
}));

beforeEach(() => useDailyStatusStore.setState({ today: null, editing: false }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('attendance lock (employee side)', () => {
  it('opens the picker while the day is open, and tells the person it is locked once submitted', () => {
    useDailyStatusStore.setState({ today: { date: '2026-11-27', status: null, locked: false } });
    useDailyStatusStore.getState().openEditor();
    expect(useDailyStatusStore.getState().editing).toBe(true);

    useDailyStatusStore.setState({ editing: false, today: { date: '2026-11-27', status: 'present', locked: true } });
    useDailyStatusStore.getState().openEditor();
    expect(useDailyStatusStore.getState().editing).toBe(false);
    expect(useToastStore.getState().toasts.some((t) => t.message === LOCKED_MESSAGE)).toBe(true);
  });

  it('submitting marks the day locked at once', async () => {
    vi.spyOn(statusApi, 'setToday').mockResolvedValue({ user_id: 'u1', date: '2026-11-27', status: 'wfh' } as never);
    vi.spyOn(statusApi, 'myToday').mockResolvedValue({ date: '2026-11-27', status: 'wfh', locked: true } as never);
    await useDailyStatusStore.getState().setMine('wfh');
    expect(useDailyStatusStore.getState().today?.locked).toBe(true);
  });

  it('shows the exact message from the server when a second submission is refused', async () => {
    vi.spyOn(statusApi, 'setToday').mockRejectedValue(new Error(LOCKED_MESSAGE));
    await expect(useDailyStatusStore.getState().setMine('leave')).rejects.toThrow(LOCKED_MESSAGE);
  });
});

describe('attendance lock (admin correction)', () => {
  const person = { id: 'u1', name: 'Eva Employee' };

  it('needs a reason to correct a submitted day', async () => {
    const edit = vi.spyOn(statusApi, 'editDay').mockResolvedValue({ user_id: 'u1', date: '2026-11-20', status: 'leave' } as never);
    render(<EditDayModal isOpen onClose={() => undefined} person={person} date="2026-11-20" current={{ status: 'present', login_at: '2026-11-20T04:00:00Z' }} onSaved={() => undefined} />);
    fireEvent.click(screen.getByRole('radio', { name: 'On leave' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText(/Give a reason for the correction/)).toBeTruthy();
    expect(edit).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/Reason for the correction/), { target: { value: 'Was on leave' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(edit).toHaveBeenCalledWith('u1', '2026-11-20', expect.objectContaining({ status: 'leave', note: 'Was on leave' })));
  });

  it('does not need one for a day nobody has set yet', async () => {
    const edit = vi.spyOn(statusApi, 'editDay').mockResolvedValue({ user_id: 'u1', date: '2026-11-20', status: 'present' } as never);
    render(<EditDayModal isOpen onClose={() => undefined} person={person} date="2026-11-20" current={null} onSaved={() => undefined} />);
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(edit).toHaveBeenCalled());
  });
});
