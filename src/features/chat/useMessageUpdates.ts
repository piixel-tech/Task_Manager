import { useEffect, useRef } from 'react';
import { socket } from '../../services/socket';
import type { ChatMessage } from '../../services/http/chatApi';

/** For lists that keep their own copy of messages (search results, pins, starred): hear when one is edited, deleted or reacted to. */
export function useMessageUpdates(onUpdate: (m: ChatMessage) => void): void {
  const latest = useRef(onUpdate);
  latest.current = onUpdate;
  useEffect(() => socket.on('chat:message_update', (m: ChatMessage) => latest.current(m)), []);
}
