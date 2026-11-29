/** Short WebAudio chimes for the live camera (no audio files). Call `unlockAudio()` from a user action first. */
let ctx: AudioContext | null = null;

export function unlockAudio(): void {
  if (typeof window === "undefined" || typeof AudioContext === "undefined") return;
  ctx ??= new AudioContext();
  if (ctx.state === "suspended") void ctx.resume();
}

const NOTES: Record<"ready" | "mark" | "captured", number[]> = {
  ready: [660],
  mark: [880, 1320],
  captured: [660, 880, 1100],
};

export function chime(kind: keyof typeof NOTES, muted = false): void {
  if (muted || !ctx || ctx.state !== "running") return;
  const t0 = ctx.currentTime;
  NOTES[kind].forEach((freq, i) => {
    const osc = ctx!.createOscillator();
    const gain = ctx!.createGain();
    const start = t0 + i * 0.09;
    osc.type = "sine";
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(0.18, start + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.22);
    osc.connect(gain).connect(ctx!.destination);
    osc.start(start);
    osc.stop(start + 0.25);
  });
}
