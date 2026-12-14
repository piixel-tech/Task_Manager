import React, { useEffect } from 'react';
import { useRouteError } from 'react-router-dom';
import { Home, RotateCw, TriangleAlert } from 'lucide-react';
import { Button } from './Button';

/**
 * What anyone sees when a page breaks, instead of the router's raw error screen. Inside a layout it takes the page's place and the
 * navigation stays; outside one it fills the screen. Both buttons load the app afresh, so nothing broken is carried over.
 */
export const RouteError: React.FC<{ fullScreen?: boolean }> = ({ fullScreen = false }) => {
  const error = useRouteError();
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className={`grid place-items-center px-4 py-10 ${fullScreen ? 'min-h-screen bg-[var(--tm-bg)]' : 'min-h-[60vh]'}`}>
      <div role="alert" className="glass-strong flex w-full max-w-md flex-col items-center rounded-[var(--tm-radius-xl)] px-7 py-9 text-center">
        <span className="grid h-14 w-14 place-items-center rounded-full bg-[var(--tm-solid)] text-[var(--tm-solid-accent)]">
          <TriangleAlert className="h-6 w-6" />
        </span>
        <h1 className="mt-4 text-[19px] font-bold tracking-[-0.02em] text-[var(--tm-ink)]">Something went wrong</h1>
        <p className="mt-1.5 text-[13px] leading-relaxed text-[var(--tm-ink-soft)]">This page hit a problem. Reload it, or go back to your home page. Anything already saved is safe.</p>
        <div className="mt-5 flex flex-wrap justify-center gap-3">
          <Button leftIcon={<RotateCw className="h-4 w-4" />} onClick={() => window.location.reload()}>
            Reload
          </Button>
          <Button variant="outline" leftIcon={<Home className="h-4 w-4" />} onClick={() => window.location.assign('/')}>
            Go home
          </Button>
        </div>
      </div>
    </div>
  );
};
