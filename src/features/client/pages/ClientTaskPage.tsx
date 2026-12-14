import React from 'react';
import { Link, useParams } from 'react-router-dom';
import { CalendarPlus, Check, CheckSquare, FileCheck2, History, Info, MessageSquare, ShieldQuestion, Users } from 'lucide-react';
import { RichText } from '../../../components/editor/RichText';
import { Card, CardContent, CardHeader, CardTitle } from '../../../components/ui/Card';
import { EmptyState } from '../../../components/ui/EmptyState';
import { PageHeader } from '../../../components/ui/PageHeader';
import { SkeletonGrid } from '../../../components/ui/Skeleton';
import { Stagger } from '../../../components/ui/Stagger';
import { clientWorkApi, type ClientApproval, type ClientTaskDetail } from '../../../services/http/clientWorkApi';
import { RichBody } from '../../reviews/components/RichBody';
import { FileTiles } from '../../reviews/components/ReviewCard';
import { ApprovalStatusChip, askedLine } from '../components/approvalBits';
import { ClientAnswer } from '../components/ClientAnswer';
import { DeliveredList } from '../components/DeliveredList';
import { People } from '../components/People';
import { WorkStatus } from '../components/WorkView';
import { shortDate, shortDay } from '../format';
import { useClientData } from '../useClientData';

const Section: React.FC<{ icon: React.ReactNode; title: string; children: React.ReactNode }> = ({ icon, title, children }) => (
  <Card>
    <CardHeader>
      <CardTitle className="flex items-center gap-2 text-base">
        {icon}
        {title}
      </CardTitle>
    </CardHeader>
    <CardContent>{children}</CardContent>
  </Card>
);

/** Where the task stands, in the client's words: the step it is on (0-3) and what happens next. */
function standing(task: ClientTaskDetail): { step: number; next: string } {
  const latest = task.approvals?.[0];
  if (task.status === 'completed')
    return { step: 3, next: task.completed_at ? `Finished on ${shortDate(task.completed_at)}.` : 'This work is finished.' };
  if (task.approvals?.some((a) => a.can_answer))
    return { step: 2, next: 'Your answer is needed. Look at the work below, then approve it or send it for rework.' };
  if (latest?.status === 'rejected') return { step: 1, next: 'You asked for rework. The team is on it, and the new version will show up here.' };
  if (latest?.status === 'approved') return { step: 2, next: 'You approved it. The team is finishing the sign-off.' };
  const due = task.due_date ? ` It is expected by ${shortDay(task.due_date)}.` : '';
  return task.status === 'pending' ? { step: 0, next: `The team has not started this yet.${due}` } : { step: 1, next: `The team is working on this.${due}` };
}

const STEPS = ['Planned', 'In progress', 'Your approval', 'Completed'];

const Progress: React.FC<{ task: ClientTaskDetail }> = ({ task }) => {
  const { step, next } = standing(task);
  return (
    <Card>
      <CardContent className="space-y-4 pt-5">
        <ol aria-label="Progress" className="grid grid-cols-4 gap-2">
          {STEPS.map((label, i) => {
            const done = i < step || step === 3;
            return (
              <li key={label} aria-current={i === step ? 'step' : undefined} className="min-w-0">
                <span className={`block h-1.5 rounded-full ${done || i === step ? 'bg-[var(--tm-primary)]' : 'bg-[var(--tm-neutral-bg)]'}`} />
                <span className={`mt-2 flex items-center gap-1 text-[12px] ${i === step ? 'font-bold text-[var(--tm-ink)]' : 'font-semibold text-[var(--tm-ink-muted)]'}`}>
                  {done && <Check aria-hidden className="h-3.5 w-3.5 shrink-0" />}
                  <span className="truncate">{label}</span>
                </span>
              </li>
            );
          })}
        </ol>
        <p className="text-[14px] font-semibold text-[var(--tm-ink)]">{next}</p>
      </CardContent>
    </Card>
  );
};

/** One version the client was sent: the team's note, the files, and the answer (or the buttons to give it). */
const Version: React.FC<{ item: ClientApproval; onAnswered: () => void }> = ({ item, onAnswered }) => (
  <div className="space-y-3">
    <div className="flex items-start justify-between gap-3">
      <p className="text-[12.5px] font-semibold text-[var(--tm-ink-muted)]">
        {item.version ? `Version ${item.version} · ` : ''}
        {askedLine(item)}
      </p>
      <ApprovalStatusChip status={item.status} />
    </div>
    {item.note && <RichBody text={item.note} html={item.note_html} className="text-[14px] leading-relaxed text-[var(--tm-ink)]" />}
    <FileTiles files={item.files} />
    {item.reason && (
      <p className="whitespace-pre-wrap break-words rounded-[var(--tm-radius-md)] bg-[var(--tm-card-muted)] px-3.5 py-2.5 text-[13px] text-[var(--tm-ink-soft)]">
        <strong className="text-[var(--tm-ink)]">{item.decided_by?.name ?? 'Answer'}:</strong> {item.reason}
      </p>
    )}
    {(item.can_answer || item.can_rework) && <ClientAnswer item={item} onAnswered={onAnswered} />}
  </div>
);

