// Small sound effects for the 3D replay, made on the spot with the browser's audio engine: nothing is downloaded and
// no game audio is used. Started by a tap (browsers require one), quiet by default, and off when muted.
let ctx: AudioContext | null = null, out: GainNode | null = null, noise: AudioBuffer | null = null, muted = false, last: Record<string, number> = {};

export function sfxStart(): void {
  if (typeof window === "undefined") return;
  try {
    if (!ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext; if (!AC) return;
      ctx = new AC(); out = ctx.createGain(); out.gain.value = 0.5;
      const comp = ctx.createDynamicsCompressor(); out.connect(comp); comp.connect(ctx.destination);
      noise = ctx.createBuffer(1, ctx.sampleRate * 0.6, ctx.sampleRate); const ch = noise.getChannelData(0); for (let i = 0; i < ch.length; i++) ch[i] = Math.random() * 2 - 1;
    }
    if (ctx.state === "suspended") void ctx.resume();
  } catch { ctx = null; }
}
export function sfxMute(m: boolean): void { muted = m; }
export function sfxStop(): void { if (ctx && ctx.state === "running") void ctx.suspend(); }

function tone(type: OscillatorType, f0: number, f1: number, dur: number, vol: number, delay = 0) {
  if (!ctx || !out) return; const t = ctx.currentTime + delay, o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g); g.connect(out); o.start(t); o.stop(t + dur + 0.02);
}
function hiss(f0: number, f1: number, dur: number, vol: number, q = 1) {
  if (!ctx || !out || !noise) return; const t = ctx.currentTime, s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  s.buffer = noise; f.type = "bandpass"; f.Q.value = q; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  s.connect(f); f.connect(g); g.connect(out); s.start(t); s.stop(t + dur + 0.02);
}

export type Sfx = "coin" | "deny" | "hit" | "cast" | "kill" | "tower" | "blink" | "ult" | "level";
/** Play one effect. `vol` 0..1 says how near the camera it happened. The same sound is not stacked within a few hundredths of a second. */
export function sfx(kind: Sfx, vol = 1): void {
  if (!ctx || !out || muted || ctx.state !== "running" || vol <= 0.03) return;
  const now = ctx.currentTime; if (now - (last[kind] || 0) < (kind === "hit" ? 0.09 : 0.05)) return; last[kind] = now;
  const v = Math.min(1, vol);
  if (kind === "coin") { tone("triangle", 1320, 1320, 0.07, 0.16 * v); tone("triangle", 1980, 1980, 0.16, 0.14 * v, 0.06); }
  else if (kind === "deny") tone("square", 520, 260, 0.12, 0.06 * v);
  else if (kind === "hit") { hiss(900, 220, 0.09, 0.2 * v, 0.8); tone("sine", 150, 60, 0.09, 0.16 * v); }
  else if (kind === "cast") { hiss(500, 3200, 0.3, 0.14 * v, 2.5); tone("sine", 420, 880, 0.26, 0.05 * v); }
  else if (kind === "ult") { tone("sine", 70, 28, 1.1, 0.5 * v); tone("sawtooth", 180, 60, 0.7, 0.07 * v); hiss(300, 2600, 0.9, 0.2 * v, 0.9); tone("triangle", 392, 784, 0.5, 0.06 * v, 0.08); }
  else if (kind === "level") { tone("triangle", 523, 523, 0.12, 0.1 * v); tone("triangle", 659, 659, 0.12, 0.1 * v, 0.09); tone("triangle", 784, 1046, 0.3, 0.12 * v, 0.18); }
  else if (kind === "blink") hiss(4000, 700, 0.16, 0.12 * v, 4);
  else if (kind === "tower") { tone("sawtooth", 300, 90, 0.14, 0.05 * v); hiss(1600, 400, 0.1, 0.06 * v); }
  else if (kind === "kill") { tone("sine", 110, 38, 0.6, 0.4 * v); hiss(700, 80, 0.45, 0.22 * v, 0.7); tone("triangle", 660, 330, 0.4, 0.08 * v, 0.05); }
}
