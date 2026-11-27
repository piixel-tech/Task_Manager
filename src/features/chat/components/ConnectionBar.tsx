import React, { useEffect, useState } from 'react';
import { Loader2, WifiOff } from 'lucide-react';
import { socket } from '../../../services/socket';
import { useOutboxStore } from '../../../store/useOutboxStore';

/** Online and the live connection up. Anything else shows the "Connecting…" bar. */
export function useConnected(): boolean {
  const [online, setOnline] = useState(() => navigator.onLine);
  const [live, setLive] = useState(() => socket.connected !== false);
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    const offs = [socket.on('socket:reconnected', () => setLive(true)), socket.on('socket:closed', () => setLive(false))];
    setLive(socket.connected !== false);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
      offs.forEach((off) => off());
    };
  }, []);
  return online && live;
}

/** A small strip above the messages while the network or the live connection is down; says how many messages are waiting. */
export const ConnectionBar: React.FC = () => {
  const connected = useConnected();
  const waiting = useOutboxStore((s) => s.entries.filter((e) => e.state === 'sending').length);
  if (connected) return null;
  return (
    <div role="status" aria-live="polite" className="flex items-center justify-center gap-2 bg-[var(--tm-bg-sunken)] px-3 py-1.5 text-[12px] font-semibold text-[var(--tm-ink-soft)]">
      {navigator.onLine ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <WifiOff className="h-3.5 w-3.5" />}
      Connecting…
      {waiting > 0 && <span className="font-medium text-[var(--tm-ink-muted)]">{waiting} {waiting === 1 ? 'message' : 'messages'} will send when you are back</span>}
    </div>
  );
};
