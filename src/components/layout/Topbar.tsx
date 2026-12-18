import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { Bell, Calendar, Clock, Menu, Shield } from 'lucide-react';
import { useAuthStore } from '../../store/authStore';
import { useAppStore } from '../../store/useAppStore';
import { useNotificationStore } from '../../store/useNotificationStore';
import { useDailyStatusStore } from '../../store/useDailyStatusStore';
import { useWorkspaceStore } from '../../store/useWorkspaceStore';
import { statusMeta } from '../../features/status/statusMeta';
import { basePath } from '../../features/settings/settingsMenu';
import { formatDate } from '../../utils/time';
import { AuthImage } from '../ui/AuthImage';
import { UserAvatar } from '../ui/UserAvatar';
import { useNotificationSync } from '../../features/notifications/useNotificationSync';
import { useChatRealtime } from '../../features/chat/useChatRealtime';
import { AccountMenu } from './AccountMenu';
import { ClientHeaderItems } from './ClientHeaderItems';
import { CommandPalette } from './CommandPalette';
import { FocusMenu } from '../../features/focus/FocusMenu';
import { PhoneTimerChip } from '../../features/tasks/components/PhoneTimerChip';
import { ShortcutsModal } from '../../features/shortcuts/ShortcutList';
import { useShortcuts } from '../../features/shortcuts/shortcuts';
import { AllCaughtUp, matchesTab, NotificationGroups, NotificationSkeleton, type NotificationTab } from '../../features/notifications/notificationVisuals';
import { useMotionPrefs } from '../ui/useMotionPrefs';
import { NotificationStacks } from '../../features/notifications/BellStacks';
import { useSettingsStore } from '../../store/useSettingsStore';
import { useConfirm } from '../../hooks/useConfirm';
import { useConfirmStore } from '../../store/useConfirmStore';
import type { AppNotification } from '../../types';
import { EASE_OUT, popoverVariants } from '../ui/motion';

/** Round header button: card-coloured, charcoal on hover. */
const ICON_BTN =
  'relative grid h-9 w-9 shrink-0 place-items-center sm:h-11 sm:w-11 rounded-full border border-[var(--tm-border)] bg-[var(--tm-card)] ' +
  'text-[var(--tm-ink)] shadow-soft-xs transition-colors hover:border-transparent hover:bg-[var(--tm-solid)] ' +
  'hover:text-[var(--tm-solid-ink)]';

