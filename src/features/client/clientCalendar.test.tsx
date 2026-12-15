import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { MeetingRequests } from '../calendar/components/MeetingRequests';
import { DeliverablesView } from './components/DeliverablesView';
import { meetingApi, type MeetingRequest } from '../../services/http/meetingApi';
import type { Deliverables } from '../../services/http/deliverableApi';
import { rangeOf } from './pages/ClientCalendarPage';

vi.mock('../../hooks/useConfirm', () => ({
  useConfirm: () => async (o: { action: () => Promise<void> }) => {
    await o.action();
    return true;
  }
}));

const slot = { start: '2027-01-11T11:00:00Z', end: '2027-01-11T12:00:00Z' };

const request = (extra: Partial<MeetingRequest> = {}): MeetingRequest => ({
  id: 'm1', project: { id: 'p1', name: 'Acme' }, client: { id: 'k1', name: 'Cleo', avatar_url: null }, client_company: '', title: 'Kick-off',
  note: '', slots: [slot], status: 'pending', suggested_by: null, suggested_slots: [], reply: '', answered_by: null, meeting: null,
  meet_url: '', created_at: '2026-12-01T10:00:00Z', can_accept: false, can_suggest: false, can_cancel: true, ...extra
});

const show = (r: MeetingRequest) => {
  vi.spyOn(meetingApi, 'list').mockResolvedValue([r]);
  return render(
    <MemoryRouter>
      <MeetingRequests />
    </MemoryRouter>
  );
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('meeting requests', () => {
  it('lets a client withdraw but not accept their own waiting request', async () => {
    show(request());
    await screen.findByText('Kick-off');
    expect(screen.queryByRole('button', { name: /^Accept/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Suggest another time' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Withdraw' })).toBeTruthy();
  });

  it('books the time a head accepts', async () => {
    const accept = vi.spyOn(meetingApi, 'accept').mockResolvedValue(request());
    show(request({ can_accept: true, can_suggest: true, can_cancel: false }));
    fireEvent.click(await screen.findByRole('button', { name: /^Accept/ }));
    await waitFor(() => expect(accept).toHaveBeenCalledWith('m1', slot.start));
  });
});

describe('client deliverables', () => {
  const item = (id: string, title: string, delivered: boolean) => ({
    id, type: 'Reels', number: 1, title, stage: delivered ? 'b' : 'a', stages: [{ key: 'a', label: 'Editing' }, { key: 'b', label: 'Posted' }],
    custom_stages: false, updated_by: null, updated_at: '2026-12-01T10:00:00Z', can_delete: false, delivered,
    delivered_at: delivered ? '2026-12-02T10:00:00Z' : null, expected_date: '2026-12-20', is_new: delivered, versions: []
  });
  const data: Deliverables = {
    subfolder_id: 's1', month: '2026-12', stages: ['a', 'b'], stage_labels: { a: 'Editing', b: 'Posted' }, total: 2, done: 1, remaining: 1,
    progress: 50, by_stage: { a: 1, b: 1 }, types: [{ type: 'Reels', total: 2, by_stage: {}, done: 1, remaining: 1, progress: 50, stages: [], custom_stages: false }],
    items: [item('i1', 'Teaser', false), item('i2', 'Launch', true)], can_set_counts: false, can_set_stage: false, can_edit_stages: false
  };

  it('filters to what is delivered, marked New, with nothing to edit', () => {
    render(<DeliverablesView title="Design" data={data} filter="delivered" />);
    expect(screen.getByText('Launch')).toBeTruthy();
    expect(screen.queryByText('Teaser')).toBeNull();
    expect(screen.getByText('New')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /delete|edit|mark|undo|set stage/i })).toBeNull();
  });
});

describe('calendar ranges', () => {
  it('shows whole Monday-to-Sunday weeks', () => {
    const [from, to] = rangeOf('month', new Date(2026, 11, 4));
    expect([from.getDay(), to.getDay(), from.getDate(), to.getDate()]).toEqual([1, 0, 30, 3]);
    const [a, b] = rangeOf('week', new Date(2026, 11, 4));
    expect([a.getDate(), b.getDate()]).toEqual([30, 6]);
  });
});
