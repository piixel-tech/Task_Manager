import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { format, parseISO } from 'date-fns';
import { Archive, Copy, Download, File as FileIcon, FileText, Film, FolderUp, Image as ImageIcon, LayoutGrid, Link2, List, Music, Palette, Pencil, Search, Trash2, Upload, X } from 'lucide-react';
import { Avatar } from '../../components/ui/Avatar';
import { Button } from '../../components/ui/Button';
import { DocumentPreview } from '../../components/ui/FilePreviewHost';
import { kindOfFile } from '../../components/ui/filePreviewKinds';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import { Input, Textarea } from '../../components/ui/Input';
import { Modal } from '../../components/ui/Modal';
import { Select } from '../../components/ui/Select';
import { SkeletonRows } from '../../components/ui/Skeleton';
import { useConfirm } from '../../hooks/useConfirm';
import { useAuthStore } from '../../store/authStore';
import { toast } from '../../store/useToastStore';
import { socket } from '../../services/socket';
import { isJobCancelled, JobCancelled } from '../../services/jobs';
import { assetApi as attachmentApi, type Asset as Attachment } from '../../services/http/taskApi';
import type { DriveKind } from '../../services/http/googleApi';
import { AttachMenu } from '../google/AttachMenu';
import { DriveKindIcon } from '../google/DriveKindIcon';
import { KIND_LABEL } from '../google/googleUtils';
import { assetApi, assetUrl, collectDropped, type AssetGroup, type AssetsPage, type DumpAsset, type DumpFile } from '../../services/http/assetApi';

const PAGE = 60;

const GROUPS: { value: '' | AssetGroup; label: string }[] = [
  { value: '', label: 'Any type' },
  { value: 'video', label: 'Video' },
  { value: 'image', label: 'Images' },
  { value: 'audio', label: 'Audio' },
  { value: 'document', label: 'Documents' },
  { value: 'design', label: 'Design files' },
  { value: 'archive', label: 'Archives' },
  { value: 'link', label: 'Links' },
  { value: 'other', label: 'Other' }
];

const ICON: Record<AssetGroup, React.ElementType> = { video: Film, image: ImageIcon, audio: Music, document: FileText, design: Palette, archive: Archive, link: Link2, other: FileIcon };

/** "1.4 GB", "820 KB". */
export const bytesText = (n: number): string => {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u++;
  }
  return `${v >= 100 || u === 0 ? Math.round(v) : v.toFixed(1)} ${units[u]}`;
};

