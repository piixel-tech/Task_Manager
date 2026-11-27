import { addDays, endOfMonth, format, parseISO, startOfMonth, subMonths } from 'date-fns';
import type { DailyTaskRow } from '../../services/http/dailyTasksApi';
import type { ApiPriority, ApiTaskStatus } from '../../services/http/taskApi';

export type SortKey = 'date' | 'project' | 'month' | 'title' | 'details' | 'assignee' | 'deadline' | 'status' | 'priority' | 'completed';
export type SortDir = 'asc' | 'desc';

export const STATUS_LABEL: Record<ApiTaskStatus, string> = {
  todo: 'To do',
  in_progress: 'In progress',
  submitted: 'In review',
  changes_requested: 'Changes requested',
  approved: 'Done'
};
export const PRIORITY_LABEL: Record<ApiPriority, string> = { low: 'Low', medium: 'Medium', high: 'High', urgent: 'Urgent' };
const PRIORITY_RANK: Record<ApiPriority, number> = { low: 0, medium: 1, high: 2, urgent: 3 };
const STATUS_RANK: Record<ApiTaskStatus, number> = { todo: 0, in_progress: 1, changes_requested: 2, submitted: 3, approved: 4 };

/** "24 Nov 2026" */
export const dayLabel = (iso: string | null): string => (iso ? format(parseISO(iso), 'd MMM yyyy') : '');
/** "Nov 2026" */
export const monthLabel = (iso: string): string => format(parseISO(iso), 'MMM yyyy');

/** First and last day of this month, as YYYY-MM-DD (the default range). */
export function thisMonth(now: Date = new Date()): { from: string; to: string } {
  const pad = (n: number) => String(n).padStart(2, '0');
  const y = now.getFullYear();
  const m = now.getMonth();
  const last = new Date(y, m + 1, 0).getDate();
  return { from: `${y}-${pad(m + 1)}-01`, to: `${y}-${pad(m + 1)}-${pad(last)}` };
}

export type DatePreset = 'today' | 'yesterday' | 'last7' | 'this_month' | 'last_month' | 'custom';

export const DATE_PRESETS: { value: DatePreset; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: 'last7', label: 'Last 7 days' },
  { value: 'this_month', label: 'This month' },
  { value: 'last_month', label: 'Last month' },
  { value: 'custom', label: 'Custom range' }
];

const ymd = (d: Date) => format(d, 'yyyy-MM-dd');

/** The dates (YYYY-MM-DD, both included) a preset stands for. "Custom range" has none of its own: the page keeps what was picked. */
export function rangeFor(preset: Exclude<DatePreset, 'custom'>, now: Date = new Date()): { from: string; to: string } {
  switch (preset) {
    case 'today':
      return { from: ymd(now), to: ymd(now) };
    case 'yesterday':
      return { from: ymd(addDays(now, -1)), to: ymd(addDays(now, -1)) };
    case 'last7':
      return { from: ymd(addDays(now, -6)), to: ymd(now) };
    case 'this_month':
      return { from: ymd(startOfMonth(now)), to: ymd(endOfMonth(now)) };
    case 'last_month': {
      const m = subMonths(now, 1);
      return { from: ymd(startOfMonth(m)), to: ymd(endOfMonth(m)) };
    }
  }
}

/** "Client / Project" for the All tab: the project's clients (if any) then the project. */
export const clientProject = (r: Pick<DailyTaskRow, 'project_name' | 'client_names'>): string => [r.client_names.join(', '), r.project_name].filter(Boolean).join(' / ');

/** What a column sorts by. Empty values (no deadline, not completed) always go last, whichever way it is sorted. */
function valueOf(r: DailyTaskRow, key: SortKey): string | number | null {
  switch (key) {
    case 'date':
    case 'month':
      return r.date;
    case 'project':
      return clientProject(r).toLowerCase();
    case 'title':
      return r.title.toLowerCase();
    case 'details':
      return r.details.toLowerCase() || null;
    case 'assignee':
      return r.assignee.name.toLowerCase();
    case 'deadline':
      return r.deadline;
    case 'status':
      return STATUS_RANK[r.status];
    case 'priority':
      return PRIORITY_RANK[r.priority];
    case 'completed':
      return r.completed_on;
  }
}

export function sortRows(rows: DailyTaskRow[], key: SortKey, dir: SortDir): DailyTaskRow[] {
  const sign = dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = valueOf(a, key);
    const y = valueOf(b, key);
    if (x === null && y === null) return 0;
    if (x === null) return 1;
    if (y === null) return -1;
    const c = x < y ? -1 : x > y ? 1 : 0;
    return c !== 0 ? c * sign : b.date.localeCompare(a.date) || a.title.localeCompare(b.title); // ties: newest day first
  });
}

/** Rows grouped by day, in the order they already have (so a date-sorted list gives the days newest first). */
export function groupByDate(rows: DailyTaskRow[]): { date: string; rows: DailyTaskRow[] }[] {
  const groups: { date: string; rows: DailyTaskRow[] }[] = [];
  for (const r of rows) {
    const last = groups[groups.length - 1];
    if (last && last.date === r.date) last.rows.push(r);
    else groups.push({ date: r.date, rows: [r] });
  }
  return groups;
}

export const PROJECT_HEADER = 'Client / Project';
export const CSV_HEADERS = ['Date', 'Month', 'Task name', 'Task details', 'Assigned to', 'Deadline', 'Status', 'Task priority', 'Task completion date'];

const cell = (v: string): string => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/** The sheet as CSV (what is on screen, in the same order). A leading byte-order mark makes Excel read it as UTF-8. */
export function toCsv(rows: DailyTaskRow[], withProject = false): string {
  const at = (cols: string[], extra: string) => (withProject ? [cols[0], extra, ...cols.slice(1)] : cols);
  const lines = [at(CSV_HEADERS, PROJECT_HEADER), ...rows.map((r) => at([dayLabel(r.date), monthLabel(r.date), r.title, r.details, r.assignee.name, dayLabel(r.deadline), STATUS_LABEL[r.status], PRIORITY_LABEL[r.priority], dayLabel(r.completed_on)], clientProject(r)))];
  return '﻿' + lines.map((l) => l.map(cell).join(',')).join('\r\n') + '\r\n';
}

/** Saves text as a file in the browser. */
export function downloadText(name: string, text: string, type = 'text/csv;charset=utf-8'): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
