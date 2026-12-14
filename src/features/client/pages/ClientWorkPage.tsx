import React, { useState } from 'react';
import { CheckSquare } from 'lucide-react';
import { PageHeader } from '../../../components/ui/PageHeader';
import { SkeletonGrid } from '../../../components/ui/Skeleton';
import { clientWorkApi } from '../../../services/http/clientWorkApi';
import type { PortalProject } from '../../../services/http/portalApi';
import { useSelectedClientProject } from '../../../store/useClientProjectStore';
import { ProjectGate } from '../components/ProjectGate';
import { SubfolderChips } from '../components/SubfolderChips';
import { WorkView } from '../components/WorkView';
import { useClientData } from '../useClientData';

const ProjectWork: React.FC<{ project: PortalProject }> = ({ project }) => {
  const [picked, setPicked] = useState('');
  const value = project.subfolders.some((s) => s.id === picked) ? picked : '';
  const { data, error } = useClientData(project.id, () => clientWorkApi.tasks(project.id));
  return (
    <div className="space-y-6">
      <SubfolderChips subfolders={project.subfolders} value={value} onChange={setPicked} />
      {error && <div className="tm-error px-4 py-3 text-xs font-semibold">{error}</div>}
      {data ? <WorkView tasks={data} subfolderId={value} /> : error ? null : <SkeletonGrid count={3} />}
    </div>
  );
};

/** Everything the team is doing in the project, read-only. */
export const ClientWorkPage: React.FC = () => {
  const project = useSelectedClientProject();
  return (
    <>
      <PageHeader title="Work" description={project ? `${project.name} · What the team is doing for you.` : 'What the team is doing for you.'} />
      <ProjectGate icon={<CheckSquare className="h-6 w-6" />}>{(p) => <ProjectWork key={p.id} project={p} />}</ProjectGate>
    </>
  );
};
