import React, { useRef, useState } from 'react';
import { Modal } from '../../../components/ui/Modal';
import { Button } from '../../../components/ui/Button';
import { RichEditor, type RichEditorHandle } from '../../../components/editor/RichEditor';
import { chatApi, type ChatMessage } from '../../../services/http/chatApi';
import { useChatStore } from '../../../store/useChatStore';
import { toast } from '../../../store/useToastStore';

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const toHtml = (m: ChatMessage) => (m.html ? m.body : m.body.split(/\n/).map((l) => `<p>${escapeHtml(l)}</p>`).join(''));

/** Change the text of a message you sent in the last 15 minutes. Everyone then sees it marked "Edited". */
export const EditMessageModal: React.FC<{ message: ChatMessage | null; onClose: () => void }> = ({ message, onClose }) => {
  const editor = useRef<RichEditorHandle>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!message) return null;

  const save = async () => {
    const html = editor.current?.html() ?? '';
    const empty = editor.current?.isEmpty() ?? true;
    if (empty && message.type === 'text') return setError('A message needs some text');
    setBusy(true);
    setError(null);
    try {
      useChatStore.getState().upsertMessage(await chatApi.edit(message.id, empty ? '' : html, true));
      toast.success('Message edited');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not edit the message');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal isOpen onClose={onClose} title="Edit message" maxWidth="lg">
      <div className="space-y-4">
        {error && <div className="tm-error px-4 py-3 text-xs font-semibold">{error}</div>}
        <RichEditor ref={editor} initialHtml={toHtml(message)} autoFocus maxHeightClass="max-h-64" label="Message" />
        <div className="flex justify-end gap-3 border-t border-[var(--tm-border)] pt-4">
          <Button variant="outline" type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" isLoading={busy} onClick={save}>
            Save
          </Button>
        </div>
      </div>
    </Modal>
  );
};
