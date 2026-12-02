import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Link2, Mail, Send } from 'lucide-react';
import { FadeIn } from '../../../components/ui/FadeIn';
import { Button } from '../../../components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../components/ui/Card';
import { EmailLogCard } from './EmailLogCard';
import { SkeletonRows } from '../../../components/ui/Skeleton';
import { StatusChip } from '../../../components/ui/StatusChip';
import { useConfirm } from '../../../hooks/useConfirm';
import { emailApi, type EmailStatus } from '../../../services/http/emailApi';
import { toast } from '../../../store/useToastStore';

const RESULT_TOASTS: Record<string, { tone: 'success' | 'error'; title: string }> = {
  connected: { tone: 'success', title: 'Sender mailbox connected' },
  denied: { tone: 'error', title: 'Mailbox was not connected' },
  error: { tone: 'error', title: 'Could not connect the mailbox' }
};

/** Settings > Email (admin only): the mailbox every email is sent from, a test button, and the log of what was sent. */
export const EmailSection: React.FC = () => {
  const confirm = useConfirm();
  const [params, setParams] = useSearchParams();
  const [status, setStatus] = useState<EmailStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const load = useCallback(async () => {
    try {
      setStatus(await emailApi.status());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the email settings');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Google sends the browser back here with ?result=connected|denied|error.
  useEffect(() => {
    const result = params.get('result');
    if (!result) return;
    const t = RESULT_TOASTS[result] ?? RESULT_TOASTS.error;
    toast[t.tone](t.title, params.get('message') ?? undefined);
    setParams({}, { replace: true });
    void load();
  }, [params, setParams, load]);

  const connect = async () => {
    let url = '';
    const ok = await confirm({
      title: status?.sender ? 'Connect a different mailbox?' : 'Connect the sender mailbox?',
      message: 'You will go to Google to allow Task Manager to send email from the mailbox you pick, then come straight back here. It can only send, never read.',
      confirmLabel: 'Continue to Google',
      action: async () => {
        url = await emailApi.connect();
      }
    });
    if (ok && url) window.location.assign(url);
  };

  const disconnect = () =>
    confirm({
      title: 'Disconnect the sender mailbox?',
      message: 'Task Manager stops sending email until a mailbox is connected again. Everything else keeps working.',
      confirmLabel: 'Disconnect',
      danger: true,
      action: async () => {
        await emailApi.disconnect();
        await load();
      },
      successTitle: 'Mailbox disconnected'
    });

  const test = async () => {
    setSending(true);
    try {
      await emailApi.sendTest();
      toast.success('Test email on its way', 'It goes to your own address. The Email log shows how it went.');
    } catch (err) {
      toast.error('Could not send the test email', err instanceof Error ? err.message : undefined);
    } finally {
      setSending(false);
    }
  };

  if (error) return <div className="tm-error px-4 py-3 text-xs font-semibold">{error}</div>;
  if (!status) return <SkeletonRows count={3} />;
  const sender = status.sender;

  return (
    <FadeIn className="space-y-6">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="grid h-10 w-10 place-items-center rounded-[var(--tm-radius-sm)] bg-[var(--tm-primary-soft)] text-[var(--tm-primary-dark)]">
                <Mail className="h-5 w-5" />
              </span>
              <div>
                <CardTitle>Sender mailbox</CardTitle>
                <CardDescription>Emails are sent as "Task Manager" from one Google mailbox, through the Gmail API.</CardDescription>
              </div>
            </div>
            {sender && (
              <StatusChip tone={sender.status === 'connected' ? 'ok' : 'bad'} dot>
                {sender.status === 'connected' ? 'Connected' : 'Needs reconnecting'}
              </StatusChip>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {sender && (
            <dl className="text-[13px]">
              <dt className="text-[11px] font-bold uppercase tracking-[0.14em] text-[var(--tm-ink-muted)]">Sending from</dt>
              <dd className="mt-0.5 break-all font-semibold text-[var(--tm-ink)]">{sender.address}</dd>
            </dl>
          )}
          {status.keys && status.keys.length > 0 && (
            <dl className="grid gap-3 text-[13px] sm:grid-cols-2" aria-label="Encryption keys">
              {status.keys.map((k) => (
                <div key={k.name}>
                  <dt className="text-[11px] font-bold uppercase tracking-[0.14em] text-[var(--tm-ink-muted)]">
                    {k.role === 'primary' ? 'Primary key (encrypts)' : 'Second key (decrypts only)'}
                  </dt>
                  <dd className="mt-0.5 font-semibold text-[var(--tm-ink)]">
                    {k.state === 'ok' ? <span className="font-mono tabular-nums">{k.fingerprint}</span> : k.state === 'invalid' ? <span className="text-[var(--tm-danger)]">Invalid key ({k.fingerprint})</span> : <span className="text-[var(--tm-ink-muted)]">Not set</span>}
                    <span className="ml-2 text-[11.5px] font-medium text-[var(--tm-ink-muted)]">{k.name}</span>
                  </dd>
                </div>
              ))}
            </dl>
          )}
          {!status.configured && (
            <p className="rounded-[var(--tm-radius-md)] bg-[var(--tm-card-muted)] px-4 py-3 text-[13px] text-[var(--tm-ink-muted)]">
              {status.setup_problem}. Add it to the backend's environment, then reload.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button onClick={connect} disabled={!status.configured} variant={sender ? 'outline' : 'primary'}>
              <Link2 className="mr-2 h-4 w-4" />
              {sender ? 'Reconnect mailbox' : 'Connect sender mailbox'}
            </Button>
            {sender && (
              <>
                <Button variant="outline" onClick={test} isLoading={sending} leftIcon={<Send className="h-4 w-4" />}>
                  Send test email
                </Button>
                <Button variant="outline" onClick={disconnect}>
                  Disconnect
                </Button>
              </>
            )}
          </div>
        </CardContent>
      </Card>

      <EmailLogCard />
    </FadeIn>
  );
};
