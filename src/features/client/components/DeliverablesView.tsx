import React, { useEffect, useRef } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../components/ui/Card';
import { ProgressBar } from '../../../components/ui/ProgressRing';
import { StatusChip } from '../../../components/ui/StatusChip';
import { type DeliverableItem, type Deliverables } from '../../../services/http/deliverableApi';
import { StageStepper } from '../../projects/components/DeliverablesTab';
import { FinalVersions } from '../../projects/components/FinalFiles';
import { shortDate } from '../format';

export type DeliveryFilter = 'all' | 'progress' | 'delivered';

export const matchesDelivery = (item: DeliverableItem, filter: DeliveryFilter) => filter === 'all' || (filter === 'delivered') === Boolean(item.delivered);

/** One subfolder's deliverables for a month, read-only: each item's stages, current stage and any final files. */
export const DeliverablesView: React.FC<{ title: string; data: Deliverables; filter?: DeliveryFilter; highlight?: string }> = ({
  title,
  data,
  filter = 'all',
  highlight
}) => {
  const donePct = data.total ? Math.round((100 * data.done) / data.total) : 0;
  const types = data.types
    .map((t) => ({ summary: t, items: data.items.filter((i) => i.type === t.type && matchesDelivery(i, filter)) }))
    .filter((t) => t.items.length > 0);
  const asked = useRef<HTMLLIElement>(null);
  useEffect(() => {
    asked.current?.scrollIntoView?.({ block: 'center' });
  }, [highlight]);

  return (
    <Card>
      <CardHeader className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="min-w-0">
            <CardTitle className="text-base font-extrabold">{title}</CardTitle>
            <CardDescription>Where each item stands.</CardDescription>
          </div>
          <span className="text-[13px] font-semibold text-[var(--tm-ink-soft)]">
            {data.done} done / {data.remaining} remaining
          </span>
        </div>
        <ProgressBar value={donePct} tone={data.remaining === 0 ? 'ok' : 'primary'} height={10} />
      </CardHeader>
      <CardContent className="space-y-6">
        {types.length === 0 && <p className="text-[13px] text-[var(--tm-ink-muted)]">{filter === 'delivered' ? 'Nothing delivered yet.' : 'Nothing in progress here.'}</p>}
        {types.map(({ summary, items }) => (
          <section key={summary.type} className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-[14px] font-extrabold text-[var(--tm-ink)]">{summary.type}</h4>
              <span className="text-[12.5px] font-semibold text-[var(--tm-ink-muted)]">
                {summary.done} done / {summary.remaining} remaining
              </span>
            </div>
            <ul className="space-y-3">
              {items.map((i) => (
                <li
                  key={i.id}
                  ref={i.id === highlight ? asked : undefined}
                  className={`space-y-3 rounded-[var(--tm-radius-md)] bg-[var(--tm-card-muted)] p-4 ${i.id === highlight ? 'ring-2 ring-[var(--tm-primary)]' : ''}`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="flex items-center gap-2 text-[13.5px] font-bold text-[var(--tm-ink)]">
                      {i.title}
                      {i.is_new && <StatusChip size="sm" tone="primary" status="New" />}
                    </span>
                    {i.delivered ? (
                      <StatusChip size="sm" tone="ok" status="Delivered" />
                    ) : (
                      <span className="text-[12px] font-semibold text-[var(--tm-ink-soft)]">
                        Now: {i.stages?.find((s) => s.key === i.stage)?.label ?? data.stage_labels[i.stage] ?? i.stage}
                      </span>
                    )}
                  </div>
                  {i.delivered && i.delivered_at && <p className="text-[12px] text-[var(--tm-ink-muted)]">Delivered {shortDate(i.delivered_at)}</p>}
                  <StageStepper
                    stages={i.stages?.length ? i.stages.map((s) => s.key) : data.stages}
                    stage={i.stage}
                    labels={i.stages?.length ? Object.fromEntries(i.stages.map((s) => [s.key, s.label])) : data.stage_labels}
                  />
                  <FinalVersions versions={i.versions ?? []} />
                </li>
              ))}
            </ul>
          </section>
        ))}
      </CardContent>
    </Card>
  );
};
