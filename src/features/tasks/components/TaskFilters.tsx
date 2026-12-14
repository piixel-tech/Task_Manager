import React, { useEffect, useRef, useState } from 'react';
import { SlidersHorizontal, X } from 'lucide-react';
import { BottomSheet } from '../../../components/ui/BottomSheet';

export interface FilterChip {
  key: string;
  label: string;
  onRemove: () => void;
}

export interface FilterField {
  key: string;
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
  /** The options are still being fetched: the select shows "Loading…" and can't be used yet. */
  loading?: boolean;
}

const SELECT =
  'h-10 w-full rounded-full border border-[var(--tm-border)] bg-[var(--tm-card)] px-3.5 text-[13px] font-semibold text-[var(--tm-ink)] outline-none focus-visible:shadow-glow disabled:opacity-60';

/** True on phones and tablets, where the filters open as a bottom sheet instead of a popover (it would open below the fold). */
const usePhone = () => {
  const query = '(max-width: 1023px)';
  const [phone, setPhone] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(query).matches);
  useEffect(() => {
    const mq = window.matchMedia?.(query);
    if (!mq) return;
    const on = () => setPhone(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return phone;
};

/**
 * "Filters" button with a count badge. It opens a popover (a bottom sheet on phones) with one select per filter, "Clear all" and
 * "Show N tasks". Picking a value applies it at once and the menu stays open, so several filters can be set in a row; it closes on
 * "Show N tasks", an outside click or Esc. It is anchored to its button and does not close when the page behind it re-renders or scrolls.
 */
export const FiltersPopover: React.FC<{
  fields: FilterField[];
  activeCount: number;
  resultCount: number;
  onClearAll: () => void;
  /** A round icon button (a dot marks active filters), for sitting inside the search bar. */
  iconOnly?: boolean;
}> = ({ fields, activeCount, resultCount, onClearAll, iconOnly }) => {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const phone = usePhone();

  useEffect(() => {
    if (!open || phone) return; // the bottom sheet handles its own backdrop and Esc
    const inside = (t: EventTarget | null) => !!ref.current && t instanceof Node && ref.current.contains(t);
    const onDown = (e: MouseEvent | TouchEvent) => !inside(e.target) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
      document.removeEventListener('keydown', onKey);
      };
  }, [open, phone]);

  const body = (
    <>
      <div className="space-y-3">
        {fields.map((f) => {
          const empty = !f.loading && f.options.every((o) => !o.value); // only the "All …" entry: nothing to pick
          const options = f.loading ? [{ value: '', label: 'Loading…' }] : empty ? [{ value: '', label: 'No options' }] : f.options;
          return (
            <label key={f.key} className="block">
              <span className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.1em] text-[var(--tm-ink-muted)]">{f.label}</span>
              <select
                value={f.loading || empty ? '' : f.value}
                disabled={f.loading || empty}
                aria-busy={f.loading || undefined}
                onChange={(e) => f.onChange(e.target.value)}
                className={SELECT}
              >
                {options.map((o) => (
                  <option key={o.value || 'any'} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
          );
        })}
      </div>
      <div className="mt-4 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onClearAll}
          disabled={activeCount === 0}
          className="h-10 rounded-full px-3 text-[13px] font-semibold text-[var(--tm-ink-soft)] transition-colors hover:bg-[var(--tm-bg-sunken)] disabled:opacity-40"
        >
          Clear all
        </button>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="h-10 rounded-full bg-[var(--tm-accent)] px-4 text-[13px] font-semibold text-[var(--tm-accent-ink)] hover:brightness-95"
        >
          Show {resultCount} {resultCount === 1 ? 'task' : 'tasks'}
        </button>
      </div>
    </>
  );

  return (
    <div className="relative shrink-0" ref={ref}>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        aria-label={iconOnly ? (activeCount > 0 ? `Filters, ${activeCount} active` : 'Filters') : undefined}
        title={iconOnly ? 'Filters' : undefined}
        className={`${iconOnly ? 'relative grid h-8 w-8 place-items-center rounded-full text-[var(--tm-ink-soft)] transition-colors hover:bg-[var(--tm-card)] hover:text-[var(--tm-ink)] focus-visible:outline-none focus-visible:shadow-glow' : `inline-flex h-10 items-center gap-2 rounded-full border px-4 text-[13px] font-semibold transition-colors focus-visible:outline-none focus-visible:shadow-glow ${
          activeCount > 0
            ? 'border-transparent bg-[var(--tm-primary-soft)] text-[var(--tm-primary-dark)]'
            : 'border-[var(--tm-border)] bg-[var(--tm-card)] text-[var(--tm-ink-soft)] hover:border-[var(--tm-border-strong)] hover:text-[var(--tm-ink)]'
        }`}`}
      >
        <SlidersHorizontal className="h-4 w-4" />
        {!iconOnly && 'Filters'}
        {iconOnly && activeCount > 0 && <span aria-hidden className="absolute right-1 top-1 h-2 w-2 rounded-full bg-[var(--tm-primary-light)] ring-2 ring-[var(--tm-bg-sunken)]" />}
        {!iconOnly && activeCount > 0 && (
          <span
            aria-label={`${activeCount} active`}
            className="grid h-5 min-w-5 place-items-center rounded-full bg-[var(--tm-primary)] px-1.5 text-[11px] font-bold tabular-nums text-[var(--tm-on-primary)]"
          >
            {activeCount}
          </span>
        )}
      </button>

      {open && !phone && (
        <div
          role="dialog"
          aria-label="Filters"
          className={`glass-strong animate-fade-in absolute ${iconOnly ? 'right-0' : 'left-0'} top-[calc(100%+8px)] z-50 w-[min(320px,calc(100vw-2rem))] rounded-[var(--tm-radius-lg)] p-4`}
        >
          {body}
        </div>
      )}
      {phone && (
        <BottomSheet isOpen={open} onClose={() => setOpen(false)} title="Filters">
          {body}
        </BottomSheet>
      )}
    </div>
  );
};

/**
 * Applied filters as removable chips, with an optional "Clear all" link. `scroll` keeps them on one line that scrolls sideways
 * (next to the Filters button, and on phones) instead of wrapping.
 */
export const FilterChips: React.FC<{ chips: FilterChip[]; onClearAll?: () => void; scroll?: boolean; clearLabel?: string }> = ({ chips, onClearAll, scroll, clearLabel = 'Clear all' }) =>
  chips.length === 0 ? null : (
    <div
      className={
        scroll
          ? 'flex min-w-0 flex-1 items-center gap-2 overflow-x-auto whitespace-nowrap py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden'
          : 'flex flex-wrap items-center gap-2'
      }
    >
      {chips.map((c) => (
        <span
          key={c.key}
          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full bg-[var(--tm-primary-soft)] pl-3 pr-1.5 text-[12px] font-semibold text-[var(--tm-primary-dark)]"
        >
          {c.label}
          <button
            type="button"
            onClick={c.onRemove}
            aria-label={`Remove filter ${c.label}`}
            className="grid h-5 w-5 place-items-center rounded-full transition-colors hover:bg-[var(--tm-bg-sunken)]"
          >
            <X className="h-3 w-3" />
          </button>
        </span>
      ))}
      {onClearAll && (
        <button type="button" onClick={onClearAll} className="shrink-0 px-1 text-[12px] font-semibold text-[var(--tm-ink-soft)] underline-offset-2 hover:underline">
          {clearLabel}
        </button>
      )}
    </div>
  );
