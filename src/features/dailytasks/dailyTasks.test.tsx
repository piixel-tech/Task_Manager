import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dailyTasksApi, type DailyTaskRow } from '../../services/http/dailyTasksApi';
import { useAuthStore } from '../../store/authStore';
import { DailyTasksPage } from './DailyTasksPage';
import { groupByDate, rangeFor, sortRows, thisMonth, toCsv } from './dailyTasksData';

const who = (id: string, name: string) => ({ id, name, avatar_url: null, role: 'employee', company_id: 'c1' });
const row = (over: Partial<DailyTaskRow> = {}): DailyTaskRow => ({
  id: 't1', project_id: 'p1', project_name: 'Acme', client_names: ['Zoe Client'], date: '2026-11-20', title: 'Homepage', details: 'Hero section', assignee: who('u1', 'Mia'), deadline: '2026-11-25', status: 'todo', priority: 'medium', completed_on: null, ...over
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('daily tasks data', () => {
  it('defaults to this month', () => {
    expect(thisMonth(new Date(2026, 1, 10))).toEqual({ from: '2026-02-01', to: '2026-02-28' });
  });

  it('knows the date presets', () => {
    const now = new Date(2026, 10, 27); // 27 Nov 2026
    expect(rangeFor('today', now)).toEqual({ from: '2026-11-27', to: '2026-11-27' });
    expect(rangeFor('yesterday', now)).toEqual({ from: '2026-11-26', to: '2026-11-26' });
    expect(rangeFor('last7', now)).toEqual({ from: '2026-11-21', to: '2026-11-27' });
    expect(rangeFor('this_month', now)).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(rangeFor('last_month', new Date(2026, 0, 15))).toEqual({ from: '2025-12-01', to: '2025-12-31' });
  });

  it('adds the Client / Project column to the CSV after Date, on the All tab only', () => {
    const csv = toCsv([row({ title: 'T' })], true);
    expect(csv.startsWith('﻿Date,Client / Project,Month,Task name')).toBe(true);
    expect(csv).toContain('20 Nov 2026,Zoe Client / Acme,Nov 2026,T');
    expect(toCsv([row()]).includes('Client / Project')).toBe(false);
  });

  it('sorts by a column either way, keeping empty values last', () => {
    const rows = [row({ id: 'a', title: 'B', deadline: null, priority: 'low' }), row({ id: 'b', title: 'A', deadline: '2026-11-01', priority: 'urgent' }), row({ id: 'c', title: 'C', deadline: '2026-12-01', priority: 'high' })];
    expect(sortRows(rows, 'title', 'asc').map((r) => r.id)).toEqual(['b', 'a', 'c']);
    expect(sortRows(rows, 'priority', 'desc').map((r) => r.id)).toEqual(['b', 'c', 'a']);
    expect(sortRows(rows, 'deadline', 'asc').map((r) => r.id)).toEqual(['b', 'c', 'a']);
    expect(sortRows(rows, 'deadline', 'desc').map((r) => r.id)).toEqual(['c', 'b', 'a']); // no deadline: still last
  });

  it('groups by day in the order given, newest first', () => {
    const rows = sortRows([row({ id: 'a', date: '2026-11-18' }), row({ id: 'b', date: '2026-11-20' }), row({ id: 'c', date: '2026-11-20' })], 'date', 'desc');
    expect(groupByDate(rows).map((g) => [g.date, g.rows.length])).toEqual([['2026-11-20', 2], ['2026-11-18', 1]]);
  });

  it('writes a CSV Excel can read: header, quoting, and no subfolder', () => {
    const csv = toCsv([row({ title: 'Say "hi", ok', details: 'line one\nline two', status: 'approved', completed_on: '2026-11-22' })]);
    expect(csv.startsWith('﻿Date,Month,Task name,Task details,Assigned to,Deadline,Status,Task priority,Task completion date\r\n')).toBe(true);
    expect(csv).toContain('20 Nov 2026,Nov 2026,"Say ""hi"", ok","line one\nline two",Mia,25 Nov 2026,Done,Medium,22 Nov 2026');
  });
});

describe('Daily tasks page', () => {
  beforeEach(() => {
    useAuthStore.setState({ user: { id: 'u1', role: 'employee', name: 'Mia' } as never });
  });
  const open = () =>
    render(
      <MemoryRouter>
        <DailyTasksPage />
      </MemoryRouter>
    );

  it('has a tab per project, the nine columns, and day groups newest first', async () => {
    vi.spyOn(dailyTasksApi, 'projects').mockResolvedValue([{ id: 'p1', name: 'Acme' }, { id: 'p2', name: 'Other' }]);
    const list = vi.spyOn(dailyTasksApi, 'list').mockResolvedValue({
      truncated: false,
      rows: [row({ id: 'a', title: 'Old task', date: '2026-11-18' }), row({ id: 'b', title: 'New task', date: '2026-11-20' })]
    });
    open();
    expect(await screen.findByText('New task')).toBeTruthy();
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['All', 'Acme', 'Other']); // All comes first and is the one open
    expect(screen.getByRole('tab', { name: 'All' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('columnheader', { name: /^Client \/ Project/ })).toBeTruthy();
    expect(screen.getAllByRole('columnheader').map((c) => c.textContent?.trim())[1]).toBe('Client / Project'); // right after Date
    expect(screen.getByRole('tab', { name: 'Other' })).toBeTruthy();
    for (const h of ['Date', 'Month', 'Task name', 'Task details', 'Assigned to', 'Deadline', 'Status', 'Task priority', 'Task completion date']) {
      expect(screen.getByRole('columnheader', { name: new RegExp(`^${h}`) })).toBeTruthy();
    }
    const groups = screen.getAllByRole('columnheader').filter((c) => c.getAttribute('scope') === 'colgroup').map((c) => c.textContent);
    expect(groups[0]).toContain('20 Nov 2026');
    expect(groups[1]).toContain('18 Nov 2026');
    expect(list.mock.calls[0][0]).toMatchObject({ projectId: undefined, from: thisMonth().from, to: thisMonth().to });
    expect(screen.getAllByText('Zoe Client / Acme', { selector: 'td' }).length).toBeGreaterThan(0);
    expect(screen.queryByText(/subfolder/i)).toBeNull();

    fireEvent.click(screen.getByRole('tab', { name: 'Other' }));
    await waitFor(() => expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ projectId: 'p2' })));
    expect(screen.queryByRole('columnheader', { name: /^Client \/ Project/ })).toBeNull(); // a project tab has the usual nine columns
  });

  it('filters by a date preset on any tab, together with the other filters', async () => {
    vi.spyOn(dailyTasksApi, 'projects').mockResolvedValue([{ id: 'p1', name: 'Acme' }]);
    const list = vi.spyOn(dailyTasksApi, 'list').mockResolvedValue({ truncated: false, rows: [row({ title: 'Only one' })] });
    open();
    await screen.findByText('Only one');
    fireEvent.click(screen.getByRole('tab', { name: 'Acme' }));
    const datePill = () => screen.getAllByRole('button').find((x) => x.getAttribute('aria-haspopup') === 'listbox' && x.textContent?.startsWith('Date'))!;
    fireEvent.click(datePill());
    fireEvent.click(screen.getByRole('button', { name: 'Yesterday' }));
    const y = rangeFor('yesterday');
    await waitFor(() => expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ projectId: 'p1', from: y.from, to: y.to })));
    fireEvent.click(datePill());
    fireEvent.click(screen.getByRole('button', { name: 'Custom range' }));
    expect(screen.getByText('From')).toBeTruthy();
    expect(screen.getByText('To')).toBeTruthy();
  });

  it('sorts by a column on click and drops the day groups', async () => {
    vi.spyOn(dailyTasksApi, 'projects').mockResolvedValue([{ id: 'p1', name: 'Acme' }]);
    vi.spyOn(dailyTasksApi, 'list').mockResolvedValue({ truncated: false, rows: [row({ id: 'a', title: 'Zeta' }), row({ id: 'b', title: 'Alpha' })] });
    open();
    await screen.findByText('Zeta');
    fireEvent.click(screen.getByRole('button', { name: /Task name/ }));
    const body = screen.getAllByRole('row').map((r) => r.textContent ?? '');
    expect(body.findIndex((t) => t.includes('Alpha'))).toBeLessThan(body.findIndex((t) => t.includes('Zeta')));
    expect(screen.getByRole('columnheader', { name: /Task name/ }).getAttribute('aria-sort')).toBe('ascending');
    expect(screen.queryAllByRole('columnheader').filter((c) => c.getAttribute('scope') === 'colgroup')).toHaveLength(0);
  });

  it('exports what is on screen as a CSV file', async () => {
    vi.spyOn(dailyTasksApi, 'projects').mockResolvedValue([{ id: 'p1', name: 'Acme' }]);
    vi.spyOn(dailyTasksApi, 'list').mockResolvedValue({ truncated: false, rows: [row({ title: 'Export me' })] });
    const create = vi.fn(() => 'blob:x');
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: vi.fn() });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    open();
    await screen.findByText('Export me');
    fireEvent.click(screen.getByRole('button', { name: /Export to Excel/ }));
    expect(create).toHaveBeenCalled();
    expect(click).toHaveBeenCalled();
  });

  it('says so when there are no projects', async () => {
    vi.spyOn(dailyTasksApi, 'projects').mockResolvedValue([]);
    open();
    expect(await screen.findByText('No projects yet')).toBeTruthy();
    expect(within(document.body).queryByRole('tablist')).toBeNull();
  });
});
