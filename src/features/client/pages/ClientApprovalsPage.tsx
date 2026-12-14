import React from 'react';
import { useSearchParams } from 'react-router-dom';
import { CheckCircle2, ShieldQuestion, XCircle } from 'lucide-react';
import { PageHeader } from '../../../components/ui/PageHeader';
import { SkeletonGrid } from '../../../components/ui/Skeleton';
import { StatCard } from '../../../components/ui/StatCard';
import { clientWorkApi } from '../../../services/http/clientWorkApi';
import type { PortalProject } from '../../../services/http/portalApi';
import { useSelectedClientProject } from '../../../store/useClientProjectStore';
import { ApprovalsView } from '../components/ApprovalsView';
import { ProjectGate } from '../components/ProjectGate';
import { latestVersions } from '../format';
import { useClientData } from '../useClientData';

const ProjectApprovals: React.FC<{ project: PortalProject }> = ({ project }) => {
  const [params] = useSearchParams();
  const { data, error, reload } = useClientData(project.id, () => clientWorkApi.approvals(project.id));
  const items = data ?? [];
  const count = (s: string) => latestVersions(items).filter((i) => i.status === s).length;
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-3 max-sm:gap-2.5">
        <StatCard label="Waiting for you" value={count('pending')} icon={<ShieldQuestion className="h-5 w-5" />} tone="warn" hint="Need your yes or no" />
        <StatCard label="Approved" value={count('approved')} icon={<CheckCircle2 className="h-5 w-5" />} tone="ok" hint="Answered yes" />
        <StatCard label="Rework" value={count('rejected')} icon={<XCircle className="h-5 w-5" />} tone="bad" hint="Sent back" />
      </div>
      {error && <div className="tm-error px-4 py-3 text-xs font-semibold">{error}</div>}
      {!data ? error ? null : <SkeletonGrid count={3} /> : <ApprovalsView items={items} focusId={params.get('item') ?? undefined} onAnswered={reload} />}
    </div>
  );
};

/** What the team asked this client to approve, laid out like the team's Tasks page. Approve or Rework (with a reason) in the detail. */
export const ClientApprovalsPage: React.FC = () => {
  const project = useSelectedClientProject();
  return (
    <>
      <PageHeader title="Approvals" description={project ? `${project.name} · Work that needs your yes or no.` : 'Work that needs your yes or no.'} />
      <ProjectGate icon={<ShieldQuestion className="h-6 w-6" />}>{(p) => <ProjectApprovals key={p.id} project={p} />}</ProjectGate>
    </>
  );
};
