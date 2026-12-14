import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { DayTimeline } from './DayTimeline';
import { layoutLanes, totalMinutes, type AgendaItem } from '../agenda';

const at = (h: number, m = 0) => new Date(2026, 4, 12, h, m);
const items: AgendaItem[] = [
  { id: 'a', start: at(11), end: at(12), title: 'Design review', private: false, who: 'Booked by you · with Ravi', canCancel: true },
  { id: 'b', start: at(14), end: at(15), title: 'Booked', private: true }
];

const show = (over: Partial<React.ComponentProps<typeof DayTimeline>> = {}) => {
  const props = { isOpen: true, onClose: vi.fn(), day: at(0), onDay: vi.fn(), title: 'Ravi', items, working: [{ start: '10:00', end: '18:00' }], onCancel: vi.fn(), ...over };
  render(<DayTimeline {...props} />);
  return props;
};

describe('DayTimeline', () => {
  afterEach(cleanup);

  it('opens my meeting for its details, and only says another one is booked', () => {
    const { onCancel } = show();
    expect(screen.queryByRole('button', { name: /Booked 2:00 PM/ })).toBeNull(); // nothing to open
    expect(screen.getByText('Booked')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Design review/ }));
    expect(screen.getByRole('region', { name: 'Meeting details' }).textContent).toContain('Booked by you · with Ravi');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel booking' }));
    expect(onCancel).toHaveBeenCalledWith('a');
    expect(screen.getByText('6h')).toBeTruthy(); // free of the 8 working hours
  });

  it('books a free time from the timeline', () => {
    const onBook = vi.fn();
    show({ onBook, freeStarts: [at(16)], duration: 60, durations: [30, 60] });
    fireEvent.click(screen.getByRole('button', { name: 'Book 4:00 PM' }));
    expect(onBook).toHaveBeenCalledWith(at(16));
  });

  it('puts overlapping meetings side by side and counts the shared time once', () => {
    const spans = [{ from: 0, to: 60 }, { from: 30, to: 90 }, { from: 90, to: 120 }];
    expect(layoutLanes(spans).map((s) => [s.lane, s.lanes])).toEqual([[0, 2], [1, 2], [0, 1]]);
    expect(totalMinutes(spans)).toBe(120);
  });
});
