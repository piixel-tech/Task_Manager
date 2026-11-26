import { pageForSegment, pages } from './pages';

const done = new Set<string>();

/** Start loading the code for the page a link leads to. Harmless to call again; failures are ignored (the click will try again). */
export const prefetchHref = (href: string | null | undefined) => {
  if (!href || !href.startsWith('/')) return;
  const [, area, segment] = href.split('?')[0].split('/');
  if (area !== 'admin' && area !== 'app' && area !== 'client') return;
  let name = pageForSegment[segment];
  // Admin's own leave page and dashboard are different pages from the employee ones.
  if (area === 'admin' && segment === 'dashboard') name = 'AdminDashboardPage';
  if (area === 'admin' && segment === 'leave-requests') name = 'AdminLeaveRequestsPage';
  if (!name || done.has(name)) return;
  done.add(name);
  pages[name]().catch(() => done.delete(name));
};

/** One listener for every nav link in every role: hovering, focusing or touching a link prefetches its page. */
export const installRoutePrefetch = () => {
  const on = (e: Event) => {
    const a = (e.target as Element | null)?.closest?.('a[href]');
    if (a) prefetchHref(a.getAttribute('href'));
  };
  document.addEventListener('pointerover', on, { passive: true });
  document.addEventListener('focusin', on);
  document.addEventListener('touchstart', on, { passive: true });
  return () => {
    document.removeEventListener('pointerover', on);
    document.removeEventListener('focusin', on);
    document.removeEventListener('touchstart', on);
  };
};
