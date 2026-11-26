import { QueryClient } from '@tanstack/react-query';

/**
 * The app's data cache. A page that was opened before shows what it had at once and refreshes it in the background; data younger
 * than 30 seconds is not fetched again at all (so moving between pages does not re-ask the server). Websocket events mark the
 * affected data stale (`realtimeCache.ts`), and a different person signing in starts with an empty cache.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      gcTime: 10 * 60_000,
      retry: 1,
      refetchOnWindowFocus: false, // the websocket and the pages' own timers already keep things fresh
      refetchOnReconnect: true
    }
  }
});
