import React from 'react';
import { ExternalLink, FileText, Link2 } from 'lucide-react';
import { AssetDownloadButton } from '../../../components/ui/AssetDownloadButton';
import { Avatar } from '../../../components/ui/Avatar';
import { PersonLink } from '../../../components/ui/PersonLink';
import { toast } from '../../../store/useToastStore';
import { assetApi, type Asset } from '../../../services/http/taskApi';
import type { Review, ReviewDecision } from '../../../services/http/reviewApi';
import { formatDate } from '../../../utils/time';
import { RichBody } from './RichBody';

const DECISION: Record<ReviewDecision, { label: string; tone: string }> = {
  pending: { label: 'Waiting for review', tone: 'bg-[var(--tm-warning-bg)] text-[var(--tm-warning)]' },
  approved: { label: 'Approved', tone: 'bg-[var(--tm-success-bg)] text-[var(--tm-success)]' },
  changes_requested: { label: 'Changes requested', tone: 'bg-[var(--tm-danger-bg)] text-[var(--tm-danger)]' }
};

export const DecisionPill: React.FC<{ decision: ReviewDecision; rework?: boolean }> = ({ decision, rework }) => (
  <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${DECISION[decision].tone}`}>
    {rework ? 'Rework' : DECISION[decision].label}
  </span>
);

const when = (iso: string) => formatDate(iso, 'MMM d, h:mm a');

/** Files and links attached to a submission. */
export const SubmissionFiles: React.FC<{ files: Asset[] }> = ({ files }) => {
  if (files.length === 0) return null;
  const open = (a: Asset) => assetApi.open(a, files).catch((err) => toast.error('Could not open the file', err.message));
  return (
    <ul className="flex flex-wrap gap-2">
      {files.map((a) => (
        <li key={a.id}>
          {a.kind === 'link' ? (
            <button
              type="button"
              onClick={() => open(a)}
              className="flex items-center gap-2 rounded-full bg-[var(--tm-card-muted)] px-3 py-1.5 text-[12px] font-semibold text-[var(--tm-ink)] transition-colors hover:bg-[var(--tm-bg-sunken)]"
            >
              <Link2 className="h-3.5 w-3.5" />
              <span className="max-w-[200px] truncate">{a.name}</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </button>
          ) : (
            <span className="flex items-center gap-2 rounded-full bg-[var(--tm-card-muted)] py-1 pl-3 pr-1 text-[12px] font-semibold text-[var(--tm-ink)]">
              <FileText className="h-3.5 w-3.5" />
              <span className="max-w-[200px] truncate">{a.name}</span>
              <AssetDownloadButton asset={a} />
            </span>
          )}
        </li>
      ))}
    </ul>
  );
};

const Person: React.FC<{ who: Review['submitted_by'] }> = ({ who }) =>
  who ? (
    <PersonLink userId={who.id} className="inline-flex items-center gap-1.5 font-semibold text-[var(--tm-ink)]">
      <Avatar name={who.name} src={who.avatar_url ?? undefined} size="xs" />
      {who.name}
    </PersonLink>
  ) : (
    <span className="font-semibold text-[var(--tm-ink-muted)]">Unknown</span>
  );

const SIDE_LABEL = { head: 'Head', admin: 'Admin', client: 'Client' } as const;

const sentTo = (r: Review) => [...new Set((r.approvers ?? []).map((a) => (a.type === 'admin' ? 'admin' : 'client')))].join(' and ');

/** Whose history: the team's own (head, admin) or the client's. */
export type ReviewSide = 'team' | 'client';

const onSide = (type: string, side: ReviewSide) => (type === 'client') === (side === 'client');

/** The rounds this side was asked about. A plain head review (no approvers listed) is the team's. */
export const roundsFor = (rounds: Review[], side: ReviewSide) =>
  rounds.filter((r) => (r.approvers?.length ? r.approvers.some((a) => onSide(a.type, side)) : side === 'team'));

/** Whether the round's closing answer came from this side. */
const decidedBy = (r: Review, side: ReviewSide) =>
  (r.approvers?.some((a) => a.type === 'client' && a.user?.id === r.decided_by?.id) ? 'client' : 'team') === side;

/** What this side said about a round. The other side's answer never colours it; null: it closed without them. */
function sideDecision(r: Review, side: ReviewSide): ReviewDecision | null {
  if (!r.approvers?.length || (r.decision !== 'pending' && decidedBy(r, side))) return r.decision;
  const mine = r.approvers.filter((a) => onSide(a.type, side));
  if (mine.some((a) => a.status === 'rejected')) return 'changes_requested';
  if (mine.some((a) => a.status === 'approved')) return 'approved';
  return r.decision === 'pending' ? 'pending' : null;
}

/** Everyone of one side on a round sent to an admin and/or the client, and where each stands. */
const Signers: React.FC<{ review: Review; side: ReviewSide }> = ({ review: r, side }) => {
  if (!r.approvers?.length) return null;
  const answered = (type: string) => r.approvers!.some((a) => a.type === type && a.status !== 'pending');
  return (
    <ul aria-label="Approvers" className="space-y-1.5">
      {r.approvers.filter((a) => onSide(a.type, side)).map((a, i) => {
        // Someone else of the same side already answered, or the round closed without them.
        const moot = a.status === 'pending' && (answered(a.type) || r.decision !== 'pending');
        return (
          <li key={`${a.type}-${a.user?.id ?? i}`} className="flex flex-wrap items-center gap-2 text-[12.5px] text-[var(--tm-ink-muted)]">
            <span className="font-semibold">{SIDE_LABEL[a.type]}</span>
            {a.type === 'admin' && a.status === 'pending' ? <span>any admin</span> : <Person who={a.user} />}
            <span
              className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                a.status === 'approved' ? 'bg-[var(--tm-success-bg)] text-[var(--tm-success)]' : a.status === 'rejected' ? 'bg-[var(--tm-danger-bg)] text-[var(--tm-danger)]' : 'bg-[var(--tm-neutral-bg)] text-[var(--tm-neutral)]'
              }`}
            >
              {a.status === 'approved' ? 'Approved' : a.status === 'rejected' ? 'Rework' : moot ? 'Not needed' : 'Waiting'}
            </span>
            {a.comment && a.status === 'approved' && <span className="w-full whitespace-pre-wrap break-words text-[var(--tm-ink-soft)]">“{a.comment}”</span>}
          </li>
        );
      })}
      {side === 'client' && r.approve_by && <li className="text-[12px] text-[var(--tm-ink-muted)]">Client asked to approve by {formatDate(r.approve_by, 'MMM d')}</li>}
    </ul>
  );
};

