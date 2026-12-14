import React, { useEffect, useState } from 'react';
import { Button } from '../../../components/ui/Button';
import { Modal } from '../../../components/ui/Modal';
import { Textarea } from '../../../components/ui/Input';
import { useConfirm } from '../../../hooks/useConfirm';
import { useFieldErrors } from '../../../hooks/useFieldErrors';
import { reviewApi, type ClientChoice, type Review } from '../../../services/http/reviewApi';
import { ClientTargets } from './ClientTargets';

interface Props {
  review: Pick<Review, 'id' | 'task_id' | 'task_title'>;
  onClose: () => void;
  onDone: () => void;
}

/** The head's "Approve and send to client": pick who to ask. */
export const SendToClientModal: React.FC<Props> = ({ review, onClose, onDone }) => {
  const confirm = useConfirm();
  const f = useFieldErrors<'clients'>();
  const [clients, setClients] = useState<ClientChoice[] | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [comments, setComments] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let wanted = true;
    // The same clients as the submit dialog; a resubmission starts from who was asked before.
    Promise.all([reviewApi.submitOptions(review.task_id), reviewApi.rounds(review.task_id)])
      .then(([options, rounds]) => {
        if (!wanted) return;
        const list = options.clients ?? [];
        const before = [...rounds].reverse().find((r) => r.id !== review.id && r.approvers?.some((a) => a.type === 'client'));
        const asked = before?.approvers?.filter((a) => a.type === 'client').map((a) => a.user?.id) ?? [];
        const again = list.filter((c) => asked.includes(c.id)).map((c) => c.id);
        setClients(list);
        setPicked(again.length ? again : list.map((c) => c.id));
      })
      .catch((e: Error) => wanted && setError(e.message));
    return () => {
      wanted = false;
    };
  }, [review.id, review.task_id]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (picked.length === 0) return f.fail({ clients: 'Pick at least one client' });
    f.reset();
    const ok = await confirm({
      title: `Approve “${review.task_title}” and send it to the client?`,
      message: 'You approve it now. It is complete once the client approves too.',
      confirmLabel: 'Approve and send',
      send: true,
      action: async () => {
        await reviewApi.approveAndSend(review.id, { client_ids: picked, comments: comments.trim() || undefined });
      },
      successTitle: 'Sent to the client'
    });
    if (ok) {
      onDone();
      onClose();
    }
  };

  return (
    <Modal isOpen onClose={onClose} title="Approve and send to client" maxWidth="lg">
      <form noValidate onSubmit={submit} className="space-y-4">
        {error && <div className="tm-error px-4 py-3 text-xs font-semibold">{error}</div>}
        {clients ? (
          <ClientTargets
            clients={clients}
            picked={picked}
            onPicked={(ids) => {
              setPicked(ids);
              f.clear('clients');
            }}
            error={f.errors.clients}
          />
        ) : (
          !error && <p className="text-[13px] text-[var(--tm-ink-muted)]">Loading…</p>
        )}
        <Textarea label="Your note (optional, the client does not see it)" rows={3} maxLength={2000} value={comments} onChange={(e) => setComments(e.target.value)} />
        <div className="flex justify-end gap-3 border-t border-[var(--tm-border)] pt-5">
          <Button variant="outline" type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={!clients?.length}>
            Approve and send
          </Button>
        </div>
      </form>
    </Modal>
  );
};
