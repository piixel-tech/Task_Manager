import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CalendarDays,
  Edit2,
  Eye,
  KeyRound,
  Mail,
  MessageSquare,
  MoreVertical,
  Plus,
  Shuffle,
  Users
} from 'lucide-react';
import { userService, taskService } from '../../../services';
import type { User, UserRole, Task } from '../../../types';
import { fetchCompanies, type ApiCompany } from '../../../services/http/mappers';
import { useAppStore } from '../../../store/useAppStore';
import { useUserStore } from '../../../store/useUserStore';
import { useAuthStore } from '../../../store/authStore';
import { Button } from '../../../components/ui/Button';
import { InviteClientFlow } from '../../clients/InviteClientFlow';
import { Badge } from '../../../components/ui/Badge';
import { StatusChip } from '../../../components/ui/StatusChip';
import { Avatar } from '../../../components/ui/Avatar';
import { Modal } from '../../../components/ui/Modal';
import { ConfirmDialog } from '../../../components/ui/ConfirmDialog';
import { SuccessDialog } from '../../../components/ui/SuccessDialog';
import { Drawer } from '../../../components/ui/Drawer';
import { BirthdayFields } from '../../../components/ui/BirthdayFields';
import { Input } from '../../../components/ui/Input';
import { PasswordInput } from '../../../components/ui/PasswordInput';
import { PasswordRules } from '../../../components/ui/PasswordRules';
import { passwordApi } from '../../../services/http/passwordApi';
import { teamInviteApi, type TeamInvite } from '../../../services/http/teamInviteApi';
import { generatePassword, passwordIsValid } from '../../../utils/passwordRules';
import { Select } from '../../../components/ui/Select';
import { FilterBar, FilterSearch } from '../../../components/ui/FilterBar';
import { PillTabs } from '../../../components/ui/PillTabs';
import { PageHeader } from '../../../components/ui/PageHeader';
import { TeamAttendance } from '../components/TeamAttendance';
import { StaggerItem } from '../../../components/ui/Stagger';
import { EmptyState } from '../../../components/ui/EmptyState';
import { SkeletonGrid } from '../../../components/ui/Skeleton';
import { formatDate } from '../../../utils/time';
import { EmployeeTaskTabs } from '../../tasks/components/EmployeeTaskTabs';

interface UserForm {
  name: string;
  email: string;
  password: string;
  role: UserRole;
  companyId: string;
  /** Job role shown under the person's name everywhere. */
  jobTitle: string;
  birthday: string;
  birthYear: string;
  joiningDate: string;
}

const emptyForm: UserForm = { name: '', email: '', password: '', role: 'employee', companyId: '', jobTitle: '', birthday: '', birthYear: '', joiningDate: '' };

type PendingAction =
  | { kind: 'create' }
  | { kind: 'invite' }
  | { kind: 'resendInvite' | 'cancelInvite'; invite: TeamInvite }
  | { kind: 'edit' | 'reset' | 'sendlink' | 'deactivate' | 'rehire' | 'delete'; user: User };

const nameOf = (a: PendingAction) => ('user' in a ? a.user.name : 'invite' in a ? a.invite.name : 'This member');

const CONFIRM_COPY: Record<
  PendingAction['kind'],
  { title: string; action: string; message: (a: PendingAction, form: UserForm) => React.ReactNode }
> = {
  create: {
    title: 'Create this account?',
    action: 'Create account',
    message: (_a, f) => `${f.name.trim()} (${f.email.trim()}) will be added as ${f.role}.`
  },
  invite: {
    title: 'Send this invitation?',
    action: 'Send invitation',
    message: (_a, f) => `${f.name.trim()} will get an email at ${f.email.trim()} with a "Join Task Manager" button. The link works for 7 days.`
  },
  resendInvite: {
    title: 'Resend this invitation?',
    action: 'Resend',
    message: (a) => `${nameOf(a)} gets a new email with a fresh link that works for 7 days. The old link stops working.`
  },
  cancelInvite: {
    title: 'Cancel this invitation?',
    action: 'Cancel invitation',
    message: (a) => `${nameOf(a)} will not be able to join with the link they were sent.`
  },
  edit: {
    title: 'Save changes?',
    action: 'Save',
    message: (a) => `Update the details for ${nameOf(a)}.`
  },
  reset: {
    title: 'Set a temporary password?',
    action: 'Set password',
    message: (a) =>
      `${nameOf(a)} will be signed out everywhere and must choose their own password at their next sign-in. They get an email saying it was changed.`
  },
  sendlink: {
    title: 'Send a reset link?',
    action: 'Send link',
    message: (a) => `${nameOf(a)} will get an email with a link to choose a new password. It works once and expires in 30 minutes.`
  },
  deactivate: {
    title: 'Deactivate this member?',
    action: 'Deactivate',
    message: (a) =>
      `${nameOf(a)} will no longer be able to sign in. Their records are kept and you can reactivate them later.`
  },
  delete: {
    title: 'Delete this member for good?',
    action: 'Delete permanently',
    message: (a) =>
      `${nameOf(a)} is removed for good, with their sign-ins and notifications. This cannot be undone. Their tasks, time logs and messages stay as history, without a name.`
  },
  rehire: {
    title: 'Reactivate this member?',
    action: 'Reactivate',
    message: (a) => `${nameOf(a)} will be able to sign in again.`
  }
};

