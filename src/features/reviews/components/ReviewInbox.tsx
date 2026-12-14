import React, { useEffect, useMemo, useState } from 'react';
import { CheckCheck, ChevronDown, ClipboardCheck, Hourglass, RotateCcw, ThumbsUp, Trash2 } from 'lucide-react';
import { StatCard } from '../../../components/ui/StatCard';
import { Button } from '../../../components/ui/Button';
import { Card } from '../../../components/ui/Card';
import { FilterPill } from '../../../components/ui/FilterBar';
import { PillTabs } from '../../../components/ui/PillTabs';
import type { Review } from '../../../services/http/reviewApi';
import { FilterChips } from '../../tasks/components/TaskFilters';
import { ReviewCard } from './ReviewCard';
import { groupPending, toReviewStats } from '../reviewData';

type Quick = '' | 'waiting' | 'late' | 'resub';

const QUICK_LABEL: Record<Exclude<Quick, ''>, string> = { waiting: 'Waiting on you', late: 'Waiting 2+ days', resub: 'Resubmissions' };

/** "Waiting 2+ days · 3": a dot, the name, a thin line and a chevron that folds the group. */
export const GroupHeader: React.FC<{ label: string; count: number; dot: string; folded: boolean; onToggle: () => void }> = ({ label, count, dot, folded, onToggle }) => (
  <button type="button" aria-expanded={!folded} onClick={onToggle} className="flex w-full items-center gap-2 px-1 py-1 text-left">
    <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: dot }} />
    <span className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[var(--tm-ink-muted)]">
      {label} <span className="tabular-nums">· {count}</span>
    </span>
    <span className="h-px flex-1 bg-[var(--tm-border)]" />
    <ChevronDown className={`h-4 w-4 shrink-0 text-[var(--tm-ink-muted)] transition-transform ${folded ? '-rotate-90' : ''}`} />
  </button>
);

interface Props {
  reviews: Review[];
  /** What the filter beside Person narrows by: the project (the team) or the subfolder (a client sees one project). */
  scope?: 'project' | 'subfolder';
  onOpen: (r: Review) => void;
  /** Called after an action on a card, so the list reloads. */
  onDone: () => void;
  /** Take one off my list (not offered when there is no such thing). */
  onRemove?: (r: Review) => void;
  /** "Clear all" on the Decided tab (not offered when absent). */
  onClear?: () => void;
  /** "Approve selected" and the checkboxes (not offered when absent). */
  onApproveSelected?: (ids: string[]) => void | Promise<void>;
  /** Replaces the Approve / Reject buttons of a card that can be decided (a client answers through a different route). */
  renderActions?: (r: Review) => React.ReactNode;
  /** A link (a notification) points at one item: show the tab it is on and bring it into view. */
  focusId?: string;
}

