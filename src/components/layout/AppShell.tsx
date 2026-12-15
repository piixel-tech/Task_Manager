import React, { useEffect } from 'react';
import { Topbar } from './Topbar';
import { SideNav } from './SideNav';
import { ProjectsPanel } from './ProjectsPanel';
import { PhoneDrawer } from './PhoneDrawer';
import { RouteTransition } from './RouteTransition';
import { FestivalBanner } from '../../features/festival/FestivalBanner';
import { useFestivalSync } from '../../features/festival/useFestivalSync';
import { AmbientEffects } from '../../features/effects/AmbientEffects';
import { useAuthStore } from '../../store/authStore';
import { useSidebarStore } from '../../store/useSidebarStore';
import { TimerTitle } from '../../features/tasks/components/useTimerTitle';
import { LeaveDecisionHost } from '../../features/leave/components/LeaveDecisionHost';
import { TourHost } from '../../features/tour/TourHost';
import { warmRichEditor } from '../editor/RichEditor';
import { FloatingChat } from '../../features/chat/components/FloatingChat';
import { InactiveTabOverlay } from './InactiveTabOverlay';
import { KeepOnScreen } from './KeepOnScreen';

interface AppShellProps {
  /** Role-specific overlays and gates that sit beside the shell (status gate, celebrations). */
  extras?: React.ReactNode;
  /** Role-specific banners shown above the page. */
  banner?: React.ReactNode;
}

/** The one layout every role uses: top header, left nav rail, the left nav rail, the projects panel on Projects pages, the routed page and phone tabs. */
export const AppShell: React.FC<AppShellProps> = ({ extras, banner }) => {
  // This person's own tree layout (open nodes, their order) follows them to any device.
  const userId = useAuthStore((s) => s.user?.id);
  const role = useAuthStore((s) => s.user?.role);
  useFestivalSync();
  // Fetch the editor's code while the app is idle, so the first message box or task form opens without waiting.
  useEffect(() => {
    const idle = window.requestIdleCallback ?? ((fn: () => void) => window.setTimeout(fn, 2500));
    idle(warmRichEditor);
  }, []);
  useEffect(() => {
    if (!userId) return;
    useSidebarStore.getState().init(useAuthStore.getState().user?.sidebarState);
    return () => useSidebarStore.getState().reset();
  }, [userId]);

  return (
    <div className="relative isolate min-h-screen bg-[var(--tm-bg)] pb-24 max-md:pb-[calc(5.5rem+env(safe-area-inset-bottom))] lg:pb-0">
      {role !== 'client' && <TimerTitle />}
      <AmbientEffects />
      {extras}
      <LeaveDecisionHost />
      <TourHost />
      <Topbar />
      <SideNav />
      <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-5 px-4 pb-6 pt-2 sm:px-6 lg:flex-row lg:items-start lg:gap-7 lg:pb-8 md:pl-[max(108px,calc(92px+env(safe-area-inset-left)))] lg:pr-8">
        <ProjectsPanel />
        <main className="min-w-0 flex-1">
          <FestivalBanner />
          {banner}
          <RouteTransition className="space-y-6 lg:space-y-7" />
        </main>
      </div>
      <PhoneDrawer />
      <FloatingChat />
      <InactiveTabOverlay />
      <KeepOnScreen />
    </div>
  );
};
