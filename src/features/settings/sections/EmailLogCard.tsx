import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, Search } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { Input } from '../../../components/ui/Input';
import { Select } from '../../../components/ui/Select';
import { SkeletonRows } from '../../../components/ui/Skeleton';
import { StatusChip } from '../../../components/ui/StatusChip';
import { emailApi, type EmailLogPage, type EmailLogQuery } from '../../../services/http/emailApi';
import { socket } from '../../../services/socket';

const PAGE = 20;
const LOG_TONE = { sent: 'ok', failed: 'bad', queued: 'warn' } as const;
const STATUS_WORD = { sent: 'Sent', failed: 'Failed', queued: 'Sending' } as const;
const STATUS_OPTIONS = [
  { value: '', label: 'Any status' },
  { value: 'sent', label: 'Sent' },
  { value: 'failed', label: 'Failed' },
  { value: 'queued', label: 'Sending' }
];

/** Every time in the workspace is India time, whatever the browser's own zone is. */
const IST = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
const when = (iso: string) => IST.format(new Date(iso)).replace(',', '');

/** "task_assigned" reads as "Task assigned". */
const typeLabel = (t: string) => (t ? t.charAt(0).toUpperCase() + t.slice(1).replace(/_/g, ' ') : t);

/** Settings > Email: the Email log. Folded away until opened; searchable, filterable and paged. New and changed rows arrive over the socket. */
export const EmailLogCard: React.FC = () => {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [typed, setTyped] = useState('');
  const [status, setStatus] = useState<EmailLogQuery['status']>('');
  const [type, setType] = useState('');
  const [page, setPage] = useState(0);
  const [data, setData] = useState<EmailLogPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const types = useRef<string[]>([]);

  const load = useCallback(async () => {
    try {
      const r = await emailApi.log({ q, status, type, limit: PAGE, skip: page * PAGE });
      types.current = r.types;
      setData(r);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the email log');
    }
  }, [q, status, type, page]);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  // The server says when a row is added or changes (queued, retried, sent, failed): no polling, no refresh button.
  useEffect(() => (open ? socket.on('email:log', () => void load()) : undefined), [open, load]);

  // Search as they type, but not on every key.
  useEffect(() => {
    const t = window.setTimeout(() => {
      setQ(typed.trim());
      setPage(0);
    }, 300);
    return () => window.clearTimeout(t);
  }, [typed]);

  const total = data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const filtered = !!(q || status || type);
  const typeOptions = [{ value: '', label: 'Any type' }, ...types.current.map((t) => ({ value: t, label: typeLabel(t) }))];

  return (
    <Card>
      <CardHeader>
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-controls="email-log-body" className="flex w-full items-center justify-between gap-3 text-left">
          <span className="min-w-0">
            <CardTitle>Email log</CardTitle>
            <CardDescription>Every email sent, to whom, and whether it arrived.</CardDescription>
          </span>
          <ChevronDown className={`h-5 w-5 shrink-0 text-[var(--tm-ink-muted)] transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>
      </CardHeader>
      {open && (
        <CardContent id="email-log-body" className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_170px_190px]">
            <Input aria-label="Search the email log" placeholder="Search recipient, subject or error" value={typed} onChange={(e) => setTyped(e.target.value)} leftIcon={<Search className="h-4 w-4" />} />
            <Select
              aria-label="Filter by status"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value as EmailLogQuery['status']);
                setPage(0);
              }}
              options={STATUS_OPTIONS}
            />
            <Select
              aria-label="Filter by type"
              value={type}
              onChange={(e) => {
                setType(e.target.value);
                setPage(0);
              }}
              options={typeOptions}
            />
          </div>

          {error ? (
            <div className="tm-error px-4 py-3 text-xs font-semibold">{error}</div>
          ) : !data ? (
            <SkeletonRows count={4} />
          ) : data.items.length === 0 ? (
            <p className="text-[13px] text-[var(--tm-ink-muted)]">{filtered ? 'No emails match.' : 'Nothing has been sent yet.'}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="tm-stack w-full min-w-[640px] text-left text-[13px]">
                <thead>
                  <tr className="text-[11px] font-bold uppercase tracking-[0.14em] text-[var(--tm-ink-muted)]">
                    <th className="py-2 pr-3 font-bold">Time (IST)</th>
                    <th className="py-2 pr-3 font-bold">Recipient</th>
                    <th className="py-2 pr-3 font-bold">Type</th>
                    <th className="py-2 pr-3 font-bold">Status</th>
                    <th className="py-2 font-bold">Error</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--tm-border)]">
                  {data.items.map((r) => (
                    <tr key={r.id} className="align-top">
                      <td className="whitespace-nowrap py-2.5 pr-3 tabular-nums text-[var(--tm-ink-soft)]">{when(r.created_at)}</td>
                      <td className="max-w-[16rem] break-all py-2.5 pr-3 font-semibold text-[var(--tm-ink)]" title={r.subject}>
                        {r.to}
                      </td>
                      <td className="py-2.5 pr-3 text-[var(--tm-ink-soft)]">{typeLabel(r.type)}</td>
                      <td className="whitespace-nowrap py-2.5 pr-3">
                        <StatusChip tone={LOG_TONE[r.status]} size="sm" dot>
                          {STATUS_WORD[r.status]}
                          {r.attempts > 1 ? ` · ${r.attempts} tries` : ''}
                        </StatusChip>
                      </td>
                      <td className="py-2.5 text-[12px] text-[var(--tm-danger,#b3261e)]">{r.error ?? <span className="text-[var(--tm-ink-muted)]">—</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {data && total > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 text-[12.5px] text-[var(--tm-ink-muted)]">
              <span>
                {page * PAGE + 1}–{Math.min(total, (page + 1) * PAGE)} of {total}
              </span>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="outline" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
                  Previous
                </Button>
                <span className="tabular-nums">
                  Page {page + 1} of {pages}
                </span>
                <Button size="sm" variant="outline" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)}>
                  Next
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      )}
    </Card>
  );
};
