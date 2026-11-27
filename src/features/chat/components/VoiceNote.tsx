import React, { useEffect, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import { voiceSource, useVoicePlayerStore, type VoiceItem } from '../../../store/useVoicePlayerStore';
import { mmss } from '../chatUtils';

const BARS = 36;

/** A flat, repeatable set of bar heights for when the audio cannot be read (or while it loads). */
const placeholderBars = (seed: string): number[] => {
  let h = 0;
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return Array.from({ length: BARS }, (_, i) => 0.25 + 0.6 * Math.abs(Math.sin((h % 97) + i * 1.7)));
};

/** Bar heights (0..1) from the real audio: the loudest sample in each slice. */
async function peaksOf(blob: Blob): Promise<number[] | null> {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return null;
    const ctx = new Ctx();
    const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
    void ctx.close();
    const data = buf.getChannelData(0);
    const size = Math.max(1, Math.floor(data.length / BARS));
    const raw = Array.from({ length: BARS }, (_, i) => {
      let max = 0;
      for (let j = i * size; j < Math.min(data.length, (i + 1) * size); j += 8) max = Math.max(max, Math.abs(data[j]));
      return max;
    });
    const top = Math.max(...raw, 0.01);
    return raw.map((v) => 0.18 + 0.82 * (v / top));
  } catch {
    return null;
  }
}

/**
 * A voice note: play / pause, a waveform you can tap to seek, the time, and 1x / 1.5x / 2x speed. Playing is done by the app's
 * one player, so it carries on while you scroll or open another chat (the mini player shows it), and the next note plays after it.
 */
export const VoiceNote: React.FC<{ item: VoiceItem }> = ({ item }) => {
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [bars, setBars] = useState<number[]>(() => placeholderBars(item.url));
  const mine = useVoicePlayerStore((s) => s.current?.id === item.id);
  const playing = useVoicePlayerStore((s) => s.current?.id === item.id && s.playing);
  const at = useVoicePlayerStore((s) => (s.current?.id === item.id ? s.at : 0));
  const playerLength = useVoicePlayerStore((s) => (s.current?.id === item.id ? s.length : 0));
  const speed = useVoicePlayerStore((s) => s.speed);
  const length = playerLength || item.seconds || 0;

  useEffect(() => {
    let cancelled = false;
    setReady(false);
    setFailed(false);
    voiceSource(item.url)
      .then(async ({ blob }) => {
        if (cancelled) return;
        setReady(true);
        const real = await peaksOf(blob);
        if (real && !cancelled) setBars(real);
      })
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
  }, [item.url]);

  if (failed) return <p className="text-[12px] text-[var(--tm-ink-muted)]">Voice note unavailable</p>;

  const { toggle, seek, cycleSpeed } = useVoicePlayerStore.getState();
  const progress = mine && length ? at / length : 0;

  return (
    <div className="tc-card flex w-64 max-w-full items-center gap-2.5" role="group" aria-label="Voice message">
      <button
        type="button"
        onClick={() => void toggle(item)}
        disabled={!ready}
        aria-label={playing ? 'Pause voice message' : 'Play voice message'}
        className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[var(--tm-ink)] text-[var(--tm-card)] disabled:opacity-50"
      >
        {playing ? <Pause className="h-4 w-4" fill="currentColor" /> : <Play className="ml-0.5 h-4 w-4" fill="currentColor" />}
      </button>
      <div className="min-w-0 flex-1">
        <div
          role="slider"
          aria-label="Seek"
          aria-valuemin={0}
          aria-valuemax={Math.round(length)}
          aria-valuenow={Math.round(mine ? at : 0)}
          onClick={(e) => {
            if (!mine) return;
            const r = e.currentTarget.getBoundingClientRect();
            seek((e.clientX - r.left) / r.width);
          }}
          className="flex h-7 cursor-pointer items-center gap-[2px]"
        >
          {bars.map((h, i) => (
            <span key={i} style={{ height: `${Math.round(h * 100)}%` }} className={`w-[3px] shrink-0 rounded-full ${i / BARS < progress ? 'bg-[var(--tm-ink)]' : 'bg-[var(--tm-ink-muted)]/50'}`} />
          ))}
        </div>
        <p className="mt-0.5 text-[11px] tabular-nums text-[var(--tm-ink-muted)]">{mmss(mine && (playing || at > 0) ? at : length)}</p>
      </div>
      <button type="button" onClick={cycleSpeed} aria-label={`Playback speed ${speed}x`} className="shrink-0 rounded-full bg-[var(--tm-bg-sunken)] px-2 py-1 text-[11px] font-bold tabular-nums text-[var(--tm-ink-soft)]">
        {speed}x
      </button>
    </div>
  );
};
