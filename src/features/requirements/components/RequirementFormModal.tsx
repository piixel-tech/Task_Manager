import React, { useEffect, useRef, useState } from 'react';
import { RichEditor, type RichEditorHandle } from '../../../components/editor/RichEditor';
import { Button } from '../../../components/ui/Button';
import { Input } from '../../../components/ui/Input';
import { Modal } from '../../../components/ui/Modal';
import { Select } from '../../../components/ui/Select';
import { useConfirm } from '../../../hooks/useConfirm';
import { useFieldErrors } from '../../../hooks/useFieldErrors';
import { FieldGroup } from '../../../components/ui/FieldError';
import { assetApi, type Asset } from '../../../services/http/taskApi';
import { requirementApi, type Requirement, type RequirementPriority } from '../../../services/http/requirementApi';
import { AssetPicker } from '../../tasks/components/AssetPicker';
import { PRIORITIES } from './requirementBits';
import { asHtml } from './requirementText';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  projectId: string;
  subfolders: { id: string; name: string }[];
  /** May it have no subfolder ("General")? */
  general?: boolean;
  /** A new one starts tagged with this subfolder. */
  defaultSubfolderId?: string;
  /** Present when editing. */
  requirement?: Requirement | null;
  onSaved: () => void;
}

/** Add a requirement, or edit one. Edits keep the earlier version in the history. */
export const RequirementFormModal: React.FC<Props> = ({ isOpen, onClose, projectId, subfolders, general = true, defaultSubfolderId, requirement, onSaved }) => {
  const confirm = useConfirm();
  const f = useFieldErrors<'title' | 'details'>();
  const [title, setTitle] = useState('');
  const [files, setFiles] = useState<Asset[]>([]);
  const [subfolderId, setSubfolderId] = useState('');
  const [priority, setPriority] = useState<RequirementPriority>('normal');
  const editor = useRef<RichEditorHandle>(null);
  const [error, setError] = useState<string | null>(null);
  const uploaded = useRef<Set<string>>(new Set()); // uploads made in this form: removable if it is cancelled
  const saved = useRef(false);

  useEffect(() => {
    if (!isOpen) return;
    setTitle(requirement?.title ?? '');
    setFiles(requirement?.attachments ?? []);
    setSubfolderId(requirement ? (requirement.subfolder?.id ?? '') : (defaultSubfolderId ?? (general ? '' : (subfolders[0]?.id ?? ''))));
    setPriority(requirement?.priority ?? 'normal');
    setError(null);
    f.reset();
    uploaded.current = new Set();
    saved.current = false;
  }, [isOpen, requirement]);

  const close = () => {
    if (!saved.current) uploaded.current.forEach((id) => assetApi.remove(id).catch(() => {}));
    onClose();
  };

  const changeFiles = (next: Asset[]) => {
    // Only files uploaded during this edit are deleted; older attachments live on in the history.
    files.filter((a) => uploaded.current.has(a.id) && !next.some((n) => n.id === a.id)).forEach((a) => assetApi.remove(a.id).catch(() => {}));
    setFiles(next);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const problems: Parameters<typeof f.fail>[0] = {};
    if (!title.trim()) problems.title = 'Enter a title for the requirement';
    const written = !!editor.current && !editor.current.isEmpty();
    if (files.length === 0 && !written) problems.details = 'Write a description or attach a file or link';
    if (Object.keys(problems).length > 0) return f.fail(problems);
    f.reset();
    setError(null);
    const input = {
      title: title.trim(),
      details: written ? editor.current!.html() : '',
      details_html: true,
      priority,
      attachment_ids: files.map((f) => f.id),
      subfolder_id: subfolderId || null
    };
    const editing = !!requirement;
    const ok = await confirm({
      title: editing ? 'Save your changes?' : 'Add this requirement?',
      message: editing
        ? 'The earlier version stays in the history, and the project heads are notified.'
        : 'It is added to the project record and the project heads and admins are notified.',
      confirmLabel: editing ? 'Save' : 'Add requirement',
      action: async () => {
        if (requirement) await requirementApi.edit(requirement.id, input);
        else await requirementApi.add(projectId, input);
      },
      successTitle: editing ? 'Requirement updated' : 'Requirement added'
    });
    if (ok) {
      saved.current = true;
      onSaved();
      onClose();
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={close} title={requirement ? 'Edit requirement' : 'New requirement'} maxWidth="lg">
      <form noValidate onSubmit={submit} className="space-y-4">
        {error && <div className="tm-error px-4 py-3 text-xs font-semibold">{error}</div>}
        <Input
          label="Title"
          value={title}
          maxLength={200}
          placeholder="e.g. Logo must work on dark backgrounds"
          data-field="title"
          error={f.errors.title}
          onChange={(e) => {
            setTitle(e.target.value);
            f.clear('title');
          }}
          autoFocus
        />
        <FieldGroup name="details" error={f.errors.details} className="space-y-4">
          <div>
            <span className="mb-1.5 block text-[12.5px] font-bold text-[var(--tm-ink-soft)]">Description</span>
            {isOpen && (
              <RichEditor
                key={requirement?.id ?? 'new'}
                ref={editor}
                initialHtml={requirement ? asHtml(requirement.details, requirement.details_html) : undefined}
                placeholder="What is needed?"
                label="Description"
                maxHeightClass="max-h-64"
                onChange={() => f.clear('details')}
              />
            )}
          </div>
          <AssetPicker
            value={files}
            onChange={(next) => {
              changeFiles(next);
              f.clear('details');
            }}
            onUploaded={(ids) => ids.forEach((id) => uploaded.current.add(id))}
          />
        </FieldGroup>
        <div className="grid gap-4 sm:grid-cols-2">
          <Select
            label="Subfolder"
            value={subfolderId}
            onChange={(e) => setSubfolderId(e.target.value)}
            options={[...(general || (requirement && !requirement.subfolder) ? [{ value: '', label: 'General' }] : []), ...subfolders.map((s) => ({ value: s.id, label: s.name }))]}
          />
          <Select
            label="Priority"
            value={priority}
            onChange={(e) => setPriority(e.target.value as RequirementPriority)}
            options={PRIORITIES.map((p) => ({ value: p.value, label: p.label }))}
          />
        </div>
        <div className="flex justify-end gap-3 border-t border-[var(--tm-border)] pt-5">
          <Button type="button" variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button type="submit">
            {requirement ? 'Save changes' : 'Add requirement'}
          </Button>
        </div>
      </form>
    </Modal>
  );
};
