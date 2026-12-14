import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { SubmitReviewModal } from '../reviews/components/SubmitReviewModal';
import { reviewApi } from '../../services/http/reviewApi';
import type { ApiTask } from '../../services/http/taskApi';
import type { ClientApproval } from '../../services/http/clientWorkApi';
import { approvalsFor, approveByState } from './format';

vi.mock('../../hooks/useConfirm', () => ({
  useConfirm: () => async (o: { action: () => Promise<void> }) => {
    await o.action();
    return true;
  }
}));

const row = (id: string, status: ClientApproval['status'], asked: string, extra: Partial<ClientApproval> = {}) =>
  ({ id, status, title: `Work ${id}`, asked_at: asked, subfolder: { id: 'design', name: 'Design' }, group_name: '', submitted_by: null, ...extra }) as ClientApproval;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the client approvals list', () => {
  const items = [
    row('new', 'pending', '2026-12-03T10:00:00Z'),
    row('done', 'approved', '2026-12-02T10:00:00Z'),
    row('old', 'pending', '2026-12-01T10:00:00Z', { subfolder: { id: 'video', name: 'Video' } }),
    row('no', 'rejected', '2026-12-04T10:00:00Z')
  ];

  it('puts what waits first, oldest first', () => {
    expect(approvalsFor(items, 'pending').map((i) => i.id)).toEqual(['old', 'new']);
    expect(approvalsFor(items, 'all').map((i) => i.id)).toEqual(['old', 'new', 'no', 'done']);
  });

  it('filters by tab, subfolder and search', () => {
    expect(approvalsFor(items, 'rejected').map((i) => i.id)).toEqual(['no']);
    expect(approvalsFor(items, 'all', 'video').map((i) => i.id)).toEqual(['old']);
    expect(approvalsFor(items, 'all', '', 'work done').map((i) => i.id)).toEqual(['done']);
  });

  it('highlights an approve-by day that is close or gone', () => {
    const now = new Date(2026, 11, 4);
    expect(['2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06', null].map((d) => approveByState(d, now))).toEqual(['past', 'near', 'near', null, null]);
  });
});

describe('the submit dialog', () => {
  const task = { id: 't1', title: 'Logo', status: 'in_progress' } as ApiTask;
  const open = () =>
    render(
      <MemoryRouter>
        <SubmitReviewModal isOpen onClose={() => {}} task={task} onSubmitted={() => {}} />
      </MemoryRouter>
    );
  const options = {
    can_complete: false,
    approvers: [{ id: 'h1', name: 'Hana', avatar_url: null, role: 'employee', company_id: 'c' }],
    has_clients: true,
    clients: [{ id: 'k1', name: 'Cleo', avatar_url: null, client_company: 'Brand Co' }],
    can_send_admin: true,
    previous: null
  } as Awaited<ReturnType<typeof reviewApi.submitOptions>>;

  it('offers a head or admin / client', async () => {
    vi.spyOn(reviewApi, 'submitOptions').mockResolvedValue(options);
    open();
    await screen.findByLabelText('Send to my approver (head)');
    expect(screen.queryByLabelText('Admin')).toBeNull();
    fireEvent.click(screen.getByLabelText('Send to admin and/or client'));
    expect(screen.getByLabelText('Admin')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Client'));
    expect((screen.getByRole('checkbox', { name: /Cleo/ }) as HTMLInputElement).checked).toBe(true);
  });

  it('has no client box on a project without clients', async () => {
    vi.spyOn(reviewApi, 'submitOptions').mockResolvedValue({ ...options, has_clients: false, clients: [] });
    open();
    fireEvent.click(await screen.findByLabelText('Send to admin and/or client'));
    expect(screen.queryByLabelText('Client')).toBeNull();
  });

  it('starts a new version on the people the last one went to', async () => {
    vi.spyOn(reviewApi, 'submitOptions').mockResolvedValue({ ...options, previous: { route: 'external', approver_id: null, to_admin: true, client_ids: ['k1'] } });
    open();
    await waitFor(() => expect((screen.getByLabelText('Admin') as HTMLInputElement).checked).toBe(true));
    expect((screen.getByLabelText('Client') as HTMLInputElement).checked).toBe(true);
  });
});
