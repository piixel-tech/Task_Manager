import React from 'react';
import { Link } from 'react-router-dom';
import { CalendarClock } from 'lucide-react';
import { Button } from '../../../components/ui/Button';

/** Where "Book a meeting" goes: the calendar, with these people already picked and their free times showing. */
export const bookLink = (ids: string[]) => `/client/calendar${ids.length ? `?people=${ids.join(',')}` : ''}`;

/** "Book a meeting" next to a team member (or several): opens the Calendar with them pre-selected. */
export const BookWith: React.FC<{ ids: string[]; label?: string; size?: 'sm' | 'md'; variant?: 'outline' | 'ghost' | 'solid' }> = ({ ids, label = 'Book a meeting', size = 'sm', variant = 'outline' }) => (
  <Link to={bookLink(ids)} aria-label={label} className="inline-flex">
    <Button type="button" size={size} variant={variant} leftIcon={<CalendarClock className="h-4 w-4" />}>
      {label}
    </Button>
  </Link>
);
