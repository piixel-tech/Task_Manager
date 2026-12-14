import React, { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { FolderTree, Layers, ShieldQuestion } from 'lucide-react';
import { EmptyState } from '../../../components/ui/EmptyState';
import { FilterBar, FilterDate } from '../../../components/ui/FilterBar';
import { PageHeader } from '../../../components/ui/PageHeader';
import { PillTabs } from '../../../components/ui/PillTabs';
import { SkeletonGrid } from '../../../components/ui/Skeleton';
import { clientWorkApi, type ClientSubfolderDetail } from '../../../services/http/clientWorkApi';
import { currentMonth } from '../../../services/http/deliverableApi';
import { portalApi } from '../../../services/http/portalApi';
import { ChangesBox } from '../../activity/components/ChangesBox';
import { ApprovalsView } from '../components/ApprovalsView';
import { DeliverablesView } from '../components/DeliverablesView';
import { BookWith } from '../components/BookWith';
import { People } from '../components/People';
import { WorkView } from '../components/WorkView';
import { shortDay } from '../format';
import { useClientData } from '../useClientData';

const TABS = ['work', 'approvals', 'deliverables', 'changes'] as const;
type Tab = (typeof TABS)[number];

const Problem: React.FC<{ error: string | null }> = ({ error }) =>
  error ? <div className="tm-error px-4 py-3 text-xs font-semibold">{error}</div> : <SkeletonGrid count={2} />;

const WorkTab: React.FC<{ sub: ClientSubfolderDetail }> = ({ sub }) => {
  const { data, error } = useClientData(sub.project.id, () => clientWorkApi.tasks(sub.project.id));
  return data ? <WorkView tasks={data.filter((t) => t.subfolder.id === sub.id)} /> : <Problem error={error} />;
};

/** The same board as the Approvals page, for this subfolder: one card per piece of work, answered right here. */
const ApprovalsTab: React.FC<{ sub: ClientSubfolderDetail; onAnswered: () => void }> = ({ sub, onAnswered }) => {
  const [params] = useSearchParams();
  return sub.approvals.length === 0 ? (
    <EmptyState icon={<ShieldQuestion className="h-6 w-6" />} title="No approvals here" description="When the team asks you to approve something for this part of the project, it shows up here." />
  ) : (
    <ApprovalsView items={sub.approvals} focusId={params.get('item') ?? undefined} onAnswered={onAnswered} />
  );
};

const EVER = '1970-01-01T00:00:00Z';
/** The visit before this one, asked once per session: opening another folder must not clear the "New" marks of the first. */
let before: Promise<string> | null = null;
const lastVisit = () => (before ??= portalApi.deliverablesSeen().then((r) => r.previous ?? EVER, () => EVER));

const DeliverablesTab: React.FC<{ sub: ClientSubfolderDetail }> = ({ sub }) => {
  const [params] = useSearchParams();
  const [month, setMonth] = useState(params.get('month') || currentMonth());
  const [since, setSince] = useState<string | undefined>(undefined); // undefined: not known yet
  useEffect(() => {
    void lastVisit().then(setSince);
  }, []);
  const { data, error } = useClientData(`${sub.id}:${month}:${since ?? ''}`, () => (since === undefined ? new Promise<never>(() => {}) : portalApi.deliverables(month, since)));
  const mine = data?.find((g) => g.subfolder.id === sub.id);
  return (
    <div className="space-y-6">
      <FilterBar>
        <FilterDate label="Month" type="month" value={month} active={month !== currentMonth()} onChange={(v) => v && setMonth(v)} />
      </FilterBar>
      {!data ? (
        <Problem error={error} />
      ) : !mine ? (
        <EmptyState icon={<Layers className="h-6 w-6" />} title="Nothing planned for this month" description="Pick another month, or check back when the team has set this month's work." />
      ) : (
        <DeliverablesView title={sub.name} data={mine.deliverables} highlight={params.get('item') ?? undefined} />
      )}
    </div>
  );
};

/** One part of the project, read-only. */
export const ClientSubfolderPage: React.FC = () => {
  const { id = '' } = useParams();
  const [params, setParams] = useSearchParams();
  // Requirements live on the project's folder, not in a subfolder: an older link lands there.
  const asked = (params.get('tab') === 'requirements' ? 'work' : params.get('tab')) as Tab;
  const tab: Tab = TABS.includes(asked) ? asked : 'work';
  const { data: sub, error, reload } = useClientData(id, () => clientWorkApi.subfolder(id));

  if (!sub) {
    return (
      <>
        <PageHeader title="Subfolder" backTo="/client/projects" />
        {error ? <EmptyState icon={<FolderTree className="h-6 w-6" />} title="This subfolder is not available" description={error} /> : <SkeletonGrid count={2} />}
      </>
    );
  }

  const { counts } = sub;
  return (
    <>
      <PageHeader
        title={sub.name}
        backTo={`/client/projects/${sub.project.id}`}
        description={`${sub.project.name} · ${counts.progress}% completed${sub.next_deadline ? ` · Next deadline ${shortDay(sub.next_deadline)}` : ''}`}
        actions={
          sub.heads.length > 0 ? (
            <span className="flex flex-wrap items-center gap-3">
              <span className="flex items-center gap-2 text-[12px] font-bold text-[var(--tm-ink-muted)]">
                Head
                <People people={sub.heads} />
              </span>
              <BookWith ids={sub.heads.map((h) => h.id)} />
            </span>
          ) : undefined
        }
      />
      <PillTabs
        activeTab={tab}
        onChange={(t) => setParams({ tab: t }, { replace: true })}
        tabs={[
          { id: 'work', label: 'Work', count: counts.pending + counts.in_progress + counts.completed },
          { id: 'approvals', label: 'Approvals', count: sub.waiting_approvals },
          { id: 'deliverables', label: 'Deliverables' },
          { id: 'changes', label: 'Mid-way changes' }
        ]}
      />
      {tab === 'work' && <WorkTab sub={sub} />}
      {tab === 'approvals' && <ApprovalsTab sub={sub} onAnswered={reload} />}
      {tab === 'deliverables' && <DeliverablesTab sub={sub} />}
      {tab === 'changes' && <ChangesBox client key={sub.id} subfolderId={sub.id} projectId={sub.project.id} />}
    </>
  );
};
