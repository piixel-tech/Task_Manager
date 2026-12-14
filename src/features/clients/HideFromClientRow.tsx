import React from 'react';
import { EyeOff } from 'lucide-react';
import { Switch } from '../../components/ui/Switch';

/** The "Hide from client" setting, shared by the subfolder dialog and the task page. */
export const HideFromClientRow: React.FC<{ hidden: boolean; onChange: (hidden: boolean) => void; text: string }> = ({ hidden, onChange, text }) => (
  <div className="flex items-center justify-between gap-3 rounded-[var(--tm-radius-md)] bg-[var(--tm-card-muted)] px-4 py-3">
    <div className="flex min-w-0 items-center gap-3">
      <EyeOff className="h-4 w-4 shrink-0 text-[var(--tm-ink-muted)]" />
      <div className="min-w-0">
        <p className="text-[13px] font-bold text-[var(--tm-ink)]">Hide from client</p>
        <p className="text-[12px] text-[var(--tm-ink-muted)]">{text}</p>
      </div>
    </div>
    <Switch label="Hide from client" checked={hidden} onChange={onChange} />
  </div>
);
