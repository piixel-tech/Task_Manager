import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CalendarDays, CheckSquare, User } from 'lucide-react';
import { EmptyState } from '../../../components/ui/EmptyState';
import { FilterBar, FilterPill } from '../../../components/ui/FilterBar';
import { Stagger } from '../../../components/ui/Stagger';
import { StatusChip } from '../../../components/ui/StatusChip';
import type { ClientTask, ClientWorkStatus } from '../../../services/http/clientWorkApi';
import { TaskListRow } from '../../tasks/components/TaskListRow';
import { dueThisWeek } from '../format';
import { asRowTask, WORK_LOOK } from '../workRow';

export const WORK_COLUMNS: { status: ClientWorkStatus; label: string; empty: string }[] = [
  { status: 'pending', label: 'Pending', empty: 'Nothing waiting to start.' },
  { status: 'in_progress', label: 'In progress', empty: 'Nothing being worked on.' },
  { status: 'completed', label: 'Completed', empty: 'Nothing finished yet.' }
];

/** The shared status chip; `todo` is the name it knows "Pending" by. */
export const WorkStatus: React.FC<{ status: ClientWorkStatus }> = ({ status }) => <StatusChip status={status === 'pending' ? 'todo' : status} />;

const WorkCard: React.FC<{ task: ClientTask }> = ({ task }) => {
  const navigate = useNavigate();
  return (
    <TaskListRow
      readOnly
      inProject
      showAssignee
      task={asRowTask(task)}
      selected={false}
      heat={null}
      status={WORK_LOOK[task.status]}
      badge={task.waiting_for_you ? <StatusChip tone="warn" status="Waiting for you" /> : undefined}
      onSelect={() => navigate(`/client/work/${task.id}`)}
    />
  );
};

interface Props {
  tasks: ClientTask[];
  /** The subfolder chip picked above ('' = all). */
  subfolderId?: string;
}

/** The work, read-only: a three-column board, filtered by assignee and "due this week". */
export const WorkView: React.FC<Props> = ({ tasks, subfolderId = '' }) => {
  const [assignee, setAssignee] = useState('');
  const [week, setWeek] = useState('');

  const people = new Map(tasks.flatMap((t) => t.assignees).map((p) => [p.id, p.name]));
  // Someone with no work here any more is not a filter.
  const who = people.has(assignee) ? assignee : '';
  const shown = tasks.filter(
    (t) => (!subfolderId || t.subfolder.id === subfolderId) && (!who || t.assignees.some((p) => p.id === who)) && (!week || dueThisWeek(t.due_date))
  );

  return (
    <div className="space-y-6">
      <FilterBar
        activeCount={(who ? 1 : 0) + (week ? 1 : 0)}
        onClear={() => {
          setAssignee('');
          setWeek('');
        }}
      >
        <FilterPill
          label="Assignee"
          icon={<User className="h-4 w-4" />}
          value={who}
          onChange={setAssignee}
          options={[{ value: '', label: 'Anyone' }, ...[...people].map(([value, label]) => ({ value, label }))]}
        />
        <FilterPill
          label="Due"
          icon={<CalendarDays className="h-4 w-4" />}
          value={week}
          onChange={setWeek}
          options={[
            { value: '', label: 'Any time' },
            { value: 'week', label: 'This week' }
          ]}
        />
      </FilterBar>

      {shown.length === 0 ? (
        <EmptyState
          icon={<CheckSquare className="h-6 w-6 text-[var(--tm-primary-dark)]" />}
          title="No work to show"
          description={tasks.length ? 'Nothing matches these filters.' : 'The tasks the team makes for you show up here.'}
        />
      ) : (
        <Stagger className="grid gap-4 lg:grid-cols-3">
          {WORK_COLUMNS.map((col) => {
            const mine = shown.filter((t) => t.status === col.status);
            return (
              <section key={col.status} aria-label={col.label} className="space-y-3 rounded-[var(--tm-radius-lg)] bg-[var(--tm-card-muted)] p-3">
                <h2 className="flex items-center justify-between px-1 text-[13px] font-bold text-[var(--tm-ink)]">
                  {col.label}
                  <span className="rounded-full bg-[var(--tm-card)] px-2 py-0.5 text-[11px] tabular-nums text-[var(--tm-ink-soft)]">{mine.length}</span>
                </h2>
                {mine.length === 0 ? (
                  <p className="px-1 py-4 text-center text-[12.5px] text-[var(--tm-ink-muted)]">{col.empty}</p>
                ) : (
                  mine.map((t) => <WorkCard key={t.id} task={t} />)
                )}
              </section>
            );
          })}
        </Stagger>
      )}
    </div>
  );
};
