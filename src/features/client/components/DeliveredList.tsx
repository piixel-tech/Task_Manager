import React from 'react';
import { Link } from 'react-router-dom';
import { Link2 } from 'lucide-react';
import { AssetDownloadButton } from '../../../components/ui/AssetDownloadButton';
import { FileChip } from '../../../components/ui/ItemCard';
import type { DeliveredFile } from '../../../services/http/clientWorkApi';
import { assetApi } from '../../../services/http/taskApi';
import { toast } from '../../../store/useToastStore';
import { deliverableLink, shortDate } from '../format';

/** Final files: tap to preview (or open a link), download uploads. `showTask` names the task each came from. */
export const DeliveredList: React.FC<{ items: DeliveredFile[]; showTask?: boolean }> = ({ items, showTask }) => {
  const siblings = items.map((i) => i.file);
  const open = (i: DeliveredFile) => assetApi.open(i.file, siblings).catch((err: Error) => toast.error('Could not open the file', err.message));
  return (
    <ul className="divide-y divide-[var(--tm-border)]">
      {items.map((i) => (
        <li key={`${i.task_id ?? i.deliverable_id}-${i.file.id}`} className="flex items-center justify-between gap-3 py-2.5">
          <div className="min-w-0">
            <FileChip name={i.file.name} kind={i.file.kind} onOpen={() => void open(i)} />
            <p className="mt-1 truncate text-[12px] text-[var(--tm-ink-muted)]">
              {showTask && (
                <>
                  <Link
                    to={i.task_id ? `/client/work/${i.task_id}` : deliverableLink(i.subfolder.id, i.month ?? '', i.deliverable_id ?? '')}
                    className="font-semibold text-[var(--tm-ink-soft)] hover:underline">
                    {i.task_title}
                  </Link>
                  {' · '}
                </>
              )}
              {i.subfolder.name} · {shortDate(i.delivered_at)}
            </p>
          </div>
          {i.file.kind === 'link' ? (
            <Link2 aria-hidden className="h-4 w-4 shrink-0 text-[var(--tm-ink-muted)]" />
          ) : (
            <AssetDownloadButton asset={i.file} />
          )}
        </li>
      ))}
    </ul>
  );
};
