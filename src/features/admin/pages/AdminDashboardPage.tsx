import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Clock,
  Coffee,
  FolderKanban,
  Play,
  Plus,
  Users
} from 'lucide-react';
import { projectService, userService } from '../../../services';
import type { Project, User } from '../../../types';
import { GreetingSubtitle, GreetingTitle } from '../../dashboard/greeting/DashboardGreeting';
import { AdminWidgets } from '../../dashboard/widgets/AdminWidgets';
import { WorkingNowSection } from '../../dashboard/widgets/WorkingNowSection';
import { LeaveRequestsCard } from '../../leave/admin/LeaveRequestsCard';
import { TodayOverview } from '../../status/components/TodayOverview';
import { useWorkspaceStore } from '../../../store/useWorkspaceStore';
import { halfLabel, hoursOr } from '../../workspace/halfDay';
import { CelebrationsCard } from '../../celebrations/CelebrationsCard';
import { OfficeBoardCard } from '../../office/components/OfficeBoardCard';
import { UpcomingHolidays } from '../../workspace/UpcomingHolidays';
import { useDailyStatusStore } from '../../../store/useDailyStatusStore';
import { Card, CardContent } from '../../../components/ui/Card';
import { Button } from '../../../components/ui/Button';
import { CornerButton } from '../../../components/ui/CornerButton';
import { ItemsDrawer } from '../../../components/ui/ItemsDrawer';
import { StatCard } from '../../../components/ui/StatCard';
import { HeroCard, HeroStat } from '../../../components/ui/HeroCard';
import { BookMeetingButton } from '../../calendar/components/BookMeetingButton';
import { ProgressRing } from '../../../components/ui/ProgressRing';
import { PageHeader } from '../../../components/ui/PageHeader';
import { StaggerItem } from '../../../components/ui/Stagger';
import { SkeletonCard } from '../../../components/ui/Skeleton';
import { useAppStore } from '../../../store/useAppStore';
import { socket } from '../../../services/socket';
import { useApiQuery } from '../../../hooks/useApiQuery';
import { dashboardApi } from '../../../services/http/dashboardApi';

