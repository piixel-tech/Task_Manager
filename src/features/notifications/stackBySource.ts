/**
 * "Stack" notification style: what counts as the same source, shared by the bell and the on-screen popups.
 * Order matters: approvals and leave are their own piles wherever they link to, then the chat, task or page.
 */
export interface Source {
  key: string;
  label: string;
}

export function sourceOf(type: string | undefined, link: string | undefined): Source {
  const t = type ?? '';
  const l = link ?? '';
  if (/^(approval|client_approval|review_)/.test(t)) return { key: 'approvals', label: 'Approvals' };
  if (t.startsWith('leave_')) return { key: 'leave', label: 'Leave' };
  const chat = /[?&]group=([^&]+)/.exec(l);
  if (chat) return { key: `chat:${chat[1]}`, label: 'Chat' };
  const task = /\/tasks\/([^/?&#]+)/.exec(l);
  if (task) return { key: `task:${task[1]}`, label: 'Task' };
  if (t.startsWith('office_')) return { key: 'office', label: 'Office board' };
  if (t.startsWith('booking_') || t.startsWith('meeting_')) return { key: 'calendar', label: 'Calendar' };
  if (t.startsWith('requirement_')) return { key: 'requirements', label: 'Requirements' };
  const sub = /\/subfolders\/([^/?&#]+)/.exec(l);
  if (sub) return { key: `subfolder:${sub[1]}`, label: 'Subfolder' };
  const project = /\/projects\/([^/?&#]+)/.exec(l);
  if (project) return { key: `project:${project[1]}`, label: 'Project' };
  return { key: `type:${t || l || 'other'}`, label: 'Updates' };
}

export interface Stack<T> extends Source {
  /** Newest first. */
  items: T[];
}

/** Piles `newestFirst` by source. The pile with the newest item comes first. */
export function stackBySource<T>(newestFirst: T[], source: (item: T) => Source): Stack<T>[] {
  const stacks = new Map<string, Stack<T>>();
  for (const item of newestFirst) {
    const s = source(item);
    const stack = stacks.get(s.key);
    if (stack) stack.items.push(item);
    else stacks.set(s.key, { ...s, items: [item] });
  }
  return [...stacks.values()];
}
