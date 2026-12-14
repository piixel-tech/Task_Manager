import React from 'react';
import { motion } from 'motion/react';
import { Check } from 'lucide-react';
import { EASE_OUT } from '../../../components/ui/motion';
import { useMotionPrefs } from '../../../components/ui/useMotionPrefs';
import type { ApiTask } from '../../../services/http/taskApi';

const STEPS = ['Given', 'Working', 'In review', 'Approved'];
/** The step the task is on now (4 = everything done). */
export const journeyStep = (status: ApiTask['status']): number => (status === 'approved' ? 4 : status === 'submitted' ? 2 : status === 'todo' ? 0 : 1);

/** Where the task is, from handed over to approved, as a path that fills up to the current step. */
export const TaskJourney: React.FC<{ status: ApiTask['status'] }> = ({ status }) => {
  const { reduced } = useMotionPrefs();
  const now = journeyStep(status);
  const sentBack = status === 'changes_requested';
  return (
    <ol aria-label="Task progress" className="flex items-center overflow-x-auto rounded-full border border-[var(--tm-border)]/60 bg-[var(--tm-card)] px-3 py-2 shadow-soft-xs">
      {STEPS.map((label, i) => {
        const done = i < now;
        const current = i === now;
        const color = current && sentBack ? 'var(--tm-danger)' : done ? 'var(--tm-success)' : current ? 'var(--tm-solid)' : 'var(--tm-border-strong)';
        return (
          <li key={label} aria-current={current ? 'step' : undefined} className={`flex items-center gap-2 ${i > 0 ? 'min-w-0 flex-1' : 'shrink-0'}`}>
            {i > 0 && (
              <span aria-hidden className="ml-2 h-0.5 min-w-3 flex-1 overflow-hidden rounded-full bg-[var(--tm-bg-sunken)]">
                <motion.span
                  className="block h-full rounded-full bg-[var(--tm-success)]"
                  initial={reduced ? false : { width: 0 }}
                  animate={{ width: i <= now ? '100%' : '0%' }}
                  transition={{ duration: 0.45, delay: 0.15 + i * 0.18, ease: EASE_OUT }}
                />
              </span>
            )}
            <motion.span
              initial={reduced ? false : { scale: 0.4, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ type: 'spring', stiffness: 420, damping: 24, delay: 0.1 + i * 0.18 }}
              className="relative grid h-5 w-5 shrink-0 place-items-center rounded-full border-2 text-[10px] font-bold"
              style={{ borderColor: color, background: done || current ? color : 'var(--tm-card)', color: done || current ? 'var(--tm-card)' : 'var(--tm-ink-muted)' }}
            >
              {current && !reduced && <span aria-hidden className="absolute inset-0 animate-ping rounded-full opacity-30" style={{ background: color }} />}
              <span className="relative">{done ? <Check className="h-3 w-3" strokeWidth={3} /> : i + 1}</span>
            </motion.span>
            <span className={`shrink-0 whitespace-nowrap text-[12px] font-bold ${done || current ? 'text-[var(--tm-ink)]' : 'text-[var(--tm-ink-muted)]'}`}>{current && sentBack ? 'Sent back' : label}</span>
          </li>
        );
      })}
    </ol>
  );
};
