import React, { useState } from 'react';
import { formatDistanceToNow, parseISO } from 'date-fns';
import { Clapperboard, Link2, RefreshCw, Unplug } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../components/ui/Card';
import { StatusChip } from '../../components/ui/StatusChip';
import { useConfirm } from '../../hooks/useConfirm';
import { integrationApi, type ConnectedApp } from '../../services/http/integrationApi';
import type { FrameioConfig } from '../../services/http/frameioApi';
import { toast } from '../../store/useToastStore';

/** Settings > Connected apps: the Frame.io card. Admins only (the server does not list it for anyone else). One connection serves the whole company. */
export const FrameioConnectCard: React.FC<{ app: ConnectedApp; onChange: () => Promise<void> }> = ({ app, onChange }) => {
  const confirm = useConfirm();
  const conn = app.connection;
  const config = conn?.config as unknown as FrameioConfig | undefined;
  const [checking, setChecking] = useState(false);

  const startConnect = async () => {
    let url = '';
    const ok = await confirm({
      title: `${conn ? 'Reconnect' : 'Connect'} Frame.io?`,
      message:
        'You will sign in with Adobe to let Task Manager read client comments on your review videos, then come straight back here. Use a login that is an admin of your Frame.io account, so the comment webhook can be created.',
      confirmLabel: 'Continue to Adobe',
      action: async () => {
        url = await integrationApi.connect(app.key);
      }
    });
    if (ok && url) window.location.assign(url);
  };

  const check = async () => {
    setChecking(true);
    try {
      const after = await integrationApi.syncNow(app.key);
      await onChange();
      if (after.last_error) toast.error('Frame.io had a problem', after.last_error);
      else toast.success('Frame.io is working', 'The login is fresh and the comment webhook is in place.');
    } catch (err) {
      toast.error('Check failed', err instanceof Error ? err.message : undefined);
    } finally {
      setChecking(false);
    }
  };

  const disconnect = () =>
    confirm({
      title: 'Disconnect Frame.io?',
      message: 'Task Manager stops receiving client comments and the Frame.io webhooks are removed. Changes already saved on tasks stay.',
      confirmLabel: 'Disconnect',
      danger: true,
      action: async () => {
        await integrationApi.disconnect(app.key);
        await onChange();
      },
      successTitle: 'Frame.io disconnected'
    });

  return (
    <Card>
      <CardHeader>
        <div className="flex w-full flex-wrap items-center justify-between gap-x-4 gap-y-3">
          <div className="flex min-w-0 items-center gap-3.5">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-[var(--tm-radius-sm)] bg-[var(--tm-primary-soft)] text-[var(--tm-primary-dark)]">
              <Clapperboard className="h-5 w-5" />
            </span>
            <div>
              <CardTitle>{app.name}</CardTitle>
              <CardDescription>{app.description}</CardDescription>
            </div>
          </div>
          {conn && (
            <StatusChip tone={conn.status === 'connected' ? 'ok' : 'bad'} dot>
              {conn.status === 'connected' ? 'Connected' : 'Needs reconnecting'}
            </StatusChip>
          )}
        </div>
      </CardHeader>

      <CardContent className="space-y-6">
        {!conn && (
          <div className="space-y-4">
            <ul className="list-disc space-y-2 rounded-[var(--tm-radius-md)] bg-[var(--tm-card-muted)] py-4 pl-9 pr-4 text-[13px] leading-snug text-[var(--tm-ink-soft)] marker:text-[var(--tm-primary-dark)]">
              <li>Link a Frame.io video to a task. Comments from clients on it become a checklist of changes on that task, each with a link to the exact moment.</li>
              <li>The assignee and the subfolder head are told when a client asks for a change.</li>
              <li>Ticking a comment done in Frame.io ticks it here too. One connection serves your whole company; only admins manage it.</li>
            </ul>
            {!app.configured && (
              <p className="rounded-[var(--tm-radius-md)] bg-[var(--tm-card-muted)] px-4 py-3 text-[13px] text-[var(--tm-ink-muted)]">
                {app.setup_problem ?? 'Frame.io isn’t set up on this server yet.'} Add FRAMEIO_CLIENT_ID and FRAMEIO_CLIENT_SECRET to the backend’s .env.
              </p>
            )}
            <Button className="max-sm:w-full" onClick={startConnect} disabled={!app.configured}>
              <Link2 className="mr-2 h-4 w-4" />
              Connect Frame.io
            </Button>
          </div>
        )}

        {conn && (
          <>
            <dl className="grid gap-3 rounded-[var(--tm-radius-md)] bg-[var(--tm-card-muted)] p-4 text-[13px] sm:grid-cols-2">
              <div>
                <dt className="text-[11px] font-bold uppercase tracking-[0.14em] text-[var(--tm-ink-muted)]">Connected account</dt>
                <dd className="mt-0.5 font-semibold text-[var(--tm-ink)]">{conn.account || 'Adobe account'}</dd>
              </div>
              <div>
                <dt className="text-[11px] font-bold uppercase tracking-[0.14em] text-[var(--tm-ink-muted)]">Frame.io account</dt>
                <dd className="mt-0.5 font-semibold text-[var(--tm-ink)]">{config?.account_name || '—'}</dd>
              </div>
              <div>
                <dt className="text-[11px] font-bold uppercase tracking-[0.14em] text-[var(--tm-ink-muted)]">Comments</dt>
                <dd className="mt-0.5 font-semibold text-[var(--tm-ink)]">
                  {config?.webhooks ? `Watching ${config.webhooks} ${config.webhooks === 1 ? 'workspace' : 'workspaces'}` : 'Not receiving yet'}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] font-bold uppercase tracking-[0.14em] text-[var(--tm-ink-muted)]">Last check</dt>
                <dd className="mt-0.5 font-semibold text-[var(--tm-ink)]">{conn.last_sync_at ? `${formatDistanceToNow(parseISO(conn.last_sync_at))} ago` : 'Not yet'}</dd>
              </div>
            </dl>

            {conn.last_error && (
              <div className="tm-error px-4 py-3 text-xs font-semibold" role="alert">
                {conn.last_error}
                {conn.last_error_at && <span className="ml-1 font-normal">({formatDistanceToNow(parseISO(conn.last_error_at))} ago)</span>}
              </div>
            )}
            {config?.webhook_error && <div className="tm-warn px-4 py-3 text-xs font-semibold">{config.webhook_error}</div>}

            <div className="flex flex-wrap gap-3 border-t border-[var(--tm-border)] pt-5 max-sm:flex-col max-sm:[&>button]:w-full">
              {conn.status === 'connected' ? (
                <Button variant="outline" onClick={check} disabled={checking}>
                  <RefreshCw className={`mr-2 h-4 w-4 ${checking ? 'animate-spin' : ''}`} />
                  {checking ? 'Checking…' : 'Check connection'}
                </Button>
              ) : (
                <Button onClick={startConnect}>
                  <Link2 className="mr-2 h-4 w-4" />
                  Reconnect Frame.io
                </Button>
              )}
              <Button variant="ghost" className="text-[var(--tm-danger)]" onClick={disconnect}>
                <Unplug className="mr-2 h-4 w-4" />
                Disconnect
              </Button>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
};
