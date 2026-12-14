import React, { Suspense, lazy, useState } from 'react';
import { Plus } from 'lucide-react';
import type { EmojiStyle } from 'emoji-picker-react';
import { Avatar } from '../../../components/ui/Avatar';
import { FluentEmoji, fluentUrl } from '../../../utils/fluentEmoji';
import type { ChatGroup, ChatMessage } from '../../../services/http/chatApi';
import { REACTIONS } from '../chatUtils';

const EmojiPicker = lazy(() => import('emoji-picker-react'));

type Reactions = ChatMessage['reactions'];

/** The emoji I put on this message, if any. */
export const myReaction = (reactions: Reactions, meId: string) => reactions.find((r) => r.user_ids.includes(meId))?.emoji;

/** The row at the top of the message menu: the quick six, mine highlighted (tap it again to take it back), and "+" for every emoji. */
export const QuickReactions: React.FC<{ mine?: string; onPick: (emoji: string) => void; onMore: () => void }> = ({ mine, onPick, onMore }) => (
  <div className="flex justify-between px-1 pb-1.5" role="group" aria-label="React">
    {(mine && !REACTIONS.includes(mine) ? [...REACTIONS.slice(0, -1), mine] : REACTIONS).map((e) => (
      <button
        key={e}
        type="button"
        aria-label={e === mine ? `Remove ${e}` : `React ${e}`}
        aria-pressed={e === mine}
        onClick={() => onPick(e)}
        className="rounded-full p-1 text-lg hover:scale-125 hover:bg-[var(--tm-bg-sunken)] aria-pressed:bg-[var(--tm-bg-sunken)]"
      >
        <FluentEmoji emoji={e} />
      </button>
    ))}
    <button type="button" aria-label="More emoji" onClick={onMore} className="grid w-7 place-items-center rounded-full text-[var(--tm-ink-muted)] hover:bg-[var(--tm-bg-sunken)] hover:text-[var(--tm-ink)]">
      <Plus className="h-4 w-4" />
    </button>
  </div>
);

/** Every emoji, for a reaction. */
export const ReactionPicker: React.FC<{ onPick: (emoji: string) => void }> = ({ onPick }) => (
  <Suspense fallback={<p className="p-4 text-center text-[12px] text-[var(--tm-ink-muted)]">Loading emoji…</p>}>
    <EmojiPicker
      width="100%"
      height={360}
      lazyLoadEmojis
      autoFocusSearch={false}
      emojiStyle={'apple' as EmojiStyle}
      getEmojiUrl={(unified) => fluentUrl(unified)}
      previewConfig={{ showPreview: false }}
      onEmojiClick={(e) => onPick(e.emoji)}
    />
  </Suspense>
);

/** Under the bubble: up to three of the emoji used and how many people reacted. Opens the list of who. */
export const ReactionPill = React.forwardRef<HTMLButtonElement, { reactions: Reactions; meId: string; open: boolean; onClick: () => void }>(
  ({ reactions, meId, open, onClick }, ref) => {
    const total = reactions.reduce((n, r) => n + r.user_ids.length, 0);
    return (
      <button
        ref={ref}
        type="button"
        onClick={onClick}
        aria-label="View reactions"
        aria-expanded={open}
        className={`inline-flex h-6 items-center justify-center gap-0.5 rounded-full border px-1.5 max-lg:min-w-11 text-[12px] shadow-soft-xs ${
          myReaction(reactions, meId) ? 'border-[var(--tm-ink)] bg-[var(--tc-other-bg)]' : 'border-[var(--tm-border)] bg-[var(--tm-card)]'
        }`}
      >
        {[...reactions]
          .sort((a, b) => b.user_ids.length - a.user_ids.length)
          .slice(0, 3)
          .map((r) => (
            <FluentEmoji key={r.emoji} emoji={r.emoji} />
          ))}
        {total > 1 && <span className="pl-0.5 tabular-nums text-[var(--tm-ink-soft)]">{total}</span>}
      </button>
    );
  }
);

/** Who reacted: everyone or one emoji at a time. My own row comes first and takes the reaction back when tapped. */
export const ReactionList: React.FC<{ reactions: Reactions; group: ChatGroup; meId: string; onRemove: (emoji: string) => void }> = ({ reactions, group, meId, onRemove }) => {
  const [picked, setPicked] = useState<string | null>(null);
  const tab = reactions.some((r) => r.emoji === picked) ? picked : null; // its last reaction can be taken back while it is open
  const rows = reactions
    .filter((r) => !tab || r.emoji === tab)
    .flatMap((r) => r.user_ids.map((id) => ({ id, emoji: r.emoji })))
    .sort((a, b) => Number(b.id === meId) - Number(a.id === meId));
  const total = reactions.reduce((n, r) => n + r.user_ids.length, 0);

  const tabClass = (on: boolean) =>
    `inline-flex h-7 shrink-0 items-center gap-1 rounded-full px-2.5 text-[12px] font-semibold ${
      on ? 'bg-[var(--tm-solid)] text-[var(--tm-solid-ink)]' : 'text-[var(--tm-ink-soft)] hover:bg-[var(--tm-bg-sunken)]'
    }`;

  return (
    <>
      <div role="tablist" aria-label="Reactions" className="flex gap-1 overflow-x-auto pb-1.5">
        <button type="button" role="tab" aria-selected={!tab} onClick={() => setPicked(null)} className={tabClass(!tab)}>
          All <span className="tabular-nums">{total}</span>
        </button>
        {reactions.map((r) => (
          <button key={r.emoji} type="button" role="tab" aria-label={`${r.emoji} ${r.user_ids.length}`} aria-selected={tab === r.emoji} onClick={() => setPicked(r.emoji)} className={tabClass(tab === r.emoji)}>
            <FluentEmoji emoji={r.emoji} />
            <span className="tabular-nums">{r.user_ids.length}</span>
          </button>
        ))}
      </div>
      <ul className="max-h-56 overflow-y-auto overscroll-contain border-t border-[var(--tm-border)] pt-1">
        {rows.map(({ id, emoji }) => {
          const person = group.members.find((u) => u.id === id);
          const me = id === meId;
          const name = me ? 'You' : (person?.name ?? 'Former member');
          const body = (
            <>
              <Avatar name={person?.name ?? '?'} src={person?.avatar_url ?? undefined} size="sm" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-semibold text-[var(--tm-ink)]">{name}</span>
                {me && <span className="block text-[11px] text-[var(--tm-ink-muted)]">Tap to remove</span>}
              </span>
              <span className="text-lg">
                <FluentEmoji emoji={emoji} />
              </span>
            </>
          );
          return (
            <li key={`${id}:${emoji}`}>
              {me ? (
                <button type="button" onClick={() => onRemove(emoji)} className="flex w-full items-center gap-2.5 rounded-[var(--tm-radius-sm)] px-2 py-1.5 text-left hover:bg-[var(--tm-bg-sunken)]">
                  {body}
                </button>
              ) : (
                <div className="flex items-center gap-2.5 px-2 py-1.5">{body}</div>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
};
