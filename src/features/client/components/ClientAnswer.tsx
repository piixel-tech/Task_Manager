import React, { useRef, useState } from 'react';
import { Check, Paperclip, X } from 'lucide-react';
import { Button } from '../../../components/ui/Button';
import { Textarea } from '../../../components/ui/Input';
import { Modal } from '../../../components/ui/Modal';
import { useConfirm } from '../../../hooks/useConfirm';
import { useFieldErrors } from '../../../hooks/useFieldErrors';
import { chatApi } from '../../../services/http/chatApi';
import { clientWorkApi, type ClientApproval } from '../../../services/http/clientWorkApi';
import { assetApi, type Asset } from '../../../services/http/taskApi';
import { isJobCancelled } from '../../../services/jobs';
import { toast } from '../../../store/useToastStore';
import { reworkLabel } from '../format';

/** Approve (just a confirmation) or send for rework (reason required, files if wanted). Chat questions keep their own button words. */
export const ClientAnswer: React.FC<{ item: ClientApproval; onAnswered: () => void }> = ({ item, onAnswered }) => {
  const confirm = useConfirm();
  const f = useFieldErrors<'reason'>();
  const [asking, setAsking] = useState(false); // the rework reason form
  const [text, setText] = useState('');
  const [files, setFiles] = useState<Asset[]>([]);
  const [uploading, setUploading] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const isTask = item.kind === 'task';
  const yes = item.chat?.approve_label ?? 'Approve';
  // Already approved: the only thing left is to send it back.
  const reopen = Boolean(item.can_rework);
  const no = reopen ? 'Send for rework' : reworkLabel(item.chat?.reject_label);

  const close = () => {
    setAsking(false);
    setText('');
    setFiles([]);
    f.reset();
  };

  const attach = async (list: FileList | null) => {
    if (!list?.length) return;
    setUploading(true);
    try {
      const added = await assetApi.upload([...list]);
      setFiles((cur) => [...cur, ...added]);
    } catch (err) {
      if (!isJobCancelled(err)) toast.error('Could not upload the file', err instanceof Error ? err.message : undefined);
    } finally {
      setUploading(false);
    }
  };

  const send = async (decision: 'approved' | 'rejected') => {
    const comment = text.trim() || undefined;
    const label = decision === 'approved' ? yes : no;
    const ok = await confirm({
      title: `${label}?`,
      message: `${reopen ? 'The work goes back to the team to be changed.' : "Your answer is sent to the team straight away."}${decision === 'rejected' ? `\n\nReason: ${comment}` : ''}`,
      confirmLabel: label,
      danger: decision === 'rejected',
      action: async () => {
        if (reopen) await clientWorkApi.rework(item.id, { comment: comment!, file_ids: files.map((a) => a.id) });
        else if (isTask) await clientWorkApi.answerApproval(item.id, { decision, comment, file_ids: files.map((a) => a.id) });
        else await chatApi.answerApproval(item.id, decision, comment);
      },
      successTitle: decision === 'approved' ? 'Approved' : 'Sent for rework'
    });
    if (ok) {
      close();
      onAnswered();
    }
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return f.fail({ reason: 'Say what needs to change' });
    f.reset();
    void send('rejected');
  };

  return (
    <div className="flex flex-wrap gap-2.5">
      {!reopen && (
        <Button onClick={() => void send('approved')} leftIcon={<Check className="h-4 w-4" />}>
          {yes}
        </Button>
      )}
      <Button variant="outline" onClick={() => setAsking(true)} leftIcon={<X className="h-4 w-4" />}>
        {no}
      </Button>
      <Modal isOpen={asking} onClose={close} title={no} description={item.title} maxWidth="lg">
        <form noValidate onSubmit={submit} className="space-y-4">
          <div data-field="reason">
            <Textarea
              label="Reason (required)"
              rows={4}
              autoFocus
              maxLength={isTask ? 2000 : 1000}
              value={text}
              error={f.errors.reason}
              onChange={(e) => {
                setText(e.target.value);
                f.clear('reason');
              }}
            />
          </div>
          {isTask && (
            <div className="space-y-2">
              <input
                ref={picker}
                type="file"
                multiple
                className="hidden"
                aria-label="Attach files"
                onChange={(e) => {
                  void attach(e.target.files);
                  e.target.value = '';
                }}
              />
              <Button type="button" size="sm" variant="secondary" isLoading={uploading} onClick={() => picker.current?.click()} leftIcon={<Paperclip className="h-4 w-4" />}>
                Attach files (optional)
              </Button>
              {files.map((a) => (
                <p key={a.id} className="flex items-center justify-between gap-2 text-[13px] text-[var(--tm-ink)]">
                  <span className="truncate">{a.name}</span>
                  <button type="button" aria-label={`Remove ${a.name}`} onClick={() => setFiles((cur) => cur.filter((x) => x.id !== a.id))}>
                    <X className="h-4 w-4" />
                  </button>
                </p>
              ))}
            </div>
          )}
          <div className="flex justify-end gap-3 border-t border-[var(--tm-border)] pt-5">
            <Button type="button" variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" disabled={uploading}>
              {no}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
