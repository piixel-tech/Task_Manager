import React, { useMemo, useState } from 'react';
import { Emojified } from '../../../utils/fluentEmoji';
import { Archive, ArrowLeft, AtSign, PanelLeftClose, MessageSquarePlus, Pin, Search, Star, Users } from 'lucide-react';
import { Avatar } from '../../../components/ui/Avatar';
import { SkeletonRows } from '../../../components/ui/Skeleton';
import { EmptyState } from '../../../components/ui/EmptyState';
import { PullToRefresh } from '../../../components/ui/PullToRefresh';
import { useChatStore } from '../../../store/useChatStore';
import { useDraftStore } from '../../../store/useDraftStore';
import type { ChatGroup } from '../../../services/http/chatApi';
import { useSwipeLeft } from '../../../hooks/useSwipeLeft';
import { listTime } from '../chatUtils';
import { ChatRowMenu } from './ChatRowMenu';
import { GroupAvatar } from './GroupAvatar';
import { TypingNow, typersFrom } from './TypingNow';

interface Props {
  groups: ChatGroup[];
  loaded: boolean;
  activeId: string | null;
  meId: string;
  /** `null` closes the open chat (after "Mark as unread" on it). */
  onSelect: (id: string | null) => void;
  /** Start a chat. */
  onNew?: () => void;
  /** What it starts: a group (the team), or a one-to-one message (clients). */
  newKind?: 'group' | 'message';
  /** Desktop: fold the list away (the workspace keeps a strip to bring it back). */
  onCollapse?: () => void;
  /** Open the message search (all my chats). */
  onSearch?: () => void;
  /** Open the search with "mentions me" ticked. */
  onMentions?: () => void;
  /** Open the Starred messages page. */
  onStarred?: () => void;
}

type Tab = 'all' | 'unread' | 'groups' | 'archived';

/** A chat with more than two people is a group; with two it is a conversation between them. */
const isGroup = (g: ChatGroup) => !g.direct && g.members.length > 2;

const isUnread = (g: ChatGroup) => g.unread_count > 0 || !!g.marked_unread;

/** On a phone, drag a row to the left to archive it (or bring it back). */
const SwipeRow: React.FC<{ label: string; onSwipe: () => void; children: React.ReactNode }> = ({ label, onSwipe, children }) => {
  const swipe = useSwipeLeft(onSwipe);
  return (
    <div className="relative" {...swipe.handlers}>
      {swipe.offset > 0 && (
        <span aria-hidden className={`absolute inset-y-0 right-0 flex items-center gap-1.5 rounded-[var(--tm-radius-md)] px-4 text-[12px] font-bold ${swipe.armed ? 'bg-[var(--tm-ink)] text-[var(--tm-card)]' : 'bg-[var(--tm-bg-sunken)] text-[var(--tm-ink-soft)]'}`} style={{ width: swipe.offset }}>
          <Archive className="h-4 w-4 shrink-0" /> {swipe.offset > 90 && label}
        </span>
      )}
      <div style={swipe.offset ? { transform: `translateX(${-swipe.offset}px)` } : undefined} className={swipe.offset ? '' : 'transition-transform'}>
        {children}
      </div>
    </div>
  );
};

