import { useState } from 'react';
import { BottomSheet } from '../../../components/ui/BottomSheet';
import { useLongPress } from '../../../hooks/useLongPress';
import { useTimerStore } from '../../../store/useTimerStore';
import React from 'react';
import { differenceInCalendarDays, format, parseISO } from 'date-fns';
import { Check, Hourglass } from 'lucide-react';
import type { ApiTask } from '../../../services/http/taskApi';
import { heatAttrs, type Heat } from '../../../utils/deadlineHeat';
import { TaskLiveTime, TaskTimerButton } from './TaskTimer';
import { assigneesOf, doneText, isAssignee } from './TaskAssignees';
import { isOverdue } from './TaskMeta';
import { ApprovalBadges } from '../../reviews/components/ApprovalBadges';

const OPEN = ['todo', 'in_progress', 'changes_requested'];

/** "2d late", "Today", "Thu 19" (this week), "28 Nov"; open tasks only get the relative forms. */
export function dueText(task: Pick<ApiTask, 'due_date' | 'status'>, now: Date = new Date()): string {
  if (!task.due_date) return 'No date';
  const due = parseISO(task.due_date);
  if (!OPEN.includes(task.status)) return format(due, 'd MMM');
  const diff = differenceInCalendarDays(due, now);
  if (diff < 0) return `${-diff}d late`;
  if (diff === 0) return 'Today';
  return diff < 7 ? format(due, 'EEE d') : format(due, 'd MMM');
}

/** The line under a title, in words: where it belongs, whether it is important, and (admin views) who it is for. No icons or faces. */
const Meta: React.FC<{ task: ApiTask; inProject?: boolean; selected: boolean; suffix?: string; showAssignee?: boolean; meId?: string }> = ({ task, inProject, selected, suffix = '', showAssignee, meId }) => {
  const people = showAssignee ? assigneesOf(task) : [];
  const done = doneText(task);
  const soft = selected ? 'opacity-75' : 'text-[var(--tm-ink-muted)]';
  return (
    <span className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] font-medium">
      <span className={`min-w-0 truncate ${soft}`}>{inProject ? `${task.subfolder_name}${suffix}` : `${task.project_name} › ${task.subfolder_name}${suffix}`}</span>
      {showAssignee && (
        <span className="flex min-w-0 items-center gap-1.5">
          <span aria-hidden className={soft}>
            ·
          </span>
          <span className="truncate font-semibold">{people.length ? people.map((a) => a.user.name).join(', ') : 'Unassigned'}</span>
          {done && <span className={`shrink-0 ${soft}`}>{done}</span>}
          {isAssignee(task, meId) && <span className="shrink-0 rounded-full bg-[var(--tm-primary-soft)] px-1.5 text-[10.5px] font-bold text-[var(--tm-primary-dark)]">You</span>}
        </span>
      )}
    </span>
  );
};

/** Status and due date in words, so nothing has to be guessed. */
const Facts: React.FC<{ task: ApiTask; status?: { label: string; color: string }; readOnly?: boolean }> = ({ task, status, readOnly }) => {
  // A client is never told something is late: plain dates only.
  const late = !readOnly && isOverdue(task);
  const due = readOnly && task.due_date ? format(parseISO(task.due_date), 'd MMM') : dueText(task);
  return (
    <span className="mt-2 flex flex-wrap items-center gap-2 text-[11.5px] font-bold">
      {status && (
        <span className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[var(--tm-ink)]" style={{ background: `color-mix(in srgb, ${status.color} 18%, var(--tm-card))` }}>
          <span aria-hidden className="h-1.5 w-1.5 rounded-full" style={{ background: status.color }} />
          {status.label}
        </span>
      )}
      <span className={`rounded-full px-2 py-0.5 tabular-nums ${late ? 'bg-[var(--tm-danger-bg)] text-[var(--tm-danger)]' : due === 'Today' ? 'bg-[var(--tm-warning-bg)] text-[var(--tm-warning)]' : 'text-[var(--tm-ink-muted)]'}`}>
        {!task.due_date ? 'No due date' : late ? due : `Due ${due}`}
      </span>
    </span>
  );
};

