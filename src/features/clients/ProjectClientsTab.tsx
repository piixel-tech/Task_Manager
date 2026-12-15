import React, { useCallback, useEffect, useState } from 'react';
import { Handshake, RefreshCw, UserPlus, X } from 'lucide-react';
import { Avatar } from '../../components/ui/Avatar';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card, CardContent } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import { Input } from '../../components/ui/Input';
import { Modal } from '../../components/ui/Modal';
import { Select } from '../../components/ui/Select';
import { SkeletonGrid } from '../../components/ui/Skeleton';
import { useConfirm } from '../../hooks/useConfirm';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { clientsApi, type ClientInviteLink, type ClientStatus, type ProjectClientRow } from '../../services/http/clientsApi';
import { socket } from '../../services/socket';
import { formatDate } from '../../utils/time';
import { InviteLinkModal } from './InviteLinkModal';

const STATUS: Record<ClientStatus, { label: string; variant: 'warning' | 'success' | 'default' }> = {
  invited: { label: 'Invited', variant: 'warning' },
  active: { label: 'Active', variant: 'success' },
  removed: { label: 'Removed', variant: 'default' }
};

const day = (iso: string | null) => (iso ? formatDate(iso, 'MMM d, yyyy') : '—');

/** Invite a client to one project. From a project the project is fixed; from the Team or Clients page pass `projects` and they pick one. */
export const InviteModal: React.FC<{
  projectId?: string;
  projects?: { id: string; name: string }[];
  isOpen: boolean;
  onClose: () => void;
  onInvited: (link: ClientInviteLink) => void;
}> = ({ projectId, projects, isOpen, onClose, onInvited }) => {
  const confirm = useConfirm();
  const f = useFieldErrors<'name' | 'email' | 'project'>();
  const [picked, setPicked] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [company, setCompany] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setName('');
    setEmail('');
    setCompany('');
    setPicked('');
    f.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const problems: Parameters<typeof f.fail>[0] = {};
    const target = projectId ?? picked;
    if (!target) problems.project = 'Choose a project';
    if (!name.trim()) problems.name = 'Enter their name';
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) problems.email = 'Enter a valid email address';
    if (Object.keys(problems).length > 0) return f.fail(problems);
    f.reset();
    let link: ClientInviteLink | undefined;
    const ok = await confirm({
      title: `Invite ${name.trim()}?`,
      message: 'You get a link to send them. It works for 7 days.',
      confirmLabel: 'Create invite',
      action: async () => {
        link = await clientsApi.invite(target, { name: name.trim(), email: email.trim(), client_company: company.trim() });
      },
      successTitle: 'Invitation created'
    });
    if (ok && link) onInvited(link);
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Invite a client" description="They see this project only, and only what is not hidden from clients." maxWidth="md">
      <form noValidate onSubmit={submit} className="space-y-4">
        {!projectId && (
          <Select
            label="Project"
            data-field="project"
            data-label="project"
            error={f.errors.project}
            value={picked}
            onChange={(e) => { setPicked(e.target.value); f.clear('project'); }}
            options={[{ value: '', label: projects?.length ? 'Choose a project' : 'No projects yet' }, ...(projects ?? []).map((p) => ({ value: p.id, label: p.name }))]}
          />
        )}
        <Input label="Name" value={name} maxLength={100} data-field="name" data-label="name" error={f.errors.name} onChange={(e) => { setName(e.target.value); f.clear('name'); }} required />
        <Input label="Email" type="email" value={email} data-field="email" data-label="email" error={f.errors.email} onChange={(e) => { setEmail(e.target.value); f.clear('email'); }} required />
        <Input label="Client company (optional)" value={company} maxLength={100} onChange={(e) => setCompany(e.target.value)} />
        <div className="flex justify-end gap-3 border-t border-[var(--tm-border)] pt-5">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit">Create invite</Button>
        </div>
      </form>
    </Modal>
  );
};

