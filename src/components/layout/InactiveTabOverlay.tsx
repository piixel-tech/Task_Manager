import React, { useEffect } from 'react';
import { MonitorSmartphone } from 'lucide-react';
import { Button } from '../ui/Button';
import { useAuthStore } from '../../store/authStore';
import { startActiveTab, useActiveTabStore, takeOverThisTab } from '../../store/useActiveTabStore';

/** Keeps one tab active per browser. The tabs that lost it show this over the page until "Use here" is pressed. Mount once in the shell. */
export const InactiveTabOverlay: React.FC = () => {
  const userId = useAuthStore((s) => s.user?.id);
  const active = useActiveTabStore((s) => s.active);

  useEffect(() => (userId ? startActiveTab(userId) : undefined), [userId]);

  if (active || !userId) return null;
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="inactive-tab-title" className="fixed inset-0 z-[200] grid place-items-center bg-[color-mix(in_srgb,var(--tm-bg)_88%,transparent)] p-6 backdrop-blur-md">
      <div className="glass-strong w-full max-w-md rounded-[var(--tm-radius-card)] p-8 text-center shadow-soft-lg">
        <span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-[var(--tm-primary-soft)] text-[var(--tm-primary-dark)]">
          <MonitorSmartphone className="h-7 w-7" />
        </span>
        <h2 id="inactive-tab-title" className="mt-4 text-[18px] font-extrabold text-[var(--tm-ink)]">
          Open in another tab
        </h2>
        <p className="mt-2 text-[13.5px] leading-relaxed text-[var(--tm-ink-soft)]">Task Manager is open in another tab of this browser. Only one tab can be used at a time. Click Use here to carry on in this one.</p>
        <Button className="mt-6 w-full" onClick={takeOverThisTab} autoFocus>
          Use here
        </Button>
      </div>
    </div>
  );
};
