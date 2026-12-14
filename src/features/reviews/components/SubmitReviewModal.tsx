import React, { useEffect, useRef, useState } from 'react';
import { Modal } from '../../../components/ui/Modal';
import { Button } from '../../../components/ui/Button';
import { Select } from '../../../components/ui/Select';
import { useConfirm } from '../../../hooks/useConfirm';
import { useFieldErrors } from '../../../hooks/useFieldErrors';
import type { UserBrief } from '../../../services/http/projectApi';
import type { ApiTask, Asset } from '../../../services/http/taskApi';
import { reviewApi, type ClientChoice, type Review } from '../../../services/http/reviewApi';
import { ClientTargets } from './ClientTargets';
import { RichNoteField, type RichNoteHandle } from './RichNoteField';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  task: ApiTask;
  onSubmitted: () => void;
  /** Edit this submission (still waiting for review) instead of making a new one. */
  edit?: Review;
}

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** A submission's note as HTML for the editor (an older plain-text note becomes paragraphs). */
const editorHtml = (r: Review) => (r.note_html ? r.note : r.note.split(/\n+/).map((l) => `<p>${escapeHtml(l)}</p>`).join(''));

type Choice = 'done' | 'review' | 'external';

const Tick: React.FC<{ checked: boolean; disabled?: boolean; onChange: (on: boolean) => void; children: React.ReactNode }> = ({ checked, disabled, onChange, children }) => (
  <label className={`flex items-center gap-2 text-[13px] font-semibold text-[var(--tm-ink)] ${disabled ? 'opacity-50' : 'cursor-pointer'}`}>
    <input type="checkbox" className="h-4 w-4" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    {children}
  </label>
);

