import React from 'react';
import { Input } from './Input';
import { TimePicker } from './TimePicker';

export interface DateTimeInputProps {
  label?: string;
  /** Local "YYYY-MM-DDTHH:mm", or "" for nothing picked. */
  value: string;
  onChange: (value: string) => void;
  /** Earliest allowed, same format. Only its date narrows the calendar; the caller still checks the time. */
  min?: string;
  required?: boolean;
  error?: string;
}

/** A date and the shared time picker side by side, for the places that used a native date-and-time input. */
export const DateTimeInput: React.FC<DateTimeInputProps> = ({ label, value, onChange, min, required, error }) => {
  const [date = '', time = ''] = value.split('T');
  const today = () => {
    const n = new Date();
    return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
  };
  return (
    <div className="w-full space-y-1.5">
      {label && <p className="pl-1 text-[12px] font-semibold text-[var(--tm-ink-soft)]">{label}</p>}
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-[10rem] flex-1">
          <Input
            aria-label={label ? `${label}, date` : 'Date'}
            type="date"
            value={date}
            min={min?.slice(0, 10)}
            required={required}
            onChange={(e) => onChange(e.target.value ? `${e.target.value}T${time || '09:00'}` : '')}
          />
        </div>
        <TimePicker
          id={label ? `${label.toLowerCase().replace(/\s+/g, '-')}-time` : undefined}
          value={time}
          required={required}
          onChange={(t) => onChange(`${date || (min?.slice(0, 10) ?? today())}T${t}`)}
        />
      </div>
      {error && (
        <p role="alert" className="text-[12px] font-medium text-[var(--tm-danger)]">
          {error}
        </p>
      )}
    </div>
  );
};
