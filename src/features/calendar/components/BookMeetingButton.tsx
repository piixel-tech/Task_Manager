import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, CalendarPlus, Search } from 'lucide-react';
import { Avatar } from '../../../components/ui/Avatar';
import { Button, type ButtonProps } from '../../../components/ui/Button';
import { Modal } from '../../../components/ui/Modal';
import { useAuthStore } from '../../../store/authStore';
import { useDailyStatusStore } from '../../../store/useDailyStatusStore';

/**
 * "Book a meeting": opens a small picker of the team; choosing someone goes to their calendar, scrolled to "Book a slot".
 * Shared by the admin and employee dashboards.
 */
export const BookMeetingButton: React.FC<{ variant?: ButtonProps['variant']; size?: ButtonProps['size'] }> = ({ variant = 'ghostDark', size = 'sm' }) => {
  const navigate = useNavigate();
  const me = useAuthStore((s) => s.user);
  const { overview, overviewLoaded, loadOverview } = useDailyStatusStore();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const prefix = me?.role === 'admin' ? '/admin' : '/app';

  useEffect(() => {
    if (open && !overviewLoaded) void loadOverview();
  }, [open, overviewLoaded, loadOverview]);

  const people = useMemo(() => {
    const q = query.trim().toLowerCase();
    return overview.filter((p) => p.user_id !== me?.id && (!q || p.name.toLowerCase().includes(q) || (p.title ?? '').toLowerCase().includes(q)));
  }, [overview, me?.id, query]);

  const close = () => {
    setOpen(false);
    setQuery('');
  };
  const pick = (userId: string) => {
    close();
    navigate(`${prefix}/calendar/${userId}#book`);
  };

  return (
    <>
      <Button size={size} variant={variant} leftIcon={<CalendarPlus className="h-4 w-4" />} onClick={() => setOpen(true)}>
        Book a meeting
      </Button>
      <Modal isOpen={open} onClose={close} title="Book a meeting" description="Pick who you want to meet, then choose a free slot on their calendar." maxWidth="sm">
        {/* room for the 4px focus glow: the modal body scrolls, so it would clip it at the top and sides */}
        <div className="-mx-1.5 px-1.5 pt-1.5 pb-1">
        <label className="flex h-11 items-center gap-2.5 rounded-full border border-[var(--tm-border)] bg-[var(--tm-card)] px-4 text-[var(--tm-ink-muted)] transition-[border-color,box-shadow] focus-within:border-[var(--tm-primary)] focus-within:shadow-glow">
          <Search className="h-4 w-4 shrink-0" />
          <input
            autoFocus
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by name or role"
            aria-label="Search people"
            className="min-w-0 flex-1 bg-transparent text-[14px] font-medium text-[var(--tm-ink)] outline-none placeholder:text-[var(--tm-ink-muted)]"
          />
        </label>
        </div>
        <p className="mb-1.5 mt-3 px-1 text-[11px] font-semibold uppercase tracking-[0.1em] text-[var(--tm-ink-muted)]">
          {overviewLoaded ? `${people.length} ${people.length === 1 ? 'person' : 'people'}` : 'People'}
        </p>
        <ul aria-label="People" className="max-h-72 space-y-0.5 overflow-y-auto">
          {!overviewLoaded && <li className="px-3 py-6 text-center text-[13px] text-[var(--tm-ink-muted)]">Loading…</li>}
          {overviewLoaded && people.length === 0 && <li className="px-3 py-6 text-center text-[13px] text-[var(--tm-ink-muted)]">No one found.</li>}
          {people.map((p) => (
            <li key={p.user_id}>
              <button type="button" onClick={() => pick(p.user_id)} className="group flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition-colors hover:bg-[var(--tm-card-muted)] focus-visible:bg-[var(--tm-card-muted)]">
                <Avatar name={p.name} src={p.avatar_url ?? undefined} size="md" />
                <span className="min-w-0 flex-1 leading-tight">
                  <span className="block truncate text-[13.5px] font-bold text-[var(--tm-ink)]">{p.name}</span>
                  {p.title && <span className="mt-0.5 block truncate text-[12px] text-[var(--tm-ink-muted)]">{p.title}</span>}
                </span>
                <ArrowRight className="h-4 w-4 shrink-0 -translate-x-1 text-[var(--tm-ink-muted)] opacity-0 transition group-hover:translate-x-0 group-hover:opacity-100 group-focus-visible:translate-x-0 group-focus-visible:opacity-100" />
              </button>
            </li>
          ))}
        </ul>
      </Modal>
    </>
  );
};
