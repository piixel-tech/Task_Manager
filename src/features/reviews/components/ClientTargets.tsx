import React from 'react';
import { Avatar } from '../../../components/ui/Avatar';
import type { ClientChoice } from '../../../services/http/reviewApi';

interface Props {
  clients: ClientChoice[];
  picked: string[];
  onPicked: (ids: string[]) => void;
  error?: string;
}

/** Which of the project's clients to ask (all by default). */
export const ClientTargets: React.FC<Props> = ({ clients, picked, onPicked, error }) => (
  <div className="space-y-3 rounded-[var(--tm-radius-md)] bg-[var(--tm-card-muted)] p-4">
    <fieldset data-field="clients" className="space-y-2">
      <legend className="mb-1.5 text-[12px] font-semibold text-[var(--tm-ink-soft)]">Client users (any one of them can approve)</legend>
      {clients.map((c) => (
        <label key={c.id} className="flex cursor-pointer items-center gap-2.5 text-[13px] font-semibold text-[var(--tm-ink)]">
          <input
            type="checkbox"
            className="h-4 w-4"
            checked={picked.includes(c.id)}
            onChange={(e) => onPicked(e.target.checked ? [...picked, c.id] : picked.filter((i) => i !== c.id))}
          />
          <Avatar name={c.name} src={c.avatar_url ?? undefined} size="xs" />
          <span className="truncate">{c.name}</span>
          {c.client_company && <span className="truncate text-[12px] font-normal text-[var(--tm-ink-muted)]">{c.client_company}</span>}
        </label>
      ))}
      {error && <p className="text-[12px] font-semibold text-[var(--tm-danger)]">{error}</p>}
    </fieldset>
  </div>
);
