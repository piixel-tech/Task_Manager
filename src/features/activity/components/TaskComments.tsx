import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { motion } from 'motion/react';
import { MessageSquare } from 'lucide-react';
import { Skeleton } from '../../../components/ui/Skeleton';
import { EASE_OUT } from '../../../components/ui/motion';
import { useMotionPrefs } from '../../../components/ui/useMotionPrefs';
import { useAuthStore } from '../../../store/authStore';
import { activityApi, type ActivityInput } from '../../../services/http/activityApi';
import type { ApiTask } from '../../../services/http/taskApi';
import { threads, useActivity, useProjectPeople } from '../useActivity';
import { Entry } from './Entry';
import { EntryComposer } from './EntryComposer';

/** The comments on a task, kept small: one line to write (it opens the full editor), the conversation (newest first) in a short scroll box. */
export const TaskComments: React.FC<{ task: ApiTask }> = ({ task }) => {
  const me = useAuthStore((s) => s.user)!;
  const { reduced } = useMotionPrefs();
  const [params] = useSearchParams();
  const wanted = params.get('entry');
  const [writing, setWriting] = useState(false);
  const load = useCallback(() => activityApi.task(task.id), [task.id]);
  const { list, error, reload, update } = useActivity(load, `/tasks/${task.id}`);
  const everyone = useProjectPeople(task.project_id, [task.assignee?.id]);
  const people = everyone.filter((p) => p.id !== me.id);

  // A link from a notification scrolls to the comment.
  const target = useMemo(() => list?.items.find((e) => e.id === wanted), [list, wanted]);
  useEffect(() => {
    if (!target) return;
    const t = setTimeout(() => document.getElementById(`entry-${target.id}`)?.scrollIntoView({ block: 'center' }), 150);
    return () => clearTimeout(t);
  }, [target]);

  const post = async (input: ActivityInput) => {
    await activityApi.postTask(task.id, input);
    reload();
  };

  const comments = [...threads(list?.items ?? [], 'comment')].reverse();

  return (
    <section id="activity" aria-label="Comments" className="rounded-[var(--tm-radius-card)] border border-[var(--tm-border)]/60 bg-[var(--tm-card)] p-4 shadow-soft-sm">
      <header className="mb-3 flex items-center gap-2">
        <MessageSquare className="h-4 w-4 shrink-0 text-[var(--tm-primary-dark)]" />
        <h2 className="text-[16px] font-extrabold text-[var(--tm-ink)]">
          Comments {comments.length > 0 && <span className="tabular-nums text-[var(--tm-ink-muted)]">· {comments.length}</span>}
        </h2>
      </header>

      {error && <p className="tm-error mb-3 px-4 py-3 text-xs font-semibold">{error}</p>}
      {list?.can_post !== false && (
        writing ? (
          <div className="animate-fade-in rounded-2xl bg-[var(--tm-bg)] p-3">
            <EntryComposer kind="comment" people={everyone} placeholder="Write a comment. Type @ to mention someone" onPost={post} />
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setWriting(true)}
            className="w-full rounded-full border border-[var(--tm-border)] bg-[var(--tm-bg)] px-4 py-2.5 text-left text-[13px] font-medium text-[var(--tm-ink-muted)] transition-colors hover:border-[var(--tm-border-strong)] hover:text-[var(--tm-ink)]"
          >
            Write a comment…
          </button>
        )
      )}

      {!list ? (
        error ? null : (
          <div className="mt-3 space-y-2" role="status" aria-label="Loading">
            <Skeleton className="h-14 w-full" rounded="lg" />
            <Skeleton className="h-14 w-full" rounded="lg" />
          </div>
        )
      ) : comments.length === 0 ? (
        <p className="pt-3 text-center text-[12.5px] text-[var(--tm-ink-muted)]">No comments yet.</p>
      ) : (
        <ul className="mt-3 max-h-[300px] space-y-3 overflow-y-auto pr-1">
          {comments.map((t, i) => (
            <motion.li
              key={t.entry.id}
              initial={reduced ? false : { opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.25, delay: Math.min(i, 8) * 0.045, ease: EASE_OUT }}
            >
              <Entry entry={t.entry} replies={t.replies} meId={me.id} people={people} highlight={t.entry.id === wanted || t.replies.some((r) => r.id === wanted)} onUpdated={update} onReload={reload} onReply={post} />
            </motion.li>
          ))}
        </ul>
      )}
    </section>
  );
};
