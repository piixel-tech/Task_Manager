import { useCallback, useEffect, useRef, useState } from 'react';
import { socket } from '../../services/socket';

/** What can change what a client is looking at. */
const EVENTS = ['notification', 'subfolder:changed', 'client:access', 'chat:message_update', 'chat:group', 'socket:reconnected'];

/**
 * Loads something for a client page and loads it again when the team changes it. `key` says what is wanted
 * (a project, a task); '' means nothing yet.
 */
export function useClientData<T>(key: string, fetcher: () => Promise<T>) {
  const [state, setState] = useState<{ key: string; data: T | null; error: string | null }>({ key, data: null, error: null });
  const latest = useRef({ key, fetcher });
  // Kept up to date before the loading effects below run.
  useEffect(() => {
    latest.current = { key, fetcher };
  });

  const load = useCallback(() => {
    const asked = latest.current.key;
    if (!asked) return;
    const stillWanted = () => latest.current.key === asked;
    latest.current
      .fetcher()
      .then((data) => stillWanted() && setState({ key: asked, data, error: null }))
      .catch((err) => {
        if (stillWanted()) setState({ key: asked, data: null, error: err instanceof Error ? err.message : 'Could not load this' });
      });
  }, []);

  useEffect(() => {
    load();
  }, [key, load]);

  useEffect(() => {
    const offs = EVENTS.map((e) => socket.on(e, load));
    return () => offs.forEach((off) => off());
  }, [load]);

  // An answer for something else is not shown while the new one is on its way.
  const fresh = state.key === key;
  return { data: fresh ? state.data : null, error: fresh ? state.error : null, reload: load };
}
