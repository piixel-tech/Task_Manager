import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Archive, ArchiveRestore, MailOpen, MailWarning, MoreHorizontal, Pin, PinOff } from 'lucide-react';
import type { ChatGroup } from '../../../services/http/chatApi';

interface Props {
  group: ChatGroup;
  onPin: () => void;
  onArchive: () => void;
  onToggleUnread: () => void;
  /** The menu opened or closed: the row keeps its time hidden while it is open. */
  onOpenChange?: (open: boolean) => void;
}

const item = 'flex w-full items-center gap-2.5 rounded-full px-3 py-2 text-left text-[13px] font-semibold text-[var(--tm-ink)] hover:bg-[var(--tm-bg-sunken)]';
const MENU_W = 208; // w-52
const GAP = 6;
const EDGE = 8;

/**
 * The "…" on a chat row: pin, archive, and mark as read or unread. The menu is drawn in a portal on top of the page, so the
 * next row and the list's own edges never cut it off; it opens below the dots, or above them when there is no room below.
 */
export const ChatRowMenu: React.FC<Props> = ({ group, onPin, onArchive, onToggleUnread, onOpenChange }) => {
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<{ left: number; top?: number; bottom?: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  const setOpenAndTell = useCallback(
    (next: boolean) => {
      setOpen(next);
      onOpenChange?.(next);
    },
    [onOpenChange]
  );

  // Placed from the dots' position on screen: below them, or above when the space below is too small for the menu.
  useLayoutEffect(() => {
    if (!open) return setPlace(null);
    const r = button.current?.getBoundingClientRect();
    if (!r) return;
    const height = menu.current?.offsetHeight || 150;
    const below = window.innerHeight - r.bottom - GAP - EDGE;
    const above = r.top - GAP - EDGE;
    const left = Math.max(EDGE, Math.min(r.right - MENU_W, window.innerWidth - MENU_W - EDGE));
    setPlace(below >= height || below >= above ? { left, top: r.bottom + GAP } : { left, bottom: window.innerHeight - r.top + GAP });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpenAndTell(false);
    const away = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!button.current?.contains(t) && !menu.current?.contains(t)) close();
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && close();
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true); // the list moved under the menu
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', esc);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [open, setOpenAndTell]);

  const run = (fn: () => void) => () => {
    setOpenAndTell(false);
    fn();
  };
  const unread = group.unread_count > 0 || !!group.marked_unread;

  return (
    <div className="absolute right-2 top-1.5">
      <button
        ref={button}
        type="button"
        aria-label="Chat options"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpenAndTell(!open)}
        className={`grid h-6 w-6 place-items-center rounded-full bg-[var(--tm-card)] text-[var(--tm-ink-muted)] shadow-soft-xs hover:text-[var(--tm-ink)] focus:opacity-100 group-hover/row:opacity-100 ${open ? 'opacity-100' : 'opacity-0 max-lg:opacity-100'}`}
      >
        <MoreHorizontal className="h-4 w-4" />
      </button>
      {open &&
        createPortal(
          <div
            ref={menu}
            role="menu"
            style={{ left: place?.left ?? -9999, top: place?.top, bottom: place?.bottom, width: MENU_W }}
            className="glass-strong fixed z-[200] rounded-[var(--tm-radius-md)] p-1.5"
          >
            {!group.archived && (
              <button type="button" role="menuitem" className={item} onClick={run(onPin)}>
                {group.pinned ? <PinOff className="h-4 w-4" /> : <Pin className="h-4 w-4" />} {group.pinned ? 'Unpin chat' : 'Pin chat'}
              </button>
            )}
            <button type="button" role="menuitem" className={item} onClick={run(onArchive)}>
              {group.archived ? <ArchiveRestore className="h-4 w-4" /> : <Archive className="h-4 w-4" />} {group.archived ? 'Unarchive' : 'Archive'}
            </button>
            <button type="button" role="menuitem" className={item} onClick={run(onToggleUnread)}>
              {unread ? <MailOpen className="h-4 w-4" /> : <MailWarning className="h-4 w-4" />} {unread ? 'Mark as read' : 'Mark as unread'}
            </button>
          </div>,
          document.body
        )}
    </div>
  );
};
