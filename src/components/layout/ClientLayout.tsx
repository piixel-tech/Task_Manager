import React, { useEffect } from 'react';
import { AppShell } from './AppShell';
import { useClientProjectStore, watchClientProjects } from '../../store/useClientProjectStore';

/** The client portal uses the same shell as the team; its header nav lists the portal sections. */
export const ClientLayout: React.FC = () => {
  // When the team changes what this client can see, the shell is rebuilt so nothing stale stays on screen.
  const version = useClientProjectStore((s) => s.version);
  useEffect(() => watchClientProjects(), []);
  return <AppShell key={version} />;
};
