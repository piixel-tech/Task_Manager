import React, { useEffect, useState } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { useChatStore } from '../../../store/useChatStore';
import { useClientProjectStore, useSelectedClientProject } from '../../../store/useClientProjectStore';
import { ChatWorkspace } from '../../chat/components/ChatWorkspace';
import { ClientNewChatModal } from '../components/ClientNewChatModal';

/**
 * The client's conversations for the project the switcher shows. They can't start groups or add people: they join a group through an
 * invite link, and can message someone on the project team one to one.
 */
export const ClientChatsPage: React.FC = () => {
  const project = useSelectedClientProject();
  const groups = useChatStore((s) => s.groups);
  const [params] = useSearchParams();
  const wanted = params.get('group');
  const [creating, setCreating] = useState(false);

  // A link to a chat of another project (a notification, a mention) moves the switcher there.
  useEffect(() => {
    const target = groups.find((g) => g.id === wanted);
    const { projects, selectedId, select } = useClientProjectStore.getState();
    if (!target?.project_ids?.length || target.project_ids.includes(selectedId)) return;
    const owner = projects?.find((p) => target.project_ids!.includes(p.id));
    if (owner) select(owner.id);
  }, [wanted, groups]);

  return (
    <>
      <div className="mb-3">
        <h1 className="text-[20px] font-extrabold tracking-[-0.01em] text-[var(--tm-ink)]">Chats</h1>
        <p data-hint className="mt-0.5 text-[13px] text-[var(--tm-ink-muted)]">Talk with the team on your project.</p>
      </div>
      <ChatWorkspace canCreate={false} projectId={project?.id} onMessage={project ? () => setCreating(true) : undefined} />
      <ClientNewChatModal
        isOpen={creating}
        project={project}
        onClose={() => setCreating(false)}
        onOpened={(g) => {
          useChatStore.getState().upsertGroup(g);
          useChatStore.getState().setActive(g.id);
        }}
      />
    </>
  );
};

/** Old links (notifications, invites) point at /client/portal?group=…: send them to the right section. */
export const PortalEntry: React.FC = () => {
  const [params] = useSearchParams();
  const group = params.get('group');
  return <Navigate to={group ? `/client/chats?group=${group}` : '/client/home'} replace />;
};
