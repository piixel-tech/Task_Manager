import React, { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ListGroupHeader } from './ListGroupHeader';
import type { ApiTask } from '../../../services/http/taskApi';
import { EASE_OUT } from '../../../components/ui/motion';
import { useMotionPrefs } from '../../../components/ui/useMotionPrefs';
import type { ProjectWork } from '../projectGroups';

/**
 * The task list split by project: each one under its own large coloured header (it stays in view while its tasks scroll), with its
 * finished tasks tucked behind "Show completed". `renderTask` draws the row, so rows behave exactly as in the by-status list.
 */
export const ProjectSections: React.FC<{
  projects: ProjectWork[];
  renderTask: (t: ApiTask) => React.ReactNode;
}> = ({ projects, renderTask }) => {
  const { reduced } = useMotionPrefs();
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  const [done, setDone] = useState<Record<string, boolean>>({});
  const allClosed = projects.length > 0 && projects.every((p) => closed[p.id]);
  return (
    <>
      {projects.length > 1 && (
        <div className="-mb-2 flex justify-end">
          <button
            type="button"
            onClick={() => setClosed(Object.fromEntries(projects.map((p) => [p.id, !allClosed])))}
            className="rounded-full px-3 py-1 text-[12px] font-bold text-[var(--tm-primary-dark)] hover:bg-[var(--tm-bg-sunken)]"
          >
            {allClosed ? 'Open all projects' : 'Close all projects'}
          </button>
        </div>
      )}
      {projects.map((p, i) => {
        const isOpen = !closed[p.id];
        const open = p.tasks.filter((t) => t.status !== 'approved');
        const finished = p.tasks.filter((t) => t.status === 'approved');
        const late = p.overdue + p.changes;
        return (
          <motion.section
            key={p.id}
            aria-label={p.name}
            initial={reduced ? false : { opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.34, delay: Math.min(i, 8) * 0.06, ease: EASE_OUT }}
          >
            <ListGroupHeader
              label={p.name}
              count={`${p.open} to do${late > 0 ? ` · ${late} urgent` : ''}`}
              open={isOpen}
              onToggle={() => setClosed((c) => ({ ...c, [p.id]: isOpen }))}
              className="sticky top-0 z-10 bg-[var(--tm-card)]"
            />
            <AnimatePresence initial={false}>
              {isOpen && (
                <motion.div
                  initial={reduced ? false : { height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={reduced ? { opacity: 0 } : { height: 0, opacity: 0 }}
                  transition={{ duration: 0.26, ease: EASE_OUT }}
                  className="overflow-hidden"
                >
                  <div className="space-y-1 pt-1">
                    {open.map((t, n) => (
                      <motion.div
                        key={t.id}
                        initial={reduced || n > 12 ? false : { opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.24, delay: 0.06 + n * 0.035, ease: EASE_OUT }}
                      >
                        {renderTask(t)}
                      </motion.div>
                    ))}
                    {finished.length > 0 && (
                      <>
                        <button
                          type="button"
                          aria-expanded={!!done[p.id]}
                          onClick={() => setDone((d) => ({ ...d, [p.id]: !d[p.id] }))}
                          className="w-full rounded-xl border border-dashed border-[var(--tm-border-strong)] py-1.5 text-[12px] font-bold text-[var(--tm-ink-muted)] hover:bg-[var(--tm-card)]"
                        >
                          {done[p.id] ? 'Hide' : 'Show'} {finished.length} completed
                        </button>
                        {done[p.id] && finished.map(renderTask)}
                      </>
                    )}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.section>
        );
      })}
    </>
  );
};
