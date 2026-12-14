import React from 'react';
import { ChevronDown } from 'lucide-react';

/**
 * A group's header in the task list: a small uppercase label and count, a thin divider and a chevron that folds it. Folded, it is one
 * dashed row that still says how many are inside.
 */
export const ListGroupHeader: React.FC<{
  label: string;
  count: string | number;
  open: boolean;
  onToggle: () => void;
  /** A group that needs attention (overdue, changes asked for) reads red. */
  alert?: boolean;
  className?: string;
}> = ({ label, count, open, onToggle, alert, className = '' }) => (
  <button
    type="button"
    aria-expanded={open}
    onClick={onToggle}
    className={`flex w-full items-center gap-3 text-left transition-colors ${
      open ? 'px-1 py-1.5' : 'rounded-xl border border-dashed border-[var(--tm-border-strong)] px-3 py-2 hover:bg-[var(--tm-bg-sunken)]'
    } ${className}`}
  >
    <span className={`min-w-0 truncate text-[11px] font-bold uppercase tracking-[0.12em] ${alert ? 'text-[var(--tm-danger)]' : 'text-[var(--tm-ink-muted)]'}`}>
      {label}
      <span className="ml-2 tabular-nums">{count}</span>
    </span>
    {open && <span aria-hidden className="h-px flex-1 bg-[var(--tm-border)]" />}
    {!open && <span className="flex-1" />}
    <ChevronDown aria-hidden className={`h-4 w-4 shrink-0 text-[var(--tm-ink-muted)] transition-transform duration-200 motion-reduce:transition-none ${open ? '' : '-rotate-90'}`} />
  </button>
);
