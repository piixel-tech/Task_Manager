"""Makes the soft notification sounds in public/sounds from scratch (plain maths, no samples), so they are original and free to use.

    python scripts/make_sounds.py

Every sound is mono, 16-bit, 44.1 kHz and under a second, with a soft start (no click) and a smooth end, peaking around -2 dB.
"""
import math
import random
import struct
import wave
from pathlib import Path

SR = 44100
OUT = Path(__file__).resolve().parent.parent / "public" / "sounds"
TAU = 2 * math.pi


def blank(seconds: float) -> list[float]:
    return [0.0] * int(SR * seconds)


def add(buf: list[float], start: float, samples: list[float], gain: float = 1.0) -> None:
    i0 = int(start * SR)
    for i, v in enumerate(samples):
        if i0 + i < len(buf):
            buf[i0 + i] += v * gain


def tone(freq: float, seconds: float, partials=((1.0, 1.0),), decay: float = 6.0, attack: float = 0.006) -> list[float]:
    """A note: partials are (frequency ratio, level); it fades in over `attack` and dies away exponentially."""
    out = []
    for i in range(int(SR * seconds)):
        t = i / SR
        env = min(1.0, t / attack) * math.exp(-decay * t)
        out.append(env * sum(a * math.sin(TAU * freq * r * t) for r, a in partials))
    return out


def finish(buf: list[float], name: str, peak: float = 0.8) -> None:
    fade = int(0.04 * SR)  # a smooth end, never a click
    for i in range(min(fade, len(buf))):
        buf[-1 - i] *= i / fade
    top = max(abs(v) for v in buf) or 1.0
    scale = peak / top
    with wave.open(str(OUT / f"{name}.wav"), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(b"".join(struct.pack("<h", int(max(-1, min(1, v * scale)) * 32767)) for v in buf))
    print(f"{name}.wav  {len(buf) / SR:.2f}s")


def marimba() -> None:  # two warm wooden notes
    buf = blank(0.85)
    for start, f in ((0.0, 784.0), (0.13, 1174.7)):
        add(buf, start, tone(f, 0.7, ((1, 1.0), (4.0, 0.28), (10.0, 0.05)), decay=8.5, attack=0.003))
    finish(buf, "marimba")


def woodtap() -> None:  # two soft taps on wood
    random.seed(7)
    buf = blank(0.45)
    for start in (0.0, 0.15):
        tap = []
        low = 0.0
        for i in range(int(SR * 0.16)):
            t = i / SR
            low += 0.18 * (random.uniform(-1, 1) - low)  # soft, low-passed noise
            tap.append(math.exp(-45 * t) * (0.9 * math.sin(TAU * 640 * t) + 0.6 * low) * min(1, t / 0.002))
        add(buf, start, tap)
    finish(buf, "woodtap")


def glass() -> None:  # a gentle glass chime
    buf = blank(0.95)
    add(buf, 0.0, tone(1318.5, 0.9, ((1, 1.0), (2.0, 0.18), (3.0, 0.06)), decay=4.8))
    add(buf, 0.11, tone(1975.5, 0.8, ((1, 0.8), (2.0, 0.1)), decay=5.5))
    finish(buf, "glass")


def harp() -> None:  # two plucked strings
    random.seed(3)

    def pluck(freq: float, seconds: float) -> list[float]:
        n = int(SR / freq)
        ring = [random.uniform(-1, 1) for _ in range(n)]
        out = []
        for i in range(int(SR * seconds)):
            j = i % n
            nxt = ring[(j + 1) % n]
            ring[j] = 0.9965 * 0.5 * (ring[j] + nxt)
            out.append(ring[j] * min(1, i / (0.004 * SR)))
        return out

    buf = blank(0.9)
    add(buf, 0.0, pluck(659.3, 0.8))
    add(buf, 0.12, pluck(987.8, 0.75), 0.9)
    finish(buf, "harp")


def bubble() -> None:  # two small rising bubbles
    buf = blank(0.5)
    for start, f0, f1, gain in ((0.0, 420.0, 980.0, 1.0), (0.17, 520.0, 1180.0, 0.7)):
        out, phase = [], 0.0
        for i in range(int(SR * 0.16)):
            t = i / SR
            f = f0 + (f1 - f0) * min(1.0, t / 0.12)
            phase += TAU * f / SR
            out.append(math.sin(phase) * math.exp(-17 * t) * min(1, t / 0.004))
        add(buf, start, out, gain)
    finish(buf, "bubble")


def dewdrop() -> None:  # two soft rounded notes, up
    buf = blank(0.8)
    add(buf, 0.0, tone(659.3, 0.7, ((1, 1.0), (2.0, 0.12)), decay=7.0, attack=0.01))
    add(buf, 0.14, tone(987.8, 0.62, ((1, 1.0), (2.0, 0.1)), decay=7.5, attack=0.01))
    finish(buf, "dewdrop")


def crystal() -> None:  # a clear little bell
    buf = blank(0.95)
    add(buf, 0.0, tone(1046.5, 0.92, ((1, 1.0), (2.0, 0.5), (2.76, 0.32), (5.4, 0.1)), decay=4.6, attack=0.004))
    finish(buf, "crystal")


def softpop() -> None:  # a round, soft pop
    out, phase = [], 0.0
    for i in range(int(SR * 0.22)):
        t = i / SR
        f = 230 + 520 * math.exp(-38 * t)  # a quick drop in pitch
        phase += TAU * f / SR
        out.append(math.sin(phase) * math.exp(-19 * t) * min(1, t / 0.003))
    finish(out, "softpop")


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    for make in (marimba, woodtap, glass, harp, bubble, dewdrop, crystal, softpop):
        make()
