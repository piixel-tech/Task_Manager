import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/** `beside-*` sits next to the anchor (a chat bubble); `below` / `above` is a dropdown lined up with the anchor's right edge. */
export type MenuPlacement = 'beside-left' | 'beside-right' | 'below' | 'above';

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const EDGE = 8; // breathing room from the screen edge
const GAP = 6; // between the anchor and the menu

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(v, Math.max(min, max)));

/** Where a menu of this size goes: on its preferred side, flipped when there is no room, and always wholly inside the viewport. */
export function placeMenu(anchor: Box, size: { width: number; height: number }, view: { width: number; height: number }, placement: MenuPlacement) {
  const width = Math.min(size.width, view.width - EDGE * 2);
  const below = view.height - EDGE - anchor.bottom - GAP;
  const above = anchor.top - GAP - EDGE;
  let height = Math.min(size.height, view.height - EDGE * 2);
  let left: number;
  let top: number;

  if (placement === 'beside-left' || placement === 'beside-right') {
    const onLeft = anchor.left - GAP - width;
    const onRight = anchor.right + GAP;
    const fitsLeft = onLeft >= EDGE;
    const fitsRight = onRight + width <= view.width - EDGE;
    const side = placement === 'beside-left' ? (fitsLeft ? onLeft : fitsRight ? onRight : null) : fitsRight ? onRight : fitsLeft ? onLeft : null;
    if (side !== null) {
      left = side;
      // Level with the top of the bubble; when that would run off the bottom, it hangs upwards from the bubble's bottom instead.
      top = anchor.top + height <= view.height - EDGE ? anchor.top : anchor.bottom - height;
      return { left, top: clamp(top, EDGE, view.height - EDGE - height), width, maxHeight: height };
    }
    // No room at either side (a phone): under or over the bubble.
    left = placement === 'beside-left' ? anchor.right - width : anchor.left;
    top = height <= below ? anchor.bottom + GAP : height <= above ? anchor.top - GAP - height : below >= above ? view.height - EDGE - height : EDGE;
  } else {
    const preferred = placement === 'above' ? above : below;
    const other = placement === 'above' ? below : above;
    const flip = height > preferred && (height <= other || other > preferred);
    const goesUp = (placement === 'above') !== flip;
    height = Math.min(height, Math.max(120, goesUp ? above : below));
    left = anchor.right - width;
    top = goesUp ? anchor.top - GAP - height : anchor.bottom + GAP;
  }
  return { left: clamp(left, EDGE, view.width - EDGE - width), top: clamp(top, EDGE, view.height - EDGE - height), width, maxHeight: height };
}

interface Props {
  open: boolean;
  onClose: () => void;
  /** The element the menu belongs to. A click on it is left to the element itself (its own toggle). */
  anchor: React.RefObject<HTMLElement | null>;
  placement?: MenuPlacement;
  width?: number;
  children: React.ReactNode;
  className?: string;
  role?: 'menu' | 'dialog';
  label?: string;
  /** Other elements a click on which should not count as "outside" (the button that opened a menu anchored elsewhere). */
  ignore?: React.RefObject<HTMLElement | null>;
}

const Panel: React.FC<Omit<Props, 'open'>> = ({ onClose, anchor, ignore, placement = 'below', width = 224, children, className = '', role = 'menu', label }) => {
  const panel = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<ReturnType<typeof placeMenu> | null>(null);
  const close = useRef(onClose);
  close.current = onClose;

  const reposition = useCallback(() => {
    const a = anchor.current?.getBoundingClientRect();
    const el = panel.current;
    if (!a || !el) return;
    const next = placeMenu(a, { width, height: el.scrollHeight || el.offsetHeight }, { width: window.innerWidth, height: window.innerHeight }, placement);
    setPlace((cur) => (cur && cur.left === next.left && cur.top === next.top && cur.width === next.width && cur.maxHeight === next.maxHeight ? cur : next));
  }, [anchor, placement, width]);

  // Measured before it is painted, so it never flashes in the wrong spot.
  useLayoutEffect(() => {
    reposition();
  });

  useEffect(() => {
    const outside = (e: MouseEvent) => {
      const t = e.target as Node;
      if (panel.current?.contains(t) || anchor.current?.contains(t) || ignore?.current?.contains(t)) return;
      close.current();
    };
    // Esc closes just this menu, even inside a dialog (which would otherwise close too).
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      close.current();
    };
    // Something scrolled: follow the anchor, and close once it has left the screen.
    const follow = (e: Event) => {
      if (e.target instanceof Node && panel.current?.contains(e.target)) return;
      const a = anchor.current?.getBoundingClientRect();
      if (a && (a.bottom < 0 || a.top > window.innerHeight)) close.current();
      else reposition();
    };
    document.addEventListener('mousedown', outside);
    window.addEventListener('keydown', esc, true);
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', follow, true);
    // The content can grow after opening (pictures, a lazy picker).
    const grown = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => reposition());
    if (grown && panel.current?.firstElementChild) grown.observe(panel.current.firstElementChild);
    return () => {
      document.removeEventListener('mousedown', outside);
      window.removeEventListener('keydown', esc, true);
      window.removeEventListener('resize', reposition);
      window.removeEventListener('scroll', follow, true);
      grown?.disconnect();
    };
  }, [anchor, ignore, reposition]);

  // React events travel through portals: keep touches and clicks in the menu away from the swipe rows underneath it.
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();

  return createPortal(
    <div
      ref={panel}
      role={role}
      aria-label={label}
      onClick={stop}
      onTouchStart={stop}
      onTouchMove={stop}
      onTouchEnd={stop}
      style={place ?? { left: 0, top: 0, width }}
      className={`glass-strong fixed z-[200] overflow-y-auto overscroll-contain rounded-[var(--tm-radius-md)] p-1.5 text-left ${className}`}
    >
      <div>{children}</div>
    </div>,
    document.body
  );
};

/**
 * The one pop-up menu of chat: drawn on <body> so no bubble, list or composer can cut it off, kept inside the screen (flipping to
 * the side with room and scrolling inside itself when it is taller than the screen). Closes on an outside click or Esc.
 */
export const FloatingMenu: React.FC<Props> = ({ open, ...props }) => (open ? <Panel {...props} /> : null);