type SortKey = 'name' | 'email' | 'role' | 'company' | 'status' | 'joined' | 'tasks';
type SortDir = 'asc' | 'desc';

const COLUMNS: { key: SortKey; label: string }[] = [
  { key: 'name', label: 'Name' },
  { key: 'email', label: 'Email' },
  { key: 'role', label: 'Role' },
  { key: 'company', label: 'Company' },
  { key: 'status', label: 'Status' },
  { key: 'joined', label: 'Joined' },
  { key: 'tasks', label: 'Open tasks' }
];

/** Clients belong to none of our companies; they show their own business instead. */
const outside = (u: User) => u.role === 'client' && !u.companyId;
const companyLabel = (u: User) => (outside(u) ? u.clientCompany || 'Client' : u.company === 'piixel' ? 'Piixel Studio' : 'Unwork SaaS');

const compare = (a: string | number, b: string | number) =>
  typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b), undefined, { sensitivity: 'base', numeric: true });

/** Small tag on people (and invitations) whose address is not a company email. */
const ExternalTag: React.FC = () => (
  <span className="rounded-full border border-[var(--tm-border)] px-2 py-0.5 text-[10.5px] font-bold text-[var(--tm-ink-muted)]">External email</span>
);

const FormError: React.FC<{ message: string | null }> = ({ message }) =>
  message ? (
    <div className="tm-error px-4 py-3 text-xs font-semibold">
      {message}
    </div>
  ) : null;

