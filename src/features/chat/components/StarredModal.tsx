import React, { useCallback, useEffect, useState } from 'react';
import { Star } from 'lucide-react';
import { Modal } from '../../../components/ui/Modal';
import { Button } from '../../../components/ui/Button';
import { EmptyState } from '../../../components/ui/EmptyState';
import { SkeletonRows } from '../../../components/ui/Skeleton';
import { chatApi, type StarredItem } from '../../../services/http/chatApi';
import { useChatStore } from '../../../store/useChatStore';
import { toast } from '../../../store/useToastStore';
import { previewOf } from '../chatUtils';
import { useMessageUpdates } from '../useMessageUpdates';

const when = (iso: string) => new Date(iso).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

interface Props {
  isOpen: boolean;
  onClose: () => void;
  /** Only the starred messages of this chat (the chat info). Leave out for every chat. */
  groupId?: string;
  /** Clients: only these chats (the selected project's). */
  only?: Set<string>;
  /** Jump to the message in its chat. */
  onOpen: (groupId: string, messageId: string) => void;
}

/** Starred messages: the chat, who sent it and when. Clicking one opens it in its chat; the star can be removed here. */
export const StarredModal: React.FC<Props> = ({ isOpen, onClose, groupId, only, onOpen }) => {
  const [items, setItems] = useState<StarredItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setItems(null);
    chatApi
      .starredMessages()
      .then((rows) => (setItems(rows), setError(null)))
      .catch((e) => (setItems([]), setError(e instanceof Error ? e.message : 'Could not load starred messages')));
  }, []);
  useEffect(() => {
    if (isOpen) load();
  }, [isOpen, load]);

  useMessageUpdates((m) => setItems((cur) => cur && cur.flatMap((x) => (x.message.id !== m.id ? [x] : m.deleted ? [] : [{ ...x, message: m }]))));

  const unstar = async (item: StarredItem) => {
    useChatStore.getState().setStarred(item.message.id, false);
    setItems((cur) => cur?.filter((x) => x.message.id !== item.message.id) ?? cur);
    try {
      await chatApi.unstar(item.message.id);
    } catch (err) {
      useChatStore.getState().setStarred(item.message.id, true);
      toast.error(err instanceof Error ? err.message : 'Could not remove the star');
      load();
    }
  };

  const shown = items?.filter((x) => (!groupId || x.group_id === groupId) && (!only || only.has(x.group_id))) ?? null;

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Starred messages" maxWidth="lg">
      {error && <div className="tm-error mb-3 px-4 py-3 text-xs font-semibold">{error}</div>}
      {shown === null ? (
        <SkeletonRows count={4} />
      ) : shown.length === 0 ? (
        <EmptyState size="compact" icon={<Star className="h-6 w-6" />} title="No starred messages" description="Star a message from its menu to keep it here." />
      ) : (
        <ul className="max-h-[60vh] divide-y divide-[var(--tm-border)] overflow-y-auto rounded-[var(--tm-radius-md)] border border-[var(--tm-border)]">
          {shown.map((x) => (
            <li key={x.message.id} className="flex items-start gap-2 px-3.5 py-3 hover:bg-[var(--tm-card-muted)]">
              <button type="button" onClick={() => onOpen(x.group_id, x.message.id)} className="min-w-0 flex-1 text-left" aria-label={`Open the message in ${x.group_name}`}>
                <span className="flex items-baseline justify-between gap-2 text-[12px] text-[var(--tm-ink-muted)]">
                  <span className="truncate font-semibold text-[var(--tm-ink-soft)]">
                    {x.group_name} · {x.message.sender?.name ?? 'Former member'}
                  </span>
                  <span className="shrink-0 tabular-nums">{when(x.message.created_at)}</span>
                </span>
                <span className="mt-0.5 line-clamp-3 block text-[13.5px] text-[var(--tm-ink)]">{previewOf(x.message)}</span>
              </button>
              <Button size="sm" variant="ghost" aria-label="Remove the star" title="Remove the star" onClick={() => void unstar(x)}>
                <Star className="h-4 w-4" fill="currentColor" />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
};
