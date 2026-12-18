import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CornerDownRight, ExternalLink } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../components/ui/Card';
import { frameioApi, type ClientChange } from '../../services/http/frameioApi';
import type { ApiTask } from '../../services/http/taskApi';
import { toast } from '../../store/useToastStore';
import { formatDistanceToNow, parseISO } from 'date-fns';

/** The checklist of changes clients asked for in Frame.io comments, on the task page. `?change=<id>` (from the notification) scrolls to an item and highlights it. */
export const ClientChangesCard: React.FC<{ task: ApiTask; canTick: boolean; onCount?: () => void }> = ({ task, canTick, onCount }) => {
  const [params] = useSearchParams();
  const focusId = params.get('change');
  const [items, setItems] = useState<ClientChange[] | null>(null);
  const [lit, setLit] = useState<string | null>(null);
  const scrolled = useRef<string | null>(null);

  const load = useCallback(async () => {
    try {
      setItems(await frameioApi.changes(task.id));
    } catch {
      setItems((cur) => cur ?? []);
    }
  }, [task.id]);

  useEffect(() => {
    void load();
    window.addEventListener('focus', load);
    return () => window.removeEventListener('focus', load);
  }, [load, task.client_changes_total, task.client_changes_open]);

  // Land on the item the notification pointed at, once it is on screen.
  useEffect(() => {
    if (!focusId || !items || scrolled.current === focusId) return;
    const el = document.getElementById(`change-${focusId}`);
    if (!el) return;
    scrolled.current = focusId;
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    setLit(focusId);
    const t = window.setTimeout(() => setLit(null), 4000);
    return () => window.clearTimeout(t);
  }, [focusId, items]);

  if (!task.frameio && !(items && items.length > 0)) return null;
  const done = items?.filter((i) => i.done).length ?? 0;
  // More than one video on the task: the changes are grouped under the video they were written on.
  const videos = new Set(items?.map((i) => i.file_id)).size;
  const rows = videos > 1 ? [...(items ?? [])].sort((a, b) => a.file_name.localeCompare(b.file_name) || a.file_id.localeCompare(b.file_id)) : (items ?? []);

  const tick = async (item: ClientChange) => {
    setItems((cur) => cur?.map((i) => (i.id === item.id ? { ...i, done: !item.done } : i)) ?? cur);
    try {
      await frameioApi.tick(task.id, item.id, !item.done);
      onCount?.();
    } catch (err) {
      setItems((cur) => cur?.map((i) => (i.id === item.id ? { ...i, done: item.done } : i)) ?? cur);
      toast.error('Could not update the change', err instanceof Error ? err.message : undefined);
    }
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <CardTitle className="text-base font-extrabold">Client changes</CardTitle>
            <CardDescription>What the client asked for in Frame.io comments.</CardDescription>
          </div>
          {items && items.length > 0 && (
            <span className="text-[12px] font-semibold text-[var(--tm-ink-muted)]">
              {done} of {items.length} done
            </span>
          )}
        </div>
      </CardHeader>
      <CardContent>
        {!items ? (
          <p className="text-[13px] text-[var(--tm-ink-muted)]">Loading…</p>
        ) : items.length === 0 ? (
          <p className="text-[13px] text-[var(--tm-ink-muted)]">No change requests yet. Client comments on the linked video show up here.</p>
        ) : (
          <ul className="space-y-2">
            {rows.map((item, idx) => (
              <React.Fragment key={item.id}>
              {videos > 1 && (idx === 0 || rows[idx - 1].file_id !== item.file_id) && (
                <li className={`text-[12px] font-extrabold uppercase tracking-wide text-[var(--tm-ink-muted)] ${idx > 0 ? 'pt-3' : ''}`}>{item.file_name || 'Video'}</li>
              )}
              <li
                id={`change-${item.id}`}
                className={`rounded-[var(--tm-radius-md)] px-3 py-3 transition-colors duration-500 ${
                  lit === item.id ? 'bg-[var(--tm-primary-soft)] ring-2 ring-[var(--tm-primary)]' : 'bg-[var(--tm-card-muted)]'
                }`}
              >
                <div className="flex items-start gap-3">
                  <input
                    type="checkbox"
                    className="mt-1 h-4 w-4 shrink-0 accent-[var(--tm-primary)]"
                    checked={item.done}
                    disabled={!canTick}
                    onChange={() => void tick(item)}
                    aria-label={`Mark “${item.text}” as ${item.done ? 'not done' : 'done'}`}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-[12px]">
                      {item.timecode && item.link ? (
                        <a
                          href={item.link}
                          target="_blank"
                          rel="noreferrer"
                          title="Open the video at this moment in Frame.io"
                          className="inline-flex items-center gap-1 rounded-full bg-[var(--tm-primary-soft)] px-2 py-0.5 font-bold tabular-nums text-[var(--tm-primary-dark)] hover:underline"
                        >
                          {item.timecode} <ExternalLink className="h-3 w-3" />
                        </a>
                      ) : item.timecode ? (
                        <span className="rounded-full bg-[var(--tm-primary-soft)] px-2 py-0.5 font-bold tabular-nums text-[var(--tm-primary-dark)]">{item.timecode}</span>
                      ) : null}
                      <span className="font-semibold text-[var(--tm-ink)]">{item.author_name || 'Client'}</span>
                      <span className="text-[var(--tm-ink-muted)]">{formatDistanceToNow(parseISO(item.created_at))} ago</span>
                    </div>
                    <p className={`mt-1 whitespace-pre-wrap text-[13.5px] leading-snug ${item.done ? 'text-[var(--tm-ink-muted)] line-through' : 'text-[var(--tm-ink)]'}`}>
                      {item.text}
                    </p>
                    {item.replies.length > 0 && (
                      <ul className="mt-2 space-y-1.5 border-l-2 border-[var(--tm-border)] pl-3">
                        {item.replies.map((r) => (
                          <li key={r.comment_id} className="flex items-start gap-1.5 text-[12.5px] text-[var(--tm-ink-soft)]">
                            <CornerDownRight className="mt-0.5 h-3 w-3 shrink-0 text-[var(--tm-ink-muted)]" />
                            <span className="min-w-0">
                              <span className="font-semibold text-[var(--tm-ink)]">{r.author_name || 'Someone'}</span>
                              {r.is_team && <span className="ml-1 text-[11px] text-[var(--tm-ink-muted)]">(team)</span>}
                              <span className="ml-1.5 whitespace-pre-wrap">{r.text}</span>
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              </li>
              </React.Fragment>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
};