/** Left column: "Chats", a search, All / Unread / Groups, and your chats most recent first with the last message and an unread count. */
export const GroupList: React.FC<Props> = ({ groups, loaded, activeId, meId, onSelect, onNew, newKind = 'group', onCollapse, onSearch, onMentions, onStarred }) => {
  const [q, setQ] = useState('');
  const [tab, setTab] = useState<Tab>('all');
  const typing = useChatStore((s) => s.typing);
  const recording = useChatStore((s) => s.recording);
  const presence = useChatStore((s) => s.presence);
  const drafts = useDraftStore((s) => s.drafts);
  const [showArchived, setShowArchived] = useState(false);
  const [menuFor, setMenuFor] = useState<string | null>(null); // the row whose "…" menu is open: its time stays hidden
  const archived = useMemo(() => groups.filter((g) => g.archived), [groups]);
  const inView = useMemo(() => groups.filter((g) => !!g.archived === showArchived), [groups, showArchived]);
  const unread = groups.filter((g) => !g.archived && isUnread(g)).length;
  const archivedUnread = archived.filter(isUnread).length;
  const shown = useMemo(
    () =>
      inView
        .filter((g) => (tab === 'unread' ? isUnread(g) : tab === 'groups' ? isGroup(g) : true))
        .filter((g) => g.name.toLowerCase().includes(q.trim().toLowerCase())),
    [inView, q, tab]
  );
  // The last archived chat came back (or was unarchived): there is nothing left to show in that view.
  const noneArchived = archived.length === 0;
  React.useEffect(() => {
    if (noneArchived) {
      setShowArchived(false);
      setTab((t) => (t === 'archived' ? 'all' : t));
    }
  }, [noneArchived]);
  const toggleArchive = useChatStore.getState().toggleArchive;

  const pick = (id: Tab) => {
    setTab(id);
    setShowArchived(id === 'archived');
  };
  const link = 'inline-flex items-center gap-1 rounded-full px-2 py-1 text-[12px] font-semibold text-[var(--tm-ink-soft)] transition-colors hover:bg-[var(--tc-other-bg)] hover:text-[var(--tm-ink)]';

  return (
    <div className="flex h-full flex-col">
      <h2 className="sr-only">Chats</h2>
      <div className="flex items-center gap-2 pb-3">
        <label className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-full bg-[var(--tm-card)] px-4 text-[var(--tm-ink-muted)] shadow-soft-xs ring-1 ring-[var(--tc-glass-border)] focus-within:ring-[var(--tm-ink-muted)]">
          <Search className="h-4 w-4 shrink-0" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Find a chat"
            aria-label="Find a chat"
            className="min-w-0 flex-1 bg-transparent text-[13.5px] text-[var(--tm-ink)] outline-none placeholder:text-[var(--tm-ink-muted)]"
          />
          {onSearch && (
            <button type="button" aria-label="Search messages" title="Search all messages" onClick={onSearch} className="shrink-0 text-[11.5px] font-semibold text-[var(--tm-ink-soft)] hover:text-[var(--tm-ink)]">
              Messages
            </button>
          )}
        </label>
        {onNew && (
          <button type="button" aria-label={newKind === 'group' ? 'New group' : 'New message'} title="New chat" onClick={onNew} className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[var(--tm-ink)] text-[var(--tm-card)] transition hover:brightness-110">
            <MessageSquarePlus className="h-[18px] w-[18px]" />
          </button>
        )}
        {onCollapse && (
          <button
            type="button"
            onClick={onCollapse}
            aria-label="Hide chat list"
            title="Hide chat list"
            className="hidden h-9 w-9 shrink-0 place-items-center rounded-full text-[var(--tm-ink-soft)] transition-colors hover:bg-[var(--tm-bg-sunken)] hover:text-[var(--tm-ink)] lg:grid"
          >
            <PanelLeftClose className="h-[18px] w-[18px]" />
          </button>
        )}
      </div>

      <div role="tablist" aria-label="Chats" className="mb-2 flex gap-1 rounded-full bg-[var(--tc-other-bg)] p-1">
        {(
          [
            ['all', 'All'],
            ['unread', 'Unread'],
            ['groups', 'Groups'],
            ['archived', 'Archived']
          ] as [Tab, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => pick(id)}
            className={`min-w-0 flex-1 truncate rounded-full px-2 py-1.5 text-[12.5px] font-semibold transition-all duration-200 ${
              tab === id ? 'bg-[var(--tm-card)] text-[var(--tm-ink)] shadow-soft-xs' : 'text-[var(--tm-ink-muted)] hover:text-[var(--tm-ink)]'
            }`}
          >
            {label}
            {id === 'unread' && unread > 0 && <span className="ml-1 tabular-nums text-[var(--tm-ink-muted)]">{unread}</span>}
            {id === 'archived' && archived.length > 0 && <span className="ml-1 tabular-nums text-[var(--tm-ink-muted)]">{archived.length}</span>}
          </button>
        ))}
      </div>

      {(onStarred || onMentions) && (
        <div className="mb-1 flex items-center gap-1">
          {onStarred && (
            <button type="button" aria-label="Starred messages" title="Starred messages" onClick={onStarred} className={link}>
              <Star className="h-3.5 w-3.5" /> Starred
            </button>
          )}
          {onMentions && (
            <button type="button" aria-label="Messages that mention me" title="Mentions" onClick={onMentions} className={link}>
              <AtSign className="h-3.5 w-3.5" /> Mentions
            </button>
          )}
        </div>
      )}

      <PullToRefresh onRefresh={() => useChatStore.getState().loadGroups()} className="min-h-0 flex-1 overflow-y-auto pt-1">
        {showArchived ? (
          <button type="button" onClick={() => pick('all')} className="mb-1 flex w-full items-center gap-2 rounded-[var(--tm-radius-md)] px-2.5 py-2 text-left text-[13px] font-semibold text-[var(--tm-ink)] hover:bg-[var(--tc-other-bg)]">
            <ArrowLeft className="h-4 w-4" /> Archived chats
          </button>
        ) : (
          archived.length > 0 &&
          !q && (
            <button type="button" onClick={() => pick('archived')} className="mb-1 flex w-full items-center gap-3 rounded-[var(--tm-radius-md)] px-2.5 py-2.5 text-left hover:bg-[var(--tc-other-bg)]">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[var(--tc-other-bg)] text-[var(--tm-ink-soft)]">
                <Archive className="h-5 w-5" />
              </span>
              <span className="flex-1 text-[14px] font-semibold text-[var(--tm-ink)]">Archived</span>
              <span className="text-[12px] tabular-nums text-[var(--tm-ink-muted)]">{archivedUnread > 0 ? `${archivedUnread} unread · ` : ''}{archived.length}</span>
            </button>
          )
        )}
        {!loaded ? (
          <div className="p-3">
            <SkeletonRows count={5} />
          </div>
        ) : shown.length === 0 ? (
          <div className="p-3">
            {groups.length === 0 ? (
              onNew ? (
                newKind === 'group' ? (
                  <EmptyState size="compact" title="No chats yet" description="Start a group to talk with your team." actionLabel="Start a group" onAction={onNew} />
                ) : (
                  <EmptyState size="compact" title="No conversations yet" description="Message someone on your project team." actionLabel="New message" onAction={onNew} />
                )
              ) : (
                <EmptyState size="compact" title="No conversations yet" description="Use the invite link your team sent you to join one." />
              )
            ) : showArchived ? (
              <EmptyState size="compact" title="Nothing here" description="No archived chats match." />
            ) : tab === 'unread' && !q ? (
              <EmptyState size="compact" title="Nothing unread" description="New messages show up here." />
            ) : (
              <EmptyState size="compact" title="No chats match" description="Try a different search." />
            )}
          </div>
        ) : (
          <ul className="animate-fade-in space-y-0.5">
            {shown.map((g) => {
              const last = g.last_message;
              const other = !isGroup(g) ? g.members.find((u) => u.id !== meId) : undefined;
              const typers = typersFrom(typing[g.id]);
              const recorders = Object.values(recording[g.id] ?? {}).map((t) => t.name.split(' ')[0]);
              const draft = g.id !== activeId ? drafts[g.id] : undefined;
              const online = other ? (presence[other.id] ?? g.presence?.[other.id])?.online : false;
              return (
                <li key={g.id} className="group/row relative overflow-hidden rounded-[16px]">
                  <SwipeRow label={g.archived ? 'Unarchive' : 'Archive'} onSwipe={() => void toggleArchive(g.id)}>
                  <button
                    type="button"
                    onClick={() => onSelect(g.id)}
                    aria-current={g.id === activeId}
                    className={`tc-row flex w-full items-center gap-3 rounded-[16px] px-2.5 py-2.5 text-left ${
                      g.id === activeId ? 'bg-[var(--tc-row-sel)]' : 'hover:bg-[var(--tc-other-bg)]'
                    }`}
                  >
                    {other ? (
                      <span className="relative shrink-0">
                        <Avatar name={other.name} src={other.avatar_url ?? undefined} size="md" />
                        {online && <span aria-label="Online" className="absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 border-[var(--tm-card)] bg-[var(--tm-success)]" />}
                      </span>
                    ) : (
                      isGroup(g) ? (
                        <GroupAvatar group={g} size="md" className="shrink-0" />
                      ) : (
                        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[var(--tc-other-bg)] text-[var(--tm-ink-soft)]">
                          <Users className="h-5 w-5" />
                        </span>
                      )
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span className={`truncate text-[14px] text-[var(--tm-ink)] ${g.unread_count ? 'font-semibold' : 'font-medium'}`}>{g.name}</span>
                          {g.has_client && g.members.find((u) => u.id === meId)?.role !== 'client' && (
                            <span className="shrink-0 rounded-full bg-[var(--tm-primary-soft)] px-2 py-px text-[10px] font-bold text-[var(--tm-primary-dark)]">Client</span>
                          )}
                        </span>
                        {last && <span className={`shrink-0 text-[11px] max-lg:mr-10 lg:group-hover/row:invisible ${menuFor === g.id ? 'invisible' : ''} ${g.unread_count ? 'font-semibold text-[var(--tm-ink)]' : 'text-[var(--tm-ink-muted)]'}`}>{listTime(last.at)}</span>}
                      </span>
                      <span className="mt-0.5 flex items-center justify-between gap-2">
                        <span className="truncate text-[12.5px] text-[var(--tm-ink-muted)]">
                          {recorders.length > 0 ? (
                            <span className="font-semibold text-[var(--tm-success)]">{isGroup(g) ? `${recorders.length === 1 ? recorders[0] : `${recorders.length} people`} recording audio…` : 'recording audio…'}</span>
                          ) : typers.length > 0 ? (
                            <TypingNow typers={typers} direct={!isGroup(g)} className="text-[12.5px]" />
                          ) : draft ? (
                            <>
                              <span className="font-semibold text-[var(--tm-danger)]">Draft: </span>
                              <Emojified text={draft.text.trim() || (draft.reply ? 'Reply' : '')} />
                            </>
                          ) : last ? (
                            <Emojified text={last.kind === 'reaction' ? last.preview : `${last.mine || last.sender?.id === meId ? 'You' : (last.sender?.name.split(' ')[0] ?? '?')}: ${last.preview}`} />
                          ) : (
                            `${g.members.length} members`
                          )}
                        </span>
                        {!g.unread_count && g.marked_unread && <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-[var(--tm-ink)]" aria-label="Marked unread" />}
                        {g.pinned && !g.unread_count && !g.marked_unread && <Pin className="h-3.5 w-3.5 shrink-0 text-[var(--tm-ink-muted)]" aria-label="Pinned chat" />}
                        {g.unread_count > 0 && (
                          <span
                            className="grid h-[18px] min-w-[18px] shrink-0 place-items-center rounded-full bg-[var(--tm-ink)] px-1.5 text-[10.5px] font-bold text-[var(--tm-card)]"
                            aria-label={`${g.unread_count} unread`}
                          >
                            {g.unread_count > 99 ? '99+' : g.unread_count}
                          </span>
                        )}
                      </span>
                    </span>
                  </button>
                  <ChatRowMenu
                    group={g}
                    onOpenChange={(o) => setMenuFor(o ? g.id : null)}
                    onPin={() => void useChatStore.getState().togglePinChat(g.id)}
                    onArchive={() => void toggleArchive(g.id)}
                    onToggleUnread={() => {
                      const opening = g.id === activeId && !isUnread(g);
                      void useChatStore.getState().toggleMarkedUnread(g.id);
                      if (opening) onSelect(null); // the open chat is left, so the dot stays until it is opened again
                    }}
                  />
                  </SwipeRow>
                </li>
              );
            })}
          </ul>
        )}
      </PullToRefresh>
    </div>
  );
};
