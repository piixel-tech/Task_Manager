import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, ExternalLink, MessageCircleMore, Send, X } from 'lucide-react';
import { Avatar } from '../../../components/ui/Avatar';
import { useAuthStore } from '../../../store/authStore';
import { useChatStore } from '../../../store/useChatStore';
import { useOutboxStore } from '../../../store/useOutboxStore';
import type { ChatGroup, ChatMessage } from '../../../services/http/chatApi';
import { clock, listTime, previewOf } from '../chatUtils';
import { GroupAvatar } from './GroupAvatar';
import { TypingNow, typersFrom } from './TypingNow';
import { Ticks } from './Ticks';

const SHOWN = 6; // recent chats in the panel
const RECENT_MESSAGES = 12; // messages in a small conversation

/** Where the full chat lives for each role. */
const chatPath = (role?: string) => (role === 'admin' ? '/admin/chat' : role === 'client' ? '/client/chats' : '/app/chat');
const onChatPage = (path: string) => /^\/(admin|app)\/chat(\/|$)/.test(path) || /^\/client\/chats(\/|$)/.test(path);

const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const lineOf = (g: ChatGroup, meId: string) => {
  const last = g.last_message;
  if (!last) return `${g.members.length} members`;
  if (last.kind === 'reaction') return last.preview;
  return `${last.mine || last.sender?.id === meId ? 'You' : (last.sender?.name.split(' ')[0] ?? '?')}: ${last.preview}`;
};

/** A small conversation inside the panel: the latest messages, who is typing, and a box to answer. */
const MiniThread: React.FC<{ group: ChatGroup; meId: string; onBack: () => void }> = ({ group, meId, onBack }) => {
  const thread = useChatStore((s) => s.threads[group.id]);
  const typing = useChatStore((s) => s.typing[group.id]);
  const outbox = useOutboxStore((s) => s.entries);
  const [text, setText] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const direct = group.direct || group.members.length <= 2;

  // Reading it here counts as reading it: the open chat marks new messages seen, and is closed again on the way out.
  useEffect(() => {
    useChatStore.getState().setActive(group.id);
    return () => {
      if (useChatStore.getState().activeId === group.id) useChatStore.getState().setActive(null);
    };
  }, [group.id]);

  const items: ChatMessage[] = useMemo(() => {
    const real = thread?.items ?? [];
    const known = new Set(real.map((m) => m.client_id).filter(Boolean));
    const waiting = outbox.filter((e) => e.groupId === group.id && !known.has(e.clientId)).map((e) => ({ ...e.message, local: { state: e.state, error: e.error } }));
    return [...real, ...waiting].slice(-RECENT_MESSAGES);
  }, [thread?.items, outbox, group.id]);
  // A block body on purpose: newer Chrome returns a Promise from scrollIntoView, which React would try to call as the clean-up.
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [items.length, typing]);

  const send = () => {
    const body = text.trim();
    if (!body) return;
    useOutboxStore.getState().queue(group.id, { type: 'text', body: `<p>${esc(body)}</p>`, html: true });
    setText('');
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b border-[var(--tm-border)] px-3 py-2">
        <button type="button" onClick={onBack} aria-label="Back to chats" className="grid h-8 w-8 place-items-center rounded-full hover:bg-[var(--tm-bg-sunken)]">
          <ArrowLeft className="h-4 w-4" />
        </button>
        <GroupAvatar group={group} size="sm" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13.5px] font-bold text-[var(--tm-ink)]">{group.name}</span>
          <TypingNow typers={typersFrom(typing)} direct={direct} className="text-[11.5px]" />
        </span>
      </div>
      <ul className="min-h-0 flex-1 space-y-1.5 overflow-y-auto px-3 py-3" aria-label="Recent messages">
        {!thread?.loaded && <li className="text-center text-[12.5px] text-[var(--tm-ink-muted)]">Loading…</li>}
        {items.map((m) => {
          const mine = m.sender?.id === meId;
          if (m.type === 'system') return <li key={m.id} className="text-center text-[11.5px] text-[var(--tm-ink-muted)]">{m.text || m.body}</li>;
          return (
            <li key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
              <span className={`max-w-[85%] rounded-2xl px-3 py-1.5 text-[13px] ${mine ? 'bg-[var(--tc-mine-bg)] text-[var(--tc-mine-ink)]' : 'bg-[var(--tc-other-bg)] text-[var(--tm-ink)]'}`}>
                {!mine && !direct && <span className="block text-[11px] font-bold text-[var(--tm-ink-soft)]">{m.sender?.name.split(' ')[0]}</span>}
                <span className="whitespace-pre-wrap break-words">{previewOf(m)}</span>
                <span className="ml-2 inline-flex items-center gap-1 align-bottom text-[10.5px] text-[var(--tm-ink-muted)]">
                  {m.edited_at && 'Edited · '}
                  {clock(m.created_at)}
                  {mine && !m.deleted && (m.local ? <Ticks status={m.local.state === 'failed' ? 'failed' : 'sending'} /> : <Ticks status={m.status} />)}
                </span>
              </span>
            </li>
          );
        })}
        <div ref={end} />
      </ul>
      <form
        className="flex items-center gap-2 border-t border-[var(--tm-border)] p-2.5"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Quick reply…"
          aria-label="Quick reply"
          maxLength={2000}
          className="min-w-0 flex-1 rounded-full bg-[var(--tm-card-muted)] px-3.5 py-2 text-[13px] text-[var(--tm-ink)] outline-none placeholder:text-[var(--tm-ink-muted)] focus-visible:ring-2 focus-visible:ring-[var(--tm-primary)]"
        />
        <button type="submit" disabled={!text.trim()} aria-label="Send" className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[var(--tm-solid)] text-[var(--tm-solid-ink)] disabled:opacity-40">
          <Send className="h-4 w-4" />
        </button>
      </form>
    </div>
  );
};