/** The edge of a task's box, in the colour of its status. */
const edge = (color?: string): React.CSSProperties => (color ? { borderLeftColor: color, borderLeftWidth: 4 } : {});
const BOX = 'rounded-xl border shadow-soft-xs transition-[border-color,box-shadow,transform] duration-150';
const PICKED = 'border-[var(--tm-primary-light)] bg-[var(--tm-primary-soft)] text-[var(--tm-ink)]';

/** The small dot before a title: high red, medium amber, low grey. */
const PRIORITY_DOT: Record<ApiTask['priority'], { color: string; label: string }> = {
  urgent: { color: 'var(--tm-danger)', label: 'Urgent priority' },
  high: { color: 'var(--tm-danger)', label: 'High priority' },
  medium: { color: 'var(--tm-warning)', label: 'Medium priority' },
  low: { color: 'var(--tm-ink-muted)', label: 'Low priority' }
};

/** A client's due date on the right: "2d late" red, "Today" charcoal, a date grey, "No date" faint. */
const DuePill: React.FC<{ task: ApiTask; readOnly?: boolean; className?: string }> = ({ task, readOnly, className = '' }) => {
  const late = !readOnly && isOverdue(task);
  const text = readOnly && task.due_date ? format(parseISO(task.due_date), 'd MMM') : dueText(task);
  const look = late
    ? 'bg-[var(--tm-danger-bg)] text-[var(--tm-danger)]'
    : text === 'Today' && !readOnly
      ? 'bg-[var(--tm-solid)] text-[var(--tm-solid-ink)]'
      : !task.due_date
        ? 'text-[var(--tm-ink-muted)] opacity-60'
        : 'text-[var(--tm-ink-soft)]';
  return <span className={`shrink-0 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11.5px] font-bold tabular-nums transition-opacity duration-150 ${look} ${className}`}>{text}</span>;
};

