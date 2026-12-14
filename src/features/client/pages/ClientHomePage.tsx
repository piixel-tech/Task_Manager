import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Activity,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  FileCheck2,
  Hourglass,
  LayoutDashboard,
  Loader,
  MessageSquare,
  PartyPopper,
  PieChart,
  ShieldQuestion,
  Users,
  Video
} from 'lucide-react';
import { Avatar } from '../../../components/ui/Avatar';
import { Button } from '../../../components/ui/Button';
import { PageHeader } from '../../../components/ui/PageHeader';
import { ProgressBar } from '../../../components/ui/ProgressRing';
import { SkeletonGrid } from '../../../components/ui/Skeleton';
import { Stagger } from '../../../components/ui/Stagger';
import { StatCard } from '../../../components/ui/StatCard';
import { clientWorkApi, type ClientEvent, type ClientOverview, type ComingUp } from '../../../services/http/clientWorkApi';
import type { PortalProject } from '../../../services/http/portalApi';
import { useAuthStore } from '../../../store/authStore';
import { useSelectedClientProject } from '../../../store/useClientProjectStore';
import { useChatStore } from '../../../store/useChatStore';
import { DashboardCard, RowLink, WidgetEmpty, dayOf, timeOf } from '../../dashboard/widgets/DashboardCard';
import { BookWith } from '../components/BookWith';
import { GreetingTitle } from '../../dashboard/greeting/DashboardGreeting';
import { UpcomingHolidays } from '../../workspace/UpcomingHolidays';
import { DeliveredList } from '../components/DeliveredList';
import { ProjectGate } from '../components/ProjectGate';
import { SubfolderChips } from '../components/SubfolderChips';
import { shortDate, shortDay } from '../format';
import { useClientData } from '../useClientData';

const EVENT_TEXT: Record<ClientEvent['kind'], string> = {
  task_added: 'New task',
  task_completed: 'Completed',
  requirement_added: 'Requirement added',
  deliverable_done: 'Delivered'
};

const comingTo = (c: ComingUp) => {
  if (c.kind === 'task') return `/client/work/${c.id}`;
  if (c.kind === 'approval') return `/client/approvals?item=${c.id}`;
  return c.kind === 'meeting' ? '/client/calendar' : '/client/projects';
};
const COMING_TEXT: Record<ComingUp['kind'], string> = { task: 'Due', meeting: 'Meeting', deliverable: 'Delivery', approval: 'Approve by' };

const row = 'text-[13.5px] font-semibold text-[var(--tm-ink)]';
const small = 'text-[12px] text-[var(--tm-ink-muted)]';

const Messages: React.FC<{ projectId: string }> = ({ projectId }) => {
  const groups = useChatStore((s) => s.groups);
  // Chats linked to another project belong on that project's overview.
  const unread = groups.filter((g) => g.unread_count > 0 && (!g.subfolder || g.subfolder.project_id === projectId));
  return (
    <DashboardCard icon={<MessageSquare className="h-5 w-5" />} title="Latest messages" badge={unread.reduce((n, g) => n + g.unread_count, 0)} to="/client/chats" cta="Open chats" className="lg:col-span-5">
      {unread.length === 0 ? (
        <WidgetEmpty title="You're all caught up">New messages from the team show up here.</WidgetEmpty>
      ) : (
        <ul>
          {unread.slice(0, 4).map((g) => (
            <li key={g.id}>
              <RowLink to={`/client/chats?group=${g.id}`}>
                <span className="min-w-0">
                  <span className={`block truncate ${row}`}>{g.name}</span>
                  <span className={`block truncate ${small}`}>{g.last_message?.preview}</span>
                </span>
                <span className="shrink-0 rounded-full bg-[var(--tm-primary-soft)] px-2 py-0.5 text-[11px] font-bold tabular-nums text-[var(--tm-primary-dark)]">{g.unread_count}</span>
              </RowLink>
            </li>
          ))}
        </ul>
      )}
    </DashboardCard>
  );
};

