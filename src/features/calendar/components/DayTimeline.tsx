import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { format, startOfDay } from 'date-fns';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronLeft, ChevronRight, Clock, Lock, Moon, Plus, Sun, Trash2, Users, X } from 'lucide-react';
import { Button } from '../../../components/ui/Button';
import { useMotionPrefs } from '../../../components/ui/useMotionPrefs';
import { useScrollLock } from '../../../hooks/useScrollLock';
import { MeetLink } from '../../google/MeetButtons';
import { clock12 } from '../../workspace/halfDay';
import type { TimeRange } from '../../../services/http/hoursApi';
import { durationText, layoutLanes, minutesIn, timeRange, totalMinutes, type AgendaItem } from '../agenda';

/** Two pixels a minute: an hour is tall enough to be scrolled through. */
const PX_PER_MIN = 2;
const SLOT_MINUTES = 30;
/** Where on the timeline the big clock "reads": this far below its top edge. */
const READ_AT = 96;

/** Tile colours for meetings I can see, in turn. */
const mix = (hue: string, percent: number, base = '--tm-card') => `color-mix(in srgb, var(${hue}) ${percent}%, var(${base}))`;
const TONES = [mix('--tm-primary-dark', 42), mix('--tm-info', 30), mix('--tm-warning', 34), mix('--tm-success', 30), mix('--tm-danger', 28)];

/** The sky behind the day: morning, midday and evening cross-fade as you scroll. */
const SKIES = [
  { at: 8 * 60, color: mix('--tm-warning', 34, '--tm-bg') },
  { at: 13 * 60, color: mix('--tm-info', 28, '--tm-bg') },
  { at: 19 * 60, color: mix('--tm-primary-dark', 46, '--tm-bg') }
];

interface Props {
  isOpen: boolean;
  onClose: () => void;
  day: Date;
  onDay: (delta: number) => void;
  /** Whose day this is ("Your day" when it is mine). */
  title: string;
  items: AgendaItem[];
  /** The hours they work that day; empty on a day off or leave. */
  working: TimeRange[];
  /** The day's status, holiday or leave, as chips. */
  badges?: React.ReactNode;
  /** Start times that can be booked right now. Only given when I may book this person. */
  freeStarts?: Date[];
  duration?: number;
  durations?: number[];
  onDuration?: (minutes: number) => void;
  onBook?: (start: Date) => void;
  onCancel: (id: string) => void;
}

const hhmm = (v: string) => Number(v.slice(0, 2)) * 60 + Number(v.slice(3, 5));
const clockAt = (minute: number) => clock12(`${String(Math.floor(minute / 60) % 24).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`);

/** One day, full screen: scroll through the hours while the clock, the sun and the sky follow. Meetings I'm part of open up;
 *  other people's only say the time is booked. It opens as a circle growing out of the date that was clicked. */
export const DayTimeline: React.FC<Props> = (props) =>
  createPortal(<AnimatePresence>{props.isOpen && <Stage {...props} />}</AnimatePresence>, document.body);

