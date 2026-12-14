import { createPortal } from 'react-dom';
import { useIsPhone } from '../../../hooks/useBreakpoint';
import { useKeyboardViewport } from '../../../hooks/useKeyboardViewport';
import React, { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { MessageCircleMore, PanelLeftOpen } from 'lucide-react';
import { ChatInfoPanel } from './ChatInfoPanel';
import { EmptyState } from '../../../components/ui/EmptyState';
import { useAuthStore } from '../../../store/authStore';
import { useChatStore } from '../../../store/useChatStore';
import { Conversation } from './Conversation';
import { ChatSearchModal } from './ChatSearchModal';
import { GroupInfoModal } from './GroupInfoModal';
import { GroupList } from './GroupList';
import { NewGroupModal } from './NewGroupModal';
import { StarredModal } from './StarredModal';
import { MiniPlayer } from './MiniPlayer';
import { inProject } from '../chatUtils';

/**
 * Group list on the left, the open conversation on the right (one at a time on a phone).
 * Used by the team's chat page and by the client portal; clients can't start groups.
 */
export const ChatWorkspace: React.FC<{
  canCreate: boolean;
  heightClass?: string;
  /** Clients: list only this project's chats. */
  projectId?: string;
  /** Clients: start a one-to-one chat. */
  onMessage?: () => void;
}> = ({
  canCreate,
  projectId,
  onMessage,
  heightClass = 'h-[calc(100dvh-10.5rem)]'
}) => {
  const phone = useIsPhone();
  const vp = useKeyboardViewport(phone);
  const me = useAuthStore((s) => s.user)!;
  const groups = useChatStore((s) => s.groups);
  const loaded = useChatStore((s) => s.groupsLoaded);
  const activeId = useChatStore((s) => s.activeId);
  const setActive = useChatStore((s) => s.setActive);
  const markRead = useChatStore((s) => s.markRead);
  const [params, setParams] = useSearchParams();
  const [creating, setCreating] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  // The info panel starts closed, on every conversation, and opens only from the info button in the header.
  const [panelOpen, setPanelOpen] = useState(false);
  // The chat list can be folded away on a desktop (remembered per person); a phone always shows it as before.
  const listKey = `tm-chat-list-collapsed:${me.id}`;
  const [listCollapsed, setListCollapsed] = useState(() => {
    try {
      return localStorage.getItem(listKey) === '1';
    } catch {
      return false;
    }
  });
  const toggleList = () =>
    setListCollapsed((c) => {
      try {
        localStorage.setItem(listKey, c ? '0' : '1');
      } catch {
        /* a convenience only */
      }
      return !c;
    });
  const [search, setSearch] = useState<null | 'all' | 'mentions'>(null);
  const [starred, setStarred] = useState<null | { groupId?: string }>(null);

  const active = groups.find((g) => g.id === activeId) ?? null;
  const listed = projectId ? groups.filter((g) => inProject(g, projectId)) : groups;
  const only = projectId ? new Set(listed.map((g) => g.id)) : undefined;
  const wanted = params.get('group');

  // Open the group named in the link (from a notification or an invite), once we know it exists.
  useEffect(() => {
    if (wanted && groups.some((g) => g.id === wanted)) setActive(wanted);
  }, [wanted, groups, setActive]);

  // A link to one message (a mention notification): open its group, then scroll to it.
  const wantedMessage = params.get('message');
  useEffect(() => {
    if (!wantedMessage || !wanted || activeId !== wanted) return;
    void useChatStore.getState().jumpTo(wanted, wantedMessage).then(() => {
      setParams({ group: wanted }, { replace: true });
    });
  }, [wantedMessage, wanted, activeId, setParams]);

  useEffect(() => setPanelOpen(false), [activeId]); // a different conversation starts with the panel closed

  // Switching project closes a conversation that belongs to another one.
  const shownProject = useRef(projectId);
  useEffect(() => {
    const before = shownProject.current;
    shownProject.current = projectId;
    if (!before || before === projectId) return;
    const { activeId: open, groups: all } = useChatStore.getState();
    const g = all.find((x) => x.id === open);
    if (g && !inProject(g, projectId)) {
      setActive(null);
      setParams({}, { replace: true });
    }
  }, [projectId, setActive, setParams]);

  // Leaving the page closes the conversation, so new messages count as unread again.
  useEffect(() => () => setActive(null), [setActive]);

  // Coming back to this tab while a conversation is open counts as reading it.
  useEffect(() => {
    const onVisible = () => {
      const id = useChatStore.getState().activeId;
      if (document.visibilityState === 'visible' && id) void markRead(id);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [markRead]);

  const select = (id: string | null) => {
    setActive(id);
    setParams(id ? { group: id } : {}, { replace: true });
  };

  const openNote = (groupId: string, messageId: string) => {
    select(groupId);
    void useChatStore.getState().jumpTo(groupId, messageId);
  };

  return (
    <>
      {!(phone && active) && <MiniPlayer onOpenChat={openNote} />}
      <div
        className={`flex ${heightClass} min-h-[440px] gap-4`}
      >
        {listCollapsed && (
          <button
            type="button"
            onClick={toggleList}
            aria-label="Show chat list"
            title="Show chat list"
            className="tc-glass hidden w-12 shrink-0 items-start justify-center rounded-[24px] pt-3 text-[var(--tm-ink-soft)] transition-colors hover:text-[var(--tm-ink)] lg:flex"
          >
            <span className="grid h-9 w-9 place-items-center rounded-full hover:bg-[var(--tm-bg-sunken)]">
              <PanelLeftOpen className="h-5 w-5" />
            </span>
          </button>
        )}
        <aside className={`${listCollapsed ? (active ? 'hidden' : 'block lg:hidden') : active ? 'hidden lg:block' : 'block'} w-full shrink-0 tc-glass overflow-hidden rounded-[24px] p-3 lg:w-[340px]`}>
          <GroupList groups={listed} loaded={loaded} activeId={activeId} meId={me.id} onSelect={select} onNew={canCreate ? () => setCreating(true) : onMessage} newKind={canCreate ? 'group' : 'message'} onCollapse={toggleList}
            onSearch={() => setSearch('all')}
            onMentions={() => setSearch('mentions')}
            onStarred={() => setStarred({})}
          />
        </aside>

        {phone && active ? (
          createPortal(
            <div
              className="fixed inset-x-0 top-0 z-[60] flex flex-col overflow-hidden bg-[var(--tc-area)]"
              style={{ height: vp ? vp.height : '100dvh', transform: vp ? `translateY(${vp.top}px)` : undefined }}
            >
              {/* The page behind a full-screen chat is hidden, so a playing voice note gets its bar here too. */}
              <div className="px-2 pt-2 empty:hidden">
                <MiniPlayer onOpenChat={openNote} />
              </div>
              <div className="min-h-0 flex-1">
                <Conversation group={active} onBack={() => select(null)} onInfo={() => setShowInfo(true)} panelOpen={panelOpen} onTogglePanel={() => setPanelOpen((o) => !o)} />
              </div>
            </div>,
            document.body
          )
        ) : null}
        <section className={`${active ? (phone ? 'hidden' : 'block') : 'hidden lg:flex'} tc-glass min-w-0 flex-1 overflow-hidden rounded-[24px] lg:items-center lg:justify-center`}>
          {active ? (
            phone ? null : <Conversation group={active} onBack={() => select(null)} onInfo={() => setShowInfo(true)} panelOpen={panelOpen} onTogglePanel={() => setPanelOpen((o) => !o)} />
          ) : (
            <EmptyState
              icon={<MessageCircleMore className="h-6 w-6 text-[var(--tm-ink-soft)]" />}
              title="Pick a conversation"
              description={canCreate ? 'Choose a group on the left, or start a new one.' : 'Choose a conversation on the left.'}
              actionLabel={canCreate ? 'New group' : onMessage ? 'New message' : undefined}
              onAction={canCreate ? () => setCreating(true) : onMessage}
            />
          )}
        </section>

        {active && (
          <aside
            aria-hidden={!panelOpen}
            inert={!panelOpen}
            className={`tc-glass hidden shrink-0 overflow-hidden rounded-[24px] transition-[width,margin,opacity] duration-300 ease-out motion-reduce:transition-none xl:block ${
              panelOpen ? 'w-[320px] opacity-100' : '-ml-4 w-0 border-0 opacity-0'
            }`}
          >
            <div className="h-full w-[320px]">
              <ChatInfoPanel group={active} meId={me.id} onClose={() => setPanelOpen(false)} onManage={() => setShowInfo(true)} onOpenStarred={() => setStarred({ groupId: active.id })} />
            </div>
          </aside>
        )}
      </div>

      {canCreate && (
        <NewGroupModal
          isOpen={creating}
          onClose={() => setCreating(false)}
          onCreated={(g) => {
            useChatStore.getState().upsertGroup(g);
            select(g.id);
          }}
        />
      )}
      <GroupInfoModal group={showInfo ? active : null} onClose={() => setShowInfo(false)} />
      <StarredModal
        only={only}
        isOpen={starred !== null}
        groupId={starred?.groupId}
        onClose={() => setStarred(null)}
        onOpen={(groupId, messageId) => {
          setStarred(null);
          select(groupId);
          void useChatStore.getState().jumpTo(groupId, messageId);
        }}
      />
      <ChatSearchModal
        only={only}
        isOpen={search !== null}
        mentionsOnly={search === 'mentions'}
        onClose={() => setSearch(null)}
        onOpen={(groupId, messageId) => {
          setSearch(null);
          select(groupId);
          void useChatStore.getState().jumpTo(groupId, messageId);
        }}
      />
    </>
  );
};
