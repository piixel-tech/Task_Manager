import React, { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import { Modal } from '../../../components/ui/Modal';
import { Button } from '../../../components/ui/Button';
import { TimePicker } from '../../../components/ui/TimePicker';
import { useAuthStore } from '../../../store/authStore';
import { useDailyStatusStore } from '../../../store/useDailyStatusStore';
import { socket } from '../../../services/socket';
import { useWorkspaceStore } from '../../../store/useWorkspaceStore';
import { dayOffOn, ymdOf } from '../../workspace/dayOff';
import { halfAt, halfTimes, halfWindow, hoursOr } from '../../workspace/halfDay';
import type { HalfOfDay } from '../../../services/http/calendarApi';
import { DAY_STATUSES, slotText, type DayStatus } from '../statusMeta';

/** The two buttons of a half day. The times under them are the workspace hours split in two (Settings > Workspace). */
const HALVES: { value: HalfOfDay; label: string }[] = [
  { value: 'first', label: 'First half' },
  { value: 'second', label: 'Second half' }
];

/** How long "Skip for now" hides the popup before it asks again. */
const REMIND_MS = 5 * 60 * 1000;

/**
 * Mount once in the app layouts. Loads today's status, asks for it with a popup
 * on the first login of the day (and whenever the user chooses to change it),
 * and keeps the team overview live over the WebSocket.
 */
export const DailyStatusGate: React.FC = () => {
  const user = useAuthStore((s) => s.user);
  const { today, mineLoaded, editing, loadMine, loadOverview, setMine, setSlot, closeEditor, reset } =
    useDailyStatusStore();
  const isStaff = user?.role === 'admin' || user?.role === 'employee';

  const [choice, setChoice] = useState<DayStatus | null>(null);
  const [half, setHalf] = useState<HalfOfDay>(() => halfAt(new Date(), hoursOr(useDailyStatusStore.getState().today, useWorkspaceStore.getState().workspace)));
  const [saving, setSaving] = useState(false);
  const [slotFrom, setSlotFrom] = useState('09:00');
  const [slotTo, setSlotTo] = useState('18:00');
  const [error, setError] = useState<string | null>(null);
  // "Skip for now" hides the popup for REMIND_MS, then it comes back while no status is set.
  const [skipped, setSkipped] = useState(false);

  useEffect(() => {
    if (!isStaff) return;
    loadMine();
    const off = socket.on('daily_status', (e: { user_id?: string }) => {
      loadOverview();
      if (e?.user_id === useAuthStore.getState().user?.id) loadMine(); // an admin corrected my day: show it at once
    });
    return () => {
      off();
      reset();
    };
  }, [isStaff, loadMine, loadOverview, reset]);

  // After "Skip for now", ask again every 5 minutes until a status is set.
  useEffect(() => {
    if (!skipped) return;
    const t = window.setTimeout(() => setSkipped(false), REMIND_MS);
    return () => window.clearTimeout(t);
  }, [skipped]);

  // Holidays and weekly offs are not working days: nobody is asked how they are working.
  const workspace = useWorkspaceStore((s) => s.workspace);
  const offToday = !!dayOffOn(workspace, ymdOf(new Date()), user?.companyId);
  // Admins don't set a daily status, so they are never asked.
  const needsAnswer = user?.role === 'employee' && mineLoaded && today?.status === null && !skipped && !offToday;
  const open = needsAnswer || (editing && user?.role !== 'admin');

  // The "Set my status" link in the reminder email and notification (?status=open) opens the picker, even after "Skip for now".
  useEffect(() => {
    if (!mineLoaded || user?.role !== 'employee') return;
    const url = new URL(window.location.href);
    if (url.searchParams.get('status') !== 'open') return;
    url.searchParams.delete('status');
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
    setSkipped(false);
    if (today?.status !== null) useDailyStatusStore.getState().openEditor();
  }, [mineLoaded, user?.role, today?.status]);

  // Start from the current answer each time the popup opens.
  useEffect(() => {
    if (open) {
      setChoice(today?.status ?? null);
      const mine = hoursOr({ work_start: today?.work_start, work_end: today?.work_end }, workspace); // my own hours today, else the workspace's
      setHalf(today?.half ?? halfAt(new Date(), mine));
      setError(null);
      // The remaining hours: the half that is not leave / WFH (the afternoon after a morning off, the morning after an afternoon off).
      const off = today?.restriction?.off_half;
      const first = halfWindow('first', mine);
      const second = halfWindow('second', mine);
      const whole = mine ? { from: mine.work_start, to: mine.work_end } : { from: '09:00', to: '18:00' };
      const remaining = (off === 'second' ? first : off === 'first' ? second : null) ?? whole;
      setSlotFrom(today?.present_from ?? remaining.from);
      setSlotTo(today?.present_to ?? remaining.to);
    }
  }, [open, workspace, today?.status, today?.half, today?.restriction?.off_half, today?.present_from, today?.present_to, today?.work_start, today?.work_end]);

  if (!isStaff) return null;

  const choiceIndex = DAY_STATUSES.findIndex((s) => s.value === choice);
  const choiceMeta = choiceIndex >= 0 ? DAY_STATUSES[choiceIndex] : null;

  const save = async () => {
    if (!choice) return;
    setSaving(true);
    setError(null);
    try {
      await setMine(choice, choice === 'half_day' ? half : undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save your status');
      void loadMine(); // it may have been submitted from another tab: the lock shows
    } finally {
      setSaving(false);
    }
  };

  const restriction = today?.restriction ?? null;
  const saveSlot = async () => {
    if (slotTo <= slotFrom) return setError('The end time must be after the start time.');
    setSaving(true);
    setError(null);
    try {
      await setSlot(slotFrom, slotTo);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save your hours');
    } finally {
      setSaving(false);
    }
  };

  const close = () => {
    if (editing) closeEditor();
    else setSkipped(true);
  };

  return (
    <Modal
      isOpen={open}
      onClose={close}
      title={editing ? 'Change today’s status' : 'How are you working today?'}
      description="Everyone on the team can see this on the dashboard and your calendar."
      maxWidth="md"
    >
      {/* Radial dial: one quarter of the ticked ring lights up in the chosen status colour. */}
      <div className="relative mx-auto mb-5 h-44 w-44" aria-hidden="true">
        <svg viewBox="0 0 200 200" className="h-full w-full">
          {Array.from({ length: 60 }, (_, i) => {
            const quarter = Math.floor(i / 15);
            const lit = choiceIndex === quarter;
            const a = (i / 60) * Math.PI * 2 - Math.PI / 2;
            const r1 = lit ? 78 : 84;
            return (
              <line
                key={i}
                x1={100 + Math.cos(a) * r1}
                y1={100 + Math.sin(a) * r1}
                x2={100 + Math.cos(a) * 96}
                y2={100 + Math.sin(a) * 96}
                strokeWidth={lit ? 3 : 2}
                strokeLinecap="round"
                style={{
                  stroke: lit ? DAY_STATUSES[quarter].color : 'var(--tm-border-strong)',
                  transition: 'stroke 200ms ease-out'
                }}
              />
            );
          })}
        </svg>
        <div className="absolute inset-[22%] flex flex-col items-center justify-center rounded-full bg-[var(--tm-card)] text-center shadow-soft-sm">
          <span className="text-[15px] font-extrabold leading-tight text-[var(--tm-ink)]">
            {choiceMeta ? choiceMeta.label : 'Pick one'}
          </span>
          {choiceMeta && <span className="mt-0.5 px-2 text-[10.5px] leading-tight text-[var(--tm-ink-muted)]">{choiceMeta.hint}</span>}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        {DAY_STATUSES.map((s) => {
          const selected = choice === s.value;
          return (
            <button
              key={s.value}
              type="button"
              onClick={() => setChoice(s.value)}
              aria-pressed={selected}
              disabled={s.value === 'present' && !!restriction}
              title={s.value === 'present' && restriction ? restriction.message : undefined}
              className={`flex items-center disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:translate-y-0 justify-between gap-2 rounded-full px-4 py-3 text-left transition-all duration-200
                hover:-translate-y-px focus-visible:outline-none focus-visible:shadow-glow ${
                  selected
                    ? 'bg-[var(--tm-solid)] text-[var(--tm-solid-ink)] shadow-soft-sm'
                    : 'bg-[var(--tm-card-muted)] text-[var(--tm-ink)] hover:bg-[var(--tm-bg-sunken)]'
                }`}
            >
              <span className="flex items-center gap-2.5">
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: s.color }} />
                <span className="text-[13.5px] font-bold">{s.label}</span>
              </span>
              {selected && <Check className="h-4 w-4 text-[var(--tm-accent)]" />}
            </button>
          );
        })}
      </div>

      {restriction && (
        <div className="mt-3 space-y-3 rounded-2xl bg-[var(--tm-card-muted)] p-4" role="group" aria-label="Present for the remaining hours">
          <p className="text-[12.5px] font-semibold leading-snug text-[var(--tm-ink)]">{restriction.message}</p>
          {restriction.allow_slot && (
            <>
              <p className="text-[11px] font-bold uppercase tracking-[0.1em] text-[var(--tm-ink-muted)]">Present for the remaining hours</p>
              <div className="grid grid-cols-2 gap-2.5">
                <TimePicker id="present-from" label="From" value={slotFrom} onChange={setSlotFrom} />
                <TimePicker id="present-to" label="To" value={slotTo} onChange={setSlotTo} />
              </div>
              {slotText(today ?? {}) && <p className="text-[12px] text-[var(--tm-ink-muted)]">Saved: {slotText(today ?? {})}</p>}
              <Button type="button" size="sm" onClick={() => void saveSlot()} isLoading={saving} disabled={!slotFrom || !slotTo}>
                Save present hours
              </Button>
            </>
          )}
        </div>
      )}

      {choice === 'half_day' && (
        <div role="radiogroup" aria-label="Which half" className="mt-3 grid grid-cols-2 gap-2.5">
          {HALVES.map((h) => (
            <button
              key={h.value}
              type="button"
              role="radio"
              aria-checked={half === h.value}
              onClick={() => setHalf(h.value)}
              className={`rounded-2xl px-4 py-2.5 text-left transition-colors ${half === h.value ? 'bg-[var(--tm-solid)] text-[var(--tm-solid-ink)]' : 'bg-[var(--tm-card-muted)] text-[var(--tm-ink)] hover:bg-[var(--tm-bg-sunken)]'}`}
            >
              <span className="block text-[13px] font-bold">{h.label}</span>
              <span className={`block text-[11.5px] tabular-nums ${half === h.value ? 'opacity-80' : 'text-[var(--tm-ink-muted)]'}`}>{halfTimes(h.value, hoursOr(today, workspace)) || ' '}</span>
            </button>
          ))}
        </div>
      )}

      {error && (
        <div className="mt-4 tm-error px-4 py-3 text-xs font-semibold">
          {error}
        </div>
      )}

      <div className="mt-6 flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={close}
          className="text-[12.5px] font-semibold text-[var(--tm-ink-muted)] hover:underline"
        >
          {editing ? 'Cancel' : 'Skip for now'}
        </button>
        <Button onClick={save} isLoading={saving} disabled={!choice || (choice === today?.status && (choice !== 'half_day' || half === today?.half))}>
          {editing ? 'Update status' : 'Confirm status'}
        </Button>
      </div>
    </Modal>
  );
};
