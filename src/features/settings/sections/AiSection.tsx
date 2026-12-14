import React, { useCallback, useEffect, useState } from 'react';
import { format, formatDistanceToNow, parseISO } from 'date-fns';
import { Copy, KeyRound, Trash2 } from 'lucide-react';
import { Button } from '../../../components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../components/ui/Card';
import { EmptyState } from '../../../components/ui/EmptyState';
import { FadeIn } from '../../../components/ui/FadeIn';
import { Input } from '../../../components/ui/Input';
import { Select } from '../../../components/ui/Select';
import { SkeletonRows } from '../../../components/ui/Skeleton';
import { useConfirm } from '../../../hooks/useConfirm';
import { aiApi, mcpUrl, type AiToken, type MyAi, type TokenExpiry } from '../../../services/http/aiApi';
import { toast } from '../../../store/useToastStore';

const EXPIRY = [
  { value: '30', label: '30 days' },
  { value: '90', label: '90 days' },
  { value: 'never', label: 'Never expires' }
];

const copy = async (text: string, what: string) => {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`${what} copied`);
  } catch {
    toast.error('Could not copy', 'Select the text and copy it yourself.');
  }
};

/** A line (or a few) of text to paste somewhere else, with its copy button. */
const CopyBox: React.FC<{ text: string; what: string }> = ({ text, what }) => (
  <div className="flex items-start gap-2 rounded-2xl bg-[var(--tm-bg-sunken)] p-2 pl-4">
    <pre className="min-w-0 flex-1 overflow-x-auto py-1.5 font-mono text-[12px] leading-relaxed text-[var(--tm-ink)]">{text}</pre>
    <Button size="sm" variant="outline" leftIcon={<Copy className="h-3.5 w-3.5" />} onClick={() => void copy(text, what)} aria-label={`Copy ${what.toLowerCase()}`}>
      Copy
    </Button>
  </div>
);

const when = (iso: string) => format(parseISO(iso), 'd MMM yyyy');

const about = (t: AiToken) =>
  [
    `Ends in …${t.hint}`,
    `created ${when(t.created_at)}`,
    t.last_used_at ? `last used ${formatDistanceToNow(parseISO(t.last_used_at), { addSuffix: true })}` : 'never used',
    t.expired ? 'expired' : t.expires_at ? `expires ${when(t.expires_at)}` : 'never expires'
  ].join(' · ');

