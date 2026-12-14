import React, { useRef, useState } from 'react';
import { ArrowUpRight, Check, MessageSquareX, Send } from 'lucide-react';
import { Modal } from '../../../components/ui/Modal';
import { Button } from '../../../components/ui/Button';
import { useConfirm } from '../../../hooks/useConfirm';
import { useFieldErrors } from '../../../hooks/useFieldErrors';
import { reviewApi, type Review } from '../../../services/http/reviewApi';
import type { Asset } from '../../../services/http/taskApi';
import { RichNoteField, type RichNoteHandle } from './RichNoteField';
import { SendToClientModal } from './SendToClientModal';

interface Props {
  review: Pick<Review, 'id' | 'task_id' | 'task_title' | 'submitted_by' | 'can_send_to_client' | 'route' | 'waiting_for'>;
  onDone: () => void;
  size?: 'sm' | 'md';
  /** `card`: Open, Send back and Approve in a row, as on the review cards. */
  variant?: 'default' | 'card';
  onOpen?: () => void;
}

/** Approve, or request changes with comments. Both go through the confirm dialog. */
export const ReviewActions: React.FC<Props> = ({ review, onDone, size = 'sm', variant = 'default', onOpen }) => {
  const confirm = useConfirm();
  const [asking, setAsking] = useState(false);
  const [sending, setSending] = useState(false);
  // An admin's yes is the last word only when nobody else is still to answer.
  const others = review.waiting_for?.includes('client') ?? false;
  const comments = useRef<RichNoteHandle>(null);
  const [files, setFiles] = useState<Asset[]>([]);
  const [formKey, setFormKey] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const f = useFieldErrors<'comments'>();

  const who = review.submitted_by?.name ?? 'The assignee';

  // Closing the form without sending: nothing was sent, so the files uploaded for it go too.
  const cancel = () => {
    comments.current?.discardUploads();
    setFiles([]);
    setFormKey((k) => k + 1);
    setAsking(false);
  };

  const approve = async () => {
    const ok = await confirm({
      title: `Approve “${review.task_title}”?`,
      message: others ? `${who} is told. The task is complete once the client has approved too.` : `The task is marked complete at 100% and ${who} is notified.`,
      confirmLabel: 'Approve',
      action: async () => {
        await reviewApi.approve(review.id);
      },
      successTitle: others ? 'Approved' : 'Task approved'
    });
    if (ok) onDone();
  };

  const requestChanges = async (e: React.FormEvent) => {
    e.preventDefault();
    if (comments.current?.isEmpty() ?? true) return f.fail({ comments: 'Say what needs to change' });
    f.reset();
    setError(null);
    const html = comments.current?.html() ?? '';
    const ok = await confirm({
      title: `Request changes on “${review.task_title}”?`,
      message: `${who} is notified with your comments and can resubmit.`,
      confirmLabel: 'Request changes',
      danger: true,
      action: async () => {
        await reviewApi.requestChanges(review.id, html, files.map((a) => a.id));
      },
      successTitle: 'Changes requested'
    });
    if (ok) {
      comments.current?.keepUploads();
      setAsking(false);
      setFiles([]);
      setFormKey((k) => k + 1);
      onDone();
    }
  };

  const sendButton = review.can_send_to_client ? (
    <Button size={size} variant="secondary" onClick={() => setSending(true)} leftIcon={<Send className="h-4 w-4" />}>
      Approve and send to client
    </Button>
  ) : null;

  return (
    <>
      {sending && <SendToClientModal review={review} onClose={() => setSending(false)} onDone={onDone} />}
      {variant === 'card' ? (
        <div className="flex flex-wrap items-center gap-2">
          {onOpen && (
            <Button size={size} variant="ghost" onClick={onOpen} leftIcon={<ArrowUpRight className="h-4 w-4" />}>
              Open
            </Button>
          )}
          <Button
            size={size}
            variant="outline"
            onClick={() => {
              setError(null);
              setAsking(true);
            }}
            leftIcon={<MessageSquareX className="h-4 w-4" />}
          >
            Send back
          </Button>
          {sendButton}
          <Button size={size} onClick={approve} leftIcon={<Check className="h-4 w-4" />}>
            Approve
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button size={size} onClick={approve} leftIcon={<Check className="h-4 w-4" />}>
            Approve
          </Button>
          {sendButton}
          <Button
            size={size}
            variant="outline"
            onClick={() => {
              setError(null);
              setAsking(true);
            }}
            leftIcon={<MessageSquareX className="h-4 w-4" />}
          >
            Request changes
          </Button>
        </div>
      )}

      <Modal isOpen={asking} onClose={cancel} title="Request changes" maxWidth="lg">
        <form noValidate onSubmit={requestChanges} className="space-y-4">
          {error && (
            <div className="tm-error px-4 py-3 text-xs font-semibold">{error}</div>
          )}
          <RichNoteField
            key={formKey}
            ref={comments}
            label="Comments (required)"
            name="comments"
            placeholder="What should be fixed or improved?"
            error={f.errors.comments}
            files={files}
            onFiles={setFiles}
            onEdit={() => f.clear('comments')}
            autoFocus
          />
          <div className="flex justify-end gap-3 border-t border-[var(--tm-border)] pt-5">
            <Button variant="outline" type="button" onClick={cancel}>
              Cancel
            </Button>
            <Button type="submit">Send back</Button>
          </div>
        </form>
      </Modal>
    </>
  );
};
