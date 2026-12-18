import React, { useState } from 'react';
import { ExternalLink, Link2, Plus, X } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { useConfirm } from '../../hooks/useConfirm';
import { appLinksApi, type AppLink, type LinkInput } from '../../services/http/appLinksApi';
import type { ApiTask } from '../../services/http/taskApi';
import { AttachFromAppModal, type Picked } from './AttachFromAppModal';

const MAX_LINKS = 10;

/** A file from a connected app, as a row: name, which app, and "Open in app". `onRemove` adds the (x). */
const LinkRow: React.FC<{ name: string; app: string; href?: string; reconnect?: boolean; onRemove?: () => void }> = ({ name, app, href, reconnect, onRemove }) => (
  <li className="flex items-center justify-between gap-3 rounded-[var(--tm-radius-md)] bg-[var(--tm-card-muted)] px-3 py-2">
    <span className="flex min-w-0 items-center gap-2 text-[13px] font-semibold text-[var(--tm-ink)]">
      <Link2 className="h-4 w-4 shrink-0 text-[var(--tm-primary-dark)]" />
      <span className="truncate">{name}</span>
      <span className="shrink-0 rounded-full bg-[var(--tm-bg-sunken)] px-2 py-0.5 text-[11px] font-bold text-[var(--tm-ink-muted)]">{app}</span>
      {reconnect && (
        <span title="The login this file was linked through was removed. Reconnect it in Settings > Connected apps." className="shrink-0 rounded-full bg-[var(--tm-warning-bg)] px-2 py-0.5 text-[11px] font-bold text-[var(--tm-warning)]">
          Reconnect needed
        </span>
      )}
    </span>
    <span className="flex shrink-0 items-center gap-2">
      {href && /^https?:\/\//i.test(href) && (
        <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[12px] font-bold text-[var(--tm-primary-dark)] hover:underline">
          Open in app <ExternalLink className="h-3 w-3" />
        </a>
      )}
      {onRemove && (
        <button type="button" aria-label={`Remove ${name}`} onClick={onRemove} className="text-[var(--tm-ink-muted)] hover:text-[var(--tm-ink)]">
          <X className="h-4 w-4" />
        </button>
      )}
    </span>
  </li>
);

/** A link chosen in the Create task form, kept until the task is saved. */
export interface DraftLink {
  input: LinkInput;
  app: string;
  label: string;
}

/** Create task form: the files picked so far; the server reads them when the task is created. */
export const AppLinksDraft: React.FC<{ value: DraftLink[]; onChange: (next: DraftLink[]) => void }> = ({ value, onChange }) => {
  const [open, setOpen] = useState(false);
  const add = (p: Picked) => {
    const same = (d: DraftLink) => d.input.provider === p.input.provider && (d.input.external_id ?? d.input.url) === (p.input.external_id ?? p.input.url);
    if (!value.some(same)) onChange([...value, p]);
  };
  return (
    <div className="space-y-3">
      <span className="text-[12px] font-semibold text-[var(--tm-ink-soft)]">Apps</span>
      {value.length > 0 && (
        <ul className="space-y-1.5">
          {value.map((d, i) => (
            <LinkRow key={`${d.input.provider}:${d.input.external_id ?? d.input.url}`} name={d.label} app={d.app} onRemove={() => onChange(value.filter((_, j) => j !== i))} />
          ))}
        </ul>
      )}
      <div>
        <Button type="button" size="sm" variant="outline" leftIcon={<Plus className="h-4 w-4" />} disabled={value.length >= MAX_LINKS} onClick={() => setOpen(true)}>
          Attach from app
        </Button>
      </div>
      <AttachFromAppModal isOpen={open} onClose={() => setOpen(false)} onPicked={add} />
    </div>
  );
};

/** Task page: the task's linked files. Anyone who may edit the task can add and remove; everyone else just opens them. */
export const AppLinksLive: React.FC<{ task: ApiTask; canEdit: boolean; onChanged: (task: ApiTask) => void }> = ({ task, canEdit, onChanged }) => {
  const confirm = useConfirm();
  const [open, setOpen] = useState(false);
  const links: AppLink[] = task.app_links ?? [];
  const editable = canEdit && task.status !== 'approved';
  if (links.length === 0 && !editable) return null;

  const add = (p: Picked) =>
    confirm({
      title: `Link “${p.label}”?`,
      message: `This ${p.app} file is linked to this task.`,
      confirmLabel: 'Link file',
      action: async () => onChanged(await appLinksApi.link(task.id, p.input)),
      successTitle: 'File linked'
    });

  const remove = (l: AppLink) =>
    confirm({
      title: `Unlink “${l.name || 'this file'}”?`,
      message: 'It is only removed from this task. Anything already collected from it stays.',
      confirmLabel: 'Unlink',
      danger: true,
      action: async () => onChanged(await appLinksApi.unlink(task.id, l.provider, l.external_id)),
      successTitle: 'File unlinked'
    });

  return (
    <div className="space-y-3">
      <span className="text-[12px] font-semibold text-[var(--tm-ink-soft)]">Apps</span>
      {links.length > 0 ? (
        <ul className="space-y-1.5">
          {links.map((l) => (
            <LinkRow key={`${l.provider}:${l.external_id}`} name={l.name || 'Linked file'} app={l.provider_name} href={l.view_url} reconnect={l.state === 'reconnect'} onRemove={editable ? () => void remove(l) : undefined} />
          ))}
        </ul>
      ) : (
        <p className="text-[13px] text-[var(--tm-ink-muted)]">No files from connected apps yet.</p>
      )}
      {editable && (
        <div>
          <Button type="button" size="sm" variant="outline" leftIcon={<Plus className="h-4 w-4" />} disabled={links.length >= MAX_LINKS} onClick={() => setOpen(true)}>
            Attach from app
          </Button>
          <AttachFromAppModal isOpen={open} onClose={() => setOpen(false)} onPicked={(p) => void add(p)} />
        </div>
      )}
    </div>
  );
};
