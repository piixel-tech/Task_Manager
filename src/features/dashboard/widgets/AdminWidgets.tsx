import { InfoTip } from '../../../components/ui/InfoTip';
import React, { useEffect } from 'react';
import { AlertTriangle, CalendarClock, ClipboardCheck, FolderKanban, ShieldQuestion } from 'lucide-react';
import { StatCard } from '../../../components/ui/StatCard';
import { ProgressBar } from '../../../components/ui/ProgressRing';
import { StaggerItem } from '../../../components/ui/Stagger';
import { socket } from '../../../services/socket';
import { useApiQuery } from '../../../hooks/useApiQuery';
import { dashboardApi, type AdminDashboard } from '../../../services/http/dashboardApi';
import { formatTimeAgo } from '../../../utils/time';
import { DashboardCard, RowLink, WidgetEmpty, WidgetSkeleton, timeOf } from './DashboardCard';

/** Bento tiles for the admin home. Renders straight into the page's 12-column grid. */
export const AdminWidgets: React.FC = () => {
  // The same cached answer the dashboard header uses (one request for both), refreshed when something it shows changes. A burst of events
  // (every reaction, every notification) is one refresh, not one request each.
  const q = useApiQuery(['dashboard', 'admin'], () => dashboardApi.admin());
  const data: AdminDashboard | null = q.data ?? null;
  const error = data ? null : q.error;
  const reload = q.reload;

  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const load = () => {
      if (t) clearTimeout(t);
      t = setTimeout(() => void reload(), 800);
    };
    const offs = ['chat:message_update', 'chat:group', 'notification'].map((e) => socket.on(e, load));
    return () => {
      offs.forEach((off) => off());
      if (t) clearTimeout(t);
    };
  }, [reload]);

  const t = data?.tasks;
  const loading = !data;

  return (
    <>
      {error && <div className="tm-error px-4 py-3 text-xs font-semibold lg:col-span-12">{error}</div>}

      {/* Tasks overview */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-2 md:grid-cols-4 xl:grid-cols-4 lg:col-span-12 max-sm:gap-2.5">
          <StatCard label="Overdue" to="/admin/tasks?quick=overdue" value={t?.overdue ?? 0} icon={<AlertTriangle className="h-5 w-5" />} tone={t?.overdue ? 'bad' : 'neutral'} hint="Overdue tasks per person" trend={data?.workload.map((w) => w.overdue)} />
          <StatCard label="Due today" to="/admin/tasks?quick=due_today" value={t?.due_today ?? 0} icon={<CalendarClock className="h-5 w-5" />} tone={t?.due_today ? 'warn' : 'neutral'} hint="Finish before the day ends" />
          <StatCard label="In review" to="/admin/reviews" value={t?.in_review ?? 0} icon={<ClipboardCheck className="h-5 w-5" />} tone="primary" hint="In review per project" trend={data?.projects.map((p) => p.in_review)} />
          <StatCard label="Open tasks" to="/admin/tasks?quick=open" value={t?.open ?? 0} icon={<FolderKanban className="h-5 w-5" />} tone="neutral" hint="Open per project" trend={data?.projects.map((p) => p.open)} trendKind="line" />
      </div>

      {/* Approvals */}
      <StaggerItem className="lg:col-span-6">
        <DashboardCard animate={false}
          icon={<ShieldQuestion className="h-5 w-5" />}
          title="Client approvals waiting"
          description="Yes-or-no questions clients have not answered."
          info={<InfoTip topic="approvals-reminder">Clients answer these in their portal. They are reminded every day until they do.</InfoTip>}
          badge={data?.approvals.length}
          to="/admin/chat"
          cta="Open chats"
          className="h-full"
        >
          {loading ? (
            <WidgetSkeleton />
          ) : data.approvals.length === 0 ? (
            <WidgetEmpty title="No approvals waiting" actionLabel="Open chats" to="/admin/chat">Questions you have asked clients show up here until they answer.</WidgetEmpty>
          ) : (
            <ul>
              {data.approvals.map((i) => (
                <li key={i.approval.id}>
                  <RowLink to="/admin/chat">
                    <span className="min-w-0">
                      <span className="block text-[11px] font-bold uppercase tracking-wide text-[var(--tm-ink-muted)]">{i.group_name}</span>
                      <span className="line-clamp-1 block text-[13.5px] font-semibold text-[var(--tm-ink)]">{i.approval.question}</span>
                    </span>
                    <span className="shrink-0 text-[11px] font-medium text-[var(--tm-ink-muted)]">{formatTimeAgo(i.approval.created_at)}</span>
                  </RowLink>
                </li>
              ))}
            </ul>
          )}
        </DashboardCard>
      </StaggerItem>

      {/* Today's meetings */}
      <StaggerItem className="lg:col-span-6">
        <DashboardCard animate={false} icon={<CalendarClock className="h-5 w-5" />} title="Today's meetings" description="Everything booked for today." badge={data?.meetings.length} to="/admin/calendar" cta="Open calendar" className="h-full">
          {loading ? (
            <WidgetSkeleton />
          ) : data.meetings.length === 0 ? (
            <WidgetEmpty title="No meetings today" actionLabel="Open calendar" to="/admin/calendar">Bookings for today show up here.</WidgetEmpty>
          ) : (
            <ul>
              {data.meetings.map((m) => (
                <li key={m.id}>
                  <RowLink to={`/admin/calendar/${m.host_user_id}`}>
                    <span className="line-clamp-1 text-[13.5px] font-semibold text-[var(--tm-ink)]">{m.title}</span>
                    <span className="shrink-0 text-[12px] font-bold tabular-nums text-[var(--tm-ink-soft)]">
                      {timeOf(m.start)} – {timeOf(m.end)}
                    </span>
                  </RowLink>
                </li>
              ))}
            </ul>
          )}
        </DashboardCard>
      </StaggerItem>

      {/* Project health */}
      <StaggerItem className="lg:col-span-12">
        <DashboardCard animate={false} icon={<FolderKanban className="h-5 w-5" />} title="Project health" description="How each project is doing." to="/admin/projects" cta="All projects" className="h-full">
          {loading ? (
            <WidgetSkeleton />
          ) : data.projects.length === 0 ? (
            <WidgetEmpty title="No projects yet" actionLabel="Create a project" to="/admin/projects">Projects group the work you do for each client.</WidgetEmpty>
          ) : (
            <ul>
              {data.projects.slice(0, 6).map((p) => (
                <li key={p.id}>
                  <RowLink to={`/admin/projects/${p.id}`}>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline justify-between gap-3">
                        <span className="truncate text-[13.5px] font-bold text-[var(--tm-ink)]">{p.name}</span>
                        <span className="shrink-0 text-[11.5px] text-[var(--tm-ink-muted)]">
                          {p.open} open
                          {p.overdue > 0 && <span className="font-bold text-[var(--tm-danger)]"> · {p.overdue} overdue</span>}
                          {p.in_review > 0 && ` · ${p.in_review} in review`}
                        </span>
                      </span>
                      <ProgressBar value={p.progress} tone={p.overdue > 0 ? 'bad' : 'primary'} height={6} className="mt-2" />
                    </span>
                  </RowLink>
                </li>
              ))}
            </ul>
          )}
        </DashboardCard>
      </StaggerItem>
    </>
  );
};
