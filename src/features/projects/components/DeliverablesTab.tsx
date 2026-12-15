import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion, Reorder, useDragControls } from 'motion/react';
import { Check, ChevronDown, GripVertical, Layers, ListOrdered, Plus, SlidersHorizontal, Trash2, X } from 'lucide-react';
import { Card, CardContent, CardHeader } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { Input } from '../../../components/ui/Input';
import { InfoTip } from '../../../components/ui/InfoTip';
import { Modal } from '../../../components/ui/Modal';
import { ProgressBar } from '../../../components/ui/ProgressRing';
import { EmptyState } from '../../../components/ui/EmptyState';
import { ZigzagTimeline } from '../../../components/ui/ZigzagTimeline';
import { AuthorStamp, ComposerCard, ItemCardSkeletons } from '../../../components/ui/ItemCard';
import { useMotionPrefs } from '../../../components/ui/useMotionPrefs';
import { EASE_OUT } from '../../../components/ui/motion';
import { HoldToDelete } from '../../../components/ui/HoldToDelete';
import { useConfirm } from '../../../hooks/useConfirm';
import { toast } from '../../../store/useToastStore';
import { socket } from '../../../services/socket';
import {
  currentMonth,
  deliverableApi,
  type DeliverableItem,
  type Deliverables,
  type Stage,
  type StagesUsage
} from '../../../services/http/deliverableApi';
import { formatDate } from '../../../utils/time';
import { FadeIn } from '../../../components/ui/FadeIn';

/**
 * Where an item is along the stages, as one tracker: done = filled check, current = ring marked "Now", upcoming = grey outline.
 * Every stage is named under its dot. Many stages wrap onto the next line, never a horizontal scrollbar. With `onPick` the dots are
 * buttons that set the stage; without it they are plain markers.
 */
export const StageStepper: React.FC<{
  stages: Stage[];
  stage: Stage;
  labels: Record<Stage, string>;
  onPick?: (stage: Stage) => void;
  disabled?: boolean;
}> = ({ stages, stage, labels, onPick, disabled }) => {
  const current = stages.indexOf(stage);
  const finished = current === stages.length - 1; // the last stage is the finish line: tick it too
  return (
    <ol className="flex gap-y-4 pb-1 max-sm:-mx-2 max-sm:overflow-x-auto max-sm:px-2 max-sm:py-2 sm:flex-wrap" aria-label={`Stage: ${labels[stage]}`}>
      {stages.map((s, idx) => {
        const state = idx < current || (idx === current && finished) ? 'done' : idx === current ? 'current' : 'todo';
        const dot = (
          <span
            className={`relative z-10 grid h-6 w-6 place-items-center rounded-full text-[11px] font-bold transition-colors ${
              state === 'done'
                ? 'bg-[var(--tm-success)] text-[var(--tm-on-primary)]'
                : state === 'current'
                  ? 'bg-[var(--tm-card)] text-[var(--tm-primary-dark)] ring-[3px] ring-[var(--tm-primary)]'
                  : 'bg-[var(--tm-card)] text-[var(--tm-ink-muted)] ring-2 ring-[var(--tm-border)]'
            }`}
          >
            {state === 'done' ? <Check className="h-3.5 w-3.5" strokeWidth={3} /> : idx + 1}
          </span>
        );
        return (
          <li key={s} className="relative flex min-w-[76px] flex-1 flex-col items-center gap-1.5 max-sm:min-w-[84px] max-sm:shrink-0" aria-current={state === 'current' ? 'step' : undefined}>
            {idx > 0 && (
              <span aria-hidden className={`absolute right-1/2 top-[11px] h-0.5 w-full ${idx <= current ? 'bg-[var(--tm-success)]' : 'bg-[var(--tm-border)]'}`} />
            )}
            {onPick ? (
              <button
                type="button"
                disabled={disabled}
                title={`Set stage to ${labels[s]}`}
                aria-label={`Set stage to ${labels[s]}`}
                aria-pressed={state === 'current'}
                onClick={() => idx !== current && onPick(s)}
                className="rounded-full outline-none focus-visible:ring-2 focus-visible:ring-[var(--tm-primary)] enabled:cursor-pointer enabled:hover:scale-110 disabled:cursor-default"
              >
                {dot}
              </button>
            ) : (
              dot
            )}
            <span
              className={`text-center text-[11px] leading-tight ${
                state === 'current' ? 'font-extrabold text-[var(--tm-primary-dark)]' : state === 'done' ? 'font-semibold text-[var(--tm-ink-soft)]' : 'text-[var(--tm-ink-muted)]'
              }`}
            >
              {labels[s]}
              <span className="sr-only">{state === 'done' ? ' (done)' : state === 'current' ? ' (current)' : ''}</span>
            </span>
            {state === 'current' && !finished && (
              <span className="-mt-1 rounded-full bg-[var(--tm-primary-soft)] px-1.5 text-[9.5px] font-extrabold uppercase tracking-wide text-[var(--tm-primary-dark)]">Now</span>
            )}
          </li>
        );
      })}
    </ol>
  );
};

