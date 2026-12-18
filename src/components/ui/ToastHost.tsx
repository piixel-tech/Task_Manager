import React, { useEffect } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Bell, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { useToastStore, type Toast, type ToastTone } from '../../store/useToastStore';
import { router } from '../../app/router';
import { useMotionPrefs } from './useMotionPrefs';
import { toastVariants } from './motion';
import { NotificationIcon } from '../../features/notifications/notificationVisuals';
import { useSettingsStore } from '../../store/useSettingsStore';
import { PopupStack } from './PopupStack';

const TONES: Record<ToastTone, { icon: React.ReactNode; color: string }> = {
  info: { icon: <Info className="h-4 w-4" />, color: 'var(--tm-info)' },
  success: { icon: <CheckCircle2 className="h-4 w-4" />, color: 'var(--tm-success)' },
  error: { icon: <XCircle className="h-4 w-4" />, color: 'var(--tm-danger)' }
};

/**
 * Two kinds of popup, told apart by place and look:
 * - Action toasts (saved, edited, deleted, uploaded...) sit bottom-right as small dark pills with a coloured icon.
 * - Notification popups (what other people did) sit top-right as light cards with a "Notification" label and a bell icon.
 * In "Stack" style (Settings > Notifications) the notification popups pile up instead: see PopupStack.
 * Mount once at the app root.
 */
export const ToastHost: React.FC = () => {
  const { toasts, dismiss } = useToastStore();
  const { reduced } = useMotionPrefs();
  const notifications = toasts.filter((t) => t.placement === 'notification');
  const actions = toasts.filter((t) => t.placement === 'action');
  const stacked = useSettingsStore((s) => s.settings.notif_style !== 'simple');
  useEffect(() => useToastStore.getState().setStacked(stacked), [stacked]);

  const motionProps = {
    variants: toastVariants,
    initial: reduced ? (false as const) : ('hidden' as const),
    animate: 'show' as const,
    exit: 'exit' as const,
    transition: reduced ? { duration: 0 } : undefined
  };
  const open = (t: Toast) => {
    if (t.link) router.navigate(t.link);
    dismiss(t.id);
  };

  return (
    <>
      {stacked ? (
        <PopupStack popups={notifications} onOpen={open} />
      ) : (
      <div aria-label="Notifications" className="pointer-events-none fixed right-4 top-4 z-[90] flex w-[min(360px,calc(100vw-2rem))] flex-col gap-2.5">
        <AnimatePresence initial={false}>
          {notifications.map((t) => (
            <motion.div
              key={t.id}
              layout={!reduced}
              {...motionProps}
              role="status"
              className="glass-strong pointer-events-auto flex items-start gap-3 rounded-[var(--tm-radius-lg)] border-l-4 border-l-[var(--tm-primary)] p-4"
            >
              <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[var(--tm-primary-soft)] text-[var(--tm-primary-dark)]">
                {t.notification ? <NotificationIcon n={t.notification} /> : <Bell className="h-4 w-4" />}
              </span>
              <button type="button" onClick={() => open(t)} disabled={!t.link} className="min-w-0 flex-1 text-left disabled:cursor-default">
                <span className="block text-[10.5px] font-bold uppercase tracking-[0.1em] text-[var(--tm-primary-dark)]">Notification</span>
                <span className="mt-0.5 block text-[13px] font-bold text-[var(--tm-ink)]">{t.title}</span>
                {t.message && <span className="mt-0.5 block text-[12px] leading-snug text-[var(--tm-ink-muted)]">{t.message}</span>}
              </button>
              <button type="button" aria-label="Dismiss" onClick={() => dismiss(t.id)} className="shrink-0 text-[var(--tm-ink-muted)] hover:text-[var(--tm-ink)]">
                <X className="h-4 w-4" />
              </button>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
      )}

      <div
        aria-label="Messages"
        className="pointer-events-none fixed bottom-4 right-4 z-[90] flex w-[min(340px,calc(100vw-2rem))] flex-col items-end gap-2 max-md:bottom-[calc(5rem+env(safe-area-inset-bottom))]"
      >
        <AnimatePresence initial={false}>
          {actions.map((t) => {
            const tone = TONES[t.tone];
            return (
              <motion.div
                key={t.id}
                layout={!reduced}
                {...motionProps}
                role={t.tone === 'error' ? 'alert' : 'status'}
                className="pointer-events-auto flex w-full items-center gap-2.5 rounded-full bg-[var(--tm-solid)] py-2.5 pl-3.5 pr-2.5 text-[var(--tm-solid-ink)] shadow-soft-lg"
              >
                <span className="shrink-0" style={{ color: tone.color }}>
                  {tone.icon}
                </span>
                <button type="button" onClick={() => open(t)} disabled={!t.link} className="min-w-0 flex-1 text-left disabled:cursor-default">
                  <span className="block text-[12.5px] font-bold leading-tight">{t.title}</span>
                  {t.message && <span className="mt-0.5 block text-[11.5px] leading-snug opacity-75">{t.message}</span>}
                </button>
                <button type="button" aria-label="Dismiss" onClick={() => dismiss(t.id)} className="shrink-0 rounded-full p-1 opacity-70 hover:opacity-100">
                  <X className="h-3.5 w-3.5" />
                </button>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
    </>
  );
};
