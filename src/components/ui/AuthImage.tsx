import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../../services/api';

interface Props extends Omit<React.ImgHTMLAttributes<HTMLImageElement>, 'src'> {
  /** An upload's API path (needs the login token, so a plain <img src> can't load it). */
  url: string;
  /** Show a small copy this many px wide (use about twice the size on screen) instead of the whole file. Photos only. */
  thumb?: number;
  /** Extra classes for the placeholder only, e.g. an aspect ratio so the page does not jump when the photo arrives. */
  placeholderClassName?: string;
  /** Fetch straight away instead of when it scrolls near the screen. */
  eager?: boolean;
}

/** One download per picture, shared by everything that shows it (the same avatar appears all over a list); freed when the last one goes. */
const cache = new Map<string, { promise: Promise<string>; refs: number }>();

const acquire = (path: string) => {
  let entry = cache.get(path);
  if (!entry) {
    const promise = api.get<Blob>(path, { responseType: 'blob' }).then(({ data }) => URL.createObjectURL(data));
    promise.catch(() => cache.delete(path)); // a failed one is tried again next time
    entry = { promise, refs: 0 };
    cache.set(path, entry);
  }
  entry.refs++;
  return entry.promise;
};

const release = (path: string) => {
  const entry = cache.get(path);
  if (!entry || --entry.refs > 0) return;
  cache.delete(path);
  entry.promise.then((u) => URL.revokeObjectURL(u)).catch(() => undefined);
};

const pathOf = (url: string, thumb?: number) => {
  const path = url.replace(/^\/api\/v1/, '');
  return thumb && /^\/files\/[^/?]+\/download$/.test(path) ? `${path}?w=${Math.round(thumb)}` : path;
};

/** Image for files served by the API: fetched with the login token (only once it is near the screen) and shown from a blob URL. */
export const AuthImage: React.FC<Props> = ({ url, thumb, placeholderClassName = '', eager = false, alt = '', className = '', ...rest }) => {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [near, setNear] = useState(eager || typeof IntersectionObserver === 'undefined');
  const ref = useCallback((node: HTMLElement | null) => setEl(node), []);

  useEffect(() => {
    if (near || !el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setNear(true);
      },
      { rootMargin: '300px' }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [near, el]);

  useEffect(() => {
    if (!near) return;
    if (url.startsWith('blob:')) {
      setSrc(url); // a picture still waiting to be sent: already on this device
      setFailed(false);
      return;
    }
    const path = pathOf(url, thumb);
    let cancelled = false;
    setSrc(null);
    setFailed(false);
    acquire(path)
      .then((u) => !cancelled && setSrc(u))
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
      release(path);
    };
  }, [url, thumb, near]);

  if (failed) {
    return (
      <div className={`grid place-items-center bg-[var(--tm-card-muted)] text-[12px] text-[var(--tm-ink-muted)] ${className}`}>
        Photo unavailable
      </div>
    );
  }
  if (!src) return <div ref={ref} className={`skeleton ${className} ${placeholderClassName}`} aria-hidden />;
  return <img src={src} alt={alt} decoding="async" loading="lazy" className={className} {...rest} />;
};
