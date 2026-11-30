// The path of a live demonstration and which of its steps were done in this browser.
//
// Sections mark a step when its action really happened (a valid request passed, a misuse was
// refused as expected, a batch verified…). Progress is a convenience for the presenter, kept in
// this browser only; it is never evidence, and the page works the same without storage.

export const DEMO_STEPS = [
  { id: "valid", to: "/crypto/requests", title: "Send a valid request", body: "Watch the six steps of the gateway pass one by one." },
  { id: "misuse", to: "/crypto/requests", title: "Misuse it", body: "Replay a proof, use another key, forge the algorithm: each is refused at a named step." },
  { id: "bola", to: "/crypto/requests", title: "Ask for someone else's object", body: "Roles only, then attributes, then relationships, against the backend's own check." },
  { id: "flood", to: "/crypto/shield", title: "Flood the sandbox", body: "The guard refuses the flood before any signature is checked, then blocks the caller." },
  { id: "detect", to: "/crypto/detections", title: "Detect and respond", body: "The sweep turns the refusals into detections; block the caller or close with a note." },
  { id: "rotate", to: "/crypto/keys", title: "Rotate the signing key", body: "A new key and algorithm sign; the previous key verifies during the overlap, or is retired now." },
  { id: "accounts", to: "/crypto/accounts", title: "Administer an account", body: "Change a role or suspend a test account with a reason; find it in the chained log." },
  { id: "seal", to: "/crypto/audit", title: "Seal and verify the log", body: "Sign a batch of the chain, verify it, and see a changed event break it." },
  { id: "bundle", to: "/crypto/experiments", title: "Collect the evidence", body: "Run the experiments and download the data, the traceability matrix and the checklist." },
] as const;

export type DemoStep = typeof DEMO_STEPS[number]["id"];
export type DemoProgress = Partial<Record<DemoStep, number>>;

const KEY = "crypto.demo.v1";
const listeners = new Set<() => void>();
let current: DemoProgress | null = null;

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function loadProgress(): DemoProgress {
  if (current) return current;
  try {
    const parsed = JSON.parse(storage()?.getItem(KEY) ?? "{}") as Record<string, unknown>;
    current = Object.fromEntries(Object.entries(parsed).filter(([id, at]) => DEMO_STEPS.some(step => step.id === id) && typeof at === "number")) as DemoProgress;
  } catch {
    current = {};
  }
  return current;
}

function save(next: DemoProgress) {
  current = next;
  try { storage()?.setItem(KEY, JSON.stringify(next)); } catch { /* progress stays in memory */ }
  for (const listener of listeners) listener();
}

export function markDemo(step: DemoStep, at = Date.now()) {
  const progress = loadProgress();
  if (progress[step]) return;
  save({ ...progress, [step]: at });
}

export function resetDemo() {
  save({});
}

export function subscribeDemo(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** The first step not yet done, for "next" in the overview. */
export function nextStep(progress: DemoProgress) {
  return DEMO_STEPS.find(step => !progress[step.id]) ?? null;
}
