import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { statusApi } from '../../../services/http/calendarApi';
import { EditDayModal, EditedTag, statusLabel } from './EditDayModal';

vi.mock('../../../hooks/useConfirm', () => ({
  useConfirm: () => async (o: { action: () => Promise<void> }) => {
    await o.action();
    return true;
  }
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('EditDayModal', () => {
  const person = { id: 'u1', name: 'Eva Employee' };

  it('names the half on a half day', () => {
    expect(statusLabel('half_day', 'second')).toBe('Half day · Second half');
    expect(statusLabel('present', 'first')).toBe('Present');
    expect(statusLabel(null)).toBe('Not set');
  });

  it('saves a status, a half, the login time and a note, then reports it saved', async () => {
    const edit = vi.spyOn(statusApi, 'editDay').mockResolvedValue({ user_id: 'u1', date: '2026-11-20', status: 'half_day' });
    const onSaved = vi.fn();
    const onClose = vi.fn();
    render(<EditDayModal isOpen onClose={onClose} person={person} date="2026-11-20" current={{ status: 'present', login_at: '2026-11-20T04:00:00Z' }} onSaved={onSaved} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Half day' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Second half' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'hour' }), { target: { value: '2' } }); // 2:05 PM
    fireEvent.change(screen.getByRole('textbox', { name: 'minute' }), { target: { value: '05' } });
    fireEvent.click(screen.getByRole('radio', { name: 'PM' }));
    fireEvent.change(screen.getByLabelText(/Reason for the correction/), { target: { value: 'Joined after lunch' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(edit).toHaveBeenCalledWith('u1', '2026-11-20', { status: 'half_day', login_time: '14:05', half: 'second', note: 'Joined after lunch' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(onClose).toHaveBeenCalled();
  });

  it('has no login time for leave, and shows earlier edits with the original time', () => {
    vi.spyOn(statusApi, 'editDay').mockResolvedValue({ user_id: 'u1', date: '2026-11-20', status: 'leave' });
    render(
      <EditDayModal
        isOpen
        onClose={() => undefined}
        person={person}
        date="2026-11-20"
        onSaved={() => undefined}
        current={{
          status: 'half_day',
          half: 'second',
          login_at: '2026-11-20T08:30:00Z',
          edited: true,
          edits: [{ by_name: 'Ada Admin', at: '2026-11-21T05:00:00Z', from_status: 'present', to_status: 'half_day', from_login_at: '2026-11-20T03:40:00Z', to_login_at: '2026-11-20T08:30:00Z', from_half: null, to_half: 'second', note: 'Left at lunch' }]
        }}
      />
    );
    expect(screen.getByText(/Ada Admin/)).toBeTruthy();
    expect(screen.getByText(/Left at lunch/)).toBeTruthy();
    expect(screen.getByLabelText('Login time')).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: 'On leave' }));
    expect(screen.queryByLabelText('Login time')).toBeNull();
  });

  it('tags an edited day', () => {
    render(<EditedTag by="Ada Admin" />);
    expect(screen.getByText('Edited by admin').getAttribute('title')).toBe('Edited by Ada Admin');
  });
});
