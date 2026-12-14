import { isAssignee } from '../../tasks/components/TaskAssignees';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CheckCheck, Clock, RotateCcw, Send, Timer, Trash2 } from 'lucide-react';
import { StatCard } from '../../../components/ui/StatCard';
import { Button } from '../../../components/ui/Button';
import { Card } from '../../../components/ui/Card';
import { PageHeader } from '../../../components/ui/PageHeader';
import { SkeletonGrid } from '../../../components/ui/Skeleton';
import { useConfirm } from '../../../hooks/useConfirm';
import { useAuthStore } from '../../../store/authStore';
import { socket } from '../../../services/socket';
import { reviewApi, type Review, type ReviewScope } from '../../../services/http/reviewApi';
import { taskApi, type ApiTask } from '../../../services/http/taskApi';
import { SubmitReviewModal } from '../components/SubmitReviewModal';
import { TaskFormModal } from '../../tasks/components/TaskFormModal';
import { GroupHeader, ReviewInbox } from '../components/ReviewInbox';
import { SubmissionCard } from '../components/SubmissionCard';
import { latestRounds, submissionStats, toReviewStats } from '../reviewData';

type Mode = 'review' | 'mine';
const Switch: React.FC<{ mode: Mode; onChange: (m: Mode) => void; showReview: boolean; count: number }> = ({ mode, onChange, showReview, count }) => (
  <div role="tablist" aria-label="Reviews" className="inline-flex gap-1 rounded-full bg-[var(--tm-card-muted)] p-1">
    {showReview && (
      <button
        type="button"
        role="tab"
        aria-selected={mode === 'review'}
        onClick={() => onChange('review')}
        className={`inline-flex h-10 items-center gap-2 rounded-full px-5 text-[13.5px] font-semibold transition-colors ${mode === 'review' ? 'bg-[var(--tm-solid)] text-[var(--tm-solid-ink)]' : 'text-[var(--tm-ink-soft)] hover:text-[var(--tm-ink)]'}`}
      >
        To review
        <span className={`grid min-w-5 place-items-center rounded-full px-1.5 py-0.5 text-[11px] font-bold tabular-nums ${count > 0 ? 'bg-[var(--tp-red)] text-white' : 'bg-[var(--tm-bg-sunken)] text-[var(--tm-ink-muted)]'}`}>{count}</span>
      </button>
    )}
    <button
      type="button"
      role="tab"
      aria-selected={mode === 'mine'}
      onClick={() => onChange('mine')}
      className={`inline-flex h-10 items-center rounded-full px-5 text-[13.5px] font-semibold transition-colors ${mode === 'mine' ? 'bg-[var(--tm-solid)] text-[var(--tm-solid-ink)]' : 'text-[var(--tm-ink-soft)] hover:text-[var(--tm-ink)]'}`}
    >
      My submissions
    </button>
  </div>
);

