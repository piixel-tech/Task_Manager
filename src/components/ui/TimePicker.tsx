import React, { useId, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';

/** "HH:MM" (24 hour) <-> the three parts people see. */
const pad = (n: number) => String(n).padStart(2, '0');
const parse = (v: string) => {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(v);
  if (!m) return null;
  const h = Number(m[1]);
  return { hour: h % 12 || 12, minute: Number(m[2]), pm: h >= 12 };
};
const build = (hour: number, minute: number, pm: boolean) => `${pad((hour % 12) + (pm ? 12 : 0))}:${pad(minute)}`;

export interface TimePickerProps {
  label?: string;
  /** 24-hour "HH:MM", or "" for nothing picked yet. */
  value: string;
  onChange: (value: string) => void;
  id?: string;
  required?: boolean;
  disabled?: boolean;
  error?: string;
  helperText?: string;
  /** Minutes the arrows move by (default 5). Typing accepts any minute. */
  step?: number;
}

/**
 * The app's one time picker: hour, minute and AM / PM. Type the numbers, or use the arrows (the minute arrows move in 5-minute steps).
 * The value is "HH:MM" in 24 hours, the same as a native time input, so it drops in where one was. Big touch targets for phones.
 */
export const TimePicker: React.FC<TimePickerProps> = ({ label, value, onChange, id, required, disabled, error, helperText, step = 5 }) => {
  const auto = useId();
  const base = id || auto;
  const p = parse(value);
  const [draft, setDraft] = useState<{ field: 'hour' | 'minute'; text: string } | null>(null);

  const set = (hour: number, minute: number, pm: boolean) => onChange(build(hour, minute, pm));
  const current = p ?? { hour: 9, minute: 0, pm: false };

  const nudgeHour = (d: number) => set(((current.hour - 1 + d + 12) % 12) + 1, current.minute, current.pm);
  const nudgeMinute = (d: number) => {
    const m = d > 0 ? (Math.floor(current.minute / step) + 1) * step : (Math.ceil(current.minute / step) - 1) * step;
    set(current.hour, ((m % 60) + 60) % 60, current.pm);
  };

  const type = (field: 'hour' | 'minute', raw: string) => {
    const text = raw.replace(/\D/g, '').slice(0, 2);
    setDraft({ field, text });
    if (text === '') return;
    const n = Number(text);
    if (field === 'hour' && n >= 1 && n <= 12) set(n, current.minute, current.pm);
    if (field === 'minute' && n >= 0 && n <= 59) set(current.hour, n, current.pm);
  };

  const key = (field: 'hour' | 'minute') => (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    setDraft(null);
    (field === 'hour' ? nudgeHour : nudgeMinute)(e.key === 'ArrowUp' ? 1 : -1);
  };

  const shown = (field: 'hour' | 'minute') => (draft?.field === field ? draft.text : p ? pad(field === 'hour' ? p.hour : p.minute) : '');
  const arrow = 'grid h-5 w-8 place-items-center rounded-full text-[var(--tm-ink-muted)] hover:bg-[var(--tm-bg-sunken)] hover:text-[var(--tm-ink)] disabled:opacity-40 max-md:h-7';
  const num =
    'h-8 w-10 max-lg:min-w-11 rounded-full bg-transparent text-center text-[16px] font-semibold tabular-nums text-[var(--tm-ink)] outline-none placeholder:text-[var(--tm-ink-muted)] focus:bg-[var(--tm-primary-soft)] disabled:opacity-60';

  const column = (field: 'hour' | 'minute', label: string) => (
    <div className="flex flex-col items-center">
      <button type="button" tabIndex={-1} aria-label={`More ${label}`} disabled={disabled} onClick={() => (setDraft(null), field === 'hour' ? nudgeHour(1) : nudgeMinute(1))} className={arrow}>
        <ChevronUp className="h-3.5 w-3.5" />
      </button>
      <input
        id={field === 'hour' ? base : `${base}-minute`}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        aria-label={label}
        placeholder="--"
        disabled={disabled}
        value={shown(field)}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => type(field, e.target.value)}
        onKeyDown={key(field)}
        onBlur={() => setDraft(null)}
        className={num}
      />
      <button type="button" tabIndex={-1} aria-label={`Less ${label}`} disabled={disabled} onClick={() => (setDraft(null), field === 'hour' ? nudgeHour(-1) : nudgeMinute(-1))} className={arrow}>
        <ChevronDown className="h-3.5 w-3.5" />
      </button>
    </div>
  );

  return (
    <div className="w-full space-y-1.5">
      {label && (
        <label htmlFor={base} className="block pl-1 text-[12px] font-semibold text-[var(--tm-ink-soft)]">
          {label}
        </label>
      )}
      <div
        role="group"
        aria-label={label ? `${label}, hour, minute and AM or PM` : 'Time'}
        className={`relative inline-flex items-center gap-1 rounded-full border bg-[var(--tm-card)] px-3 py-1 transition-[border-color,box-shadow] focus-within:shadow-glow ${
          error ? 'border-[var(--tm-danger)]' : 'border-[var(--tm-border)] hover:border-[var(--tm-border-strong)] focus-within:border-[var(--tm-primary)]'
        }`}
      >
        {column('hour', 'hour')}
        <span aria-hidden="true" className="pb-0.5 text-[16px] font-bold text-[var(--tm-ink-muted)]">
          :
        </span>
        {column('minute', 'minute')}
        <div role="radiogroup" aria-label="AM or PM" className="ml-1.5 flex flex-col gap-0.5 rounded-full bg-[var(--tm-card-muted)] p-0.5">
          {(['AM', 'PM'] as const).map((half) => {
            const on = current.pm === (half === 'PM') && !!p;
            return (
              <button
                key={half}
                type="button"
                role="radio"
                aria-checked={on}
                disabled={disabled}
                onClick={() => set(current.hour, current.minute, half === 'PM')}
                className={`h-6 min-w-10 max-lg:min-w-11 rounded-full px-2 text-[12px] font-bold transition-colors max-md:h-7 ${
                  on ? 'bg-[var(--tm-solid)] text-[var(--tm-solid-ink)]' : 'text-[var(--tm-ink-soft)] hover:bg-[var(--tm-bg-sunken)]'
                }`}
              >
                {half}
              </button>
            );
          })}
        </div>
        {/* What the form check looks at: "required" is only met once a time is picked. */}
        <input type="text" tabIndex={-1} aria-hidden="true" readOnly required={required} value={value} data-label={label} className="pointer-events-none absolute inset-0 h-full w-full opacity-0" />
      </div>
      {error ? (
        <p role="alert" className="text-[12px] font-medium text-[var(--tm-danger)]">
          {error}
        </p>
      ) : helperText ? (
        <p className="text-[12px] text-[var(--tm-ink-muted)]">{helperText}</p>
      ) : null}
    </div>
  );
};
