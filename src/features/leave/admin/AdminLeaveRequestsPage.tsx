import { SkeletonRows } from '../../../components/ui/Skeleton';
import React, { useCallback, useEffect, useState } from 'react';
import { Card, CardContent } from '../../../components/ui/Card';
import { FadeIn } from '../../../components/ui/FadeIn';
import { PageHeader } from '../../../components/ui/PageHeader';
import { PillTabs } from '../../../components/ui/PillTabs';
import { Select } from '../../../components/ui/Select';
import { companyApi, type CompanyRow } from '../../../services/http/adminApi';
import { leaveApi, type LeaveRequest } from '../../../services/http/leaveApi';
import { socket } from '../../../services/socket';
import { useLeaveInbox } from '../../../store/useLeaveInboxStore';
import { LeaveReviewList } from './LeaveReviewList';
import { EmptyState } from '../../../components/ui/EmptyState';
import { isUpcoming } from '../leaveUtils';

type Tab = 'pending' | 'upcoming' | 'history';

const EMPTY: Record<Tab, { title: string; text: string }> = {
  pending: { title: 'No pending requests', text: 'No requests are waiting for you.' },
  upcoming: { title: 'No upcoming leave', text: 'Approved leave and work from home that has not ended yet shows up here.' },
  history: { title: 'No history yet', text: 'Past, rejected and cancelled requests show up here.' }
};

/** What each tab shows, from every request sent to me: waiting; approved and not over; everything else (newest first). */
const pick = (all: LeaveRequest[], tab: Tab): LeaveRequest[] => {
  if (tab === 'pending') return all.filter((r) => r.status === 'pending');
  if (tab === 'upcoming') return all.filter((r) => isUpcoming(r)).sort((a, b) => a.start_date.localeCompare(b.start_date));
  return all.filter((r) => r.status !== 'pending' && !isUpcoming(r));
};

/** Admin: the requests sent to me, in tabs (Pending / Upcoming / History), filterable by company. */
export const AdminLeaveRequestsPage: React.FC = () => {
  const [tab, setTab] = useState<Tab>('pending');
  const [companyId, setCompanyId] = useState('');
  const [companies, setCompanies] = useState<CompanyRow[]>([]);
  const [requests, setRequests] = useState<LeaveRequest[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inbox = useLeaveInbox(true); // the sidebar badge and the dashboard card follow what is done here

  useEffect(() => {
    companyApi.list().then(setCompanies).catch(() => undefined); // the filter just stays on "All companies"
  }, []);

  const load = useCallback(() => {
    leaveApi
      .inbox({ companyId: companyId || undefined, limit: 200 })
      .then((list) => {
        setRequests(list);
        setError(null);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Could not load the requests'));
  }, [companyId]);

  useEffect(() => {
    setRequests(null);
    load();
  }, [load]);

  const shown = requests ? pick(requests, tab) : null;

  // Made, cancelled or decided (maybe in another tab): the list follows.
  useEffect(() => socket.on('leave_requests', load), [load]);

  const changed = () => {
    load();
    void inbox.load();
  };

  return (
    <FadeIn>
      <PageHeader
        title="Leave requests"
        description="Leave and work-from-home requests sent to you."
        actions={
          <div className="w-56">
            <Select
              aria-label="Company"
              value={companyId}
              onChange={(e) => setCompanyId(e.target.value)}
              options={[{ value: '', label: 'All companies' }, ...companies.map((c) => ({ value: c.id, label: c.name }))]}
            />
          </div>
        }
      />

      <div className="mt-6 space-y-4">
        <PillTabs
          activeTab={tab}
          onChange={(t) => setTab(t as Tab)}
          tabs={[
            { id: 'pending', label: 'Pending', count: inbox.pending.length },
            { id: 'upcoming', label: 'Upcoming' },
            { id: 'history', label: 'History' }
          ]}
        />
        <Card>
          <CardContent className="pt-2">
            {error && <div className="tm-error my-3 px-4 py-3 text-xs font-semibold">{error}</div>}
            {shown === null ? (
              !error && <SkeletonRows count={4} />
            ) : shown.length === 0 ? (
              <EmptyState size="compact" className="my-4" title={EMPTY[tab].title} description={EMPTY[tab].text} />
            ) : (
              <LeaveReviewList requests={shown} onChanged={changed} />
            )}
          </CardContent>
        </Card>
      </div>
    </FadeIn>
  );
};
