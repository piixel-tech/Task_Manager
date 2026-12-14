import React, { useRef, useState } from 'react';
import { format, isSameDay, isSameMonth } from 'date-fns';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '../../../components/ui/Button';
import { Card, CardContent } from '../../../components/ui/Card';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** What one date of the month shows. The page decides (a daily status for the team, due dates and meetings for a client). */
export interface MiniDay {
  /** Spoken label of the button. */
  label: string;
  /** The words in the tooltip and the summary line. */
  detail: string;
  /** Style of the circle behind the number (a tint for a status). */
  circle?: React.CSSProperties;
  /** The number takes the colour of `circle`. */
  colored?: boolean;
  weekend?: boolean;
  holiday?: boolean;
  /** Small dots under the number, one colour each. */
  dots?: string[];
  /** False when a legend filter has dimmed this date. */
  matches?: boolean;
}

interface Props {
  month: Date;
  days: Date[];
  selected: Date;
  loading?: boolean;
  onPick: (day: Date) => void;
  onMonth: (delta: number) => void;
  onToday: () => void;
  describe: (day: Date, inMonth: boolean) => MiniDay;
  /** The legend under the grid. */
  legend?: React.ReactNode;
  className?: string;
}

/** The month on the left of the calendar: tap a date to open it, hover (or tap) for what it is. Shared by every role. */
export const MiniMonth: React.FC<Props> = ({ month, days, selected, loading, onPick, onMonth, onToday, describe, legend, className = '' }) => {
  /** The date being hovered (or just tapped) shows a tooltip and the summary line. */
  const [hoverDay, setHoverDay] = useState<Date | null>(null);
  const tapTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const summaryDay = hoverDay ?? selected;

  return (
    <Card className={`!p-0 ${className}`}>
      <CardContent className="pt-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h3 className="whitespace-nowrap text-[16px] font-extrabold text-[var(--tm-ink)]">{format(month, 'MMMM yyyy')}</h3>
          <div className="flex items-center gap-1.5">
            <Button variant="solid" size="sm" onClick={() => onMonth(-1)} aria-label="Previous month">
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <Button variant="outline" size="sm" onClick={onToday}>
              Today
            </Button>
            <Button variant="solid" size="sm" onClick={() => onMonth(1)} aria-label="Next month">
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
        <div className="grid grid-cols-7 text-center text-[10.5px] font-bold uppercase tracking-wider text-[var(--tm-ink-muted)]">
          {WEEKDAYS.map((d) => (
            <div key={d} className="py-1">
              {d.slice(0, 2)}
            </div>
          ))}
        </div>
        <div className={`mt-1 grid grid-cols-7 gap-y-1 ${loading ? 'opacity-60' : ''}`} onMouseLeave={() => setHoverDay(null)}>
          {days.map((day, idx) => {
            const inMonth = isSameMonth(day, month);
            const info = describe(day, inMonth);
            const isSelected = isSameDay(day, selected);
            const isToday = isSameDay(day, new Date());
            const tipOpen = !!hoverDay && isSameDay(hoverDay, day);
            const col = idx % 7;
            // One ring at most: today = solid charcoal ring, holiday = dashed purple ring, selected = a thin ring only when neither applies.
            const ring = isToday ? '2px solid var(--tm-ink)' : info.holiday ? '1.5px dashed var(--st-holiday)' : undefined;
            return (
              <button
                key={format(day, 'yyyy-MM-dd')}
                type="button"
                onClick={() => {
                  onPick(day);
                  setHoverDay(day);
                  clearTimeout(tapTimer.current);
                  tapTimer.current = setTimeout(() => setHoverDay(null), 2500);
                }}
                onMouseEnter={() => inMonth && setHoverDay(day)}
                onFocus={() => inMonth && setHoverDay(day)}
                onBlur={() => setHoverDay(null)}
                aria-label={info.label}
                aria-pressed={isSelected}
                className={`relative mx-auto flex h-11 w-9 flex-col items-center gap-0.5 transition-opacity ${inMonth ? '' : 'opacity-30'} ${info.matches === false ? 'opacity-20' : ''}`}
              >
                <span
                  style={{
                    ...(info.circle ?? {}),
                    ...(info.holiday ? { color: 'var(--st-holiday)' } : {}),
                    ...(ring ? { outline: ring, outlineOffset: -1 } : {})
                  }}
                  className={`grid h-8 w-8 place-items-center rounded-full text-[12.5px] ${isToday ? 'font-extrabold' : 'font-bold'} transition-shadow ${
                    info.colored || info.holiday ? '' : info.weekend ? 'text-[var(--tm-ink-muted)]' : 'text-[var(--tm-ink)]'
                  } ${
                    isSelected && !ring
                      ? 'ring-[1.5px] ring-[var(--tm-border-strong)]'
                      : !ring
                        ? 'hover:ring-1 hover:ring-[var(--tm-border-strong)]'
                        : ''
                  }`}
                >
                  {format(day, 'd')}
                </span>
                {info.dots && info.dots.length > 0 && (
                  <span aria-hidden className="absolute bottom-0 flex gap-0.5">
                    {info.dots.slice(0, 3).map((c, i) => (
                      <span key={i} className="h-1 w-1 rounded-full" style={{ background: c }} />
                    ))}
                  </span>
                )}
                {tipOpen && (
                  <span
                    role="tooltip"
                    className={`pointer-events-none absolute bottom-full z-30 mb-1 whitespace-nowrap rounded-md bg-[var(--tm-ink)] px-2 py-1 text-[11px] font-semibold text-[var(--tm-card)] shadow-soft-sm ${
                      col === 0 ? 'left-0' : col === 6 ? 'right-0' : 'left-1/2 -translate-x-1/2'
                    }`}
                  >
                    {format(day, 'EEE, d MMM')} · {info.detail}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <p aria-live="polite" className="mt-3 text-center text-[12px] font-semibold text-[var(--tm-ink)]">
          {isSameDay(summaryDay, new Date()) ? 'Today' : format(summaryDay, 'EEE, d MMM')} · {describe(summaryDay, true).detail}
        </p>
        {legend}
      </CardContent>
    </Card>
  );
};
