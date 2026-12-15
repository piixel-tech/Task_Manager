import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';

export interface SelectOption {
  value: string;
  label: string;
  /** Options with the same group, next to each other, sit under one heading. */
  group?: string;
}

export interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  options: SelectOption[];
  error?: string;
  helperText?: string;
  pill?: boolean;
}

/**
 * Every screen: the browser's own option picker is drawn differently on every device (and breaks inside a scrolling dialog), so the list is drawn
 * here, the same dropdown as the filter pills: under the field (above it when there is no room), inside the screen, scrolling inside itself. The real `<select>` stays in the
 * page, hidden, so the form's value, ref, label and `onChange` all work as before.
 */
const PhoneList: React.FC<{
  anchor: HTMLElement;
  options: SelectOption[];
  value: string;
  onPick: (value: string) => void;
  onClose: () => void;
}> = ({ anchor, options, value, onPick, onClose }) => {
  const box = useRef<HTMLDivElement>(null);
  const vw = document.documentElement.clientWidth;
  const r = anchor.getBoundingClientRect();
  const width = Math.min(r.width, vw - 16);
  const left = Math.min(Math.max(r.left, 8), vw - 8 - width);
  const below = window.innerHeight - r.bottom - 12;
  const above = r.top - 12;
  const up = below < 200 && above > below;
  const maxHeight = Math.max(140, Math.min(320, up ? above : below));
  const place: React.CSSProperties = up ? { bottom: window.innerHeight - r.top + 6 } : { top: r.bottom + 6 };

  useEffect(() => {
    const down = (e: Event) => {
      if (box.current && !box.current.contains(e.target as Node) && !anchor.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    const away = (e: Event) => {
      if (!box.current?.contains(e.target as Node)) onClose();
    };
    document.addEventListener('mousedown', down);
    document.addEventListener('touchstart', down);
    document.addEventListener('keydown', key);
    window.addEventListener('scroll', away, true);
    window.addEventListener('resize', onClose);
    box.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
    return () => {
      document.removeEventListener('mousedown', down);
      document.removeEventListener('touchstart', down);
      document.removeEventListener('keydown', key);
      window.removeEventListener('scroll', away, true);
      window.removeEventListener('resize', onClose);
    };
  }, [anchor, onClose]);

  return createPortal(
    <div
      ref={box}
      role="listbox"
      style={{ left, width, maxHeight, ...place }}
      className="glass-strong fixed z-[90] overflow-y-auto overscroll-contain rounded-[var(--tm-radius-lg)] p-2"
    >
      {options.map((o, i) => {
        const selected = o.value === value;
        return (
          <React.Fragment key={o.value}>
            {o.group && options[i - 1]?.group !== o.group && (
              <p className="px-3.5 pb-1 pt-2 text-[10.5px] font-bold uppercase tracking-[0.12em] text-[var(--tm-ink-muted)]">{o.group}</p>
            )}
            <button
              type="button"
              role="option"
              aria-selected={selected}
              onClick={() => onPick(o.value)}
              className={`flex min-h-11 w-full items-center justify-between gap-3 rounded-full px-3.5 py-2 text-left text-[14px] font-semibold ${
                selected ? 'bg-[var(--tm-primary-soft)] text-[var(--tm-primary-dark)]' : 'text-[var(--tm-ink-soft)] active:bg-[var(--tm-bg-sunken)]'
              }`}
            >
              <span className="min-w-0 truncate">{o.label}</span>
              {selected && <Check className="h-4 w-4 shrink-0" />}
            </button>
          </React.Fragment>
        );
      })}
    </div>,
    document.body
  );
};

export const Select = React.forwardRef<HTMLSelectElement, SelectProps>(
  ({ label, options, error, helperText, className = '', id, pill: _pill = false, ...props }, ref) => {
    const selectId = id || (label ? label.toLowerCase().replace(/\s+/g, '-') : undefined);
    const [open, setOpen] = useState(false);
    const inner = useRef<HTMLSelectElement | null>(null);
    const [field, setField] = useState<HTMLButtonElement | null>(null);
    // Only used when the form does not pass `value` (an uncontrolled select): what was last picked.
    const [picked, setPicked] = useState<string | null>(null);
    const setRefs = useCallback(
      (el: HTMLSelectElement | null) => {
        inner.current = el;
        if (typeof ref === 'function') ref(el);
        else if (ref) ref.current = el;
      },
      [ref]
    );
    const close = useCallback(() => setOpen(false), []);
    const current = String(props.value ?? picked ?? props.defaultValue ?? options[0]?.value ?? '');
    const shown = options.find((o) => o.value === current) ?? options[0];

    // Choosing sets the real select and fires its change event, so a controlled or uncontrolled form behaves exactly as with the native picker.
    const pick = (value: string) => {
      const el = inner.current;
      setOpen(false);
      setPicked(value);
      if (!el) return;
      const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
      set?.call(el, value);
      el.dispatchEvent(new Event('change', { bubbles: true }));
    };

    return (
      <div className="w-full space-y-1.5">
        {label && (
          <label
            htmlFor={selectId}
            className="block pl-1 text-[12px] font-semibold text-[var(--tm-ink-soft)]"
          >
            {label}
          </label>
        )}
        <div className="relative">
          {(
            <button
              ref={setField}
              type="button"
              aria-haspopup="listbox"
              aria-expanded={open}
              aria-label={label ? `${label}: ${shown?.label ?? ''}` : undefined}
              disabled={props.disabled}
              onClick={() => setOpen((o) => !o)}
              className={`absolute inset-0 z-10 w-full rounded-full ${props.disabled ? 'cursor-not-allowed' : ''}`}
            >
              <span className="sr-only">{shown?.label}</span>
            </button>
          )}
          <select
            ref={setRefs}
            id={selectId}
            tabIndex={-1}
            className={`w-full appearance-none rounded-full border bg-[var(--tm-card)] py-3 pl-5 pr-11
              text-[14px] font-medium text-[var(--tm-ink)] outline-none transition-[border-color,box-shadow]
              duration-[var(--tm-dur-fast)] focus:shadow-glow
              ${
                error
                  ? 'border-[var(--tm-danger)]'
                  : 'border-[var(--tm-border)] hover:border-[var(--tm-border-strong)] focus:border-[var(--tm-primary)]'
              } ${className}`}
            {...props}
          >
            {options.map((opt, i) => {
              const el = (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              );
              if (!opt.group) return el;
              if (options[i - 1]?.group === opt.group) return null; // already inside this group's heading
              const members = [];
              for (let j = i; options[j]?.group === opt.group; j++) members.push(options[j]);
              return (
                <optgroup key={`group-${opt.group}`} label={opt.group}>
                  {members.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </optgroup>
              );
            })}
          </select>
          <ChevronDown className={`pointer-events-none absolute right-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--tm-ink-muted)] transition-transform ${open ? 'rotate-180' : ''}`} />
          {open && field && <PhoneList anchor={field} options={options} value={current} onPick={pick} onClose={close} />}
        </div>
        {error ? (
          <p role="alert" className="text-[12px] font-medium text-[var(--tm-danger)]">{error}</p>
        ) : helperText ? (
          <p className="text-[12px] text-[var(--tm-ink-muted)]">{helperText}</p>
        ) : null}
      </div>
    );
  }
);

Select.displayName = 'Select';
