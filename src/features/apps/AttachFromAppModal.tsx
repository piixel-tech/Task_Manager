import React, { useEffect, useState } from 'react';
import { ChevronRight, FileText, Folder, Link2 } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Modal } from '../../components/ui/Modal';
import { appLinksApi, type LinkApp, type LinkInput, type LinkSource, type PickItem } from '../../services/http/appLinksApi';

type Crumb = { label: string; params: Record<string, string> };

/** What was chosen: what the server needs, plus a name to show before it has read the real one. */
export interface Picked {
  input: LinkInput;
  app: string;
  label: string;
}

/** Browse an app's files, one level at a time. A folder-like row opens with `{ <kind>_id: id }`; a file is picked. */
const Browser: React.FC<{ app: LinkApp; source: LinkSource; onPick: (id: string, name: string) => void }> = ({ app, source, onPick }) => {
  const [trail, setTrail] = useState<Crumb[]>([{ label: app.name, params: {} }]);
  const [items, setItems] = useState<PickItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const here = trail[trail.length - 1];

  useEffect(() => {
    let live = true;
    setItems(null);
    setError(null);
    appLinksApi
      .browse(app.key, here.params, source)
      .then((r) => live && setItems(r.items))
      .catch((err) => live && setError(err instanceof Error ? err.message : 'Could not load the files'));
    return () => {
      live = false;
    };
  }, [app.key, source, here]);

  const open = (item: PickItem) => {
    if (item.kind === 'file') return onPick(item.id, item.name);
    setTrail((t) => [...t, { label: item.name, params: { [`${item.kind}_id`]: item.id } }]);
  };

  return (
    <div>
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
                {it.kind === 'file' ? <FileText className="h-4 w-4 shrink-0 text-[var(--tm-primary-dark)]" /> : <Folder className="h-4 w-4 shrink-0 text-[var(--tm-ink-muted)]" />}
                <span className="min-w-0 flex-1 truncate text-[13.5px] font-semibold text-[var(--tm-ink)]">{it.name}</span>
                {it.kind !== 'file' && <ChevronRight className="h-4 w-4 shrink-0 text-[var(--tm-ink-muted)]" />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

/** "Attach from app": choose one of the company's connected apps, then paste a link or pick a file. Works for any app, so a new one needs no change here. */
export const AttachFromAppModal: React.FC<{ isOpen: boolean; onClose: () => void; onPicked: (picked: Picked) => void }> = ({ isOpen, onClose, onPicked }) => {
  const [apps, setApps] = useState<LinkApp[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [app, setApp] = useState<LinkApp | null>(null);
  const [source, setSource] = useState<LinkSource>('company');
  const [browsing, setBrowsing] = useState(false);
  const [url, setUrl] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    let live = true;
    setApp(null);
    setSource('company');
    setBrowsing(false);
    setUrl('');
    setError(null);
    setApps(null);
    appLinksApi
      .apps()
      .then((list) => {
        if (!live) return;
        setApps(list);
        if (list.length === 1) pickApp(list[0]);
      })
      .catch((err) => live && setError(err instanceof Error ? err.message : 'Could not load the connected apps'));
    return () => {
      live = false;
    };
  }, [isOpen]);

  const pickApp = (a: LinkApp) => {
    setApp(a);
    setSource(a.sources[0] ?? 'company');
  };

  /** "Company" or "My Frame.io", shown when this person can attach through both. */
  const sourceLabel = (a: LinkApp, s: LinkSource) => (s === 'company' ? 'Company' : `My ${a.name}`);
  const named = (a: LinkApp) => (a.sources.length > 1 ? `${a.name} (${source === 'company' ? 'company' : 'mine'})` : a.name);

  const finish = (picked: Picked) => {
    onPicked(picked);
    onClose();
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={app ? `Attach from ${app.name}` : 'Attach from app'} description={app ? 'Paste the link, or pick the file.' : 'Choose a connected app.'} maxWidth="lg">
      {error ? (
        <p className="tm-error px-4 py-3 text-xs font-semibold">{error}</p>
      ) : !apps ? (
        <p className="text-[13px] text-[var(--tm-ink-muted)]">Loading…</p>
      ) : apps.length === 0 ? (
        <p className="text-[13px] leading-relaxed text-[var(--tm-ink-muted)]">No apps are connected yet. An admin can connect them in Settings &gt; Connected apps.</p>
      ) : !app ? (
        <ul className="space-y-2">
          {apps.map((a) => (
            <li key={a.key}>
              <button
                type="button"
                onClick={() => pickApp(a)}
                className="flex w-full items-center gap-3 rounded-[var(--tm-radius-md)] bg-[var(--tm-card-muted)] px-4 py-3 text-left hover:bg-[var(--tm-bg-sunken)]"
              >
                <Link2 className="h-4 w-4 shrink-0 text-[var(--tm-primary-dark)]" />
                <span className="min-w-0 flex-1 truncate text-[14px] font-bold text-[var(--tm-ink)]">{a.name}</span>
                <ChevronRight className="h-4 w-4 shrink-0 text-[var(--tm-ink-muted)]" />
              </button>
            </li>
          ))}
        </ul>
      ) : browsing ? (
        <Browser app={app} source={source} onPick={(id, name) => finish({ input: { provider: app.key, external_id: id, source }, app: named(app), label: name })} />
      ) : (
        <div className="space-y-3">
          {app.sources.length > 1 && (
            <div role="radiogroup" aria-label="Which connection" className="inline-flex rounded-[var(--tm-radius-md)] bg-[var(--tm-card-muted)] p-1">
              {app.sources.map((s) => (
                <button
                  key={s}
                  type="button"
                  role="radio"
                  aria-checked={source === s}
                  onClick={() => setSource(s)}
                  className={`rounded-[var(--tm-radius-sm)] px-3 py-1.5 text-[13px] font-bold ${source === s ? 'bg-[var(--tm-card)] text-[var(--tm-ink)] shadow-sm' : 'text-[var(--tm-ink-muted)] hover:text-[var(--tm-ink)]'}`}
                >
                  {sourceLabel(app, s)}
                </button>
              ))}
            </div>
          )}
          <Input label={`Paste the ${app.name} link`} placeholder="https://…" value={url} onChange={(e) => setUrl(e.target.value)} />
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" disabled={!url.trim()} onClick={() => finish({ input: { provider: app.key, url: url.trim(), source }, app: named(app), label: url.trim() })}>
              Add link
            </Button>
            {app.can_browse && (
              <>
                <span className="text-[12px] text-[var(--tm-ink-muted)]">or</span>
                <Button size="sm" variant="outline" onClick={() => setBrowsing(true)}>
                  Pick file from {app.name}
                </Button>
              </>
            )}
            {apps.length > 1 && (
              <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setApp(null)}>
                Change app
              </Button>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
};
