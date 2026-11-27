import { useRef, useState } from 'react';

const TRIGGER_PX = 64;
const MAX_PX = 90;

/**
 * Touch screens: drag a message to the right and let go to reply to it (the bubble follows the finger, then springs back).
 * Mostly-vertical moves are left alone so the list still scrolls. Spread `handlers` on the element and apply `offset` as a translate.
 */
export function useSwipeReply(onReply: () => void, enabled = true) {
  const start = useRef<{ x: number; y: number } | null>(null);
  const locked = useRef<'x' | 'y' | null>(null);
  const [offset, setOffset] = useState(0);

  const end = () => {
    if (offset >= TRIGGER_PX) {
      navigator.vibrate?.(10);
      onReply();
    }
    start.current = null;
    locked.current = null;
    setOffset(0);
  };

  return {
    offset,
    handlers: enabled
      ? {
          onTouchStart: (e: React.TouchEvent) => {
            start.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
            locked.current = null;
          },
          onTouchMove: (e: React.TouchEvent) => {
            if (!start.current) return;
            const dx = e.touches[0].clientX - start.current.x;
            const dy = e.touches[0].clientY - start.current.y;
            if (!locked.current && Math.hypot(dx, dy) > 8) locked.current = Math.abs(dx) > Math.abs(dy) * 1.5 && dx > 0 ? 'x' : 'y';
            if (locked.current === 'x') setOffset(Math.min(MAX_PX, Math.max(0, dx)));
          },
          onTouchEnd: end,
          onTouchCancel: () => {
            start.current = null;
            setOffset(0);
          }
        }
      : {}
  };
}
