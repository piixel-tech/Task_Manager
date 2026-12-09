import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { LayoutGrid, List, ShieldQuestion, Layers } from 'lucide-react';
import { EmptyState } from '../../../components/ui/EmptyState';
import { FilterBar, FilterPill, FilterSearch } from '../../../components/ui/FilterBar';
import { Modal } from '../../../components/ui/Modal';
import { PillTabs } from '../../../components/ui/PillTabs';
import { Stagger } from '../../../components/ui/Stagger';
import { StatusChip } from '../../../components/ui/StatusChip';
import type { ApiTask } from '../../../services/http/taskApi';
import type { ClientApproval } from '../../../services/http/clientWorkApi';
import { ReviewCard } from '../../reviews/components/ReviewCard';
import { TaskListRow } from '../../tasks/components/TaskListRow';
import { approvalAsReview } from '../approvalReview';
import { approvalsFor, type ApprovalTab } from '../format';
import { ClientAnswer } from './ClientAnswer';

const COLUMNS: { status: ClientApproval['status']; label: string; empty: string }[] = [
  { status: 'pending', label: 'Waiting for you', empty: 'Nothing is waiting for you.' },
  { status: 'approved', label: 'Approved', empty: 'Nothing approved yet.' },
  { status: 'rejected', label: 'Rejected', empty: 'Nothing rejected.' },
  { status: 'cancelled', label: 'Withdrawn', empty: 'Nothing withdrawn.' }
];
const LOOK: Record<ClientApproval['status'], { label: string; color: string }> = {
  pending: { label: 'Waiting for you', color: 'var(--tm-warning, #d97706)' },
  approved: { label: 'Approved', color: 'var(--tm-success)' },
  rejected: { label: 'Rejected', color: 'var(--tm-danger)' },
  cancelled: { label: 'Withdrawn', color: 'var(--tm-ink-muted)' }
};

/** An approval in the shape the team's task row draws (read-only: no timer, no priority, no review data). */
function asTask(a: ClientApproval): ApiTask {
  const who = a.submitted_by;
  const row: Partial<ApiTask> = {
    id: a.id,
    project_id: '',
    project_name: '',
    subfolder_id: a.subfolder?.id ?? '',
    subfolder_name: a.subfolder?.name ?? a.group_name,
    title: a.version && a.version > 1 ? `${a.title} · v${a.version}` : a.title,
    due_date: a.status === 'pending' ? a.approve_by : null,
    priority: 'medium',
    status: a.status === 'approved' ? 'approved' : a.status === 'rejected' ? 'in_progress' : 'todo',
    assignee: null,
    assignees: who ? [{ user: { id: who.id, name: who.name, avatar_url: who.avatar_url, role: 'employee', company_id: null }, status: 'todo', progress: 0, time_spent_seconds: 0 } as never] : [],
    timer_running: false,
    can_work: false,
    review_rounds: 0,
    approval_badges: []
  };
  return row as ApiTask;
}

interface Props {
  items: ClientApproval[];
  /** An approval a link points at: opened at once. */
  focusId?: string;
  onAnswered: () => void;
}

/** The approvals as tasks, laid out like the team's Tasks page: Board or List, filters, the same cards. A click opens the detail with Approve / Reject. */
export const ApprovalsView: React.FC<Props> = ({ items, focusId, onAnswered }) => {
  const navigate = useNavigate();
  const [layout, setLayout] = useState('board');
  const [subfolder, setSubfolder] = useState('');
  const [search, setSearch] = useState('');
  const [openId, setOpenId] = useState(focusId ?? '');
  const [followed, setFollowed] = useState('');
  if (focusId && followed !== focusId && items.some((i) => i.id === focusId)) {
    setFollowed(focusId);
    setOpenId(focusId);
  }

  const places = new Map(items.filter((i) => i.subfolder).map((i) => [i.subfolder!.id, i.subfolder!.name]));
  const value = places.has(subfolder) ? subfolder : '';
  const shown = approvalsFor(items, 'all' as ApprovalTab, value, search);
  const open = items.find((i) => i.id === openId) ?? null;

  const card = (a: ApprovalsViewItem) => (
    <TaskListRow
      key={a.id}
      readOnly
      inProject
      showAssignee
      task={asTask(a)}
      selected={a.id === openId}
      heat={null}
      status={LOOK[a.status]}
      badge={a.status === 'pending' && a.can_answer ? <StatusChip tone="warn" status="Waiting for you" /> : undefined}
      onSelect={() => setOpenId(a.id)}
    />
  );

  return (
    <div className="space-y-6">
      <FilterBar activeCount={(value ? 1 : 0) + (search ? 1 : 0)} onClear={() => { setSubfolder(''); setSearch(''); }}>
        <PillTabs
          size="sm"
          activeTab={layout}
          onChange={setLayout}
          tabs={[
            { id: 'board', label: 'Board', icon: <LayoutGrid className="h-3.5 w-3.5" /> },
            { id: 'list', label: 'List', icon: <List className="h-3.5 w-3.5" /> }
          ]}
        />
        {places.size > 1 && (
          <FilterPill
            label="Subfolder"
            icon={<Layers className="h-4 w-4" />}
            value={value}
            onChange={setSubfolder}
            options={[{ value: '', label: 'All subfolders' }, ...[...places].map(([v, label]) => ({ value: v, label }))]}
          />
        )}
        <FilterSearch value={search} onChange={setSearch} placeholder="Search approvals" />
      </FilterBar>

      {shown.length === 0 ? (
        <EmptyState
          icon={<ShieldQuestion className="h-6 w-6 text-[var(--tm-primary-dark)]" />}
          title="No approvals to show"
          description={items.length ? 'Nothing matches these filters.' : 'When the team needs a decision from you it will show up here.'}
        />
      ) : layout === 'board' ? (
        <Stagger className="grid gap-4 lg:grid-cols-3">
          {COLUMNS.filter((c) => c.status !== 'cancelled' || shown.some((i) => i.status === 'cancelled')).map((col) => {
            const mine = shown.filter((i) => i.status === col.status);
            return (
              <section key={col.status} aria-label={col.label} className="space-y-3 rounded-[var(--tm-radius-lg)] bg-[var(--tm-card-muted)] p-3">
                <h2 className="flex items-center justify-between px-1 text-[13px] font-bold text-[var(--tm-ink)]">
                  {col.label}
                  <span className="rounded-full bg-[var(--tm-card)] px-2 py-0.5 text-[11px] tabular-nums text-[var(--tm-ink-soft)]">{mine.length}</span>
                </h2>
                {mine.length === 0 ? <p className="px-1 py-4 text-center text-[12.5px] text-[var(--tm-ink-muted)]">{col.empty}</p> : mine.map(card)}
              </section>
            );
          })}
        </Stagger>
      ) : (
        <Stagger className="space-y-3">{shown.map(card)}</Stagger>
      )}

      <Modal isOpen={!!open} onClose={() => setOpenId('')} title={open?.title ?? ''} description={open?.subfolder?.name} maxWidth="2xl">
        {open && (
          <ReviewCard
            review={approvalAsReview(open)}
            selectable={false}
            checked={false}
            onCheck={() => undefined}
            onOpen={() => navigate(open.kind === 'chat' && open.group_id ? `/client/chats?group=${open.group_id}` : `/client/work/${open.task_id}`)}
            onDone={onAnswered}
            actions={() => <ClientAnswer item={open} onAnswered={() => { setOpenId(''); onAnswered(); }} />}
          />
        )}
      </Modal>
    </div>
  );
};
type ApprovalsViewItem = ClientApproval;
