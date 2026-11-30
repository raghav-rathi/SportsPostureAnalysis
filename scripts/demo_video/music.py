#!/usr/bin/env python3
"""Synthesises the film's music bed: a quiet pad, a soft plucked pattern, a low pulse.

No samples and no external audio: every sound is built from sines here, so the track is free to ship.

    python scripts/demo_video/music.py --seconds 124.45 --out /tmp/seam/music.wav --cues 21.65,116.2

`--cues` are the starts of the title cards, where the pulse drops out for a bar. `make_film.mjs render` prints
both numbers for the current timeline.
"""
from __future__ import annotations

import argparse
import wave
from typing import List, Sequence

import numpy as np

SR = 44100
BPM = 96.0
BEAT = 60.0 / BPM
BAR = 4 * BEAT

# D major: Dmaj7, Bm7, Gmaj7, Asus2. Voiced in the middle of the keyboard, roots an octave below.
A4 = 440.0


def hz(note: float) -> float:
    """MIDI note number to frequency."""
    return A4 * 2.0 ** ((note - 69) / 12.0)


CHORDS = [
    {"root": 38, "pad": [50, 57, 61, 66], "arp": [62, 69, 73, 78]},   # Dmaj7
    {"root": 35, "pad": [47, 54, 57, 62], "arp": [59, 66, 69, 74]},   # Bm7
    {"root": 31, "pad": [43, 50, 54, 59], "arp": [55, 62, 66, 71]},   # Gmaj7
    {"root": 33, "pad": [45, 52, 59, 61], "arp": [57, 64, 71, 73]},   # Asus2 with the major third on top
]


def env(n: int, attack: float, release: float) -> np.ndarray:
    """Raised-cosine attack and release over n samples."""
    e = np.ones(n)
    a = min(n // 2, int(attack * SR))
    r = min(n - a, int(release * SR))
    if a:
        e[:a] = 0.5 - 0.5 * np.cos(np.linspace(0, np.pi, a))
    if r:
        e[n - r:] = 0.5 + 0.5 * np.cos(np.linspace(0, np.pi, r))
    return e


def pad_note(freq: float, seconds: float) -> np.ndarray:
    """Two slightly detuned voices with a few soft overtones."""
    n = int(seconds * SR)
    t = np.arange(n) / SR
    out = np.zeros(n)
    for detune, phase in ((-0.0035, 0.0), (0.0035, 1.3)):
        f = freq * (1 + detune)
        for k, amp in ((1, 1.0), (2, 0.42), (3, 0.22), (4, 0.11), (5, 0.05)):
            out += amp * np.sin(2 * np.pi * f * k * t + phase * k)
    return out * env(n, 0.9, 1.1)


def pluck(freq: float, seconds: float = 1.1) -> np.ndarray:
    """A mallet-like note: a sine with two overtones that die away first."""
    n = int(seconds * SR)
    t = np.arange(n) / SR
    body = (
        np.sin(2 * np.pi * freq * t)
        + 0.4 * np.sin(2 * np.pi * 2 * freq * t) * np.exp(-t * 8)
        + 0.14 * np.sin(2 * np.pi * 3 * freq * t) * np.exp(-t * 16)
    )
    return body * np.exp(-t * 4.6) * env(n, 0.004, 0.2)


def pulse() -> np.ndarray:
    """A soft low thump: a sine falling from 95 to 48 Hz."""
    n = int(0.22 * SR)
    t = np.arange(n) / SR
    f = 48 + 47 * np.exp(-t * 26)
    return np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 15) * env(n, 0.003, 0.05)


def tick(rng: np.random.Generator) -> np.ndarray:
    """A very quiet high tick made from filtered noise."""
    n = int(0.05 * SR)
    noise = rng.standard_normal(n)
    noise = np.diff(noise, prepend=0.0)  # tilt towards the highs
    return noise * np.exp(-np.arange(n) / SR * 90)


def add(buf: np.ndarray, sig: np.ndarray, at: float, gain: float, pan: float = 0.0) -> None:
    i = int(at * SR)
    if i >= buf.shape[0]:
        return
    sig = sig[: buf.shape[0] - i]
    left, right = np.cos((pan + 1) * np.pi / 4), np.sin((pan + 1) * np.pi / 4)
    buf[i:i + len(sig), 0] += sig * gain * left
    buf[i:i + len(sig), 1] += sig * gain * right


def reverb(x: np.ndarray, seconds: float = 2.2, mix: float = 0.22, seed: int = 7) -> np.ndarray:
    """Convolution with decaying noise, a different tail per channel."""
    rng = np.random.default_rng(seed)
    n = int(seconds * SR)
    t = np.arange(n) / SR
    out = np.empty_like(x)
    for ch in range(2):
        ir = rng.standard_normal(n) * np.exp(-t * 3.2)
        ir[: int(0.012 * SR)] = 0.0
        ir /= np.sqrt(np.sum(ir**2))
        size = 1 << int(np.ceil(np.log2(x.shape[0] + n)))
        wet = np.fft.irfft(np.fft.rfft(x[:, ch], size) * np.fft.rfft(ir, size), size)[: x.shape[0]]
        out[:, ch] = (1 - mix) * x[:, ch] + mix * wet
    return out


