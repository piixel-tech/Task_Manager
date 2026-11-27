import { useRef, useState } from 'react';

const TRIGGER_PX = 72;
const MAX_PX = 110;

/**
 * Touch screens: drag a row to the left and let go to run an action (archive a chat). The row follows the finger and springs back;
 * a mostly-vertical drag is left alone so the list still scrolls. Spread `handlers` on the row and use `offset` as a translate.
 */
export function useSwipeLeft(onTrigger: () => void) {
  const start = useRef<{ x: number; y: number } | null>(null);
  const axis = useRef<'x' | 'y' | null>(null);
  const [offset, setOffset] = useState(0);

  const finish = (fire: boolean) => {
    if (fire) {
      navigator.vibrate?.(10);
      onTrigger();
    }
    start.current = null;
    axis.current = null;
    setOffset(0);
  };

  return {
    offset,
    armed: offset >= TRIGGER_PX,
    handlers: {
      onTouchStart: (e: React.TouchEvent) => {
        start.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
        axis.current = null;
      },
      onTouchMove: (e: React.TouchEvent) => {
        if (!start.current) return;
        const dx = start.current.x - e.touches[0].clientX;
        const dy = e.touches[0].clientY - start.current.y;
        if (!axis.current && Math.hypot(dx, dy) > 8) axis.current = Math.abs(dx) > Math.abs(dy) * 1.5 && dx > 0 ? 'x' : 'y';
        if (axis.current === 'x') setOffset(Math.min(MAX_PX, Math.max(0, dx)));
      },
      onTouchEnd: () => finish(offset >= TRIGGER_PX),
      onTouchCancel: () => finish(false)
    }
  };
}
