import { FadeIn } from '../../components/ui/FadeIn';
import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { differenceInCalendarDays, differenceInMonths, differenceInYears, parseISO } from 'date-fns';
import { Cake, CalendarDays, Goal, Pencil, Sparkles } from 'lucide-react';
import { Avatar } from '../../components/ui/Avatar';
import { Button } from '../../components/ui/Button';
import { SkeletonRows } from '../../components/ui/Skeleton';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../components/ui/Card';
import { PageHeader } from '../../components/ui/PageHeader';
import { StatusChip } from '../../components/ui/StatusChip';
import { personApi, type PersonProfile } from '../../services/http/personApi';
import { useAuthStore } from '../../store/authStore';
import { statusMeta } from '../status/statusMeta';
import { basePath } from '../settings/settingsMenu';

/** "MM-DD" as "14 March" (the year is never part of it). */
const birthdayText = (mmdd: string): string => {
  const m = /^(\d{2})-(\d{2})$/.exec(mmdd);
  return m ? `${Number(m[2])} ${new Date(2024, Number(m[1]) - 1, 1).toLocaleString('en-GB', { month: 'long' })}` : '';
};

/** "today", "5 days ago", "3 months ago" or "2 years ago" for a joining date. */
const joinedAgo = (ymd: string): string => {
  const d = parseISO(ymd);
  const now = new Date();
  const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'} ago`;
  const years = differenceInYears(now, d);
  if (years >= 1) return plural(years, 'year');
  const months = differenceInMonths(now, d);
  if (months >= 1) return plural(months, 'month');
  const days = differenceInCalendarDays(now, d);
  return days <= 0 ? 'today' : plural(days, 'day');
};

const ROLE_LABEL = { admin: 'Admin', employee: 'Team member', client: 'Client' } as const;

/** Anyone's profile: the same page whether the viewer is an admin, an employee or a client. */
export const PersonProfilePage: React.FC = () => {
  const { userId = '' } = useParams<{ userId: string }>();
  const me = useAuthStore((s) => s.user);
  const [person, setPerson] = useState<PersonProfile | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setPerson(null);
    setError(null);
    personApi
      .profile(userId)
      .then((p) => !cancelled && setPerson(p))
      .catch((err: Error) => !cancelled && setError(err.message));
    return () => {
      cancelled = true;
    };
  }, [userId]);

  if (error) return <div className="tm-error px-4 py-3 text-xs font-semibold">{error}</div>;
  if (!person) return <SkeletonRows count={3} />;

  const base = basePath(me?.role);
  const isMe = me?.id === person.id;
  const status = statusMeta(person.status);
  const isTeam = person.role !== 'client';
  // Staff open the person's calendar; a client's only calendar is booking time with their team.
  const calendarTo = me?.role === 'client' ? `/client/calendar?people=${person.id}` : `${base}/calendar/${person.id}`;

  return (
    <FadeIn>
      <PageHeader
        backTo={me?.role === 'admin' ? '/admin/users' : undefined}
        title={person.name}
        description={[person.title, person.company].filter(Boolean).join(' · ') || ROLE_LABEL[person.role]}
        actions={
          isMe ? (
            <Link to={`${base}/settings/profile`}>
              <Button variant="outline" leftIcon={<Pencil className="h-4 w-4" />}>
                Edit my profile
              </Button>
            </Link>
          ) : undefined
        }
      />

      <Card>
        <CardContent className="flex flex-col items-center gap-5 p-8 text-center sm:flex-row sm:text-left">
          <div className="rounded-full bg-[var(--tm-bg-sunken)] p-2.5">
            <Avatar name={person.name} src={person.avatar_url ?? undefined} size="2xl" focus={person.in_focus} ring />
          </div>
          <div className="min-w-0 space-y-2">
            <h2 className="text-xl font-extrabold text-[var(--tm-ink)]">{person.name}</h2>
            <p className="text-[13px] font-semibold text-[var(--tm-ink-muted)]">{person.title || ROLE_LABEL[person.role]}</p>
            <div className="flex flex-wrap items-center justify-center gap-2 sm:justify-start">
              <StatusChip tone="neutral">{ROLE_LABEL[person.role]}</StatusChip>
              {person.in_focus && (
                <StatusChip tone="primary">
                  <Goal className="mr-1 h-3 w-3" /> In focus mode
                </StatusChip>
              )}
            </div>
            {isTeam && (person.joined_on || person.birthday) && (
              <p className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[12.5px] text-[var(--tm-ink-muted)] sm:justify-start">
                {person.joined_on && (
                  <span className="inline-flex items-center gap-1.5">
                    <Sparkles className="h-3.5 w-3.5" /> Joined {joinedAgo(person.joined_on)}
                  </span>
                )}
                {person.birthday && birthdayText(person.birthday) && (
                  <span className="inline-flex items-center gap-1.5">
                    <Cake className="h-3.5 w-3.5" /> Birthday {birthdayText(person.birthday)}
                  </span>
                )}
              </p>
            )}
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <div className="min-w-0">
<CardTitle>About</CardTitle>
<CardDescription>Role, company and contact details.</CardDescription>
</div>
          </CardHeader>
          <CardContent>
            {person.bio ? (
              <p className="whitespace-pre-line text-[14px] leading-relaxed text-[var(--tm-ink-soft)]">{person.bio}</p>
            ) : (
              <p className="text-[13px] text-[var(--tm-ink-muted)]">{isMe ? 'Add a short bio in your profile settings.' : 'Nothing here yet.'}</p>
            )}
          </CardContent>
        </Card>

        {person.role !== 'admin' && ( // an admin has no daily status
          <Card>
            <CardHeader>
              <CardTitle>Today</CardTitle>
              <CardDescription>{isTeam ? 'Their status for today.' : 'Clients do not set a daily status.'}</CardDescription>
            </CardHeader>
            <CardContent>
              {isTeam && (
                <StatusChip tone={status?.tone ?? 'neutral'} dot>
                  {status ? status.label : 'No status set yet'}
                </StatusChip>
              )}
            </CardContent>
          </Card>
        )}
      </div>

      {isTeam && (
        <Card>
          <CardHeader>
            <CardTitle>Calendar</CardTitle>
            <CardDescription>
              {me?.role === 'client'
                ? 'Book a meeting with them from your project team.'
                : isMe
                  ? 'Your daily status, bookings and free slots.'
                  : 'Their status, bookings and free slots.'}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Link to={isMe || me?.role === 'client' ? calendarTo : `${calendarTo}#book`}>
              <Button variant="outline" leftIcon={<CalendarDays className="h-4 w-4" />}>
                {me?.role === 'client' ? 'Book a meeting' : isMe ? 'Open my calendar' : 'Open calendar'}
              </Button>
            </Link>
          </CardContent>
        </Card>
      )}
    </FadeIn>
  );
};