export const AdminDashboardPage: React.FC = () => {
  const navigate = useNavigate();
  const { companyFilter } = useAppStore();

  const [users, setUsers] = useState<User[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const overview = useDailyStatusStore((s) => s.overview);
  const loadOverview = useDailyStatusStore((s) => s.loadOverview);
  const [loading, setLoading] = useState(true);
  const [drawer, setDrawer] = useState<'present' | 'leave' | null>(null);

  useEffect(() => {
    Promise.all([userService.getUsers(), projectService.getProjects()])
      .then(([usr, prj]) => {
        setUsers(usr);
        setProjects(prj);
      })
      .finally(() => setLoading(false));
    loadOverview();
  }, [loadOverview]);

  // The task numbers (running, finished, total) are counted by the server, not worked out from every task here. They are the same
  // answer the tiles below use (one request, shared), kept live by the timer events and after a socket reconnect. Never polled.
  const summary = useApiQuery(['dashboard', 'admin'], () => dashboardApi.admin());
  const reloadSummary = summary.reload;
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const soon = () => {
      if (t) clearTimeout(t);
      t = setTimeout(() => void reloadSummary(), 300); // several events together (a switch is two) load once
    };
    const offs = [socket.on('presence', soon), socket.on('task_timer', soon), socket.on('socket:reconnected', soon)];
    return () => {
      offs.forEach((off) => off());
      if (t) clearTimeout(t);
    };
  }, [reloadSummary]);

  const displayName = 'Boss'; // the admin is greeted as Boss, whatever their name (unless they pick their own)

  const filteredUsers = useMemo(
    () => users.filter((u) => u.active && (companyFilter === 'all' || (!(u.role === 'client' && !u.companyId) && u.company === companyFilter))),
    [users, companyFilter]
  );

  const filteredProjects = useMemo(
    () =>
      projects.filter(
        (p) => companyFilter === 'all' || p.company === companyFilter || p.company === 'both'
      ),
    [projects, companyFilter]
  );

  const presentToday = overview.filter((r) => r.status === 'present' || r.status === 'wfh' || r.status === 'half_day');
  const onLeaveToday = overview.filter((r) => r.status === 'leave');

  const running = summary.data?.tasks.running ?? 0;

  const taskTotal = summary.data?.tasks.total ?? 0;
  const throughput = taskTotal > 0 ? ((summary.data?.tasks.approved ?? 0) / taskTotal) * 100 : 0;

  return (
    <>
      <PageHeader
        title={<GreetingTitle defaultName={displayName} />}
        description={<GreetingSubtitle />}
        actions={
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={() => navigate('/admin/users')}
              leftIcon={<Users className="h-4 w-4" />}
            >
              Manage team
            </Button>
            <Button
              size="sm"
              onClick={() => navigate('/admin/projects')}
              leftIcon={<Plus className="h-4 w-4" />}
            >
              New project
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Hero card */}
        <HeroCard
          className="lg:col-span-12"

          title={`${running} active tasks & ${presentToday.length} members in today`}
          description="Real-time workspace operation across Piixel Studio & Unwork SaaS."
          aside={
            <ProgressRing
              value={throughput}
              size={148}
              thickness={13}
              label="Throughput"
              onDark
            />
          }
          actions={
            <>
              <Button
                size="sm"
                variant="onDark"
                onClick={() => navigate('/admin/tasks')}
                rightIcon={<ArrowRight className="h-4 w-4" />}
              >
                Open Task Hub
              </Button>
              <Button size="sm" variant="ghostDark" onClick={() => navigate('/admin/calendar')}>
                Calendar
              </Button>
              <BookMeetingButton />
            </>
          }
        >
          <div className="flex flex-wrap gap-8">
            <HeroStat label="Working today" value={presentToday.length} />
            <HeroStat label="On leave" value={onLeaveToday.length} />
            <HeroStat label="Tasks running" value={running} />
          </div>
        </HeroCard>

        <div className="grid grid-cols-2 gap-4 sm:grid-cols-2 md:grid-cols-4 xl:grid-cols-4 lg:col-span-12 max-sm:gap-2.5">
          <StatCard
            label="Working today"
            onClick={() => setDrawer('present')}
            value={presentToday.length}
            icon={<Clock className="h-5 w-5" />}
            tone="ok"
            hint={`${filteredUsers.length} total team members`}
          />

          <StatCard
            label="On leave"
            onClick={() => setDrawer('leave')}
            value={onLeaveToday.length}
            icon={<Coffee className="h-5 w-5" />}
            tone="warn"
            hint="Marked leave for today"
          />

          <StatCard
            label="Tasks running"
            to="/admin/tasks?quick=running"
            value={running}
            icon={<Play className="h-5 w-5" />}
            tone="primary"
            hint="Timers active right now"
          />

          <StatCard
            label="Active projects"
            to="/admin/projects"
            value={filteredProjects.length}
            icon={<FolderKanban className="h-5 w-5" />}
            tone="neutral"
            hint="Open the projects page"
          />
        </div>

        <div className="empty:hidden lg:col-span-12">
          <CelebrationsCard />
        </div>

        <div className="lg:col-span-12">
          <OfficeBoardCard />
        </div>

        <div className="lg:col-span-4">
          <UpcomingHolidays />
        </div>

        <div className="lg:col-span-12">
          <TodayOverview />
        </div>

        {/* Everyone with a timer running right now */}
        <WorkingNowSection />

        {/* Leave and work-from-home requests waiting for this admin */}
        <LeaveRequestsCard />

        <AdminWidgets />

        {/* Initiatives / Projects */}
        <StaggerItem className="lg:col-span-12">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="text-[22px] font-extrabold tracking-[-0.025em] text-[var(--tm-ink)]">
                Active Projects
              </h2>
              <p data-hint className="mt-0.5 text-[13px] text-[var(--tm-ink-muted)]">Every project that is currently running.</p>
            </div>
            <CornerButton label="View all projects" onClick={() => navigate('/admin/projects')} />
          </div>

          {loading ? (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-3 max-sm:gap-2.5">
              <SkeletonCard />
              <SkeletonCard />
              <SkeletonCard />
            </div>
          ) : filteredProjects.length === 0 ? (
            <Card>
              <CardContent className="p-8 text-center text-xs text-[var(--tm-ink-muted)]">
                No active projects yet. Click &quot;New project&quot; to get started.
              </CardContent>
            </Card>
          ) : (
            <div className="animate-fade-in grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {filteredProjects.slice(0, 6).map((p) => (
                <Card key={p.id} interactive animate={false} onClick={() => navigate(`/admin/projects/${p.id}`)}>
                  <CardContent className="pt-7">
                    <h3 className="text-[16px] font-bold leading-snug text-[var(--tm-ink)]">{p.name}</h3>
                    <p className="mt-1.5 text-[12.5px] capitalize text-[var(--tm-ink-muted)]">{p.company}</p>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </StaggerItem>
      </div>
      <ItemsDrawer
        isOpen={drawer !== null}
        onClose={() => setDrawer(null)}
        title={drawer === 'leave' ? 'On leave today' : 'Working today'}
        description={drawer === 'leave' ? 'Marked leave for today.' : 'In the office, working from home or on a half day.'}
        empty="Nobody right now."
        sections={[
          {
            items: (drawer === 'leave' ? onLeaveToday : presentToday).map((r) => ({
              id: r.user_id,
              label: r.name,
              sub: r.status === 'wfh' ? 'Working from home' : r.status === 'half_day' ? (r.half ? `Half day · ${halfLabel(r.half, hoursOr(r, useWorkspaceStore.getState().workspace))}` : 'Half day') : r.status === 'leave' ? 'On leave' : 'Present',
              avatar: { name: r.name, src: r.avatar_url ?? undefined },
              to: `/admin/people/${r.user_id}`
            }))
          }
        ]}
      />
    </>
  );
};
