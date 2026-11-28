// Lightweight Web Audio API emergency siren/beep controller (no external dependencies)
// Respects browser autoplay rules: AudioContext is only unlocked on explicit user gestures.

const MUTE_KEY = "rf_sos_audio_muted";
const REPEAT_INTERVAL_MS = 4000;

export type AudioStatus = "ready" | "playing" | "muted" | "blocked_autoplay" | "unavailable";

class SosAudioController {
  private ctx: AudioContext | null = null;
  private muted = false;
  private loopTimer: number | null = null;
  private active = false;
  private gestureUnlocked = false;
  private listeners = new Set<() => void>();

  constructor() {
    try {
      this.muted = localStorage.getItem(MUTE_KEY) === "1";
    } catch {
      this.muted = false;
    }
  }

  subscribe(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private emit(): void {
    this.listeners.forEach((cb) => cb());
  }

  isSupported(): boolean {
    if (typeof window === "undefined") return false;
    const AudioCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    return Boolean(AudioCtor);
  }

  isMuted(): boolean {
    return this.muted;
  }

  isActive(): boolean {
    return this.active;
  }

  isGestureUnlocked(): boolean {
    return this.gestureUnlocked;
  }

  getStatus(): AudioStatus {
    if (!this.isSupported()) return "unavailable";
    if (this.muted) return "muted";
    if (this.active && !this.gestureUnlocked) return "blocked_autoplay";
    if (this.active) return "playing";
    return "ready";
  }

  /**
   * Must be called inside a user gesture (pointerdown, click, keydown) to satisfy
   * desktop and mobile browser autoplay policies.
   */
  unlockFromGesture(): boolean {
    if (!this.isSupported()) return false;
    try {
      if (!this.ctx) {
        const AudioCtor =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtor) return false;
        this.ctx = new AudioCtor();
      }
      if (this.ctx.state === "suspended") {
        void this.ctx.resume();
      }
      this.gestureUnlocked = this.ctx.state === "running" || true;
      this.emit();
      return true;
    } catch {
      return false;
    }
  }

  setMuted(mute: boolean, fromGesture = false): void {
    this.muted = mute;
    try {
      localStorage.setItem(MUTE_KEY, mute ? "1" : "0");
    } catch {
      // ignore storage errors
    }
    if (fromGesture && !mute) {
      this.unlockFromGesture();
      if (this.active) {
        this.playEmergencyPattern();
      }
    }
    this.emit();
  }

  toggleMute(fromGesture = true): boolean {
    this.setMuted(!this.muted, fromGesture);
    return this.muted;
  }

  /**
   * Plays a crisp 3-pulse emergency tone pattern (880Hz -> 660Hz -> 880Hz).
   */
  playEmergencyPattern(): boolean {
    if (this.muted || !this.isSupported()) return false;
    if (!this.gestureUnlocked) {
      this.emit();
      return false;
    }
    try {
      if (!this.ctx) {
        const AudioCtor =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtor) return false;
        this.ctx = new AudioCtor();
      }
      if (this.ctx.state === "suspended") {
        void this.ctx.resume();
      }
      if (this.ctx.state === "suspended") {
        // Browser blocked autoplay before user interaction
        this.gestureUnlocked = false;
        this.emit();
        return false;
      }

      const now = this.ctx.currentTime;
      const pulses = [
        { start: 0, dur: 0.16, freq: 880 },
        { start: 0.22, dur: 0.16, freq: 660 },
        { start: 0.44, dur: 0.24, freq: 940 },
      ];

      for (const p of pulses) {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(p.freq, now + p.start);
        gain.gain.setValueAtTime(0.001, now + p.start);
        gain.gain.linearRampToValueAtTime(0.22, now + p.start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, now + p.start + p.dur);
        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start(now + p.start);
        osc.stop(now + p.start + p.dur + 0.01);
      }
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Starts repeating emergency beep while an SOS is active.
   * Safe to call repeatedly; will not duplicate intervals.
   */
  startActiveAlarm(fromGesture = false): void {
    if (fromGesture) {
      this.unlockFromGesture();
    }
    if (!this.active) {
      this.active = true;
      if (!this.muted && this.gestureUnlocked) {
        this.playEmergencyPattern();
      }
    }
    if (this.loopTimer == null && typeof window !== "undefined") {
      this.loopTimer = window.setInterval(() => {
        if (this.active && !this.muted && this.gestureUnlocked) {
          this.playEmergencyPattern();
        }
      }, REPEAT_INTERVAL_MS);
    }
    this.emit();
  }

  stopAlarm(): void {
    this.active = false;
    if (this.loopTimer != null && typeof window !== "undefined") {
      clearInterval(this.loopTimer);
      this.loopTimer = null;
    }
    this.emit();
  }
}

export const sosAudio = new SosAudioController();
