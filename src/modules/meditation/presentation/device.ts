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
type AudioContextCtor = typeof AudioContext;

function createAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext;
  return Ctor ? new Ctor() : null;
}

/**
 * Sound made on the phone, without files: a bowl for the start and the end, a hollow wooden fish, a chime,
 * and soft ambience underneath. Buffers are pre-synthesized and cached per AudioContext so rapid wooden-fish
 * strikes have 0ms latency and zero node-graph churn; every gesture resumes a suspended context for iOS/Safari.
 */
export class Sound {
  private context: AudioContext | null = null;
  private noise: { stop(): void } | null = null;
  private buffers = new Map<string, AudioBuffer>();

  private ensureContext(): AudioContext | null {
    try {
      if (!this.context || this.context.state === "closed") {
        this.context = createAudioContext();
        this.buffers.clear();
      }
      return this.context;
    } catch {
      this.context = null;
      this.buffers.clear();
      return null;
    }
  }

  unlock(): void {
    try {
      const session = (navigator as Navigator & { audioSession?: AudioSessionLike }).audioSession;
      if (session) session.type = "playback";
      const audio = this.ensureContext();
      if (!audio) return;
      if (audio.state === "suspended") void audio.resume().catch(() => undefined);
      // Pre-warm the small wooden-fish AudioBuffer on first user gesture so every strike plays with 0ms latency.
      this.woodenFishBuffer(audio);
    } catch { this.context = null; }
  }

  private playBuffer(audio: AudioContext, buffer: AudioBuffer, volume: number): void {
    if (audio.state === "suspended") void audio.resume().catch(() => undefined);
    const source = audio.createBufferSource();
    source.buffer = buffer;
    const gain = audio.createGain();
    gain.gain.value = volume;
    source.connect(gain).connect(audio.destination);
    source.start(audio.currentTime);
  }

  private bellBuffer(audio: AudioContext): AudioBuffer {
    const cached = this.buffers.get("bell");
    if (cached) return cached;
    const sampleRate = audio.sampleRate;
    const seconds = 6.1;
    const length = Math.ceil(sampleRate * seconds);
    const buffer = audio.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    const partials = [[1, 1, 6], [2.76, 0.45, 3.4], [5.4, 0.22, 2], [8.9, 0.1, 1.2]] as const;
    const attack = 0.02;
    for (let i = 0; i < length; i++) {
      const t = i / sampleRate;
      const envAttack = t < attack ? t / attack : 1;
      let sample = 0;
      for (const [ratio, gain, decay] of partials) {
        if (t > decay) continue;
        // Exponential decay matching 1 -> 0.0001 over `decay` seconds.
        const env = envAttack * Math.pow(0.0001, t / decay);
        sample += Math.sin(2 * Math.PI * 196 * ratio * t) * gain * env;
      }
      data[i] = sample * 0.65;
    }
    this.buffers.set("bell", buffer);
    return buffer;
  }

