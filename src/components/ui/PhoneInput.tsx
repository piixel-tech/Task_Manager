import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search } from 'lucide-react';
import {
  AE, AR, AU, BD, BH, BR, CA, CH, CN, DE, EG, ES, FR, GB, HK, ID, IE, IL, IN, IT, JP, KE, KR, KW, LK, MX, MY, NG, NL, NP, NZ, OM, PH, PK, PL, PT, QA, RU, SA, SE, SG, TH, TR, US, VN, ZA
} from 'country-flag-icons/react/3x2';
import type { FlagComponent } from 'country-flag-icons/react/3x2';
import { COUNTRIES, countryByCode, digitsText, formatPhone, parsePhone, phoneError, type Country } from '../../utils/countries';

const FLAGS: Record<string, FlagComponent> = {
  AE, AR, AU, BD, BH, BR, CA, CH, CN, DE, EG, ES, FR, GB, HK, ID, IE, IL, IN, IT, JP, KE, KR, KW, LK, MX, MY, NG, NL, NP, NZ, OM, PH, PK, PL, PT, QA, RU, SA, SE, SG, TH, TR, US, VN, ZA
};

/** A country's flag as a small picture (flag emoji do not show on Windows). */
export const Flag: React.FC<{ code: string; className?: string }> = ({ code, className = 'h-3.5 w-5' }) => {
  const Svg = FLAGS[code];
  return Svg ? <Svg aria-hidden className={`${className} shrink-0 rounded-[2px]`} /> : <span aria-hidden className={`${className} shrink-0 rounded-[2px] bg-[var(--tm-bg-sunken)]`} />;
};

/**
 * Phone number: a country-code picker (flag, name, search; India +91 to start) and a number that takes digits only.
 * The value is "+91 9876543210" (or "" when empty). The length is checked per country, with our own message under the field.
 */
export const PhoneInput: React.FC<{
  label?: string;
  value: string;
  onChange: (value: string) => void;
  /** Show the message for a wrong length (the parent shows it right away or after the field was left). */
  helperText?: string;
}> = ({ label = 'Phone', value, onChange, helperText }) => {
  const id = useId();
  const parsed = useMemo(() => parsePhone(value), [value]);
  const [code, setCode] = useState(parsed.country.code);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [touched, setTouched] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const country = countryByCode(code);

  // Follow the saved value (after saving, or from another tab) unless it is the one we just produced.
  useEffect(() => {
    if (value) setCode((c) => (countryByCode(c).dial === parsed.country.dial ? c : parsed.country.code)); // +1 stays Canada if it was picked
  }, [parsed.country.code, parsed.country.dial, value]);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  const national = parsed.national;
  const error = touched ? phoneError(country, national) : null;
  const list = COUNTRIES.filter((c) => {
    const q = query.trim().toLowerCase().replace(/^\+/, '');
    return !q || c.name.toLowerCase().includes(q) || c.dial.startsWith(q) || c.code.toLowerCase() === q;
  });

  const pick = (c: Country) => {
    setCode(c.code);
    setOpen(false);
    setQuery('');
    onChange(formatPhone(c, national.slice(0, c.max)));
  };

  return (
    <div className="w-full space-y-1.5">
      <label htmlFor={`${id}-number`} className="block pl-1 text-[12px] font-semibold text-[var(--tm-ink-soft)]">
        {label}
      </label>
      <div ref={box} className="relative flex gap-2">
        <button
          type="button"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-label={`Country code, ${country.name} +${country.dial}`}
          onClick={() => setOpen((o) => !o)}
          className="flex shrink-0 items-center gap-2 rounded-full border border-[var(--tm-border)] bg-[var(--tm-card)] py-3 pl-4 pr-3 text-[14px] font-medium text-[var(--tm-ink)] outline-none transition-[border-color,box-shadow] hover:border-[var(--tm-border-strong)] focus-visible:border-[var(--tm-primary)] focus-visible:shadow-glow"
        >
          <Flag code={country.code} />
          <span className="tabular-nums">+{country.dial}</span>
          <ChevronDown className="h-4 w-4 text-[var(--tm-ink-muted)]" />
        </button>
        <input
          id={`${id}-number`}
          type="text"
          inputMode="numeric"
          autoComplete="tel-national"
          value={national}
          maxLength={country.max}
          aria-invalid={error ? true : undefined}
          aria-describedby={`${id}-msg`}
          onChange={(e) => onChange(formatPhone(country, e.target.value.replace(/\D/g, '').slice(0, country.max)))}
          onBlur={() => setTouched(true)}
          className={`min-w-0 flex-1 rounded-full border bg-[var(--tm-card)] px-5 py-3 text-[14px] tabular-nums text-[var(--tm-ink)] outline-none transition-[border-color,box-shadow] focus:shadow-glow ${
            error ? 'border-[var(--tm-danger)]' : 'border-[var(--tm-border)] hover:border-[var(--tm-border-strong)] focus:border-[var(--tm-primary)]'
          }`}
        />

        {open && (
          <div className="glass-strong absolute left-0 top-[calc(100%+8px)] z-30 w-80 max-w-[calc(100vw-3rem)] rounded-[var(--tm-radius-lg)] p-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--tm-ink-muted)]" />
              <input
                autoFocus
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search country or code"
                aria-label="Search country or code"
                className="w-full rounded-full border border-[var(--tm-border)] bg-[var(--tm-card)] py-2 pl-9 pr-3 text-[13px] text-[var(--tm-ink)] outline-none focus:border-[var(--tm-primary)]"
              />
            </div>
            <ul role="listbox" aria-label="Countries" className="mt-2 max-h-60 overflow-y-auto">
              {list.length === 0 && <li className="px-3 py-3 text-center text-[12.5px] text-[var(--tm-ink-muted)]">No country found.</li>}
              {list.map((c) => (
                <li key={c.code} role="option" aria-selected={c.code === code}>
                  <button
                    type="button"
                    onClick={() => pick(c)}
                    className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-[13.5px] text-[var(--tm-ink)] hover:bg-[var(--tm-bg-sunken)]"
                  >
                    <Flag code={c.code} />
                    <span className="min-w-0 flex-1 truncate font-medium">{c.name}</span>
                    <span className="tabular-nums text-[var(--tm-ink-muted)]">+{c.dial}</span>
                    {c.code === code && <Check className="h-4 w-4 text-[var(--tm-primary-dark)]" />}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      {error ? (
        <p id={`${id}-msg`} role="alert" className="pl-1 text-[12px] font-medium text-[var(--tm-danger)]">
          {error}
        </p>
      ) : (
        <p id={`${id}-msg`} className="pl-1 text-[12px] text-[var(--tm-ink-muted)]">
          {helperText ?? `Digits only, ${digitsText(country)} for ${country.name}.`}
        </p>
      )}
    </div>
  );
};
