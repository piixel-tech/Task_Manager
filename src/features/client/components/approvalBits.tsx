import React from 'react';
import { StatusChip, type ChipTone } from '../../../components/ui/StatusChip';
import type { ClientApproval, ClientApprovalStatus } from '../../../services/http/clientWorkApi';
import { approveByState, shortDate, shortDay } from '../format';

const LOOK: Record<ClientApprovalStatus, { label: string; tone: ChipTone }> = {
  pending: { label: 'Waiting', tone: 'warn' },
  approved: { label: 'Approved', tone: 'ok' },
  rejected: { label: 'Rework', tone: 'bad' },
  cancelled: { label: 'Withdrawn', tone: 'neutral' }
};

export const ApprovalStatusChip: React.FC<{ status: ClientApprovalStatus }> = ({ status }) => (
  <StatusChip size="sm" tone={LOOK[status].tone} status={LOOK[status].label} />
);

/** "Mia · asked Dec 2" */
export const askedLine = (i: ClientApproval) => [i.submitted_by?.name, `asked ${shortDate(i.asked_at)}`].filter(Boolean).join(' · ');

/** The soft highlight on something still waiting whose "approve by" day is close or gone. Never worded as "overdue". */
export const ApproveBy: React.FC<{ item: ClientApproval }> = ({ item }) => {
  if (!item.approve_by) return null;
  const state = item.status === 'pending' ? approveByState(item.approve_by) : null;
  return (
    <span className={`inline-block rounded-full px-2.5 py-0.5 text-[11.5px] font-bold ${state ? 'bg-[var(--tm-warning-bg)] text-[var(--tm-warning)]' : 'bg-[var(--tm-neutral-bg)] text-[var(--tm-neutral)]'}`}>
      Approve by {shortDay(item.approve_by)}
    </span>
  );
};
