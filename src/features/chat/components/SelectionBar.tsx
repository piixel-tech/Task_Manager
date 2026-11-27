import React from 'react';
import { Copy, Forward, Star, Trash2, X } from 'lucide-react';

interface Props {
  count: number;
  canForward: boolean;
  canDeleteForEveryone: boolean;
  allStarred: boolean;
  onCancel: () => void;
  onForward: () => void;
  onCopy: () => void;
  onStar: () => void;
  onDeleteForMe: () => void;
  onDeleteForEveryone: () => void;
}

const btn = 'inline-flex h-10 items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold text-[var(--tm-ink)] hover:bg-[var(--tm-bg-sunken)] disabled:opacity-40 disabled:hover:bg-transparent';

/** Replaces the message box while messages are selected: how many, and what can be done with all of them. */
export const SelectionBar: React.FC<Props> = ({ count, canForward, canDeleteForEveryone, allStarred, onCancel, onForward, onCopy, onStar, onDeleteForMe, onDeleteForEveryone }) => (
  <div role="toolbar" aria-label="Selected messages" className="flex flex-wrap items-center gap-1 border-t border-[var(--tm-border)] bg-[var(--tm-card)] px-3 py-2 max-md:pb-[calc(0.5rem+env(safe-area-inset-bottom))]">
    <button type="button" aria-label="Cancel selection" onClick={onCancel} className="grid h-10 w-10 place-items-center rounded-full hover:bg-[var(--tm-bg-sunken)]">
      <X className="h-5 w-5" />
    </button>
    <span className="mr-auto text-[14px] font-bold tabular-nums text-[var(--tm-ink)]" aria-live="polite">
      {count} selected
    </span>
    <button type="button" onClick={onForward} disabled={!canForward} className={btn} title={canForward ? 'Forward' : 'Approval requests cannot be forwarded'}>
      <Forward className="h-4 w-4" /> <span className="max-sm:sr-only">Forward</span>
    </button>
    <button type="button" onClick={onCopy} className={btn}>
      <Copy className="h-4 w-4" /> <span className="max-sm:sr-only">Copy</span>
    </button>
    <button type="button" onClick={onStar} className={btn}>
      <Star className="h-4 w-4" fill={allStarred ? 'currentColor' : 'none'} /> <span className="max-sm:sr-only">{allStarred ? 'Unstar' : 'Star'}</span>
    </button>
    <button type="button" onClick={onDeleteForMe} className={`${btn} text-[var(--tm-danger)]`}>
      <Trash2 className="h-4 w-4" /> <span className="max-sm:sr-only">Delete for me</span>
    </button>
    <button type="button" onClick={onDeleteForEveryone} disabled={!canDeleteForEveryone} className={`${btn} text-[var(--tm-danger)]`} title={canDeleteForEveryone ? 'Delete for everyone' : 'Only your own messages can be deleted for everyone'}>
      <Trash2 className="h-4 w-4" /> <span className="max-sm:sr-only">Delete for everyone</span>
    </button>
  </div>
);
