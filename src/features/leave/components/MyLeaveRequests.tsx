import { SkeletonRows } from '../../../components/ui/Skeleton';
import React, { useState } from 'react';
import { format, formatDistanceToNow, parseISO } from 'date-fns';
import { Check, ChevronDown, X } from 'lucide-react';
import { Button } from '../../../components/ui/Button';
import { StatusChip, type ChipTone } from '../../../components/ui/StatusChip';
import { useConfirm } from '../../../hooks/useConfirm';
import { leaveApi, type LeaveRequest, type LeaveStatus } from '../../../services/http/leaveApi';
import { EmptyState } from '../../../components/ui/EmptyState';
import { datesText, groupMine, STATUS_LABEL, stepsFor, TYPE_LABEL, calendarDays, todayIso, type Step } from '../leaveUtils';

const TONE: Record<LeaveStatus, ChipTone> = { pending: 'warn', approved: 'ok', rejected: 'bad', cancelled: 'neutral' };

const STEP_STYLE: Record<Step['state'], string> = {
  done: 'bg-[var(--tm-success-bg)] text-[var(--tm-success)]',
  current: 'bg-[var(--tm-warning-bg)] text-[var(--tm-warning)]',
  bad: 'bg-[var(--tm-danger-bg)] text-[var(--tm-danger)]',
  muted: 'bg-[var(--tm-neutral-bg)] text-[var(--tm-neutral)]'
};

