import React, { useState } from 'react';
import { History, Link2, Trash2 } from 'lucide-react';
import { AssetDownloadButton } from '../../../components/ui/AssetDownloadButton';
import { Button } from '../../../components/ui/Button';
import { FileChip } from '../../../components/ui/ItemCard';
import { type FinalVersion } from '../../../services/http/deliverableApi';
import { assetApi } from '../../../services/http/taskApi';
import { toast } from '../../../store/useToastStore';
import { formatDate } from '../../../utils/time';

/** A deliverable's final files: the current version, with the earlier ones behind "Version history". Tap to preview or open a link. */
export const FinalVersions: React.FC<{ versions: FinalVersion[]; onRemove?: (version: FinalVersion) => void }> = ({ versions, onRemove }) => {
  const [history, setHistory] = useState(false);
  if (versions.length === 0) return null;
  const shown = history ? versions : versions.slice(0, 1);

  return (
    <div className="space-y-2">
      <ul className="space-y-2">
        {shown.map((v, index) => (
          <li key={v.id} className="rounded-[var(--tm-radius-sm)] border border-[var(--tm-border)] bg-[var(--tm-card)] px-3.5 py-3">
            <div className="flex items-start justify-between gap-2">
              <p className="text-[12px] leading-snug text-[var(--tm-ink-muted)]">
                <span className="font-bold text-[var(--tm-ink-soft)]">
                  Version {v.number}
                  {index === 0 && versions.length > 1 ? ' · current' : ''}
                </span>
                {' · '}
                {formatDate(v.uploaded_at, 'MMM d, h:mm a')}
                {v.uploaded_by && ` · ${v.uploaded_by.name}`}
              </p>
              {onRemove && v.can_delete && (
                <Button variant="ghost" size="sm" aria-label={`Delete version ${v.number}`} onClick={() => onRemove(v)}>
                  <Trash2 className="h-4 w-4 text-[var(--tm-danger)]" />
                </Button>
              )}
            </div>
            {v.note && <p className="whitespace-pre-wrap break-words text-[12.5px] text-[var(--tm-ink)]">{v.note}</p>}
            <ul className="mt-1.5 space-y-1.5">
              {v.files.map((file) => (
                <li key={file.id} className="flex items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                  <FileChip
                    name={file.name}
                    kind={file.kind}
                    onOpen={() => void assetApi.open(file, v.files).catch((err: Error) => toast.error('Could not open the file', err.message))}
                  />
                  </div>
                  {file.kind === 'link' ? <Link2 aria-hidden className="h-4 w-4 shrink-0 text-[var(--tm-ink-muted)]" /> : <AssetDownloadButton asset={file} />}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
      {versions.length > 1 && (
        <Button variant="ghost" size="sm" aria-expanded={history} onClick={() => setHistory((h) => !h)} leftIcon={<History className="h-4 w-4" />}>
          {history ? 'Hide earlier versions' : `Version history (${versions.length})`}
        </Button>
      )}
    </div>
  );
};
