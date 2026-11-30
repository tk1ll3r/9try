import type { PageWatch } from "../../../kernel/page";
import type { PracticeKind, SutraId } from "../domain/Chanting";
import type { MeditationRepository, SitState, SitSummary } from "../domain/Meditation";

/**
 * idle: no sit. sitting: the meditation screen is in front and the time counts. paused: the person left the
 * app. away: they came back after more than 10 s and choose to go on or stop. done: the summary is shown.
 */
export type Phase = "idle" | "starting" | "sitting" | "paused" | "away" | "done";

export interface SitView {
  readonly phase: Phase;
  readonly sessionId: string | null;
  readonly groupId: string | null;
  readonly kind: PracticeKind;
  readonly sutra: SutraId | null;
  readonly beads: number;
  readonly plannedSeconds: number;
  /** What the server has counted, and when (on this phone's clock) that answer came. */
  readonly creditedSeconds: number;
  readonly syncedAt: number;
  readonly summary: SitSummary | null;
  /** A problem to show, such as a lost connection; the sit goes on. */
  readonly problem: string | null;
}

/** Keeps the screen on while a sit is in front. Returns a release, or null where the browser cannot. */
export interface ScreenLock { hold(): Promise<(() => void) | null> }

export interface SitDependencies {
  repository: MeditationRepository;
  page: PageWatch;
  screen: ScreenLock;
  now?: () => number;
  newId?: () => string;
  every?: (ms: number, run: () => void) => () => void;
}

const beatMs = 30_000;
/** A return within this long goes on by itself, as if the person had not left. */
export const graceMs = 10_000;
const idle: SitView = {
  phase: "idle", sessionId: null, groupId: null, kind: "sit", sutra: null, beads: 0,
  plannedSeconds: 0, creditedSeconds: 0, syncedAt: 0, summary: null, problem: null,
};

/**
 * One sit at a time for the signed-in person. The phone says "focus" every 30 s while the meditation screen is
 * in front and visible, and "paused" the moment it is not; the server's clock decides what counts.
 */
export class SitController {
  private view: SitView = idle;
  private readonly listeners = new Set<() => void>();
  private stopBeats: (() => void) | null = null;
  private releaseScreen: (() => void) | null = null;
  private hiddenAt = 0;
  private watching: (() => void) | null = null;
  private onScreen = false;
  private beating = false;
  private syncedBeads = 0;
  private leaveTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly now: () => number;
  private readonly newId: () => string;
  private readonly every: (ms: number, run: () => void) => () => void;

  constructor(private readonly deps: SitDependencies) {
    this.now = deps.now ?? (() => Date.now());
    this.newId = deps.newId ?? (() => crypto.randomUUID());
    this.every = deps.every ?? ((ms, run) => { const timer = window.setInterval(run, ms); return () => window.clearInterval(timer); });
  }

