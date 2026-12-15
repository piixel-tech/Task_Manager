import { useEffect } from 'react';

/** Popovers that hang off a button: dropdowns, menus, pickers. Dialogs and sheets are placed by their own overlay, not measured here. */
const POPOVERS = '[role="menu"], [role="listbox"], .glass-strong';
const GAP = 8;

/** The popover's own `translate` as an x and a y (for example a centring class gives "-50%" and "0px"). */
const baseOf = (el: HTMLElement): [string, string] => {
  const own = getComputedStyle(el).translate;
  if (!own || own === 'none') return ['0px', '0px'];
  const [x = '0px', y = '0px'] = own.split(' ');
  return [x, y];
};

/**
 * Phones and tablets: a popover that opens from a button near an edge is nudged back inside the screen (sideways and up/down),
 * so no menu, picker or dropdown is ever cut off. It only moves the popover with the CSS `translate` property, which stacks with the
 * popover's own pop-in animation, and it does nothing on a mouse desktop wide enough (1024px and up) to have room. Presentation only.
 */
export const KeepOnScreen: React.FC = () => {
  useEffect(() => {
    if (!window.matchMedia) return;
    const small = window.matchMedia('(max-width: 1023px), (pointer: coarse)');
    // The nudge so far, and the popover's own `translate` (a centring class, say), which the nudge is added to.
    const moved = new WeakMap<HTMLElement, { x: number; y: number; base: [string, string] }>();
    let timer = 0;

    const fit = () => {
      timer = 0;
      if (!small.matches) return;
      const vw = document.documentElement.clientWidth;
      const vh = window.innerHeight;
      document.querySelectorAll<HTMLElement>(POPOVERS).forEach((el) => {
        // Dialogs and sheets place themselves (edge to edge); only a popover hanging off a button is nudged.
        if (el.matches('[role="dialog"]') || el.closest('[role="dialog"][aria-modal]') === el) return;
        if (getComputedStyle(el).position !== 'absolute') return;
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height) return;
        const was = moved.get(el) ?? { x: 0, y: 0, base: baseOf(el) };
        // Where the popover would sit with no nudge, then the nearest place inside the screen.
        const left = r.left - was.x;
        const top = r.top - was.y;
        const place = (start: number, size: number, room: number) =>
          size >= room - GAP * 2 ? GAP - start : Math.min(Math.max(start, GAP), room - GAP - size) - start;
        const next = { x: Math.round(place(left, r.width, vw)), y: Math.round(place(top, r.height, vh)) };
        if (Math.abs(next.x - was.x) < 2 && Math.abs(next.y - was.y) < 2) return;
        moved.set(el, { ...next, base: was.base });
        el.style.translate = next.x || next.y ? `calc(${was.base[0]} + ${next.x}px) calc(${was.base[1]} + ${next.y}px)` : '';
      });
    };

    // Checked a moment after the page changes, which is also after a popover's pop-in animation has settled.
    const schedule = () => {
      if (!timer) timer = window.setTimeout(fit, 120);
    };

    const observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true });
    window.addEventListener('resize', schedule);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', schedule);
      window.clearTimeout(timer);
    };
  }, []);
  return null;
};
