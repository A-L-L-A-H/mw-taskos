/**
 * Zero-dependency Web Audio synth engine for the Riot Stage (`SFX` + `BEAT`).
 * Safely no-ops when Web Audio API is unavailable (e.g. SSR or restricted environments).
 */

type AudioCtxCtor = typeof AudioContext;

function getAudioContextCtor(): AudioCtxCtor | null {
  if (typeof window === "undefined") return null;
  const win = window as Window & { webkitAudioContext?: AudioCtxCtor };
  return window.AudioContext ?? win.webkitAudioContext ?? null;
}

const BASS_PATTERN_HZ = [110, 0, 110, 130.81, 146.83, 0, 164.81, 146.83];

export class RiotAudioEngine {
  private ctx: AudioContext | null = null;
  private beatTimer: number | null = null;
  private step = 0;

  private ensureContext(): AudioContext | null {
    if (this.ctx) {
      if (this.ctx.state === "suspended") {
        void this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    }
    const Ctor = getAudioContextCtor();
    if (!Ctor) return null;
    try {
      this.ctx = new Ctor();
      return this.ctx;
    } catch {
      return null;
    }
  }

  playZapSfx(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(920, now);
    osc.frequency.exponentialRampToValueAtTime(220, now + 0.11);
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.13);
  }

  playClashSfx(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const freqs = [220, 277.18, 329.63, 440, 659.25];
    freqs.forEach((hz, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = idx === 0 ? "triangle" : "sawtooth";
      osc.frequency.setValueAtTime(hz, now + idx * 0.018);
      osc.frequency.exponentialRampToValueAtTime(hz * 0.96, now + 0.28);
      gain.gain.setValueAtTime(0.06, now + idx * 0.018);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.018);
      osc.stop(now + 0.34);
    });
  }

  startBeat(): void {
    if (this.beatTimer !== null || typeof window === "undefined") return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    this.step = 0;
    const intervalMs = 121; // ~124 BPM eighth-note groove
    this.beatTimer = window.setInterval(() => {
      const c = this.ensureContext();
      if (!c) return;
      const now = c.currentTime;
      const idx = this.step % BASS_PATTERN_HZ.length;
      const freq = BASS_PATTERN_HZ[idx] ?? 0;

      if (freq > 0) {
        const osc = c.createOscillator();
        const gain = c.createGain();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(freq, now);
        gain.gain.setValueAtTime(0.055, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.095);
        osc.connect(gain);
        gain.connect(c.destination);
        osc.start(now);
        osc.stop(now + 0.1);
      }

      if (this.step % 2 === 1) {
        const hat = c.createOscillator();
        const hatGain = c.createGain();
        hat.type = "square";
        hat.frequency.setValueAtTime(6400, now);
        hatGain.gain.setValueAtTime(0.015, now);
        hatGain.gain.exponentialRampToValueAtTime(0.001, now + 0.03);
        hat.connect(hatGain);
        hatGain.connect(c.destination);
        hat.start(now);
        hat.stop(now + 0.035);
      }

      this.step += 1;
    }, intervalMs);
  }

  stopBeat(): void {
    if (this.beatTimer !== null && typeof window !== "undefined") {
      window.clearInterval(this.beatTimer);
      this.beatTimer = null;
    }
  }

  dispose(): void {
    this.stopBeat();
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}
