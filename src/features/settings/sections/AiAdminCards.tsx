import React, { useCallback, useEffect, useState } from 'react';
import { format, parseISO } from 'date-fns';
import { Button } from '../../../components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../components/ui/Card';
import { EmptyState } from '../../../components/ui/EmptyState';
import { SkeletonRows } from '../../../components/ui/Skeleton';
import { Switch } from '../../../components/ui/Switch';
import { useConfirm } from '../../../hooks/useConfirm';
import { aiApi, type AiLogRow, type AiSettings } from '../../../services/http/aiApi';
import { toast } from '../../../store/useToastStore';
import type { UserRole } from '../../../types';

const ROLES: { role: UserRole; label: string }[] = [
  { role: 'admin', label: 'Admins' },
  { role: 'employee', label: 'Employees' },
  { role: 'client', label: 'Clients' }
];
const PAGE = 20;

const Row: React.FC<{ title: string; hint: string; children: React.ReactNode }> = ({ title, hint, children }) => (
  <div className="flex items-center justify-between gap-4">
    <div className="min-w-0">
      <p className="text-[14px] font-bold text-[var(--tm-ink)]">{title}</p>
      <p className="text-[12px] text-[var(--tm-ink-muted)]">{hint}</p>
    </div>
    {children}
  </div>
);

/** Settings > Workspace settings, admins only: "Allow AI apps (MCP)" for the workspace and each role, and the AI access log. */
export const AiAdminCards: React.FC = () => {
  const confirm = useConfirm();
  const [settings, setSettings] = useState<AiSettings | null>(null);
  const [log, setLog] = useState<{ items: AiLogRow[]; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (shown: number) => {
    try {
      const [s, l] = await Promise.all([aiApi.settings(), aiApi.log(0, shown)]);
      setSettings(s);
      setLog(l);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the AI settings');
    }
  }, []);

  useEffect(() => {
    void load(PAGE);
  }, [load]);

  const change = (next: AiSettings, title: string, message: string, on: boolean) =>
    void confirm({
      title,
      message,
      confirmLabel: on ? 'Turn on' : 'Turn off',
      danger: !on,
      action: async () => {
        setSettings(await aiApi.saveSettings(next));
        toast.success('AI access updated');
      }
    });

  const more = async () => {
    if (!log) return;
    try {
      const next = await aiApi.log(log.items.length, PAGE);
      setLog({ total: next.total, items: [...log.items, ...next.items.filter((r) => !log.items.some((x) => x.id === r.id))] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not load more');
    }
  };

  if (error) return <div className="tm-error px-4 py-3 text-xs font-semibold">{error}</div>;
  if (!settings || !log) return <SkeletonRows count={2} />;

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Allow AI apps (MCP)</CardTitle>
          <CardDescription>Lets people connect AI apps that read, but never change, what they can already see.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <Row title="AI apps for this workspace" hint={settings.enabled ? 'On' : 'Off: no AI app can connect'}>
            <Switch
              label="Allow AI apps for the workspace"
              checked={settings.enabled}
              onChange={(on) =>
                change(
                  { ...settings, enabled: on },
                  on ? 'Turn AI apps on?' : 'Turn AI apps off?',
                  on ? 'People in the roles switched on below can connect AI apps.' : 'Every connected AI app stops working straight away.',
                  on
                )
              }
            />
          </Row>
          {ROLES.map(({ role, label }) => (
            <Row key={role} title={label} hint={!settings.enabled ? 'Applies when AI apps are on' : settings.roles[role] ? 'Allowed' : 'Not allowed'}>
              <Switch
                label={`Allow AI apps for ${label.toLowerCase()}`}
                checked={settings.roles[role]}
                disabled={!settings.enabled}
                onChange={(on) =>
                  change(
                    { ...settings, roles: { ...settings.roles, [role]: on } },
                    `Turn AI apps ${on ? 'on' : 'off'} for ${label.toLowerCase()}?`,
                    on ? `${label} can connect AI apps.` : `AI apps connected by ${label.toLowerCase()} stop working straight away.`,
                    on
                  )
                }
              />
            </Row>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>AI access log</CardTitle>
          <CardDescription>Every request an AI app made, kept for 90 days.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {log.items.length === 0 ? (
            <EmptyState size="compact" title="Nothing yet" description="Requests from AI apps show up here." />
          ) : (
            <ul className="max-h-[420px] divide-y divide-[var(--tm-border)]/60 overflow-y-auto">
              {log.items.map((r) => (
                <li key={r.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-2.5 text-[13px]">
                  <span className="font-bold text-[var(--tm-ink)]">{r.user_name}</span>
                  <span className="font-mono text-[12px] text-[var(--tm-ink-soft)]">{r.tool}</span>
                  <span className="min-w-0 flex-1 truncate text-[var(--tm-ink-muted)]">{r.app}</span>
                  <span className="tabular-nums text-[12px] text-[var(--tm-ink-muted)]">{format(parseISO(r.at), 'd MMM, HH:mm')}</span>
                </li>
              ))}
            </ul>
          )}
          {log.items.length < log.total && (
            <Button size="sm" variant="outline" onClick={() => void more()}>
              Show more
            </Button>
          )}
        </CardContent>
      </Card>
    </>
  );
};
