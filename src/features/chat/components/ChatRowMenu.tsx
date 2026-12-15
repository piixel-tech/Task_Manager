import React, { useCallback, useRef, useState } from 'react';
import { FloatingMenu } from '../../../components/ui/FloatingMenu';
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

/**
 * The "…" on a chat row: pin, archive, and mark as read or unread. It opens below the dots, or above them when there is no room
 * below (see FloatingMenu).
 */
export const ChatRowMenu: React.FC<Props> = ({ group, onPin, onArchive, onToggleUnread, onOpenChange }) => {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);

  const setOpenAndTell = useCallback(
    (next: boolean) => {
      setOpen(next);
      onOpenChange?.(next);
    },
    [onOpenChange]
  );

  const run = (fn: () => void) => () => {
    setOpenAndTell(false);
    fn();
  };
  const unread = group.unread_count > 0 || !!group.marked_unread;

  return (
    <div className="absolute right-2 top-1.5 max-lg:top-1/2 max-lg:-translate-y-1/2">
      <button
        ref={button}
        type="button"
        aria-label="Chat options"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpenAndTell(!open)}
        className={`relative grid h-6 !min-h-0 w-6 !min-w-0 place-items-center rounded-full after:absolute after:-inset-2.5 after:content-[''] max-lg:h-7 max-lg:w-7 bg-[var(--tm-card)] text-[var(--tm-ink-muted)] shadow-soft-xs hover:text-[var(--tm-ink)] focus:opacity-100 group-hover/row:opacity-100 ${open ? 'opacity-100' : 'opacity-0 max-lg:opacity-100'}`}
      >
        <MoreHorizontal className="h-4 w-4" />
      </button>
      <FloatingMenu open={open} onClose={() => setOpenAndTell(false)} anchor={button} width={208}>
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
      </FloatingMenu>
    </div>
  );
};