/**
 * A chat button on every page except Chat itself: the unread count on it, a small panel with the latest chats, an answer box for a
 * quick reply, and "Open full chat". The same component for every role. On a phone it sits above the tab bar and the panel fills the
 * width.
 */
export const FloatingChat: React.FC = () => {
  const user = useAuthStore((s) => s.user);
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const groups = useChatStore((s) => s.groups);
  const typing = useChatStore((s) => s.typing);
  const [open, setOpen] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  const recent = useMemo(
    () => [...groups].filter((g) => !g.archived).sort((a, b) => Date.parse(b.last_message?.at ?? b.created_at) - Date.parse(a.last_message?.at ?? a.created_at)).slice(0, SHOWN),
    [groups]
  );
  const unread = groups.filter((g) => !g.archived && g.unread_count > 0).length; // chats with something new, one each
  const current = groups.find((g) => g.id === openId) ?? null;

  // The panel closes when you move to another page, and Esc closes it.
  useEffect(() => {
    setOpen(false);
    setOpenId(null);
  }, [pathname]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!user || onChatPage(pathname)) return null;
  const full = (id?: string | null) => {
    setOpen(false);
    navigate(`${chatPath(user.role)}${id ? `?group=${id}` : ''}`);
  };

  return (
    <>
      {open && (
        <section
          role="dialog"
          aria-label="Chats"
          className="glass-strong fixed z-[60] flex max-h-[min(34rem,calc(100dvh-9rem))] flex-col overflow-hidden rounded-[var(--tm-radius-card)] shadow-soft-lg max-lg:inset-x-3 max-lg:bottom-[calc(9.5rem+env(safe-area-inset-bottom))] lg:bottom-24 lg:right-6 lg:w-[360px]"
        >
          {current ? (
            <MiniThread group={current} meId={user.id} onBack={() => setOpenId(null)} />
          ) : (
            <>
              <div className="flex items-center justify-between border-b border-[var(--tm-border)] px-4 py-3">
                <h2 className="text-[14px] font-extrabold text-[var(--tm-ink)]">Chats</h2>
                <button type="button" onClick={() => setOpen(false)} aria-label="Close chats" className="grid h-8 w-8 place-items-center rounded-full hover:bg-[var(--tm-bg-sunken)]">
                  <X className="h-4 w-4" />
                </button>
              </div>
              <ul className="min-h-0 flex-1 overflow-y-auto p-1.5">
                {recent.length === 0 && <li className="px-3 py-8 text-center text-[13px] text-[var(--tm-ink-muted)]">No chats yet.</li>}
                {recent.map((g) => {
                  const typers = typersFrom(typing[g.id]);
                  const other = g.direct || g.members.length <= 2 ? g.members.find((u) => u.id !== user.id) : undefined;
                  return (
                    <li key={g.id}>
                      <button type="button" onClick={() => setOpenId(g.id)} className="flex w-full items-center gap-2.5 rounded-[14px] px-2.5 py-2 text-left hover:bg-[var(--tm-bg-sunken)]">
                        {other ? <Avatar name={other.name} src={other.avatar_url ?? undefined} size="md" /> : <GroupAvatar group={g} size="md" />}
                        <span className="min-w-0 flex-1">
                          <span className="flex items-baseline justify-between gap-2">
                            <span className={`truncate text-[13.5px] text-[var(--tm-ink)] ${g.unread_count ? 'font-bold' : 'font-medium'}`}>{g.name}</span>
                            {g.last_message && <span className="shrink-0 text-[10.5px] text-[var(--tm-ink-muted)]">{listTime(g.last_message.at)}</span>}
                          </span>
                          <span className="mt-0.5 flex items-center justify-between gap-2">
                            <span className="min-w-0 truncate text-[12px] text-[var(--tm-ink-muted)]">
                              {typers.length > 0 ? <TypingNow typers={typers} direct={!!other} className="text-[12px]" /> : lineOf(g, user.id)}
                            </span>
                            {g.unread_count > 0 && (
                              <span className="grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-[var(--tm-solid)] px-1.5 text-[10.5px] font-bold text-[var(--tm-solid-ink)]">{g.unread_count > 99 ? '99+' : g.unread_count}</span>
                            )}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
          <button type="button" onClick={() => full(current?.id)} className="flex items-center justify-center gap-2 border-t border-[var(--tm-border)] px-4 py-2.5 text-[13px] font-bold text-[var(--tm-ink)] hover:bg-[var(--tm-bg-sunken)]">
            <ExternalLink className="h-4 w-4" /> Open full chat
          </button>
        </section>
      )}
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label={unread ? `Chats, ${unread} unread ${unread === 1 ? 'chat' : 'chats'}` : 'Chats'}
        aria-expanded={open}
        className="fixed z-[60] grid h-14 w-14 place-items-center rounded-full bg-[var(--tm-solid)] text-[var(--tm-solid-ink)] shadow-soft-lg transition-transform hover:scale-105 max-lg:bottom-[calc(5.25rem+env(safe-area-inset-bottom))] max-lg:right-4 lg:bottom-6 lg:right-6"
      >
        {open ? <X className="h-6 w-6" /> : <MessageCircleMore className="h-6 w-6" />}
        {!open && unread > 0 && (
          <span className="absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full bg-[var(--tm-danger)] px-1.5 text-[11px] font-bold text-white ring-2 ring-[var(--tm-bg)]">{unread > 99 ? '99+' : unread}</span>
        )}
      </button>
    </>
  );
};
