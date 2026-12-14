import { useCallback, useEffect, useState } from 'react';
import { socket } from '../../services/socket';
import { APPROVALS_CHANGED, clientWorkApi, type ClientApproval } from '../../services/http/clientWorkApi';
import { useClientProjectStore } from '../../store/useClientProjectStore';

/** The approvals still waiting for this client in the project they are looking at, kept fresh by live events. */
export function usePendingApprovals(): { items: ClientApproval[]; reload: () => void } {
  const projectId = useClientProjectStore((s) => s.selectedId);
  const [items, setItems] = useState<ClientApproval[]>([]);

  const reload = useCallback(() => {
    clientWorkApi
      .approvals(projectId)
      .then((list) => setItems(list.filter((i) => i.status === 'pending')))
      .catch(() => {});
  }, [projectId]);

  useEffect(() => {
    reload();
    const offs = ['notification', 'chat:message', 'chat:message_update', 'chat:group', 'socket:reconnected'].map((e) => socket.on(e, reload));
    window.addEventListener(APPROVALS_CHANGED, reload);
    return () => {
      offs.forEach((off) => off());
      window.removeEventListener(APPROVALS_CHANGED, reload);
    };
  }, [reload]);

  return { items, reload };
}
