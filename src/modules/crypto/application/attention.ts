import type { Overview } from "../domain/CryptoGateway";
import type { GuardState, KeyState } from "../domain/Exchange";

// What needs the admin's attention now, worst first. A pure function of what the console has
// already read, so the Overview and the status bar say the same thing and a test can pin it down.

export type AttentionTone = "red" | "amber" | "blue";

export interface AttentionItem {
  id: string;
  tone: AttentionTone;
  title: string;
  detail: string;
  action: { label: string; to: string };
}

export interface AttentionInput {
  overview?: Overview | null;
  guard?: GuardState | null;
  keys?: KeyState | null;
}

/** Events may wait this long, or this many, before sealing is overdue (the sweep's own rule). */
export const SEAL_OVERDUE = { events: 200, ms: 3_600_000 };

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

export function attention({ overview, guard, keys }: AttentionInput, now = Date.now()): AttentionItem[] {
  const items: AttentionItem[] = [];
  const order: Record<AttentionTone, number> = { red: 0, amber: 1, blue: 2 };

  if (overview) {
    const critical = overview.detections?.critical_open ?? 0;
    const open = overview.detections?.open ?? overview.open_detections;
    if (critical) items.push({ id: "detections-critical", tone: "red", title: `${plural(critical, "critical detection")} open`, detail: "A token used with another key or a changed security log. Read the evidence and act on it.", action: { label: "Open detections", to: "/crypto/detections" } });
    if (open - critical > 0) items.push({ id: "detections-open", tone: "amber", title: `${plural(open - critical, "detection")} waiting`, detail: "Acknowledge what you are looking into; close what was your own test, with a note.", action: { label: "Review", to: "/crypto/detections" } });

    const audit = overview.audit;
    if (audit?.failed_batches) items.push({ id: "batch-failed", tone: "red", title: audit.failed_batches === 1 ? "A signed batch no longer matches the log" : `${audit.failed_batches} signed batches no longer match the log`, detail: "Stored events changed after they were sealed. Do not repair rows: export the evidence first.", action: { label: "Open audit", to: "/crypto/audit" } });
    if (audit && audit.pending_events > 0) {
      const waited = audit.oldest_pending_at ? now - Date.parse(audit.oldest_pending_at) : 0;
      if (!audit.batches) items.push({ id: "never-sealed", tone: "amber", title: "The security log has never been sealed", detail: `${plural(audit.pending_events, "event")} are protected by the hash chain only, which someone with database access can recompute.`, action: { label: "Seal now", to: "/crypto/audit" } });
      else if (audit.pending_events >= SEAL_OVERDUE.events || waited >= SEAL_OVERDUE.ms) items.push({ id: "seal-due", tone: "amber", title: `${plural(audit.pending_events, "event")} not yet sealed`, detail: "Seal them under a signed batch; the detection sweep also does it by itself.", action: { label: "Seal now", to: "/crypto/audit" } });
    }

    if (overview.attestation === "off") items.push({ id: "attestation-off", tone: "amber", title: "The database still accepts calls around the gateway", detail: "Gateway attestation is off: an admin's sign-in token and session id are enough to call the evidence functions directly.", action: { label: "How to turn it on", to: "/crypto/access" } });

    const failing = overview.requirements.failing ?? [];
    if (failing.length || overview.requirements.fail) items.push({ id: "requirements-failing", tone: "amber", title: `${plural(failing.length || overview.requirements.fail, "requirement")} failing`, detail: failing.length ? failing.join(", ") : "A recorded run failed a check.", action: { label: "Open evidence", to: "/crypto/evidence" } });
  }

  const blocked = guard?.items.length ?? 0;
  if (blocked) items.push({ id: "blocked", tone: "amber", title: `${plural(blocked, "caller")} blocked`, detail: "Refused before any check until the block ends. Lift your own address before a demonstration.", action: { label: "Open guard", to: "/crypto/guard" } });

  if (keys) {
    if (keys.items.some(item => item.origin === "ephemeral" && item.status === "active")) items.push({ id: "key-ephemeral", tone: "red", title: "The signing key is not configured", detail: "Tokens are signed by a temporary key that changes with every Worker instance, and rotation is off. Set CRYPTO_ADMIN_PRIVATE_JWK.", action: { label: "Open keys", to: "/crypto/keys" } });
    for (const key of keys.items.filter(item => item.status === "verify" && item.verify_until)) {
      items.push({ id: `overlap-${key.kid}`, tone: "blue", title: `Key ${key.kid} still verifies`, detail: `Until ${new Date(key.verify_until! * 1000).toLocaleTimeString()}, for the tokens it signed. Retire it now if it may be compromised.`, action: { label: "Open keys", to: "/crypto/keys" } });
    }
  }

  return items.sort((a, b) => order[a.tone] - order[b.tone]);
}
