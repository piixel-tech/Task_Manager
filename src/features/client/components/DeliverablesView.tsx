import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { CalendarClock, Check, ChevronDown } from 'lucide-react';
import { Card, CardContent, CardHeader } from '../../../components/ui/Card';
import { ProgressBar } from '../../../components/ui/ProgressRing';
import { StatusChip } from '../../../components/ui/StatusChip';
import { AuthorStamp } from '../../../components/ui/ItemCard';
import { ZigzagTimeline } from '../../../components/ui/ZigzagTimeline';
import { useMotionPrefs } from '../../../components/ui/useMotionPrefs';
import { EASE_OUT } from '../../../components/ui/motion';
import { type DeliverableItem, type Deliverables } from '../../../services/http/deliverableApi';
import { StageStepper } from '../../projects/components/DeliverablesTab';
import { FinalVersions } from '../../projects/components/FinalFiles';
import { shortDate } from '../format';

export type DeliveryFilter = 'all' | 'progress' | 'delivered';

export const matchesDelivery = (item: DeliverableItem, filter: DeliveryFilter) => filter === 'all' || (filter === 'delivered') === Boolean(item.delivered);

/** A finished card glows in the theme accent, like the team's own deliverables. */
const DONE_GLOW =
  'border-[color-mix(in_srgb,var(--tm-accent)_60%,transparent)] shadow-[0_0_0_1px_color-mix(in_srgb,var(--tm-accent)_45%,transparent),0_14px_36px_-10px_color-mix(in_srgb,var(--tm-accent)_75%,transparent)]';

/**
 * One deliverable as a numbered card on the timeline, and its own dropdown (read-only). Closed: number, name, status, one line and a thin
 * progress bar. Open: where it stands, the stage tracker, the dates and the final files.
 */
