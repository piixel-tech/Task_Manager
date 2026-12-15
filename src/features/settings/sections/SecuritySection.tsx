import React, { useCallback, useEffect, useState } from 'react';
import { LogOut, ShieldCheck } from 'lucide-react';
import { FadeIn } from '../../../components/ui/FadeIn';
import { Button } from '../../../components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../components/ui/Card';
import { EmptyState } from '../../../components/ui/EmptyState';
import { SkeletonRows } from '../../../components/ui/Skeleton';
import { useConfirm } from '../../../hooks/useConfirm';
import { useAuthStore } from '../../../store/authStore';
import { socket } from '../../../services/socket';
import { sessionApi, type MySession, type MySessions } from '../../../services/http/sessionApi';
import { formatTimeAgo } from '../../../utils/time';
import { AllSignInsSection } from './AdminSections';
import { BrowserLogo, DeviceKindIcon, OsLogo } from '../components/DeviceLogos';

/** Every time shown in India time, like the rest of the workspace. */
const IST = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
const when = (iso: string) => `${IST.format(new Date(iso)).replace(',', '')} IST`;

const title = (s: MySession) => [s.browser || 'Browser', s.os && `on ${s.os}`].filter(Boolean).join(' ');

const Row: React.FC<{ s: MySession; onEnd?: () => void }> = ({ s, onEnd }) => (
  <li className="flex flex-wrap items-center gap-x-3 gap-y-3.5 px-4 py-4 max-sm:items-start max-sm:px-3.5">
    <span className="flex shrink-0 items-center gap-1.5 max-sm:mt-0.5" aria-hidden>
      <BrowserLogo name={s.browser} />
      <OsLogo name={s.os} />
    </span>
    <div className="min-w-0 flex-1">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-[14px] font-bold leading-snug text-[var(--tm-ink)]">
        <span className="truncate">{title(s)}</span>
        <span className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-[var(--tm-ink-muted)]">
          <DeviceKindIcon kind={s.device} className="h-3.5 w-3.5" /> {s.device || 'Device'}
        </span>
        {s.current && <span className="rounded-full bg-[var(--tm-primary-soft)] px-2 py-0.5 text-[11px] font-bold text-[var(--tm-primary-dark)]">This device</span>}
      </p>
      <p className="mt-1.5 text-[12px] leading-snug text-[var(--tm-ink-muted)]">
        {s.ip || 'Address unknown'}
        {s.location && ` · ${s.location}`}
      </p>
      <p className="mt-0.5 text-[12px] leading-snug text-[var(--tm-ink-muted)]">
        Signed in {when(s.created_at)}
        {s.ended_at ? ` · signed out ${when(s.ended_at)}` : s.current ? ' · active now' : ` · last active ${formatTimeAgo(s.last_seen_at)}`}
      </p>
    </div>
    {onEnd && (
      <Button size="sm" variant="outline" className="max-sm:w-full" leftIcon={<LogOut className="h-3.5 w-3.5" />} onClick={onEnd}>
        {s.current ? 'Log out' : 'Log out this device'}
      </Button>
    )}
  </li>
);

/** Settings > Security: where I am signed in (with "This device"), a way to log a device out or all the others, and my recent sign-ins. */
const MyDevices: React.FC = () => {
  const confirm = useConfirm();
  const [data, setData] = useState<MySessions | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    sessionApi
      .mine()
      .then((d) => {
        setData(d);
        setError(null);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Could not load your sign-ins'));
  }, []);
  useEffect(() => {
    load();
    return socket.on('session:check', load); // another device of mine was signed out: the list follows
  }, [load]);

  const endOne = async (s: MySession) => {
    const ok = await confirm({
      title: s.current ? 'Log out of this device?' : 'Log out this device?',
      message: `${title(s)}${s.location ? `, ${s.location}` : ''}. ${s.current ? 'You will be taken to the sign-in page.' : 'It is signed out straight away.'}`,
      confirmLabel: 'Log out',
      danger: true,
      action: async () => void (await sessionApi.end(s.id)),
      successTitle: 'Logged out'
    });
    if (!ok) return;
    if (s.current) void useAuthStore.getState().logout();
    else load();
  };

  const endOthers = async () => {
    const ok = await confirm({
      title: 'Log out all other devices?',
      message: 'Every other device is signed out straight away. This one stays signed in.',
      confirmLabel: 'Log out the others',
      danger: true,
      action: async () => void (await sessionApi.endOthers()),
      successTitle: 'Other devices logged out'
    });
    if (ok) load();
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <div className="flex w-full flex-wrap items-center justify-between gap-x-4 gap-y-4">
            <div className="flex items-center gap-3">
              <span className="grid h-10 w-10 place-items-center rounded-[var(--tm-radius-sm)] bg-[var(--tm-primary-soft)] text-[var(--tm-primary-dark)]">
                <ShieldCheck className="h-5 w-5" />
              </span>
              <div>
                <CardTitle>Where you are signed in</CardTitle>
                <CardDescription>Log out any device you don't recognise.</CardDescription>
              </div>
            </div>
            {data && data.active.length > 1 && (
              <Button variant="outline" size="sm" className="max-sm:w-full" onClick={() => void endOthers()}>
                Log out all other devices
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent>
          {error && <div className="tm-error mb-3 px-4 py-3 text-xs font-semibold">{error}</div>}
          {!data ? (
            error ? null : <SkeletonRows count={2} />
          ) : data.active.length === 0 ? (
            <EmptyState size="compact" title="No active sign-ins" description="Devices you are signed in on show up here." />
          ) : (
            <ul className="divide-y divide-[var(--tm-border)] overflow-hidden rounded-[var(--tm-radius-sm)] border border-[var(--tm-border)]">
              {data.active.map((s) => (
                <Row key={s.id} s={s} onEnd={() => void endOne(s)} />
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {data && data.recent.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Recent sign-ins</CardTitle>
            <CardDescription>Every sign-in is recorded. These have ended.</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="divide-y divide-[var(--tm-border)] rounded-[var(--tm-radius-sm)] border border-[var(--tm-border)]">
              {data.recent.map((s) => (
                <Row key={s.id} s={s} />
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </div>
  );
};

/** Settings > Security for everyone: my own devices; admins also get everyone's sign-ins below. */
export const SecuritySection: React.FC = () => {
  const admin = useAuthStore((s) => s.user?.role) === 'admin';
  return (
    <FadeIn className="space-y-6">
      <MyDevices />
      {admin && <AllSignInsSection />}
    </FadeIn>
  );
};
