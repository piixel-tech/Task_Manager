import React from 'react';
import { useNavigate } from 'react-router-dom';
import { FolderCard } from '../../../components/ui/FolderCard';
import { ProgressBar } from '../../../components/ui/ProgressRing';
import { useSelectedClientProject } from '../../../store/useClientProjectStore';
import type { ClientSubfolder } from '../../../services/http/clientWorkApi';
import { HeadsRow } from '../../projects/components/HeadsRow';
import { shortDate, shortDay } from '../format';

/** One folder per subfolder: who heads it, how far it is, and what is coming. */
export const SubfolderFolders: React.FC<{ subfolders: ClientSubfolder[] }> = ({ subfolders }) => {
  const navigate = useNavigate();
  const project = useSelectedClientProject();
  return (
    <div className="grid grid-cols-2 gap-6 md:grid-cols-3 xl:grid-cols-4 max-sm:gap-2.5">
      {subfolders.map((s) => (
        <FolderCard
          key={s.id}
          title={s.name}
          subtitle={`${s.counts.pending + s.counts.in_progress + s.counts.completed} tasks`}
          people={s.heads.map((h) => ({ id: h.id, name: h.name, avatarUrl: h.avatar_url ?? undefined }))}
          badge={
            s.waiting_approvals > 0 ? (
              <span className="rounded-full bg-[var(--tm-accent)] px-2 py-0.5 text-[11px] font-bold text-[var(--tm-accent-ink)]">
                {s.waiting_approvals} to approve
              </span>
            ) : undefined
          }
          footer={
            <div className="mt-2 space-y-1.5 text-[11.5px] font-medium text-[var(--tm-ink-muted)]">
              <HeadsRow heads={s.heads.map((h) => ({ ...h, role: 'employee', company_id: null }))} />
              <div className="flex items-center gap-2">
                <ProgressBar value={s.counts.progress} height={6} />
                <span className="font-bold tabular-nums text-[var(--tm-ink-soft)]">{s.counts.progress}%</span>
              </div>
              <p>
                {s.counts.pending} pending · {s.counts.in_progress} in progress · {s.counts.completed} completed
              </p>
              <p>{s.next_deadline ? `Next deadline ${shortDay(s.next_deadline)}` : 'No deadline ahead'}</p>
              <p>{s.updated_at ? `Updated ${shortDate(s.updated_at)}` : 'Nothing yet'}</p>
            </div>
          }
          onClick={() => navigate(project ? `/client/projects/${project.id}/subfolders/${s.id}` : `/client/subfolders/${s.id}`)}
        />
      ))}
    </div>
  );
};
