import React from 'react';
import { useNavigate } from 'react-router-dom';
import { FolderKanban } from 'lucide-react';
import { EmptyState } from '../../../components/ui/EmptyState';
import { FolderCard } from '../../../components/ui/FolderCard';
import { PageHeader } from '../../../components/ui/PageHeader';
import { SkeletonGrid } from '../../../components/ui/Skeleton';
import { useClientProjectStore } from '../../../store/useClientProjectStore';

/** Same first step as the team's Projects page: the folders (projects) you are on. Open one to see its subfolders. */
export const ClientProjectsPage: React.FC = () => {
  const navigate = useNavigate();
  const projects = useClientProjectStore((s) => s.projects);
  const error = useClientProjectStore((s) => s.error);
  const select = useClientProjectStore((s) => s.select);
  return (
    <>
      <PageHeader title="Projects" description="The projects you are part of. Open one to see its subfolders." />
      {error && !projects && <div className="tm-error px-4 py-3 text-xs font-semibold">{error}</div>}
      {!projects ? (
        error ? null : <SkeletonGrid count={3} />
      ) : projects.length === 0 ? (
        <EmptyState icon={<FolderKanban className="h-6 w-6 text-[var(--tm-primary-dark)]" />} title="No projects yet" description="Once you are added to a project it shows up here." />
      ) : (
        <div className="animate-fade-in">
          <div className="mb-3">
            <h2 className="text-[20px] font-bold text-[var(--tm-ink)]">Folders</h2>
            <p data-hint className="mt-0.5 text-[13px] text-[var(--tm-ink-muted)]">Your projects. Open one to see its subfolders.</p>
          </div>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
            {projects.map((p) => (
              <FolderCard
                key={p.id}
                title={p.name}
                subtitle={`${p.subfolders.length} subfolder${p.subfolders.length === 1 ? '' : 's'}`}
                people={p.team.slice(0, 5).map((t) => ({ id: t.user.id, name: t.user.name, avatarUrl: t.user.avatar_url ?? undefined }))}
                onClick={() => {
                  select(p.id);
                  navigate(`/client/projects/${p.id}`);
                }}
              />
            ))}
          </div>
        </div>
      )}
    </>
  );
};
