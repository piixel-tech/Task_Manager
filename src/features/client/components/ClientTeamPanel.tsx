import React, { useEffect, useMemo, useState } from 'react';
import { addDays, format, parseISO } from 'date-fns';
import { CalendarPlus, Expand } from 'lucide-react';
import { Avatar } from '../../../components/ui/Avatar';
import { Button } from '../../../components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../components/ui/Card';
import { Input, Textarea } from '../../../components/ui/Input';
import { Modal } from '../../../components/ui/Modal';
import { useConfirm } from '../../../hooks/useConfirm';
import { bookingApi, type Booking } from '../../../services/http/calendarApi';
import { portalApi, type CalendarEvent, type PersonAvailability, type PortalProject } from '../../../services/http/portalApi';
import { guestPayload } from '../../calendar/components/GuestFields';
import type { AgendaItem } from '../../calendar/agenda';
import { BookingConfirmedModal } from '../../calendar/components/BookingConfirmedModal';
import { DayTimeline } from '../../calendar/components/DayTimeline';
import { busyItems, commonFreeStarts, iso, workingSpan } from '../teamSlots';

const DURATIONS = [30, 60, 90, 120];

interface Props {
  project: PortalProject;
  day: Date;
  onDay: (day: Date) => void;
  /** The client's own meetings that day (in full). */
  meetings: CalendarEvent[];
  /** People to start with (from a "Book a meeting" link). */
  initial: string[];
  onBooked: () => void;
}

/** The team of the client's project on the calendar: pick one or more people, see when they are all free, and book the slot.
 *  The same zoomed day grid as the team's calendar. Other people's time only says "Booked" or "Unavailable". */
