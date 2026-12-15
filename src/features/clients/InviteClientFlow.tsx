import React, { useEffect, useState } from 'react';
import { projectApi } from '../../services/http/projectApi';
import type { ClientInviteLink } from '../../services/http/clientsApi';
import { InviteLinkModal } from './InviteLinkModal';
import { InviteModal } from './ProjectClientsTab';

/** "Invite client" from the Team or Clients page: pick the project, then the same invite and link steps as a project's Clients tab. */
export const InviteClientFlow: React.FC<{ isOpen: boolean; onClose: () => void; onDone?: () => void }> = ({ isOpen, onClose, onDone }) => {
  const [projects, setProjects] = useState<{ id: string; name: string }[]>([]);
  const [link, setLink] = useState<ClientInviteLink | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    projectApi
      .list()
      .then((r) => setProjects(r.map((p) => ({ id: p.id, name: p.name }))))
      .catch(() => setProjects([]));
  }, [isOpen]);

  return (
    <>
      <InviteModal
        projects={projects}
        isOpen={isOpen}
        onClose={onClose}
        onInvited={(made) => {
          onClose();
          setLink(made);
          onDone?.();
        }}
      />
      <InviteLinkModal link={link} onClose={() => setLink(null)} />
    </>
  );
};
