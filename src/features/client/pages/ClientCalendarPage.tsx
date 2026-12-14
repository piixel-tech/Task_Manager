import React, { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { addDays, addMonths, eachDayOfInterval, endOfMonth, endOfWeek, format, isSameDay, isSameMonth, parseISO, startOfDay, startOfMonth, startOfWeek } from 'date-fns';
import { Calendar, ChevronLeft, ChevronRight, Clock } from 'lucide-react';
import { Button } from '../../../components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../components/ui/Card';
import { PageHeader } from '../../../components/ui/PageHeader';
import { SkeletonGrid } from '../../../components/ui/Skeleton';
import { portalApi, type CalendarEvent, type PortalProject } from '../../../services/http/portalApi';
import { MiniMonth, type MiniDay } from '../../calendar/components/MiniMonth';
import { BookingResponses } from '../../calendar/components/BookingAnswer';
import { MeetLink } from '../../google/MeetButtons';
import { ClientTeamPanel } from '../components/ClientTeamPanel';
import { ProjectGate } from '../components/ProjectGate';
import { useClientData } from '../useClientData';

type View = 'month' | 'week' | 'list';

/** The calendar is about meetings: a booking is confirmed as soon as it is made. */
const MEETING = { label: 'Meeting', color: 'var(--tm-info, var(--tm-ink))', soft: 'var(--tm-info-bg)' };

const iso = (d: Date) => format(d, 'yyyy-MM-dd');
const week = { weekStartsOn: 1 as const };
const eyebrow = 'text-[10.5px] font-bold uppercase tracking-[0.14em] text-[var(--tm-ink-muted)]';

/** The first and last day a view shows. */
export function rangeOf(view: View, anchor: Date): [Date, Date] {
  if (view === 'week') return [startOfWeek(anchor, week), endOfWeek(anchor, week)];
  if (view === 'list') return [startOfMonth(anchor), endOfMonth(anchor)];
  return [startOfWeek(startOfMonth(anchor), week), endOfWeek(endOfMonth(anchor), week)];
}

const EventRow: React.FC<{ event: CalendarEvent }> = ({ event: e }) => (
  <li className="rounded-[var(--tm-radius-md)] px-4 py-3" style={{ background: MEETING.soft }}>
    <div className="min-w-0">
      {e.start && (
        <span className="flex items-center gap-1.5 text-[12.5px] font-bold tabular-nums text-[var(--tm-ink-soft)]">
          <Clock className="h-3.5 w-3.5" />
          {format(parseISO(e.start), 'HH:mm')}
          {e.end && ` - ${format(parseISO(e.end), 'HH:mm')}`}
        </span>
      )}
      <span className="mt-0.5 block truncate text-[13px] font-bold text-[var(--tm-ink)]">{e.title}</span>
    </div>
    <MeetLink url={e.meet_url} className="mt-2 inline-block" />
    <BookingResponses bookingId={e.id} />
  </li>
);

const Dates: React.FC<{ project: PortalProject }> = ({ project }) => {
  const [params] = useSearchParams();
  const people = (params.get('people') ?? '').split(',').filter(Boolean); // from a "Book a meeting" link
  const [month, setMonth] = useState(() => startOfMonth(new Date()));
  const [selected, setSelected] = useState(() => startOfDay(new Date()));
  const [monthOpen, setMonthOpen] = useState(false); // phones: the month grid is hidden until asked for
  const [version, setVersion] = useState(0);
  const [from, to] = rangeOf('month', month);
  const gridDays = useMemo(() => eachDayOfInterval({ start: from, end: to }), [from.getTime(), to.getTime()]); // eslint-disable-line react-hooks/exhaustive-deps
  const { data, error } = useClientData(`${project.id}:${iso(from)}:${iso(to)}:${version}`, () => portalApi.calendar(project.id, iso(from), iso(to)));
  const events = (data ?? []).filter((e) => e.kind === 'meeting');
  const on = (day: Date) => events.filter((e) => e.date === iso(day));
  const dayEvents = on(selected);
  const upcoming = events.filter((e) => e.date >= iso(startOfDay(new Date())) && isSameMonth(parseISO(e.date), month));

  const changeMonth = (delta: number) => {
    const next = addMonths(month, delta);
    setMonth(next);
    setSelected(isSameMonth(next, new Date()) ? startOfDay(new Date()) : next);
  };
  const step = (n: number) => {
    const d = addDays(selected, n);
    setSelected(d);
    setMonth(startOfMonth(d));
  };

  const describeDay = (day: Date, inMonth: boolean): MiniDay => {
    const here = inMonth ? on(day) : [];
    const detail = here.length === 0 ? 'Nothing' : `${here.length} ${here.length === 1 ? 'meeting' : 'meetings'}`;
    return {
      label: `${format(day, 'EEEE d MMMM')}, ${detail.toLowerCase()}`,
      detail,
      dots: here.length ? [MEETING.color] : [],
      weekend: day.getDay() === 0 || day.getDay() === 6
    };
  };

  return (
    <>
      {error && <div className="tm-error px-4 py-3 text-xs font-semibold">{error}</div>}
      <ClientTeamPanel
        project={project}
        day={selected}
        onDay={(d) => {
          setSelected(startOfDay(d));
          setMonth(startOfMonth(d));
        }}
        meetings={dayEvents}
        initial={people}
        onBooked={() => setVersion((v) => v + 1)}
      />

      <div className="grid grid-cols-1 gap-6 break-words xl:grid-cols-[300px_minmax(0,1fr)]">
        <div className="min-w-0 space-y-6 max-md:contents md:max-xl:order-last">
          <MiniMonth
            className={`max-md:order-1 ${monthOpen ? '' : 'max-md:hidden'}`}
            month={month}
            days={gridDays}
            selected={selected}
            loading={!data && !error}
            onPick={(d) => {
              setSelected(startOfDay(d));
              if (!isSameMonth(d, month)) setMonth(startOfMonth(d));
            }}
            onMonth={changeMonth}
            onToday={() => {
              setMonth(startOfMonth(new Date()));
              setSelected(startOfDay(new Date()));
            }}
            describe={describeDay}
          />
        </div>

        <div className="min-w-0 space-y-6 max-md:order-2">
          {/* Phones: step through the days; the month grid opens from the button */}
          <div className="flex items-center gap-2 md:hidden">
            <Button variant="outline" size="sm" aria-label="Previous day" onClick={() => step(-1)}>
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <span className="min-w-0 flex-1 truncate text-center text-[14px] font-extrabold text-[var(--tm-ink)]">{format(selected, 'EEE, d MMM')}</span>
            <Button variant="outline" size="sm" aria-label="Next day" onClick={() => step(1)}>
              <ChevronRight className="h-4 w-4" />
            </Button>
            <Button variant={monthOpen ? 'solid' : 'outline'} size="sm" aria-expanded={monthOpen} onClick={() => setMonthOpen((o) => !o)}>
              Month
            </Button>
          </div>
          {!data && !error ? (
            <SkeletonGrid count={2} />
          ) : (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <Card>
                <CardHeader>
                  <div className="min-w-0">
                    <CardTitle className="text-base font-extrabold">{format(selected, 'EEEE, d MMMM')}</CardTitle>
                    <CardDescription>Your meetings on this day.</CardDescription>
                  </div>
                </CardHeader>
                <CardContent>
                  <h4 className={`mb-2 ${eyebrow}`}>On this day</h4>
                  {dayEvents.length === 0 ? (
                    <p className="rounded-[var(--tm-radius-md)] bg-[var(--tm-card-muted)] px-4 py-5 text-center text-[13px] text-[var(--tm-ink-muted)]">No meetings on this day.</p>
                  ) : (
                    <ul className="space-y-2">
                      {dayEvents.map((e) => (
                        <EventRow key={e.id} event={e} />
                      ))}
                    </ul>
                  )}
                </CardContent>
              </Card>
              <Card>
                <CardHeader>
                  <div className="min-w-0">
                    <CardTitle className="text-base font-extrabold">Meetings in {format(month, 'MMMM')}</CardTitle>
                    <CardDescription>The ones still to come.</CardDescription>
                  </div>
                </CardHeader>
                <CardContent>
                  {upcoming.length === 0 ? (
                    <p className="flex items-center justify-center gap-2 rounded-[var(--tm-radius-md)] bg-[var(--tm-card-muted)] px-4 py-5 text-center text-[13px] text-[var(--tm-ink-muted)]">
                      <Calendar className="h-4 w-4" /> No meetings coming up. Pick people above to book one.
                    </p>
                  ) : (
                    <ul className="space-y-4">
                      {[...new Set(upcoming.map((e) => e.date))].map((d) => (
                        <li key={d}>
                          <p className={`mb-1.5 text-[12.5px] font-extrabold ${isSameDay(parseISO(d), new Date()) ? 'text-[var(--tm-primary-dark)]' : 'text-[var(--tm-ink-soft)]'}`}>{format(parseISO(d), 'EEE d MMM')}</p>
                          <ul className="space-y-2">
                            {upcoming.filter((e) => e.date === d).map((e) => (
                              <EventRow key={e.id} event={e} />
                            ))}
                          </ul>
                        </li>
                      ))}
                    </ul>
                  )}
                </CardContent>
              </Card>
            </div>
          )}
        </div>
      </div>
    </>
  );
};

/** A client's meetings. Nothing about the team's days.
 *  Same layout, month widget and phone behaviour as the team calendar. */
export const ClientCalendarPage: React.FC = () => (
  <>
    <PageHeader title="Calendar" description="Your meetings with the team." />
    <ProjectGate icon={<Calendar className="h-6 w-6" />}>{(project) => <Dates key={project.id} project={project} />}</ProjectGate>
  </>
);
