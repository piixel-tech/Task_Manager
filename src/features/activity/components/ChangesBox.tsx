import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { MessageSquareDiff } from 'lucide-react';
import { EmptyState } from '../../../components/ui/EmptyState';
import { FilterBar } from '../../../components/ui/FilterBar';
import { ComposerCard, ItemCardSkeletons } from '../../../components/ui/ItemCard';
import { PillTabs } from '../../../components/ui/PillTabs';
import { Stagger, StaggerItem } from '../../../components/ui/Stagger';
import { useAuthStore } from '../../../store/authStore';
import { activityApi, type ActivityInput } from '../../../services/http/activityApi';
import { portalApi } from '../../../services/http/portalApi';
import { threads, useActivity, useProjectPeople } from '../useActivity';
import { Entry } from './Entry';
import { InfoTip } from '../../../components/ui/InfoTip';
import { EntryComposer } from './EntryComposer';

interface Props {
  subfolderId: string;
  projectId: string;
  /** Tell the page how many are still open (for the tab badge). */
  onCount?: (open: number) => void;
  /** A client's view: their own requests only, through the portal; they post but cannot reply or react. */
  client?: boolean;
}

/** Mid-way changes for a whole subfolder, for things that are not tied to one task. */
export const ChangesBox: React.FC<Props> = ({ subfolderId, projectId, onCount, client }) => {
  const me = useAuthStore((s) => s.user)!;
  const [params] = useSearchParams();
  const wanted = params.get('entry');
  const load = useCallback(() => (client ? portalApi.changes(subfolderId) : activityApi.subfolder(subfolderId)), [subfolderId, client]);
  const { list, error, reload, update } = useActivity(load, `/subfolders/${subfolderId}`);
  const teamPeople = useProjectPeople(client ? undefined : projectId).filter((p) => p.id !== me.id);
  const people = client ? [] : teamPeople;
  const [showResolved, setShowResolved] = useState(true);

  useEffect(() => {
    if (list) onCount?.(list.unresolved);
  }, [list, onCount]);

  useEffect(() => {
    if (!wanted || !list) return;
    const t = setTimeout(() => document.getElementById(`entry-${wanted}`)?.scrollIntoView({ block: 'center' }), 150);
    return () => clearTimeout(t);
  }, [wanted, list]);

  const post = async (input: ActivityInput) => {
    await (client ? portalApi.postChange(subfolderId, input) : activityApi.postSubfolder(subfolderId, input));
    reload();
  };

  const all = threads(list?.items ?? [], 'change_request').reverse();
  const shown = showResolved ? all : all.filter((t) => !t.entry.resolved);

  return (
    <div className="space-y-5">
      <div>
        <h2 className="flex items-center gap-1.5 text-[20px] font-extrabold leading-tight text-[var(--tm-ink)]">
          Mid-way changes
          <InfoTip topic="tasks-activity">Ask for a change while work is still going on. The people involved are told, and tick it off when it is done.</InfoTip>
        </h2>
        <p data-hint className="mt-1 text-[13px] text-[var(--tm-ink-muted)]">Change requests that affect the whole subfolder.</p>
      </div>
      {/* Composer first, so posting is the obvious thing to do */}
      {list?.can_post === false ? (
        <p className="rounded-[var(--tm-radius-md)] bg-[var(--tm-bg-sunken)] px-4 py-3 text-[13px] text-[var(--tm-ink-soft)]">View only: you can read the changes but not post one.</p>
      ) : (
        <ComposerCard>
          <p className="text-[13px] text-[var(--tm-ink-soft)]">
            Changes that affect the whole subfolder rather than one task. A head ticks each one off when it is done.
          </p>
          <EntryComposer kind="change_request" people={people} placeholder="Describe the change" onPost={post} />
        </ComposerCard>
      )}

      {all.length > 0 && (
        <FilterBar>
          <PillTabs
            size="sm"
            activeTab={showResolved ? 'all' : 'open'}
            onChange={(id) => setShowResolved(id === 'all')}
            tabs={[
              { id: 'all', label: 'All', count: all.length },
              { id: 'open', label: 'Undone', count: all.filter((t) => !t.entry.resolved).length }
            ]}
          />
        </FilterBar>
      )}

      {error && <p className="tm-error px-4 py-3 text-xs font-semibold">{error}</p>}

      {!list ? (
        error ? null : <ItemCardSkeletons count={3} />
      ) : shown.length === 0 ? (
        <EmptyState
          icon={<MessageSquareDiff className="h-6 w-6 text-[var(--tm-primary-dark)]" />}
          title={all.length === 0 ? 'No mid-way changes yet' : 'Everything is resolved'}
          description={all.length === 0 ? 'Post a change above when something shifts for the whole subfolder.' : 'Switch to All to see the resolved ones.'}
        />
      ) : (
        <Stagger key={showResolved ? 'all' : 'open'} className="space-y-3" role="list">
          {shown.map((t) => (
            <StaggerItem key={t.entry.id} role="listitem">
              <Entry
                entry={t.entry}
                replies={t.replies}
                meId={me.id}
                people={people}
                highlight={t.entry.id === wanted}
                onUpdated={update}
                onReload={reload}
                onReply={post}
                icon={<MessageSquareDiff className="h-[18px] w-[18px]" />}
                personTo="calendar"
                limited={client}
              />
            </StaggerItem>
          ))}
        </Stagger>
      )}
    </div>
  );
};