export const AdminUsersPage: React.FC = () => {
  const navigate = useNavigate();
  const { companyFilter, showToast } = useAppStore();
  const [users, setUsers] = useState<User[]>([]);
  const [invites, setInvites] = useState<TeamInvite[]>([]);
  /** The add form: a company email (an admin sets the password) or any other email (an invitation). */
  const [external, setExternal] = useState(false);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);

  // Modal controls
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [resettingUser, setResettingUser] = useState<User | null>(null);
  const [viewingUser, setViewingUser] = useState<User | null>(null);
  // The "more" menu of a row: which person, and where its button is on screen.
  const [menu, setMenu] = useState<{ user: User; top: number; right: number } | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const me = useAuthStore((st) => st.user);

  // Confirm -> run -> success flow
  const [confirm, setConfirm] = useState<PendingAction | null>(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [success, setSuccess] = useState<{ title: string; message: string } | null>(null);

  // Browse controls
  const [query, setQuery] = useState('');
  const [statusTab, setStatusTab] = useState<'all' | 'left'>('all');
  const [sort, setSort] = useState<{ key: SortKey; dir: SortDir }>({ key: 'name', dir: 'asc' });

  const [companies, setCompanies] = useState<ApiCompany[]>([]);
  const [form, setForm] = useState<UserForm>(emptyForm);
  const [newPassword, setNewPassword] = useState('');

  const setField = <K extends keyof UserForm>(key: K, value: UserForm[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setFormError(null);
  };

  const fetchData = async () => {
    try {
      const [uList, tList, cList, iList] = await Promise.all([
        userService.getUsers(),
        taskService.getTasks(),
        fetchCompanies(),
        teamInviteApi.list().catch(() => [] as TeamInvite[])
      ]);
      setUsers(uList);
      setInvites(iList);
      setTasks(tList);
      setCompanies(cList);
    } catch (err: any) {
      showToast(err.message || 'Failed to load users');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  const companyOptions = companies.map((c) => ({ value: c.id, label: c.name }));

  const [invitingClient, setInvitingClient] = useState(false);
  const openAdd = () => {
    setForm({ ...emptyForm, companyId: companies[0]?.id ?? '' });
    setExternal(false);
    setFormError(null);
    setIsAddModalOpen(true);
  };

  // Settings > People > "Invite someone" lands here with the form open.
  const [params, setParams] = useSearchParams();
  const wantsInvite = params.get('invite') === '1';
  useEffect(() => {
    if (wantsInvite && companies.length > 0) {
      openAdd();
      setParams({}, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantsInvite, companies.length]);

  const openEdit = (u: User) => {
    setForm({
      name: u.name,
      email: u.loginId,
      password: '',
      role: u.role,
      companyId: u.companyId ?? (u.role === 'client' ? '' : (companies[0]?.id ?? '')),
      jobTitle: u.jobTitle === u.role ? '' : u.jobTitle,
      birthday: u.birthday ?? '',
      birthYear: u.birthYear ? String(u.birthYear) : '',
      joiningDate: u.joiningDate ?? ''
    });
    setFormError(null);
    setEditingUser(u);
  };

  useEffect(() => {
    if (!menu) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !menuRef.current?.contains(e.target as Node)) setMenu(null);
    };
    const closeOnScroll = () => setMenu(null);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    window.addEventListener('scroll', closeOnScroll, true);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
      window.removeEventListener('scroll', closeOnScroll, true);
    };
  }, [menu]);

  /** Email reset and temporary passwords exist for active admins and employees (not for yourself: use Settings). */
  const canReset = (u: User) => u.active && u.role !== 'client' && u.id !== me?.id;

  const openTemporary = (u: User) => {
    setResettingUser(u);
    setNewPassword('');
    setFormError(null);
    setViewingUser(null);
  };

  const closeForms = () => {
    setIsAddModalOpen(false);
    setEditingUser(null);
    setResettingUser(null);
    setFormError(null);
  };

  const syncStores = (updated: User) => {
    useUserStore.getState().setUser(updated);
    const { user: currentUser, setUser: setAuthUser } = useAuthStore.getState();
    if (currentUser?.id === updated.id) setAuthUser(updated);
  };

  // Runs the action the admin just confirmed.
  const runConfirmed = async () => {
    if (!confirm) return;
    setBusy(true);
    try {
      let result: { title: string; message: string };
      switch (confirm.kind) {
        case 'create': {
          const created = await userService.createUser({
            name: form.name.trim(),
            loginId: form.email.trim(),
            password: form.password,
            role: form.role,
            company: 'piixel',
            companyId: form.companyId || undefined,
            jobTitle: form.jobTitle.trim() || form.role,
            active: true
          });
          result = {
            title: 'Member added',
            message: `${created.name} can now sign in with ${created.loginId}.`
          };
          break;
        }
        case 'invite': {
          const sent = await teamInviteApi.create({
            name: form.name.trim(),
            email: form.email.trim(),
            company_id: form.companyId,
            role: form.role === 'admin' ? 'admin' : 'employee',
            title: form.jobTitle.trim()
          });
          result = { title: 'Invitation sent', message: `${sent.name} got an email at ${sent.email}. The link works for 7 days.` };
          break;
        }
        case 'resendInvite': {
          await teamInviteApi.resend(confirm.invite.id);
          result = { title: 'Invitation resent', message: `${confirm.invite.name} got a new link that works for 7 days.` };
          break;
        }
        case 'cancelInvite': {
          await teamInviteApi.cancel(confirm.invite.id);
          result = { title: 'Invitation cancelled', message: `${confirm.invite.name} can no longer join with that link.` };
          break;
        }
        case 'edit': {
          const updated = await userService.updateUser(confirm.user.id, {
            name: form.name.trim(),
            loginId: form.email.trim(),
            role: form.role,
            companyId: form.companyId || undefined,
            jobTitle: form.jobTitle.trim(),
            birthday: form.birthday,
            birthYear: form.birthday && form.birthYear ? Number(form.birthYear) : undefined,
            joiningDate: form.joiningDate
          });
          syncStores(updated);
          result = { title: 'Changes saved', message: `Updated details for ${updated.name}.` };
          break;
        }
        case 'reset': {
          await passwordApi.setTemporaryPassword(confirm.user.id, newPassword);
          result = {
            title: 'Temporary password set',
            message: `${confirm.user.name} must change it when they next sign in. Tell them the password yourself: it is not emailed.`
          };
          break;
        }
        case 'sendlink': {
          await passwordApi.sendResetLink(confirm.user.id);
          result = { title: 'Reset link sent', message: `${confirm.user.name} will get an email with a link that works for 30 minutes.` };
          break;
        }
        case 'deactivate': {
          await userService.deleteUser(confirm.user.id);
          result = {
            title: 'Member deactivated',
            message: `${confirm.user.name} can no longer sign in.`
          };
          break;
        }
        case 'delete': {
          await userService.deletePermanently(confirm.user.id);
          result = { title: 'Member deleted', message: `${confirm.user.name} was removed.` };
          break;
        }
        case 'rehire': {
          const updated = await userService.updateUser(confirm.user.id, { active: true });
          syncStores(updated);
          result = { title: 'Member reactivated', message: `${updated.name} can sign in again.` };
          break;
        }
      }
      setConfirm(null);
      closeForms();
      setSuccess(result);
      fetchData();
    } catch (err: any) {
      // Keep the form open so the admin can fix the input (e.g. duplicate email).
      setConfirm(null);
      const message = err.message || 'Something went wrong';
      if (confirm.kind === 'deactivate' || confirm.kind === 'rehire' || confirm.kind === 'sendlink' || confirm.kind === 'delete' || confirm.kind === 'resendInvite' || confirm.kind === 'cancelInvite') showToast(message);
      else setFormError(message);
      if (confirm.kind === 'invite') fetchData(); // the invitation may have been saved even though its email failed: show it so it can be resent
    } finally {
      setBusy(false);
    }
  };

  const handleOpenProfile = (u: User) => setViewingUser(u);

  const companyUsers = useMemo(
    () => users.filter((u) => companyFilter === 'all' || (!outside(u) && u.company === companyFilter)),
    [users, companyFilter]
  );

  const counts = {
    all: companyUsers.filter((u) => u.active).length,
    left: companyUsers.filter((u) => !u.active).length
  };

  const openTasks = useMemo(() => {
    const counts = new Map<string, number>();
    tasks.forEach((t) => {
      if (t.status !== 'completed') counts.set(t.assignedUserId, (counts.get(t.assignedUserId) ?? 0) + 1);
    });
    return counts;
  }, [tasks]);

  const filteredUsers = useMemo(() => {
    const q = query.trim().toLowerCase();
    const sortValue = (u: User): string | number => {
      switch (sort.key) {
        case 'name':
          return u.name;
        case 'email':
          return u.loginId;
        case 'role':
          return u.role;
        case 'company':
          return companyLabel(u);
        case 'status':
          return u.active ? 'Active' : 'Inactive';
        case 'joined':
          return u.joiningDate ?? '';
        case 'tasks':
          return openTasks.get(u.id) ?? 0;
      }
    };
    return companyUsers
      .filter((u) => {
        const matchesStatus = statusTab === 'all' ? u.active : !u.active;
        const matchesQuery =
          !q ||
          [u.name, u.loginId, u.role, companyLabel(u), u.active ? 'active' : 'inactive'].some((v) => v.toLowerCase().includes(q));
        return matchesStatus && matchesQuery;
      })
      .sort((a, b) => (sort.dir === 'asc' ? 1 : -1) * compare(sortValue(a), sortValue(b)) || compare(a.name, b.name));
  }, [companyUsers, statusTab, query, sort, openTasks]);

  /** Invitations still waiting (Invited) or past their 7 days (Expired), shown with the people on the Everyone tab. */
  const companyNameOf = (id: string) => companies.find((c) => c.id === id)?.name ?? '';
  const filteredInvites = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (statusTab !== 'all') return [];
    return invites.filter(
      (i) =>
        (companyFilter === 'all' || companyNameOf(i.company_id).toLowerCase() === companyFilter) &&
        (!q || [i.name, i.email, i.role, i.title, companyNameOf(i.company_id), i.status === 'expired' ? 'expired' : 'invited'].some((v) => v.toLowerCase().includes(q)))
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invites, statusTab, query, companyFilter, companies]);

  const toggleSort = (key: SortKey) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' }));

  const statusOf = (u: User) =>
    u.active
      ? { tone: 'ok' as const, label: 'Active' }
      : { tone: 'bad' as const, label: 'Inactive' };

  const groups = [
    { id: 'employees', label: 'Employees', users: filteredUsers.filter((u) => u.role !== 'client'), invites: filteredInvites },
    { id: 'clients', label: 'Clients', users: filteredUsers.filter((u) => u.role === 'client'), invites: [] as typeof filteredInvites }
  ].filter((g) => g.users.length + g.invites.length > 0);

  // Team has two tabs: the member list and (admin only, read-only) Team Attendance.
  const attendance = params.get('tab') === 'attendance';
  const viewTabs = (
    <PillTabs
      activeTab={attendance ? 'attendance' : 'members'}
      onChange={(t) => setParams(t === 'attendance' ? { tab: 'attendance' } : {}, { replace: true })}
      tabs={[
        { id: 'members', label: 'Members' },
        { id: 'attendance', label: 'Team Attendance' }
      ]}
    />
  );

  /** One table of people (and the invitations waiting for them): employees and clients are never mixed in one list. */
  const renderTable = (us: typeof filteredUsers, is: typeof filteredInvites) => (
<div className="animate-fade-in overflow-x-auto rounded-[var(--tm-radius-xl)] border border-[var(--tm-border)] bg-[var(--tm-card)] shadow-soft-xs">
          <table className="tm-stack w-full min-w-[960px] max-lg:min-w-0 text-left text-[13px]">
            <thead className="border-b border-[var(--tm-border)] bg-[var(--tm-card-muted)]">
              <tr>
                {COLUMNS.map((c) => {
                  const active = sort.key === c.key;
                  const Icon = !active ? ArrowUpDown : sort.dir === 'asc' ? ArrowUp : ArrowDown;
                  return (
                    <th
                      key={c.key}
                      scope="col"
                      aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
                      className="px-4 py-3"
                    >
                      <button
                        type="button"
                        onClick={() => toggleSort(c.key)}
                        className={`group inline-flex items-center gap-1.5 text-[11.5px] font-bold uppercase tracking-wide hover:text-[var(--tm-ink)] ${
                          active ? 'text-[var(--tm-ink)]' : 'text-[var(--tm-ink-muted)]'
                        }`}
                      >
                        {c.label}
                        <Icon className={`h-3.5 w-3.5 ${active ? 'text-[var(--tm-primary-dark)]' : 'opacity-50 group-hover:opacity-100'}`} />
                      </button>
                    </th>
                  );
                })}
                <th scope="col" className="px-4 py-3 text-right text-[11.5px] font-bold uppercase tracking-wide text-[var(--tm-ink-muted)]">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--tm-border)]">
              {is.map((i) => {
                const company = companyNameOf(i.company_id);
                return (
                  <tr key={`invite-${i.id}`} className="hover:bg-[var(--tm-card-muted)]">
                    <td className="px-4 py-3 max-lg:!pb-3 max-lg:[&::before]:!hidden">
                      <div className="flex items-center gap-3">
                        <Avatar name={i.name} size="sm" />
                        <span className="min-w-0">
                          <span className="flex flex-wrap items-center gap-1.5 font-bold text-[var(--tm-ink)]">
                            {i.name}
                            <ExternalTag />
                          </span>
                          {i.title && <span className="block text-[12px] text-[var(--tm-ink-muted)]">{i.title}</span>}
                        </span>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-[var(--tm-ink-soft)]">{i.email}</td>
                    <td className="px-4 py-3">
                      <Badge variant={i.role === 'admin' ? 'both' : 'default'} size="sm" className="capitalize">
                        {i.role}
                      </Badge>
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant={company.toLowerCase() === 'unwork' ? 'unwork' : 'piixel'} size="sm">
                        {company}
                      </Badge>
                    </td>
                    <td className="px-4 py-3">
                      <StatusChip tone={i.status === 'expired' ? 'warn' : 'info'} size="sm">
                        {i.status === 'expired' ? 'Expired' : 'Invited'}
                      </StatusChip>
                    </td>
                    <td className="px-4 py-3 text-[var(--tm-ink-muted)]">—</td>
                    <td className="px-4 py-3 text-[var(--tm-ink-muted)]">—</td>
                    <td className="px-4 py-3 max-lg:!mt-1 max-lg:!border-t max-lg:!border-[var(--tm-border)] max-lg:!pt-3">
                      <div className="flex items-center justify-end gap-1.5 max-lg:w-full max-lg:justify-start max-lg:gap-2">
                        <Button variant="outline" size="sm" aria-label={`Resend the invitation to ${i.name}`} onClick={() => setConfirm({ kind: 'resendInvite', invite: i })}>
                          Resend
                        </Button>
                        <Button variant="danger" size="sm" aria-label={`Cancel the invitation to ${i.name}`} onClick={() => setConfirm({ kind: 'cancelInvite', invite: i })}>
                          Cancel
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {us.map((u) => {
                const status = statusOf(u);
                return (
                  <tr key={u.id} className="hover:bg-[var(--tm-card-muted)]">
                    <td className="px-4 py-3 max-lg:!pb-3 max-lg:[&::before]:!hidden">
                      <div className="flex items-center gap-3">
                        <Avatar name={u.name} src={u.avatarUrl} size="sm" />
                        <span className="min-w-0">
                          <span className="flex flex-wrap items-center gap-1.5 font-bold text-[var(--tm-ink)]">
                            {u.name}
                            {u.externalEmail && <ExternalTag />}
                          </span>
                          {u.jobTitle !== u.role && <span className="block text-[12px] text-[var(--tm-ink-muted)]">{u.jobTitle}</span>}
                        </span>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-[var(--tm-ink-soft)]">{u.loginId}</td>
                    <td className="px-4 py-3">
                      <Badge variant={u.role === 'admin' ? 'both' : 'default'} size="sm" className="capitalize">
                        {u.role}
                      </Badge>
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant={outside(u) ? 'default' : u.company === 'piixel' ? 'piixel' : 'unwork'} size="sm">
                        {companyLabel(u)}
                      </Badge>
                    </td>
                    <td className="px-4 py-3">
                      <StatusChip tone={status.tone} size="sm">
                        {status.label}
                      </StatusChip>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 tabular-nums text-[var(--tm-ink-soft)]">
                      {u.joiningDate ? formatDate(u.joiningDate, 'MMM d, yyyy') : '—'}
                    </td>
                    <td className="px-4 py-3 tabular-nums text-[var(--tm-ink-soft)]">{openTasks.get(u.id) ?? 0}</td>
                    <td className="px-4 py-3 max-lg:!mt-1 max-lg:!border-t max-lg:!border-[var(--tm-border)] max-lg:!pt-3">
                      <div className="flex items-center justify-end gap-1.5 max-lg:w-full max-lg:justify-start max-lg:gap-2">
                        <Button variant="ghost" size="sm" aria-label={`Message ${u.name}`} onClick={() => navigate('/admin/chat')}>
                          <MessageSquare className="h-4 w-4" />
                        </Button>
                        <Button variant="ghost" size="sm" aria-label={`View ${u.name}'s profile`} onClick={() => handleOpenProfile(u)}>
                          <Eye className="h-4 w-4" />
                        </Button>
                        <Button variant="ghost" size="sm" aria-label={`Edit ${u.name}`} onClick={() => openEdit(u)}>
                          <Edit2 className="h-4 w-4" />
                        </Button>
                        {canReset(u) && (
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={`More actions for ${u.name}`}
                            aria-haspopup="menu"
                            aria-expanded={menu?.user.id === u.id}
                            onClick={(e) => {
                              const r = e.currentTarget.getBoundingClientRect();
                              setMenu(menu?.user.id === u.id ? null : { user: u, top: r.bottom + 6, right: window.innerWidth - r.right });
                            }}
                          >
                            <MoreVertical className="h-4 w-4" />
                          </Button>
                        )}
                        {u.active ? (
                          <Button variant="danger" size="sm" onClick={() => setConfirm({ kind: 'deactivate', user: u })}>
                            Deactivate
                          </Button>
                        ) : (
                          <>
                            <Button
                              variant="outline"
                              size="sm"
                              className="border-[var(--tm-success-ring)] text-[var(--tm-success)] hover:bg-[var(--tm-success-bg)]"
                              onClick={() => setConfirm({ kind: 'rehire', user: u })}
                            >
                              Reactivate
                            </Button>
                            <Button variant="danger" size="sm" onClick={() => setConfirm({ kind: 'delete', user: u })}>
                              Delete
                            </Button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
  );

  if (attendance) {
    return (
      <>
        <PageHeader title="Team" description="Who is in, remote, on leave or on a half day." />
        {viewTabs}
        <TeamAttendance />
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Employees"
        description="Everyone on the team. Sort by column or search."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => setInvitingClient(true)} leftIcon={<Plus className="h-4 w-4" />}>
              Invite client
            </Button>
            <Button size="sm" onClick={openAdd} leftIcon={<Plus className="h-4 w-4" />}>
              Invite person
            </Button>
          </div>
        }
      />

      {viewTabs}

      {/* Filters */}
      <StaggerItem>
        <FilterBar
          activeCount={(query.trim() ? 1 : 0) + (statusTab !== 'all' ? 1 : 0)}
          onClear={() => {
            setQuery('');
            setStatusTab('all');
          }}
        >
          <PillTabs
            activeTab={statusTab}
            onChange={(t) => setStatusTab(t as typeof statusTab)}
            tabs={[
              { id: 'all', label: 'Everyone', count: counts.all },
              { id: 'left', label: 'Inactive', count: counts.left }
            ]}
          />
          <FilterSearch value={query} onChange={setQuery} placeholder="Search name, email, role or company" />
        </FilterBar>
      </StaggerItem>

      {/* Employees table */}
      {loading ? (
        <SkeletonGrid count={6} />
      ) : filteredUsers.length === 0 && filteredInvites.length === 0 ? (
        <EmptyState
          icon={<Users className="h-6 w-6 text-[var(--tm-primary-dark)]" />}
          title="No matching team members"
          description="Try adjusting your search terms or status filter."
        />
      ) : (
        <div className="space-y-8">
          {groups.map((g) => (
            <section key={g.id} aria-label={g.label} className="space-y-3">
              <div className="flex items-center gap-2.5 px-1">
                <h2 className="text-[15px] font-extrabold text-[var(--tm-ink)]">{g.label}</h2>
                <span className="rounded-full bg-[var(--tm-card-muted)] px-2.5 py-0.5 text-[12px] font-bold tabular-nums text-[var(--tm-ink-soft)]">{g.users.length + g.invites.length}</span>
              </div>
              {renderTable(g.users, g.invites)}
            </section>
          ))}
        </div>
      )}

      {/* Employee profile — right-side drawer */}
      <Drawer
        isOpen={!!viewingUser}
        onClose={() => setViewingUser(null)}
        title="Employee profile"
        description={viewingUser ? (viewingUser.jobTitle !== viewingUser.role ? `${viewingUser.jobTitle} · ${viewingUser.loginId}` : viewingUser.loginId) : undefined}
        width="lg"
        footer={
          <div className="flex justify-end gap-3">
            <Button variant="outline" onClick={() => setViewingUser(null)}>
              Close
            </Button>
            {viewingUser && (
              <>
                <Button
                  variant="outline"
                  onClick={() => navigate(`/admin/calendar/${viewingUser.id}`)}
                  leftIcon={<CalendarDays className="h-4 w-4" />}
                >
                  Calendar
                </Button>
                <Button
                  variant="outline"
                  onClick={() => openTemporary(viewingUser)}
                >
                  Temporary password
                </Button>
                <Button
                  onClick={() => {
                    openEdit(viewingUser);
                    setViewingUser(null);
                  }}
                  leftIcon={<Edit2 className="h-4 w-4" />}
                >
                  Edit
                </Button>
              </>
            )}
          </div>
        }
      >
        {viewingUser && (
          <div className="space-y-7">
            {/* Identity */}
            <div className="flex items-center gap-4 rounded-[var(--tm-radius-lg)] bg-[var(--tm-card-muted)] p-5">
              <div className="rounded-full bg-[var(--tm-bg-sunken)] p-2">
                <Avatar name={viewingUser.name} src={viewingUser.avatarUrl} size="xl" ring />
              </div>
              <div className="min-w-0">
                <h3 className="truncate text-[19px] font-extrabold tracking-[-0.02em] text-[var(--tm-ink)]">
                  {viewingUser.name}
                </h3>
                <p className="text-[13px] capitalize text-[var(--tm-ink-muted)]">{viewingUser.role}</p>
                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  <Badge
                    variant={outside(viewingUser) ? 'default' : viewingUser.company === 'piixel' ? 'piixel' : 'unwork'}
                    size="sm"
                    className={outside(viewingUser) ? undefined : 'capitalize'}
                  >
                    {outside(viewingUser) ? companyLabel(viewingUser) : viewingUser.company}
                  </Badge>
                  <StatusChip tone={statusOf(viewingUser).tone} size="sm">
                    {statusOf(viewingUser).label}
                  </StatusChip>
                </div>
              </div>
            </div>

            {/* Tasks */}
            <section>
              <EmployeeTaskTabs userId={viewingUser.id} />
            </section>

          </div>
        )}
      </Drawer>

      {/* Add / Edit member */}
      <Modal
        isOpen={isAddModalOpen || !!editingUser}
        onClose={closeForms}
        title={editingUser ? `Edit ${editingUser.name}` : external ? 'Invite someone with any email' : 'Add a new team member'}
        description={editingUser ? 'Update member details.' : external ? 'We email them a link to join. It works for 7 days.' : 'They sign in with their email and password.'}
        maxWidth="lg"
      >
        <form noValidate
          onSubmit={(e) => {
            e.preventDefault();
            setConfirm(editingUser ? { kind: 'edit', user: editingUser } : external ? { kind: 'invite' } : { kind: 'create' });
          }}
          className="space-y-4"
        >
          <FormError message={formError} />

          {!editingUser && (
            <PillTabs
              size="sm"
              activeTab={external ? 'external' : 'company'}
              onChange={(t) => {
                setExternal(t === 'external');
                if (t === 'external' && form.role === 'client') setField('role', 'employee');
              }}
              tabs={[
                { id: 'company', label: 'Company email' },
                { id: 'external', label: 'External email' }
              ]}
            />
          )}

          <Input
            label="Full name"
            placeholder="e.g. Rahul Verma"
            value={form.name}
            onChange={(e) => setField('name', e.target.value)}
            required
          />

          <Input
            label="Job role"
            placeholder="e.g. Video editor"
            value={form.jobTitle}
            onChange={(e) => setField('jobTitle', e.target.value)}
            maxLength={80}
          />

          {editingUser && (
            <>
              <div>
                <BirthdayFields value={form.birthday} year={form.birthYear} onChange={(b, y) => setForm((f) => ({ ...f, birthday: b, birthYear: y }))} />
                <p className="mt-1.5 pl-1 text-[11.5px] text-[var(--tm-ink-muted)]">The team sees the day and month only. The year is never shown.</p>
              </div>
              <Input
                label="Joining date"
                type="date"
                value={form.joiningDate}
                max={new Date().toISOString().slice(0, 10)}
                onChange={(e) => setField('joiningDate', e.target.value)}
                helperText="Used for work anniversaries."
              />
            </>
          )}

          <Input
            label="Email"
            type="email"
            placeholder={external ? 'rahul@gmail.com' : 'rahul@company.com'}
            helperText={external ? 'Any address: they get the invitation here and sign in with it.' : undefined}
            value={form.email}
            onChange={(e) => setField('email', e.target.value)}
            required
          />

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {form.role !== 'client' && (
              <Select
                label="Company"
                value={form.companyId}
                onChange={(e) => setField('companyId', e.target.value)}
                options={companyOptions}
              />
            )}

            <Select
              label="Role"
              value={form.role}
              onChange={(e) => {
                const role = e.target.value as UserRole;
                setForm((f) => ({ ...f, role, companyId: role === 'client' ? '' : f.companyId || (companies[0]?.id ?? '') }));
                setFormError(null);
              }}
              options={[
                { value: 'employee', label: 'Employee' },
                ...(external ? [] : [{ value: 'client', label: 'Client' }]),
                { value: 'admin', label: 'Admin' }
              ]}
            />
          </div>

          {!editingUser && !external && (
            <PasswordInput
              label="Password"
                            autoComplete="new-password"
              helperText="At least 8 characters."
              minLength={8}
              value={form.password}
              onChange={(e) => setField('password', e.target.value)}
              required
            />
          )}

          <div className="flex justify-end gap-3 border-t border-[var(--tm-border)] pt-5">
            <Button variant="outline" type="button" onClick={closeForms}>
              Cancel
            </Button>
            <Button type="submit">{editingUser ? 'Save changes' : external ? 'Send invitation' : 'Create account'}</Button>
          </div>
        </form>
      </Modal>

      {/* Person menu (portal: the table scrolls sideways and would clip it) */}
      {menu &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            aria-label={`Actions for ${menu.user.name}`}
            style={{ position: 'fixed', top: menu.top, right: menu.right }}
            className="z-[60] min-w-[220px] rounded-[var(--tm-radius-md)] border border-[var(--tm-border)] bg-[var(--tm-card)] p-1.5 shadow-soft-lg"
          >
            <button
              role="menuitem"
              type="button"
              className="flex w-full items-center gap-2.5 rounded-[var(--tm-radius-sm)] px-3 py-2.5 text-left text-[13px] font-semibold text-[var(--tm-ink)] hover:bg-[var(--tm-card-muted)]"
              onClick={() => {
                setConfirm({ kind: 'sendlink', user: menu.user });
                setMenu(null);
              }}
            >
              <Mail className="h-4 w-4 text-[var(--tm-ink-muted)]" /> Send reset link
            </button>
            <button
              role="menuitem"
              type="button"
              className="flex w-full items-center gap-2.5 rounded-[var(--tm-radius-sm)] px-3 py-2.5 text-left text-[13px] font-semibold text-[var(--tm-ink)] hover:bg-[var(--tm-card-muted)]"
              onClick={() => {
                openTemporary(menu.user);
                setMenu(null);
              }}
            >
              <KeyRound className="h-4 w-4 text-[var(--tm-ink-muted)]" /> Set temporary password
            </button>
          </div>,
          document.body
        )}

      {/* Temporary password */}
      <Modal
        isOpen={!!resettingUser}
        onClose={closeForms}
        title={resettingUser ? `Temporary password — ${resettingUser.name}` : 'Temporary password'}
        description="Signed out everywhere; they must choose their own at next sign-in."
      >
        {resettingUser && (
          <form noValidate
            onSubmit={(e) => {
              e.preventDefault();
              if (!passwordIsValid(newPassword)) {
                setFormError('The password does not meet the rules below.');
                return;
              }
              setConfirm({ kind: 'reset', user: resettingUser });
            }}
            className="space-y-4"
          >
            <FormError message={formError} />

            <PasswordInput
              label="Temporary password"
              helperText="You tell them this password yourself. It is never emailed."
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => {
                setNewPassword(e.target.value);
                setFormError(null);
              }}
              required
            />
            <Button variant="outline" size="sm" type="button" leftIcon={<Shuffle className="h-4 w-4" />} onClick={() => setNewPassword(generatePassword())}>
              Generate one
            </Button>
            <div className="rounded-[var(--tm-radius-md)] bg-[var(--tm-card-muted)] p-4 text-[var(--tm-ink)]">
              <PasswordRules password={newPassword} />
            </div>

            <div className="flex justify-end gap-3 pt-2">
              <Button variant="outline" type="button" onClick={closeForms}>
                Cancel
              </Button>
              <Button type="submit" disabled={!passwordIsValid(newPassword)}>
                Set temporary password
              </Button>
            </div>
          </form>
        )}
      </Modal>

      <ConfirmDialog
        isOpen={!!confirm}
        danger={confirm?.kind === 'deactivate' || confirm?.kind === 'delete' || confirm?.kind === 'reset'}
        isLoading={busy}
        title={confirm ? CONFIRM_COPY[confirm.kind].title : ''}
        message={confirm ? CONFIRM_COPY[confirm.kind].message(confirm, form) : undefined}
        confirmLabel={confirm ? CONFIRM_COPY[confirm.kind].action : undefined}
        onConfirm={runConfirmed}
        onCancel={() => setConfirm(null)}
      />

      <SuccessDialog
        isOpen={!!success}
        title={success?.title ?? ''}
        message={success?.message}
        onClose={() => setSuccess(null)}
      />
      <InviteClientFlow isOpen={invitingClient} onClose={() => setInvitingClient(false)} onDone={fetchData} />
    </>
  );
};