const linkButton =
  'inline-flex h-9 items-center gap-1.5 rounded-full border border-[var(--tm-border)] px-3.5 text-[13px] font-semibold text-[var(--tm-ink)] hover:bg-[var(--tm-bg-sunken)]';

/** One task, as a client reads it: where it stands, the work to look at, what was asked for and who to talk to. */
export const ClientTaskPage: React.FC = () => {
  const { id = '' } = useParams();
  const { data: task, error, reload } = useClientData(id, () => clientWorkApi.task(id));

  if (!task) {
    return (
      <>
        <PageHeader title="Task" description="One task in your project." backTo="/client/work" />
        {error ? (
          <EmptyState icon={<CheckSquare className="h-6 w-6" />} title="This task is not available" description={error} />
        ) : (
          <SkeletonGrid count={2} />
        )}
      </>
    );
  }

  const [latest, ...earlier] = task.approvals ?? [];

  return (
    <>
      <PageHeader title={task.title} description={`${task.project.name} · ${task.subfolder.name}`} backTo="/client/work" actions={<WorkStatus status={task.status} />} />
      <Stagger className="space-y-6">
        <Progress task={task} />

        <div className="grid items-start gap-6 lg:grid-cols-12">
          <div className="space-y-6 lg:col-span-8">
            {task.deliverables.length > 0 && (
              <Section icon={<FileCheck2 className="h-4 w-4" />} title="Final files">
                <DeliveredList items={task.deliverables} />
              </Section>
            )}

            {latest && (
              <Section icon={<ShieldQuestion className="h-4 w-4" />} title={latest.can_answer ? 'Ready for your review' : 'Latest version sent to you'}>
                <Version item={latest} onAnswered={reload} />
              </Section>
            )}

            {(task.description || task.requirements.length > 0) && (
              <Section icon={<Info className="h-4 w-4" />} title="What this is about">
                {task.description_html ? (
                  <RichText html={task.description} />
                ) : (
                  <p className="whitespace-pre-wrap break-words text-[14px] leading-relaxed text-[var(--tm-ink)]">{task.description}</p>
                )}
                {task.requirements.length > 0 && (
                  <div className="mt-4 border-t border-[var(--tm-border)] pt-3">
                    <p className="text-[12px] font-semibold text-[var(--tm-ink-muted)]">Your requirement</p>
                    {task.requirements.map((r) => (
                      <div key={r.id} className="mt-1.5">
                        <Link to={`/client/subfolders?tab=requirements&item=${r.id}`} className="text-[14px] font-semibold text-[var(--tm-ink)] hover:underline">
                          {r.title}
                        </Link>
                        {r.details && <RichBody text={r.details} html={r.details_html} className="line-clamp-3 text-[12.5px] text-[var(--tm-ink-muted)]" />}
                      </div>
                    ))}
                  </div>
                )}
              </Section>
            )}

            {earlier.length > 0 && (
              <Section icon={<History className="h-4 w-4" />} title="Earlier versions and your feedback">
                <div className="divide-y divide-[var(--tm-border)]">
                  {earlier.map((a) => (
                    <div key={a.id} className="py-4 first:pt-0 last:pb-0">
                      <Version item={a} onAnswered={reload} />
                    </div>
                  ))}
                </div>
              </Section>
            )}
          </div>

          <div className="space-y-6 lg:col-span-4">
            <Section icon={<Users className="h-4 w-4" />} title="Who is working on it">
              <People people={task.assignees} />
              {task.due_date && task.status !== 'completed' && (
                <p className="mt-3 text-[13px] text-[var(--tm-ink-soft)]">Expected by {shortDay(task.due_date)}</p>
              )}
              <div className="mt-4 flex flex-wrap gap-2">
                <Link to="/client/chats" className={linkButton}>
                  <MessageSquare className="h-4 w-4" /> Message the team
                </Link>
                {task.assignees.length > 0 && (
                  <Link to={`/client/calendar?people=${task.assignees.map((p) => p.id).join(',')}`} className={linkButton}>
                    <CalendarPlus className="h-4 w-4" /> Book a meeting
                  </Link>
                )}
              </div>
            </Section>
          </div>
        </div>
      </Stagger>
    </>
  );
};
