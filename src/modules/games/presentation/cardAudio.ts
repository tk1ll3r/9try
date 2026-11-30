/**
 * Zero-asset synthesized Web Audio sound effects for board & card games.
 * Respects user's mute toggle stored in localStorage (`boardgames:sound`).
 */
export type CardSound = "play" | "draw" | "pass" | "turn" | "chop" | "uno" | "reverse" | "nope" | "defuse" | "boom" | "win";

const prefKey = "boardgames:sound";

export function readCardSoundPref(): boolean {
  try { return window.localStorage.getItem(prefKey) !== "off"; } catch { return true; }
}

export function writeCardSoundPref(enabled: boolean) {
  try { window.localStorage.setItem(prefKey, enabled ? "on" : "off"); } catch { /* ignore */ }
}

let sharedCtx: AudioContext | null = null;

/** Returns a single shared AudioContext, resuming it on user gesture so sound effects never leak contexts. */
export function getSharedAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  try {
    if (!sharedCtx || sharedCtx.state === "closed") {
      sharedCtx = new AudioCtx();
    }
    if (sharedCtx.state === "suspended") {
      void sharedCtx.resume().catch(() => undefined);
    }
    return sharedCtx;
  } catch {
    sharedCtx = null;
    return null;
  }
}

export function playCardSound(kind: CardSound, enabled = true) {
  if (!enabled || typeof window === "undefined") return;
  try {
    const ctx = getSharedAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    const tone = (freq: number, start: number, dur: number, type: OscillatorType = "triangle", vol = 0.08, endFreq?: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now + start);
      if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, now + start + dur);
      gain.gain.setValueAtTime(vol, now + start);
      gain.gain.exponentialRampToValueAtTime(0.001, now + start + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + start);
      osc.stop(now + start + dur + 0.01);
    };

    switch (kind) {
      case "play": tone(310, 0, 0.09, "triangle", 0.09, 170); break;
      case "draw": tone(460, 0, 0.08, "sine", 0.06, 620); break;
      case "pass": tone(260, 0, 0.12, "sine", 0.05, 195); break;
      case "turn": tone(523.25, 0, 0.12, "sine", 0.06); tone(659.25, 0.08, 0.14, "sine", 0.06); break;
      case "chop": tone(220, 0, 0.1, "sawtooth", 0.09, 110); tone(440, 0.07, 0.18, "triangle", 0.1, 660); break;
      case "reverse": tone(440, 0, 0.08, "triangle", 0.07, 587); tone(587, 0.08, 0.12, "triangle", 0.07, 440); break;
      case "uno": tone(587.33, 0, 0.1, "square", 0.06); tone(880, 0.1, 0.22, "square", 0.07); break;
      case "nope": tone(370, 0, 0.1, "sawtooth", 0.08, 220); tone(185, 0.09, 0.18, "sawtooth", 0.08, 130); break;
      case "defuse": tone(523, 0, 0.1, "sine", 0.07); tone(659, 0.09, 0.1, "sine", 0.07); tone(784, 0.18, 0.2, "sine", 0.08); break;
      case "boom": tone(130, 0, 0.42, "sawtooth", 0.14, 34); tone(85, 0.04, 0.38, "square", 0.1, 28); break;
      case "win":
        tone(523.25, 0, 0.12, "triangle", 0.08);
        tone(659.25, 0.11, 0.12, "triangle", 0.08);
        tone(783.99, 0.22, 0.14, "triangle", 0.08);
        tone(1046.5, 0.34, 0.3, "triangle", 0.09);
        break;
    }
  } catch {
    // Ignore autoplay / unsupported AudioContext.
  }
}
