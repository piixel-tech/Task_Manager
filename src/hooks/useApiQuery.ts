import { useCallback } from 'react';
import { keepPreviousData, useQuery, type QueryKey } from '@tanstack/react-query';

/**
 * Read something from the API through the cache: `loading` is true only while there is nothing to show yet (a revisited page has its
 * last answer at once and updates in the background), `error` is the message of a failed first load, and `reload()` asks again.
 * `keepPrevious`: when the key changes (a filter), keep showing the old answer until the new one arrives (`refreshing` is true meanwhile),
 * so the page does not flash back to a skeleton and jump on every change.
 */
export function useApiQuery<T>(key: QueryKey, fetcher: () => Promise<T>, options?: { refetchInterval?: number; enabled?: boolean; keepPrevious?: boolean }) {
  const q = useQuery({ queryKey: key, queryFn: fetcher, refetchInterval: options?.refetchInterval, enabled: options?.enabled, placeholderData: options?.keepPrevious ? keepPreviousData : undefined });
  const { refetch } = q;
  const reload = useCallback(() => refetch().then(() => undefined), [refetch]);
  return {
    data: q.data,
    loading: q.isPending,
    error: q.error ? (q.error instanceof Error ? q.error.message : 'Could not load') : null,
    reload,
    /** The shown data belongs to the previous key and the new one is on its way (only with `keepPrevious`). */
    refreshing: q.isPlaceholderData,
    /** When the data was last fetched (ms); 0 before the first answer. */
    fetchedAt: q.dataUpdatedAt
  };
}