/** Hand a task in: a note, optional files, and who approves it (a head, or an admin and/or the client). */
export const SubmitReviewModal: React.FC<Props> = ({ isOpen, onClose, task, onSubmitted, edit }) => {
  const confirm = useConfirm();
  const f = useFieldErrors<'note' | 'approver' | 'targets' | 'clients'>();
  const [approvers, setApprovers] = useState<UserBrief[]>([]);
  const [approverId, setApproverId] = useState('');
  const [canComplete, setCanComplete] = useState(false);
  const [choice, setChoice] = useState<Choice>('review');
  const [clients, setClients] = useState<ClientChoice[]>([]);
  const [hasClients, setHasClients] = useState(false);
  const [canSendAdmin, setCanSendAdmin] = useState(false);
  const [toAdmin, setToAdmin] = useState(false);
  const [toClient, setToClient] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const note = useRef<RichNoteHandle>(null);
  const [formKey, setFormKey] = useState(0); // a fresh editor each time the form opens
  const [files, setFiles] = useState<Asset[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const sent = useRef(false);

  useEffect(() => {
    if (!isOpen) return;
    sent.current = false;
    setFormKey((k) => k + 1);
    setFiles(edit?.files ?? []);
    setError(null);
    setApprovers([]);
    setApproverId(edit?.approver?.id ?? '');
    setCanComplete(false);
    setChoice('review');
    setClients([]);
    setHasClients(false);
    setCanSendAdmin(false);
    setToAdmin(false);
    setToClient(false);
    setPicked([]);
    setLoading(true);
    reviewApi
      .submitOptions(task.id)
      .then((options) => {
        const { approvers: list, can_complete } = options;
        const everyone = options.clients ?? [];
        // A new version goes to the same people as the one that was sent back.
        const before = edit ? null : options.previous;
        const head = edit?.approver?.id ?? list.find((a) => a.id === before?.approver_id)?.id ?? list[0]?.id ?? '';
        setApprovers(list);
        setApproverId(head);
        setClients(everyone);
        setHasClients(!!options.has_clients);
        setCanSendAdmin(!!options.can_send_admin);
        setPicked(before?.client_ids.length ? before.client_ids : everyone.map((c) => c.id));
        setToAdmin(!!before?.to_admin && !!options.can_send_admin);
        setToClient(!!before?.client_ids.length);
        setCanComplete(edit ? false : can_complete); // an edit stays a review request
        const outside = !list.length && !can_complete && !edit && (!!options.can_send_admin || !!options.has_clients);
        setChoice(before?.route === 'external' || outside ? 'external' : can_complete && !edit && !before ? 'done' : 'review');
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [isOpen, task.id, edit]);

  const close = () => {
    if (!sent.current) note.current?.discardUploads();
    onClose();
  };

  // An edit keeps the people it was sent to.
  const external = edit ? !!edit.approvers?.length : choice === 'external';
  const canExternal = !edit && (canSendAdmin || hasClients);
  // Heads and admins may skip review; with no other head to pick, that is their only option besides sending it outside.
  const markDone = canComplete && !external && (choice === 'done' || approvers.length === 0);
  const showPicker = !markDone && !external;
  const noApprover = !loading && !canComplete && !external && approvers.length === 0;
  const askClients = toClient && clients.length > 0;
  const choices: [Choice, string][] = [
    ...(canComplete ? ([['done', 'Mark as done (no review)']] as [Choice, string][]) : []),
    ...(approvers.length ? ([['review', 'Send to my approver (head)']] as [Choice, string][]) : []),
    ...(canExternal ? ([['external', 'Send to admin and/or client']] as [Choice, string][]) : [])
  ];
  const selected: Choice = external ? 'external' : markDone ? 'done' : 'review';

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const problems: Parameters<typeof f.fail>[0] = {};
    if (note.current?.isEmpty() ?? true) problems.note = 'Write a short note about what you did';
    if (showPicker && !approverId) problems.approver = 'Pick who should review it';
    if (external && !edit && !toAdmin && !askClients) problems.targets = 'Pick Admin, Client or both';
    if (external && !edit && askClients && picked.length === 0) problems.clients = 'Pick at least one client';
    if (Object.keys(problems).length > 0) return f.fail(problems);
    f.reset();
    setError(null);

    const noteHtml = note.current?.html() ?? '';
    const approver = approvers.find((a) => a.id === approverId);
    const who = [toAdmin && 'an admin', askClients && 'the client'].filter(Boolean).join(' and ');
    const ok = await confirm(
      edit
        ? {
            title: `Save changes to “${task.title}”?`,
            message: `${external ? 'Whoever it was sent to' : (approver?.name ?? 'The approver')} is told the submission was updated. The earlier version is kept in its history.`,
            confirmLabel: 'Save & resubmit', send: true,
            action: async () => {
              await reviewApi.editSubmission(edit.id, { note: noteHtml, note_html: true, approver_id: external ? undefined : approverId || undefined, file_ids: files.map((f) => f.id) });
            },
            successTitle: 'Submission updated'
          }
        : markDone
        ? {
            title: `Mark “${task.title}” as done?`,
            message: 'It goes straight to Done with no review. Your timer stops.',
            confirmLabel: 'Mark as done', send: true,
            action: async () => {
              await reviewApi.submit(task.id, { note: noteHtml, note_html: true, mode: 'done', file_ids: files.map((f) => f.id) });
            },
            successTitle: 'Marked as done'
          }
        : external
        ? {
            title: `Send “${task.title}” to ${who}?`,
            message: `${toAdmin && askClients ? 'Both must approve. ' : ''}${askClients ? 'The heads of this subfolder are told. ' : ''}Your timer stops and progress is locked until they decide.`,
            confirmLabel: 'Send', send: true,
            action: async () => {
              await reviewApi.submit(task.id, {
                note: noteHtml, note_html: true, mode: 'review', route: 'external', file_ids: files.map((f) => f.id),
                to_admin: toAdmin, to_client: askClients, client_ids: askClients ? picked : []
              });
            },
            successTitle: 'Sent for approval'
          }
        : {
            title: `Submit “${task.title}” for review?`,
            message: `${approver?.name ?? 'The approver'} is notified. Your timer stops and progress is locked until they decide.`,
            confirmLabel: 'Submit', send: true,
            action: async () => {
              await reviewApi.submit(task.id, { note: noteHtml, note_html: true, mode: 'review', approver_id: approverId, file_ids: files.map((f) => f.id) });
            },
            successTitle: 'Submitted for review'
          }
    );
    if (ok) {
      sent.current = true;
      note.current?.keepUploads();
      onSubmitted();
      onClose();
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={close} title={edit ? 'Edit submission' : markDone ? 'Mark as done' : external ? 'Send for approval' : 'Submit for review'} maxWidth="xl">
      <form noValidate onSubmit={submit} className="space-y-4">
        {error && (
          <div className="tm-error px-4 py-3 text-xs font-semibold">{error}</div>
        )}

        <RichNoteField
          key={formKey}
          ref={note}
          initialHtml={edit ? editorHtml(edit) : undefined}
          label={edit ? 'Note' : task.status === 'changes_requested' ? 'Your reply' : 'Note'}
          name="note"
          placeholder="What did you do, and what should the reviewer look at?"
          error={f.errors.note}
          files={files}
          onFiles={setFiles}
          onEdit={() => f.clear('note')}
        />

        {!edit && choices.length > 1 && (
          <fieldset className="space-y-2">
            {choices.map(([value, label]) => (
              <label key={value} className="flex cursor-pointer items-center gap-2 text-[13px] font-semibold text-[var(--tm-ink)]">
                <input type="radio" name="submit-choice" checked={selected === value} onChange={() => { setChoice(value); f.reset(); }} />
                {label}
              </label>
            ))}
          </fieldset>
        )}

        {external && !edit && (
          <div className="space-y-3">
            <div data-field="targets" className="flex flex-wrap items-center gap-x-6 gap-y-2">
              <Tick checked={toAdmin} disabled={!canSendAdmin} onChange={(v) => { setToAdmin(v); f.clear('targets'); }}>
                Admin
              </Tick>
              {hasClients && (
                <Tick checked={askClients} disabled={clients.length === 0} onChange={(v) => { setToClient(v); f.clear('targets'); }}>
                  Client
                </Tick>
              )}
              {f.errors.targets && <p className="w-full text-[12px] font-semibold text-[var(--tm-danger)]">{f.errors.targets}</p>}
            </div>
            {hasClients && clients.length === 0 && (
              <p className="text-[12px] text-[var(--tm-ink-muted)]">This task is hidden from clients, so it can't be sent to them.</p>
            )}
            {askClients && (
              <ClientTargets
                clients={clients}
                picked={picked}
                onPicked={(ids) => { setPicked(ids); f.clear('clients'); }}
                error={f.errors.clients}
              />
            )}
          </div>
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

        <div className="flex justify-end gap-3 border-t border-[var(--tm-border)] pt-5">
          <Button variant="outline" type="button" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" disabled={loading || (!markDone && !external && approvers.length === 0)}>
            {edit ? 'Save & resubmit' : markDone ? 'Mark as done' : external ? 'Send for approval' : 'Submit for review'}
          </Button>
        </div>
      </form>
    </Modal>
  );
};
