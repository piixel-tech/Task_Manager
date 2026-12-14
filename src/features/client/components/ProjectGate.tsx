import React from 'react';
import { EmptyState } from '../../../components/ui/EmptyState';
import { SkeletonGrid } from '../../../components/ui/Skeleton';
import type { PortalProject } from '../../../services/http/portalApi';
import { useClientProjectStore, useSelectedClientProject } from '../../../store/useClientProjectStore';

/** Renders for the project the switcher shows, once the client's projects have arrived. */
export const ProjectGate: React.FC<{ icon: React.ReactNode; children: (project: PortalProject) => React.ReactNode }> = ({ icon, children }) => {
  const loaded = useClientProjectStore((s) => s.projects !== null);
  const error = useClientProjectStore((s) => s.error);
  const project = useSelectedClientProject();
  if (error && !loaded) return <div className="tm-error px-4 py-3 text-xs font-semibold">{error}</div>;
  if (!loaded) return <SkeletonGrid count={2} />;
  if (!project) return <EmptyState icon={icon} title="No project yet" description="Once you are added to a project it shows up here." />;
  return <>{children(project)}</>;
};
