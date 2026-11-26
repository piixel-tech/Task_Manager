import React, { useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { CalendarDays } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../components/ui/Card';
import { CountUp } from '../../../components/ui/CountUp';
import { Avatar } from '../../../components/ui/Avatar';
import { Badge } from '../../../components/ui/Badge';
import { StatusChip } from '../../../components/ui/StatusChip';
import { SkeletonRows } from '../../../components/ui/Skeleton';
import { useAuthStore } from '../../../store/authStore';
import { useAppStore } from '../../../store/useAppStore';
import { useDailyStatusStore } from '../../../store/useDailyStatusStore';
import { DAY_STATUSES, lateText, statusMeta } from '../statusMeta';
import { InfoTip } from '../../../components/ui/InfoTip';
import { EmptyState } from '../../../components/ui/EmptyState';

/** Everyone's status for today. Click a person to open their calendar. */
export const TodayOverview: React.FC = () => {
  const navigate = useNavigate();
  const me = useAuthStore((s) => s.user);
  const companyFilter = useAppStore((s) => s.companyFilter);
  const { overview, overviewLoaded, companyNames, loadOverview } = useDailyStatusStore();
  const prefix = me?.role === 'admin' ? '/admin' : '/app';

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const rows = useMemo(
    () =>
      overview.filter(
        (r) =>
          r.role !== 'admin' && // an admin has no daily status
          (companyFilter === 'all' ||
          me?.role !== 'admin' ||
          (r.company_id && companyNames[r.company_id] === companyFilter))
      ),
    [overview, companyFilter, companyNames, me?.role]
  );

  const counts = DAY_STATUSES.map((s) => ({ ...s, count: rows.filter((r) => r.status === s.value).length }));
  const notSet = rows.filter((r) => r.status === null).length;

  return (
    <Card lift>
      <CardHeader>
        <div className="min-w-0">
<CardTitle className="flex items-center gap-2 text-base font-extrabold">
          <CalendarDays className="h-4 w-4 text-[var(--tm-primary-dark)]" />
          Today overview
          <InfoTip topic="status-who">Everyone on the team sees the status you pick for today.</InfoTip>
        </CardTitle>
<CardDescription>How everyone is working today.</CardDescription>
</div>
        <div className="mt-2 flex flex-wrap gap-2">
          {counts.map((c) => (
            <StatusChip key={c.value} tone={c.tone} size="sm" dot>
              <CountUp value={c.count} /> {c.label.toLowerCase()}
            </StatusChip>
          ))}
          <StatusChip tone="neutral" size="sm" dot>
            <CountUp value={notSet} /> not set
          </StatusChip>
        </div>
      </CardHeader>

      <CardContent className="px-3">
        {!overviewLoaded ? (
          <SkeletonRows count={4} />
        ) : rows.length === 0 ? (
          <EmptyState size="compact" title="No team members yet" description="Everyone’s status for today shows up here." />
        ) : (
          <ul className="animate-fade-in grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
            {rows.map((r) => {
              const meta = statusMeta(r.status);
              const company = r.company_id ? companyNames[r.company_id] : undefined;
              return (
                <li key={r.user_id}>
                  <button
                    type="button"
                    onClick={() => navigate(`${prefix}/calendar/${r.user_id}`)}
                    className="flex w-full items-center justify-between gap-3 rounded-full
                      bg-[var(--tm-card-muted)] py-2 pl-2 pr-3 text-left transition-all hover:-translate-y-px hover:bg-[var(--tm-bg-sunken)]"
                  >
                    <span className="flex min-w-0 items-center gap-3">
                      <Avatar name={r.name} src={r.avatar_url ?? undefined} size="md" />
                      <span className="min-w-0 leading-tight">
                        <span className="block truncate text-[13px] font-bold text-[var(--tm-ink)]">
                          {r.name}
                        </span>
                        <span className="mt-1 flex flex-wrap items-center gap-1.5">
                          {company && (
                            <Badge variant={company === 'unwork' ? 'unwork' : 'piixel'} size="sm" className="capitalize">
                              {company}
                            </Badge>
                          )}
                        </span>
                      </span>
                    </span>
                    <span className="text-right leading-tight">
                      <StatusChip tone={meta?.tone ?? 'neutral'} size="sm">
                        {meta?.label ?? 'Not set yet'}
                      </StatusChip>
                      {lateText(r.late_minutes) && (
                        <span className={`mt-0.5 block text-[11px] font-semibold tabular-nums ${(r.late_minutes ?? 0) > 0 ? 'text-[var(--tm-danger)]' : 'text-[var(--tm-success)]'}`}>{lateText(r.late_minutes)}</span>
                      )}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
};