interface StageRowState {
  /** Local handle for dragging; the stage's own `key` is only known for stages that already exist. */
  uid: string;
  key?: string;
  label: string;
}

let rowCounter = 0;
const newUid = () => `row-${++rowCounter}`;

const StageRow: React.FC<{
  row: StageRowState;
  index: number;
  canDelete: boolean;
  onLabel: (label: string) => void;
  onDelete: () => void;
}> = ({ row, index, canDelete, onLabel, onDelete }) => {
  const controls = useDragControls();
  return (
    <Reorder.Item
      value={row}
      dragListener={false}
      dragControls={controls}
      className="list-none rounded-[var(--tm-radius-md)] bg-[var(--tm-card-muted)] p-2.5"
      whileDrag={{ scale: 1.02, boxShadow: 'var(--tm-shadow-lg)' }}
    >
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-label={`Drag to reorder ${row.label || 'stage'}`}
          onPointerDown={(e) => controls.start(e)}
          className="grid h-9 w-8 shrink-0 cursor-grab touch-none place-items-center rounded-full text-[var(--tm-ink-muted)] hover:bg-[var(--tm-bg-sunken)] active:cursor-grabbing"
        >
          <GripVertical className="h-4 w-4" />
        </button>
        <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[var(--tm-bg-sunken)] text-[11px] font-bold text-[var(--tm-ink-soft)]">{index + 1}</span>
        <input
          aria-label={`Name of stage ${index + 1}`}
          value={row.label}
          maxLength={30}
          placeholder="Stage name"
          onChange={(e) => onLabel(e.target.value)}
          className="h-9 min-w-0 flex-1 rounded-full border border-[var(--tm-border)] bg-[var(--tm-card)] px-4 text-[13.5px] font-semibold text-[var(--tm-ink)] outline-none focus:border-[var(--tm-primary)]"
        />
        {canDelete && <HoldToDelete size="sm" onConfirm={onDelete} />}
      </div>
    </Reorder.Item>
  );
};

/** What the Edit stages window edits: the stages of the item whose card it was opened from. */
type StageTarget = { kind: 'item'; item: DeliverableItem };

/**
 * Heads and admins: rename, add, delete (hold) and drag to reorder an item's stages, from its card. On Save you choose between only
 * that item and all items of its type (and new ones). Deleting the stage an item is on moves it back to the stage before, after a confirm.
 */
