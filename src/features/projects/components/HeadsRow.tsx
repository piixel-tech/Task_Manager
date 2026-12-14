import React, { useEffect, useRef, useState } from 'react';
import { Avatar } from '../../../components/ui/Avatar';
import { AvatarStack } from '../../../components/ui/AvatarStack';
import { HeadBadge } from '../../../components/ui/HeadBadge';
import type { UserBrief } from '../../../services/http/projectApi';

/**
 * A subfolder card's heads on one compact row: stacked avatars, then "Heads: Kanisha, Durgesh +2".
 * One head reads "Name · Head". Hover (desktop) or tap (phone) lists every head in a small popover.
 */
export const HeadsRow: React.FC<{ heads: UserBrief[] }> = ({ heads }) => {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);

  if (heads.length === 0) return null;
  const first = (n: string) => n.trim().split(/\s+/)[0] || n;
  const text =
    heads.length === 1
      ? `${heads[0].name} · Head`
      : `Heads: ${heads.slice(0, 2).map((h) => first(h.name)).join(', ')}${heads.length > 2 ? ` +${heads.length - 2}` : ''}`;

  return (
    <div
      ref={ref}
      className="relative flex h-6 min-w-0 max-w-full items-center"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-label={`Heads: ${heads.map((h) => h.name).join(', ')}`}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((o) => !o);
        }}
        onKeyDown={(e) => e.stopPropagation()}
        className="flex min-w-0 max-w-full items-center gap-2 rounded-full outline-none focus-visible:shadow-glow"
      >
        <AvatarStack people={heads.map((h) => ({ id: h.id, name: h.name, avatarUrl: h.avatar_url ?? undefined }))} max={3} size="xs" spreadOnHover={false} />
        <span className="truncate text-[12px] font-semibold text-[var(--tm-ink)]">{text}</span>
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Heads"
          onClick={(e) => e.stopPropagation()}
          className="glass-strong absolute left-1/2 top-full z-30 mt-1 w-max min-w-[170px] max-w-[240px] -translate-x-1/2 space-y-1.5 rounded-[var(--tm-radius-md)] p-2.5 text-left"
        >
          {heads.map((h) => (
            <div key={h.id} className="flex items-center gap-2">
              <Avatar name={h.name} src={h.avatar_url ?? undefined} size="xs" />
              <span className="min-w-0 flex-1 truncate text-[12.5px] font-semibold text-[var(--tm-ink)]">{h.name}</span>
              <HeadBadge />
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