/** Project > Clients: who from outside can follow this project, and the invitations still open. */
export const ProjectClientsTab: React.FC<{ projectId: string; projectName: string }> = ({ projectId, projectName }) => {
  const confirm = useConfirm();
  const [rows, setRows] = useState<ProjectClientRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);
  const [link, setLink] = useState<ClientInviteLink | null>(null);

  const load = useCallback(() => {
    clientsApi
      .forProject(projectId)
      .then((r) => {
        setRows(r);
        setError(null);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Could not load the clients'));
  }, [projectId]);

  useEffect(() => {
    load();
    return socket.on('notification', (n: { type?: string }) => n?.type?.startsWith('client_') && load());
  }, [load]);

  const resend = async (row: ProjectClientRow) => {
    let fresh: ClientInviteLink | undefined;
    const ok = await confirm({
      title: `New link for ${row.name}?`,
      message: 'You get a fresh link that works for 7 days. The old one stops working.',
      confirmLabel: 'Resend',
      action: async () => {
        fresh = await clientsApi.resend(row.invite_id!);
      },
      successTitle: 'New link ready'
    });
    if (ok && fresh) {
      setLink(fresh);
      load();
    }
  };

  const revoke = async (row: ProjectClientRow) => {
    const ok = await confirm({
      title: `Revoke ${row.name}’s invitation?`,
      message: 'The link they were sent stops working.',
      confirmLabel: 'Revoke',
      danger: true,
      action: () => clientsApi.revoke(row.invite_id!),
      successTitle: 'Invitation revoked'
    });
    if (ok) load();
  };

  const remove = async (row: ProjectClientRow) => {
    const ok = await confirm({
      title: `Remove ${row.name} from ${projectName}?`,
      message: 'Their access stops at once, including this project’s chats. What they wrote and approved stays in the history.',
      confirmLabel: 'Remove client',
      danger: true,
      action: () => clientsApi.remove(projectId, row.user_id!),
      successTitle: 'Client removed'
    });
    if (ok) load();
  };

  return (
    <div className="space-y-5 pb-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[20px] font-bold text-[var(--tm-ink)]">Clients</h2>
          <p data-hint className="mt-0.5 text-[13px] text-[var(--tm-ink-muted)]">People outside your team who follow this project.</p>
        </div>
        <Button size="sm" onClick={() => setInviting(true)} leftIcon={<UserPlus className="h-4 w-4" />}>
          Invite client
        </Button>
      </div>

      {error && <div className="tm-error px-4 py-3 text-xs font-semibold">{error}</div>}

      {!rows ? (
        error ? null : <SkeletonGrid count={2} />
      ) : rows.length === 0 ? (
        <EmptyState icon={<Handshake className="h-6 w-6" />} title="No clients yet" description="Invite a client to let them follow this project." actionLabel="Invite client" onAction={() => setInviting(true)} />
      ) : (
        <Card>
          <CardContent className="pt-2">
            <ul className="divide-y divide-[var(--tm-border)]">
              {rows.map((row) => (
                <li key={row.invite_id ?? row.user_id} className="flex flex-col gap-3 py-4 lg:flex-row lg:items-center">
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <Avatar name={row.name} size="md" />
                    <div className="min-w-0">
                      <p className="truncate text-[14px] font-bold text-[var(--tm-ink)]">{row.name}</p>
                      <p className="truncate text-[12.5px] text-[var(--tm-ink-muted)]">
                        {row.email}
                        {row.client_company && ` · ${row.client_company}`}
                      </p>
                    </div>
                  </div>
                  <dl className="grid grid-cols-3 gap-3 text-[12.5px] lg:w-[420px]">
                    {[
                      ['Invited by', row.invited_by?.name ?? '—'],
                      row.status === 'invited' ? [row.expired ? 'Expired' : 'Link expires', day(row.expires_at)] : ['Joined', day(row.joined_at)],
                      ['Last active', day(row.last_active)]
                    ].map(([term, value]) => (
                      <div key={term} className="min-w-0">
                        <dt className="text-[11px] font-bold uppercase tracking-wide text-[var(--tm-ink-muted)]">{term}</dt>
                        <dd className="truncate font-semibold text-[var(--tm-ink-soft)]">{value}</dd>
                      </div>
                    ))}
                  </dl>
                  <div className="flex flex-wrap items-center gap-2 lg:w-[250px] lg:justify-end">
                    <Badge variant={STATUS[row.status].variant} size="sm">
                      {STATUS[row.status].label}
                    </Badge>
                    {row.status === 'invited' && (
                      <>
                        <Button size="sm" variant="outline" onClick={() => void resend(row)} leftIcon={<RefreshCw className="h-4 w-4" />}>
                          Resend
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => void revoke(row)}>
                          Revoke
                        </Button>
                      </>
                    )}
                    {row.status === 'active' && (
                      <Button size="sm" variant="ghost" onClick={() => void remove(row)} leftIcon={<X className="h-4 w-4" />}>
                        Remove
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      <InviteModal
        projectId={projectId}
        isOpen={inviting}
        onClose={() => setInviting(false)}
        onInvited={(made) => {
          setInviting(false);
          setLink(made);
          load();
        }}
      />
      <InviteLinkModal link={link} onClose={() => setLink(null)} />
    </div>
  );
};
