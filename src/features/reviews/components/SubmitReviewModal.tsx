import React, { useEffect, useRef, useState } from 'react';
import { Modal } from '../../../components/ui/Modal';
import { Button } from '../../../components/ui/Button';
import { Textarea } from '../../../components/ui/Input';
import { Select } from '../../../components/ui/Select';
import { useConfirm } from '../../../hooks/useConfirm';
import { useFieldErrors } from '../../../hooks/useFieldErrors';
import type { UserBrief } from '../../../services/http/projectApi';
import { assetApi, type ApiTask, type Asset } from '../../../services/http/taskApi';
import { reviewApi } from '../../../services/http/reviewApi';
import { AssetPicker } from '../../tasks/components/AssetPicker';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  task: ApiTask;
  onSubmitted: () => void;
}

/** Hand a task in for review: a note, optional files, and which head should approve it. */
export const SubmitReviewModal: React.FC<Props> = ({ isOpen, onClose, task, onSubmitted }) => {
  const confirm = useConfirm();
  const f = useFieldErrors<'note' | 'approver'>();
  const [approvers, setApprovers] = useState<UserBrief[]>([]);
  const [approverId, setApproverId] = useState('');
  const [canComplete, setCanComplete] = useState(false);
  const [choice, setChoice] = useState<'done' | 'review'>('review');
  const [note, setNote] = useState('');
  const [files, setFiles] = useState<Asset[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // Files uploaded while the form is open, so abandoned ones can be removed.
  const uploaded = useRef<Set<string>>(new Set());
  const sent = useRef(false);

  useEffect(() => {
    if (!isOpen) return;
    sent.current = false;
    uploaded.current = new Set();
    setNote('');
    setFiles([]);
    setError(null);
    setApprovers([]);
    setApproverId('');
    setCanComplete(false);
    setChoice('review');
    setLoading(true);
    reviewApi
      .submitOptions(task.id)
      .then(({ approvers: list, can_complete }) => {
        setApprovers(list);
        setApproverId(list[0]?.id ?? '');
        setCanComplete(can_complete);
        setChoice(can_complete ? 'done' : 'review');
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [isOpen, task.id]);

  const changeFiles = (next: Asset[]) => {
    files
      .filter((a) => uploaded.current.has(a.id) && !next.some((n) => n.id === a.id))
      .forEach((a) => assetApi.remove(a.id).catch(() => { }));
    setFiles(next);
  };

  const close = () => {
    if (!sent.current) uploaded.current.forEach((id) => assetApi.remove(id).catch(() => { }));
    onClose();
  };

  // Heads and admins may skip review; with no other head to pick, that is their only option.
  const markDone = canComplete && (choice === 'done' || approvers.length === 0);
  const showPicker = !markDone;
  const noApprover = !loading && !canComplete && approvers.length === 0;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const problems: Parameters<typeof f.fail>[0] = {};
    if (!note.trim()) problems.note = 'Write a short note about what you did';
    if (!markDone && !approverId) problems.approver = 'Pick who should review it';
    if (Object.keys(problems).length > 0) return f.fail(problems);
    f.reset();
    setError(null);

    const approver = approvers.find((a) => a.id === approverId);
    const ok = await confirm(
      markDone
        ? {
            title: `Mark “${task.title}” as done?`,
            message: 'It goes straight to Done with no review. Your timer stops.',
            confirmLabel: 'Mark as done', send: true,
            action: async () => {
              await reviewApi.submit(task.id, { note: note.trim(), mode: 'done', file_ids: files.map((f) => f.id) });
            },
            successTitle: 'Marked as done'
          }
        : {
            title: `Submit “${task.title}” for review?`,
            message: `${approver?.name ?? 'The approver'} is notified. Your timer stops and progress is locked until they decide.`,
            confirmLabel: 'Submit', send: true,
            action: async () => {
              await reviewApi.submit(task.id, { note: note.trim(), mode: 'review', approver_id: approverId, file_ids: files.map((f) => f.id) });
            },
            successTitle: 'Submitted for review'
          }
    );
    if (ok) {
      sent.current = true;
      onSubmitted();
      onClose();
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={close} title={markDone ? 'Mark as done' : 'Submit for review'} maxWidth="xl">
      <form noValidate onSubmit={submit} className="space-y-4">
        {error && (
          <div className="tm-error px-4 py-3 text-xs font-semibold">{error}</div>
        )}

        <Textarea
          label="Note"
          rows={4}
          placeholder="What did you do, and what should the reviewer look at?"
          value={note}
          data-field="note"
          error={f.errors.note}
          onChange={(e) => {
            setNote(e.target.value);
            f.clear('note');
          }}
        />

        {canComplete && approvers.length > 0 && (
          <fieldset className="space-y-2">
            {([
              ['done', 'Mark as done (no review)'],
              ['review', 'Send for review']
            ] as const).map(([value, label]) => (
              <label key={value} className="flex cursor-pointer items-center gap-2 text-[13px] font-semibold text-[var(--tm-ink)]">
                <input type="radio" name="submit-choice" checked={choice === value} onChange={() => setChoice(value)} />
                {label}
              </label>
            ))}
          </fieldset>
        )}

        {showPicker && <Select
          label="Approver"
          value={approverId}
          data-field="approver"
          error={f.errors.approver}
          onChange={(e) => {
            setApproverId(e.target.value);
            f.clear('approver');
          }}
          disabled={loading || approvers.length === 0}
          helperText={
            noApprover
              ? 'This subfolder has no head to review your work. Ask an admin to add one.'
              : 'Only heads of this subfolder can approve.'
          }
          options={
            approvers.length
              ? approvers.map((a) => ({ value: a.id, label: a.name }))
              : [{ value: '', label: loading ? 'Loading…' : 'No approver available' }]
          }
        />}

        {noApprover && (
          <div className="tm-error px-4 py-3 text-xs font-semibold">
            This subfolder has no head, so there is nobody to review this task. Ask an admin to assign a head.
          </div>
        )}

        <AssetPicker
          value={files}
          onChange={changeFiles}
          onUploaded={(ids) => ids.forEach((id) => uploaded.current.add(id))}
        />

        <div className="flex justify-end gap-3 border-t border-[var(--tm-border)] pt-5">
          <Button variant="outline" type="button" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" disabled={loading || (!markDone && approvers.length === 0)}>
            {markDone ? 'Mark as done' : 'Submit for review'}
          </Button>
        </div>
      </form>
    </Modal>
  );
};
