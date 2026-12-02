import React from 'react';
import { Avatar } from '../../../components/ui/Avatar';
import { AvatarStack } from '../../../components/ui/AvatarStack';
import { PersonLink } from '../../../components/ui/PersonLink';
import type { ApiTask } from '../../../services/http/taskApi';

/** Everyone on a task, whichever way the API describes it (older answers only have `assignee`). */
export const assigneesOf = (task: ApiTask) =>
  task.assignees && task.assignees.length > 0
    ? task.assignees
    : task.assignee
      ? [{ user: task.assignee, status: task.status, progress: task.progress, timer_running: task.timer_running }]
      : [];

/** True when the viewer is one of the people on the task. */
export const isAssignee = (task: ApiTask, userId?: string) => !!userId && assigneesOf(task).some((a) => a.user.id === userId);

/** "2/3 done" for a task with several assignees; null for one person (the status chip already says it). */
export const doneText = (task: ApiTask): string | null => {
  const people = assigneesOf(task);
  return people.length > 1 ? `${task.assignees_done ?? people.filter((a) => a.status === 'approved').length}/${people.length} done` : null;
};

/**
 * Who a task is for. One person: their avatar and name. Several: a stack of avatars and "2/3 done" (how many are approved).
 * Shared by the task lists, subfolder cards and the task page, so every role sees the same thing.
 */
export const TaskAssignees: React.FC<{ task: ApiTask; size?: 'xs' | 'sm' | 'md'; showName?: boolean; className?: string }> = ({ task, size = 'sm', showName = true, className = '' }) => {
  const people = assigneesOf(task);
  if (people.length === 0) return <span className={`text-[12px] text-[var(--tm-ink-muted)] ${className}`}>Unassigned</span>;
  if (people.length === 1) {
    const who = people[0].user;
    return (
      <span className={`flex min-w-0 items-center gap-2 ${className}`}>
        <Avatar name={who.name} src={who.avatar_url ?? undefined} size={size} />
        {showName && <span className="truncate">{who.name}</span>}
      </span>
    );
  }
  return (
    <span className={`flex min-w-0 items-center gap-2 ${className}`} title={people.map((a) => a.user.name).join(', ')}>
      <AvatarStack people={people.map((a) => ({ id: a.user.id, name: a.user.name, avatarUrl: a.user.avatar_url ?? undefined }))} max={3} size={size} />
      <span className="shrink-0 whitespace-nowrap rounded-full bg-[var(--tm-card-muted)] px-2 py-0.5 text-[11px] font-bold tabular-nums text-[var(--tm-ink-soft)]">{doneText(task)}</span>
    </span>
  );
};

/** The task page's list of people, each with their own status. */
export const AssigneeStatusList: React.FC<{ task: ApiTask; statusLabel: (s: string) => string }> = ({ task, statusLabel }) => {
  const people = assigneesOf(task);
  return (
    <ul className="space-y-1.5">
      {people.map((a) => (
        <li key={a.user.id} className="flex items-center justify-between gap-3 rounded-[var(--tm-radius-md)] bg-[var(--tm-card-muted)] px-3 py-2">
          <PersonLink userId={a.user.id} className="flex min-w-0 items-center gap-2 text-[13px] font-semibold text-[var(--tm-ink)]">
            <Avatar name={a.user.name} src={a.user.avatar_url ?? undefined} size="xs" />
            <span className="truncate">{a.user.name}</span>
          </PersonLink>
          <span className="flex shrink-0 items-center gap-2 text-[12px] font-semibold text-[var(--tm-ink-soft)]">
            {a.timer_running && <span className="h-2 w-2 rounded-full bg-[var(--tm-success)]" title="Timer running" />}
            {statusLabel(a.status)}
            <span className="tabular-nums text-[var(--tm-ink-muted)]">{a.progress}%</span>
          </span>
        </li>
      ))}
    </ul>
  );
};
