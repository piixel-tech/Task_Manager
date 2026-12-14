import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { TypingNow, typersFrom } from './TypingNow';
import { useNavigate } from 'react-router-dom';
import { ArrowDown, ArrowLeft, CalendarClock, Info, Link2, PanelRight, Search } from 'lucide-react';
import { Button } from '../../../components/ui/Button';
import { Skeleton } from '../../../components/ui/Skeleton';
import { EmptyState } from '../../../components/ui/EmptyState';
import { focusEndLabel, useFocusOf } from '../../../store/useFocusStore';
import { useConfirm } from '../../../hooks/useConfirm';
import { toast } from '../../../store/useToastStore';
import { useAuthStore } from '../../../store/authStore';
import { useChatStore } from '../../../store/useChatStore';
import { useDraftStore } from '../../../store/useDraftStore';
import { chatApi, type ChatGroup, type ChatMessage } from '../../../services/http/chatApi';
import { dayLabel, presenceLabel, previewOf, sameDay } from '../chatUtils';
import { ApprovalRequestModal } from './ApprovalRequestModal';
import { Composer } from './Composer';
import { TaskFormModal, type TaskPrefill } from '../../tasks/components/TaskFormModal';
import { ChatSearchModal } from './ChatSearchModal';
import { EditMessageModal } from './EditMessageModal';
import { ForwardModal } from './ForwardModal';
import { MessageBubble } from './MessageBubble';
import { MessageInfoModal } from './MessageInfoModal';
import { SelectionBar } from './SelectionBar';
import { ConnectionBar } from './ConnectionBar';
import { GroupAvatar } from './GroupAvatar';
import { Avatar } from '../../../components/ui/Avatar';
import { GroupNotifyMenu } from './GroupNotifyMenu';
import { useOutboxStore } from '../../../store/useOutboxStore';
import { StartMeetButton } from '../../google/MeetButtons';
import { PinnedBar } from './PinnedBar';
import { ScheduledModal } from './ScheduledModal';

/** A member's first name in the header, with a moon (and a tooltip) while they are in Focus mode. */
const MemberLabel: React.FC<{ user: ChatGroup['members'][number]; meId: string }> = ({ user, meId }) => {
  const until = useFocusOf(user);
  const name = user.id === meId ? 'You' : user.name.split(' ')[0] + (user.role === 'client' ? ' (client)' : '');
  return until && user.id !== meId ? <span title={`${user.name} is in focus until ${focusEndLabel(until)}`}>{name} 🌙</span> : <>{name}</>;
};

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The normal task form, filled in from a message: first line as the title, the text as the description. */
function prefillFrom(m: ChatMessage, group: ChatGroup): TaskPrefill {
  const text = m.text.trim();
  const description = m.html && m.body ? m.body : text ? text.split('\n').map((l) => `<p>${escapeHtml(l)}</p>`).join('') : m.file ? '<p>See the attached file.</p>' : '';
  const title = (text.split('\n')[0] || m.file?.name || 'Task from chat').slice(0, 200);
  return { title, description, messageId: m.id, subfolderId: group.subfolder?.id, projectId: group.subfolder?.project_id, fileName: m.file?.name };
}

const NEAR_BOTTOM_PX = 80;
const NEAR_TOP_PX = 120;