/** Settings > AI & MCP, the same for every role: where AI apps connect, how to set them up, and my access tokens. */
export const AiSection: React.FC = () => {
  const confirm = useConfirm();
  const [data, setData] = useState<MyAi | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [expires, setExpires] = useState<TokenExpiry>('90');
  const [made, setMade] = useState<{ name: string; token: string } | null>(null);
  const url = mcpUrl();

  const load = useCallback(async () => {
    try {
      setData(await aiApi.mine());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load your AI tokens');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (error) return <div className="tm-error px-4 py-3 text-xs font-semibold">{error}</div>;
  if (!data) return <SkeletonRows count={3} />;

  const create = (e: React.FormEvent) => {
    e.preventDefault();
    const wanted = name.trim();
    if (!wanted) return;
    void confirm({
      title: `Create the token "${wanted}"?`,
      message: 'Any AI app holding it can read everything you can see in Task Manager. It cannot change anything.',
      confirmLabel: 'Create token',
      action: async () => {
        const created = await aiApi.create(wanted, expires);
        setMade({ name: created.name, token: created.token });
        setName('');
        toast.success('Token created', 'Copy it now: it is not shown again.');
        await load();
      }
    });
  };

  const revoke = (t: AiToken) =>
    void confirm({
      title: `Revoke "${t.name}"?`,
      message: 'The AI app using it loses access straight away.',
      confirmLabel: 'Revoke',
      danger: true,
      action: async () => {
        await aiApi.revoke(t.id);
        if (made?.name === t.name) setMade(null);
        toast.success('Token revoked');
        await load();
      }
    });

  return (
    <FadeIn className="space-y-6">
      {!data.enabled && (
        <div role="status" className="rounded-2xl bg-[var(--tm-bg-sunken)] px-4 py-3 text-[13px] font-semibold text-[var(--tm-ink-soft)]">
          AI apps are turned off for you. An admin can turn them on in Settings &gt; Workspace settings.
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Connect an AI app</CardTitle>
          <CardDescription>AI apps that support MCP can read your Task Manager as you: only what you can see, and nothing can be changed.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="space-y-1.5">
            <p className="text-[12px] font-semibold text-[var(--tm-ink-soft)]">Server address</p>
            <CopyBox text={url} what="Server address" />
          </div>
          <div className="space-y-1.5">
            <p className="text-[13px] font-bold text-[var(--tm-ink)]">Claude Code</p>
            <p className="text-[12.5px] text-[var(--tm-ink-muted)]">Create a token below, put it in place of YOUR_TOKEN and run this in a terminal.</p>
            <CopyBox text={`claude mcp add --transport http task-manager ${url} --header "Authorization: Bearer YOUR_TOKEN"`} what="Command" />
          </div>
          <div className="space-y-1.5">
            <p className="text-[13px] font-bold text-[var(--tm-ink)]">Cursor and similar apps</p>
            <p className="text-[12.5px] text-[var(--tm-ink-muted)]">Add this to the app's MCP settings file (in Cursor: mcp.json).</p>
            <CopyBox text={JSON.stringify({ mcpServers: { 'task-manager': { url, headers: { Authorization: 'Bearer YOUR_TOKEN' } } } }, null, 2)} what="Settings" />
          </div>
          <div className="space-y-1">
            <p className="text-[13px] font-bold text-[var(--tm-ink)]">claude.ai and ChatGPT</p>
            <p className="text-[12.5px] text-[var(--tm-ink-muted)]">Not available yet. These connect with a "Sign in" button, which is coming later.</p>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Access tokens</CardTitle>
          <CardDescription>One for each app or computer. Changing your password or signing out everywhere revokes them all.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {data.enabled && (
            <form onSubmit={create} className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_11rem_auto]">
              <Input label="Token name" value={name} maxLength={60} placeholder="For example: My laptop" onChange={(e) => setName(e.target.value)} />
              <Select label="Expires after" value={expires} options={EXPIRY} onChange={(e) => setExpires(e.target.value as TokenExpiry)} />
              <Button type="submit" leftIcon={<KeyRound className="h-4 w-4" />} disabled={!name.trim()}>
                Create token
              </Button>
            </form>
          )}

          {made && (
            <div role="status" className="space-y-2 rounded-2xl border border-[var(--tm-primary-dark)]/40 p-3">
              <p className="text-[13px] font-bold text-[var(--tm-ink)]">Copy the token for "{made.name}" now. It is shown only this once.</p>
              <CopyBox text={made.token} what="Token" />
              <Button size="sm" variant="ghost" onClick={() => setMade(null)}>
                I have copied it
              </Button>
            </div>
          )}

          {data.tokens.length === 0 ? (
            <EmptyState size="compact" title="No tokens yet" description="Apps you connect appear here." />
          ) : (
            <ul className="divide-y divide-[var(--tm-border)]/60">
              {data.tokens.map((t) => (
                <li key={t.id} className="flex flex-wrap items-center gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[14px] font-bold text-[var(--tm-ink)]">{t.name}</p>
                    <p className="text-[12px] text-[var(--tm-ink-muted)]">{about(t)}</p>
                  </div>
                  <Button size="sm" variant="ghost" className="text-[var(--tm-danger)]" leftIcon={<Trash2 className="h-3.5 w-3.5" />} onClick={() => revoke(t)}>
                    Revoke
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </FadeIn>
  );
};
