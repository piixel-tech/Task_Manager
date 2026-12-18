import React, { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronUp, X } from 'lucide-react';
import { EASE_OUT, spring } from '../../components/ui/motion';
import { useMotionPrefs } from '../../components/ui/useMotionPrefs';
import type { AppNotification } from '../../types';
import { NotificationCard } from './notificationVisuals';
import { sourceOf, stackBySource, type Stack } from './stackBySource';

interface Props {
  items: AppNotification[];
  onOpen: (n: AppNotification) => void;
  onSnooze: (n: AppNotification) => void;
  /** Delete one (an item's own button) or a whole pile (the ✕ in its header). */
  onClear: (items: AppNotification[]) => void;
}

/** The bell in "Stack" style: one pile per source, newest pile on top. */
export const NotificationStacks: React.FC<Props> = ({ items, ...actions }) => {
  const { reduced } = useMotionPrefs();
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const newestFirst = [...items].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  const stacks = stackBySource(newestFirst, (n) => sourceOf(n.type, n.link));

  return (
    <div className="pt-1">
      <AnimatePresence initial={false}>
        {stacks.map((s) => (
          <motion.div
            key={s.key}
            layout={reduced ? false : 'position'}
            exit={reduced ? undefined : { opacity: 0, x: 28, transition: { duration: 0.2 } }}
            transition={spring}
          >
            <NotificationStack stack={s} expanded={!!open[s.key]} onToggle={(on) => setOpen((o) => ({ ...o, [s.key]: on }))} {...actions} />
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
};

const HEADER_BTN = 'rounded-full text-[var(--tm-ink-muted)] hover:bg-[var(--tm-bg-sunken)] hover:text-[var(--tm-ink)]';

const NotificationStack: React.FC<Omit<Props, 'items'> & { stack: Stack<AppNotification>; expanded: boolean; onToggle: (on: boolean) => void }> = ({
  stack,
  expanded,
  onToggle,
  onOpen,
  onSnooze,
  onClear
}) => {
  const { reduced } = useMotionPrefs();
  const [top, ...rest] = stack.items;
  const piled = rest.length > 0 && !expanded;
  const unread = stack.items.filter((n) => !n.read);
  const important = unread.some((n) => n.priority === 'important' || n.type === 'mention');

  const card = (n: AppNotification) => (
    <NotificationCard
      key={n.id}
      n={n}
      index={0}
      onClick={() => (piled ? onToggle(true) : onOpen(n))}
      onSnooze={() => onSnooze(n)}
      onDelete={rest.length > 0 && expanded ? () => onClear([n]) : undefined}
      touchActions
    />
  );

  return (
    <section aria-label={`${stack.label}: ${stack.items.length}`} className="pb-2">
      <div className="flex items-center gap-2 px-2 pb-1">
        <span className="text-[10.5px] font-extrabold uppercase tracking-wider text-[var(--tm-ink-muted)]">{stack.label}</span>
        {important && (
          <span className="rounded-full bg-[var(--tm-danger-bg)] px-1.5 py-px text-[10px] font-bold text-[var(--tm-danger)]">Important</span>
        )}
        {unread.length > 1 && <span className="text-[10.5px] font-bold text-[var(--tm-primary-dark)]">{unread.length} unread</span>}
        <span className="ml-auto flex items-center gap-1">
          {expanded && rest.length > 0 && (
            <button type="button" onClick={() => onToggle(false)} className={`${HEADER_BTN} flex items-center gap-1 px-2 py-0.5 text-[11px] font-bold`}>
              <ChevronUp className="h-3 w-3" />
              Show less
            </button>
          )}
          <button
            type="button"
            onClick={() => onClear(stack.items)}
            title="Clear"
            aria-label={`Clear ${stack.label} notifications`}
            className={`${HEADER_BTN} grid h-6 w-6 place-items-center`}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </span>
      </div>

      <div className={`relative ${piled ? (rest.length > 1 ? 'mb-3' : 'mb-1.5') : ''}`}>
        {/* The cards peeking out from behind the newest one. */}
        {piled && rest.length > 1 && (
          <span aria-hidden className="absolute inset-x-6 -bottom-3 h-6 rounded-[var(--tm-radius-md)] border border-[var(--tm-border)] bg-[var(--tm-bg-sunken)]" />
        )}
        {piled && (
          <span aria-hidden className="absolute inset-x-3 -bottom-1.5 h-6 rounded-[var(--tm-radius-md)] border border-[var(--tm-border)] bg-[var(--tm-card)]" />
        )}
        <ul className="relative rounded-[var(--tm-radius-md)] bg-[var(--tm-card)]">{card(top)}</ul>
      </div>

      {piled && (
        <button
          type="button"
          onClick={() => onToggle(true)}
          className="mx-auto mt-1 block rounded-full px-2.5 py-0.5 text-[11px] font-bold text-[var(--tm-primary-dark)] hover:bg-[var(--tm-bg-sunken)]"
        >
          +{rest.length} more
        </button>
      )}

      <AnimatePresence initial={false}>
        {expanded && rest.length > 0 && (
          <motion.div
            initial={reduced ? false : { height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={reduced ? undefined : { height: 0, opacity: 0 }}
            transition={{ duration: reduced ? 0 : 0.28, ease: EASE_OUT }}
            className="overflow-hidden"
          >
            <AnimatePresence initial={false}>
              {rest.map((n) => (
                <ul key={n.id} className="pt-1.5">
                  {card(n)}
                </ul>
              ))}
            </AnimatePresence>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
};
