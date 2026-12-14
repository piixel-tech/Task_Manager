import React from 'react';
import { ArrowRight } from 'lucide-react';
import { PersonLink } from '../../../components/ui/PersonLink';
import type { ApiTask } from '../../../services/http/taskApi';
import { formatDate } from '../../../utils/time';
import { assigneesOf, doneText, isAssignee } from './TaskAssignees';

const heading = 'text-[11px] font-bold uppercase tracking-[0.1em] opacity-60';

const Person: React.FC<{ id: string; name: string; you: boolean }> = ({ id, name, you }) => (
  <PersonLink userId={id} className="flex min-w-0 items-center">
    <span className="truncate text-[14px] font-bold">{you ? `${name} (you)` : name}</span>
  </PersonLink>
);

/** Who gave a task and who has to do it, read left to right, so the two are never mistaken for each other. */
export const TaskHandoff: React.FC<{ task: ApiTask; meId?: string; className?: string; /** One under the other, for a narrow column. */ stacked?: boolean; /** Names only, without the arrow and the sentences under them. */ compact?: boolean }> = ({ task, meId, className = '', stacked, compact }) => {
  const giver = task.created_by;
  const several = (task.assignees?.length ?? 0) > 1;
  const doer = task.assignee;
  const mine = isAssignee(task, meId);
  return (
    <div className={`flex flex-col ${compact ? 'gap-2' : 'gap-3'} ${stacked ? '' : 'sm:flex-row sm:items-center'} ${className}`}>
      <div role="group" aria-label="Given by" className="min-w-0 flex-1 space-y-1.5">
        <p className={heading}>Given by</p>
        {giver ? <Person id={giver.id} name={giver.name} you={giver.id === meId} /> : <p className="text-[14px] font-bold">Unknown</p>}
        <p className="text-[12px] opacity-60">{compact ? formatDate(task.created_at) : `Created this task on ${formatDate(task.created_at)}`}</p>
      </div>
      {!compact && (
        <span aria-hidden className={`grid h-9 w-9 shrink-0 place-items-center self-start rounded-full bg-[var(--tm-solid)] text-[var(--tm-solid-ink)] ${stacked ? 'rotate-90' : 'max-sm:rotate-90 sm:self-center'}`}>
          <ArrowRight className="h-4 w-4" />
        </span>
      )}
      <div role="group" aria-label="To be done by" className="min-w-0 flex-1 space-y-1.5">
        <p className={heading}>To be done by</p>
        {several ? (
          <p className="text-[14px] font-bold">
            {assigneesOf(task).map((a) => a.user.name).join(', ')} <span className="text-[12px] font-semibold opacity-60">{doneText(task)}</span>
          </p>
        ) : doer ? (
          <Person id={doer.id} name={doer.name} you={doer.id === meId} />
        ) : (
          <p className="text-[14px] font-bold">Nobody yet</p>
        )}
        {!compact && <p className="text-[12px] opacity-60">{mine ? 'This one is yours to do' : several ? 'Each of them does their own part' : doer ? 'Does the work and submits it' : 'Not assigned to anyone'}</p>}
      </div>
    </div>
  );
};