export const ClientTeamPanel: React.FC<Props> = ({ project, day, onDay, meetings, initial, onBooked }) => {
  const confirm = useConfirm();
  const [people, setPeople] = useState<PersonAvailability[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[]>(initial);
  const [zoomed, setZoomed] = useState(false);
  const [duration, setDuration] = useState(60);
  const [slot, setSlot] = useState<Date | null>(null);
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [done, setDone] = useState<Booking | null>(null);
  const [version, setVersion] = useState(0);

  const from = iso(day);
  useEffect(() => {
    let live = true;
    portalApi
      .teamAvailability(from, iso(addDays(day, 6)))
      .then((p) => {
        if (!live) return;
        const ofProject = new Set(project.team.map((t) => t.user.id)); // the switcher's project: its team only
        setPeople(p.filter((x) => ofProject.has(x.id)));
        setError(null);
      })
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [from, version, project.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const chosen = useMemo(() => (people ?? []).filter((p) => picked.includes(p.id)), [people, picked]);
  const free = useMemo(() => commonFreeStarts(chosen, day, duration), [chosen, day, duration]);
  const own: AgendaItem[] = meetings
    .filter((m) => m.start)
    .map((m) => ({ id: m.id, start: parseISO(m.start!), end: parseISO(m.end ?? m.start!), title: m.title, private: false, meetUrl: m.meet_url || undefined, who: 'Your meeting' }));
  const items = [...own, ...busyItems(chosen, day)].sort((a, b) => a.start.getTime() - b.start.getTime());
  const toggle = (id: string) => setPicked((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));

  const submit = async () => {
    if (!slot || chosen.length === 0) return;
    const end = new Date(slot.getTime() + duration * 60000);
    const [host, ...guests] = chosen;
    const label = `${format(slot, 'EEE d MMM, HH:mm')} - ${format(end, 'HH:mm')}`;
    const saved: { booking: Booking | null } = { booking: null };
    const ok = await confirm({
      title: `Book ${label}?`,
      message: `${chosen.map((p) => p.name).join(', ')} will be told, and can decline or suggest another time.`,
      confirmLabel: 'Book slot',
      send: true,
      action: async () => {
        saved.booking = await bookingApi.create({
          host_user_id: host.id,
          start: slot.toISOString(),
          end: end.toISOString(),
          title: title.trim(),
          note: note.trim(),
          attendees: guestPayload(guests.map((g) => g.id), [])
        });
      },
      successTitle: 'Meeting booked',
      successMessage: label
    });
    if (ok) {
      setSlot(null);
      setTitle('');
      setNote('');
      setVersion((v) => v + 1);
      onBooked();
      if (saved.booking) setDone(saved.booking);
    }
  };

  return (
    <Card>
      <CardHeader>
        <div className="min-w-0">
          <CardTitle className="text-base font-extrabold">Book a meeting</CardTitle>
          <CardDescription>Pick who you want to meet. Times when all of them are free show up for {format(day, 'EEE d MMM')}.</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {error && <p className="tm-error px-4 py-3 text-xs font-semibold">{error}</p>}
        <ul className="flex flex-wrap gap-2" aria-label="People">
          {(people ?? []).map((p) => {
            const on = picked.includes(p.id);
            return (
              <li key={p.id}>
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggle(p.id)}
                  className={`flex items-center gap-2 rounded-full border py-1 pl-1 pr-3 text-[13px] font-semibold transition-colors ${on ? 'border-[var(--tm-primary)] bg-[var(--tm-primary-soft)] text-[var(--tm-primary-dark)]' : 'border-[var(--tm-border)] text-[var(--tm-ink-soft)] hover:bg-[var(--tm-bg-sunken)]'}`}
                >
                  <Avatar name={p.name} src={p.avatar_url ?? undefined} size="xs" />
                  {p.name}
                </button>
              </li>
            );
          })}
          {people && people.length === 0 && <li className="text-[13px] text-[var(--tm-ink-muted)]">No one from the team is added to this project yet.</li>}
        </ul>

        {chosen.length === 0 ? (
          <p className="rounded-[var(--tm-radius-md)] bg-[var(--tm-card-muted)] px-4 py-5 text-center text-[13px] text-[var(--tm-ink-muted)]">Pick at least one person to see their free times.</p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              {DURATIONS.map((m) => (
                <Button key={m} size="sm" variant={m === duration ? 'solid' : 'outline'} onClick={() => setDuration(m)}>
                  {m} min
                </Button>
              ))}
              <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setZoomed(true)} leftIcon={<Expand className="h-4 w-4" />}>
                Open the day
              </Button>
            </div>
            {free.length === 0 ? (
              <p className="rounded-[var(--tm-radius-md)] bg-[var(--tm-card-muted)] px-4 py-5 text-center text-[13px] text-[var(--tm-ink-muted)]">
                No time this day when {chosen.length === 1 ? 'they are' : 'all of them are'} free. Try another day.
              </p>
            ) : (
              <ul className="flex flex-wrap gap-2" aria-label="Free times">
                {free.map((s) => (
                  <li key={s.getTime()}>
                    <button type="button" onClick={() => setSlot(s)} className="rounded-full border border-[var(--tm-border)] px-3 py-1.5 text-[13px] font-bold tabular-nums text-[var(--tm-ink)] hover:border-[var(--tm-primary)] hover:bg-[var(--tm-primary-soft)]">
                      {format(s, 'HH:mm')}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </CardContent>

      <DayTimeline
        isOpen={zoomed}
        onClose={() => setZoomed(false)}
        day={day}
        onDay={(delta) => onDay(addDays(day, delta))}
        title={chosen.length === 1 ? `${chosen[0].name.split(' ')[0]}’s day` : 'The team’s day'}
        items={items}
        working={workingSpan(chosen, day)}
        freeStarts={chosen.length ? free : undefined}
        duration={duration}
        durations={chosen.length ? DURATIONS : undefined}
        onDuration={setDuration}
        onBook={chosen.length ? (s) => (setZoomed(false), setSlot(s)) : undefined}
        onCancel={() => undefined}
      />

      <Modal
        isOpen={!!slot}
        onClose={() => setSlot(null)}
        title="New meeting"
        description={slot ? `${chosen.map((p) => p.name).join(', ')} · ${format(slot, 'EEE d MMM')}, ${format(slot, 'HH:mm')} - ${format(new Date(slot.getTime() + duration * 60000), 'HH:mm')}` : undefined}
        maxWidth="lg"
      >
        <form
          noValidate
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <Input label="Title" value={title} maxLength={120} placeholder="What is it about?" onChange={(e) => setTitle(e.target.value)} autoFocus />
          <Textarea label="Note (optional)" rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
          <p className="text-[12.5px] text-[var(--tm-ink-muted)]">A Google Meet link is added and each person gets an invitation.</p>
          <div className="flex justify-end gap-3 border-t border-[var(--tm-border)] pt-5">
            <Button type="button" variant="outline" onClick={() => setSlot(null)}>
              Cancel
            </Button>
            <Button type="submit" leftIcon={<CalendarPlus className="h-4 w-4" />}>
              Book
            </Button>
          </div>
        </form>
      </Modal>
      <BookingConfirmedModal
        booking={done}
        host={chosen[0] ? { name: chosen[0].name, avatar_url: chosen[0].avatar_url } : null}
        guests={(done?.attendees ?? []).map((a) => ({ name: a.name || a.email, avatar_url: people?.find((p) => p.id === a.user_id)?.avatar_url ?? null }))}
        onClose={() => setDone(null)}
      />
    </Card>
  );
};
