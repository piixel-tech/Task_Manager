import { useEffect } from 'react';

/**
 * Locks the page behind an open modal / drawer / sheet. It is counted, so overlays that open over each other (a dialog over a drawer)
 * share one lock: the page is released only when the last one is gone, in any order, whether it closed, the route changed or it unmounted.
 */
let locks = 0;
let original = '';

const lock = () => {
  if (locks++ === 0) {
    original = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--locks === 0) document.body.style.overflow = original;
  };
};

export const useScrollLock = (active: boolean) => {
  useEffect(() => (active ? lock() : undefined), [active]);
};
