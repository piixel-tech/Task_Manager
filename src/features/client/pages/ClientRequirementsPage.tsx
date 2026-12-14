import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ClipboardList } from 'lucide-react';
import { useClientProjectStore } from '../../../store/useClientProjectStore';
import { Select } from '../../../components/ui/Select';
import { EmptyState } from '../../../components/ui/EmptyState';
import { SkeletonGrid } from '../../../components/ui/Skeleton';
import { FadeIn } from '../../../components/ui/FadeIn';
import { portalApi, type PortalProject } from '../../../services/http/portalApi';
import { requirementApi } from '../../../services/http/requirementApi';
import { RequirementsPanel } from '../../requirements/components/RequirementsPanel';

/** What the client has asked for, as a tab of the project's folders: add to it, search it, and see how it has changed. */
export const ClientRequirementsTab: React.FC = () => {
  const [projects, setProjects] = useState<PortalProject[] | null>(null);
  const [projectId, setProjectId] = useState('');
  // The switcher in the rail moves this page to the same project.
  const switched = useClientProjectStore((s) => s.selectedId);
  useEffect(() => {
    if (projects?.some((p) => p.id === switched)) setProjectId(switched);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [switched]);
  const [error, setError] = useState<string | null>(null);
  // A notification may point at a requirement of another of their projects: go there.
  const [params] = useSearchParams();
  const asked = params.get('item');
  useEffect(() => {
    if (!asked || !projects) return;
    requirementApi
      .get(asked)
      .then((r) => {
        if (projects.some((p) => p.id === r.project_id)) {
          setProjectId(r.project_id);
          useClientProjectStore.getState().select(r.project_id);
        }
      })
      .catch(() => {});
  }, [asked, projects]);

  useEffect(() => {
    portalApi
      .projects()
      .then((p) => {
        setProjects(p);
        const picked = useClientProjectStore.getState().selectedId;
        setProjectId(p.some((x) => x.id === picked) ? picked : (p[0]?.id ?? ''));
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Could not load your projects'));
  }, []);

  const project = projects?.find((p) => p.id === projectId);

  return (
    <>
      {error && <div className="tm-error px-4 py-3 text-xs font-semibold">{error}</div>}
      {!projects ? (
        error ? null : <SkeletonGrid count={2} />
      ) : !project ? (
        <EmptyState icon={<ClipboardList className="h-6 w-6 text-[var(--tm-primary-dark)]" />} title="No project yet" description="Once you are added to a project you can record your requirements here." />
      ) : (
        <FadeIn>
          {projects.length > 1 && (
            <div className="sm:w-72">
              <Select label="Project" value={projectId} onChange={(e) => { setProjectId(e.target.value); useClientProjectStore.getState().select(e.target.value); }} options={projects.map((p) => ({ value: p.id, label: p.name }))} />
            </div>
          )}
          <RequirementsPanel key={project.id} projectId={project.id} subfolders={project.subfolders} />
        </FadeIn>
      )}
    </>
  );
};
