import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Handshake, UserPlus, X } from 'lucide-react';
import { Avatar } from '../../../components/ui/Avatar';
import { Badge } from '../../../components/ui/Badge';
import { Button } from '../../../components/ui/Button';
import { Card, CardContent } from '../../../components/ui/Card';
import { EmptyState } from '../../../components/ui/EmptyState';
import { FadeIn } from '../../../components/ui/FadeIn';
import { FilterBar, FilterSearch } from '../../../components/ui/FilterBar';
import { PageHeader } from '../../../components/ui/PageHeader';
import { SkeletonGrid } from '../../../components/ui/Skeleton';
import { useConfirm } from '../../../hooks/useConfirm';
import { clientsApi, type AdminClient } from '../../../services/http/clientsApi';
import { formatDate } from '../../../utils/time';
import { InviteClientFlow } from '../../clients/InviteClientFlow';

/** Admin > Clients: every client account, the projects they can open, and taking that away. Invitations are made on each project. */
export const AdminClientsPage: React.FC = () => {
  const confirm = useConfirm();
  const navigate = useNavigate();
  const [rows, setRows] = useState<AdminClient[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [inviting, setInviting] = useState(false);

  const load = useCallback(() => {
    clientsApi
      .all()
      .then((r) => {
        setRows(r);
        setError(null);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Could not load the clients'));
  }, []);

  useEffect(() => load(), [load]);

  const removeProject = async (c: AdminClient, p: { id: string; name: string }) => {
    const ok = await confirm({
      title: `Remove ${c.name} from ${p.name}?`,
      message: 'Their access to this project stops at once. The history stays.',
      confirmLabel: 'Remove',
      danger: true,
      action: () => clientsApi.removeFromProject(c.id, p.id),
      successTitle: 'Removed from the project'
    });
    if (ok) load();
  };

  const removeAll = async (c: AdminClient) => {
    const ok = await confirm({
      title: `Remove all of ${c.name}’s access?`,
      message: 'They are taken off every project and chat at once. Their account and history stay.',
      confirmLabel: 'Remove access',
      danger: true,
      action: () => clientsApi.removeAccess(c.id),
      successTitle: 'Access removed'
    });
    if (ok) load();
  };

  const q = search.trim().toLowerCase();
  const shown = rows?.filter((c) => !q || [c.name, c.email, c.client_company, ...c.projects.map((p) => p.name)].some((v) => v.toLowerCase().includes(q)));

  return (
    <>
      <PageHeader title="Clients" description="Outside people and what they can open."
        actions={
          <Button size="sm" onClick={() => setInviting(true)} leftIcon={<UserPlus className="h-4 w-4" />}>
            Invite client
          </Button>
        }
      />
      {error && <div className="tm-error px-4 py-3 text-xs font-semibold">{error}</div>}
      {!rows || !shown ? (
        error ? null : <SkeletonGrid count={3} />
      ) : rows.length === 0 ? (
        <EmptyState icon={<Handshake className="h-6 w-6" />} title="No clients yet" description="Invite one and choose the project they can open." actionLabel="Invite client" onAction={() => setInviting(true)} />
      ) : (
        <FadeIn className="space-y-5">
          <FilterBar>
            <FilterSearch value={search} onChange={setSearch} placeholder="Search name, email, company or project" />
          </FilterBar>
          {shown.length === 0 ? (
            <EmptyState size="compact" title="No match" description="Try another search." />
          ) : (
            <Card>
              <CardContent className="pt-2">
                <ul className="divide-y divide-[var(--tm-border)]">
                  {shown.map((c) => (
                    <li key={c.id} className="flex flex-col gap-3 py-4 lg:flex-row lg:items-center">
                      <div className="flex min-w-0 items-center gap-3 lg:w-[320px]">
                        <Avatar name={c.name} src={c.avatar_url ?? undefined} size="md" />
                        <div className="min-w-0">
                          <p className="truncate text-[14px] font-bold text-[var(--tm-ink)]">{c.name}</p>
                          <p className="truncate text-[12.5px] text-[var(--tm-ink-muted)]">
                            {c.email}
                            {c.client_company && ` · ${c.client_company}`}
                          </p>
                        </div>
                      </div>
                      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                        {c.projects.length === 0 && <span className="text-[12.5px] text-[var(--tm-ink-muted)]">No project access</span>}
                        {c.projects.map((p) => (
                          <span key={p.id} className="inline-flex items-center gap-1 rounded-full bg-[var(--tm-card-muted)] py-1 pl-3 pr-1 text-[12.5px] font-bold text-[var(--tm-ink-soft)]">
                            <button type="button" className="hover:underline" onClick={() => navigate(`/admin/projects/${p.id}?tab=clients`)}>
                              {p.name}
                            </button>
                            <button
                              type="button"
                              aria-label={`Remove ${c.name} from ${p.name}`}
                              title="Remove from this project"
                              onClick={() => void removeProject(c, p)}
                              className="grid h-6 w-6 place-items-center rounded-full hover:bg-[var(--tm-danger-bg)] hover:text-[var(--tm-danger)]"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </span>
                        ))}
                      </div>
                      <div className="flex flex-wrap items-center gap-3 lg:justify-end">
                        {!c.is_active && <Badge variant="default" size="sm">Deactivated</Badge>}
                        <span className="text-[12.5px] text-[var(--tm-ink-muted)]">
                          {c.last_active ? `Last active ${formatDate(c.last_active, 'MMM d, yyyy')}` : 'Never signed in'}
                        </span>
                        {c.projects.length > 0 && (
                          <Button size="sm" variant="ghost" onClick={() => void removeAll(c)}>
                            Remove access
                          </Button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}
        </FadeIn>
      )}
      <InviteClientFlow isOpen={inviting} onClose={() => setInviting(false)} onDone={load} />
    </>
  );
};
