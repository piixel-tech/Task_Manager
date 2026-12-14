import React, { useEffect, useState } from 'react';
import { ChevronRight, ExternalLink, FileVideo, Folder, Link2, Unlink } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Modal } from '../../components/ui/Modal';
import { useConfirm } from '../../hooks/useConfirm';
import { frameioApi, type BrowseItem } from '../../services/http/frameioApi';
import type { ApiTask } from '../../services/http/taskApi';

type Crumb = { label: string; params: { workspace_id?: string; project_id?: string; folder_id?: string } };

/** Pick a video from Frame.io: workspace, then project, then folders, then the file. */
const PickFileModal: React.FC<{ isOpen: boolean; onClose: () => void; onPick: (fileId: string, name: string) => void }> = ({ isOpen, onClose, onPick }) => {
  const [trail, setTrail] = useState<Crumb[]>([{ label: 'Frame.io', params: {} }]);
  const [items, setItems] = useState<BrowseItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) setTrail([{ label: 'Frame.io', params: {} }]);
  }, [isOpen]);

  const here = trail[trail.length - 1];
  useEffect(() => {
    if (!isOpen) return;
    let live = true;
    setItems(null);
    setError(null);
    frameioApi
      .browse(here.params)
      .then((r) => live && setItems(r.items))
      .catch((err) => live && setError(err instanceof Error ? err.message : 'Could not load Frame.io'));
    return () => {
      live = false;
    };
  }, [isOpen, here]);

  const open = (item: BrowseItem) => {
    if (item.kind === 'file') return onPick(item.id, item.name);
    const params = item.kind === 'workspace' ? { workspace_id: item.id } : item.kind === 'project' ? { project_id: item.id } : { folder_id: item.id };
    setTrail((t) => [...t, { label: item.name, params }]);
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Pick a Frame.io video" description="Browse to the file the client reviews." maxWidth="lg">
      <nav className="mb-3 flex flex-wrap items-center gap-1 text-[12.5px] font-semibold text-[var(--tm-ink-muted)]" aria-label="Location">
        {trail.map((c, i) => (
          <React.Fragment key={i}>
            {i > 0 && <ChevronRight className="h-3 w-3" />}
            <button type="button" className="hover:text-[var(--tm-ink)] hover:underline" onClick={() => setTrail((t) => t.slice(0, i + 1))}>
              {c.label}
            </button>
          </React.Fragment>
        ))}
      </nav>
      {error ? (
        <p className="tm-error px-4 py-3 text-xs font-semibold">{error}</p>
      ) : !items ? (
        <p className="text-[13px] text-[var(--tm-ink-muted)]">Loading…</p>
      ) : items.length === 0 ? (
        <p className="text-[13px] text-[var(--tm-ink-muted)]">Nothing here.</p>
      ) : (
        <ul className="max-h-[50vh] space-y-1 overflow-y-auto">
          {items.map((it) => (
            <li key={it.id}>
              <button
                type="button"
                onClick={() => open(it)}
                className="flex w-full items-center gap-3 rounded-[var(--tm-radius-md)] px-3 py-2 text-left hover:bg-[var(--tm-bg-sunken)]"
              >
                {it.kind === 'file' ? <FileVideo className="h-4 w-4 shrink-0 text-[var(--tm-primary-dark)]" /> : <Folder className="h-4 w-4 shrink-0 text-[var(--tm-ink-muted)]" />}
                <span className="min-w-0 flex-1 truncate text-[13.5px] font-semibold text-[var(--tm-ink)]">{it.name}</span>
                {it.kind !== 'file' && <ChevronRight className="h-4 w-4 shrink-0 text-[var(--tm-ink-muted)]" />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
};

/** "Link Frame.io video" on the task page: paste the address or pick the file. Whoever may edit the task can link and unlink. */
export const FrameioLinkCard: React.FC<{ task: ApiTask; canEdit: boolean; onChanged: (task: ApiTask) => void }> = ({ task, canEdit, onChanged }) => {
  const confirm = useConfirm();
  const [adding, setAdding] = useState(false);
  const [picking, setPicking] = useState(false);
  const [url, setUrl] = useState('');
  const link = task.frameio;
  if (!link && !canEdit) return null;

  const doLink = async (input: { url?: string; file_id?: string }, label: string) => {
    const ok = await confirm({
      title: 'Link this Frame.io video?',
      message: `${label} is linked to this task. Comments from clients on it will be added here as changes to make, and the assignee and head are told.`,
      confirmLabel: 'Link video',
      action: async () => onChanged(await frameioApi.link(task.id, input)),
      successTitle: 'Video linked'
    });
    if (ok) {
      setAdding(false);
      setPicking(false);
      setUrl('');
    }
  };

  const unlink = () =>
    confirm({
      title: 'Unlink the Frame.io video?',
      message: 'New client comments stop arriving on this task. The changes already collected stay.',
      confirmLabel: 'Unlink',
      danger: true,
      action: async () => onChanged(await frameioApi.unlink(task.id)),
      successTitle: 'Video unlinked'
    });

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <CardTitle className="text-base font-extrabold">Frame.io video</CardTitle>
            <CardDescription>Client comments on this video become changes to make.</CardDescription>
          </div>
          {canEdit && task.status !== 'approved' && (
            <div className="flex flex-wrap items-center gap-2">
              {link && (
                <Button size="sm" variant="ghost" className="text-[var(--tm-danger)]" onClick={unlink}>
                  <Unlink className="mr-1.5 h-4 w-4" /> Unlink
                </Button>
              )}
              <Button size="sm" variant="outline" leftIcon={<Link2 className="h-4 w-4" />} onClick={() => setAdding((v) => !v)}>
                {link ? 'Change video' : 'Link Frame.io video'}
              </Button>
            </div>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {link ? (
          <a
            href={link.view_url || undefined}
            target="_blank"
            rel="noreferrer"
            className="inline-flex max-w-full items-center gap-2 rounded-[var(--tm-radius-md)] bg-[var(--tm-card-muted)] px-4 py-3 text-[13.5px] font-bold text-[var(--tm-ink)] hover:underline"
          >
            <FileVideo className="h-4 w-4 shrink-0 text-[var(--tm-primary-dark)]" />
            <span className="truncate">{link.name || 'Frame.io video'}</span>
            {link.view_url && <ExternalLink className="h-3.5 w-3.5 shrink-0" />}
          </a>
        ) : (
          !adding && <p className="text-[13px] text-[var(--tm-ink-muted)]">No video linked yet.</p>
        )}
        {adding && (
          <div className="space-y-3 rounded-[var(--tm-radius-md)] bg-[var(--tm-card-muted)] p-3">
            <Input label="Paste the Frame.io link" placeholder="https://next.frame.io/project/…/view/…" value={url} onChange={(e) => setUrl(e.target.value)} />
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" disabled={!url.trim()} onClick={() => void doLink({ url: url.trim() }, 'This video')}>
                Link video
              </Button>
              <span className="text-[12px] text-[var(--tm-ink-muted)]">or</span>
              <Button size="sm" variant="outline" onClick={() => setPicking(true)}>
                Pick file from Frame.io
              </Button>
            </div>
          </div>
        )}
      </CardContent>
      <PickFileModal isOpen={picking} onClose={() => setPicking(false)} onPick={(id, name) => void doLink({ file_id: id }, `“${name}”`)} />
    </Card>
  );
};
