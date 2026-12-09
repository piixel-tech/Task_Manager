import React, { useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { FolderTree } from 'lucide-react';
import { EmptyState } from '../../../components/ui/EmptyState';
import { PageHeader } from '../../../components/ui/PageHeader';
import { PillTabs } from '../../../components/ui/PillTabs';
import { SkeletonGrid } from '../../../components/ui/Skeleton';
import { clientWorkApi } from '../../../services/http/clientWorkApi';
import type { PortalProject } from '../../../services/http/portalApi';
import { useClientProjectStore, useSelectedClientProject } from '../../../store/useClientProjectStore';
import { ProjectGate } from '../components/ProjectGate';
import { SubfolderChips } from '../components/SubfolderChips';
import { SubfolderFolders } from '../components/SubfolderFolders';
import { useClientData } from '../useClientData';
import { ClientRequirementsTab } from './ClientRequirementsPage';

const ProjectSubfolders: React.FC<{ project: PortalProject }> = ({ project }) => {
  const [picked, setPicked] = useState('');
  const value = project.subfolders.some((s) => s.id === picked) ? picked : '';
  const { data, error } = useClientData(project.id, () => clientWorkApi.subfolders(project.id));
  const shown = (data ?? []).filter((s) => !value || s.id === value);
  return (
    <div className="space-y-6">
      <SubfolderChips subfolders={project.subfolders} value={value} onChange={setPicked} />
      {error && <div className="tm-error px-4 py-3 text-xs font-semibold">{error}</div>}
      {!data ? (
        error ? null : <SkeletonGrid count={3} />
      ) : shown.length === 0 ? (
        <EmptyState icon={<FolderTree className="h-6 w-6" />} title="Nothing here yet" description="The parts of this project show up here." />
      ) : (
        <SubfolderFolders subfolders={shown} />
      )}
    </div>
  );
};

/** The project's folder: its subfolders, and the project's requirements (each subfolder holds its own Work, Deliverables and Requirements). */
export const ClientSubfoldersPage: React.FC = () => {
  const { projectId } = useParams();
  const select = useClientProjectStore((s) => s.select);
  const known = useClientProjectStore((s) => s.projects?.some((p) => p.id === projectId));
  React.useEffect(() => {
    if (projectId && known) select(projectId); // the link names the folder: the switcher follows it
  }, [projectId, known, select]);
  const project = useSelectedClientProject();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'requirements' ? 'requirements' : 'subfolders';
  return (
    <>
      <PageHeader backTo="/client/projects" title={project?.name ?? 'Project'} description="The parts of your project. Each subfolder holds its own work, deliverables and mid-way changes." />
      <PillTabs
        activeTab={tab}
        onChange={(t) => setParams(t === 'requirements' ? { tab: t } : {}, { replace: true })}
        tabs={[
          { id: 'subfolders', label: 'Subfolders' },
          { id: 'requirements', label: 'Requirements' }
        ]}
      />
      {tab === 'requirements' ? (
        <ClientRequirementsTab />
      ) : (
        <ProjectGate icon={<FolderTree className="h-6 w-6" />}>{(p) => <ProjectSubfolders key={p.id} project={p} />}</ProjectGate>
      )}
    </>
  );
};