/** Sent → Approved / Rejected (→ Cancelled): where this request stands. */
const Steps: React.FC<{ request: LeaveRequest }> = ({ request }) => (
  <ol aria-label="Request progress" className="mt-2.5 flex flex-wrap items-center gap-1.5">
    {stepsFor(request).map((s, i) => (
      <li key={s.label} className="flex items-center gap-1.5">
        {i > 0 && <span aria-hidden className="h-px w-3 bg-[var(--tm-border)]" />}
        <span aria-current={s.state === 'current' ? 'step' : undefined} className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-semibold ${STEP_STYLE[s.state]}`}>
          {s.state === 'done' ? <Check className="h-3 w-3" strokeWidth={3} /> : s.state === 'bad' ? <X className="h-3 w-3" strokeWidth={3} /> : null}
          {s.label}
        </span>
      </li>
    ))}
  </ol>
);

/** Who it is with: the admin it was sent to, or who decided it. */
const approverText = (r: LeaveRequest): string => {
  const sent = (r.admins?.length ? r.admins : [r.admin]).map((a) => a.name);
  const who = r.decided_by?.name ?? sent[0];
  if (r.status === 'approved') return `Approved by ${who}`;
  if (r.status === 'rejected') return `Rejected by ${who}`;
  return `Sent to ${sent.join(', ')}`;
};

const Section: React.FC<{ id: string; label: string; dot: string; count: number; defaultOpen?: boolean; children: React.ReactNode }> = ({ id, label, dot, count, defaultOpen = true, children }) => {
  const [open, setOpen] = useState(defaultOpen);
  if (count === 0) return null;
  return (
    <section aria-labelledby={`leave-${id}`} className="space-y-2.5">
      <button type="button" id={`leave-${id}`} aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-2 px-1 py-1 text-left">
        <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: dot }} />
        <span className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[var(--tm-ink-muted)]">
          {label} <span className="tabular-nums">· {count}</span>
        </span>
        <span className="h-px flex-1 bg-[var(--tm-border)]" />
        <ChevronDown className={`h-4 w-4 shrink-0 text-[var(--tm-ink-muted)] transition-transform ${open ? '' : '-rotate-90'}`} />
      </button>
      {open && children}
    </section>
  );
};

/**
 * "My requests" in groups: Pending, Upcoming (approved, still to come), Past, and Rejected / cancelled (folded). Each card says what it is,
 * when, its status, who it is with and where it stands; the action fits the status (Cancel request / Cancel leave / Delete).
 */
export const MyLeaveRequests: React.FC<{ requests: LeaveRequest[]; loading: boolean; onChanged: () => void }> = ({ requests, loading, onChanged }) => {
  const confirm = useConfirm();
  const today = todayIso();

  const cancel = async (r: LeaveRequest) => {
    const approved = r.status === 'approved';
    const ok = await confirm({
      title: approved ? 'Cancel this leave?' : 'Cancel this request?',
      message: approved
        ? `${TYPE_LABEL[r.type]} for ${datesText(r)} was approved. ${r.decided_by?.name ?? 'The admin'} is told it is cancelled.`
        : `${TYPE_LABEL[r.type]} for ${datesText(r)} will be withdrawn.`,
      confirmLabel: approved ? 'Cancel leave' : 'Cancel request',
      danger: true,
      action: () => leaveApi.cancel(r.id),
      successTitle: approved ? 'Leave cancelled' : 'Request cancelled'
    });
    if (ok) onChanged();
  };

  const remove = async (r: LeaveRequest) => {
    const ok = await confirm({
      title: 'Delete this request?',
      message: `${TYPE_LABEL[r.type]} for ${datesText(r)} is removed from your list. It cannot be brought back from here.`,
      confirmLabel: 'Delete request',
      danger: true,
      action: () => leaveApi.remove(r.id),
      successTitle: 'Request deleted'
    });
    if (ok) onChanged();
  };

  if (loading && requests.length === 0) return <SkeletonRows count={3} />;
  if (requests.length === 0) {
    return <EmptyState size="compact" title="No requests yet" description="Pick your dates on the calendar to ask for leave or work from home." />;
  }

  /** Pending: Cancel request. Approved and not started: Cancel leave. Rejected / cancelled: Delete. */
  const action = (r: LeaveRequest) => {
    const label = `${TYPE_LABEL[r.type]} ${datesText(r)}`;
    if (r.status === 'pending')
      return (
        <Button size="sm" variant="outline" onClick={() => void cancel(r)} aria-label={`Cancel ${label}`}>
          Cancel request
        </Button>
      );
    if (r.status === 'approved' && r.start_date > today)
      return (
        <Button size="sm" variant="outline" onClick={() => void cancel(r)} aria-label={`Cancel ${label}`}>
          Cancel leave
        </Button>
      );
    if (r.status === 'rejected' || r.status === 'cancelled')
      return (
        <Button size="sm" variant="ghost" onClick={() => void remove(r)} aria-label={`Delete ${label}`}>
          Delete
        </Button>
      );
    return null;
  };

  const card = (r: LeaveRequest) => {
    const days = calendarDays(r.start_date, r.end_date, r.duration);
    return (
      <li key={r.id} className="flex flex-wrap items-start gap-x-4 gap-y-2 rounded-2xl bg-[var(--tm-card-muted)] p-3 max-sm:p-3.5">
        <div className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-[var(--tm-card)] text-center leading-none max-sm:hidden">
          <span>
            <span className="block text-[10.5px] font-semibold uppercase tracking-wide text-[var(--tm-ink-muted)]">{format(parseISO(r.start_date), 'MMM')}</span>
            <span className="mt-1 block text-[20px] font-bold tabular-nums text-[var(--tm-ink)]">{format(parseISO(r.start_date), 'd')}</span>
          </span>
        </div>
        <div className="min-w-0 flex-1 max-sm:basis-full">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <p className="text-[14px] font-bold text-[var(--tm-ink)]">
              {TYPE_LABEL[r.type]} <span className="font-semibold text-[var(--tm-ink-muted)]">· {days} {days === 1 ? 'day' : 'days'}</span>
            </p>
            <StatusChip tone={TONE[r.status]} size="sm" dot>
              {STATUS_LABEL[r.status]}
            </StatusChip>
          </div>
          <p className="mt-0.5 text-[13px] font-semibold text-[var(--tm-ink-soft)]">
            {datesText(r)}
            <span className="max-sm:hidden"> · </span>
            <span className="max-sm:block">{approverText(r)}</span>
          </p>
          <p className="mt-1 line-clamp-2 whitespace-pre-line break-words text-[12.5px] text-[var(--tm-ink-soft)]">{r.reason}</p>
          <p className="mt-0.5 text-[11.5px] text-[var(--tm-ink-muted)]" title={format(parseISO(r.created_at), 'd MMM yyyy, h:mm a')}>
            Sent {formatDistanceToNow(parseISO(r.created_at), { addSuffix: true })}
          </p>
          {r.status === 'rejected' && r.reject_reason && (
            <p className="tm-error mt-2 px-3 py-2 text-[12.5px] font-semibold">
              <span className="font-bold">Reason: </span>
              {r.reject_reason}
            </p>
          )}
          <Steps request={r} />
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-2 max-sm:w-full max-sm:[&>*]:w-full">{action(r)}</div>
      </li>
    );
  };

  const g = groupMine(requests, today);
  return (
    <div className="space-y-5">
      <Section id="pending" label="Pending" dot="var(--tm-warning)" count={g.pending.length}>
        <ul className="space-y-2.5">{g.pending.map(card)}</ul>
      </Section>
      <Section id="upcoming" label="Upcoming" dot="var(--tm-success)" count={g.upcoming.length}>
        <ul className="space-y-2.5">{g.upcoming.map(card)}</ul>
      </Section>
      <Section id="past" label="Past" dot="var(--tm-ink-muted)" count={g.past.length}>
        <ul className="space-y-2.5">{g.past.map(card)}</ul>
      </Section>
      <Section id="closed" label="Cancelled / Rejected" dot="var(--tm-danger)" count={g.closed.length} defaultOpen={false}>
        <ul className="space-y-2.5">{g.closed.map(card)}</ul>
      </Section>
    </div>
  );
};
