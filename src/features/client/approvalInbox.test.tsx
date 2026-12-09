import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ReviewInbox } from '../reviews/components/ReviewInbox';
import { approvalAsReview } from './approvalReview';
import type { ClientApproval } from '../../services/http/clientWorkApi';

afterEach(cleanup);

const ask = (id: string, status: ClientApproval['status'], extra: Partial<ClientApproval> = {}) =>
  ({
    id, status, kind: 'task', title: `Work ${id}`, task_id: `t-${id}`, project: { id: 'p', name: 'Acme' }, subfolder: { id: 'design', name: 'Design' },
    group_name: '', submitted_by: { id: 'mia', name: 'Mia', avatar_url: null }, asked_at: new Date().toISOString(), approve_by: null, version: 1,
    note: 'Please check', note_html: false, files: [], can_answer: status === 'pending', decided_by: null, decided_at: null, reason: null, others: [], history: [],
    group_id: null, chat: null, ...extra
  }) as ClientApproval;

describe('the client approvals use the team review list', () => {
  it('maps a "no" to changes requested, and only a waiting answerable item can be decided', () => {
    expect(approvalAsReview(ask('a', 'rejected', { reason: 'Colours' })).decision).toBe('changes_requested');
    expect(approvalAsReview(ask('b', 'approved')).decision).toBe('approved');
    expect(approvalAsReview(ask('c', 'pending')).can_decide).toBe(true);
    expect(approvalAsReview(ask('d', 'pending', { can_answer: false })).can_decide).toBe(false);
  });

  const show = (items: ClientApproval[], extra = {}) =>
    render(
      <MemoryRouter>
        <ReviewInbox
          reviews={items.map(approvalAsReview)}
          scope="subfolder"
          onOpen={() => {}}
          onDone={() => {}}
          renderActions={(r) => <button type="button">{`Answer ${r.id}`}</button>}
          {...extra}
        />
      </MemoryRouter>
    );

  it('lists what waits on Pending with the client\'s own actions, and the rest on Decided', () => {
    show([ask('w', 'pending'), ask('ok', 'approved')]);
    expect(screen.getByRole('button', { name: 'Answer w' })).toBeTruthy();
    expect(screen.queryByText('Work ok')).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: /Decided/ }));
    expect(screen.getByText('Work ok')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Answer ok' })).toBeNull();
  });

  it('filters by subfolder and offers no team-only controls', () => {
    show([ask('w', 'pending')]);
    expect(screen.getByText('Subfolder')).toBeTruthy();
    expect(screen.queryByText('Project')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull(); // a client has nothing to take off their list
    expect(screen.queryByLabelText(/Select Work/)).toBeNull(); // no bulk approve unless it is given
  });

  it('offers bulk approve when it is given', () => {
    const approve = vi.fn();
    show([ask('w', 'pending')], { onApproveSelected: approve });
    const card = screen.getByRole('article');
    fireEvent.click(within(card).getByLabelText(/Select Work w/));
    fireEvent.click(screen.getByRole('button', { name: /Approve selected/ }));
    expect(approve).toHaveBeenCalledWith(['w']);
  });
});
