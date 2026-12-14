import React, { useState } from 'react';
import { Avatar } from '../../../components/ui/Avatar';
import { Button } from '../../../components/ui/Button';
import { Textarea } from '../../../components/ui/Input';
import { Modal } from '../../../components/ui/Modal';
import { PersonLink } from '../../../components/ui/PersonLink';
import { Select } from '../../../components/ui/Select';
import { useConfirm } from '../../../hooks/useConfirm';
import { useFieldErrors } from '../../../hooks/useFieldErrors';
import { requirementApi, type Requirement, type RequirementComment, type RequirementStatus } from '../../../services/http/requirementApi';
import { STATUSES } from './requirementBits';

const when = (iso: string) => new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

/** Move a requirement along (admins and the subfolder's heads). "Not doing" asks why first. */
export const RequirementStatusControl: React.FC<{ requirement: Requirement; onChanged: () => void }> = ({ requirement, onChanged }) => {
  const confirm = useConfirm();
  const f = useFieldErrors<'reason'>();
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState('');

  const apply = async (status: RequirementStatus, why?: string) => {
    const label = STATUSES.find((s) => s.value === status)!.label;
    const ok = await confirm({
      title: `Mark as “${label}”?`,
      message: `Whoever added “${requirement.title}” is told.${why ? `\n\nReason: ${why}` : ''}`,
      confirmLabel: 'Change status',
      action: async () => {
        await requirementApi.setStatus(requirement.id, status, why);
      },
      successTitle: 'Status changed'
    });
    if (ok) {
      setAsking(false);
      setReason('');
      onChanged();
    }
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) return f.fail({ reason: 'Say why this is not being done' });
    f.reset();
    void apply('not_doing', reason.trim());
  };

  return (
    <div className="sm:w-56">
      <Select
        label="Status"
        value={requirement.status}
        onChange={(e) => {
          const next = e.target.value as RequirementStatus;
          if (next === 'not_doing') setAsking(true);
          else void apply(next);
        }}
        options={STATUSES.map((s) => ({ value: s.value, label: s.label }))}
      />
      <Modal isOpen={asking} onClose={() => setAsking(false)} title="Not doing this" description={requirement.title} maxWidth="lg">
        <form noValidate onSubmit={submit} className="space-y-4">
          <div data-field="reason">
            <Textarea
              label="Reason (required, the client can read it)"
              rows={4}
              autoFocus
              maxLength={1000}
              value={reason}
              error={f.errors.reason}
              onChange={(e) => {
                setReason(e.target.value);
                f.clear('reason');
              }}
            />
          </div>
          <div className="flex justify-end gap-3 border-t border-[var(--tm-border)] pt-5">
            <Button type="button" variant="outline" onClick={() => setAsking(false)}>
              Cancel
            </Button>
            <Button type="submit">Mark as not doing</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

/** The conversation under a requirement. Everyone who can read the requirement reads it, the client included. */
export const RequirementComments: React.FC<{ requirement: Requirement; comments: RequirementComment[] | null; onChanged: () => void }> = ({ requirement, comments, onChanged }) => {
  const confirm = useConfirm();
  const [text, setText] = useState('');

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    const body = text.trim();
    if (!body) return;
    const ok = await confirm({
      title: 'Post this comment?',
      message: 'Everyone who can read this requirement can read it, the client included.',
      confirmLabel: 'Post comment',
      send: true,
      action: async () => {
        await requirementApi.comment(requirement.id, body);
      },
      successTitle: 'Comment posted'
    });
    if (ok) {
      setText('');
      onChanged();
    }
  };

  return (
    <section className="mt-6 border-t border-[var(--tm-border)] pt-5" aria-label="Comments">
      <h3 className="mb-3 text-[11px] font-extrabold uppercase tracking-wider text-[var(--tm-ink-muted)]">
        Comments <span className="tabular-nums">· {comments?.length ?? requirement.comment_count}</span>
      </h3>
      <ul className="space-y-3">
        {comments?.map((c) => (
          <li key={c.id} className="flex gap-2.5">
            <Avatar name={c.author?.name ?? '?'} src={c.author?.avatar_url ?? undefined} size="xs" />
            <div className="min-w-0 flex-1 rounded-[var(--tm-radius-md)] bg-[var(--tm-card-muted)] px-3 py-2">
              <p className="flex flex-wrap items-center gap-x-2 text-[12px] text-[var(--tm-ink-muted)]">
                <PersonLink userId={c.author?.id} className="font-bold text-[var(--tm-ink)]">
                  {c.author?.name ?? 'Former member'}
                </PersonLink>
                {c.author_badge === 'client' && <span className="font-semibold">Client</span>}
                <span>{when(c.created_at)}</span>
              </p>
              <p className="whitespace-pre-wrap break-words text-[13.5px] text-[var(--tm-ink)]">{c.text}</p>
            </div>
          </li>
        ))}
      </ul>
      {requirement.can_comment && (
        <form noValidate onSubmit={send} className="mt-3 space-y-2">
          <Textarea aria-label="Write a comment" placeholder="Write a comment…" rows={2} maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} />
          <div className="flex justify-end">
            <Button type="submit" size="sm" disabled={!text.trim()}>
              Comment
            </Button>
          </div>
        </form>
      )}
    </section>
  );
};
