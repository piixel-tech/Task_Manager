import React, { useState } from 'react';
import { Avatar } from '../../../components/ui/Avatar';
import { HeadBadge } from '../../../components/ui/HeadBadge';
import { Modal } from '../../../components/ui/Modal';
import { chatApi, type ChatGroup } from '../../../services/http/chatApi';
import type { PortalProject } from '../../../services/http/portalApi';
import { toast } from '../../../store/useToastStore';

/** A client starts a one-to-one chat with someone on their project's team. */
export const ClientNewChatModal: React.FC<{ isOpen: boolean; project: PortalProject | null; onClose: () => void; onOpened: (g: ChatGroup) => void }> = ({
  isOpen,
  project,
  onClose,
  onOpened
}) => {
  const [busy, setBusy] = useState(false);
  const open = async (userId: string) => {
    setBusy(true);
    try {
      onOpened(await chatApi.openDirect(userId));
      onClose();
    } catch (err) {
      toast.error('Could not open the chat', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="New message" description={project ? `Someone on the ${project.name} team.` : undefined}>
      {!project || project.team.length === 0 ? (
        <p className="text-[13px] text-[var(--tm-ink-muted)]">Nobody is on this project's team yet.</p>
      ) : (
        <ul className="space-y-1">
          {project.team.map(({ user, is_head }) => (
            <li key={user.id}>
              <button
                type="button"
                disabled={busy}
                onClick={() => void open(user.id)}
                className="flex w-full items-center gap-3 rounded-full px-3 py-2 text-left hover:bg-[var(--tm-bg-sunken)] disabled:opacity-60"
              >
                <Avatar name={user.name} src={user.avatar_url ?? undefined} size="sm" />
                <span className="min-w-0 flex-1 truncate text-[13.5px] font-semibold text-[var(--tm-ink)]">{user.name}</span>
                {is_head && <HeadBadge />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
};
