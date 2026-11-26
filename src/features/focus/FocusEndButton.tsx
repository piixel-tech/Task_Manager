import React, { useEffect, useState } from 'react';
import { Goal } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { focusApi } from '../../services/http/focusApi';
import { focusEndLabel, isActive, useFocusStore } from '../../store/useFocusStore';
import { toast } from '../../store/useToastStore';

/** Ends my Focus mode: the same call as "End focus now" in the Focus menu. Resolves true when it ended. */
export async function endFocus(): Promise<boolean> {
  try {
    const end = await focusApi.end();
    useFocusStore.getState().setMine(isActive(end) ? end : null);
    toast.success('Focus mode off', 'Welcome back.');
    return true;
  } catch (err) {
    toast.error(err instanceof Error ? err.message : 'Could not end Focus mode');
    return false;
  }
}

/** Is something else (a dialog, a menu, a text field) already using the Escape key? */
const escapeIsTaken = (e: KeyboardEvent): boolean => {
  if (e.defaultPrevented) return true;
  const t = e.target as HTMLElement | null;
  if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))) return true;
  return !!document.querySelector('[role="dialog"]:not([data-focus-end]), [role="alertdialog"], [aria-modal="true"]');
};

/**
 * While Focus mode is on, the page behind is grayed and blurred. This pill floats above that veil, sharp and clickable, and says
 * when focus ends; Esc ends it too (unless a dialog or a text field is using the key).
 */
export const FocusEndButton: React.FC = () => {
  const mine = useFocusStore((s) => s.mine);
  const now = useFocusStore((s) => s.now);
  const until = isActive(mine, now) ? mine : null;
  const [busy, setBusy] = useState(false);

  const end = async () => {
    setBusy(true);
    await endFocus();
    setBusy(false);
  };

  useEffect(() => {
    if (!until) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || escapeIsTaken(e)) return;
      e.preventDefault();
      void endFocus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [until]);

  if (!until) return null;
  return (
    // z-[47]: above the veil (45) and the top bar (46), below dialogs and toasts; the veil's filter never reaches it.
    <div
      data-focus-end
      role="region"
      aria-label="Focus mode"
      className="fixed bottom-6 left-1/2 z-[47] flex -translate-x-1/2 items-center gap-3 rounded-full bg-[var(--tm-solid)] py-2 pl-4 pr-2 text-[var(--tm-solid-ink)] shadow-soft-lg max-sm:bottom-20"
    >
      <Goal className="h-4 w-4 text-[var(--tm-solid-accent)]" aria-hidden />
      <span className="text-[13px] font-semibold">In focus until {focusEndLabel(until)}</span>
      <Button size="sm" variant="secondary" isLoading={busy} onClick={() => void end()} aria-label="End focus (Esc)" title="End focus (Esc)">
        End focus
      </Button>
    </div>
  );
};