const ItemCard: React.FC<{ item: DeliverableItem; data: Deliverables; startOpen: boolean; innerRef?: React.Ref<HTMLElement> }> = ({ item: i, data, startOpen, innerRef }) => {
  const { reduced } = useMotionPrefs();
  const [open, setOpen] = useState(startOpen);
  const own = i.stages?.length ? i.stages : data.stages.map((key) => ({ key, label: data.stage_labels[key] ?? key }));
  const keys = own.map((s) => s.key);
  const labels: Record<string, string> = Object.fromEntries(own.map((s) => [s.key, s.label]));
  const last = keys.length - 1;
  const current = keys.indexOf(i.stage);
  const finished = Boolean(i.delivered) || current === last;
  const name = (k?: string) => (k ? (labels[k] ?? k) : '');
  const next = finished ? undefined : keys[current + 1];
  const doneCount = finished ? keys.length : Math.max(current, 0);
  const pct = finished ? 100 : last > 0 ? Math.round((100 * current) / last) : 0;
  const status = finished ? 'Delivered' : current > 0 ? 'In progress' : 'Not started';
  const summary = finished
    ? i.delivered_at
      ? `Delivered ${shortDate(i.delivered_at)}`
      : 'All stages done'
    : `${doneCount} of ${keys.length} stages done${next ? ` · Next: ${name(next)}` : ''}`;
  const pin = finished ? 'bg-[var(--tm-success)]' : current > 0 ? 'bg-[var(--tm-primary)]' : 'bg-[var(--tm-ink-muted)]';
  const panel = `client-deliverable-${i.id}`;
  const files = i.versions?.reduce((n, v) => n + v.files.length, 0) ?? 0;

  return (
    <motion.article
      ref={innerRef}
      whileHover={reduced ? undefined : { y: -4 }}
      transition={{ type: 'spring', stiffness: 420, damping: 28 }}
      className={`relative rounded-[var(--tm-radius-md)] border bg-[var(--tm-card)] px-5 pb-4 pt-7 transition-shadow duration-300 max-sm:px-4 ${
        finished ? DONE_GLOW : 'border-[var(--tm-border)] shadow-soft-xs hover:shadow-soft'
      } ${startOpen ? 'ring-2 ring-[var(--tm-primary)]' : ''}`}
    >
      <span aria-hidden className={`absolute -top-3 left-1/2 grid h-6 w-6 -translate-x-1/2 place-items-center rounded-full ring-4 ring-[var(--tm-bg)] ${pin}`}>
        <span className="h-2 w-2 rounded-full bg-[var(--tm-on-primary)]" />
      </span>

      <button
        type="button"
        id={`${panel}-head`}
        aria-expanded={open}
        aria-controls={panel}
        onClick={() => setOpen((o) => !o)}
        className="block w-full rounded-[var(--tm-radius-sm)] text-left outline-none focus-visible:ring-2 focus-visible:ring-[var(--tm-primary)]"
      >
        <span className="flex items-center gap-3">
          <span className="text-[26px] font-black leading-none tabular-nums text-[var(--tm-ink-muted)] opacity-60">{String(i.number).padStart(2, '0')}</span>
          <span className="min-w-0 flex-1">
            <span className="block break-words text-[15px] font-semibold leading-snug text-[var(--tm-ink)]">{i.title}</span>
            <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                  finished ? 'bg-[var(--tm-success-bg)] text-[var(--tm-success)]' : current > 0 ? 'bg-[var(--tm-primary-soft)] text-[var(--tm-primary-dark)]' : 'bg-[var(--tm-bg-sunken)] text-[var(--tm-ink-soft)]'
                }`}
              >
                {status}
              </span>
              {i.is_new && <StatusChip size="sm" tone="primary" status="New" />}
            </span>
          </span>
          <motion.span
            aria-hidden
            animate={{ rotate: open ? 180 : 0 }}
            transition={{ duration: reduced ? 0 : 0.25, ease: EASE_OUT }}
            className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[var(--tm-bg-sunken)] text-[var(--tm-ink-soft)]"
          >
            <ChevronDown className="h-4 w-4" />
          </motion.span>
        </span>
        <span className="mt-2.5 block text-[12.5px] text-[var(--tm-ink-soft)]">{summary}</span>
        <span className="mt-2 block">
          <ProgressBar value={pct} tone={finished ? 'ok' : 'primary'} height={4} />
        </span>
      </button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            key="details"
            id={panel}
            role="region"
            aria-labelledby={`${panel}-head`}
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: reduced ? 0 : 0.3, ease: EASE_OUT }}
            style={{ overflow: 'hidden' }}
          >
            <div className="mt-4 space-y-4 border-t border-[var(--tm-border)] pt-4">
              <p className="text-[13px] font-semibold text-[var(--tm-ink)]">
                {finished ? (
                  <span className="inline-flex items-center gap-1.5 text-[var(--tm-success)]">
                    <Check className="h-4 w-4" strokeWidth={3} /> All stages done
                  </span>
                ) : (
                  <>
                    Now: <span className="text-[var(--tm-primary-dark)]">{name(i.stage)}</span>
                    {next && <span className="font-medium text-[var(--tm-ink-soft)]"> · Next: {name(next)}</span>}
                  </>
                )}
              </p>

              <StageStepper stages={keys} stage={i.stage} labels={labels} />

              {(i.expected_date || (finished && i.delivered_at)) && (
                <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] text-[var(--tm-ink-soft)]">
                  {i.expected_date && !finished && (
                    <span className="inline-flex items-center gap-1.5">
                      <CalendarClock className="h-3.5 w-3.5" /> Expected {shortDate(i.expected_date)}
                    </span>
                  )}
                  {finished && i.delivered_at && (
                    <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--tm-success)]">
                      <Check className="h-3.5 w-3.5" strokeWidth={3} /> Delivered {shortDate(i.delivered_at)}
                    </span>
                  )}
                </p>
              )}

              {files > 0 && (
                <div className="space-y-2">
                  <h5 className="text-[11px] font-bold uppercase tracking-[0.12em] text-[var(--tm-ink-muted)]">Final files</h5>
                  <FinalVersions versions={i.versions ?? []} />
                </div>
              )}

              {i.updated_by && <AuthorStamp person={i.updated_by} date={i.updated_at} verb="Updated by" />}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.article>
  );
};

/** One subfolder's deliverables for a month, read-only: a dropdown per type, a numbered card per item, each opening to its stages and final files. */
export const DeliverablesView: React.FC<{ title: string; data: Deliverables; filter?: DeliveryFilter; highlight?: string }> = ({
  title,
  data,
  filter = 'all',
  highlight
}) => {
  const { reduced } = useMotionPrefs();
  const donePct = data.total ? Math.round((100 * data.done) / data.total) : 0;
  const types = data.types
    .map((t) => ({ summary: t, items: data.items.filter((i) => i.type === t.type && matchesDelivery(i, filter)) }))
    .filter((t) => t.items.length > 0);
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  const asked = useRef<HTMLElement>(null);
  useEffect(() => {
    asked.current?.scrollIntoView?.({ block: 'center' });
  }, [highlight]);

  return (
    <div className="space-y-5">
      <Card>
        <CardContent className="space-y-4 pt-6 max-sm:pt-5">
          <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
            <div className="min-w-0">
              <h3 className="text-base font-extrabold text-[var(--tm-ink)]">{title}</h3>
              <p className="mt-1 text-[12.5px] text-[var(--tm-ink-muted)]">Where each item stands. Open one to see its steps and final files.</p>
            </div>
            <span className="text-2xl font-black tabular-nums text-[var(--tm-ink)]">{donePct}%</span>
          </div>
          <ProgressBar value={donePct} tone={data.remaining === 0 ? 'ok' : 'primary'} height={12} />
          <div className="flex flex-wrap items-center gap-2 text-[12.5px] font-bold">
            <span className="rounded-full bg-[var(--tm-success-bg)] px-3 py-1 text-[var(--tm-success)]">{data.done} done</span>
            <span className="rounded-full bg-[var(--tm-card-muted)] px-3 py-1 text-[var(--tm-ink-soft)]">{data.remaining} remaining</span>
          </div>
        </CardContent>
      </Card>

      {types.length === 0 && (
        <p className="rounded-[var(--tm-radius-md)] bg-[var(--tm-card-muted)] px-4 py-5 text-center text-[13px] text-[var(--tm-ink-muted)]">
          {filter === 'delivered' ? 'Nothing delivered yet.' : 'Nothing in progress here.'}
        </p>
      )}

      {types.map(({ summary, items }) => {
        const open = !closed[summary.type];
        const panel = `client-deliverable-type-${summary.type.replace(/\W+/g, '-')}`;
        const pct = Math.round((100 * summary.done) / Math.max(summary.total, 1));
        return (
          <Card key={summary.type}>
            <CardHeader>
              <button
                type="button"
                id={`${panel}-head`}
                aria-expanded={open}
                aria-controls={panel}
                onClick={() => setClosed((c) => ({ ...c, [summary.type]: open }))}
                className="min-w-0 flex-1 rounded-[var(--tm-radius-sm)] text-left outline-none focus-visible:ring-2 focus-visible:ring-[var(--tm-primary)]"
              >
                <span className="flex items-center gap-3">
                  <span className="min-w-0 flex-1 text-base font-extrabold text-[var(--tm-ink)]">
                    {summary.type}{' '}
                    <span className="block text-[12.5px] font-semibold text-[var(--tm-ink-muted)] sm:inline">
                      <span className="max-sm:hidden">· </span>
                      {summary.done} done / {summary.remaining} remaining
                    </span>
                  </span>
                  <motion.span
                    aria-hidden
                    animate={{ rotate: open ? 180 : 0 }}
                    transition={{ duration: reduced ? 0 : 0.25, ease: EASE_OUT }}
                    className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[var(--tm-bg-sunken)] text-[var(--tm-ink-soft)]"
                  >
                    <ChevronDown className="h-4 w-4" />
                  </motion.span>
                </span>
                <span className="mt-3 flex items-center gap-3">
                  <span className="min-w-0 flex-1">
                    <ProgressBar value={pct} tone={summary.remaining === 0 ? 'ok' : 'primary'} height={8} />
                  </span>
                  <span className="shrink-0 text-right text-[12px] font-semibold tabular-nums text-[var(--tm-ink-soft)]">
                    {summary.done} of {summary.total} done
                  </span>
                </span>
              </button>
            </CardHeader>
            <AnimatePresence initial={false}>
              {open && (
                <motion.div
                  key="items"
                  id={panel}
                  role="region"
                  aria-labelledby={`${panel}-head`}
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: reduced ? 0 : 0.3, ease: EASE_OUT }}
                  style={{ overflow: 'hidden' }}
                >
                  <CardContent>
                    <ZigzagTimeline
                      label={`${summary.type} deliverables`}
                      items={items}
                      getKey={(i) => i.id}
                      render={(i) => <ItemCard item={i} data={data} startOpen={i.id === highlight} innerRef={i.id === highlight ? asked : undefined} />}
                    />
                  </CardContent>
                </motion.div>
              )}
            </AnimatePresence>
          </Card>
        );
      })}
    </div>
  );
};
