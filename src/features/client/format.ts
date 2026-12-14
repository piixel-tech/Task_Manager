import type { ClientApproval } from '../../services/http/clientWorkApi';

export const deliverableLink = (subfolderId: string, month: string, itemId: string) =>
  `/client/deliverables?subfolder=${subfolderId}&month=${month}&item=${itemId}`;

export const shortDay = (ymd: string) => new Date(`${ymd}T00:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

export const shortDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Monday to Sunday of the week `now` is in. */
export function dueThisWeek(due: string | null, now = new Date()): boolean {
  if (!due) return false;
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
  const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6);
  return due >= ymd(monday) && due <= ymd(sunday);
}

/** Is the "approve by" day close (today or tomorrow) or gone? Used for a soft highlight only. */
export function approveByState(day: string | null, now = new Date()): 'near' | 'past' | null {
  if (!day) return null;
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  if (day < ymd(now)) return 'past';
  return day <= ymd(tomorrow) ? 'near' : null;
}

export type ApprovalTab = 'pending' | 'approved' | 'rejected' | 'all';

/** The rows of a tab: what is waiting comes first, oldest first; everything answered newest first. */
export function approvalsFor(items: ClientApproval[], tab: ApprovalTab, subfolderId = '', search = ''): ClientApproval[] {
  const q = search.trim().toLowerCase();
  const found = items.filter(
    (i) =>
      (tab === 'all' || i.status === tab) &&
      (!subfolderId || i.subfolder?.id === subfolderId) &&
      (!q || [i.title, i.subfolder?.name, i.group_name, i.submitted_by?.name].some((t) => t?.toLowerCase().includes(q)))
  );
  const waiting = found.filter((i) => i.status === 'pending').sort((a, b) => a.asked_at.localeCompare(b.asked_at));
  const rest = found.filter((i) => i.status !== 'pending').sort((a, b) => b.asked_at.localeCompare(a.asked_at));
  return [...waiting, ...rest];
}

/** A chat question's second button. Questions saved with the old default word read "Rework"; custom words are kept. */
export const reworkLabel = (label?: string) => (!label || label === 'Reject' ? 'Rework' : label);

/** One card per piece of work: only the newest version of a task's submissions (earlier ones are its history). */
export function latestVersions(items: ClientApproval[]): ClientApproval[] {
  const newest = new Map<string, ClientApproval>();
  for (const i of items) {
    const key = i.task_id ? `${i.task_id}:${i.submitted_by?.id ?? ''}` : i.id;
    const seen = newest.get(key);
    if (!seen || i.asked_at > seen.asked_at) newest.set(key, i);
  }
  return items.filter((i) => [...newest.values()].includes(i));
}
