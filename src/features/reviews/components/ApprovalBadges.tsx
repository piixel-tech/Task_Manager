import React from 'react';
import { StatusChip, type ChipTone } from '../../../components/ui/StatusChip';
import type { ApproverType } from '../../../services/http/reviewApi';
import type { ApprovalBadge } from '../../../services/http/taskApi';

const BADGE: Record<ApprovalBadge['kind'], { label: string; tone: ChipTone }> = {
  waiting_head: { label: 'Waiting for head', tone: 'info' },
  waiting_admin: { label: 'Waiting for admin', tone: 'info' },
  waiting_client: { label: 'Waiting for client', tone: 'warn' },
  client_approved: { label: 'Client approved', tone: 'ok' },
  client_rejected: { label: 'Client rework', tone: 'bad' }
};

/** Where a task's sign-off stands. A client rework carries its reason as the tooltip (the task page also writes it out). */
export const ApprovalBadges: React.FC<{ badges?: ApprovalBadge[]; className?: string }> = ({ badges, className = '' }) =>
  badges?.length ? (
    <span className={`flex flex-wrap items-center gap-1.5 ${className}`}>
      {badges.map((b) => (
        <StatusChip
          key={b.kind}
          size="sm"
          tone={BADGE[b.kind].tone}
          status={BADGE[b.kind].label}
          title={b.reason ? `${BADGE[b.kind].label}: ${b.reason}` : undefined}
        />
      ))}
    </span>
  ) : null;

/** The same badges for one submission, from whoever it is still waiting on. */
export const WaitingBadges: React.FC<{ waiting?: ApproverType[] }> = ({ waiting }) => (
  <ApprovalBadges badges={waiting?.map((w) => ({ kind: `waiting_${w}` as const, reason: null }))} />
);