const Stage: React.FC<Props> = ({ onClose, day, onDay, title, items, working, badges, freeStarts, duration, durations, onDuration, onBook, onCancel }) => {
  const { reduced } = useMotionPrefs();
  const [openId, setOpenId] = useState<string | null>(null);
  const [reading, setReading] = useState<number | null>(null);
  const [origin] = useState(() => {
    const r = document.activeElement !== document.body ? document.activeElement?.getBoundingClientRect() : undefined;
    return r?.width ? `${r.left + r.width / 2}px ${r.top + r.height / 2}px` : '50% 50%';
  });
  const root = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const dayStart = startOfDay(day).getTime();
  useScrollLock(true);

  useEffect(() => root.current?.focus(), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A dialog on top (booking form, cancel confirmation) handles its own keys.
      if ([...document.querySelectorAll('[aria-modal="true"]')].some((d) => d !== root.current)) return;
      if (e.key === 'Escape') {
        if (openId) setOpenId(null);
        else onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openId, onClose]);

  const timed = items.filter((i) => !i.allDay).map((i) => ({ item: i, ...minutesIn(i, day) }));
  const allDay = items.filter((i) => i.allDay);
  const free = (freeStarts ?? []).map((start) => ({ start, minute: Math.round((start.getTime() - dayStart) / 60000) }));

  // The hours on show: the working day, stretched to fit anything outside it.
  const edges = [...working.flatMap((w) => [hhmm(w.start), hhmm(w.end)]), ...timed.flatMap((t) => [t.from, t.to]), ...free.map((f) => f.minute)];
  const first = Math.floor((edges.length ? Math.min(...edges) : 9 * 60) / 60) * 60;
  const last = Math.ceil((edges.length ? Math.max(...edges) : 18 * 60) / 60) * 60;
  const top = (minute: number) => (minute - first) * PX_PER_MIN;
  const hours = Array.from({ length: (last - first) / 60 + 1 }, (_, i) => first + i * 60);

  // Time inside the shown hours that they don't work (before, after and breaks).
  const closed: { from: number; to: number }[] = [];
  let at = first;
  for (const w of working) {
    if (hhmm(w.start) > at) closed.push({ from: at, to: hhmm(w.start) });
    at = Math.max(at, hhmm(w.end));
  }
  if (at < last) closed.push({ from: at, to: last });

  const placed = layoutLanes(timed);
  const booked = totalMinutes(timed);
  const workingMinutes = working.reduce((n, w) => n + hhmm(w.end) - hhmm(w.start), 0);
  const bookedInHours = working.reduce((n, w) => n + totalMinutes(timed.map((t) => ({ from: Math.max(t.from, hhmm(w.start)), to: Math.min(t.to, hhmm(w.end)) }))), 0);
  const open = items.find((i) => i.id === openId) ?? null;
  const toneOf = (id: string) => TONES[Math.max(0, timed.findIndex((t) => t.item.id === id)) % TONES.length];

  const now = new Date();
  const nowMinute = startOfDay(now).getTime() === dayStart ? now.getHours() * 60 + now.getMinutes() : null;

  // The clock, and what is happening at the time it shows.
  const clock = Math.min(last, Math.max(first, reading ?? first));
  const here = timed.find((t) => t.from <= clock && clock < t.to);
  const isWorking = working.some((w) => hhmm(w.start) <= clock && clock < hhmm(w.end));
  const happening = here ? here.item.title : isWorking ? 'Free time' : 'Off the clock';
  const sun = (clock - first) / Math.max(1, last - first);
  const sky = SKIES.reduce((best, s, i) => (Math.abs(s.at - clock) < Math.abs(SKIES[best].at - clock) ? i : best), 0);

  const scrollToMinute = (minute: number, smooth: boolean) =>
    scroller.current?.scrollTo?.({ top: Math.max(0, top(minute)), behavior: smooth && !reduced ? 'smooth' : 'auto' });

  // Start at the top, then glide to what matters: now (today), else the first meeting.
  const focus = nowMinute ?? (timed.length ? Math.min(...timed.map((t) => t.from)) : first);
  useEffect(() => {
    setOpenId(null);
    scrollToMinute(first, false);
    const t = window.setTimeout(() => scrollToMinute(focus, true), reduced ? 0 : 650);
    return () => window.clearTimeout(t);
  }, [dayStart, focus]);

  /** Fly in when scrolled into view (and again each time it comes back). */
  const reveal = (from: Record<string, number>, delay = 0) =>
    reduced || typeof IntersectionObserver === 'undefined'
      ? {}
      : {
          initial: { opacity: 0, ...from },
          whileInView: { opacity: 1, x: 0, y: 0, scale: 1, rotate: 0 },
          viewport: { root: scroller, amount: 0.15 },
          transition: { type: 'spring' as const, stiffness: 220, damping: 20, delay }
        };

  const round = 'grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[var(--tm-solid)] text-[var(--tm-solid-ink)] transition-transform hover:scale-110 active:scale-95';

  return (
    <motion.div
      ref={root}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={format(day, 'EEEE, d MMMM')}
      className="fixed inset-0 z-[65] flex flex-col overflow-hidden bg-[var(--tm-bg)] outline-none lg:flex-row"
      initial={reduced ? false : { clipPath: `circle(0% at ${origin})` }}
      animate={{ clipPath: `circle(150% at ${origin})` }}
      exit={reduced ? { opacity: 0 } : { clipPath: `circle(0% at ${origin})` }}
      transition={{ duration: reduced ? 0 : 0.7, ease: [0.7, 0, 0.2, 1] }}
    >
      {SKIES.map((s, i) => (
        <div
          key={s.at}
          aria-hidden
          className="pointer-events-none absolute inset-0 transition-opacity duration-700"
          style={{ opacity: i === sky ? 1 : 0, background: `radial-gradient(90% 70% at 15% 10%, ${s.color}, transparent 70%), radial-gradient(80% 80% at 100% 100%, ${s.color}, transparent 70%)` }}
        />
      ))}

      {/* Left: the date, the clock that follows the scroll, and the day at a glance */}
      <aside className="relative flex shrink-0 flex-col gap-3 px-5 pb-2 pt-4 lg:w-[40%] lg:max-w-[520px] lg:justify-between lg:gap-4 lg:overflow-y-auto lg:p-10">
        <div className="flex items-center gap-2">
          <button type="button" onClick={onClose} aria-label="Close day" className={round}>
            <X className="h-5 w-5" />
          </button>
          <span className="mr-auto truncate text-[13px] font-bold text-[var(--tm-ink-soft)]">{title}</span>
          <button type="button" aria-label="Previous day" onClick={() => onDay(-1)} className={round}>
            <ChevronLeft className="h-5 w-5" />
          </button>
          <button type="button" aria-label="Next day" onClick={() => onDay(1)} className={round}>
            <ChevronRight className="h-5 w-5" />
          </button>
        </div>

        <motion.div key={dayStart} initial={reduced ? false : { opacity: 0, y: 40 }} animate={{ opacity: 1, y: 0 }} transition={{ type: 'spring', stiffness: 160, damping: 18, delay: reduced ? 0 : 0.15 }}>
          <div className="flex items-end gap-3">
            <span className="text-[64px] font-extrabold leading-[0.8] tracking-[-0.07em] tabular-nums text-[var(--tm-ink)] lg:text-[clamp(96px,20vh,200px)]">{format(day, 'd')}</span>
            <span className="pb-0.5 leading-tight lg:pb-2">
              <span className="block text-[20px] font-extrabold tracking-[-0.03em] text-[var(--tm-ink)] lg:text-[34px]">{format(day, 'EEEE')}</span>
              <span className="block text-[13px] font-semibold text-[var(--tm-ink-muted)] lg:text-[16px]">{format(day, 'MMMM yyyy')}</span>
            </span>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">{badges}</div>
        </motion.div>

        <div className="hidden lg:block" aria-hidden>
          <svg viewBox="0 0 200 108" className="w-full max-w-[300px] overflow-visible">
            <path d="M 10 100 A 90 90 0 0 1 190 100" fill="none" stroke="var(--tm-border-strong)" strokeWidth="2" strokeDasharray="2 7" strokeLinecap="round" />
            <g style={{ transform: `translate(${100 - 90 * Math.cos(Math.PI * sun)}px, ${100 - 90 * Math.sin(Math.PI * sun)}px)`, transition: reduced ? 'none' : 'transform 200ms var(--tm-ease)' }}>
              <circle r="15" fill="var(--tm-solid)" />
              {clock < 18 * 60 ? <Sun x={-9} y={-9} width={18} height={18} color="var(--tm-solid-ink)" /> : <Moon x={-9} y={-9} width={18} height={18} color="var(--tm-solid-ink)" />}
            </g>
          </svg>
          <p className="mt-2 text-[clamp(40px,8vh,68px)] font-extrabold leading-none tracking-[-0.05em] tabular-nums text-[var(--tm-ink)]">{clockAt(Math.round(clock / 5) * 5)}</p>
          <p className="mt-2 truncate text-[15px] font-bold text-[var(--tm-primary-dark)]">{happening}</p>
        </div>

        <div>
          <div className="flex gap-6">
            {[
              [String(timed.length), timed.length === 1 ? 'meeting' : 'meetings'],
              [durationText(booked), 'booked'],
              [workingMinutes ? durationText(workingMinutes - bookedInHours) : '—', 'free in working hours']
            ].map(([value, label]) => (
              <p key={label}>
                <span className="block text-[20px] font-extrabold tabular-nums text-[var(--tm-ink)] lg:text-[28px]">{value}</span>
                <span className="block text-[11px] font-semibold text-[var(--tm-ink-muted)]">{label}</span>
              </p>
            ))}
          </div>
          {/* The whole day in one line: click anywhere to scroll there */}
          <button
            type="button"
            aria-label="Jump to a time of day"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              scrollToMinute(first + ((e.clientX - r.left) / (r.width || 1)) * (last - first), true);
            }}
            className="relative mt-3 block h-4 w-full overflow-hidden rounded-full bg-[var(--tm-card)] shadow-soft-xs"
          >
            {timed.map((t) => (
              <span
                key={t.item.id}
                className="absolute inset-y-0 rounded-full"
                style={{ left: `${((t.from - first) / (last - first)) * 100}%`, width: `${((t.to - t.from) / (last - first)) * 100}%`, background: t.item.private ? 'var(--tm-ink-muted)' : 'var(--tm-primary-dark)' }}
              />
            ))}
            <span aria-hidden className="absolute inset-y-0 w-[3px] -translate-x-1/2 rounded-full bg-[var(--tm-ink)]" style={{ left: `${sun * 100}%` }} />
          </button>

          {allDay.map((i) => (
            <p key={i.id} className="mt-2 text-[12px] font-semibold text-[var(--tm-ink-soft)]">
              All day · {i.title}
            </p>
          ))}

          {onBook && durations && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span className="mr-1 text-[12.5px] font-bold text-[var(--tm-ink-soft)]">{free.length ? 'Tap a free time to book it' : 'No free time left this day'}</span>
              <div role="radiogroup" aria-label="Meeting length" className="flex gap-1 rounded-full bg-[var(--tm-card)] p-1 shadow-soft-xs">
                {durations.map((d) => (
                  <button
                    key={d}
                    type="button"
                    role="radio"
                    aria-checked={d === duration}
                    onClick={() => onDuration?.(d)}
                    className={`rounded-full px-3 py-1 text-[11.5px] font-bold transition-colors ${d === duration ? 'bg-[var(--tm-solid)] text-[var(--tm-solid-ink)]' : 'text-[var(--tm-ink-soft)] hover:bg-[var(--tm-bg-sunken)]'}`}
                  >
                    {durationText(d)}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </aside>

      {/* Right: the hours */}
      <div
        ref={scroller}
        data-testid="day-scroll"
        onScroll={(e) => setReading(first + e.currentTarget.scrollTop / PX_PER_MIN)}
        className="relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-3 lg:px-8"
        style={{ maskImage: 'linear-gradient(to bottom, transparent, black 72px, black calc(100% - 56px), transparent)' }}
      >
        <div style={{ paddingTop: READ_AT, paddingBottom: '65vh' }}>
          <div key={dayStart} className="relative ml-[76px] lg:ml-[132px]" style={{ height: (last - first) * PX_PER_MIN }}>
            {hours.map((h) => (
              <div key={h} aria-hidden className="absolute inset-x-0 border-t border-dashed border-[var(--tm-border-strong)]" style={{ top: top(h) }}>
                <motion.span {...reveal({ x: -40, scale: 0.7 })} className="absolute -left-[76px] -top-[18px] w-[64px] text-right lg:-left-[132px] lg:-top-[30px] lg:w-[116px]">
                  <span className={`text-[34px] font-extrabold leading-none tracking-[-0.06em] tabular-nums lg:text-[58px] ${Math.abs(clock - h) < 30 ? 'text-[var(--tm-ink)]' : 'text-[var(--tm-ink-muted)] opacity-40'}`}>
                    {format(new Date(dayStart + h * 60000), 'h')}
                  </span>
                  <span className="ml-0.5 text-[10px] font-extrabold text-[var(--tm-ink-muted)]">{format(new Date(dayStart + h * 60000), 'a')}</span>
                </motion.span>
              </div>
            ))}

            {closed.map((c) => (
              <div
                key={c.from}
                aria-hidden
                className="absolute inset-x-0 grid place-items-center rounded-[var(--tm-radius-lg)]"
                style={{ top: top(c.from), height: (c.to - c.from) * PX_PER_MIN, background: 'repeating-linear-gradient(135deg, var(--tm-bg-sunken) 0 10px, transparent 10px 20px)' }}
              >
                <span className="rounded-full bg-[var(--tm-card)] px-3 py-1 text-[11px] font-bold text-[var(--tm-ink-muted)]">Off hours</span>
              </div>
            ))}

            {onBook &&
              free.map((f) => (
                <button
                  key={f.minute}
                  type="button"
                  onClick={() => onBook(f.start)}
                  aria-label={`Book ${clockAt(f.minute)}`}
                  className="group absolute inset-x-1 flex items-center justify-center gap-2 rounded-full border-2 border-dashed border-transparent text-[13px] font-extrabold text-[var(--tm-primary-dark)] transition-all duration-200 hover:scale-[1.02] hover:border-[var(--tm-primary-dark)] hover:bg-[var(--tm-card)] hover:shadow-soft focus-visible:border-[var(--tm-primary-dark)]"
                  style={{ top: top(f.minute) + 4, height: SLOT_MINUTES * PX_PER_MIN - 8 }}
                >
                  <Plus className="h-4 w-4 opacity-40 transition-transform duration-300 group-hover:rotate-90 group-hover:opacity-100" />
                  <span className="hidden group-hover:inline group-focus-visible:inline">
                    Book {clockAt(f.minute)} – {clockAt(f.minute + (duration ?? SLOT_MINUTES))}
                  </span>
                </button>
              ))}

            {placed.map(({ item, from, to, lane, lanes }, i) => {
              const height = Math.max(48, (to - from) * PX_PER_MIN - 8);
              const short = height < 80;
              const shape = `relative flex h-full w-full overflow-hidden rounded-[var(--tm-radius-lg)] px-5 text-left ${short ? 'items-center' : 'flex-col justify-center gap-0.5'}`;
              const body = (
                <>
                  <span aria-hidden className="pointer-events-none absolute -right-6 -top-8 h-28 w-28 rounded-full bg-[var(--tm-card)] opacity-35" />
                  <span className={`flex min-w-0 items-center gap-2 font-extrabold tracking-[-0.02em] ${short ? 'text-[15px]' : 'text-[19px] lg:text-[24px]'}`}>
                    {item.private && <Lock aria-hidden className="h-4 w-4 shrink-0" />}
                    <span className="truncate">{item.title}</span>
                  </span>
                  <span className={`truncate text-[12px] font-bold tabular-nums opacity-75 ${short ? 'ml-3' : ''}`}>{timeRange(item)}</span>
                  {height >= 104 && item.who && <span className="truncate text-[12px] font-semibold opacity-75">{item.who}</span>}
                </>
              );
              return (
                <div
                  key={item.id}
                  className="absolute z-10"
                  style={{ top: top(from) + 4, height, left: `calc(${(lane / lanes) * 100}% + 4px)`, width: `calc(${100 / lanes}% - 8px)` }}
                >
                  <motion.div {...reveal({ x: 140, rotate: i % 2 ? 5 : -5, scale: 0.85 }, lane * 0.08)} className="h-full">
                    {item.private ? (
                      <div
                        className={`${shape} border-2 border-[var(--tm-border-strong)] text-[var(--tm-ink-soft)]`}
                        style={{ background: 'repeating-linear-gradient(45deg, var(--tm-card) 0 12px, var(--tm-bg-sunken) 12px 24px)' }}
                      >
                        {body}
                      </div>
                    ) : (
                      <motion.button
                        type="button"
                        aria-expanded={openId === item.id}
                        onClick={() => setOpenId(item.id)}
                        whileHover={reduced ? undefined : { scale: 1.025, rotate: i % 2 ? -0.8 : 0.8 }}
                        whileTap={reduced ? undefined : { scale: 0.97 }}
                        className={`${shape} text-[var(--tm-ink)] shadow-soft`}
                        style={{ background: toneOf(item.id) }}
                      >
                        {body}
                      </motion.button>
                    )}
                  </motion.div>
                </div>
              );
            })}

            {nowMinute !== null && nowMinute >= first && nowMinute <= last && (
              <div aria-hidden className="pointer-events-none absolute inset-x-0 z-20 border-t-2 border-[var(--tm-danger)]" style={{ top: top(nowMinute) }}>
                <span className="absolute -left-2 -top-[8px] h-3.5 w-3.5 animate-ping rounded-full bg-[var(--tm-danger)]" />
                <span className="absolute right-0 -top-3 rounded-full bg-[var(--tm-danger)] px-2 py-0.5 text-[10px] font-extrabold text-[var(--tm-card)]">NOW</span>
              </div>
            )}
          </div>
          {timed.length === 0 && <p className="mt-8 text-center text-[13px] font-semibold text-[var(--tm-ink-muted)]">Nothing booked on this day.</p>}
        </div>
      </div>

      {/* One meeting up close */}
      <AnimatePresence>
        {open && (
          <motion.div
            key="spotlight"
            className="absolute inset-0 z-30 grid place-items-center bg-[var(--tm-scrim)] p-5 backdrop-blur-[6px]"
            initial={reduced ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={(e) => e.target === e.currentTarget && setOpenId(null)}
          >
            <motion.div
              role="region"
              aria-label="Meeting details"
              initial={reduced ? false : { scale: 0.6, rotate: -8, y: 80 }}
              animate={{ scale: 1, rotate: 0, y: 0 }}
              exit={reduced ? undefined : { scale: 0.8, rotate: 4, y: 40 }}
              transition={{ type: 'spring', stiffness: 260, damping: 20 }}
              className="max-h-full w-full max-w-md overflow-y-auto rounded-[var(--tm-radius-xl)] bg-[var(--tm-card)] text-[var(--tm-ink)] shadow-soft-lg"
            >
              <div className="relative overflow-hidden px-7 pb-6 pt-5" style={{ background: toneOf(open.id) }}>
                <span aria-hidden className="absolute -right-10 -top-12 h-44 w-44 rounded-full bg-[var(--tm-card)] opacity-35" />
                <button type="button" onClick={() => setOpenId(null)} aria-label="Close details" className={`relative ml-auto ${round}`}>
                  <X className="h-5 w-5" />
                </button>
                <p className="relative mt-6 break-words text-[30px] font-extrabold leading-[1.1] tracking-[-0.04em]">{open.title}</p>
                <p className="relative mt-3 flex items-center gap-2 text-[13px] font-bold tabular-nums">
                  <Clock className="h-4 w-4" /> {timeRange(open)}
                </p>
              </div>
              <div className="space-y-3 px-7 py-5 text-[13.5px] text-[var(--tm-ink-soft)]">
                {open.who && <p className="font-semibold">{open.who}</p>}
                {!!open.guests?.length && (
                  <p className="flex items-start gap-2">
                    <Users className="mt-0.5 h-4 w-4 shrink-0" /> <span className="min-w-0 break-words">{open.guests.join(', ')}</span>
                  </p>
                )}
                {open.note && <p className="whitespace-pre-wrap break-words">{open.note}</p>}
                <MeetLink url={open.meetUrl} className="inline-block" />
                {open.canCancel && (
                  <Button variant="ghost" size="sm" onClick={() => onCancel(open.id)} className="text-[var(--tm-danger)]" aria-label="Cancel booking">
                    <span className="inline-flex items-center gap-1.5">
                      <Trash2 className="h-4 w-4" /> Cancel booking
                    </span>
                  </Button>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
};
