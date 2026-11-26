import React from 'react';
import { useNow } from '../../../hooks/useNow';
import { formatDuration } from '../../../utils/format';

/**
 * A task's tracked time, counting up while its timer runs: the server's total plus the seconds since it was fetched (`since`, ms).
 * It is the only thing that re-renders each second, so the page around it stays still.
 */
export const LiveTotal: React.FC<{ base: number; running: boolean; since: number }> = ({ base, running, since }) => {
  const now = useNow(running);
  return <>{formatDuration(base + (running ? Math.max(0, Math.floor((now - since) / 1000)) : 0))}</>;
};
