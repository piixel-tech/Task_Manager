import React from 'react';
import { Link } from 'react-router-dom';
import { useAuthStore } from '../../store/authStore';
import { calendarPath, profilePath } from '../../features/settings/settingsMenu';

/** Wrap anyone's avatar or name to make it open their profile view. Renders plain children if there is no person to open. */
export const PersonLink: React.FC<{ userId?: string | null; className?: string; to?: 'profile' | 'calendar'; children: React.ReactNode }> = ({
  userId,
  to = 'profile',
  className = '',
  children
}) => {
  const role = useAuthStore((s) => s.user?.role);
  if (!userId) return <>{children}</>;
  return (
    <Link
      to={to === 'calendar' ? calendarPath(role, userId) : profilePath(role, userId)}
      onClick={(e) => e.stopPropagation()} // a person inside a clickable row opens the profile, not the row
      className={`max-lg:relative max-lg:after:absolute max-lg:after:-inset-2 max-lg:after:content-[''] rounded-full outline-none focus-visible:ring-2 focus-visible:ring-[var(--tm-primary)] hover:underline ${className}`}
    >
      {children}
    </Link>
  );
};
