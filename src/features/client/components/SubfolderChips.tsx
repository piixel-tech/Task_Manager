import React from 'react';
import { PillTabs } from '../../../components/ui/PillTabs';
import type { Ref } from '../../../services/http/portalApi';

/** "All subfolders" plus one chip per subfolder the client can see. `value` is '' for all. */
export const SubfolderChips: React.FC<{ subfolders: Ref[]; value: string; onChange: (id: string) => void }> = ({ subfolders, value, onChange }) => (
  <PillTabs
    activeTab={value || 'all'}
    onChange={(id) => onChange(id === 'all' ? '' : id)}
    tabs={[{ id: 'all', label: 'All subfolders' }, ...subfolders.map((s) => ({ id: s.id, label: s.name }))]}
  />
);
