import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Bell, ChevronUp, X } from 'lucide-react';
import { useToastStore, type Toast } from '../../store/useToastStore';
import { NotificationIcon } from '../../features/notifications/notificationVisuals';
import { sourceOf, stackBySource } from '../../features/notifications/stackBySource';
import { useMotionPrefs } from './useMotionPrefs';
import { spring, toastVariants } from './motion';

/** How long the pile stays after the newest popup arrives (or after the pointer leaves it). */
const HIDE_MS = 5000;

/**
 * Notification popups in "Stack" style: they pile into one stack in the corner, fan out on hover (or a tap on touch screens),
 * and hide by themselves. Dismissing only closes the popup: everything stays in the bell.
 */
export const PopupStack: React.FC<{ popups: Toast[]; onOpen: (t: Toast) => void }> = ({ popups, onOpen }) => {
  const dismiss = useToastStore((s) => s.dismiss);
  const { reduced } = useMotionPrefs();
  const [hover, setHover] = useState(false);
  const [tapped, setTapped] = useState(false);
  const [focused, setFocused] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const fanned = hover || tapped || focused;
  const newestId = popups.length ? popups[popups.length - 1].id : 0;

  const hideAll = () => popups.forEach((t) => dismiss(t.id));

  useEffect(() => {
    if (!newestId || fanned) return;
    const timer = setTimeout(() => useToastStore.getState().dismissPopups(), HIDE_MS);
    return () => clearTimeout(timer);
  }, [newestId, fanned]);

  // Nothing left: the next pile starts collapsed.
  useEffect(() => {
    if (popups.length) return;
    setHover(false);
    setTapped(false);
    setFocused(false);
  }, [popups.length]);

  // A tap anywhere else folds it again.
  useEffect(() => {
    if (!tapped) return;
    const away = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setTapped(false);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [tapped]);

  const newestFirst = [...popups].reverse();
  // Fanned out, popups from the same source sit together, the newest source on top.
  const ordered = stackBySource(newestFirst, (t) => sourceOf(t.notification?.type, t.link)).flatMap((s) =>
    s.items.map((t) => ({ t, label: s.label }))
  );
  const piled = !fanned && ordered.length > 1;
  const visible = fanned ? ordered : ordered.slice(0, 1);
  const hidden = popups.length - 1;

  return (
    <div
      ref={ref}
      aria-label="Notifications"
      onPointerEnter={(e) => e.pointerType === 'mouse' && setHover(true)}
      onPointerLeave={(e) => e.pointerType === 'mouse' && setHover(false)}
      onFocus={(e) => e.target.matches(':focus-visible') && setFocused(true)}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setFocused(false)}
      className={`fixed right-1 top-1 z-[90] w-[min(384px,calc(100vw-0.5rem))] p-3 max-md:top-[env(safe-area-inset-top)] ${
        popups.length ? '' : 'pointer-events-none'
      } ${fanned ? 'max-h-[calc(100dvh-0.5rem)] overflow-y-auto overscroll-contain' : ''}`}
    >
      {fanned && popups.length > 1 && (
        <div className="mb-2 flex justify-end gap-1.5">
          <button
            type="button"
            onClick={() => {
              setHover(false);
              setTapped(false);
              setFocused(false);
            }}
            className="glass-strong flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold text-[var(--tm-ink)]"
          >
            <ChevronUp className="h-3 w-3" />
            Show less
          </button>
          <button type="button" onClick={hideAll} className="glass-strong flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold text-[var(--tm-ink)]">
            <X className="h-3 w-3" />
            Clear
          </button>
        </div>
      )}

      <div className={`relative flex flex-col gap-2.5 ${piled ? (ordered.length > 2 ? 'mb-3' : 'mb-1.5') : ''}`}>
        {piled && ordered.length > 2 && (
          <span aria-hidden className="glass-strong absolute inset-x-6 -bottom-3 h-8 rounded-[var(--tm-radius-lg)]" />
        )}
        {piled && <span aria-hidden className="glass-strong absolute inset-x-3 -bottom-1.5 h-8 rounded-[var(--tm-radius-lg)]" />}
        <AnimatePresence initial={false} mode="popLayout">
          {visible.map(({ t, label }) => (
            <motion.div
              key={t.id}
              layout={!reduced}
              variants={toastVariants}
              initial={reduced ? false : 'hidden'}
              animate="show"
              exit="exit"
              transition={reduced ? { duration: 0 } : spring}
              role="status"
              className="relative flex items-start gap-3 rounded-[var(--tm-radius-lg)] border border-l-4 border-[var(--tm-border)] border-l-[var(--tm-primary)] bg-[var(--tm-card)] p-4 shadow-soft-lg"
            >
              <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[var(--tm-primary-soft)] text-[var(--tm-primary-dark)]">
                {t.notification ? <NotificationIcon n={t.notification} /> : <Bell className="h-4 w-4" />}
              </span>
              <button
                type="button"
                // On a touch screen the first tap fans the pile out instead of opening the top one.
                onClick={() => (piled ? setTapped(true) : onOpen(t))}
                disabled={!piled && !t.link}
                className="min-w-0 flex-1 text-left disabled:cursor-default"
              >
                <span className="flex items-center gap-1.5">
                  <span className="text-[10.5px] font-bold uppercase tracking-[0.1em] text-[var(--tm-primary-dark)]">{label}</span>
                  {(t.notification?.priority === 'important' || t.notification?.type === 'mention') && (
                    <span className="rounded-full bg-[var(--tm-danger-bg)] px-1.5 py-px text-[10px] font-bold text-[var(--tm-danger)]">Important</span>
                  )}
                </span>
                <span className="mt-0.5 block text-[13px] font-bold text-[var(--tm-ink)]">{t.title}</span>
                {t.message && <span className="mt-0.5 line-clamp-3 block text-[12px] leading-snug text-[var(--tm-ink-muted)]">{t.message}</span>}
                {piled && <span className="mt-1 block text-[11px] font-bold text-[var(--tm-primary-dark)]">+{hidden} more</span>}
              </button>
              <button
                type="button"
                aria-label={piled ? 'Dismiss all' : 'Dismiss'}
                onClick={() => (piled ? hideAll() : dismiss(t.id))}
                className="shrink-0 text-[var(--tm-ink-muted)] hover:text-[var(--tm-ink)]"
              >
                <X className="h-4 w-4" />
              </button>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </div>
  );
};