const Bento: React.FC<{ data: ClientOverview }> = ({ data }) => {
  const { counts, requirements } = data;
  const companyId = useSelectedClientProject()?.company_id;
  const asked = requirements.new + requirements.acknowledged + requirements.in_progress + requirements.done + requirements.not_doing;
  return (
    <Stagger className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4 lg:col-span-12 lg:grid-cols-4 max-sm:gap-2.5">
        <StatCard to="/client/approvals" label="Waiting for your approval" value={data.waiting_approvals} icon={<ShieldQuestion className="h-5 w-5" />} tone="primary" hint="Needs your answer" />
        <StatCard to="/client/work" label="In progress" value={counts.in_progress} icon={<Loader className="h-5 w-5" />} tone="warn" hint="Being worked on" />
        <StatCard to="/client/work" label="Completed" value={data.completed_this_month} icon={<CheckCircle2 className="h-5 w-5" />} tone="ok" hint={`This month · ${counts.completed} in total`} />
        <StatCard to="/client/work" label="Pending" value={counts.pending} icon={<Hourglass className="h-5 w-5" />} tone="neutral" hint="Not started yet" />
      </div>

      <DashboardCard icon={<PieChart className="h-5 w-5" />} title="Project progress" to="/client/subfolders" cta="Open subfolders" className="lg:col-span-7">
        <div className="flex items-baseline justify-between gap-3">
          <p className="text-[14px] font-bold text-[var(--tm-ink)]">
            {counts.completed} of {counts.completed + counts.in_progress + counts.pending} tasks completed
          </p>
          <span className="text-[40px] font-extrabold leading-none tracking-[-0.04em] tabular-nums text-[var(--tm-ink)]">{counts.progress}%</span>
        </div>
        <ProgressBar value={counts.progress} height={12} />
        <ul className="space-y-2">
          {data.subfolders.map((s) => (
            <li key={s.id}>
              <Link to={`/client/subfolders/${s.id}`} className="flex items-center gap-3 text-[12px] font-semibold text-[var(--tm-ink-soft)] hover:text-[var(--tm-ink)]">
                <span className="w-28 shrink-0 truncate">{s.name}</span>
                <ProgressBar value={s.counts.progress} height={6} />
                <span className="w-9 shrink-0 text-right tabular-nums">{s.counts.progress}%</span>
              </Link>
            </li>
          ))}
        </ul>
      </DashboardCard>

      <DashboardCard icon={<ShieldQuestion className="h-5 w-5" />} title="Needs your action" badge={data.waiting_approvals} to="/client/approvals" cta="Respond" highlight={data.waiting_approvals > 0} className="lg:col-span-5">
        {data.needs_action.length === 0 ? (
          <p className="flex items-center gap-2 rounded-[var(--tm-radius-sm)] bg-[var(--tm-card-muted)] p-4 text-[13.5px] font-semibold text-[var(--tm-ink-soft)]">
            <PartyPopper className="h-4 w-4 text-[var(--tm-primary-dark)]" />
            Nothing is waiting for you.
          </p>
        ) : (
          <ul className="divide-y divide-[var(--tm-border)]">
            {data.needs_action.map((i) => (
              <li key={i.id} className="py-2.5">
                <Link to={`/client/approvals?item=${i.id}`} className="block hover:underline">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-[var(--tm-ink-muted)]">
                    {i.subfolder?.name ?? i.group_name} · asked {shortDate(i.asked_at)}
                    {i.approve_by ? ` · approve by ${shortDay(i.approve_by)}` : ''}
                  </p>
                  <p className={`line-clamp-2 ${row}`}>{i.title}</p>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </DashboardCard>

      <DashboardCard icon={<FileCheck2 className="h-5 w-5" />} title="Recent deliverables" description="The latest finished files." to="/client/deliverables" cta="Open deliverables" className="lg:col-span-7">
        {data.recent_deliverables.length === 0 ? (
          <WidgetEmpty title="Nothing delivered yet">Files from completed work show up here.</WidgetEmpty>
        ) : (
          <DeliveredList items={data.recent_deliverables} showTask />
        )}
      </DashboardCard>

      <DashboardCard icon={<CalendarClock className="h-5 w-5" />} title="Coming up" to="/client/calendar" cta="Open calendar" className="lg:col-span-5">
        {data.coming_up.length === 0 ? (
          <WidgetEmpty title="Nothing coming up">Due dates and your meetings show up here.</WidgetEmpty>
        ) : (
          <ul>
            {data.coming_up.map((c) => (
              <li key={`${c.kind}-${c.id}`}>
                <RowLink to={comingTo(c)}>
                  <span className="min-w-0">
                    <span className={`block truncate ${row}`}>{c.title}</span>
                    <span className={`flex items-center gap-1.5 ${small}`}>
                      {c.kind === 'meeting' && <Video aria-hidden className="h-3 w-3" />}
                      {COMING_TEXT[c.kind]}
                      {c.subfolder && ` · ${c.subfolder.name}`}
                    </span>
                  </span>
                  <span className="shrink-0 text-right text-[11.5px] font-bold text-[var(--tm-ink-soft)]">
                    {c.start ? `${dayOf(c.start)}, ${timeOf(c.start)}` : shortDay(c.date ?? '')}
                  </span>
                </RowLink>
              </li>
            ))}
          </ul>
        )}
      </DashboardCard>

      <Messages projectId={data.project.id} />

      <DashboardCard icon={<ClipboardList className="h-5 w-5" />} title="Your requirements" to="/client/subfolders?tab=requirements" cta="See requirements" className="lg:col-span-7">
        {asked === 0 ? (
          <WidgetEmpty title="No requirements yet" actionLabel="Add a requirement" to="/client/subfolders?tab=requirements">Tell the team what you need and they see it straight away.</WidgetEmpty>
        ) : (
          <dl className="grid grid-cols-2 gap-3 text-center sm:grid-cols-5">
            {(
              [
                ['New', requirements.new],
                ['Acknowledged', requirements.acknowledged],
                ['In progress', requirements.in_progress],
                ['Done', requirements.done],
                ['Not doing', requirements.not_doing]
              ] as const
            ).map(([label, n]) => (
              <div key={label} className="rounded-[var(--tm-radius-md)] bg-[var(--tm-card-muted)] p-4">
                <dd className="text-[28px] font-bold leading-none tabular-nums text-[var(--tm-ink)]">{n}</dd>
                <dt className={`mt-1.5 ${small}`}>{label}</dt>
              </div>
            ))}
          </dl>
        )}
      </DashboardCard>

      <TeamCard team={data.team} />

      <DashboardCard icon={<Activity className="h-5 w-5" />} title="Recent activity" to="/client/work" cta="Open work" className="lg:col-span-7">
        {data.activity.length === 0 ? (
          <WidgetEmpty title="Nothing yet">What happens in the project shows up here.</WidgetEmpty>
        ) : (
          <ul className="divide-y divide-[var(--tm-border)]">
            {data.activity.map((e) => (
              <li key={`${e.kind}-${e.at}-${e.title}`} className="flex items-center justify-between gap-3 py-2.5">
                <span className="min-w-0">
                  <span className={`block truncate ${row}`}>
                    {e.task_id ? (
                      <Link to={`/client/work/${e.task_id}`} className="hover:underline">
                        {e.title}
                      </Link>
                    ) : (
                      e.title
                    )}
                  </span>
                  <span className={`block truncate ${small}`}>
                    {EVENT_TEXT[e.kind]}
                    {e.subfolder ? ` · ${e.subfolder.name}` : ''}
                  </span>
                </span>
                <span className={`shrink-0 ${small}`}>{shortDate(e.at)}</span>
              </li>
            ))}
          </ul>
        )}
      </DashboardCard>

      <UpcomingHolidays className="lg:col-span-5" companyId={companyId} />
    </Stagger>
  );
};

/** The project team. Pick one or more and Book a meeting opens the Calendar with them chosen. */
const TeamCard: React.FC<{ team: { id: string; name: string; avatar_url: string | null }[] }> = ({ team }) => {
  const [chosen, setChosen] = useState<string[]>([]);
  return (
    <DashboardCard icon={<Users className="h-5 w-5" />} title="Project team" description="Who to contact. Pick people to meet." to="/client/calendar" cta="Open calendar" className="lg:col-span-5">
      <ul className="grid grid-cols-2 gap-2">
        {team.map((p) => {
          const on = chosen.includes(p.id);
          return (
            <li key={p.id} className="min-w-0">
              <button
                type="button"
                aria-pressed={on}
                onClick={() => setChosen((c) => (on ? c.filter((x) => x !== p.id) : [...c, p.id]))}
                className={`flex w-full min-w-0 items-center gap-2.5 rounded-[var(--tm-radius-md)] border px-2 py-1.5 text-left transition-colors ${on ? 'border-[var(--tm-primary)] bg-[var(--tm-primary-soft)]' : 'border-transparent hover:bg-[var(--tm-bg-sunken)]'}`}
              >
                <Avatar name={p.name} src={p.avatar_url ?? undefined} size="sm" />
                <span className={`truncate ${row}`}>{p.name}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="mt-3">
        <BookWith ids={chosen} label={chosen.length ? `Book a meeting (${chosen.length})` : 'Book a meeting'} />
      </div>
    </DashboardCard>
  );
};

const ProjectOverview: React.FC<{ project: PortalProject }> = ({ project }) => {
  const [picked, setPicked] = useState('');
  const value = project.subfolders.some((s) => s.id === picked) ? picked : '';
  const { data, error } = useClientData(`${project.id}:${value}`, () => clientWorkApi.overview(project.id, value));
  return (
    <div className="space-y-6">
      <SubfolderChips subfolders={project.subfolders} value={value} onChange={setPicked} />
      {error && <div className="tm-error px-4 py-3 text-xs font-semibold">{error}</div>}
      {data ? <Bento data={data} /> : error ? null : <SkeletonGrid count={4} />}
    </div>
  );
};

/** The portal home: where the selected project stands and what needs the client's answer. */
export const ClientHomePage: React.FC = () => {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const name = user?.nickname || user?.name.split(' ')[0] || '';
  const project = useSelectedClientProject();
  return (
    <>
      <PageHeader
        title={<GreetingTitle defaultName={name} />}
        description={project?.name ?? 'Your projects'}
        actions={
          <Button leftIcon={<CalendarClock className="h-4 w-4" />} onClick={() => navigate('/client/calendar')}>
            Book a meeting
          </Button>
        }
      />
      <ProjectGate icon={<LayoutDashboard className="h-6 w-6" />}>{(p) => <ProjectOverview key={p.id} project={p} />}</ProjectGate>
    </>
  );
};
