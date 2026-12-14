import type { ChatGroup, ChatMessage, MessageStatus } from '../../services/http/chatApi';

export const REACTIONS = ['👍', '❤️', '😂', '😮', '🙏', '🎉'];

/** Short text for the group list and reply quotes. */
export function previewOf(m: ChatMessage): string {
  if (m.deleted) return 'This message was deleted';
  if (m.type === 'approval') return `${m.reminder ? '⏰ Reminder' : '✅ Approval'}: ${m.text || m.approval?.question || ''}`;
  if (m.type === 'image') return m.gif ? `🎞️ ${m.gif.kind === 'sticker' ? 'Sticker' : 'GIF'}` : `📷 ${m.text || 'Photo'}`;
  if (m.type === 'voice') return '🎤 Voice message';
  if (m.type === 'system') return m.text || m.body;
  if (m.type === 'poll') return `📊 Poll: ${m.poll?.question ?? m.text}`;
  if (m.type === 'file') return `📎 ${m.text || m.file?.name || 'File'}`;
  return m.text;
}

/** Who a message is waiting on: everyone but the sender who was already in the group when it was sent. */
export function recipientsOf(m: ChatMessage, group: ChatGroup): string[] {
  const sent = new Date(m.created_at).getTime();
  return group.members
    .map((u) => u.id)
    .filter((id) => id !== m.sender?.id && new Date(group.joined_at[id] ?? group.created_at).getTime() <= sent);
}

/** A voice note everyone it was meant for has listened to (the sender's mic turns blue). */
export function playedByAll(m: ChatMessage, group: ChatGroup | undefined): boolean {
  if (!group || !m.played_by?.length) return false;
  const heard = new Set(m.played_by.map((r) => r.user_id));
  const rec = recipientsOf(m, group);
  return rec.length > 0 && rec.every((id) => heard.has(id));
}

/** ✓ sent, ✓✓ delivered to everyone, blue ✓✓ seen by everyone. */
export function statusOf(m: ChatMessage, group: ChatGroup | undefined): MessageStatus {
  if (!group) return m.status;
  const rec = recipientsOf(m, group);
  const seen = new Set(m.seen_by.map((r) => r.user_id));
  const delivered = new Set([...seen, ...m.delivered_to.map((r) => r.user_id)]);
  if (rec.length && rec.every((id) => seen.has(id))) return 'seen';
  if (rec.length && rec.every((id) => delivered.has(id))) return 'delivered';
  return 'sent';
}

export const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** Time for the group list: the clock today, "Yesterday", then the date. */
export function listTime(iso: string): string {
  const d = new Date(iso);
  const days = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days <= 0) return clock(iso);
  if (days === 1) return 'Yesterday';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/** Divider label between days: "Today", "Yesterday", or a full date. */
export function dayLabel(iso: string): string {
  const d = new Date(iso);
  const days = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}

export const sameDay = (a: string, b: string) => new Date(a).toDateString() === new Date(b).toDateString();

export const mmss = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

/** `<input type="datetime-local">` wants local time as YYYY-MM-DDTHH:mm. */
export const toLocalInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

/** "Tomorrow at 9:00 AM", "Mon, Nov 3 at 9:00 AM"... for confirmations and the scheduled list. */
export function whenLabel(d: Date): string {
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const days = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86_400_000);
  if (days === 0) return `today at ${time}`;
  if (days === 1) return `tomorrow at ${time}`;
  return `${d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })} at ${time}`;
}

/** The quick "send later" choices, in the browser's time zone. */
export function scheduleOptions(now = new Date()): { label: string; hint: string; when: Date }[] {
  const nineAm = (daysAhead: number) => {
    const d = new Date(now);
    d.setDate(d.getDate() + daysAhead);
    d.setHours(9, 0, 0, 0);
    return d;
  };
  const toMonday = ((8 - now.getDay()) % 7) || 7; // always the coming Monday, never today
  const hint = (d: Date) => d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
  const tomorrow = nineAm(1);
  const monday = nineAm(toMonday);
  return [
    { label: 'Tomorrow 9:00 AM', hint: hint(tomorrow), when: tomorrow },
    { label: 'Next Monday 9:00 AM', hint: hint(monday), when: monday }
  ];
}

/** "Online", or "last seen today at 3:10 PM" / "last seen yesterday at ..." / "last seen 3 Nov". Empty when it was never known. */
export function presenceLabel(p: { online: boolean; last_seen: string | null } | undefined): string {
  if (!p) return '';
  if (p.online) return 'Online';
  if (!p.last_seen) return '';
  const days = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(p.last_seen).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days <= 0) return `last seen today at ${clock(p.last_seen)}`;
  if (days === 1) return `last seen yesterday at ${clock(p.last_seen)}`;
  return `last seen ${new Date(p.last_seen).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
}

/** Does a client's chat belong under this project? One tied to no project shows under all of them. */
export const inProject = (g: { project_ids?: string[] }, projectId?: string) => !projectId || !g.project_ids?.length || g.project_ids.includes(projectId);
