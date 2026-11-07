import type { ScreenLock } from "../application/SitController";

interface WakeLockSentinelLike { release(): Promise<void>; addEventListener?(type: "release", listener: () => void): void }
interface WakeLockLike { request(type: "screen"): Promise<WakeLockSentinelLike> }

/** Whether this browser can keep the screen on by itself. Without it, a locked screen pauses the sit. */
export const canHoldScreen = () => typeof navigator !== "undefined" && "wakeLock" in navigator;

/** The browser's Screen Wake Lock. The browser lets it go when the page is hidden; the controller asks again on return. */
export const browserScreen: ScreenLock = {
  async hold() {
    const lock = (navigator as Navigator & { wakeLock?: WakeLockLike }).wakeLock;
    if (!lock) return null;
    const sentinel = await lock.request("screen");
    return () => { void sentinel.release().catch(() => undefined); };
  },
};

/** A short buzz on phones that can (Android); nothing elsewhere or under reduced motion. */
export function buzz(pattern: number | number[] = 12) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  navigator.vibrate?.(pattern);
}

export type Ambience = "none" | "rain" | "brown";
type AudioSessionLike = { type: string };

/**
 * Sound made on the phone, without files: a bowl for the start and the end, and a soft noise underneath. It is
 * unlocked by the tap that starts the sit (browsers allow sound only after a tap); on iPhone the "playback"
 * session lets it sound with the silent switch on, which a person who turned sound on expects.
 */
export class Sound {
  private context: AudioContext | null = null;
  private noise: { stop(): void } | null = null;

  unlock(): void {
    try {
      const session = (navigator as Navigator & { audioSession?: AudioSessionLike }).audioSession;
      if (session) session.type = "playback";
      this.context ??= new AudioContext();
      void this.context.resume();
    } catch { this.context = null; }
  }

  bell(volume = 0.35): void {
    const audio = this.context;
    if (!audio) return;
    const now = audio.currentTime;
    // A singing bowl: a few partials that fade at different speeds.
    for (const [ratio, gain, decay] of [[1, 1, 6], [2.76, 0.45, 3.4], [5.4, 0.22, 2], [8.9, 0.1, 1.2]] as const) {
      const tone = audio.createOscillator();
      const level = audio.createGain();
      tone.frequency.value = 196 * ratio;
      level.gain.setValueAtTime(0.0001, now);
      level.gain.exponentialRampToValueAtTime(volume * gain, now + 0.02);
      level.gain.exponentialRampToValueAtTime(0.0001, now + decay);
      tone.connect(level).connect(audio.destination);
      tone.start(now);
      tone.stop(now + decay + 0.1);
    }
  }

  ambience(kind: Ambience): void {
    this.noise?.stop();
    this.noise = null;
    const audio = this.context;
    if (!audio || kind === "none") return;
    const seconds = 4, buffer = audio.createBuffer(1, audio.sampleRate * seconds, audio.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < data.length; i++) {
      const white = Math.random() * 2 - 1;
      // Brown noise is white noise that drifts; rain keeps more of the hiss.
      last = kind === "brown" ? (last + 0.02 * white) / 1.02 : white;
      data[i] = kind === "brown" ? last * 3.5 : white * 0.5;
    }
    const source = audio.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const filter = audio.createBiquadFilter();
    filter.type = kind === "brown" ? "lowpass" : "bandpass";
    filter.frequency.value = kind === "brown" ? 500 : 1800;
    const level = audio.createGain();
    level.gain.value = kind === "brown" ? 0.25 : 0.08;
    source.connect(filter).connect(level).connect(audio.destination);
    source.start();
    this.noise = { stop: () => { try { source.stop(); } catch { /* already stopped */ } } };
  }

  quiet(): void { this.noise?.stop(); this.noise = null; }
}
