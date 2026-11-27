import React, { useEffect, useRef, useState } from 'react';
import { AtSign, Bell, BellOff, Check } from 'lucide-react';
import { chatApi, type ChatGroup } from '../../../services/http/chatApi';
import { isMutedKey, useMutesStore, type MuteDuration } from '../../../store/useMutesStore';
import { useChatStore } from '../../../store/useChatStore';
import { toast } from '../../../store/useToastStore';

const MUTES: { id: MuteDuration; label: string }[] = [
  { id: '8h', label: 'Mute for 8 hours' },
  { id: '1w', label: 'Mute for 1 week' },
  { id: 'always', label: 'Mute always' }
];

const item = 'flex w-full items-center gap-2 rounded-[var(--tm-radius-sm)] px-3 py-2 text-left text-[13px] font-semibold text-[var(--tm-ink)] hover:bg-[var(--tm-bg-sunken)]';

/**
 * The bell on a chat: hear about every message, only @mentions and approvals, or mute it for 8 hours, a week or for good.
 * Muting works as it always has (mentions and approvals still reach the bell); "Mentions only" is the new middle step.
 */
export const GroupNotifyMenu: React.FC<{ group: ChatGroup }> = ({ group }) => {
  const mutes = useMutesStore((s) => s.mutes);
  const setMute = useMutesStore((s) => s.set);
  const key = `chat:${group.id}`;
  const muted = isMutedKey(mutes, key);
  const mentionsOnly = group.notify_mode === 'mentions';
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  const until = mutes[key];
  const note = !muted ? null : until === 'always' ? 'Muted' : `Muted until ${new Date(until).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`;

  const mode = async (next: 'all' | 'mentions') => {
    setOpen(false);
    if ((group.notify_mode ?? 'all') === next) return;
    try {
      useChatStore.getState().upsertGroup(await chatApi.setNotifyMode(group.id, next));
      toast.success(next === 'mentions' ? 'Only mentions and approvals will notify you' : 'You will be notified of every message');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not change the notification setting');
    }
  };
  const mute = (duration: MuteDuration) => {
    void setMute(key, duration);
    setOpen(false);
  };

  const label = muted ? 'Notifications muted' : mentionsOnly ? 'Notifications: mentions only' : 'Notification settings';
  return (
    <div ref={ref} className="relative">
      <button type="button" aria-label={label} title={note ?? label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="tc-ico grid place-items-center text-[var(--tm-ink-soft)] hover:bg-[var(--tm-bg-sunken)]">
        {muted ? <BellOff className="h-5 w-5 text-[var(--tm-primary-dark)]" /> : mentionsOnly ? <AtSign className="h-5 w-5 text-[var(--tm-primary-dark)]" /> : <Bell className="h-5 w-5" />}
      </button>
      {open && (
        <div role="menu" className="glass-strong absolute right-0 top-[calc(100%+6px)] z-50 w-56 rounded-[var(--tm-radius-md)] p-1.5">
          {note && <p className="px-3 py-1.5 text-[11.5px] font-semibold text-[var(--tm-ink-muted)]">{note}</p>}
          <button role="menuitemradio" aria-checked={!mentionsOnly} type="button" className={item} onClick={() => void mode('all')}>
            <span className="w-4">{!mentionsOnly && <Check className="h-4 w-4" />}</span> All messages
          </button>
          <button role="menuitemradio" aria-checked={mentionsOnly} type="button" className={item} onClick={() => void mode('mentions')}>
            <span className="w-4">{mentionsOnly && <Check className="h-4 w-4" />}</span> Mentions only
          </button>
          <div className="my-1 h-px bg-[var(--tm-border)]" />
          {MUTES.map((o) => (
            <button key={o.id} role="menuitem" type="button" onClick={() => mute(o.id)} className={item}>
              <span className="w-4" /> {o.label}
            </button>
          ))}
          {muted && (
            <button role="menuitem" type="button" onClick={() => mute('off')} className={`${item} !font-bold !text-[var(--tm-primary-dark)]`}>
              <span className="w-4" /> Unmute
            </button>
          )}
        </div>
      )}
    </div>
  );
};