const StagesModal: React.FC<{
  target: StageTarget | null;
  onClose: () => void;
  subfolderId: string;
  month: string;
  onSaved: (d: Deliverables) => void;
}> = ({ target, onClose, subfolderId, month, onSaved }) => {
  const confirm = useConfirm();
  const [rows, setRows] = useState<StageRowState[]>([]);
  const [removed, setRemoved] = useState<{ row: StageRowState; at: number }[]>([]);
  const [typeUsage, setTypeUsage] = useState<StagesUsage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [choice, setChoice] = useState<'item' | 'type'>('item');
  const isOpen = target !== null;
  const item = target?.item;
  const start = item ? item.stages : [];

  useEffect(() => {
    if (!target) return;
    setError(null);
    setRemoved([]);
    setTypeUsage(null);
    setChoosing(false);
    setChoice('item');
    setRows(target.item.stages.map(({ key, label }) => ({ uid: newUid(), key, label })));
    deliverableApi.stagesUsage(subfolderId, { type: target.item.type }).then(setTypeUsage, () => setTypeUsage(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);

  const original = start.map((s) => `${s.key}|${s.label}`).join('\n');
  const dirty = rows.map((r) => `${r.key ?? ''}|${r.label.trim()}`).join('\n') !== original;
  const typeCount = typeUsage?.items ?? 1;
  const typeLabel = `${typeCount} ${item?.type ?? ''} ${typeCount === 1 ? 'item' : 'items'}`;

  const drop = (row: StageRowState) => {
    const at = rows.findIndex((r) => r.uid === row.uid);
    setRows((cur) => cur.filter((r) => r.uid !== row.uid));
    if (row.key) setRemoved((cur) => [...cur, { row, at }]);
  };
  const undo = (x: { row: StageRowState; at: number }) => {
    setRemoved((cur) => cur.filter((y) => y !== x));
    setRows((cur) => [...cur.slice(0, x.at), x.row, ...cur.slice(x.at)]);
  };

  /** The stage the item falls back to: the nearest one before its current stage that is kept (else the first). */
  const fallbackLabel = () => {
    if (!item) return '';
    const kept = new Set(rows.map((r) => r.key).filter(Boolean));
    const at = start.findIndex((s) => s.key === item.stage);
    const before = start.slice(0, Math.max(at, 0)).reverse().find((s) => kept.has(s.key));
    return before?.label ?? rows[0]?.label ?? '';
  };

  const submit = () => {
    const labels = rows.map((r) => r.label.trim());
    if (labels.some((l) => !l)) return setError('Every stage needs a name.');
    if (new Set(labels.map((l) => l.toLowerCase())).size !== labels.length) return setError('Two stages have the same name.');
    if (rows.length < 2) return setError('Keep at least two stages: a start and a finish.');
    setError(null);
    setChoosing(true); // only this item, or all items of its type
  };

  const save = async (scope: 'item' | 'type') => {
    if (!item) return;
    const current = start.find((s) => s.key === item.stage)?.label ?? '';
    const itemMoves = removed.some((x) => x.row.key === item.stage);
    const typeMoves = removed.reduce((n, x) => n + (x.row.key ? (typeUsage?.counts[x.row.key] ?? 0) : 0), 0);
    const ok = await confirm({
      title: 'Save stages?',
      message:
        (scope === 'item'
          ? `Applies to ${item.title} only. Other ${item.type} items and the default stages stay as they are. `
          : `Applies to all ${typeLabel} in every month, and to new ones. `) +
        (scope === 'item' && itemMoves
          ? `${item.title} is on ${current}, which you deleted, so it will move back to ${fallbackLabel()}. `
          : scope === 'type' && typeMoves > 0
            ? `${typeMoves} ${typeMoves === 1 ? 'item is' : 'items are'} on a stage you deleted and will move to the stage before it. `
            : '') +
        'The last stage counts as done.',
      confirmLabel: 'Save stages',
      action: async () => {
        const stages = rows.map((r) => ({ key: r.key, label: r.label.trim() }));
        const to = scope === 'item' ? { scope: 'item' as const, itemId: item.id } : { scope: 'type' as const, type: item.type };
        onSaved(await deliverableApi.setStages(subfolderId, month, stages, removed.length > 0, to));
      },
      successTitle: 'Stages saved'
    });
    if (ok) {
      setChoosing(false);
      onClose();
    }
  };

  return (
    <>
      <Modal isOpen={isOpen} onClose={onClose} title={`Edit stages · ${item?.title ?? ''}`} description="Drag to reorder; the last stage is the finish line." maxWidth="lg">
        <div className="space-y-4">
          {error && <div className="tm-error px-4 py-3 text-xs font-semibold">{error}</div>}

          <Reorder.Group axis="y" values={rows} onReorder={setRows} className="m-0 space-y-2 p-0" aria-label="Stages">
            {rows.map((row, idx) => (
              <StageRow
                key={row.uid}
                row={row}
                index={idx}
                canDelete={rows.length > 2}
                onLabel={(label) => setRows((cur) => cur.map((r) => (r.uid === row.uid ? { ...r, label } : r)))}
                onDelete={() => drop(row)}
              />
            ))}
          </Reorder.Group>

          {removed.length > 0 && (
            <div className="rounded-[var(--tm-radius-md)] bg-[var(--tm-danger-bg)] px-4 py-3 text-[12.5px] text-[var(--tm-danger)]">
              <p className="font-bold">Will be deleted when you save</p>
              <ul className="mt-1.5 flex flex-wrap gap-2">
                {removed.map((x) => (
                  <li key={x.row.uid} className="flex items-center gap-1.5 rounded-full bg-[var(--tm-card)] py-1 pl-3 pr-1 text-[12px] font-semibold text-[var(--tm-ink)]">
                    {x.row.label}
                    {x.row.key === item?.stage && <span className="text-[var(--tm-ink-muted)]">(current: moves back)</span>}
                    <button type="button" onClick={() => undo(x)} className="rounded-full px-2 py-0.5 text-[11px] font-bold text-[var(--tm-primary-dark)] hover:bg-[var(--tm-bg-sunken)]">
                      Undo
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={rows.length >= 12}
            onClick={() => setRows((cur) => [...cur, { uid: newUid(), label: '' }])}
            leftIcon={<Plus className="h-4 w-4" />}
          >
            Add stage
          </Button>

          <div className="flex justify-end gap-3 border-t border-[var(--tm-border)] pt-5">
            <Button variant="outline" type="button" onClick={onClose}>
              Cancel
            </Button>
            <Button type="button" onClick={submit} disabled={!dirty}>
              Save stages
            </Button>
          </div>
        </div>
      </Modal>

      <Modal isOpen={choosing && !!item} onClose={() => setChoosing(false)} title="Where should these stages apply?" maxWidth="md">
        <div className="space-y-4">
          <div role="radiogroup" aria-label="Apply stages to" className="space-y-2">
            {(
              [
                ['item', `Only ${item?.title ?? ''}`],
                ['type', `All ${item?.type ?? ''} (${typeLabel}) + new items`]
              ] as const
            ).map(([value, label]) => (
              <label
                key={value}
                className={`flex cursor-pointer items-center gap-3 rounded-[var(--tm-radius-md)] border px-4 py-3 text-[13.5px] font-semibold text-[var(--tm-ink)] ${
                  choice === value ? 'border-[var(--tm-primary)] bg-[var(--tm-primary-soft)]' : 'border-[var(--tm-border)] bg-[var(--tm-card)]'
                }`}
              >
                <input type="radio" name="stages-scope" checked={choice === value} onChange={() => setChoice(value)} className="h-4 w-4 accent-[var(--tm-primary)]" />
                {label}
              </label>
            ))}
          </div>
          <div className="flex justify-end gap-3 border-t border-[var(--tm-border)] pt-5">
            <Button variant="outline" type="button" onClick={() => setChoosing(false)}>
              Back
            </Button>
            <Button type="button" onClick={() => void save(choice)}>
              Save stages
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
};

/** Per-subfolder deliverables for one month: heads manage items, any member moves them along the stages. */
export const DeliverablesTab: React.FC<{ subfolderId: string }> = ({ subfolderId }) => {
  const confirm = useConfirm();
  const [month, setMonth] = useState(currentMonth());
  const [data, setData] = useState<Deliverables | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [setting, setSetting] = useState(false);
  /** null = closed; '' = pick a type; otherwise the type to add more to. */
  const [adding, setAdding] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editingStages, setEditingStages] = useState<StageTarget | null>(null);
  const load = useCallback(async () => {
    try {
      setData(await deliverableApi.get(subfolderId, month));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load deliverables');
    }
  }, [subfolderId, month]);

  useEffect(() => {
    setData(null);
    load();
  }, [load]);

  // Teammates' changes arrive live.
  useEffect(
    () =>
      socket.on('subfolder:changed', (n: { area?: string; subfolder_id?: string }) => n?.area === 'deliverables' && n.subfolder_id === subfolderId && load()),
    [subfolderId, load]
  );

  const move = async (itemId: string, stage: Stage) => {
    setBusyId(itemId);
    try {
      setData(await deliverableApi.setStage(subfolderId, month, itemId, stage));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not change the stage');
      load();
    } finally {
      setBusyId(null);
    }
  };

  const removeItem = (item: DeliverableItem) =>
    confirm({
      title: `Delete ${item.title}?`,
      message: 'Only this item is deleted. The others keep their numbers, and the team is notified.',
      confirmLabel: 'Delete item',
      danger: true,
      action: async () => {
        setData(await deliverableApi.removeItem(subfolderId, month, item.id));
      },
      successTitle: 'Item deleted'
    });

  const resetStages = (item: DeliverableItem) =>
    confirm({
      title: `Reset ${item.title} to the default stages?`,
      message: `It gets a fresh copy of the default stages. If it is on a stage the default doesn't have, it moves to the stage before.`,
      confirmLabel: 'Reset stages',
      action: async () => {
        setData(await deliverableApi.resetItemStages(subfolderId, month, item.id));
      },
      successTitle: 'Stages reset'
    });

  const removeType = (type: string, count: number) =>
    confirm({
      title: `Remove all ${type}?`,
      message: `${count} ${count === 1 ? 'item' : 'items'} and their progress for ${month} are deleted, and the team is notified.`,
      confirmLabel: 'Remove type',
      danger: true,
      action: async () => {
        setData(await deliverableApi.removeType(subfolderId, month, type));
      },
      successTitle: 'Type removed'
    });

  const groups = useMemo(() => {
    const map = new Map<string, DeliverableItem[]>();
    data?.items.forEach((i) => map.set(i.type, [...(map.get(i.type) ?? []), i]));
    return [...map.entries()];
  }, [data]);

  const donePct = data && data.total ? Math.round((100 * data.done) / data.total) : 0;

  return (
    <div className="space-y-5">
      <div>
        <h2 className="flex items-center gap-1.5 text-[20px] font-extrabold leading-tight text-[var(--tm-ink)]">
          Deliverables
          <InfoTip topic="sub-deliverables">The things this subfolder must produce each month, like reels or posts. Each one moves through stages until it is done.</InfoTip>
        </h2>
        <p data-hint className="mt-1 text-[13px] text-[var(--tm-ink-muted)]">Track each deliverable through its stages. Tap the next-step button to move it forward.</p>
      </div>
      {/* Top row: month and the buttons that add or set items (left), progress of every type (right). Stacked on tablet and phone. */}
      <div className={`grid items-stretch gap-5 ${data && data.total > 0 ? 'lg:grid-cols-[2fr_3fr]' : ''}`}>
        <ComposerCard className="h-full">
          <div className="w-full sm:w-56 lg:w-full">
            <Input label="Month" type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
          </div>
          {data?.can_set_counts && (
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => setSetting(true)} leftIcon={<SlidersHorizontal className="h-4 w-4" />}>
                Set counts
              </Button>
              <Button onClick={() => setAdding('')} leftIcon={<Plus className="h-4 w-4" />}>
                Add items
              </Button>
            </div>
          )}
        </ComposerCard>
        {data && data.total > 0 && (
            <Card className="h-full">
              <CardContent className="flex h-full flex-col justify-center space-y-3 pt-6">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="text-base font-extrabold text-[var(--tm-ink)]">
                    All types · {data.done} done / {data.remaining} remaining
                  </p>
                  <span className="text-2xl font-black tabular-nums text-[var(--tm-ink)]">{donePct}%</span>
                </div>
                <ProgressBar value={donePct} tone={data.remaining === 0 ? 'ok' : 'primary'} height={12} />
                <p className="text-[12px] text-[var(--tm-ink-muted)]">An item is done once it is posted.</p>
              </CardContent>
            </Card>
        )}
      </div>

      {error && <div className="tm-error px-4 py-3 text-xs font-semibold">{error}</div>}

      {!data ? (
        error ? null : <ItemCardSkeletons count={3} />
      ) : data.total === 0 ? (
        <EmptyState
          icon={<Layers className="h-6 w-6 text-[var(--tm-primary-dark)]" />}
          title="No deliverables this month"
          description={
            data.can_set_counts
              ? 'Set how many of each type (for example 12 Reels, 8 Creatives) to start tracking them.'
              : 'A member of this subfolder sets the monthly counts.'
          }
          actionLabel={data.can_set_counts ? 'Set counts' : undefined}
          onAction={data.can_set_counts ? () => setSetting(true) : undefined}
        />
      ) : (
        <FadeIn className="space-y-5">

          {groups.map(([type, items]) => (
            <TypeSection
              key={type}
              type={type}
              items={items}
              summary={data.types.find((t) => t.type === type)}
              data={data}
              busyId={busyId}
              onAdd={() => setAdding(type)}
              onRemoveType={() => removeType(type, items.length)}
              onMove={move}
              onDelete={removeItem}
              onEditStages={(item) => setEditingStages({ kind: 'item', item })}
              onResetStages={resetStages}
            />
          ))}
        </FadeIn>
      )}


      {data && <StagesModal target={editingStages} onClose={() => setEditingStages(null)} subfolderId={subfolderId} month={month} onSaved={setData} />}
      {data && <CountsModal isOpen={setting} onClose={() => setSetting(false)} subfolderId={subfolderId} month={month} data={data} onSaved={setData} />}
      {data && (
        <AddItemsModal
          type={adding}
          onClose={() => setAdding(null)}
          subfolderId={subfolderId}
          month={month}
          existingTypes={data.types.map((t) => t.type)}
          items={data.items}
          onRemove={removeItem}
          onSaved={setData}
        />
      )}
    </div>
  );
};

/** One type (Creatives, Reels...) as a dropdown: the header shows the counts and progress, Add more and Remove type stay in it; the items open below. Starts collapsed. */
const TypeSection: React.FC<{
  type: string;
  items: DeliverableItem[];
  summary: Deliverables['types'][number] | undefined;
  data: Deliverables;
  busyId: string | null;
  onAdd: () => void;
  onRemoveType: () => void;
  onMove: (itemId: string, stage: Stage) => void;
  onDelete: (item: DeliverableItem) => void;
  onEditStages: (item: DeliverableItem) => void;
  onResetStages: (item: DeliverableItem) => void;
}> = ({ type, items, summary, data, busyId, onAdd, onRemoveType, onMove, onDelete, onEditStages, onResetStages }) => {
  const { reduced } = useMotionPrefs();
  const [open, setOpen] = useState(false);
  const done = summary?.done ?? 0;
  const total = summary?.total ?? items.length;
  const remaining = summary?.remaining ?? items.length;
  const panel = `deliverable-type-${type.replace(/\W+/g, '-')}`;
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <button
            type="button"
            id={`${panel}-head`}
            aria-expanded={open}
            aria-controls={panel}
            onClick={() => setOpen((o) => !o)}
            className="min-w-0 flex-1 basis-64 rounded-[var(--tm-radius-sm)] text-left outline-none focus-visible:ring-2 focus-visible:ring-[var(--tm-primary)]"
          >
            <span className="flex items-center gap-3">
              <span className="min-w-0 flex-1 text-base font-extrabold text-[var(--tm-ink)]">
                {type}{' '}
                <span className="font-semibold text-[var(--tm-ink-muted)]">
                  · {done} done / {remaining} remaining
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
              <span className="flex-1">
                <ProgressBar value={Math.round((100 * done) / Math.max(total, 1))} tone={remaining === 0 ? 'ok' : 'primary'} height={8} />
              </span>
              <span className="w-24 text-right text-[12px] font-semibold tabular-nums text-[var(--tm-ink-soft)]">
                {done} of {total} done
              </span>
            </span>
          </button>
          {data.can_set_counts && (
            <div className="flex flex-wrap gap-2">
              {data.can_set_counts && (
                <Button variant="outline" size="sm" onClick={onAdd} leftIcon={<Plus className="h-4 w-4" />}>
                  Add more
                </Button>
              )}
              {data.can_set_counts && items.every((x) => x.can_delete) && (
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Remove all ${type}`}
                  onClick={onRemoveType}
                  leftIcon={<Trash2 className="h-4 w-4 text-[var(--tm-danger)]" />}
                >
                  <span className="text-[var(--tm-danger)]">Remove type</span>
                </Button>
              )}
            </div>
          )}
        </div>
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
                label={`${type} deliverables`}
                items={items}
                getKey={(i) => i.id}
                render={(i) => (
                  <DeliverableCard
                    item={i}
                    data={data}
                    busy={busyId === i.id}
                    onMove={(stage) => onMove(i.id, stage)}
                    onDelete={() => onDelete(i)}
                    onEditStages={() => onEditStages(i)}
                    onReset={() => onResetStages(i)}
                  />
                )}
              />
            </CardContent>
          </motion.div>
        )}
      </AnimatePresence>
    </Card>
  );
};

/** A completed card glows in the theme accent. */
const DONE_GLOW =
  'border-[color-mix(in_srgb,var(--tm-accent)_60%,transparent)] shadow-[0_0_0_1px_color-mix(in_srgb,var(--tm-accent)_45%,transparent),0_14px_36px_-10px_color-mix(in_srgb,var(--tm-accent)_75%,transparent)]';

/**
 * One deliverable as a numbered card on the timeline, and its own dropdown. Collapsed it shows the number, the name, a status pill
 * (Not started, In progress, Done), one line ("2 of 3 stages done · Next: Posting"), a thin progress bar and a chevron. Opened it
 * shows the single stage tracker (the dots set the stage), "Now: … · Next: …", the button that completes the current stage, who
 * changed it last and, for heads and admins, Edit stages and delete. Every card starts collapsed; several can be open at once.
 */
const DeliverableCard: React.FC<{
  item: DeliverableItem;
  data: Deliverables;
  busy: boolean;
  onMove: (stage: Stage) => void;
  onDelete: () => void;
  onEditStages: () => void;
  onReset: () => void;
}> = ({ item: i, data, busy, onMove, onDelete, onEditStages, onReset }) => {
  const { reduced } = useMotionPrefs();
  const [open, setOpen] = useState(false);
  // The item's own stages (its own copy; older items still follow the default), each with its own finish line.
  const own = i.stages?.length ? i.stages : data.stages.map((key) => ({ key, label: data.stage_labels[key] ?? key }));
  const stageKeys = own.map((s) => s.key);
  const labels: Record<Stage, string> = Object.fromEntries(own.map((s) => [s.key, s.label]));
  const total = stageKeys.length;
  const last = total - 1;
  const current = stageKeys.indexOf(i.stage);
  const finished = current === last;
  const name = (k: Stage | undefined) => (k ? (labels[k] ?? k) : '');
  const nowLabel = name(i.stage);
  const next = finished ? undefined : stageKeys[current + 1];
  const doneCount = finished ? total : Math.max(current, 0);
  const pct = last > 0 ? Math.round((100 * current) / last) : 0;
  const status = finished ? 'Done' : current > 0 ? 'In progress' : 'Not started';
  const summary = `${doneCount} of ${total} stages done${next ? ` · Next: ${name(next)}` : ''}`;
  const pin = finished ? 'bg-[var(--tm-success)]' : current > 0 ? 'bg-[var(--tm-primary)]' : 'bg-[var(--tm-ink-muted)]';
  const panel = `deliverable-${i.id}`;
  return (
    <motion.article
      data-done={finished || undefined}
      whileHover={reduced ? undefined : { y: -4 }}
      transition={{ type: 'spring', stiffness: 420, damping: 28 }}
      className={`relative rounded-[var(--tm-radius-md)] border bg-[var(--tm-card)] px-5 pb-4 pt-7 transition-shadow duration-300 ${
        finished ? DONE_GLOW : 'border-[var(--tm-border)] shadow-soft-xs hover:shadow-soft'
      }`}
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
            <span className="block truncate text-[15px] font-semibold text-[var(--tm-ink)]">{i.title}</span>
            <span
              className={`mt-1 inline-block rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                finished
                  ? 'bg-[var(--tm-success-bg)] text-[var(--tm-success)]'
                  : current > 0
                    ? 'bg-[var(--tm-primary-soft)] text-[var(--tm-primary-dark)]'
                    : 'bg-[var(--tm-bg-sunken)] text-[var(--tm-ink-soft)]'
              }`}
            >
              {status}
            </span>
            {i.custom_stages && (
              <span className="ml-1.5 mt-1 inline-block rounded-full border border-[var(--tm-border)] px-2 py-0.5 text-[10.5px] font-bold text-[var(--tm-ink-muted)]">Custom stages</span>
            )}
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
        <span className="mt-2 block text-[12.5px] text-[var(--tm-ink-soft)]">{summary}</span>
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
                  'All stages done'
                ) : (
                  <>
                    Now: <span className="text-[var(--tm-primary-dark)]">{nowLabel}</span>
                    {next && <span className="font-medium text-[var(--tm-ink-soft)]"> · Next: {name(next)}</span>}
                  </>
                )}
              </p>

              <StageStepper stages={stageKeys} stage={i.stage} labels={labels} onPick={data.can_set_stage ? onMove : undefined} disabled={busy} />

              {data.can_set_stage && (
                <div className="flex flex-wrap items-center gap-3">
                  {finished ? (
                    <>
                      <span className="inline-flex items-center gap-1.5 text-[13px] font-bold text-[var(--tm-success)]">
                        <Check className="h-4 w-4" strokeWidth={3} /> All stages done
                      </span>
                      {current > 0 && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => onMove(stageKeys[current - 1])}
                          className="text-[12.5px] font-semibold text-[var(--tm-primary-dark)] underline-offset-2 hover:underline disabled:opacity-50"
                        >
                          Undo last stage
                        </button>
                      )}
                    </>
                  ) : (
                    next && (
                      <Button size="sm" disabled={busy} onClick={() => onMove(next)}>
                        Mark {nowLabel} done →
                      </Button>
                    )
                  )}
                </div>
              )}

              <div>
                {i.updated_by ? (
                  <AuthorStamp person={i.updated_by} date={i.updated_at} />
                ) : (
                  <span className="text-[12px] text-[var(--tm-ink-muted)]">{formatDate(i.updated_at, 'MMM d, h:mm a')}</span>
                )}
              </div>

              {(data.can_edit_stages || i.can_delete) && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--tm-border)] pt-3">
                  {data.can_edit_stages ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <Button variant="outline" size="sm" aria-label={`Edit stages of ${i.title}`} onClick={onEditStages} leftIcon={<ListOrdered className="h-4 w-4" />}>
                        Edit stages
                      </Button>
                      {i.custom_stages && (
                        <Button variant="ghost" size="sm" onClick={onReset}>
                          Reset to default stages
                        </Button>
                      )}
                    </div>
                  ) : (
                    <span />
                  )}
                  {i.can_delete && (
                    <Button variant="ghost" size="sm" aria-label={`Delete ${i.title}`} onClick={onDelete}>
                      <Trash2 className="h-4 w-4 text-[var(--tm-danger)]" />
                    </Button>
                  )}
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.article>
  );
};

/** Heads and admins: add more items to a type, or start a new one. Numbering carries on from the highest. */
const AddItemsModal: React.FC<{
  type: string | null;
  onClose: () => void;
  subfolderId: string;
  month: string;
  existingTypes: string[];
  /** Everything already tracked this month, listed in the panel so it can be deleted from there. */
  items: DeliverableItem[];
  onRemove: (item: DeliverableItem) => Promise<boolean>;
  onSaved: (d: Deliverables) => void;
}> = ({ type, onClose, subfolderId, month, existingTypes, items, onRemove, onSaved }) => {
  const confirm = useConfirm();
  const { reduced } = useMotionPrefs();
  const [name, setName] = useState('');
  const [count, setCount] = useState('1');
  const [error, setError] = useState<string | null>(null);
  const isOpen = type !== null;
  // "Add more" to one type lists that type; "Add items" lists everything.
  const listed = type ? items.filter((i) => i.type === type) : items;

  useEffect(() => {
    if (type === null) return;
    setName(type);
    setCount('1');
    setError(null);
  }, [type]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const label = name.trim();
    const n = Number(count);
    if (!label) return setError('Give the type a name.');
    if (!Number.isInteger(n) || n < 1 || n > 200) return setError('Enter a whole number from 1 to 200.');
    setError(null);

    const ok = await confirm({
      title: `Add ${n} ${label}?`,
      message: `They are numbered after the existing ones, start in Writing, and the team is notified.`,
      confirmLabel: 'Add items',
      action: async () => {
        onSaved(await deliverableApi.addItems(subfolderId, month, label, n));
      },
      successTitle: 'Items added'
    });
    if (ok) onClose();
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={`Add deliverables for ${month}`} maxWidth="md">
      <form noValidate onSubmit={submit} className="space-y-4">
        {error && <div className="tm-error px-4 py-3 text-xs font-semibold">{error}</div>}
        <div className="grid grid-cols-[1fr_110px] gap-3">
          <Input
            label="Type"
            placeholder="e.g. Reels"
            list="deliverable-types"
            value={name}
            maxLength={40}
            readOnly={!!type}
            onChange={(e) => setName(e.target.value)}
          />
          <Input label="How many" type="number" min={1} max={200} value={count} onChange={(e) => setCount(e.target.value)} />
        </div>
        <datalist id="deliverable-types">
          {existingTypes.map((t) => (
            <option key={t} value={t} />
          ))}
        </datalist>

        <section aria-label="Existing items">
          <h3 className="mb-2 flex items-center gap-2 text-[13px] font-extrabold text-[var(--tm-ink)]">
            Existing items
            <span className="rounded-full bg-[var(--tm-bg-sunken)] px-2 py-0.5 text-[11px] font-bold tabular-nums text-[var(--tm-ink-soft)]">{listed.length}</span>
          </h3>
          {listed.length === 0 ? (
            <p className="rounded-[var(--tm-radius-md)] bg-[var(--tm-card-muted)] px-4 py-3 text-[12.5px] text-[var(--tm-ink-muted)]">Nothing here yet for {month}.</p>
          ) : (
            <ul className="max-h-60 overflow-y-auto rounded-[var(--tm-radius-md)] bg-[var(--tm-card-muted)] p-1.5">
              <AnimatePresence initial={false}>
                {listed.map((i) => (
                  <motion.li
                    key={i.id}
                    layout={!reduced}
                    exit={reduced ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, height: 0, transition: { duration: 0.22, ease: [0.16, 1, 0.3, 1] } }}
                    className="overflow-hidden"
                  >
                    <div className="flex items-center gap-3 rounded-[var(--tm-radius-sm)] px-3 py-2 hover:bg-[var(--tm-card)]">
                      <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-[var(--tm-ink)]">{i.title}</span>
                      <span
                        className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                          i.stage === i.stages?.[i.stages.length - 1]?.key ? 'bg-[var(--tm-success-bg)] text-[var(--tm-success)]' : 'bg-[var(--tm-bg-sunken)] text-[var(--tm-ink-soft)]'
                        }`}
                      >
                        {i.stages?.find((s) => s.key === i.stage)?.label ?? i.stage}
                      </span>
                      {i.can_delete && (
                        <button
                          type="button"
                          aria-label={`Delete ${i.title}`}
                          onClick={() => onRemove(i)}
                          className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[var(--tm-danger)] transition-colors hover:bg-[var(--tm-danger-bg)]"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </motion.li>
                ))}
              </AnimatePresence>
            </ul>
          )}
        </section>

        <div className="flex justify-end gap-3 border-t border-[var(--tm-border)] pt-5">
          <Button variant="outline" type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit">Add items</Button>
        </div>
      </form>
    </Modal>
  );
};

interface Row {
  type: string;
  count: string;
  existing: boolean;
}

/** Heads and admins: how many of each type for the month. Raising a count adds the next numbers. */
const CountsModal: React.FC<{
  isOpen: boolean;
  onClose: () => void;
  subfolderId: string;
  month: string;
  data: Deliverables;
  onSaved: (d: Deliverables) => void;
}> = ({ isOpen, onClose, subfolderId, month, data, onSaved }) => {
  const confirm = useConfirm();
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    setRows(
      data.types.length
        ? data.types.map((t) => ({ type: t.type, count: String(t.total), existing: true }))
        : [
            { type: 'Reels', count: '', existing: false },
            { type: 'Creatives', count: '', existing: false }
          ]
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const update = (idx: number, patch: Partial<Row>) => setRows((r) => r.map((x, i) => (i === idx ? { ...x, ...patch } : x)));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const counts: Record<string, number> = {};
    for (const r of rows) {
      const name = r.type.trim();
      if (!name && r.count === '') continue;
      if (!name) return setError('Every row needs a type name.');
      const n = Number(r.count);
      if (r.count === '' || !Number.isInteger(n) || n < 0 || n > 200) return setError(`“${name}”: enter a whole number from 0 to 200.`);
      if (Object.keys(counts).some((k) => k.toLowerCase() === name.toLowerCase())) return setError(`“${name}” is listed twice.`);
      counts[name] = n;
    }
    if (Object.keys(counts).length === 0) return setError('Add at least one type.');
    setError(null);

    const ok = await confirm({
      title: `Save ${month} counts?`,
      message: `${Object.entries(counts).map(([t, n]) => `${n} ${t}`).join(', ')}. Items are numbered automatically and the team is notified.`,
      confirmLabel: 'Save counts',
      action: async () => {
        onSaved(await deliverableApi.setCounts(subfolderId, month, counts));
      },
      successTitle: 'Counts saved'
    });
    if (ok) onClose();
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={`Deliverables for ${month}`} maxWidth="lg">
      <form noValidate onSubmit={submit} className="space-y-4">
        {error && <div className="tm-error px-4 py-3 text-xs font-semibold">{error}</div>}
        <p className="text-[12.5px] text-[var(--tm-ink-muted)]">
          Lowering a count removes the highest numbers, but only ones still in Writing. To delete a single item or a whole type, use the bin
          icons on the tracker.
        </p>
        <div className="space-y-2.5">
          {rows.map((r, idx) => (
            <div key={idx} className="grid grid-cols-[1fr_110px_auto] items-center gap-2.5">
              <Input
                placeholder="Type, e.g. Reels"
                value={r.type}
                readOnly={r.existing}
                maxLength={40}
                onChange={(e) => update(idx, { type: e.target.value })}
              />
              <Input
                type="number"
                min={0}
                max={200}
                placeholder="Count"
                value={r.count}
                onChange={(e) => update(idx, { count: e.target.value })}
              />
              {r.existing ? (
                <span className="w-8" />
              ) : (
                <button
                  type="button"
                  aria-label="Remove row"
                  onClick={() => setRows((x) => x.filter((_, i) => i !== idx))}
                  className="text-[var(--tm-ink-muted)] hover:text-[var(--tm-danger)]"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          ))}
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setRows((r) => [...r, { type: '', count: '', existing: false }])}
          leftIcon={<Plus className="h-4 w-4" />}
        >
          Add type
        </Button>
        <div className="flex justify-end gap-3 border-t border-[var(--tm-border)] pt-5">
          <Button variant="outline" type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit">Save counts</Button>
        </div>
      </form>
    </Modal>
  );
};
