import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { hoursApi, type DayHours } from '../../services/http/hoursApi';
import { ON_LEAVE_MESSAGE, useDailyStatusStore } from '../../store/useDailyStatusStore';
import { useToastStore } from '../../store/useToastStore';
import { hoursOr, halfTimes } from '../workspace/halfDay';
import { settingsGroupsFor } from './settingsMenu';
import { WorkingHoursSection } from './sections/WorkingHoursSection';

vi.mock('../../hooks/useConfirm', () => ({
  useConfirm: () => async (o: { action: () => Promise<void> }) => {
    await o.action();
    return true;
  }
}));

const week: DayHours[] = Array.from({ length: 7 }, (_, i) => ({ start: '10:00', end: '18:00', off: i === 6 }));

beforeEach(() => vi.spyOn(hoursApi, 'mine').mockResolvedValue({ days: week, custom: false }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('working hours settings', () => {
  it('is offered to admins and employees, not clients', () => {
    const has = (role: 'admin' | 'employee' | 'client') => settingsGroupsFor(role).flatMap((g) => g.items).some((i) => i.id === 'working-hours');
    expect([has('admin'), has('employee'), has('client')]).toEqual([true, true, false]);
  });

  const saving = () => vi.spyOn(hoursApi, 'save').mockImplementation(async (days) => ({ days: days ?? week, custom: !!days }));
  const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save hours' }));

  it('starts with one set of days, and a day taken out is a day off', async () => {
    const spy = saving();
    render(<WorkingHoursSection />, { wrapper: MemoryRouter });
    fireEvent.click(await screen.findByRole('button', { name: 'Monday', pressed: true }));
    save();
    await waitFor(() => expect(spy).toHaveBeenCalled());
    expect(spy.mock.calls[0][0]?.map((d) => d.off)).toEqual([true, false, false, false, false, false, true]);
    expect(await screen.findByRole('button', { name: 'Use workspace hours' })).toBeTruthy();
  });

  it('gives other days their own set, with more than one time in a day', async () => {
    const spy = saving();
    render(<WorkingHoursSection />, { wrapper: MemoryRouter });
    fireEvent.click(await screen.findByRole('button', { name: 'Add different hours for other days' }));
    const second = screen.getByRole('group', { name: 'Set 2' });
    fireEvent.click(within(second).getByRole('button', { name: 'Thursday' })); // moves over from the first set
    fireEvent.click(within(second).getByRole('button', { name: 'Add a break or second time' }));
    expect(within(screen.getByRole('group', { name: 'Set 1' })).getByRole('button', { name: 'Thursday' }).getAttribute('aria-pressed')).toBe('false');
    save();
    await waitFor(() => expect(spy).toHaveBeenCalled());
    const days = spy.mock.calls[0][0]!;
    expect(days[0]).toEqual({ start: '10:00', end: '18:00', off: false, slots: [] });
    expect(days[3].slots).toEqual([{ start: '10:00', end: '13:00' }, { start: '14:00', end: '18:00' }]); // a lunch break
    expect([days[3].start, days[3].end]).toEqual(['10:00', '18:00']);
    expect(screen.getByRole('region', { name: 'Your week' }).textContent).toContain('Mon–Wed, Fri, Sat');
  });
});

describe('approved leave and own hours', () => {
  it('says it is approved leave when the status is opened', () => {
    useDailyStatusStore.setState({ editing: false, today: { date: '2026-12-05', status: 'leave', locked: true, from_request: true } });
    useDailyStatusStore.getState().openEditor();
    expect(useDailyStatusStore.getState().editing).toBe(false);
    expect(useToastStore.getState().toasts.some((t) => t.message === ON_LEAVE_MESSAGE)).toBe(true);
  });

  it("splits a half day by the person's own hours when the record has them", () => {
    const ws = { work_start: '10:00', work_end: '18:00' };
    expect(halfTimes('first', hoursOr({ work_start: '12:00', work_end: '20:00' }, ws))).toBe('12:00 PM – 4:00 PM');
    expect(halfTimes('first', hoursOr({}, ws))).toBe('10:00 AM – 2:00 PM');
  });
});
