import { forwardRef, useImperativeHandle, useRef } from 'react';
import { RichEditor, type RichEditorHandle } from '../../../components/editor/RichEditor';
import { FieldGroup } from '../../../components/ui/FieldError';
import { assetApi, type Asset } from '../../../services/http/taskApi';
import { AssetPicker } from '../../tasks/components/AssetPicker';

export interface RichNoteHandle {
  html: () => string;
  isEmpty: () => boolean;
  /** Remove files that were uploaded here but not sent (call when the form is cancelled). */
  discardUploads: () => void;
  /** The files were sent: keep them. */
  keepUploads: () => void;
}

interface Props {
  label: string;
  name: string;
  placeholder: string;
  error?: string;
  files: Asset[];
  onFiles: (files: Asset[]) => void;
  onEdit?: () => void;
  autoFocus?: boolean;
  /** Start with this content (editing a submission). */
  initialHtml?: string;
}

/** The New task description editor (bold, italic, lists, link, code, emoji) with an attachments section underneath. */
export const RichNoteField = forwardRef<RichNoteHandle, Props>(function RichNoteField({ label, name, placeholder, error, files, onFiles, onEdit, autoFocus, initialHtml }, ref) {
  const editor = useRef<RichEditorHandle>(null);
  const uploaded = useRef<Set<string>>(new Set());

  useImperativeHandle(ref, () => ({
    html: () => editor.current?.html() ?? '',
    isEmpty: () => editor.current?.isEmpty() ?? true,
    discardUploads: () => {
      uploaded.current.forEach((id) => assetApi.remove(id).catch(() => undefined));
      uploaded.current = new Set();
    },
    keepUploads: () => {
      uploaded.current = new Set();
    }
  }));

  const change = (next: Asset[]) => {
    files.filter((a) => uploaded.current.has(a.id) && !next.some((n) => n.id === a.id)).forEach((a) => assetApi.remove(a.id).catch(() => undefined));
    onFiles(next);
  };

  return (
    <>
      <FieldGroup name={name} error={error}>
        <span className="mb-1.5 block text-[12.5px] font-bold text-[var(--tm-ink-soft)]">{label}</span>
        <RichEditor ref={editor} initialHtml={initialHtml} placeholder={placeholder} onChange={() => onEdit?.()} maxHeightClass="max-h-64" label={label} autoFocus={autoFocus} />
      </FieldGroup>
      <AssetPicker value={files} onChange={change} onUploaded={(ids) => ids.forEach((id) => uploaded.current.add(id))} />
    </>
  );
});
