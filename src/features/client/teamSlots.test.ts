import { describe, expect, it } from 'vitest';
import { busyItems, commonFreeStarts, workingSpan } from './teamSlots';
import type { PersonAvailability } from '../../services/http/portalApi';

const day = new Date(2030, 0, 7);
const at = (h: number, m = 0) => new Date(2030, 0, 7, h, m).toISOString();
const person = (id: string, name: string, over: Partial<PersonAvailability['days'][0]> = {}): PersonAvailability => ({
  id, name, avatar_url: null, days: [{ date: '2030-01-07', work_start: '09:00', work_end: '17:00', off: false, blocks: [], ...over }]
});

describe('the team slots a client can book', () => {
  it('offers the hours everyone is at work, not the hours one of them is', () => {
    const starts = commonFreeStarts([person('a', 'Ann'), person('b', 'Bo', { work_start: '11:00', work_end: '13:00' })], day, 60, new Date(2030, 0, 1));
    expect(starts.map((d) => d.getHours() * 60 + d.getMinutes())).toEqual([660, 690, 720]);
  });

  it('leaves out a time when anyone is busy or unavailable, and a day nobody works', () => {
    const busy = person('a', 'Ann', { blocks: [{ start: at(10), end: at(11), kind: 'busy' }] });
    const starts = commonFreeStarts([busy, person('b', 'Bo')], day, 60, new Date(2030, 0, 1));
    expect(starts.some((d) => d.getHours() === 10 && d.getMinutes() === 0)).toBe(false);
    expect(starts.some((d) => d.getHours() === 9 && d.getMinutes() === 30)).toBe(false); // 9:30-10:30 overlaps
    expect(commonFreeStarts([person('a', 'Ann', { off: true })], day, 30, new Date(2030, 0, 1))).toEqual([]);
  });

  it('draws other people\'s time with their name and nothing else', () => {
    const items = busyItems([person('a', 'Ann Lee', { blocks: [{ start: at(10), end: at(11), kind: 'busy' }, { start: at(12), end: at(13), kind: 'unavailable' }] })], day);
    expect(items.map((i) => i.title)).toEqual(['Ann · Booked', 'Ann · Unavailable']);
    expect(items.every((i) => i.private && !i.guests && !i.note && !i.meetUrl)).toBe(true);
  });

  it('spans the widest working hours for the background', () => {
    expect(workingSpan([person('a', 'A'), person('b', 'B', { work_start: '08:00', work_end: '12:00' })], day)).toEqual([{ start: '08:00', end: '17:00' }]);
    expect(workingSpan([person('a', 'A', { off: true })], day)).toEqual([]);
  });
});