/** What a link to something in Google is, read from its address; null for any other link. */
export const googleKind = (url: string | null): DriveKind | null => {
  if (!url) return null;
  if (/^https:\/\/docs\.google\.com\/document\//.test(url)) return 'document';
  if (/^https:\/\/docs\.google\.com\/spreadsheets\//.test(url)) return 'spreadsheet';
  if (/^https:\/\/docs\.google\.com\/presentation\//.test(url)) return 'presentation';
  if (/^https:\/\/drive\.google\.com\/drive\/(u\/\d+\/)?folders\//.test(url)) return 'folder';
  return /^https:\/\/(drive|docs)\.google\.com\//.test(url) ? 'other' : null;
};

/** "Google Doc", "Google Sheet"…, else "Link". */
const linkLabel = (a: DumpAsset) => {
  const kind = googleKind(a.url);
  return kind ? KIND_LABEL[kind] : 'Link';
};

const Thumb: React.FC<{ a: DumpAsset; large?: boolean }> = ({ a, large }) => {
  const Icon = ICON[a.group] ?? FileIcon;
  if (a.group === 'image' && a.file_url) {
    return <img src={assetUrl(a.file_url)} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" />;
  }
  const google = a.source === 'link' ? googleKind(a.url) : null;
  if (google) {
    return (
      <span className="grid h-full w-full place-items-center bg-[var(--tm-primary-softer)]">
        <DriveKindIcon kind={google} className={`${large ? 'h-10 w-10' : 'h-5 w-5'} text-[var(--tm-primary-dark)]`} />
      </span>
    );
  }
  return (
    <span className="grid h-full w-full place-items-center bg-[var(--tm-card-muted)] text-[var(--tm-ink-soft)]">
      <Icon className={large ? 'h-10 w-10' : 'h-5 w-5'} />
    </span>
  );
};

/** The preview window: the picture, video, audio or PDF itself (from the app, whichever drive it is kept on), its details, and what you may do with it. */
const PreviewModal: React.FC<{ asset: DumpAsset | null; onClose: () => void; onChanged: () => void; linkTo: (a: DumpAsset) => string }> = ({ asset, onClose, onChanged, linkTo }) => {
  const confirm = useConfirm();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  useEffect(() => {
    setEditing(false);
    if (asset) {
      setName(asset.name);
      setNote(asset.note);
    }
  }, [asset]);
  if (!asset) return null;
  const src = assetUrl(asset.file_url);
  const kind = kindOfFile(asset);
  const drawn = asset.file_url && (kind === 'docx' || kind === 'xlsx' || kind === 'csv' || kind === 'text') ? kind : null;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(asset.source === 'link' && asset.url ? asset.url : linkTo(asset));
      toast.success('Link copied');
    } catch {
      toast.error('Could not copy the link');
    }
  };
  const save = async () => {
    const ok = await confirm({
      title: `Save changes to “${asset.name}”?`,
      message: 'The name and note change for everyone who can open it.',
      confirmLabel: 'Save',
      action: async () => void (await assetApi.edit(asset.id, { name: name.trim(), note })),
      successTitle: 'Saved'
    });
    if (ok) {
      setEditing(false);
      onChanged();
    }
  };
  const remove = async () => {
    const ok = await confirm({
      title: `Delete “${asset.name}”?`,
      message: 'It leaves the Assets Dump and waits in the Trash for 30 days. An admin can bring it back; after that it is gone for good.',
      confirmLabel: 'Delete',
      danger: true,
      action: async () => void (await assetApi.remove(asset.id)),
      successTitle: 'Moved to the Trash'
    });
    if (ok) {
      onClose();
      onChanged();
    }
  };

  return (
    <Modal isOpen onClose={onClose} title={asset.name} maxWidth="3xl">
      <div className="space-y-4">
        <div className="flex min-h-[200px] items-center justify-center overflow-hidden rounded-[var(--tm-radius-md)] bg-[var(--tm-card-muted)]">
          {asset.group === 'image' && asset.file_url ? (
            <img src={src} alt={asset.name} className="max-h-[60vh] w-full object-contain" />
          ) : asset.group === 'video' && asset.file_url ? (
            <video src={src} controls preload="metadata" className="max-h-[60vh] w-full" />
          ) : asset.group === 'audio' && asset.file_url ? (
            <audio src={src} controls className="w-full p-6" />
          ) : asset.mime === 'application/pdf' && asset.file_url ? (
            <iframe src={src} title={asset.name} className="h-[60vh] w-full" />
          ) : drawn ? (
            <DocumentPreview url={asset.file_url!} name={asset.name} kind={drawn} />
          ) : (
            <div className="p-10 text-center text-[13px] text-[var(--tm-ink-muted)]">
              <div className="mx-auto mb-3 h-14 w-14">
                <Thumb a={asset} large />
              </div>
              {asset.source === 'link' ? 'A link: it opens in a new tab.' : 'No preview for this kind of file. Download it to open it.'}
            </div>
          )}
        </div>

        <dl className="grid gap-3 text-[13px] sm:grid-cols-2">
          <div>
            <dt className="text-[11px] font-bold uppercase tracking-[0.14em] text-[var(--tm-ink-muted)]">Uploaded by</dt>
            <dd className="mt-0.5 flex items-center gap-2 font-semibold text-[var(--tm-ink)]">
              {asset.uploaded_by && <Avatar name={asset.uploaded_by.name} src={asset.uploaded_by.avatar_url ?? undefined} size="xs" />}
              {asset.uploaded_by?.name ?? 'Someone who left'} · {format(parseISO(asset.created_at), 'd MMM yyyy, h:mm a')}
            </dd>
          </div>
          <div>
            <dt className="text-[11px] font-bold uppercase tracking-[0.14em] text-[var(--tm-ink-muted)]">Details</dt>
            <dd className="mt-0.5 font-semibold text-[var(--tm-ink)]">
              {asset.source === 'link' ? linkLabel(asset) : `${bytesText(asset.size)} · ${asset.mime || 'file'}`} · {asset.subfolder_name}
              {asset.folder && ` · ${asset.folder}`}
            </dd>
          </div>
          <div>
            <dt className="text-[11px] font-bold uppercase tracking-[0.14em] text-[var(--tm-ink-muted)]">Kept in</dt>
            <dd className="mt-0.5 break-all font-semibold text-[var(--tm-ink)]">{asset.source === 'drive' ? "Uploader's Google Drive" : asset.source === 'storage' ? 'Company storage' : asset.url}</dd>
          </div>
        </dl>

        {editing ? (
          <div className="space-y-3">
            <Input label={asset.source === 'link' ? 'Title (optional)' : 'Name'} value={name} onChange={(e) => setName(e.target.value)} maxLength={200} />
            <Textarea label="Note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} />
          </div>
        ) : (
          <div className="space-y-2">
            {asset.tags.length > 0 && (
              <ul className="flex flex-wrap gap-1.5" aria-label="Tags">
                {asset.tags.map((t) => (
                  <li key={t} className="rounded-full bg-[var(--tm-primary-soft)] px-2.5 py-0.5 text-[12px] font-semibold text-[var(--tm-primary-dark)]">
                    {t}
                  </li>
                ))}
              </ul>
            )}
            {asset.note && <p className="whitespace-pre-wrap text-[13.5px] text-[var(--tm-ink-soft)]">{asset.note}</p>}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--tm-border)] pt-4">
          <Button variant="outline" size="sm" onClick={copy} leftIcon={<Copy className="h-4 w-4" />}>
            Copy link
          </Button>
          {asset.source === 'link' ? (
            <a href={asset.url ?? '#'} target="_blank" rel="noreferrer noopener">
              <Button size="sm" leftIcon={<Link2 className="h-4 w-4" />}>
                Open link
              </Button>
            </a>
          ) : (
            <a href={`${src}&download=true`} download={asset.name}>
              <Button size="sm" leftIcon={<Download className="h-4 w-4" />}>
                Download
              </Button>
            </a>
          )}
          {asset.can_delete &&
            (editing ? (
              <>
                <Button variant="ghost" size="sm" onClick={() => setEditing(false)}>
                  Cancel
                </Button>
                <Button size="sm" onClick={() => void save()} disabled={asset.source !== 'link' && !name.trim()}>
                  Save
                </Button>
              </>
            ) : (
              <>
                <Button variant="outline" size="sm" onClick={() => setEditing(true)} leftIcon={<Pencil className="h-4 w-4" />}>
                  Edit
                </Button>
                <Button variant="danger" size="sm" onClick={() => void remove()} leftIcon={<Trash2 className="h-4 w-4" />}>
                  Delete
                </Button>
              </>
            ))}
        </div>
      </div>
    </Modal>
  );
};

/**
 * The Assets Dump of a subfolder (or of a whole project): raw files and links that may be needed later (old footage, shoot files, brand files,
 * references), kept apart from requirements and deliverables so laptops can be cleared. Upload files or whole folders (drag and drop works),
 * add links, search and filter, preview, download, copy a link. Files go to the uploader's Google Drive when it is connected.
 */
export const AssetsDump: React.FC<{ projectId: string; subfolderId?: string; subfolders: { id: string; name: string }[] }> = ({ projectId, subfolderId, subfolders }) => {
  const confirm = useConfirm();
  const role = useAuthStore((s) => s.user?.role);
  const base = role === 'admin' ? '/admin' : '/app';
  const [view, setView] = useState<'grid' | 'list'>(() => (localStorage.getItem('tm-assets-view') === 'list' ? 'list' : 'grid'));
  const [typed, setTyped] = useState('');
  const [q, setQ] = useState('');
  const [type, setType] = useState('');
  const [tag, setTag] = useState('');
  const [uploader, setUploader] = useState('');
  const [sort, setSort] = useState<'new' | 'old' | 'name' | 'size'>('new');
  const [page, setPage] = useState<AssetsPage | null>(null);
  const [items, setItems] = useState<DumpAsset[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [target, setTarget] = useState(subfolderId ?? subfolders[0]?.id ?? '');
  const [open, setOpen] = useState<DumpAsset | null>(null);
  const [linking, setLinking] = useState(false);
  const [link, setLink] = useState({ url: '', name: '', note: '' });
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const wanted = useRef(new URLSearchParams(window.location.search).get('asset'));

  useEffect(() => {
    const t = window.setTimeout(() => setQ(typed.trim()), 300);
    return () => window.clearTimeout(t);
  }, [typed]);
  useEffect(() => localStorage.setItem('tm-assets-view', view), [view]);

  const scope = useMemo(() => (subfolderId ? { subfolder_id: subfolderId } : { project_id: projectId }), [subfolderId, projectId]);
  const run = useRef(0);
  const load = useCallback(
    async (skip = 0) => {
      const mine = ++run.current;
      try {
        const p = await assetApi.list({ ...scope, q: q || undefined, type: type || undefined, tag: tag || undefined, uploader: uploader || undefined, sort, limit: PAGE, skip });
        if (mine !== run.current) return;
        setPage(p);
        setItems((cur) => (skip === 0 ? p.items : [...cur, ...p.items]));
        setError(null);
      } catch (err) {
        if (mine === run.current) setError(err instanceof Error ? err.message : 'Could not load the Assets Dump');
      }
    },
    [scope, q, type, tag, uploader, sort]
  );
  useEffect(() => {
    void load(0);
  }, [load]);

  // Anyone adding, changing or deleting here shows up for everyone with it open; and after the connection comes back.
  useEffect(() => {
    const reload = () => void load(0);
    const offs = [
      socket.on('subfolder:changed', (e: { area?: string; subfolder_id?: string; project_id?: string }) => {
        if (e?.area !== 'assets') return;
        if (subfolderId ? e.subfolder_id === subfolderId : e.project_id === projectId) reload();
      }),
      socket.on('socket:reconnected', reload)
    ];
    return () => offs.forEach((off) => off());
  }, [load, subfolderId, projectId]);

  // A copied link opens the item.
  useEffect(() => {
    if (!wanted.current || items.length === 0) return;
    const found = items.find((a) => a.id === wanted.current);
    if (found) {
      setOpen(found);
      wanted.current = null;
    }
  }, [items]);

  const linkTo = (a: DumpAsset) => `${window.location.origin}${base}/projects/${a.project_id}?tab=assets&asset=${a.id}`;
  const targetName = subfolders.find((s) => s.id === target)?.name ?? 'this subfolder';

  const begin = async (files: DumpFile[]) => {
    if (files.length === 0) return;
    if (!target) return toast.error('Pick a subfolder to upload to');
    const total = files.reduce((n, f) => n + f.file.size, 0);
    const where = page?.drive ? 'your Google Drive (Project / Subfolder / Assets Dump)' : "the app's storage (Google Drive is not connected)";
    await confirm({
      title: `Upload ${files.length} ${files.length === 1 ? 'file' : 'files'} (${bytesText(total)}) to “${targetName}”?`,
      message: `They are saved in ${where}. The team can see them in this Assets Dump. A progress card shows how far it has got; you can pause it.`,
      confirmLabel: 'Upload',
      action: async () => {
        void assetApi
          .upload(files, target)
          .then((saved) => {
            toast.success(saved.length === 1 ? 'Uploaded' : `${saved.length} files uploaded`);
            void load(0);
          })
          .catch((err) => {
            if (!isJobCancelled(err)) toast.error('Upload stopped', err instanceof Error ? err.message : undefined);
          });
      }
    });
  };

  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (!page?.can_add) return toast.error('You can only view this Assets Dump');
    const files = await collectDropped(e.dataTransfer.items, e.dataTransfer.files);
    void begin(files);
  };

  /** Files picked or created in Google (see AttachMenu) join the dump as links: they stay in Google, nothing is copied. */
  const addGoogle = async (files: Attachment[]) => {
    const forget = () => files.forEach((f) => void attachmentApi.remove(f.id).catch(() => undefined)); // the picker's own records
    const ok =
      !!target &&
      (await confirm({
        title: files.length === 1 ? `Add “${files[0].name}” to the Assets Dump?` : `Add ${files.length} Google files to the Assets Dump?`,
        message: `The team can find ${files.length === 1 ? 'it' : 'them'} in “${targetName}”. Who can open a file is still set by its sharing in Google Drive.`,
        confirmLabel: 'Add',
        action: async () => {
          for (const f of files) await assetApi.addLink({ subfolder_id: target, url: f.url, name: f.name.slice(0, 200) });
        }
      }));
    forget();
    if (!ok) throw new JobCancelled(); // keeps the picker from saying it was added
    void load(0);
  };

  const addLink = async () => {
    const ok = await confirm({
      title: 'Add this link to the Assets Dump?',
      message: `The team can open it from “${targetName}”.`,
      confirmLabel: 'Add link',
      action: async () => void (await assetApi.addLink({ subfolder_id: target, url: link.url.trim(), name: link.name.trim(), note: link.note })),
      successTitle: 'Link added'
    });
    if (ok) {
      setLinking(false);
      setLink({ url: '', name: '', note: '' });
      void load(0);
    }
  };

  const filtered = !!(q || type || tag || uploader);
  const hint = page?.drive
    ? 'New files are saved to your Google Drive in Project / Subfolder / Assets Dump.'
    : 'Google Drive is not connected: files up to 200 MB are kept in the app. Connect Google in Settings > Connected apps for bigger ones.';

  return (
    <div className="space-y-5" onDragOver={(e) => (e.preventDefault(), page?.can_add && setDragging(true))} onDragLeave={(e) => e.currentTarget === e.target && setDragging(false)} onDrop={(e) => void onDrop(e)}>
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <CardTitle className="text-base font-extrabold">Assets Dump</CardTitle>
              <CardDescription>Raw files and links for later. Clear your laptop.</CardDescription>
            </div>
            {page && (
              <span className="rounded-full bg-[var(--tm-card-muted)] px-3 py-1 text-[12px] font-semibold text-[var(--tm-ink-soft)]" title="Space used by everything in this Assets Dump">
                {bytesText(page.used_bytes)} used · {page.count} {page.count === 1 ? 'item' : 'items'}
              </span>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {page?.can_add && (
            <div className={`rounded-[var(--tm-radius-md)] border-2 border-dashed px-4 py-5 text-center transition-colors ${dragging ? 'border-[var(--tm-primary)] bg-[var(--tm-primary-soft)]' : 'border-[var(--tm-border)]'}`}>
              <p className="text-[13.5px] font-semibold text-[var(--tm-ink)]">Drop files or folders here</p>
              <p className="mt-0.5 text-[12px] text-[var(--tm-ink-muted)]">{hint}</p>
              <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                {!subfolderId && subfolders.length > 1 && (
                  <div className="w-52">
                    <Select aria-label="Upload to" value={target} onChange={(e) => setTarget(e.target.value)} options={subfolders.map((s) => ({ value: s.id, label: s.name }))} />
                  </div>
                )}
                <Button size="sm" onClick={() => fileInput.current?.click()} leftIcon={<Upload className="h-4 w-4" />}>
                  Upload files
                </Button>
                <Button size="sm" variant="outline" onClick={() => folderInput.current?.click()} leftIcon={<FolderUp className="h-4 w-4" />}>
                  Upload folder
                </Button>
                <Button size="sm" variant="outline" onClick={() => setLinking(true)} leftIcon={<Link2 className="h-4 w-4" />}>
                  Add link
                </Button>
                <AttachMenu label="From Google" onAdded={addGoogle} />
              </div>
              <input ref={fileInput} type="file" multiple hidden onChange={(e) => (void begin(Array.from(e.target.files ?? []).map((file) => ({ file, folder: '' }))), (e.target.value = ''))} />
              <input
                ref={folderInput}
                type="file"
                hidden
                {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
                onChange={(e) => {
                  void collectDropped(null, e.target.files).then(begin);
                  e.target.value = '';
                }}
              />
            </div>
          )}

          <div className={`grid gap-2 ${page?.tags.length ? 'sm:grid-cols-[minmax(0,1fr)_repeat(4,150px)_auto]' : 'sm:grid-cols-[minmax(0,1fr)_repeat(3,150px)_auto]'}`}>
            <Input aria-label="Search the Assets Dump" placeholder="Search name or note" value={typed} onChange={(e) => setTyped(e.target.value)} leftIcon={<Search className="h-4 w-4" />} />
            <Select aria-label="Filter by type" value={type} onChange={(e) => setType(e.target.value)} options={GROUPS} />
            {/* Only older items have tags (they can no longer be added). */}
            {!!page?.tags.length && <Select aria-label="Filter by tag" value={tag} onChange={(e) => setTag(e.target.value)} options={[{ value: '', label: 'Any tag' }, ...page.tags.map((t) => ({ value: t, label: t }))]} />}
            <Select aria-label="Filter by uploader" value={uploader} onChange={(e) => setUploader(e.target.value)} options={[{ value: '', label: 'Anyone' }, ...(page?.uploaders ?? []).map((u) => ({ value: u.id, label: u.name }))]} />
            <Select
              aria-label="Sort"
              value={sort}
              onChange={(e) => setSort(e.target.value as typeof sort)}
              options={[
                { value: 'new', label: 'Newest' },
                { value: 'old', label: 'Oldest' },
                { value: 'name', label: 'Name' },
                { value: 'size', label: 'Largest' }
              ]}
            />
            <div className="flex items-center gap-1 rounded-full bg-[var(--tm-card-muted)] p-1" role="group" aria-label="View">
              {(['grid', 'list'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={view === v}
                  aria-label={v === 'grid' ? 'Grid view' : 'List view'}
                  onClick={() => setView(v)}
                  className={`grid h-8 w-8 place-items-center rounded-full ${view === v ? 'bg-[var(--tm-solid)] text-[var(--tm-solid-ink)]' : 'text-[var(--tm-ink-soft)]'}`}
                >
                  {v === 'grid' ? <LayoutGrid className="h-4 w-4" /> : <List className="h-4 w-4" />}
                </button>
              ))}
            </div>
          </div>
          {filtered && (
            <button type="button" className="inline-flex items-center gap-1 text-[12px] font-semibold text-[var(--tm-ink-muted)] hover:text-[var(--tm-ink)]" onClick={() => (setTyped(''), setType(''), setTag(''), setUploader(''))}>
              <X className="h-3.5 w-3.5" /> Clear search and filters
            </button>
          )}

          {error ? (
            <div className="tm-error px-4 py-3 text-xs font-semibold">{error}</div>
          ) : !page ? (
            <SkeletonRows count={4} />
          ) : items.length === 0 ? (
            <EmptyState size="compact" title={filtered ? 'Nothing matches' : 'Nothing here yet'} description={filtered ? 'Try other words or clear the filters.' : 'Drop shoot files, old footage, brand files or references here.'} />
          ) : view === 'grid' ? (
            <ul className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
              {items.map((a) => (
                <li key={a.id}>
                  <button type="button" onClick={() => setOpen(a)} className="group block w-full overflow-hidden rounded-[var(--tm-radius-md)] border border-[var(--tm-border)] bg-[var(--tm-card)] text-left transition hover:border-[var(--tm-primary)]">
                    <span className="block aspect-[4/3] w-full overflow-hidden">
                      <Thumb a={a} large />
                    </span>
                    <span className="block space-y-1 p-2.5">
                      <span className="block truncate text-[13px] font-bold text-[var(--tm-ink)]" title={a.name}>
                        {a.name}
                      </span>
                      <span className="flex items-center justify-between gap-2 text-[11.5px] text-[var(--tm-ink-muted)]">
                        <span>{a.source === 'link' ? linkLabel(a) : bytesText(a.size)}</span>
                        <span>{format(parseISO(a.created_at), 'd MMM yyyy')}</span>
                      </span>
                      {a.tags.length > 0 && (
                        <span className="flex flex-wrap gap-1">
                          {a.tags.slice(0, 3).map((t) => (
                            <span key={t} className="rounded-full bg-[var(--tm-primary-soft)] px-2 py-px text-[10.5px] font-semibold text-[var(--tm-primary-dark)]">
                              {t}
                            </span>
                          ))}
                        </span>
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <div className="overflow-x-auto">
              <table className="tm-stack w-full min-w-[640px] text-left text-[13px]">
                <thead>
                  <tr className="text-[11px] font-bold uppercase tracking-[0.14em] text-[var(--tm-ink-muted)]">
                    <th className="py-2 pr-3 font-bold">Name</th>
                    <th className="py-2 pr-3 font-bold">Tags</th>
                    <th className="py-2 pr-3 font-bold">Uploaded by</th>
                    <th className="py-2 pr-3 font-bold">Date</th>
                    <th className="py-2 text-right font-bold">Size</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--tm-border)]">
                  {items.map((a) => {
                    const Icon = ICON[a.group] ?? FileIcon;
                    return (
                      <tr key={a.id} className="cursor-pointer hover:bg-[var(--tm-bg-sunken)]" onClick={() => setOpen(a)}>
                        <td className="max-w-[18rem] py-2.5 pr-3">
                          <span className="flex items-center gap-2 font-semibold text-[var(--tm-ink)]">
                            <Icon className="h-4 w-4 shrink-0 text-[var(--tm-ink-soft)]" />
                            <span className="truncate">{a.name}</span>
                          </span>
                          {a.folder && <span className="block truncate pl-6 text-[11.5px] text-[var(--tm-ink-muted)]">{a.folder}</span>}
                        </td>
                        <td className="py-2.5 pr-3 text-[12px] text-[var(--tm-ink-soft)]">{a.tags.join(', ') || '—'}</td>
                        <td className="py-2.5 pr-3">{a.uploaded_by?.name ?? '—'}</td>
                        <td className="whitespace-nowrap py-2.5 pr-3 tabular-nums text-[var(--tm-ink-soft)]">{format(parseISO(a.created_at), 'd MMM yyyy')}</td>
                        <td className="whitespace-nowrap py-2.5 text-right tabular-nums text-[var(--tm-ink-soft)]">{a.source === 'link' ? linkLabel(a) : bytesText(a.size)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {page && items.length < page.total && (
            <div className="flex justify-center">
              <Button
                variant="outline"
                size="sm"
                isLoading={loadingMore}
                onClick={async () => {
                  setLoadingMore(true);
                  await load(items.length);
                  setLoadingMore(false);
                }}
              >
                Show more ({page.total - items.length} left)
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      <PreviewModal asset={open} onClose={() => setOpen(null)} onChanged={() => void load(0)} linkTo={linkTo} />

      <Modal isOpen={linking} onClose={() => setLinking(false)} title="Add a link" description="A reference, a shared folder, a video: anything with an address." maxWidth="lg">
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void addLink();
          }}
        >
          {!subfolderId && subfolders.length > 1 && <Select label="Subfolder" value={target} onChange={(e) => setTarget(e.target.value)} options={subfolders.map((s) => ({ value: s.id, label: s.name }))} />}
          <Input label="Address" placeholder="https://…" value={link.url} onChange={(e) => setLink({ ...link, url: e.target.value })} autoFocus required />
          <Input label="Title (optional)" placeholder="Left empty, the site's name is shown" value={link.name} onChange={(e) => setLink({ ...link, name: e.target.value })} maxLength={200} />
          <Textarea label="Note" rows={2} value={link.note} onChange={(e) => setLink({ ...link, note: e.target.value })} maxLength={1000} />
          <div className="flex justify-end gap-3 border-t border-[var(--tm-border)] pt-4">
            <Button type="button" variant="outline" onClick={() => setLinking(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!link.url.trim()}>
              Add link
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