/** One task in the grouped list: title, where it belongs, when it is due, and an action (play / hourglass / tick). */
export const TaskListRow: React.FC<{
  task: ApiTask;
  selected: boolean;
  heat: Heat | null;
  onSelect: () => void;
  /** Sent back for changes: who asked and what they wrote (null while it loads or if no comment was left). */
  feedback?: { reviewer: string | null; comments: string | null } | null;
  /** "Fix & resubmit" on a sent-back task. */
  onFix?: () => void;
  /** Show who the task is for (the admin's Team tasks and All tasks); `meId` marks the viewer's own with "You". */
  showAssignee?: boolean;
  meId?: string;
  /** The row sits under its project's header. */
  inProject?: boolean;
  /** The status shown on the box (label and colour). */
  status?: { label: string; color: string };
  /** A client's view: no timer, no "late", nothing to work on. */
  readOnly?: boolean;
  /** An extra badge beside the sign-off ones ("Waiting for you"). */
  badge?: React.ReactNode;
}> = ({ task, selected, heat, onSelect, feedback, onFix, showAssignee, meId, inProject, status, readOnly, badge }) => {
  const h = selected ? {} : heatAttrs(heat);
  const [sheet, setSheet] = useState(false);
  const press = useLongPress(() => setSheet(true));
  const canPlay = !readOnly && task.can_work && task.status !== 'submitted' && task.status !== 'approved';
  if (task.status === 'changes_requested') {
    return (
      <div
        className={`flex items-start gap-3 p-3 ${BOX} ${selected ? PICKED : 'border-[var(--tm-danger-ring)] bg-[var(--tm-danger-bg)] text-[var(--tm-ink)]'}`}
        style={edge(status?.color)}
      >
        <button type="button" onClick={onSelect} aria-current={selected} className="flex min-w-0 flex-1 items-start gap-3 text-left">
          <span className="min-w-0 flex-1">
            <span className="line-clamp-2 text-[14.5px] font-semibold leading-snug">{task.title}</span>
            <Meta task={task} inProject={inProject} selected={selected} suffix={` · round ${Math.max(1, task.review_rounds)}`} showAssignee={showAssignee} meId={meId} />
            <Facts task={task} status={status} readOnly={readOnly} />
            <ApprovalBadges badges={task.approval_badges} className="mt-1" />
            {feedback && (feedback.reviewer || feedback.comments) && (
              <span className="mt-1.5 block line-clamp-2 text-[12.5px] leading-snug">
                {feedback.reviewer && <strong className="font-semibold">{feedback.reviewer}: </strong>}
                {feedback.comments ?? 'No comments were left.'}
              </span>
            )}
          </span>
        </button>
        <button
          type="button"
          onClick={onFix}
          className="inline-flex h-9 shrink-0 items-center rounded-full bg-[var(--tm-solid)] px-4 text-[12.5px] font-semibold text-[var(--tm-solid-ink)] transition hover:brightness-110"
        >
          Fix &amp; resubmit
        </button>
      </div>
    );
  }
  return (
    <div
      className={`group relative flex items-center rounded-xl border transition-[background-color,border-color] duration-150 ${h.className ?? ''} ${
        task.timer_running ? 'shadow-[inset_3px_0_0_var(--tm-success)]' : ''
      } ${selected ? PICKED : 'border-transparent bg-transparent text-[var(--tm-ink)] hover:bg-[var(--tm-bg-sunken)]'}`}
      data-heat={h['data-heat']}
      style={h.style}
      {...press}
    >
      <button type="button" onClick={onSelect} aria-current={selected} className="flex min-w-0 flex-1 items-start gap-3 py-2.5 pl-3 pr-2 text-left">
        <span role="img" aria-label={PRIORITY_DOT[task.priority].label} title={PRIORITY_DOT[task.priority].label} className="mt-[7px] h-2 w-2 shrink-0 rounded-full" style={{ background: PRIORITY_DOT[task.priority].color }} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14px] font-semibold leading-snug" title={task.title}>
            {task.title}
          </span>
          <Meta task={task} inProject={inProject} selected={selected} showAssignee={showAssignee} meId={meId} />
          <ApprovalBadges badges={task.approval_badges} className="mt-1" />
          {badge && <span className="mt-1 flex">{badge}</span>}
          {!readOnly && task.timer_running && (
            <span className="mt-1 flex">
              <TaskLiveTime task={task} />
            </span>
          )}
        </span>
        {/* A client's rows keep a plain date; the team's list shows no dates (they are in the task detail). */}
        {readOnly && task.due_date && <DuePill task={task} readOnly className="self-center" />}
      </button>
      {/* A fixed slot for the play / pause button, so it never sits on the text. */}
      <span className="mr-3 grid h-8 w-8 shrink-0 place-items-center">
        {canPlay ? (
          <TaskTimerButton task={task} size="sm" />
        ) : task.status === 'submitted' ? (
          <span title="Waiting for review" className="grid h-8 w-8 place-items-center rounded-full bg-[var(--tp-chip)] text-[var(--tp-chip-ink)]">
            <Hourglass className="h-4 w-4" />
          </span>
        ) : task.status === 'approved' ? (
          <span title="Approved" className="grid h-8 w-8 place-items-center rounded-full bg-[var(--tm-success-bg)] text-[var(--tm-success)]">
            <Check className="h-4 w-4" />
          </span>
        ) : null}
      </span>
      <BottomSheet isOpen={sheet} onClose={() => setSheet(false)} title={task.title}>
        <div className="space-y-1">
          <SheetAction label="Open task" onClick={() => { setSheet(false); onSelect(); }} />
          {canPlay && (
            <SheetAction
              label={task.timer_running ? 'Pause timer' : 'Start timer'}
              onClick={() => {
                setSheet(false);
                void (task.timer_running ? useTimerStore.getState().pause() : useTimerStore.getState().play(task));
              }}
            />
          )}
          {onFix && <SheetAction label="Fix and resubmit" onClick={() => { setSheet(false); onFix(); }} />}
        </div>
      </BottomSheet>
    </div>
  );
};

const SheetAction: React.FC<{ label: string; onClick: () => void }> = ({ label, onClick }) => (
  <button type="button" onClick={onClick} className="flex min-h-[48px] w-full items-center rounded-[var(--tm-radius-md)] px-4 text-left text-[15px] font-semibold text-[var(--tm-ink)] hover:bg-[var(--tm-bg-sunken)]">
    {label}
  </button>
);
