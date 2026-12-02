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
    {rework ? 'Re-work' : DECISION[decision].label}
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

/** The back-and-forth on a task, oldest first: each round is the assignee's message (note and files), then the reviewer's answer (feedback and files). */
export const ReviewRounds: React.FC<{ rounds: Review[] }> = ({ rounds }) => (
  <ol className="space-y-4">
    {[...rounds].sort((a, b) => a.round - b.round).map((r) => (
      <li key={r.id} className="space-y-3 rounded-[var(--tm-radius-md)] border border-[var(--tm-border)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[13px] font-extrabold text-[var(--tm-ink)]">Round {r.round}</span>
          <DecisionPill decision={r.decision} rework={r.rework} />
        </div>

        <div className="space-y-2 rounded-[var(--tm-radius-md)] bg-[var(--tm-card-muted)] p-3 text-[13px]">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[var(--tm-ink-muted)]">
            {r.no_review ? (
              <>
                Completed by <Person who={r.submitted_by} /> (head, no review) on {when(r.created_at)}
              </>
            ) : (
              <>
                <Person who={r.submitted_by} /> {r.round > 1 ? 'replied and resubmitted' : 'submitted'} on {when(r.created_at)} to <Person who={r.approver} />
              </>
            )}
          </p>
          <RichBody text={r.note} html={r.note_html} className="text-[var(--tm-ink)]" />
          <SubmissionFiles files={r.files} />
        </div>

        {r.decision !== 'pending' && !r.no_review && (
          <div
            className={`ml-4 space-y-2 rounded-[var(--tm-radius-md)] p-3 text-[13px] ${
              r.decision === 'changes_requested' ? 'bg-[var(--tm-danger-bg)]' : 'bg-[var(--tm-success-bg)]'
            }`}
          >
            <p className="flex flex-wrap items-center gap-x-2 text-[12px] text-[var(--tm-ink-muted)]">
              <Person who={r.decided_by} />
              {r.decision === 'approved' ? 'approved' : r.rework ? 'sent it back for re-work' : 'requested changes'}
              {r.decided_at && ` · ${when(r.decided_at)}`}
            </p>
            {r.comments ? <RichBody text={r.comments} html={r.comments_html} className="text-[var(--tm-ink)]" /> : <p className="text-[var(--tm-ink-muted)]">No comments.</p>}
            <SubmissionFiles files={r.comment_files ?? []} />
          </div>
        )}
      </li>
    ))}
  </ol>
);
