import React from 'react';
import { Avatar } from '../../../components/ui/Avatar';

export interface Typer {
  id: string;
  name: string;
  avatar?: string | null;
}

/** The people typing in a chat, from the store's entries ({ userId: { name, avatar } }). */
export const typersFrom = (entries: Record<string, { name: string; avatar?: string | null }> | undefined): Typer[] =>
  Object.entries(entries ?? {}).map(([id, t]) => ({ id, name: t.name, avatar: t.avatar }));

/** "Rahul is typing…", "Rahul and Priya are typing…", "Rahul, Priya and 2 others are typing…" (first names). */
export const typingText = (typers: Typer[], direct = false): string => {
  const names = typers.map((t) => t.name.split(' ')[0]);
  if (names.length === 0) return '';
  if (direct) return 'typing…';
  if (names.length === 1) return `${names[0]} is typing…`;
  if (names.length === 2) return `${names[0]} and ${names[1]} are typing…`;
  if (names.length === 3) return `${names[0]}, ${names[1]} and ${names[2]} are typing…`;
  return `${names[0]}, ${names[1]} and ${names.length - 2} others are typing…`;
};

/** Little avatars of whoever is typing (up to three, overlapping), bouncing dots and the words. Used in the chat header and the chat list. */
export const TypingNow: React.FC<{ typers: Typer[]; direct?: boolean; className?: string }> = ({ typers, direct = false, className = '' }) => {
  if (typers.length === 0) return null;
  return (
    <span className={`inline-flex min-w-0 items-center gap-1.5 font-semibold text-[var(--tm-success)] ${className}`} role="status">
      <span className="flex shrink-0 -space-x-1.5">
        {typers.slice(0, 3).map((t) => (
          <span key={t.id} className="rounded-full ring-2 ring-[var(--tm-card)]">
            <Avatar name={t.name} src={t.avatar ?? undefined} size="xs" />
          </span>
        ))}
      </span>
      <span className="truncate">{typingText(typers, direct)}</span>
      <span aria-hidden className="inline-flex shrink-0 gap-0.5">
        {[0, 1, 2].map((i) => (
          <span key={i} className="h-1 w-1 animate-bounce rounded-full bg-current" style={{ animationDelay: `${i * 120}ms` }} />
        ))}
      </span>
    </span>
  );
};