/** The top header every role shares: logo, centred nav pill, icon buttons and the avatar menu. */
export const Topbar: React.FC = () => {
  const user = useAuthStore((s) => s.user);
  const toggleSidebar = useAppStore((s) => s.toggleSidebar);
  const toastMessage = useAppStore((s) => s.toastMessage);
  const navigate = useNavigate();
  const { reduced } = useMotionPrefs();
  const workspace = useWorkspaceStore((s) => s.workspace);
  useEffect(() => {
    void useWorkspaceStore.getState().load();
  }, []);

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [bellOpen, setBellOpen] = useState(false);
  const bellRef = useRef<HTMLDivElement>(null);

  // ⌘K / Ctrl+K opens search.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Dismiss the popovers on an outside click.
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (useConfirmStore.getState().request) return; // answering "delete?" from the bell must not close it
      if (bellRef.current && !bellRef.current.contains(e.target as Node)) setBellOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, []);

  useShortcuts();
  const todayStatus = useDailyStatusStore((state) => state.today?.status);
  const openStatusEditor = useDailyStatusStore((state) => state.openEditor);
  const statusInfo = statusMeta(todayStatus);
  const isAdmin = user?.role === 'admin';
  const isClient = user?.role === 'client';
  const prefix = basePath(user?.role);

  // Loads notifications and keeps them live over the WebSocket.
  useNotificationSync();
  // Chat stays live (unread badges, ticks) wherever you are in the app.
  useChatRealtime();

  const { notifications, unreadCount, isLoading, markAsRead, markAllAsRead, snooze, remove } = useNotificationStore();
  const [bellTab, setBellTab] = useState<NotificationTab>('all');
  const shown = notifications.filter((n) => matchesTab(n, bellTab));
  const stacked = useSettingsStore((s) => s.settings.notif_style !== 'simple');
  const confirm = useConfirm();
  const openNotification = (n: AppNotification) => {
    void markAsRead(n.id);
    setBellOpen(false);
    if (n.link) navigate(n.link);
  };
  const clearNotifications = (items: AppNotification[]) => {
    const one = items.length === 1;
    void confirm({
      title: one ? 'Delete this notification?' : `Delete these ${items.length} notifications?`,
      message: one ? 'It is removed from your inbox for good.' : 'They are removed from your inbox for good.',
      confirmLabel: 'Delete',
      danger: true,
      action: async () => {
        await Promise.all(items.map((n) => remove(n.id)));
      },
      successTitle: one ? 'Notification deleted' : 'Notifications deleted'
    });
  };

  // Presentation only: wiggle the bell whenever the unread count goes up.
  const [ring, setRing] = useState(0);
  const prevUnread = useRef(unreadCount);
  useEffect(() => {
    if (unreadCount > prevUnread.current) setRing((r) => r + 1);
    prevUnread.current = unreadCount;
  }, [unreadCount]);

  const popTransition = { duration: reduced ? 0 : 0.2, ease: EASE_OUT };

  return (
    <>
      <header
        className="tm-topbar sticky top-0 z-30 bg-[color-mix(in_srgb,var(--tm-bg)_84%,transparent)] backdrop-blur-[12px]"
      >
        <div className="relative mx-auto flex min-h-[76px] w-full max-w-[1600px] flex-wrap items-center justify-end gap-x-3 gap-y-1.5 px-4 py-2 max-md:min-h-[60px] max-md:flex-nowrap max-md:pt-[calc(env(safe-area-inset-top)+0.5rem)] sm:px-6 md:pl-[max(108px,calc(92px+env(safe-area-inset-left)))] lg:pr-8">
          {/* Left: menu toggle (phones) + logo */}
          <div className="mr-auto flex min-w-0 items-center gap-3">
            <button
              onClick={toggleSidebar}
              className={`${ICON_BTN} md:hidden`}
              aria-label="Toggle menu"
            >
              <Menu className="h-5 w-5" />
            </button>

            <Link to="/" className="flex shrink-0 items-center gap-3" aria-label="Home">
              {/* On desktop the logo is centred over the 96px nav rail (fixed left-4) */}
              <span className="grid shrink-0 place-items-center md:fixed md:left-[max(1rem,env(safe-area-inset-left))] md:top-4 md:z-30 md:w-[72px]">
                {workspace?.logo_url ? (
                  <AuthImage url={workspace.logo_url} thumb={96} alt="" className="h-11 w-11 shrink-0 rounded-full object-cover shadow-soft-sm" />
                ) : (
                  <div className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[var(--tm-solid)] text-[17px] font-extrabold text-[var(--tm-solid-ink)] shadow-soft-sm">
                    {(workspace?.name ?? 'Task Manager')[0].toUpperCase()}
                  </div>
                )}
              </span>
              <div className="hidden whitespace-nowrap leading-tight sm:block">
                <div className="truncate text-[15.5px] font-extrabold tracking-[-0.02em] text-[var(--tm-ink)]">
                  {workspace?.name ?? 'Task Manager'}
                </div>
                <div className="flex items-center gap-1 text-[11.5px] font-bold text-[var(--tm-ink-muted)]">
                  {isAdmin ? (
                    <>
                      <Shield className="h-3.5 w-3.5" />
                      <span>Admin Console</span>
                    </>
                  ) : isClient ? (
                    'Client Portal'
                  ) : (
                    'Workspace'
                  )}
                </div>
              </div>
            </Link>
          </div>

          {/* Right: status, search, calendar, notifications, settings, avatar */}
          <>
            {user && !isClient && !isAdmin && (
              <button
                type="button"
                onClick={openStatusEditor}
                data-tour="status"
                title="Change today's status"
                className="flex shrink-0 max-md:hidden items-center gap-2 whitespace-nowrap rounded-full bg-[var(--tm-card)] p-1 pr-1.5 text-[12px] font-semibold
                  text-[var(--tm-ink)] shadow-soft-xs transition-all hover:-translate-y-px"
              >
                <span className="flex items-center gap-1.5 rounded-full bg-[var(--tm-solid)] px-3 py-1.5 text-[11.5px] font-bold text-[var(--tm-solid-ink)]">
                  <Clock className="h-3.5 w-3.5 text-[var(--tm-solid-accent)]" />
                  {formatDate(new Date().toISOString(), 'd MMM')}
                </span>
                <span
                  className={`flex items-center gap-2 rounded-full py-1 pl-1 pr-3 ${
                    statusInfo ? 'bg-[var(--tm-accent)] text-[var(--tm-accent-ink)]' : 'bg-[var(--tm-bg-sunken)] text-[var(--tm-ink-soft)]'
                  }`}
                >
                  <UserAvatar user={user} size="xs" ring />
                  {statusInfo ? statusInfo.label : 'Set status'}
                </span>
              </button>
            )}
            {user && isClient && <ClientHeaderItems />}
            <div className="flex shrink-0 items-center justify-end gap-2">
            {user && !isClient && (
              <span className="contents max-md:hidden">
                <FocusMenu />
              </span>
            )}
            {user && !isClient && (
              <span className="contents md:hidden">
                <PhoneTimerChip />
              </span>
            )}

            <Link to={`${prefix}/calendar`} aria-label="Calendar" title="Calendar" className={`${ICON_BTN} hidden sm:grid`}>
              <Calendar className="h-4 w-4" />
            </Link>

            {/* Notifications bell */}
            <div className="relative flex items-center" ref={bellRef}>
              <button onClick={() => setBellOpen((o) => !o)} aria-label="Notifications" title="Notifications" className={ICON_BTN}>
                <motion.span
                  key={ring}
                  className="grid place-items-center"
                  style={{ transformOrigin: '50% 10%' }}
                  animate={ring > 0 && !reduced ? { rotate: [0, -18, 16, -12, 8, 0] } : undefined}
                  transition={{ duration: 0.6, ease: EASE_OUT }}
                >
                  <Bell className="h-4 w-4" />
                </motion.span>
                <AnimatePresence>
                  {unreadCount > 0 && (
                    <motion.span
                      key={unreadCount}
                      initial={reduced ? false : { scale: 0.4, opacity: 0 }}
                      animate={{ scale: 1, opacity: 1 }}
                      exit={{ scale: 0.4, opacity: 0, transition: { duration: 0.12 } }}
                      transition={{ type: 'spring', stiffness: 520, damping: 18 }}
                      className="absolute -top-1 -right-1 grid h-4.5 min-w-[18px] place-items-center
                        rounded-full bg-[var(--tm-danger)] px-1 text-[10px] font-extrabold text-[var(--tm-on-primary)]
                        ring-2 ring-[var(--tm-bg)] shadow-xs"
                    >
                      {unreadCount > 99 ? '99+' : unreadCount}
                    </motion.span>
                  )}
                </AnimatePresence>
              </button>

              <AnimatePresence>
                {bellOpen && (
                  <motion.div
                    variants={popoverVariants}
                    initial={reduced ? 'show' : 'hidden'}
                    animate="show"
                    exit={reduced ? 'show' : 'exit'}
                    className="glass-strong absolute right-0 top-[calc(100%+10px)] z-50 w-96 max-w-[calc(100vw-2rem)] origin-top-right max-md:fixed max-md:inset-x-4 max-md:top-[calc(100%+8px)] max-md:w-auto max-md:max-w-none
                      overflow-hidden rounded-[var(--tm-radius-xl)]"
                  >
                    <div className="flex items-center justify-between border-b border-[var(--tm-border)] px-5 py-3.5">
                      <div className="flex items-center gap-2">
                        <h3 className="text-[14px] font-extrabold text-[var(--tm-ink)]">Notifications</h3>
                        {unreadCount > 0 && (
                          <span className="rounded-full bg-[var(--tm-danger-bg)] px-2 py-0.5 text-[10.5px] font-bold text-[var(--tm-danger)]">
                            {unreadCount} new
                          </span>
                        )}
                      </div>
                      {unreadCount > 0 && (
                        <button
                          onClick={() => markAllAsRead()}
                          className="text-[11.5px] font-bold text-[var(--tm-primary-dark)] hover:underline"
                        >
                          Mark all as read
                        </button>
                      )}
                    </div>

                    <div role="tablist" aria-label="Filter notifications" className="flex gap-1 border-b border-[var(--tm-border)] px-4 py-2">
                      {(['all', 'mentions', 'approvals'] as const).map((t) => (
                        <button
                          key={t}
                          role="tab"
                          type="button"
                          aria-selected={bellTab === t}
                          onClick={() => setBellTab(t)}
                          className={`rounded-full px-3 py-1 text-[12px] font-bold capitalize transition-colors ${
                            bellTab === t ? 'bg-[var(--tm-primary-soft)] text-[var(--tm-primary-dark)]' : 'text-[var(--tm-ink-muted)] hover:bg-[var(--tm-bg-sunken)]'
                          }`}
                        >
                          {t}
                        </button>
                      ))}
                    </div>

                    {isLoading && notifications.length === 0 ? (
                      <NotificationSkeleton />
                    ) : shown.length === 0 ? (
                      <AllCaughtUp />
                    ) : (
                      <div className="max-h-[26rem] overflow-y-auto px-2 pb-1">
                        {stacked ? (
                          <NotificationStacks
                            key={bellTab}
                            items={shown}
                            onSnooze={(n) => void snooze(n.id, 60)}
                            onOpen={openNotification}
                            onClear={clearNotifications}
                          />
                        ) : (
                          <NotificationGroups items={shown} onSnooze={(n) => void snooze(n.id, 60)} onOpen={openNotification} />
                        )}
                      </div>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <AccountMenu onSearch={() => setPaletteOpen(true)} />
            </div>
          </>

          <AnimatePresence>
            {toastMessage && (
              <motion.div
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={popTransition}
                className="pointer-events-none absolute left-1/2 top-full z-40 hidden -translate-x-1/2 items-center gap-2 rounded-full
                  bg-[var(--tm-success-bg)] px-3.5 py-2 text-[12px] font-semibold text-[var(--tm-success)] shadow-soft-sm md:flex"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-[var(--tm-success)]" />
                {toastMessage}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </header>

      <CommandPalette isOpen={paletteOpen} onClose={() => setPaletteOpen(false)} />
      <ShortcutsModal />
    </>
  );
};
