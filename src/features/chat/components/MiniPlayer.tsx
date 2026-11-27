import React from 'react';
import { Mic, Pause, Play, X } from 'lucide-react';
import { useChatStore } from '../../../store/useChatStore';
import { useVoicePlayerStore } from '../../../store/useVoicePlayerStore';
import { mmss } from '../chatUtils';

/** A slim bar above the chat while a voice note is loaded: pause, speed, close, and a tap on the name goes to the note. */
export const MiniPlayer: React.FC<{ onOpenChat: (groupId: string, messageId: string) => void }> = ({ onOpenChat }) => {
  const current = useVoicePlayerStore((s) => s.current);
  const playing = useVoicePlayerStore((s) => s.playing);
  const at = useVoicePlayerStore((s) => s.at);
  const length = useVoicePlayerStore((s) => s.length);
  const speed = useVoicePlayerStore((s) => s.speed);
  const chatName = useChatStore((s) => s.groups.find((g) => g.id === current?.groupId)?.name);
  if (!current) return null;
  const { toggle, cycleSpeed, close } = useVoicePlayerStore.getState();
  return (
    <div role="region" aria-label="Voice message player" className="mb-3 flex items-center gap-2 rounded-full bg-[var(--tm-card)] px-2 py-1.5 ring-1 ring-[var(--tm-border)]">
      <button type="button" aria-label={playing ? 'Pause voice message' : 'Play voice message'} onClick={() => void toggle(current)} className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[var(--tm-ink)] text-[var(--tm-card)]">
        {playing ? <Pause className="h-4 w-4" fill="currentColor" /> : <Play className="ml-0.5 h-4 w-4" fill="currentColor" />}
      </button>
      <button type="button" onClick={() => onOpenChat(current.groupId, current.id)} className="flex min-w-0 flex-1 items-center gap-2 text-left" title="Go to this voice message">
        <Mic className="h-4 w-4 shrink-0 text-[var(--tm-ink-soft)]" />
        <span className="min-w-0 truncate text-[13px] font-semibold text-[var(--tm-ink)]">
          {current.from}
          {chatName && <span className="font-normal text-[var(--tm-ink-muted)]"> · {chatName}</span>}
        </span>
        <span className="ml-auto shrink-0 text-[12px] tabular-nums text-[var(--tm-ink-muted)]">
          {mmss(at)} / {mmss(length)}
        </span>
      </button>
      <button type="button" onClick={cycleSpeed} aria-label={`Playback speed ${speed}x`} className="shrink-0 rounded-full bg-[var(--tm-bg-sunken)] px-2 py-1 text-[11px] font-bold tabular-nums text-[var(--tm-ink-soft)]">
        {speed}x
      </button>
      <button type="button" aria-label="Close player" onClick={close} className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[var(--tm-ink-soft)] hover:bg-[var(--tm-bg-sunken)]">
        <X className="h-4 w-4" />
      </button>
    </div>
  );
};
