import React, { useState } from 'react';
import { motion } from 'motion/react';
import { format, parseISO } from 'date-fns';
import { Check } from 'lucide-react';
import { EASE_OUT } from '../../../components/ui/motion';
import { useMotionPrefs } from '../../../components/ui/useMotionPrefs';
import { projectColor, type ProjectWork } from '../projectGroups';

const FIRST = 8; // more than this fold away behind "Show all"

const CARD =
  'relative flex h-full w-full min-w-0 flex-col gap-2.5 overflow-hidden rounded-[var(--tm-radius-card)] border border-[var(--tm-border)]/60 bg-[var(--tm-card)] p-4 text-left shadow-soft-xs transition-[opacity,box-shadow] hover:shadow-soft';

/** One line on what matters most in a project right now. */
const headline = (p: ProjectWork): { text: string; urgent: boolean } => {
  if (p.overdue) return { text: `${p.overdue} overdue`, urgent: true };
  if (p.changes) return { text: `${p.changes} sent back for changes`, urgent: true };
  if (p.nextDue) return { text: `Next due ${format(parseISO(p.nextDue), 'EEE d MMM')}`, urgent: false };
  if (p.inProgress) return { text: `${p.inProgress} in progress`, urgent: false };
  if (p.waiting) return { text: `${p.waiting} waiting for review`, urgent: false };
  return { text: p.open ? 'No due dates' : 'All done', urgent: false };
};

const PARTS: { key: 'overdue' | 'changes' | 'inProgress' | 'waiting' | 'upcoming'; label: string; color: string }[] = [
  { key: 'overdue', label: 'overdue', color: 'var(--tp-red)' },
  { key: 'changes', label: 'sent back', color: 'var(--tm-warning)' },
  { key: 'inProgress', label: 'in progress', color: 'var(--tm-success)' },
  { key: 'waiting', label: 'waiting for review', color: 'var(--tm-info)' },
  { key: 'upcoming', label: 'not started', color: 'var(--tm-border-strong)' }
];

/**
 * "Which projects do I have work in?" at a glance: a card per project with its name, how many tasks are open and what is urgent.
 * Picking one shows only its tasks (the page's own project filter); picking it again shows everything.
 */
export const ProjectStrip: React.FC<{
  title: string;
  projects: ProjectWork[];
  selected: string;
  onSelect: (id: string) => void;
}> = ({ title, projects, selected, onSelect }) => {
  const { reduced } = useMotionPrefs();
  const [all, setAll] = useState(false);
  const withWork = projects.filter((p) => p.open > 0 || p.id === selected);
  if (withWork.length === 0) return null;
  const shown = all ? withWork : withWork.filter((p, i) => i < FIRST || p.id === selected);
  const total = withWork.reduce((n, p) => n + p.open, 0);

  const enter = (i: number) =>
    reduced
      ? {}
      : { initial: { opacity: 0, y: 16 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.32, delay: Math.min(i, 10) * 0.05, ease: EASE_OUT }, whileHover: { y: -3 }, whileTap: { scale: 0.98 } };
  const ring = (color: string) => (
    <motion.span
      aria-hidden
      layoutId={reduced ? undefined : 'tm-project-ring'}
      className="pointer-events-none absolute inset-0 rounded-[var(--tm-radius-card)] border-2"
      style={{ borderColor: color }}
    />
  );
  const count = (n: number, words: string) => (
    <span className="flex items-baseline gap-1.5">
      <span className="text-[30px] font-bold leading-none tabular-nums text-[var(--tm-ink)]">{n}</span>
      <span className="text-[12.5px] font-medium text-[var(--tm-ink-muted)]">{words}</span>
    </span>
  );

  return (
    <section aria-label={title} className="space-y-3">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h2 className="text-[15px] font-semibold text-[var(--tm-ink)]">{title}</h2>
        <p className="text-[12.5px] font-medium text-[var(--tm-ink-muted)]">Pick a project to see only its tasks</p>
      </div>
      <ul className="grid auto-cols-[minmax(210px,70%)] grid-flow-col gap-3 overflow-x-auto py-1 sm:grid-flow-row sm:grid-cols-[repeat(auto-fill,minmax(220px,1fr))] sm:gap-4 sm:overflow-visible">
        <li>
          <motion.button type="button" aria-pressed={!selected} onClick={() => onSelect('')} className={`${CARD} justify-between`} {...enter(0)}>
            {!selected && ring('var(--tm-ink)')}
            <span className="truncate text-[16px] font-bold text-[var(--tm-ink)]">All projects</span>
            {count(total, `open in ${withWork.length} ${withWork.length === 1 ? 'project' : 'projects'}`)}
          </motion.button>
        </li>
        {shown.map((p, i) => {
          const on = selected === p.id;
          const line = headline(p);
          const parts = PARTS.filter((x) => p[x.key] > 0);
          const color = projectColor(p.id);
          return (
            <li key={p.id} className="min-w-0">
              <motion.button
                type="button"
                aria-pressed={on}
                aria-label={`${p.name}: ${p.open} open, ${line.text}`}
                onClick={() => onSelect(on ? '' : p.id)}
                className={`${CARD} ${selected && !on ? 'opacity-60 hover:opacity-100' : ''}`}
                style={{ backgroundImage: `linear-gradient(160deg, color-mix(in srgb, ${color} 14%, transparent), transparent 60%)` }}
                {...enter(i + 1)}
              >
                <span aria-hidden className="absolute inset-x-0 top-0 h-1.5" style={{ background: color }} />
                {on && ring(color)}
                <span className="flex items-center gap-2 pt-1">
                  <span className="min-w-0 flex-1 truncate text-[16px] font-bold text-[var(--tm-ink)]" title={p.name}>
                    {p.name}
                  </span>
                  {on && <Check className="h-4 w-4 shrink-0 text-[var(--tm-ink)]" />}
                </span>
                {count(p.open, p.open === 1 ? 'task to do' : 'tasks to do')}
                <span className="flex h-1.5 w-full gap-0.5 overflow-hidden rounded-full bg-[var(--tm-bg-sunken)]" title={parts.map((x) => `${p[x.key]} ${x.label}`).join(', ')}>
                  {parts.map((x) => (
                    <motion.span
                      key={x.key}
                      className="h-full rounded-full"
                      style={{ background: x.color }}
                      initial={reduced ? false : { width: 0 }}
                      animate={{ width: `${(100 * p[x.key]) / p.open}%` }}
                      transition={{ duration: 0.7, delay: 0.2, ease: EASE_OUT }}
                    />
                  ))}
                </span>
                <span className={`truncate text-[12.5px] font-semibold ${line.urgent ? 'text-[var(--tp-red)]' : 'text-[var(--tm-ink-muted)]'}`}>{line.text}</span>
              </motion.button>
            </li>
          );
        })}
      </ul>
      {withWork.length > FIRST && (
        <button type="button" onClick={() => setAll((v) => !v)} className="rounded-full px-3 py-1 text-[12.5px] font-bold text-[var(--tm-primary-dark)] hover:bg-[var(--tm-bg-sunken)]">
          {all ? 'Show fewer' : `Show all ${withWork.length} projects`}
        </button>
      )}
    </section>
  );
};
