import React, { useEffect, useState } from 'react';
import { format, parseISO } from 'date-fns';
import { Modal } from '../../../components/ui/Modal';
import { Button } from '../../../components/ui/Button';
import { Textarea } from '../../../components/ui/Input';
import { TimePicker } from '../../../components/ui/TimePicker';
import { useConfirm } from '../../../hooks/useConfirm';
import { statusApi, type HalfOfDay, type StatusEntry } from '../../../services/http/calendarApi';
import { ABSENT_STATUS, DAY_STATUSES, statusMeta, type DayStatus } from '../statusMeta';
import { useWorkspaceStore } from '../../../store/useWorkspaceStore';
import { halfAt, halfLabel, halfTimes, hoursOr, useHalfLabels } from '../../workspace/halfDay';

/** "Half day · Second half (1:30 PM – 5:00 PM)", "Present". The times come from Settings > Workspace. */
export const statusLabel = (status: DayStatus | null | undefined, half?: HalfOfDay | null, own?: { work_start?: string | null; work_end?: string | null } | null): string => {
  const label = statusMeta(status)?.label ?? 'Not set';
  return status === 'half_day' && half ? `${label} · ${halfLabel(half, hoursOr(own, useWorkspaceStore.getState().workspace))}` : label;
};

const clock = (iso?: string | null) => (iso ? format(parseISO(iso), 'h:mm a') : '—');

/** What is on record for the day: enough to start the form from, and to show who changed it before. */
export type DayRecord = Pick<StatusEntry, 'status' | 'login_at' | 'half' | 'edited' | 'edited_by_name' | 'edit_note' | 'edits' | 'work_start' | 'work_end'>;

/**
 * Admin only: set a person's status and login time for a day, with an optional note. The day is then marked "Edited by admin" for everyone,
 * and the original status and time stay in the log shown here.
 */
