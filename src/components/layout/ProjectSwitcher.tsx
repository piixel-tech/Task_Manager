import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronsUpDown } from 'lucide-react';
import { useAuthStore } from '../../store/authStore';
import { useClientProjectStore } from '../../store/useClientProjectStore';

const initials = (name: string) =>
  name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();

/** A client with more than one project (nobody else sees a switcher). */
export const useHasProjectSwitcher = (): boolean => {
  const client = useAuthStore((s) => s.user?.role) === 'client';
  const many = useClientProjectStore((s) => (s.projects?.length ?? 0) > 1);
  return client && many;
};

/**
 * The client's project switcher. `rail` is the round button at the top of the desktop rail (the list opens beside it);
 * `drawer` sits in the phone and tablet menus (the list opens in place).
 */
export const ProjectSwitcher: React.FC<{ variant: 'rail' | 'drawer' | 'header' }> = ({ variant }) => {
  const shown = useHasProjectSwitcher();
  const projects = useClientProjectStore((s) => s.projects);
  const selectedId = useClientProjectStore((s) => s.selectedId);
  const select = useClientProjectStore((s) => s.select);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ left: 0, top: 0 });
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    const onDown = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
    };
  }, [open]);

  const current = projects?.find((p) => p.id === selectedId);
  if (!shown || !current) return null;

  const toggle = (e: React.MouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setPos({ left: r.right + 12, top: r.top });
    setOpen((o) => !o);
  };

  const list = projects!.map((p) => (
    <button
      key={p.id}
      type="button"
      role="menuitemradio"
      aria-checked={p.id === selectedId}
      onClick={() => {
        select(p.id);
        setOpen(false);
      }}
      className={`flex w-full items-center gap-3 rounded-full px-4 py-2.5 text-left text-[13.5px] font-bold transition-colors ${
        p.id === selectedId ? 'bg-[var(--tm-primary-soft)] text-[var(--tm-ink)]' : 'text-[var(--tm-ink-soft)] hover:bg-[var(--tm-bg-sunken)] hover:text-[var(--tm-ink)]'
      }`}
    >
      <span className="min-w-0 flex-1 truncate">{p.name}</span>
      {p.id === selectedId && <Check className="h-4 w-4 shrink-0" />}
    </button>
  ));

  return (
    <div ref={box} className={variant === 'rail' ? 'flex shrink-0 flex-col items-center' : variant === 'header' ? 'relative shrink-0 max-sm:hidden' : 'w-full'}>
      <button
        type="button"
        onClick={toggle}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Project: ${current.name}. Switch project`}
        title={current.name}
        className={
          variant === 'rail'
            ? 'grid h-11 w-11 place-items-center rounded-full bg-[var(--tm-solid)] text-[13px] font-extrabold text-[var(--tm-solid-ink)]'
            : variant === 'header'
              ? 'flex h-11 max-w-[220px] items-center gap-2 rounded-full border border-[var(--tm-border)] bg-[var(--tm-card)] px-4 text-[13px] font-bold text-[var(--tm-ink)] shadow-soft-xs'
              : 'flex w-full items-center gap-2 rounded-full bg-[var(--tm-card-muted)] px-4 py-2.5 text-[13.5px] font-bold text-[var(--tm-ink)]'
        }
      >
        {variant === 'rail' ? (
          initials(current.name)
        ) : (
          <>
            <span className="min-w-0 flex-1 truncate text-left">{current.name}</span>
            <ChevronsUpDown className="h-4 w-4 shrink-0 text-[var(--tm-ink-muted)]" />
          </>
        )}
      </button>
      {open && (
        <div
          role="menu"
          aria-label="Your projects"
          style={variant === 'rail' ? { left: pos.left, top: pos.top } : undefined}
          className={
            variant === 'rail'
              ? 'glass-strong fixed z-40 flex max-h-[60vh] w-[240px] flex-col gap-1 overflow-y-auto rounded-[24px] p-2'
              : variant === 'header'
              ? 'glass-strong absolute right-0 top-full z-40 mt-2 flex max-h-[60vh] w-[240px] flex-col gap-1 overflow-y-auto rounded-[24px] p-2'
              : 'mt-1.5 flex max-h-[40vh] flex-col gap-1 overflow-y-auto'
          }
        >
          {list}
        </div>
      )}
    </div>
  );
};
