import React from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';

/** Old links (bookmarks, earlier notifications) to /client/requirements open the Requirements tab of the project's folders. */
export const RequirementsRedirect: React.FC = () => {
  const [params] = useSearchParams();
  const next = new URLSearchParams({ tab: 'requirements' });
  const item = params.get('item');
  if (item) next.set('item', item);
  return <Navigate to={`/client/subfolders?${next}`} replace />;
};

/** Old links to /client/deliverables open the Deliverables tab of that subfolder. */
export const DeliverablesRedirect: React.FC = () => {
  const [params] = useSearchParams();
  const folder = params.get('subfolder');
  const next = new URLSearchParams({ tab: 'deliverables' });
  for (const key of ['month', 'item']) {
    const v = params.get(key);
    if (v) next.set(key, v);
  }
  return <Navigate to={folder ? `/client/subfolders/${folder}?${next}` : '/client/subfolders'} replace />;
};