/** Right column: header, scrolling messages (older ones load as you scroll up), typing hint and the message box. */
export const Conversation: React.FC<{ group: ChatGroup; onBack: () => void; onInfo: () => void; panelOpen?: boolean; onTogglePanel?: () => void }> = ({
  group,
  onBack,
  onInfo,
  panelOpen,
  onTogglePanel
}) => {
  const confirm = useConfirm();
  const navigate = useNavigate();
  const me = useAuthStore((s) => s.user)!;
  const thread = useChatStore((s) => s.threads[group.id]);
  const typingNow = useChatStore((s) => s.typing[group.id]);
  const starred = useChatStore((s) => s.starred);
  const presence = useChatStore((s) => s.presence);
  const unreadFrom = useChatStore((s) => s.unreadFrom[group.id] ?? null);
  const jump = useChatStore((s) => (s.jump?.groupId === group.id ? s.jump : null));
  const { loadOlder, loadNewer, showLatest, clearJump, updateMessage, removeMessage } = useChatStore.getState();

  // The message being replied to belongs to one chat; a chat with nothing chosen yet starts from its saved draft.
  const draftReply = useDraftStore((s) => s.drafts[group.id]?.reply ?? null);
  const [replyChoice, setReplyChoice] = useState<{ groupId: string; message: ChatMessage | null } | null>(null);
  const replyTo = replyChoice?.groupId === group.id ? replyChoice.message : draftReply;
  const setReplyTo = (message: ChatMessage | null) => setReplyChoice({ groupId: group.id, message });
  const [editing, setEditing] = useState<ChatMessage | null>(null);
  const [away, setAway] = useState(false); // scrolled up from the newest message
  const [missed, setMissed] = useState(0); // messages from others that arrived while scrolled up
  const [forwarding, setForwarding] = useState<ChatMessage[]>([]);
  const [selection, setSelection] = useState<string[]>([]); // ids of the ticked messages; any means selection mode
  const [info, setInfo] = useState<ChatMessage | null>(null);
  const [requesting, setRequesting] = useState(false);
  const [searching, setSearching] = useState(false);
  const [scheduledOpen, setScheduledOpen] = useState(false);
  const [scheduledCount, setScheduledCount] = useState(0);
  const [flash, setFlash] = useState<string | null>(null);
  const [taskFrom, setTaskFrom] = useState<ChatMessage | null>(null);
  const isClient = me.role === 'client';

  const list = useRef<HTMLDivElement>(null);
  const pinned = useRef(true); // keep the view glued to the newest message
  const heightBefore = useRef<number | null>(null); // scroll height before older messages were added
  const lastShown = useRef<{ group: string; id?: string } | null>(null); // to glide only to messages that arrive while reading

  // Messages of mine still on their way sit at the end, until the server's copy (same client id) is in the list.
  const outbox = useOutboxStore((s) => s.entries);
  const loadedItems = thread?.items;
  const hasNewer = thread?.hasNewer;
  const items = useMemo(() => {
    const real = loadedItems ?? [];
    if (hasNewer) return real;
    const known = new Set(real.map((m) => m.client_id).filter(Boolean));
    const waiting = outbox.filter((e) => e.groupId === group.id && !known.has(e.clientId)).map((e) => ({ ...e.message, local: { state: e.state, error: e.error } }));
    return waiting.length ? [...real, ...waiting] : real;
  }, [loadedItems, hasNewer, outbox, group.id]);
  const firstId = items[0]?.id;
  const last = items[items.length - 1];
  const typers = typersFrom(typingNow);
  const recordingNow = useChatStore((s) => s.recording[group.id]);
  const recorders = Object.values(recordingNow ?? {}).map((t) => t.name.split(' ')[0]);

  useEffect(() => {
    pinned.current = true;
    setAway(false);
    setMissed(0);
  }, [group.id]);

  // New messages from other people while scrolled up are counted on the scroll-down button.
  const lastFromOthers = last && last.sender?.id !== me.id ? last.id : null;
  useEffect(() => {
    if (lastFromOthers && !pinned.current) setMissed((n) => n + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastFromOthers]);

  // Opening a chat with unread messages starts at the "unread messages" line instead of the bottom.
  const openedAt = useRef<string | null>(null);
  useEffect(() => {
    if (!unreadFrom || !thread?.loaded || openedAt.current === `${group.id}:${unreadFrom.id}`) return;
    const el = document.getElementById('unread-divider');
    if (!el) return;
    openedAt.current = `${group.id}:${unreadFrom.id}`;
    pinned.current = false;
    el.scrollIntoView({ block: 'start' });
  }, [unreadFrom, thread?.loaded, group.id, items.length]);

  const refreshScheduled = useCallback(() => {
    if (isClient) return; // clients can't schedule
    chatApi.scheduled(group.id).then((rows) => setScheduledCount(rows.length)).catch(() => {});
  }, [group.id, isClient]);
  useEffect(refreshScheduled, [refreshScheduled]);
  // One of mine arrived: a scheduled message may just have gone out.
  const lastMineId = last?.sender?.id === me.id ? last.id : null;
  useEffect(() => {
    if (lastMineId) refreshScheduled();
  }, [lastMineId, refreshScheduled]);

  // Jump to a message (search result, pin, mention link) once it is on screen, then flash it.
  useEffect(() => {
    if (!jump || !thread?.loaded) return;
    const el = document.getElementById(`msg-${jump.messageId}`);
    if (!el) return;
    pinned.current = false;
    el.scrollIntoView({ block: 'center' });
    setFlash(jump.messageId);
    clearJump();
    const t = setTimeout(() => setFlash((f) => (f === jump.messageId ? null : f)), 2200);
    return () => clearTimeout(t);
  }, [jump, thread?.loaded, items.length, clearJump]);

  // Older messages were added above: keep what the reader was looking at in place.
  useLayoutEffect(() => {
    const el = list.current;
    if (el && heightBefore.current != null) {
      el.scrollTop = el.scrollHeight - heightBefore.current;
      heightBefore.current = null;
    }
  }, [firstId]);

  // New message (or first load, or someone typing): stay at the bottom when we were there, or when it's ours.
  useLayoutEffect(() => {
    const el = list.current;
    if (el && !jump && !thread?.hasNewer && (pinned.current || last?.sender?.id === me.id)) {
      const arrived = lastShown.current?.group === group.id && lastShown.current.id !== last?.id && lastShown.current.id !== undefined;
      el.scrollTo({ top: el.scrollHeight, behavior: arrived ? 'smooth' : 'auto' });
      pinned.current = true;
    }
    lastShown.current = { group: group.id, id: last?.id };
  }, [last?.id, thread?.loaded, thread?.hasNewer, group.id, typers.length, me.id, jump]);

  // A short conversation never scrolls, so fetch more until the box is full or there's nothing older.
  useEffect(() => {
    const el = list.current;
    if (el && thread?.loaded && thread.hasMore && !thread.loadingOlder && el.scrollHeight <= el.clientHeight) {
      heightBefore.current = el.scrollHeight;
      void loadOlder(group.id);
    }
  }, [thread?.loaded, thread?.hasMore, thread?.loadingOlder, items.length, group.id, loadOlder]);

  const onScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
    const farUp = el.scrollHeight - el.scrollTop - el.clientHeight > 300;
    setAway(farUp);
    if (!farUp && missed) setMissed(0);
    if (el.scrollTop < NEAR_TOP_PX && thread?.hasMore && !thread.loadingOlder) {
      heightBefore.current = el.scrollHeight;
      void loadOlder(group.id);
    }
    if (thread?.hasNewer && !thread.loadingNewer && el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_TOP_PX) void loadNewer(group.id);
  };

  const togglePin = (m: ChatMessage) => {
    const isPinned = group.pinned_ids.includes(m.id);
    return confirm({
      title: isPinned ? 'Unpin this message?' : 'Pin this message?',
      message: isPinned ? 'It stays in the conversation but leaves the pinned list for everyone.' : 'Everyone in the group sees it in the pinned list at the top.',
      confirmLabel: isPinned ? 'Unpin' : 'Pin',
      action: async () => {
        if (isPinned) await chatApi.unpin(m.id);
        else await chatApi.pin(m.id);
      },
      successTitle: isPinned ? 'Message unpinned' : 'Message pinned'
    });
  };

  const react = (m: ChatMessage, emoji: string) => void useChatStore.getState().toggleReaction(m, emoji);

  const remove = (m: ChatMessage, scope: 'me' | 'everyone') =>
    confirm({
      title: scope === 'everyone' ? 'Delete for everyone?' : 'Delete for you?',
      message:
        scope === 'everyone'
          ? 'Everyone in the group will see that this message was deleted. This cannot be undone.'
          : 'It disappears from your view only. Others still see it.',
      confirmLabel: scope === 'everyone' ? 'Delete for everyone' : 'Delete for me',
      danger: true,
      action: async () => {
        await chatApi.deleteMessage(m.id, scope);
        if (scope === 'me') removeMessage(group.id, m.id);
        else updateMessage({ ...m, deleted: true, body: '', file: null, duration: null, reply: null, reactions: [] });
      },
      successTitle: scope === 'everyone' ? 'Message deleted for everyone' : 'Message deleted'
    });

  const setStar = async (m: ChatMessage, on: boolean) => {
    useChatStore.getState().setStarred(m.id, on);
    try {
      if (on) await chatApi.star(m.id);
      else await chatApi.unstar(m.id);
    } catch (err) {
      useChatStore.getState().setStarred(m.id, !on);
      toast.error(err instanceof Error ? err.message : 'Could not change the star');
    }
  };

  const star = (m: ChatMessage) => setStar(m, !starred[m.id]);

  // --- Selecting several messages
  const selected = items.filter((m) => selection.includes(m.id));
  const toggleSelect = (m: ChatMessage) => !m.local && setSelection((cur) => (cur.includes(m.id) ? cur.filter((id) => id !== m.id) : [...cur, m.id]));
  const stopSelecting = () => setSelection([]);
  useEffect(() => {
    setSelection([]);
  }, [group.id]);
  useEffect(() => {
    if (selection.length === 0) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setSelection([]);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selection.length]);

  const copySelected = async () => {
    const text =
      selected.length === 1
        ? selected[0].text || previewOf(selected[0])
        : selected.map((m) => `${m.sender?.id === me.id ? 'You' : (m.sender?.name ?? 'Former member')}: ${m.text || previewOf(m)}`).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      toast.success(selected.length === 1 ? 'Copied' : `${selected.length} messages copied`);
      stopSelecting();
    } catch {
      toast.error('Could not copy');
    }
  };

  const starSelected = async () => {
    const on = !selected.every((m) => starred[m.id]);
    await Promise.all(selected.filter((m) => !!starred[m.id] !== on).map((m) => setStar(m, on)));
    stopSelecting();
  };

  const removeSelected = (scope: 'me' | 'everyone') => {
    const list = selected.filter((m) => scope === 'me' || (m.sender?.id === me.id && !m.deleted));
    if (!list.length) return Promise.resolve(false);
    return confirm({
      title: scope === 'everyone' ? `Delete ${list.length} ${list.length === 1 ? 'message' : 'messages'} for everyone?` : `Delete ${list.length} ${list.length === 1 ? 'message' : 'messages'} for you?`,
      message: scope === 'everyone' ? 'Everyone in the group will see that they were deleted. This cannot be undone.' : 'They disappear from your view only. Others still see them.',
      confirmLabel: scope === 'everyone' ? 'Delete for everyone' : 'Delete for me',
      danger: true,
      action: async () => {
        for (const m of list) {
          await chatApi.deleteMessage(m.id, scope);
          if (scope === 'me') removeMessage(group.id, m.id);
          else updateMessage({ ...m, deleted: true, body: '', file: null, duration: null, reply: null, reactions: [] });
        }
        stopSelecting();
      },
      successTitle: scope === 'everyone' ? 'Messages deleted for everyone' : 'Messages deleted'
    });
  };

  const toBottom = () => {
    pinned.current = true;
    setMissed(0);
    if (thread?.hasNewer) void showLatest(group.id);
    else list.current?.scrollTo({ top: list.current.scrollHeight, behavior: 'smooth' });
  };

  const dm = group.members.length === 2 ? group.members.find((u) => u.id !== me.id) : undefined;
  const direct = group.direct || group.members.length <= 2; // one to one: no need to say who is typing
  const dmStatus = dm ? presenceLabel(presence[dm.id] ?? group.presence?.[dm.id]) : '';

  const prefix = me.role === 'admin' ? '/admin' : '/app';

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="tc-glass-bar flex items-center gap-2 px-4 py-3 max-sm:flex-wrap max-sm:gap-1 max-sm:px-2 [&>button]:rounded-full [&>div>button]:rounded-full">
        <Button variant="ghost" size="sm" className="tc-ico lg:hidden" aria-label="Back to chats" onClick={onBack}>
          <ArrowLeft className="h-5 w-5" />
        </Button>
        <button type="button" onClick={onInfo} className="flex min-w-0 flex-1 items-center gap-3 text-left max-sm:flex-[1_1_calc(100%-3.5rem)]" aria-label="Group info">
          {dm ? (
            <Avatar name={dm.name} src={dm.avatar_url ?? undefined} size="md" />
          ) : (
            <GroupAvatar group={group} size="md" />
          )}
          <span className="min-w-0">
            <span className="block truncate text-[15px] font-bold text-[var(--tm-ink)]">
              {group.name}
              {dm && group.client_companies?.[dm.id] && <span className="font-medium text-[var(--tm-ink-muted)]"> · {group.client_companies[dm.id]}</span>}
            </span>
            <span className="block truncate text-[12px] text-[var(--tm-ink-muted)]" aria-live="polite">
              {recorders.length > 0 ? (
                <span className="font-semibold text-[var(--tm-success)]">{recorders.length === 1 ? `${recorders[0]} is recording audio…` : `${recorders.length} people are recording audio…`}</span>
              ) : typers.length > 0 ? (
                <TypingNow typers={typers} direct={direct} />
              ) : group.description && !dm ? (
                <span title={group.description}>{group.description}</span>
              ) : dm && dmStatus ? (
                <span className={dmStatus === 'Online' ? 'font-semibold text-[var(--tm-success)]' : ''}>{dmStatus}</span>
              ) : (
                group.members.map((u, i) => (
                  <React.Fragment key={u.id}>
                    {i > 0 && ', '}
                    <MemberLabel user={u} meId={me.id} />
                  </React.Fragment>
                ))
              )}
            </span>
          </span>
        </button>
        {group.subfolder && !isClient && (
          <Button
            variant="ghost"
            size="sm"
            className="hidden sm:inline-flex"
            onClick={() => navigate(`${prefix}/projects/${group.subfolder!.project_id}/subfolders/${group.subfolder!.id}`)}
            leftIcon={<Link2 className="h-4 w-4" />}
          >
            {group.subfolder.name}
          </Button>
        )}
        <Button variant="ghost" size="sm" className="tc-ico" aria-label="Search this chat" title="Search this chat" onClick={() => setSearching(true)}>
          <Search className="h-5 w-5" />
        </Button>
        {!isClient && <StartMeetButton groupId={group.id} />}
        <GroupNotifyMenu group={group} />
        {!isClient && (
          <Button variant="ghost" size="sm" aria-label="Scheduled messages" title="Scheduled messages" onClick={() => setScheduledOpen(true)} className="tc-ico relative">
            <CalendarClock className="h-5 w-5" />
            {scheduledCount > 0 && (
              <span className="absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-[var(--tm-ink)] px-1 text-[10px] font-bold text-[var(--tm-card)]">{scheduledCount}</span>
            )}
          </Button>
        )}
        <Button variant="ghost" size="sm" aria-label="Group info" onClick={onInfo} className="tc-ico xl:hidden">
          <Info className="h-5 w-5" />
        </Button>
        {onTogglePanel && (
          <Button variant="ghost" size="sm" aria-label={panelOpen ? 'Hide chat info' : 'Show chat info'} aria-pressed={panelOpen} title="Chat info and media" onClick={onTogglePanel} className="tc-ico max-xl:hidden!">
            <PanelRight className="h-5 w-5" />
          </Button>
        )}
      </header>

      <ConnectionBar />
      <PinnedBar group={group} onJump={(id) => void useChatStore.getState().jumpTo(group.id, id)} onToggle={togglePin} />

      <div ref={list} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto bg-[var(--tc-area)] px-3 py-4 sm:px-6">
        {thread?.loadingOlder && <p className="py-2 text-center text-[12px] text-[var(--tm-ink-muted)]">Loading older messages…</p>}
        {thread && !thread.hasMore && items.length > 0 && <p className="py-2 text-center text-[12px] text-[var(--tm-ink-muted)]">This is the start of the conversation</p>}
        {!thread?.loaded && (
          <div className="space-y-3 py-6" role="status" aria-label="Loading messages">
            <Skeleton className="h-10 w-2/5" rounded="lg" />
            <Skeleton className="ml-auto h-10 w-1/3" rounded="lg" />
            <Skeleton className="h-14 w-1/2" rounded="lg" />
          </div>
        )}
        {thread?.loaded && items.length === 0 && (
          <EmptyState className="my-6" title="No messages yet" description="Say hello 👋" />
        )}

        {items.map((m, i) => {
          const prev = items[i - 1];
          const newDay = !prev || !sameDay(prev.created_at, m.created_at);
          const showSender = newDay || prev.sender?.id !== m.sender?.id || prev.type === 'system';
          return (
            <React.Fragment key={m.id}>
              {newDay && (
                <div className="flex justify-center pb-1 pt-4">
                  <span className="rounded-full bg-[var(--tm-card)] px-3 py-1 text-[11px] font-medium text-[var(--tm-ink-muted)] shadow-soft-xs">{dayLabel(m.created_at)}</span>
                </div>
              )}
              {unreadFrom?.id === m.id && (
                <div id="unread-divider" className="flex items-center gap-3 pb-1 pt-4" role="separator" aria-label="Unread messages">
                  <span className="h-px flex-1 bg-[var(--tm-border-strong)]" />
                  <span className="rounded-full bg-[var(--tm-ink)] px-3 py-1 text-[11px] font-semibold text-[var(--tm-card)]">
                    {unreadFrom.count} unread {unreadFrom.count === 1 ? 'message' : 'messages'}
                  </span>
                  <span className="h-px flex-1 bg-[var(--tm-border-strong)]" />
                </div>
              )}
              {m.type === 'system' ? (
                <div id={`msg-${m.id}`} className="flex justify-center py-1.5">
                  <span className="max-w-[90%] rounded-full bg-[var(--tm-card)] px-3 py-1 text-center text-[11.5px] font-medium text-[var(--tm-ink-muted)] shadow-soft-xs">{m.text || m.body}</span>
                </div>
              ) : (
              <div className={`${showSender ? 'pt-3' : 'pt-1'} ${items.length > 50 ? 'tm-cv [--tm-cv-h:64px]' : ''}`}>
              <MessageBubble
                message={m}
                group={group}
                meId={me.id}
                showSender={showSender}
                onReply={setReplyTo}
                onReact={react}
                onForward={(msg) => setForwarding([msg])}
                onDelete={remove}
                onInfo={setInfo}
                onPin={togglePin}
                onJump={(id) => void useChatStore.getState().jumpTo(group.id, id)}
                onEdit={setEditing}
                onSelect={toggleSelect}
                selecting={selection.length > 0}
                selected={selection.includes(m.id)}
                onStar={star}
                starred={!!starred[m.id]}
                onCreateTask={isClient ? undefined : setTaskFrom}
                flash={flash === m.id}
                animate={items.length <= 50}
              />
              </div>
              )}
            </React.Fragment>
          );
        })}
        {typers.length > 0 && (
          <div className="flex items-end gap-2 pt-3">
            <div className="w-8 shrink-0" />
            <div className="tm-msg-in flex min-w-0 items-center rounded-[18px] rounded-bl-[6px] bg-[var(--tc-other-bg)] px-3.5 py-2.5">
              {direct ? (
                <span className="flex items-center gap-1 py-0.5" role="status" aria-label="Typing">
                  {[0, 1, 2].map((i) => (
                    <span key={i} className="h-1.5 w-1.5 animate-bounce rounded-full bg-[var(--tm-ink-muted)]" style={{ animationDelay: `${i * 150}ms` }} />
                  ))}
                </span>
              ) : (
                <TypingNow typers={typers} className="text-[12.5px]" />
              )}
            </div>
          </div>
        )}
        {thread?.loadingNewer && <p className="py-2 text-center text-[12px] text-[var(--tm-ink-muted)]">Loading newer messages…</p>}
      </div>

      {(away || thread?.hasNewer) && (
        <div className="relative">
          <button
            type="button"
            onClick={toBottom}
            aria-label={missed ? `Scroll to the latest, ${missed} new` : 'Scroll to the latest message'}
            className="absolute -top-14 right-4 z-10 grid h-10 w-10 place-items-center rounded-full bg-[var(--tm-card)] text-[var(--tm-ink)] shadow-soft-md ring-1 ring-[var(--tm-border)] hover:bg-[var(--tm-bg-sunken)]"
          >
            <ArrowDown className="h-5 w-5" />
            {missed > 0 && (
              <span className="absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full bg-[var(--tm-ink)] px-1 text-[10.5px] font-bold text-[var(--tm-card)]">{missed > 99 ? '99+' : missed}</span>
            )}
          </button>
        </div>
      )}

      {selection.length > 0 && (
        <SelectionBar
          count={selected.length}
          canForward={selected.every((m) => m.type !== 'approval' && m.type !== 'poll')}
          canDeleteForEveryone={selected.length > 0 && selected.every((m) => m.sender?.id === me.id && !m.deleted)}
          allStarred={selected.every((m) => !!starred[m.id])}
          onCancel={stopSelecting}
          onForward={() => setForwarding(selected)}
          onCopy={() => void copySelected()}
          onStar={() => void starSelected()}
          onDeleteForMe={() => void removeSelected('me')}
          onDeleteForEveryone={() => void removeSelected('everyone')}
        />
      )}
      <div className={selection.length > 0 ? 'hidden' : undefined}>
      <Composer
        key={group.id}
        group={group}
        meId={me.id}
        replyTo={replyTo}
        onCancelReply={() => setReplyTo(null)}
        onRequestApproval={isClient ? undefined : () => setRequesting(true)}
        onScheduled={refreshScheduled}
        canSchedule={!isClient}
      />
      </div>

      <ChatSearchModal
        isOpen={searching}
        onClose={() => setSearching(false)}
        group={group}
        onOpen={(_, messageId) => {
          setSearching(false);
          void useChatStore.getState().jumpTo(group.id, messageId);
        }}
      />
      <TaskFormModal isOpen={!!taskFrom} onClose={() => setTaskFrom(null)} prefill={taskFrom ? prefillFrom(taskFrom, group) : null} onSaved={() => setTaskFrom(null)} />
      <ScheduledModal group={scheduledOpen ? group : null} onClose={() => setScheduledOpen(false)} onChanged={refreshScheduled} />

      {requesting && <ApprovalRequestModal group={group} onClose={() => setRequesting(false)} />}

      <EditMessageModal key={editing?.id ?? 'none'} message={editing} onClose={() => setEditing(null)} />
      <ForwardModal messages={forwarding} onClose={() => setForwarding([])} onForwarded={stopSelecting} />
      <MessageInfoModal message={info ? (items.find((x) => x.id === info.id) ?? info) : null} group={group} onClose={() => setInfo(null)} />
    </div>
  );
};