  snapshot = (): SitView => this.view;
  subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };

  /** Seconds that count at `at`: the server's last answer plus the time since, while sitting. */
  elapsed(at = this.now()): number {
    const { phase, creditedSeconds, syncedAt, plannedSeconds } = this.view;
    const running = phase === "sitting" ? Math.max(0, (at - syncedAt) / 1000) : 0;
    return Math.min(plannedSeconds, creditedSeconds + running);
  }

  /** The meditation screen tells the controller whether it is the one in front. Leaving it pauses the sit. */
  setOnScreen(on: boolean): void {
    // A screen that is replaced by itself (React mounts it twice in development) must not pause the sit, so
    // leaving waits one turn and is called off when the screen is back by then.
    clearTimeout(this.leaveTimer);
    this.onScreen = on;
    if (on) { void this.holdScreen(); return; }
    this.leaveTimer = setTimeout(() => {
      if (this.onScreen) return;
      if (this.view.phase === "sitting") this.leave();
      this.letScreenGo();
    }, 0);
  }

  async start(plannedSeconds: number, groupId: string | null, options?: { kind?: PracticeKind; sutra?: SutraId | null }): Promise<void> {
    if (this.view.phase === "starting" || this.view.phase === "sitting") return;
    const id = this.newId();
    const kind: PracticeKind = options?.kind === "chant" || options?.kind === "study" ? options.kind : "sit";
    const sutra: SutraId | null = kind === "chant" ? (options?.sutra ?? "bat_nha") : null;
    this.syncedBeads = 0;
    this.set({ ...idle, phase: "starting", sessionId: id, groupId, kind, sutra, beads: 0, plannedSeconds, syncedAt: this.now() });
    try {
      if (kind !== "sit") await this.deps.repository.start(id, plannedSeconds, groupId, { kind, sutra });
      else await this.deps.repository.start(id, plannedSeconds, groupId);
    } catch (error) {
      this.set({ ...idle, problem: message(error) });
      throw error;
    }
    this.set({ ...this.view, phase: "sitting", creditedSeconds: 0, syncedAt: this.now() });
    this.watch();
    this.beatEvery();
    void this.holdScreen();
  }

  /** Counts one wooden-fish tap / mala bead locally; synced to the server on the next beat. */
  tapBead(step = 1): number {
    if (this.view.phase !== "sitting") return this.view.beads;
    const next = Math.min(10_800, this.view.beads + Math.max(1, Math.floor(step)));
    if (next !== this.view.beads) this.set({ ...this.view, beads: next });
    return next;
  }

  /** Picks up a sit that is still open on the server, after a reload or on another tab: it waits, paused. */
  async recover(): Promise<void> {
    if (this.view.phase !== "idle") return;
    const open = await this.deps.repository.current().catch(() => null);
    if (!open || this.view.phase !== "idle") return;
    const kind: PracticeKind = open.kind === "chant" || open.kind === "study" ? open.kind : "sit";
    const beads = open.beads ?? 0;
    this.syncedBeads = beads;
    this.set({
      ...idle, phase: "away", sessionId: open.sessionId, groupId: open.groupId, kind,
      sutra: kind === "chant" ? (open.sutra ?? "bat_nha") : null, beads,
      plannedSeconds: open.plannedSeconds, creditedSeconds: open.creditedSeconds, syncedAt: this.now(),
    });
    if (open.state === "focus") {
      if (kind === "chant") this.deps.repository.pauseNow(open.sessionId, beads);
      else this.deps.repository.pauseNow(open.sessionId);
    }
    this.watch();
  }

  /** Goes on after a pause. */
  async resume(): Promise<void> {
    if (this.view.phase !== "away" && this.view.phase !== "paused") return;
    this.set({ ...this.view, phase: "sitting", syncedAt: this.now() });
    await this.beat("focus");
    if (this.snapshot().phase !== "sitting") return;
    this.beatEvery();
    void this.holdScreen();
  }

  async stop(): Promise<void> {
    const id = this.view.sessionId;
    if (!id || this.view.phase === "done" || this.view.phase === "idle") return;
    await this.finish(id, "stopped");
  }

  /** Back to no sit, after the summary. */
  dismiss(): void {
    this.cleanUp();
    this.syncedBeads = 0;
    this.set(idle);
  }

  dispose(): void { clearTimeout(this.leaveTimer); this.cleanUp(); this.listeners.clear(); }

  private async beat(state: SitState): Promise<void> {
    const id = this.view.sessionId;
    if (!id) return;
    this.beating = true;
    const beadsAtCall = this.view.beads;
    try {
      const answer = this.view.kind === "chant"
        ? await this.deps.repository.beat(id, state, beadsAtCall)
        : await this.deps.repository.beat(id, state);
      if (this.view.sessionId !== id) return;
      this.syncedBeads = Math.max(this.syncedBeads, beadsAtCall);
      if (answer.done || answer.state === "ended") { await this.finish(id, "completed"); return; }
      this.set({ ...this.view, creditedSeconds: answer.creditedSeconds, syncedAt: this.now(), problem: null });
    } catch (error) {
      if (this.view.sessionId !== id) return;
      // The reaper may already have closed a sit that was left open. Show what it saved, instead of an empty error.
      if (/session not found/.test(message(error))) {
        await this.finish(id, "stopped");
        if (this.view.sessionId === id && this.view.phase !== "done") { this.cleanUp(); this.set({ ...idle, problem: message(error) }); }
        return;
      }
      this.set({ ...this.view, problem: message(error) });
    } finally {
      this.beating = false;
    }
  }

  private async finish(id: string, reason: "stopped" | "completed"): Promise<void> {
    this.stopBeating();
    try {
      if (this.view.kind === "chant" && this.view.beads > this.syncedBeads) {
        const sent = this.view.beads;
        await this.deps.repository.beat(id, this.view.phase === "sitting" ? "focus" : "paused", sent).catch(() => undefined);
        this.syncedBeads = sent;
      }
      const summary = await this.deps.repository.end(id, reason);
      if (this.view.sessionId !== id) return;
      this.cleanUp();
      this.set({ ...this.view, phase: "done", creditedSeconds: summary.creditedSeconds, summary, problem: null });
    } catch (error) {
      this.set({ ...this.view, problem: message(error) });
    }
  }

  private beatEvery(): void {
    this.stopBeating();
    this.stopBeats = this.every(1000, () => {
      if (this.view.phase !== "sitting") return;
      const due = this.now() - this.view.syncedAt >= beatMs || this.elapsed() >= this.view.plannedSeconds;
      if (due && !this.beating) void this.beat("focus");
      this.emit();
    });
  }

  private watch(): void {
    if (this.watching) return;
    this.watching = this.deps.page.onChange(() => {
      if (!this.deps.page.visible()) { if (this.view.phase === "sitting") this.leave(); return; }
      if (this.view.phase === "paused" && this.onScreen) {
        if (this.now() - this.hiddenAt <= graceMs) void this.resume();
        else this.set({ ...this.view, phase: "away" });
      }
    });
  }

  private leave(): void {
    const id = this.view.sessionId;
    if (!id) return;
    this.stopBeating();
    this.hiddenAt = this.now();
    // What counted up to this moment is counted by the server from its own clock.
    this.set({ ...this.view, phase: "paused", creditedSeconds: this.elapsed(), syncedAt: this.now() });
    if (this.view.kind === "chant") this.deps.repository.pauseNow(id, this.view.beads);
    else this.deps.repository.pauseNow(id);
    this.letScreenGo();
  }

  private holding = false;
  private async holdScreen(): Promise<void> {
    if (this.releaseScreen || this.holding || this.view.phase !== "sitting" || !this.onScreen) return;
    this.holding = true;
    const release = await this.deps.screen.hold().catch(() => null);
    this.holding = false;
    // The person may have left while the browser was granting the lock.
    if (this.view.phase === "sitting" && this.onScreen) this.releaseScreen = release; else release?.();
  }
  private letScreenGo(): void { this.releaseScreen?.(); this.releaseScreen = null; }
  private stopBeating(): void { this.stopBeats?.(); this.stopBeats = null; }
  private cleanUp(): void { this.stopBeating(); this.letScreenGo(); this.watching?.(); this.watching = null; }
  private set(next: SitView): void { this.view = next; this.emit(); }
  private emit(): void { for (const listener of this.listeners) listener(); }
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : typeof error === "object" && error && "message" in error ? String((error as { message: unknown }).message) : String(error);
}