def lowpass(x: np.ndarray, cutoff: float) -> np.ndarray:
    """A gentle FFT low-pass (12 dB per octave above the cutoff)."""
    spec = np.fft.rfft(x, axis=0)
    f = np.fft.rfftfreq(x.shape[0], 1 / SR)
    gain = 1.0 / np.sqrt(1 + (f / cutoff) ** 4)
    return np.fft.irfft(spec * gain[:, None], x.shape[0], axis=0)


def build(seconds: float, cues: Sequence[float]) -> np.ndarray:
    rng = np.random.default_rng(3)
    n = int(seconds * SR)
    pad = np.zeros((n, 2))
    arp = np.zeros((n, 2))
    low = np.zeros((n, 2))
    bars = int(np.ceil(seconds / BAR)) + 1
    kick, pulse_from, pulse_to = pulse(), 15.0, seconds - 8.0
    arp_from, arp_to = 3.4, seconds - 5.0

    def in_drop(t: float) -> bool:
        return any(c - 0.2 <= t < c + BAR for c in cues)

    for b in range(bars):
        t0 = b * BAR
        ch = CHORDS[b % len(CHORDS)]
        for i, note in enumerate(ch["pad"]):
            add(pad, pad_note(hz(note), BAR + 1.6), t0 - 0.5 if b else 0.0, 0.05, pan=(-0.5, -0.15, 0.2, 0.5)[i])
        for i, note in enumerate(ch["pad"][2:]):  # the top two notes again, an octave up and quieter, for air
            add(pad, pad_note(hz(note + 12), BAR + 1.6), t0 - 0.5 if b else 0.0, 0.024, pan=(0.35, -0.35)[i])
        add(low, np.sin(2 * np.pi * hz(ch["root"]) * np.arange(int((BAR + 0.4) * SR)) / SR) * env(int((BAR + 0.4) * SR), 0.25, 0.5), t0,
            0.034 if t0 >= pulse_from - BAR else 0.022)
        # Eighth notes over the chord, quieter on the off-beats.
        order = (0, 2, 1, 3, 2, 1, 3, 2) if b % 2 == 0 else (0, 1, 2, 3, 1, 2, 3, 1)
        for s, idx in enumerate(order):
            t = t0 + s * BEAT / 2
            if arp_from <= t < arp_to:
                add(arp, pluck(hz(ch["arp"][idx] + 12)), t, 0.07 if s % 2 == 0 else 0.046, pan=0.45 if s % 2 else -0.45)
        for s in range(4):
            t = t0 + s * BEAT
            if pulse_from <= t < pulse_to and not in_drop(t):
                if s in (0, 2):
                    add(low, kick, t, 0.27)
                add(arp, tick(rng), t + BEAT / 2, 0.018, pan=0.2)

    # A dotted-eighth echo on the plucked pattern.
    delay = int(0.75 * BEAT * SR)
    echo = np.zeros_like(arp)
    echo[delay:] = arp[:-delay] * 0.34
    echo[2 * delay:] += arp[:-2 * delay] * 0.14
    # The pad and the plucks share the room; the low end stays dry so it does not blur.
    mix = reverb(lowpass(pad, 3800.0) + arp + echo[:, ::-1]) + low
    spec = np.fft.rfft(mix, axis=0)
    f = np.fft.rfftfreq(n, 1 / SR)
    mix = np.fft.irfft(spec * (1.0 / np.sqrt(1 + (36.0 / np.maximum(f, 1e-3)) ** 4))[:, None], n, axis=0)  # high-pass at 36 Hz
    rms = np.sqrt(np.mean(mix**2, axis=0))
    mix *= (rms.mean() / rms)[None, :]  # level the two channels

    # Fade in over the logo, out over the last bars, then set the level.
    fade = np.ones(n)
    a, r = int(1.2 * SR), int(4.5 * SR)
    fade[:a] = np.linspace(0, 1, a) ** 2
    fade[n - r:] = np.linspace(1, 0, r) ** 2
    mix *= fade[:, None]
    mix /= np.max(np.abs(mix)) + 1e-9
    return np.tanh(mix * 1.15) * 0.62  # soft ceiling at about -4 dBFS


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--seconds", type=float, required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--cues", default="")
    args = ap.parse_args()
    cues: List[float] = [float(c) for c in args.cues.split(",") if c.strip()]
    audio = build(args.seconds, cues)
    pcm = (np.clip(audio, -1, 1) * 32767).astype("<i2")
    with wave.open(args.out, "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())
    print(f"wrote {args.out}: {args.seconds:.1f} s, peak {np.max(np.abs(audio)):.3f}")


if __name__ == "__main__":
    main()
