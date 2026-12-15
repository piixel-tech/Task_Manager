import React, { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { NavLink } from 'react-router-dom';
import { useAuthStore } from '../../store/authStore';
import { useAppStore } from '../../store/useAppStore';
import { useWorkspaceStore } from '../../store/useWorkspaceStore';
import { useIsPhone } from '../../hooks/useBreakpoint';
import { AuthImage } from '../ui/AuthImage';
import { CountBadge } from '../ui/CountBadge';
import { WithNavItems, type NavItem } from './navItems';
import { ProjectSwitcher, useHasProjectSwitcher } from './ProjectSwitcher';
import { useScrollLock } from '../../hooks/useScrollLock';

/** The project switcher, full width above the places. */
const PhoneSwitcher: React.FC = () =>
  useHasProjectSwitcher() ? (
    <div className="mb-3 w-full shrink-0 px-1">
      <ProjectSwitcher variant="drawer" />
    </div>
  ) : null;

/**
 * Phones only (under 768px): the menu button opens a dark panel on the left edge (up to 300px wide) with the workspace and a close button on top,
 * the project switcher, then every place as a full-width row (icon, full name, count), a thin divider between the main places and the rest, and the active place in lavender. It slides in over a dimmed page; tapping
 * outside, swiping left, Esc or choosing a place closes it. It reads the same list as the rail, so the roles' own items are always right.
 */
export const PhoneDrawer: React.FC = () => {
  const phone = useIsPhone();
  const sidebarOpen = useAppStore((s) => s.sidebarOpen);
  const closeSidebar = useAppStore((s) => s.closeSidebar);
  const workspace = useWorkspaceStore((s) => s.workspace);
  const user = useAuthStore((s) => s.user);
  const swipe = useRef<{ x: number; y: number } | null>(null);

  useScrollLock(phone && sidebarOpen);
  useEffect(() => {
    if (!phone || !sidebarOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && closeSidebar();
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
    };
  }, [phone, sidebarOpen, closeSidebar]);

  // Resizing past the phone width must not leave the page locked behind a hidden drawer.
  useEffect(() => {
    if (!phone && sidebarOpen) closeSidebar();
  }, [phone, sidebarOpen, closeSidebar]);

  if (!phone) return null;

  const item = (i: NavItem) => {
    const Icon = i.icon;
    return (
      <NavLink
        key={i.path}
        to={i.path}
        onClick={closeSidebar}
        aria-label={i.label}
        className={({ isActive }) =>
          `relative flex min-h-12 w-full shrink-0 items-center gap-3.5 rounded-[16px] px-3.5 text-[14.5px] leading-none transition-colors ${
            isActive ? 'bg-[var(--tm-solid)] font-bold text-[var(--tm-solid-ink)]' : 'font-semibold text-[var(--tm-ink-soft)] active:bg-white/10'
          }`
        }
      >
        {({ isActive }) => (
          <>
            <Icon className="h-[22px] w-[22px] shrink-0" strokeWidth={isActive ? 2.4 : 2} />
            <span className="min-w-0 flex-1 truncate text-left">{i.label}</span>
            <CountBadge count={i.count} className="shrink-0" />
          </>
        )}
      </NavLink>
    );
  };

  return (
    <>
      <div
        aria-hidden
        onClick={closeSidebar}
        className={`fixed inset-0 z-40 bg-[var(--tm-scrim)] backdrop-blur-[4px] transition-opacity duration-200 md:hidden ${sidebarOpen ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
      />
      <aside
        aria-label="Menu"
        aria-hidden={!sidebarOpen}
        onTouchStart={(e) => {
          swipe.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
        }}
        onTouchEnd={(e) => {
          const s = swipe.current;
          swipe.current = null;
          if (!s) return;
          const dx = e.changedTouches[0].clientX - s.x;
          const dy = e.changedTouches[0].clientY - s.y;
          if (dx < -50 && Math.abs(dx) > Math.abs(dy) * 1.5) closeSidebar();
        }}
        className={`tm-sidebar fixed bottom-[calc(0.75rem+env(safe-area-inset-bottom))] left-[calc(0.75rem+env(safe-area-inset-left))] top-[calc(0.75rem+env(safe-area-inset-top))] z-[45] flex w-[min(300px,84vw)] flex-col rounded-[28px] px-3 pb-3 pt-4 transition-[transform,visibility] duration-300 ease-[var(--tm-ease)] md:hidden ${
          sidebarOpen ? 'translate-x-0' : 'invisible -translate-x-[130%]'
        }`}
      >
        <div className="mb-4 flex shrink-0 items-center gap-3 px-1.5">
          {workspace?.logo_url ? (
            <AuthImage url={workspace.logo_url} thumb={96} alt="" className="h-11 w-11 shrink-0 rounded-full object-cover" />
          ) : (
            <div className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[var(--tm-solid)] text-[17px] font-extrabold text-[var(--tm-solid-ink)]">
              {(workspace?.name ?? 'Task Manager')[0].toUpperCase()}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <p className="truncate text-[15px] font-extrabold text-[var(--tm-ink)]">{workspace?.name ?? 'Task Manager'}</p>
            {user && <p className="truncate text-[12px] font-medium text-[var(--tm-ink-muted)]">{user.nickname || user.name}</p>}
          </div>
          <button
            type="button"
            onClick={closeSidebar}
            aria-label="Close menu"
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-[var(--tm-ink-soft)] active:bg-white/10"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <PhoneSwitcher />
        <nav aria-label="Menu" className="flex min-h-0 w-full flex-1 flex-col gap-1 overflow-y-auto overscroll-contain scrollbar-none">
          <WithNavItems>
            {({ main, more }) => (
              <>
                {main.map(item)}
                {more.length > 0 && <div role="separator" className="my-2 h-px w-full shrink-0 bg-[var(--tm-border-strong)]" />}
                {more.map(item)}
              </>
            )}
          </WithNavItems>
        </nav>
      </aside>
    </>
  );
};