export const EditDayModal: React.FC<{
  isOpen: boolean;
  onClose: () => void;
  person: { id: string; name: string };
  /** YYYY-MM-DD */
  date: string;
  current: DayRecord | null;
  onSaved: () => void;
}> = ({ isOpen, onClose, person, date, current, onSaved }) => {
  const confirm = useConfirm();
  const live = useHalfLabels().ws;
  const ws = hoursOr(current, live); // their own hours on that day, when the day has a record
  const [status, setStatus] = useState<DayStatus>('present');
  const [time, setTime] = useState('09:00');
  const [half, setHalf] = useState<HalfOfDay>('first');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setStatus(current?.status ?? 'present');
    setTime(current?.login_at ? format(parseISO(current.login_at), 'HH:mm') : '09:00');
    setHalf(current?.half ?? (current?.login_at ? halfAt(parseISO(current.login_at), ws) : 'first'));
    setNote('');
    setError(null);
  }, [isOpen, current, date]);

  const nice = format(parseISO(date), 'EEE, d MMM yyyy');
  const hasLogin = status !== 'leave' && status !== 'absent';
  // A day the person has submitted (or an admin has already corrected) needs a reason for the audit history.
  const needsReason = !!current && !(current.status === 'absent' && !current.login_at && !current.edited);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (hasLogin && !time) return setError('Pick the login time.');
    if (needsReason && !note.trim()) return setError('Give a reason for the correction. It is kept in the audit history.');
    setError(null);
    const ok = await confirm({
      title: `Edit ${person.name}'s day?`,
      message: `${nice}: ${statusLabel(status, status === 'half_day' ? half : null, current)}${hasLogin ? `, login ${format(parseISO(`${date}T${time}`), 'h:mm a')}` : ''}. The day shows “Edited by admin” and ${person.name} is told.`,
      confirmLabel: 'Save changes',
      action: async () => {
        await statusApi.editDay(person.id, date, {
          status,
          ...(hasLogin ? { login_time: time } : {}),
          ...(status === 'half_day' ? { half } : {}),
          ...(note.trim() ? { note: note.trim() } : {})
        });
      },
      successTitle: 'Attendance updated'
    });
    if (ok) {
      onSaved();
      onClose();
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={`Edit ${person.name}'s day`} description={nice} maxWidth="md">
      <form onSubmit={submit} className="space-y-4">
        <div role="radiogroup" aria-label="Status" className="grid grid-cols-2 gap-2">
          {[...DAY_STATUSES, ABSENT_STATUS].map((s) => (
            <button
              key={s.value}
              type="button"
              role="radio"
              aria-checked={status === s.value}
              onClick={() => setStatus(s.value)}
              className={`flex items-center gap-2.5 rounded-full px-4 py-2.5 text-left text-[13.5px] font-bold transition-colors ${status === s.value ? 'bg-[var(--tm-solid)] text-[var(--tm-solid-ink)]' : 'bg-[var(--tm-card-muted)] text-[var(--tm-ink)] hover:bg-[var(--tm-bg-sunken)]'}`}
            >
              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: s.color }} />
              {s.label}
            </button>
          ))}
        </div>

        {status === 'half_day' && (
          <div role="radiogroup" aria-label="Which half" className="grid grid-cols-2 gap-2">
            {(['first', 'second'] as HalfOfDay[]).map((h) => (
              <button
                key={h}
                type="button"
                role="radio"
                aria-checked={half === h}
                onClick={() => setHalf(h)}
                className={`rounded-2xl px-4 py-2 text-[13px] font-semibold transition-colors ${half === h ? 'bg-[var(--tm-solid)] text-[var(--tm-solid-ink)]' : 'bg-[var(--tm-card-muted)] text-[var(--tm-ink)] hover:bg-[var(--tm-bg-sunken)]'}`}
              >
                {h === 'first' ? 'First half' : 'Second half'}
                {halfTimes(h, ws) && <span className="block text-[11px] font-medium opacity-80">{halfTimes(h, ws)}</span>}
              </button>
            ))}
          </div>
        )}

        {hasLogin && <TimePicker id="edit-day-time" label="Login time" value={time} onChange={setTime} required />}
        <Textarea id="edit-day-note" label={needsReason ? 'Reason for the correction' : 'Note (optional)'} aria-required={needsReason} rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="Why is it being changed?" />

        {current?.edits && current.edits.length > 0 && (
          <div className="rounded-2xl bg-[var(--tm-card-muted)] px-4 py-3">
            <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[var(--tm-ink-muted)]">Earlier edits</p>
            <ul className="mt-1.5 space-y-1.5">
              {current.edits.map((e) => (
                <li key={e.at} className="text-[12.5px] text-[var(--tm-ink-soft)]">
                  <strong className="text-[var(--tm-ink)]">{e.by_name}</strong> · {format(parseISO(e.at), 'd MMM, h:mm a')}: was{' '}
                  {e.from_status ? `${statusLabel(e.from_status, e.from_half, current)}, login ${clock(e.from_login_at)}` : 'not set'} → {statusLabel(e.to_status, e.to_half, current)}, login {clock(e.to_login_at)}
                  {e.note && <span className="block text-[var(--tm-ink-muted)]">“{e.note}”</span>}
                </li>
              ))}
            </ul>
          </div>
        )}

        {error && (
          <div className="tm-error px-4 py-3 text-xs font-semibold" role="alert">
            {error}
          </div>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit">Save changes</Button>
        </div>
      </form>
    </Modal>
  );
};

/** The small "Edited by admin" tag, shown on a day to everyone who can see it. */
export const EditedTag: React.FC<{ by?: string | null; note?: string | null; className?: string }> = ({ by, note, className = '' }) => (
  <span
    title={[by ? `Edited by ${by}` : null, note].filter(Boolean).join(' · ') || undefined}
    className={`inline-flex items-center rounded-full bg-[var(--tm-info-bg)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--tm-info)] ${className}`}
  >
    Edited by admin
  </span>
);