/** The work waiting on me, and what I already decided: stats, Pending / Decided, filters, groups and the cards. Shared by every role. */
export const ReviewInbox: React.FC<Props> = ({ reviews, scope = 'project', onOpen, onDone, onRemove, onClear, onApproveSelected, renderActions, focusId }) => {
  const [tab, setTab] = useState<'pending' | 'decided'>('pending');
  const [quick, setQuick] = useState<Quick>('');
  const [person, setPerson] = useState('');
  const [project, setProject] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [folded, setFolded] = useState<Set<string>>(new Set());
  useEffect(() => setPicked(new Set()), [reviews]); // a reload clears the selection
  useEffect(() => {
    const asked = focusId ? reviews.find((r) => r.id === focusId) : undefined;
    if (!asked) return;
    setTab(asked.decision === 'pending' ? 'pending' : 'decided');
    setQuick('');
    setPerson('');
    setProject('');
    requestAnimationFrame(() => document.getElementById(`review-${asked.id}`)?.scrollIntoView({ block: 'center' }));
  }, [focusId, reviews.length]); // eslint-disable-line react-hooks/exhaustive-deps


  const pendingAll = useMemo(() => reviews.filter((r) => r.decision === 'pending'), [reviews]);
  const stats = useMemo(() => toReviewStats(reviews), [reviews]);
  const persons = useMemo(() => [...new Map(reviews.filter((r) => r.submitted_by).map((r) => [r.submitted_by!.id, r.submitted_by!.name])).entries()].map(([value, label]) => ({ value, label })), [reviews]);
  const placeOf = (r: Review) => (scope === 'subfolder' ? r.subfolder_name : (r.project_id ?? r.project_name));
  const projects = useMemo(() => [...new Map(reviews.map((r) => [placeOf(r), scope === 'subfolder' ? r.subfolder_name : r.project_name])).entries()].map(([value, label]) => ({ value, label })), [reviews, scope]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = useMemo(() => {
    const base = tab === 'pending' ? pendingAll : reviews.filter((r) => r.decision !== 'pending').sort((a, b) => (b.decided_at ?? '').localeCompare(a.decided_at ?? ''));
    return base.filter((r) => {
      if (quick === 'waiting' && !r.can_decide) return false;
      if (quick === 'late' && !groupPending([r]).late.length) return false;
      if (quick === 'resub' && r.round <= 1) return false;
      if (person && r.submitted_by?.id !== person) return false;
      if (project && placeOf(r) !== project) return false;
      return true;
    });
  }, [tab, pendingAll, reviews, quick, person, project]);
  const toggle = (set: Set<string>, id: string) => {
    const next = new Set(set);
    if (!next.delete(id)) next.add(id);
    return next;
  };
  const decidable = shown.filter((r) => r.can_decide && r.decision === 'pending');
  const chips = [
    quick && { key: 'quick', label: QUICK_LABEL[quick], onRemove: () => setQuick('') },
    person && { key: 'person', label: persons.find((p) => p.value === person)?.label ?? person, onRemove: () => setPerson('') },
    project && { key: 'project', label: projects.find((p) => p.value === project)?.label ?? project, onRemove: () => setProject('') }
  ].filter(Boolean) as { key: string; label: string; onRemove: () => void }[];
    const groups = tab === 'pending' ? groupPending(shown) : null;
    const section = (id: string, label: string, dot: string, list: Review[]) =>
      list.length === 0 ? null : (
        <div key={id} className="space-y-2.5">
          <GroupHeader label={label} count={list.length} dot={dot} folded={folded.has(id)} onToggle={() => setFolded((f) => toggle(f, id))} />
          {!folded.has(id) &&
            list.map((r) => (
              <ReviewCard
                key={r.id}
                review={r}
                selectable={!!onApproveSelected && r.can_decide && r.decision === 'pending'}
                checked={picked.has(r.id)}
                onCheck={() => setPicked((p) => toggle(p, r.id))}
                onOpen={() => onOpen(r)}
                onDone={onDone} actions={renderActions}
                onRemove={onRemove ? () => onRemove(r) : undefined}
              />
            ))}
        </div>
      );
    return (
      <>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-2 md:grid-cols-4 xl:grid-cols-4 max-sm:gap-2.5">
          <StatCard label="Waiting on you" value={stats.waiting} icon={<ClipboardCheck className="h-5 w-5" />} tone="warn" hint="You can decide these now" onClick={() => { setTab('pending'); setQuick('waiting'); }} />
          <StatCard
            label="Waiting 2+ days"
            value={stats.late}
            icon={<Hourglass className="h-5 w-5" />}
            tone="bad"
            hint="Submitted two or more days ago"
            className={stats.late > 0 ? 'bg-[var(--tm-danger-bg)]!' : ''}
            valueClassName={stats.late > 0 ? 'text-[var(--tm-danger)]' : undefined}
            onClick={() => { setTab('pending'); setQuick('late'); }}
          />
          <StatCard label="Resubmissions" value={stats.resubmissions} icon={<RotateCcw className="h-5 w-5" />} tone="neutral" hint="Round 2 or later" onClick={() => { setTab('pending'); setQuick('resub'); }} />
          <StatCard label="Decided this week" value={stats.decidedWeek} icon={<CheckCheck className="h-5 w-5" />} tone="ok" hint="Approved or sent back" onClick={() => { setQuick(''); setTab('decided'); }} />
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <PillTabs
            activeTab={tab}
            onChange={(t) => setTab(t as 'pending' | 'decided')}
            tabs={[
              { id: 'pending', label: 'Pending', count: pendingAll.length },
              { id: 'decided', label: 'Decided' }
            ]}
            showZero
          />
          <FilterPill label="Person" value={person} onChange={setPerson} options={[{ value: '', label: 'Everyone' }, ...persons]} />
          <FilterPill label={scope === 'subfolder' ? 'Subfolder' : 'Project'} value={project} onChange={setProject} options={[{ value: '', label: scope === 'subfolder' ? 'All subfolders' : 'All projects' }, ...projects]} />
          {tab === 'decided' && onClear && reviews.some((r) => r.decision !== 'pending') && (
            <Button size="sm" variant="ghost" className="ml-auto" onClick={onClear} leftIcon={<Trash2 className="h-4 w-4" />}>
              Clear all
            </Button>
          )}
        </div>
        <FilterChips chips={chips} />

        {tab === 'pending' && onApproveSelected && decidable.length > 0 && (
          <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-[var(--tm-card-muted)] px-4 py-2.5">
            <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] font-semibold text-[var(--tm-ink)]">
              <input
                type="checkbox"
                checked={picked.size > 0 && picked.size === decidable.length}
                onChange={(e) => setPicked(e.target.checked ? new Set(decidable.map((r) => r.id)) : new Set())}
                className="h-4 w-4"
              />
              Select all
            </label>
            <span className="text-[12.5px] text-[var(--tm-ink-muted)]">{picked.size} selected</span>
            <Button size="sm" className="ml-auto" disabled={picked.size === 0} onClick={() => void onApproveSelected?.([...picked])} leftIcon={<ThumbsUp className="h-4 w-4" />}>
              Approve selected
            </Button>
          </div>
        )}

        {shown.length === 0 ? (
          <Card className="flex flex-col items-center px-6 py-14 text-center">
            <span className="grid h-14 w-14 place-items-center rounded-full bg-[var(--tm-primary-soft)] text-[var(--tm-primary-dark)]">
              <ClipboardCheck className="h-6 w-6" strokeWidth={1.75} />
            </span>
            <p className="mt-4 text-[16px] font-bold text-[var(--tm-ink)]">{tab === 'pending' ? "You're all caught up" : 'No decisions yet'}</p>
            <p className="mt-1 max-w-sm text-[13px] text-[var(--tm-ink-muted)]">
              {tab === 'pending' ? 'When someone submits work to you, it shows up here.' : 'Approved and sent-back reviews appear here.'}
            </p>
          </Card>
        ) : groups ? (
          <div className="space-y-5">
            {section('late', 'Waiting 2+ days', 'var(--tp-red)', groups.late)}
            {section('new', 'New', 'var(--tm-accent)', groups.fresh)}
          </div>
        ) : (
          <div className="space-y-2.5">
            {shown.map((r) => (
              <ReviewCard key={r.id} review={r} selectable={false} checked={false} onCheck={() => undefined} onOpen={() => onOpen(r)} onDone={onDone} actions={renderActions} onRemove={onRemove ? () => onRemove(r) : undefined} />
            ))}
          </div>
        )}
      </>
    );
};
