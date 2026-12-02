import React, { useState } from 'react';
import { RotateCcw, Undo2 } from 'lucide-react';
import { Modal } from '../../../components/ui/Modal';
import { Button } from '../../../components/ui/Button';
import { Textarea } from '../../../components/ui/Input';
import { useConfirm } from '../../../hooks/useConfirm';
import { reviewApi, type Review } from '../../../services/http/reviewApi';

/**
 * On a decided review: "Send for re-work" (approved work goes back to In progress, with a reason the assignee is told) and, once it
 * has been sent back, "Change back to Approved" until the assignee submits again. Only the reviewer gets them: the server says so
 * through `can_rework` / `can_undo_rework`.
 */
export const ReworkActions: React.FC<{ review: Review; onDone: () => void }> = ({ review: r, onDone }) => {
  const confirm = useConfirm();
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  if (!r.can_rework && !r.can_undo_rework) return null;
  const who = r.submitted_by?.name ?? 'The assignee';

  const close = () => {
    setAsking(false);
    setReason('');
    setError(null);
  };

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) return setError('Say why it needs re-work');
    setError(null);
    const ok = await confirm({
      title: `Send “${r.task_title}” for re-work?`,
      message: `It goes back to In progress and ${who} is told why. The approval stays in the history.`,
      confirmLabel: 'Send for re-work',
      danger: true,
      action: async () => {
        await reviewApi.rework(r.id, reason.trim());
      },
      successTitle: 'Sent for re-work'
    });
    if (ok) {
      close();
      onDone();
    }
  };

  const undo = async () => {
    const ok = await confirm({
      title: `Change “${r.task_title}” back to Approved?`,
      message: `${who} has not submitted again, so it returns to Approved and ${who} is told.`,
      confirmLabel: 'Change back to Approved',
      action: async () => {
        await reviewApi.undoRework(r.id);
      },
      successTitle: 'Approved again'
    });
    if (ok) onDone();
  };

  return (
    <>
      {r.can_rework && (
        <Button size="sm" variant="outline" onClick={() => setAsking(true)} leftIcon={<RotateCcw className="h-4 w-4" />}>
          Send for re-work
        </Button>
      )}
      {r.can_undo_rework && (
        <Button size="sm" variant="outline" onClick={undo} leftIcon={<Undo2 className="h-4 w-4" />}>
          Change back to Approved
        </Button>
      )}
      <Modal isOpen={asking} onClose={close} title="Send for re-work" description={`${who} gets this task back In progress, with your reason.`} maxWidth="lg">
        <form noValidate onSubmit={send} className="space-y-4">
          {error && <div className="tm-error px-4 py-3 text-xs font-semibold">{error}</div>}
          <Textarea id="rework-reason" label="Reason (required)" rows={4} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={2000} placeholder="What needs to be redone?" autoFocus />
          <div className="flex justify-end gap-3 border-t border-[var(--tm-border)] pt-5">
            <Button variant="outline" type="button" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" variant="danger">
              Send for re-work
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
};
