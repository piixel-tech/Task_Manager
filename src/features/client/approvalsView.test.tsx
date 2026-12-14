import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ApprovalsView } from './components/ApprovalsView';
import type { ClientApproval } from '../../services/http/clientWorkApi';

afterEach(cleanup);

const ask = (id: string, status: ClientApproval['status']) =>
  ({
    id, status, kind: 'task', title: `Work ${id}`, task_id: `t-${id}`, project: { id: 'p', name: 'Acme' }, subfolder: { id: 'd', name: 'Design' }, group_name: '',
    submitted_by: { id: 'mia', name: 'Mia', avatar_url: null }, asked_at: new Date().toISOString(), approve_by: null, version: 1, note: 'Check it', note_html: false,
    files: [], can_answer: status === 'pending', decided_by: null, decided_at: null, reason: null, others: [], history: [], group_id: null, chat: null
  }) as ClientApproval;

describe('approvals laid out like tasks', () => {
  const show = () =>
    render(
      <MemoryRouter>
        <ApprovalsView items={[ask('w', 'pending'), ask('ok', 'approved'), ask('no', 'rejected')]} onAnswered={() => {}} />
      </MemoryRouter>
    );

  it('puts each approval in its column on the board', () => {
    show();
    for (const name of ['Waiting for you', 'Approved', 'Rework']) expect(screen.getByRole('region', { name })).toBeTruthy();
    expect(screen.getByText('Work w')).toBeTruthy();
    expect(screen.getByText('Work no')).toBeTruthy();
  });

  it('opens the detail with Approve and Rework only for a waiting one', () => {
    show();
    fireEvent.click(screen.getByText('Work w'));
    expect(screen.getByRole('button', { name: 'Approve' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Rework' })).toBeTruthy();
  });

  it('shows a decided one without answer buttons', () => {
    show();
    fireEvent.click(screen.getByText('Work ok'));
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
  });

  it('shows one card per task, the newest version', () => {
    const v1 = { ...ask('v1', 'rejected'), task_id: 't', title: 'Old round', asked_at: '2026-12-01T10:00:00Z' };
    const v2 = { ...ask('v2', 'pending'), task_id: 't', title: 'New round', asked_at: '2026-12-02T10:00:00Z' };
    render(
      <MemoryRouter>
        <ApprovalsView items={[v2, v1]} onAnswered={() => {}} />
      </MemoryRouter>
    );
    expect(screen.getByText('New round')).toBeTruthy();
    expect(screen.queryByText('Old round')).toBeNull();
  });

  it('offers rework on approved work', () => {
    render(
      <MemoryRouter>
        <ApprovalsView items={[{ ...ask('ok', 'approved'), can_rework: true }]} onAnswered={() => {}} />
      </MemoryRouter>
    );
    fireEvent.click(screen.getByText('Work ok'));
    expect(screen.getByRole('button', { name: 'Send for rework' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
  });
});
