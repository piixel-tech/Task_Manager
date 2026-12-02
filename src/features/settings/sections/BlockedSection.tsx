import React, { useCallback, useEffect, useState } from 'react';
import { Ban } from 'lucide-react';
import { FadeIn } from '../../../components/ui/FadeIn';
import { Avatar } from '../../../components/ui/Avatar';
import { Button } from '../../../components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../components/ui/Card';
import { SkeletonRows } from '../../../components/ui/Skeleton';
import { useConfirm } from '../../../hooks/useConfirm';
import { socket } from '../../../services/socket';
import { chatApi, type ChatBlocks } from '../../../services/http/chatApi';

/** Settings > Blocked: people and groups blocked in chat, with Unblock. Blocking only ever affects chat: tasks and projects carry on. */
export const BlockedSection: React.FC = () => {
  const confirm = useConfirm();
  const [data, setData] = useState<ChatBlocks | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    chatApi
      .blocks()
      .then((d) => {
        setData(d);
        setError(null);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Could not load your blocked list'));
  }, []);
  useEffect(() => {
    load();
    return socket.on('chat:blocks', load); // blocked or unblocked on another device or from a chat
  }, [load]);

  if (error) return <div className="tm-error px-4 py-3 text-xs font-semibold">{error}</div>;
  if (!data) return <SkeletonRows count={3} />;

  const unblockUser = (id: string, name: string) =>
    confirm({
      title: `Unblock ${name}?`,
      message: `You will receive ${name}'s messages again, and you can write to each other.`,
      confirmLabel: 'Unblock',
      action: async () => setData(await chatApi.unblockUser(id)),
      successTitle: `${name} unblocked`
    });
  const unblockGroup = (id: string, name: string) =>
    confirm({
      title: `Unblock “${name}”?`,
      message: 'People can add you to this group again. You do not rejoin it by yourself.',
      confirmLabel: 'Unblock',
      action: async () => setData(await chatApi.unblockGroup(id)),
      successTitle: 'Group unblocked'
    });

  return (
    <FadeIn className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Blocked people</CardTitle>
          <CardDescription>No messages from them. Tasks are not affected.</CardDescription>
        </CardHeader>
        <CardContent>
          {data.users.length === 0 ? (
            <p className="text-[13px] text-[var(--tm-ink-muted)]">You haven't blocked anyone.</p>
          ) : (
            <ul className="divide-y divide-[var(--tm-border)]">
              {data.users.map((u) => (
                <li key={u.id} className="flex items-center justify-between gap-3 py-2.5">
                  <span className="flex min-w-0 items-center gap-3">
                    <Avatar name={u.name} src={u.avatar_url ?? undefined} size="sm" />
                    <span className="truncate text-[13.5px] font-semibold text-[var(--tm-ink)]">{u.name}</span>
                  </span>
                  <Button size="sm" variant="outline" onClick={() => unblockUser(u.id, u.name)}>
                    Unblock
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Blocked groups</CardTitle>
          <CardDescription>You left these. Nobody can add you back.</CardDescription>
        </CardHeader>
        <CardContent>
          {data.groups.length === 0 ? (
            <p className="text-[13px] text-[var(--tm-ink-muted)]">You haven't blocked any group.</p>
          ) : (
            <ul className="divide-y divide-[var(--tm-border)]">
              {data.groups.map((g) => (
                <li key={g.id} className="flex items-center justify-between gap-3 py-2.5">
                  <span className="flex min-w-0 items-center gap-3">
                    <span className="grid h-8 w-8 place-items-center rounded-full bg-[var(--tm-card-muted)] text-[var(--tm-ink-soft)]">
                      <Ban className="h-4 w-4" />
                    </span>
                    <span className="truncate text-[13.5px] font-semibold text-[var(--tm-ink)]">{g.name}</span>
                  </span>
                  <Button size="sm" variant="outline" onClick={() => unblockGroup(g.id, g.name)}>
                    Unblock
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