  private woodenFishBuffer(audio: AudioContext): AudioBuffer {
    const cached = this.buffers.get("woodenFish");
    if (cached) return cached;
    const sampleRate = audio.sampleRate;
    const seconds = 0.17;
    const length = Math.ceil(sampleRate * seconds);
    const buffer = audio.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    let bodyPhase = 0;
    let strikePhase = 0;
    for (let i = 0; i < length; i++) {
      const t = i / sampleRate;
      // Primary hollow wood chamber resonance: pitch glides 480Hz -> 385Hz over 36ms.
      const bodyFreq = t < 0.036 ? 480 * Math.pow(385 / 480, t / 0.036) : 385;
      bodyPhase += (2 * Math.PI * bodyFreq) / sampleRate;
      const bodyAttack = t < 0.004 ? t / 0.004 : 1;
      const bodyDecay = t < 0.145 ? Math.pow(0.0001, t / 0.145) : 0;
      // Warm hollow triangle-like harmonic blend (fundamental + soft odd overtone).
      const bodyWave = (Math.sin(bodyPhase) + 0.16 * Math.sin(bodyPhase * 2.02) - 0.09 * Math.sin(bodyPhase * 3)) * bodyAttack * bodyDecay;

      // Crisp mallet strike overtone: 1140Hz -> 810Hz over 24ms.
      const strikeFreq = t < 0.024 ? 1140 * Math.pow(810 / 1140, t / 0.024) : 810;
      strikePhase += (2 * Math.PI * strikeFreq) / sampleRate;
      const strikeAttack = t < 0.002 ? t / 0.002 : 1;
      const strikeDecay = t < 0.065 ? Math.pow(0.0001, t / 0.065) : 0;
      const strikeWave = Math.sin(strikePhase) * 0.36 * strikeAttack * strikeDecay;

      data[i] = Math.max(-1, Math.min(1, bodyWave * 0.82 + strikeWave));
    }
    this.buffers.set("woodenFish", buffer);
    return buffer;
  }

  private chimeBuffer(audio: AudioContext): AudioBuffer {
    const cached = this.buffers.get("chime");
    if (cached) return cached;
    const sampleRate = audio.sampleRate;
    const seconds = 2.6;
    const length = Math.ceil(sampleRate * seconds);
    const buffer = audio.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    const partials = [[587.3, 1, 2.5], [1618, 0.35, 1.6], [2860, 0.14, 0.9]] as const;
    const attack = 0.012;
    for (let i = 0; i < length; i++) {
      const t = i / sampleRate;
      const envAttack = t < attack ? t / attack : 1;
      let sample = 0;
      for (const [freq, gain, decay] of partials) {
        if (t > decay) continue;
        const env = envAttack * Math.pow(0.0001, t / decay);
        sample += Math.sin(2 * Math.PI * freq * t) * gain * env;
      }
      data[i] = sample * 0.72;
    }
    this.buffers.set("chime", buffer);
    return buffer;
  }

  private ambienceBuffer(audio: AudioContext, kind: Exclude<Ambience, "none">): AudioBuffer {
    const key = `ambience:${kind}`;
    const cached = this.buffers.get(key);
    if (cached) return cached;
    const seconds = 4;
    const buffer = audio.createBuffer(1, audio.sampleRate * seconds, audio.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < data.length; i++) {
      const white = Math.random() * 2 - 1;
      // Brown noise is white noise that drifts; rain keeps more of the hiss.
      last = kind === "brown" ? (last + 0.02 * white) / 1.02 : white;
      data[i] = kind === "brown" ? last * 3.5 : white * 0.5;
    }
    this.buffers.set(key, buffer);
    return buffer;
  }

  bell(volume = 0.35): void {
    const audio = this.context;
    if (!audio || audio.state === "closed") return;
    this.playBuffer(audio, this.bellBuffer(audio), volume);
  }

  /** Synthesized hollow wooden fish (mõ gỗ): cached PCM buffer for 0ms tap latency, zero downloaded assets. */
  woodenFish(volume = 0.42): void {
    const audio = this.ensureContext();
    if (!audio) return;
    this.playBuffer(audio, this.woodenFishBuffer(audio), volume);
  }

  /** Small clear temple chime (khánh nhỏ) marking a completed sutra round or 108-bead cycle. */
  chime(volume = 0.28): void {
    const audio = this.context;
    if (!audio || audio.state === "closed") return;
    this.playBuffer(audio, this.chimeBuffer(audio), volume);
  }

  ambience(kind: Ambience): void {
    this.noise?.stop();
    this.noise = null;
    const audio = this.context;
    if (!audio || audio.state === "closed" || kind === "none") return;
    if (audio.state === "suspended") void audio.resume().catch(() => undefined);
    const source = audio.createBufferSource();
    source.buffer = this.ambienceBuffer(audio, kind);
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
