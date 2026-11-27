import React, { useEffect, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { Button } from '../../../components/ui/Button';
import { Input } from '../../../components/ui/Input';
import { Modal } from '../../../components/ui/Modal';
import { Switch } from '../../../components/ui/Switch';
import { chatApi } from '../../../services/http/chatApi';
import { useChatStore } from '../../../store/useChatStore';
import { toast } from '../../../store/useToastStore';

const MIN = 2;
const MAX = 10;

/** Make a poll: a question, 2 to 10 options, and whether people may pick more than one. */
export const PollModal: React.FC<{ groupId: string; isOpen: boolean; onClose: () => void }> = ({ groupId, isOpen, onClose }) => {
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState(['', '']);
  const [multiple, setMultiple] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setQuestion('');
      setOptions(['', '']);
      setMultiple(false);
    }
  }, [isOpen]);

  const filled = options.map((o) => o.trim()).filter(Boolean);
  const duplicate = new Set(filled.map((o) => o.toLowerCase())).size !== filled.length;
  const valid = question.trim().length > 0 && filled.length >= MIN && !duplicate;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    try {
      useChatStore.getState().upsertMessage(await chatApi.createPoll(groupId, { question: question.trim(), options: filled, multiple }));
      toast.success('Poll sent');
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not send the poll');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={() => !busy && onClose()} title="Create a poll" maxWidth="md">
      <form onSubmit={submit} className="space-y-4">
        <Input label="Question" value={question} maxLength={300} autoFocus onChange={(e) => setQuestion(e.target.value)} />
        <div className="space-y-2">
          <p className="text-[13px] font-semibold text-[var(--tm-ink)]">Options</p>
          {options.map((o, i) => (
            <div key={i} className="flex items-center gap-2">
              <input
                value={o}
                maxLength={100}
                aria-label={`Option ${i + 1}`}
                placeholder={`Option ${i + 1}`}
                onChange={(e) => setOptions((cur) => cur.map((x, j) => (j === i ? e.target.value : x)))}
                className="h-11 min-w-0 flex-1 rounded-[var(--tm-radius-md)] border border-[var(--tm-border)] bg-[var(--tm-card)] px-3.5 text-[14px] text-[var(--tm-ink)] outline-none placeholder:text-[var(--tm-ink-muted)] focus:border-[var(--tm-ink-muted)]"
              />
              {options.length > MIN && (
                <button type="button" aria-label={`Remove option ${i + 1}`} onClick={() => setOptions((cur) => cur.filter((_, j) => j !== i))} className="grid h-9 w-9 place-items-center rounded-full text-[var(--tm-ink-soft)] hover:bg-[var(--tm-bg-sunken)]">
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          ))}
          {options.length < MAX && (
            <Button type="button" size="sm" variant="ghost" leftIcon={<Plus className="h-4 w-4" />} onClick={() => setOptions((cur) => [...cur, ''])}>
              Add option
            </Button>
          )}
          {duplicate && <p className="text-[12px] font-semibold text-[var(--tm-danger)]">Two options are the same.</p>}
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="text-[13.5px] font-semibold text-[var(--tm-ink)]">Allow multiple answers</span>
          <Switch checked={multiple} onChange={setMultiple} label="Allow multiple answers" />
        </div>
        <div className="flex justify-end gap-3">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" disabled={!valid} isLoading={busy}>
            Send poll
          </Button>
        </div>
      </form>
    </Modal>
  );
};
