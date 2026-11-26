import React from 'react';
import { Check } from 'lucide-react';
import type { LeaveApprover } from '../../../services/http/leaveApi';

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('');

/**
 * "Approver": every admin as a tick-box row, grouped under their company. Tick one or several; any one of them can decide.
 * Shared by the summary card and the Request leave modal.
 */
export const ApproverPicker: React.FC<{
  label?: string;
  admins: LeaveApprover[] | null;
  selected: string[];
  onChange: (ids: string[]) => void;
}> = ({ label = 'Approver', admins, selected, onChange }) => {
  const groups = new Map<string, LeaveApprover[]>();
  for (const a of admins ?? []) {
    const key = a.company_name || 'Other';
    groups.set(key, [...(groups.get(key) ?? []), a]);
  }
  const toggle = (id: string) => onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  const all = (admins ?? []).map((a) => a.id);
  const allPicked = all.length > 1 && all.every((id) => selected.includes(id));

  return (
    <fieldset className="min-w-0">
      <div className="mb-1.5 flex items-center justify-between pl-1">
        <legend className="float-left text-[12px] font-semibold text-[var(--tm-ink-soft)]">{label}</legend>
        <span className="flex items-center gap-2 text-[12px] text-[var(--tm-ink-muted)]">
          {selected.length > 0 && <span className="tabular-nums">{selected.length} selected</span>}
          {all.length > 1 && (
            <button type="button" onClick={() => onChange(allPicked ? [] : all)} className="font-semibold text-[var(--tm-ink-soft)] underline-offset-2 hover:text-[var(--tm-ink)] hover:underline">
              {allPicked ? 'Clear' : 'Select all'}
            </button>
          )}
        </span>
      </div>

      <div className="clear-both max-h-60 overflow-y-auto rounded-2xl border border-[var(--tm-border)] bg-[var(--tm-card)] p-1.5">
        {!admins ? (
          <p className="px-3 py-2.5 text-[13px] text-[var(--tm-ink-muted)]">Loading…</p>
        ) : admins.length === 0 ? (
          <p className="px-3 py-2.5 text-[13px] text-[var(--tm-ink-muted)]">No admin to send it to</p>
        ) : (
          [...groups.entries()].map(([company, list]) => (
            <div key={company} role="group" aria-label={company} className="[&:not(:first-child)]:mt-1.5">
              <p className="px-3 pb-1 pt-1.5 text-[10.5px] font-semibold uppercase tracking-[0.1em] text-[var(--tm-ink-muted)]">{company}</p>
              {list.map((a) => {
                const on = selected.includes(a.id);
                return (
                  <label
                    key={a.id}
                    className={`flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 transition-colors ${on ? 'bg-[var(--tm-card-muted)]' : 'hover:bg-[var(--tm-card-muted)]'}`}
                  >
                    <input type="checkbox" className="peer sr-only" checked={on} onChange={() => toggle(a.id)} aria-label={`${a.name}, ${company}`} />
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[var(--tm-bg-sunken)] text-[11px] font-bold text-[var(--tm-ink-soft)]">{initials(a.name)}</span>
                    <span className="min-w-0 flex-1 truncate text-[13.5px] font-semibold text-[var(--tm-ink)]">{a.name}</span>
                    <span
                      aria-hidden
                      className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--tm-primary)] ${
                        on ? 'border-transparent bg-[var(--tm-solid)] text-[var(--tm-solid-ink)]' : 'border-[var(--tm-border-strong)] text-transparent'
                      }`}
                    >
                      <Check className="h-3 w-3" strokeWidth={3} />
                    </span>
                  </label>
                );
              })}
            </div>
          ))
        )}
      </div>
    </fieldset>
  );
};
