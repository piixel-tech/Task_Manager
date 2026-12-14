import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ReviewRounds, roundsFor } from './components/ReviewRounds';
import type { Review } from '../../services/http/reviewApi';

afterEach(cleanup);

const hana = { id: 'h', name: 'Hana', avatar_url: null, role: 'employee' as const, company_id: null };
const cleo = { ...hana, id: 'c', name: 'Cleo', role: 'client' as const };
const base = { task_id: 't', note: 'Done', files: [], comment_files: [], created_at: '2026-12-01T10:00:00Z', submitted_by: hana, approver: hana } as unknown as Review;

// A head approves and sends it on; the client asks for rework.
const mixed: Review = {
  ...base,
  id: 'r1',
  round: 1,
  decision: 'changes_requested',
  decided_by: cleo,
  decided_at: '2026-12-02T10:00:00Z',
  comments: 'Change the colour',
  approvers: [
    { user: hana, type: 'head', status: 'approved', comment: null, decided_at: null },
    { user: cleo, type: 'client', status: 'rejected', comment: 'Change the colour', decided_at: null }
  ]
};
const plain: Review = { ...base, id: 'r2', round: 2, decision: 'approved', decided_by: hana, decided_at: '2026-12-03T10:00:00Z', comments: 'Nice' };

const show = (side: 'team' | 'client') =>
  render(
    <MemoryRouter>
      <ReviewRounds rounds={[mixed, plain]} side={side} />
    </MemoryRouter>
  );

describe('team and client review history', () => {
  it('lists only the rounds each side was asked about', () => {
    expect(roundsFor([mixed, plain], 'team').map((r) => r.id)).toEqual(['r1', 'r2']);
    expect(roundsFor([mixed, plain], 'client').map((r) => r.id)).toEqual(['r1']);
  });

  it("keeps the client's feedback out of the team history", () => {
    show('team');
    expect(screen.queryByText('Change the colour')).toBeNull();
    expect(screen.getByText('Nice')).toBeTruthy();
  });

  it("shows the client's feedback in the client history", () => {
    show('client');
    expect(screen.getByText('Change the colour')).toBeTruthy();
    expect(screen.queryByText('Nice')).toBeNull();
  });
});
