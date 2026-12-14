import React from 'react';
import { StatusChip, type ChipTone } from '../../../components/ui/StatusChip';
import type { RequirementPriority, RequirementStatus } from '../../../services/http/requirementApi';

export const STATUSES: { value: RequirementStatus; label: string; tone: ChipTone }[] = [
  { value: 'new', label: 'New', tone: 'info' },
  { value: 'acknowledged', label: 'Acknowledged', tone: 'primary' },
  { value: 'in_progress', label: 'In progress', tone: 'warn' },
  { value: 'done', label: 'Done', tone: 'ok' },
  { value: 'not_doing', label: 'Not doing', tone: 'neutral' }
];

export const PRIORITIES: { value: RequirementPriority; label: string; tone: ChipTone }[] = [
  { value: 'low', label: 'Low', tone: 'neutral' },
  { value: 'normal', label: 'Normal', tone: 'info' },
  { value: 'urgent', label: 'Urgent', tone: 'bad' }
];

export const RequirementStatusChip: React.FC<{ status: RequirementStatus }> = ({ status }) => {
  const s = STATUSES.find((x) => x.value === status) ?? STATUSES[0];
  return <StatusChip size="sm" tone={s.tone} status={s.label} />;
};

export const PriorityChip: React.FC<{ priority: RequirementPriority }> = ({ priority }) => {
  const p = PRIORITIES.find((x) => x.value === priority) ?? PRIORITIES[1];
  return <StatusChip size="sm" tone={p.tone} status={p.label} />;
};
