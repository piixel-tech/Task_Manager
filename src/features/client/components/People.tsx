import React from 'react';
import { Avatar } from '../../../components/ui/Avatar';
import { AvatarStack } from '../../../components/ui/AvatarStack';
import type { ClientPerson } from '../../../services/http/clientWorkApi';

/** One person by photo and name; several as a stack with the first name and how many more. */
export const People: React.FC<{ people: ClientPerson[]; none?: string }> = ({ people, none = 'Nobody yet' }) => {
  if (people.length === 0) return <span className="text-[12px] text-[var(--tm-ink-muted)]">{none}</span>;
  const [first, ...rest] = people;
  return (
    <span className="flex min-w-0 items-center gap-2">
      {rest.length === 0 ? (
        <Avatar name={first.name} src={first.avatar_url ?? undefined} size="xs" />
      ) : (
        <AvatarStack size="xs" people={people.map((p) => ({ id: p.id, name: p.name, avatarUrl: p.avatar_url ?? undefined }))} />
      )}
      <span className="truncate text-[12px] font-semibold text-[var(--tm-ink-soft)]">
        {first.name}
        {rest.length > 0 ? ` +${rest.length}` : ''}
      </span>
    </span>
  );
};
