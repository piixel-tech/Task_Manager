import React, { Suspense, lazy, useState } from 'react';
import type { EmojiStyle } from 'emoji-picker-react';
import { fluentUrl } from '../../../utils/fluentEmoji';
import type { GifItem } from '../../../services/http/chatApi';
import { GifGrid, type GifKind } from './GifPicker';

const EmojiPicker = lazy(() => import('emoji-picker-react'));

type Tab = 'emoji' | 'gif' | 'sticker';
const TABS: { id: Tab; label: string }[] = [
  { id: 'emoji', label: 'Emoji' },
  { id: 'gif', label: 'GIF' },
  { id: 'sticker', label: 'Stickers' }
];

interface Props {
  /** An emoji was picked: put it in the message. */
  onEmoji: (emoji: string) => void;
  /** A GIF or sticker was picked: send it. The picker closes when this resolves. */
  onGif: (item: GifItem, kind: GifKind) => void | Promise<void>;
  disabled?: boolean;
}

/** The one picker behind the emoji button: Emoji | GIF | Stickers (tabs at the bottom, like WhatsApp). A fixed 360 px box that scrolls inside. */
export const ChatPicker: React.FC<Props> = ({ onEmoji, onGif, disabled }) => {
  const [tab, setTab] = useState<Tab>('emoji');
  return (
    <div role="dialog" aria-label="Emoji, GIFs and stickers" className="glass-strong flex h-[420px] w-full flex-col overflow-hidden rounded-[var(--tm-radius-md)] border border-[var(--tm-border)]">
      <div className="min-h-0 flex-1">
        {tab === 'emoji' ? (
          <Suspense fallback={<p className="p-4 text-center text-[12px] text-[var(--tm-ink-muted)]">Loading emoji…</p>}>
            <EmojiPicker width="100%" height="100%" lazyLoadEmojis emojiStyle={'apple' as EmojiStyle} getEmojiUrl={(unified) => fluentUrl(unified)} previewConfig={{ showPreview: false }} onEmojiClick={(e) => onEmoji(e.emoji)} />
          </Suspense>
        ) : (
          <GifGrid key={tab} kind={tab} onPick={(g, k) => void onGif(g, k)} disabled={disabled} />
        )}
      </div>
      <div role="tablist" aria-label="Picker" className="flex gap-1 border-t border-[var(--tm-border)] p-1.5">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setTab(t.id)}
            className={`h-8 flex-1 rounded-full text-[12.5px] font-semibold transition-colors ${
              tab === t.id ? 'bg-[var(--tm-solid)] text-[var(--tm-solid-ink)]' : 'text-[var(--tm-ink-soft)] hover:bg-[var(--tm-bg-sunken)] hover:text-[var(--tm-ink)]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
    </div>
  );
};
