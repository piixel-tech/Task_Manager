import React from 'react';
import { AlertCircle, Check, CheckCheck, Clock } from 'lucide-react';
import type { MessageStatus } from '../../../services/http/chatApi';

export type TickStatus = MessageStatus | 'sending' | 'failed';

const LABEL: Record<TickStatus, string> = { sending: 'Sending', failed: 'Not sent', sent: 'Sent', delivered: 'Delivered', seen: 'Read' };
const HINT: Record<TickStatus, string> = {
  sending: 'Sending…',
  failed: 'Not sent. Tap for options',
  sent: 'Sent: reached the server',
  delivered: 'Delivered: on their device',
  seen: 'Read: they have seen it'
};

/**
 * 🕓 sending, ✓ sent (grey), ✓✓ delivered (grey), ✓✓ read (bold blue), red ! not sent.
 * The ticks sit on a small card-coloured chip, so the grey and the blue read the same on every palette, light or dark, whatever
 * tint the bubble has (a blue tick on a blue bubble would vanish).
 */
export const Ticks: React.FC<{ status: TickStatus; className?: string }> = ({ status, className = '' }) => {
  const Icon = status === 'sending' ? Clock : status === 'failed' ? AlertCircle : status === 'sent' ? Check : CheckCheck;
  const tone = status === 'failed' ? 'tc-tick--bad' : status === 'seen' ? 'tc-tick--read' : 'tc-tick--grey';
  return (
    <span className={`tc-tick ${tone} ${className}`} title={HINT[status]} data-status={status}>
      <Icon className="h-3.5 w-3.5" strokeWidth={status === 'seen' ? 3 : 2.25} aria-hidden />
      <span className="sr-only">{LABEL[status]}</span>
    </span>
  );
};