/** Reviews: "To review" for whoever a submission was sent to (what was handed to them), "My submissions" for everyone (what they handed in). */
export const ReviewsPage: React.FC = () => {
  const navigate = useNavigate();
  const confirm = useConfirm();
  const me = useAuthStore((s) => s.user);
  const isAdmin = me?.role === 'admin';
  const prefix = isAdmin ? '/admin' : '/app';

  const [mode, setMode] = useState<Mode>(isAdmin ? 'review' : 'mine');
  const [reviews, setReviews] = useState<Review[]>([]);
  const [rounds, setRounds] = useState<Review[]>([]); // every round I submitted
  const [latest, setLatest] = useState<Review[]>([]); // the newest round of each of my tasks
  const [myTasks, setMyTasks] = useState<Map<string, ApiTask>>(new Map());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [folded, setFolded] = useState<Set<string>>(new Set(['completed'])); // "Completed" in My submissions starts closed
  const [resubmitting, setResubmitting] = useState<ApiTask | null>(null);
  const [editing, setEditing] = useState<Review | null>(null); // a pending submission being edited
  const [editingTask, setEditingTask] = useState<ApiTask | null>(null); // its task's own details

  const load = useCallback(async () => {
    try {
      const [inbox, tasks] = await Promise.all([me?.role === 'client' ? Promise.resolve([]) : reviewApi.list(), taskApi.list({})]);
      setReviews(inbox);
      const mine = tasks.filter((t) => isAssignee(t, me?.id) && t.review_rounds > 0);
      const perTask = await Promise.all(mine.map((t) => reviewApi.rounds(t.id)));
      setMyTasks(new Map(mine.map((t) => [t.id, t])));
      setRounds(perTask.flat());
      setLatest(latestRounds(perTask).sort((a, b) => b.created_at.localeCompare(a.created_at)));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load reviews');
    } finally {
      setLoading(false);
    }
  }, [me?.id, me?.role]);

  useEffect(() => {
    load();
  }, [load]);

  // A new submission, a decision or a send-back arrives live.
  useEffect(() => socket.on('notification', (n: { type?: string }) => (n?.type?.startsWith('review_') || n?.type === 'approval_answered') && load()), [load]);

  const showReview = isAdmin || reviews.length > 0;
  const activeMode: Mode = showReview ? mode : 'mine';
  const stats = useMemo(() => toReviewStats(reviews), [reviews]);
  const mineStats = useMemo(() => submissionStats(latest, rounds), [latest, rounds]);


  const toggle = (set: Set<string>, id: string) => {
    const next = new Set(set);
    if (!next.delete(id)) next.add(id);
    return next;
  };
  const open = (taskId: string) => navigate(`${prefix}/tasks/${taskId}`);

  const approveSelected = async (ids: string[]) => {
    const ok = await confirm({
      title: `Approve ${ids.length} ${ids.length === 1 ? 'submission' : 'submissions'}?`,
      message: 'Each task is marked complete at 100% and its assignee is notified.',
      confirmLabel: 'Approve selected',
      action: async () => {
        for (const id of ids) await reviewApi.approve(id);
      },
      successTitle: 'Tasks approved'
    });
    if (ok) load();
  };

  /** Take one item off my list. Only the list changes: the task and its review history stay. */
  const removeOne = async (r: Review, scope: ReviewScope) => {
    const ok = await confirm({
      title: 'Remove from your list?',
      message: `“${r.task_title}” disappears from this list only. The task and its review history are not deleted.`,
      confirmLabel: 'Remove',
      danger: true,
      action: () => reviewApi.hide(r.id, scope),
      successTitle: 'Removed from your list'
    });
    if (ok) load();
  };
  const clearAll = async (scope: ReviewScope) => {
    const ok = await confirm({
      title: 'Clear all finished items?',
      message: 'They disappear from this list only. Tasks and their review history are not deleted, and items still waiting are kept.',
      confirmLabel: 'Clear all',
      danger: true,
      action: () => reviewApi.clearFinished(scope),
      successTitle: 'List cleared'
    });
    if (ok) load();
  };
  const ClearAll: React.FC<{ scope: ReviewScope }> = ({ scope }) => (
    <Button size="sm" variant="ghost" className="ml-auto" onClick={() => void clearAll(scope)} leftIcon={<Trash2 className="h-4 w-4" />}>
      Clear all
    </Button>
  );

  const renderToReview = () => (
    <ReviewInbox
      reviews={reviews}
      onOpen={(r) => open(r.task_id)}
      onDone={load}
      onRemove={(r) => void removeOne(r, 'inbox')}
      onClear={() => void clearAll('inbox')}
      onApproveSelected={approveSelected}
    />
  );

  const renderMine = () => {
    const visible = latest.filter((r) => !r.hidden_in_mine);
    // Under review: sent back first (it needs me), then the ones waiting on a head. Completed: approved, or done without review.
    const under = [...visible.filter((r) => r.decision === 'changes_requested'), ...visible.filter((r) => r.decision === 'pending')];
    const completed = visible.filter((r) => r.decision === 'approved');
    const card = (r: Review) => (
      <SubmissionCard
        key={r.id}
        review={r}
        onOpen={() => open(r.task_id)}
        onResubmit={myTasks.get(r.task_id) ? () => setResubmitting(myTasks.get(r.task_id)!) : undefined}
        onEdit={myTasks.get(r.task_id) ? () => setEditing(r) : undefined}
        onEditTask={myTasks.get(r.task_id)?.can_edit_details ? () => setEditingTask(myTasks.get(r.task_id)!) : undefined}
        onRemove={() => void removeOne(r, 'mine')}
      />
    );
    const group = (id: string, label: string, dot: string, list: Review[], action?: React.ReactNode) =>
      list.length === 0 ? null : (
        <div key={id} className="space-y-2.5">
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <GroupHeader label={label} count={list.length} dot={dot} folded={folded.has(id)} onToggle={() => setFolded((f) => toggle(f, id))} />
            </div>
            {action}
          </div>
          {!folded.has(id) && list.map(card)}
        </div>
      );
    return (
      <>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-2 md:grid-cols-4 xl:grid-cols-4 max-sm:gap-2.5">
          <StatCard
            label="Changes requested"
            value={mineStats.changes}
            icon={<RotateCcw className="h-5 w-5" />}
            tone="bad"
            hint="Sent back to you"
            className={mineStats.changes > 0 ? 'bg-[var(--tm-danger-bg)]!' : ''}
            valueClassName={mineStats.changes > 0 ? 'text-[var(--tm-danger)]' : undefined}
          />
          <StatCard label="Waiting for review" value={mineStats.waiting} icon={<Timer className="h-5 w-5" />} tone="warn" hint="With a head right now" />
          <StatCard label="Submitted" value={mineStats.submitted} icon={<Send className="h-5 w-5" />} tone="neutral" hint="Handed in this month" />
          <StatCard label="Approved this month" value={mineStats.approvedMonth} icon={<CheckCheck className="h-5 w-5" />} tone="ok" hint="Signed off" />
        </div>

        {under.length + completed.length === 0 ? (
          <Card className="flex flex-col items-center px-6 py-14 text-center">
            <span className="grid h-14 w-14 place-items-center rounded-full bg-[var(--tm-primary-soft)] text-[var(--tm-primary-dark)]">
              <Clock className="h-6 w-6" strokeWidth={1.75} />
            </span>
            <p className="mt-4 text-[16px] font-bold text-[var(--tm-ink)]">Nothing waiting on anyone</p>
            <p className="mt-1 max-w-sm text-[13px] text-[var(--tm-ink-muted)]">Work you hand in for review shows up here, with where it stands.</p>
            <Button className="mt-5" onClick={() => navigate(`${prefix}/tasks`)}>
              Go to My tasks
            </Button>
          </Card>
        ) : (
          <div className="space-y-5">
            {group('under', 'Under review', 'var(--tm-warning)', under)}
            {group('completed', 'Completed', 'var(--tm-success)', completed, <ClearAll scope="mine" />)}
          </div>
        )}
      </>
    );
  };

  return (
    <div className="grid gap-4">
      <PageHeader
        className="pb-1"
        title="Reviews"
        description="Work sent to you, and work you handed in."
      />

      <div>
        <Switch mode={activeMode} onChange={setMode} showReview={showReview} count={stats.waiting} />
      </div>

      {error && <div className="tm-error px-4 py-3 text-xs font-semibold">{error}</div>}

      {loading ? <SkeletonGrid count={3} /> : activeMode === 'review' ? renderToReview() : renderMine()}

      {resubmitting && <SubmitReviewModal isOpen onClose={() => setResubmitting(null)} task={resubmitting} onSubmitted={load} />}
      {editing && myTasks.get(editing.task_id) && (
        <SubmitReviewModal isOpen onClose={() => setEditing(null)} task={myTasks.get(editing.task_id)!} edit={editing} onSubmitted={load} />
      )}
      {editingTask && <TaskFormModal isOpen onClose={() => setEditingTask(null)} task={editingTask} onSaved={() => void load()} />}
    </div>
  );
};
