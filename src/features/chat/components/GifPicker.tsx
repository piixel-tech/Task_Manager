import React, { useEffect, useRef, useState } from 'react';
import { Search, Star } from 'lucide-react';
import { chatApi, type GifEntry, type GifItem } from '../../../services/http/chatApi';
import { useGifPrefsStore } from '../../../store/useGifPrefsStore';

export type GifKind = 'gif' | 'sticker';

interface Props {
  kind: GifKind;
  /** A sticker or GIF was picked: the caller saves and sends it. */
  onPick: (item: GifItem, kind: GifKind) => void;
  disabled?: boolean;
}

const SEARCH_DELAY_MS = 350;
const UNAVAILABLE = 'GIFs aren’t available right now.';

/** A search box and a grid of GIFs or stickers (trending until you type), loading more as you scroll. Lives inside the chat picker. */
type View = 'recent' | 'favourites' | 'trending';
const VIEWS: { id: View; label: string }[] = [
  { id: 'recent', label: 'Recent' },
  { id: 'favourites', label: 'Favourites' },
  { id: 'trending', label: 'Trending' }
];

export const GifGrid: React.FC<Props> = ({ kind, onPick, disabled }) => {
  const prefs = useGifPrefsStore();
  const [view, setView] = useState<View>('trending');
  const [q, setQ] = useState('');
  const [items, setItems] = useState<GifItem[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const run = useRef(0); // ignores an answer that arrives after a newer search

  const load = (offset: number) => {
    const mine = ++run.current;
    setLoading(true);
    chatApi
      .gifs(kind, q.trim(), offset)
      .then((page) => {
        if (mine !== run.current) return;
        setItems((cur) => (offset === 0 ? page.items : [...cur, ...page.items]));
        setNext(page.next);
        setError(null);
      })
      .catch((err) => {
        if (mine !== run.current) return;
        if (offset === 0) setItems([]);
        setNext(null);
        setError(err instanceof Error && err.message ? err.message : UNAVAILABLE);
      })
      .finally(() => mine === run.current && setLoading(false));
  };

  // My lists come from the account (read each time the picker opens, so another device's changes are here too).
  useEffect(() => {
    void prefs.load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Typing searches GIPHY whatever tab is showing; otherwise Trending loads from GIPHY and Recent / Favourites are my own lists.
  const searching = q.trim() !== '';
  const remote = searching || view === 'trending';
  const own: GifEntry[] = view === 'recent' ? prefs.recent.filter((e) => e.kind === kind) : prefs.favourites.filter((e) => e.kind === kind);
  useEffect(() => {
    if (!remote) return;
    const t = setTimeout(() => load(0), q ? SEARCH_DELAY_MS : 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, q, remote]);
  const shown: GifItem[] = remote ? items : own;

  const label = kind === 'gif' ? 'GIF' : 'sticker';

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-2 px-3 pb-2 pt-3">
        <div className="tc-glass-pill flex min-w-0 flex-1 items-center gap-2 rounded-full px-3 py-1.5">
          <Search className="h-4 w-4 shrink-0 text-[var(--tm-ink-muted)]" />
          <input
            autoFocus
            type="text"
            aria-label={`Search ${label}s`}
            placeholder={`Search ${label}s`}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="min-w-0 flex-1 bg-transparent text-[13px] text-[var(--tm-ink)] outline-none placeholder:text-[var(--tm-ink-muted)]"
          />
        </div>
      </div>
      {!searching && (
        <div role="tablist" aria-label="Show" className="flex gap-1 px-3 pb-2">
          {VIEWS.map((v) => (
            <button
              key={v.id}
              type="button"
              role="tab"
              aria-selected={view === v.id}
              onClick={() => setView(v.id)}
              className={`h-7 rounded-full px-3 text-[12px] font-semibold transition-colors ${
                view === v.id ? 'bg-[var(--tm-bg-sunken)] text-[var(--tm-ink)]' : 'text-[var(--tm-ink-muted)] hover:text-[var(--tm-ink)]'
              }`}
            >
              {v.label}
            </button>
          ))}
        </div>
      )}
      <div
        className="min-h-0 flex-1 overflow-y-auto px-3 pb-2"
        onScroll={(e) => {
          const el = e.currentTarget;
          if (remote && next !== null && !loading && el.scrollTop + el.clientHeight >= el.scrollHeight - 80) load(next);
        }}
      >
        {remote && error && <p className="px-2 py-8 text-center text-[13px] text-[var(--tm-ink-muted)]">{error}</p>}
        {remote && !error && !loading && items.length === 0 && <p className="px-2 py-8 text-center text-[13px] text-[var(--tm-ink-muted)]">Nothing found. Try other words.</p>}
        {!remote && shown.length === 0 && (
          <p className="px-2 py-8 text-center text-[13px] text-[var(--tm-ink-muted)]">
            {view === 'recent' ? `The ${label}s you send show up here.` : `Tap the star on a ${label} to keep it here.`}
          </p>
        )}
        <ul className="grid grid-cols-3 gap-2">
          {shown.map((g) => (
            <li key={g.id} className="group relative">
              <button
                type="button"
                disabled={disabled}
                aria-label={`Send ${g.title || label}`}
                title={g.title}
                onClick={() => onPick(g, kind)}
                className="block aspect-square w-full overflow-hidden rounded-[var(--tm-radius-sm)] bg-[var(--tm-card-muted)] outline-none transition hover:ring-2 hover:ring-[var(--tm-primary)] focus-visible:ring-2 focus-visible:ring-[var(--tm-primary)] disabled:opacity-50"
              >
                <img src={g.preview_url} alt={g.title || label} loading="lazy" decoding="async" className="h-full w-full object-cover" />
              </button>
              <StarButton entry={{ ...g, kind }} label={label} />
            </li>
          ))}
        </ul>
        {remote && loading && <p className="px-2 py-3 text-center text-[12px] text-[var(--tm-ink-muted)]">Loading…</p>}
      </div>
      <p className="px-3 pb-1.5 text-right text-[10.5px] text-[var(--tm-ink-muted)]">Powered by GIPHY</p>
    </div>
  );
};

/** The star on a sticker / GIF: add it to my favourites or take it out. Shown on hover (always on touch screens). */
export const StarButton: React.FC<{ entry: GifEntry; label: string; className?: string }> = ({ entry, label, className = '' }) => {
  const fav = useGifPrefsStore((s) => s.favourites.some((f) => f.kind === entry.kind && f.id === entry.id));
  const toggle = useGifPrefsStore((s) => s.toggle);
  return (
    <button
      type="button"
      aria-label={fav ? `Remove this ${label} from favourites` : `Add this ${label} to favourites`}
      aria-pressed={fav}
      title={fav ? 'Remove from favourites' : 'Add to favourites'}
      onClick={(e) => {
        e.stopPropagation();
        void toggle(entry);
      }}
      className={`absolute right-1 top-1 grid h-6 w-6 place-items-center rounded-full bg-black/45 text-white transition-opacity hover:bg-black/60 focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100 ${fav ? 'opacity-100' : 'opacity-0'} ${className}`}
    >
      <Star className="h-3.5 w-3.5" fill={fav ? 'currentColor' : 'none'} />
    </button>
  );
};