/** The back-and-forth on a task, oldest first: each round is the assignee's message (note and files), then the reviewer's answer (feedback and files). */
export const ReviewRounds: React.FC<{ rounds: Review[]; side: ReviewSide }> = ({ rounds, side }) => (
  <ol className="space-y-4">
    {roundsFor(rounds, side).sort((a, b) => a.round - b.round).map((r) => {
      const decision = sideDecision(r, side);
      return (
      <li key={r.id} className="space-y-3 rounded-[var(--tm-radius-md)] border border-[var(--tm-border)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[13px] font-extrabold text-[var(--tm-ink)]">Round {r.round}</span>
          {decision && <DecisionPill decision={decision} rework={r.rework && decidedBy(r, side)} />}
        </div>

        <div className="space-y-2 rounded-[var(--tm-radius-md)] bg-[var(--tm-card-muted)] p-3 text-[13px]">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[var(--tm-ink-muted)]">
            {r.no_review ? (
              <>
                Completed by <Person who={r.submitted_by} /> (head, no review) on {when(r.created_at)}
              </>
            ) : (
              <>
                <Person who={r.submitted_by} /> {r.round > 1 ? 'replied and resubmitted' : 'submitted'} on {when(r.created_at)} to{' '}
                {side === 'client' || r.route === 'external' ? <span className="font-semibold text-[var(--tm-ink)]">{side === 'client' ? 'client' : sentTo(r).replace(' and client', '')}</span> : <Person who={r.approver} />}
              </>
            )}
          </p>
          <RichBody text={r.note} html={r.note_html} className="text-[var(--tm-ink)]" />
          <SubmissionFiles files={r.files} />
        </div>

        <Signers review={r} side={side} />

        {r.decision !== 'pending' && !r.no_review && decidedBy(r, side) && (
          <div
            className={`ml-4 space-y-2 rounded-[var(--tm-radius-md)] p-3 text-[13px] ${
              r.decision === 'changes_requested' ? 'bg-[var(--tm-danger-bg)]' : 'bg-[var(--tm-success-bg)]'
            }`}
          >
            <p className="flex flex-wrap items-center gap-x-2 text-[12px] text-[var(--tm-ink-muted)]">
              <Person who={r.decided_by} />
              {r.decision === 'approved' ? 'approved' : r.rework ? 'sent it back for rework' : 'requested changes'}
              {r.decided_at && ` · ${when(r.decided_at)}`}
            </p>
            {r.comments ? <RichBody text={r.comments} html={r.comments_html} className="text-[var(--tm-ink)]" /> : <p className="text-[var(--tm-ink-muted)]">No comments.</p>}
            <SubmissionFiles files={r.comment_files ?? []} />
          </div>
        )}
      </li>
      );
    })}
  </ol>
);
