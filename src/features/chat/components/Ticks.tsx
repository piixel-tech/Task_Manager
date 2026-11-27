import React from 'react';
import { AlertCircle, Check, CheckCheck, Clock } from 'lucide-react';
import type { MessageStatus } from '../../../services/http/chatApi';

export type TickStatus = MessageStatus | 'sending' | 'failed';

const LABEL: Record<TickStatus, string> = { sending: 'Sending', failed: 'Not sent', sent: 'Sent', delivered: 'Delivered', seen: 'Seen' };

/** 🕓 sending, ✓ sent, ✓✓ delivered, ✓✓ seen (the strongest), red ! not sent. */
export const Ticks: React.FC<{ status: TickStatus; className?: string }> = ({ status, className = '' }) => {
  const Icon = status === 'sending' ? Clock : status === 'failed' ? AlertCircle : status === 'sent' ? Check : CheckCheck;
  const tone = status === 'failed' ? 'text-[var(--tm-danger)]' : status === 'seen' ? 'text-[var(--tm-ink)]' : 'text-[var(--tm-ink-muted)]';
  return (
    <span className={`inline-flex ${className}`} title={LABEL[status]}>
      <Icon className={`h-3.5 w-3.5 ${tone}`} />
      <span className="sr-only">{LABEL[status]}</span>
    </span>
  );
};
