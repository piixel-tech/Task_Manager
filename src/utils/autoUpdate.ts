import { router } from '../app/router';

declare const __BUILD_ID__: string;

const CHECK_EVERY_MS = 60_000;
const RELOAD_KEY = 'tm.reloaded-for-update';
let newVersionWaiting = false;
let lastCheck = 0;

const reloadTo = (url: string) => {
  // At most one automatic reload a minute, so a broken deploy can never put a tab into a reload loop.
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0);
    if (Date.now() - last < 60_000) return;
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch {
    /* storage blocked: reload anyway */
  }
  window.location.assign(url);
};

const check = async () => {
  if (newVersionWaiting || document.visibilityState !== 'visible' || Date.now() - lastCheck < CHECK_EVERY_MS) return;
  lastCheck = Date.now();
  try {
    const res = await fetch('/version.json', { cache: 'no-store' });
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) return; // dev server, or no file
    const { id } = (await res.json()) as { id?: string };
    if (id && id !== __BUILD_ID__) newVersionWaiting = true;
  } catch {
    /* offline: try again later */
  }
};

/**
 * After a deploy, open tabs pick up the new version by themselves: the app notices a newer build when the tab is shown again
 * (and once a minute), and loads it on the person's NEXT navigation, so nothing they are typing is thrown away and nobody has to
 * hard-refresh. A page whose code file no longer exists (an old tab after a deploy) reloads once to get the new files.
 */
export const installAutoUpdate = () => {
  const onVisible = () => void check();
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('focus', onVisible);
  const timer = window.setInterval(() => void check(), CHECK_EVERY_MS);
  void check();

  let path = window.location.pathname + window.location.search;
  const unsubscribe = router.subscribe((state) => {
    const next = state.location.pathname + state.location.search;
    if (next === path) return;
    path = next;
    if (newVersionWaiting && state.navigation.state === 'idle') reloadTo(window.location.href);
  });

  const onPreloadError = (e: Event) => {
    e.preventDefault();
    reloadTo(window.location.href);
  };
  window.addEventListener('vite:preloadError', onPreloadError);

  return () => {
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('focus', onVisible);
    window.clearInterval(timer);
    unsubscribe();
    window.removeEventListener('vite:preloadError', onPreloadError);
  };
};
