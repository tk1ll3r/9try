import { describe, expect, test } from "vitest";
import { attention } from "./application/attention";
import { DEMO_STEPS, loadProgress, markDemo, nextStep, resetDemo, subscribeDemo } from "./application/demoProgress";
import { buildNoteArtifact, checklistState, findEvidenceByChecksum, formatEvidenceCitation, sha256Hex } from "./application/evidence";
import { clampPlan, LOAD_BOUNDS } from "./application/load";
import { benchmarkTitle, formatChecklistReason, formatControlId, getArchitectureLayers, rawControlId } from "./domain/architecture";
import type { EvidenceItem, Overview, Requirement } from "./domain/CryptoGateway";
import type { GuardState, KeyState } from "./domain/Exchange";
import { explain, REASONS } from "./domain/reasons";
import { toCsv, type RunSummary } from "./domain/Run";
import { zip } from "./domain/zip";

/** CRC-32 (IEEE) bit by bit, written independently of the table-driven one in zip.ts. */
function crc32(bytes: Uint8Array) {
  let crc = ~0;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return ~crc >>> 0;
}

describe("refusal codes", () => {
  test("a code with a reason is explained first by its full form, then by its error", () => {
    expect(explain("dpop_replayed")?.step).toBe("proof");
    expect(explain("admin_token_invalid:algorithm_not_allowed")?.basis).toBe("RFC 8725 §3.1");
    expect(explain("object_access_denied:something_new")?.text).toBe(REASONS.object_access_denied.text);
    expect(explain("never_heard_of_it")).toBeNull();
    expect(explain(null)).toBeNull();
  });

  test("every reason the detection rules count is explained", () => {
    for (const code of ["dpop_key_mismatch", "dpop_required", "dpop_invalid:stale", "dpop_invalid:issued_in_future", "admin_role_required:non_admin_token_request", "not_authorized:session_ended", "crypto_route_not_found", "dpop_replayed", "auto_failed_checks", "admin_token_invalid:unknown_kid", "admin_token_invalid:bad_signature"]) {
      expect(REASONS[code], code).toBeDefined();
    }
  });
});

const overview = (changes: Partial<Overview> = {}): Overview => ({
  generated_at: "2026-11-18T12:00:00Z",
  admin: { user_id: "u", roles: [] },
  public_metrics: null,
  security_events: 10,
  events_last_24h: 10,
  allow_last_24h: 5,
  deny_last_24h: 5,
  open_detections: 0,
  detections: { open: 0, critical_open: 0, high_open: 0 },
  requirements: { total: 31, pass: 31, fail: 0, failing: [] },
  sessions: { active: 1, total: 1 },
  benchmarks: { count: 0, last_at: null },
  last_event: null,
  chain: null,
  audit: { batches: 2, last_sealed_at: "2026-11-18T11:59:00Z", sealed_until: 10, pending_events: 1, oldest_pending_at: "2026-11-18T11:59:30Z", failed_batches: 0 },
  attestation: "enforced",
  ...changes,
});

describe("what needs attention", () => {
  const now = Date.parse("2026-11-18T12:00:00Z");

  test("a healthy gateway needs nothing", () => {
    expect(attention({ overview: overview(), guard: { generated_at: "", limits: {}, items: [] } }, now)).toEqual([]);
  });

  test("the worst comes first, each with the place to act", () => {
    const guard: GuardState = { generated_at: "", limits: {}, items: [{ key: "sandbox:0123456789abcdef", reason: "auto_failed_checks", until: 0, level: 1, created: 0, by: "gateway", refused: 3 }] };
    const keys: KeyState = { active_kid: "k2", overlap_seconds: 360, supported_algorithms: ["ES256"], items: [{ kid: "k1", alg: "ES256", status: "verify", origin: "env", verify_until: now / 1000 + 120 }, { kid: "k2", alg: "EdDSA", status: "active", origin: "rotated", verify_until: null }] };
    const items = attention({
      overview: overview({
        open_detections: 3,
        detections: { open: 3, critical_open: 1, high_open: 2 },
        attestation: "off",
        audit: { batches: 0, last_sealed_at: null, sealed_until: 0, pending_events: 40, oldest_pending_at: "2026-11-18T11:00:00Z", failed_batches: 1 },
        reviews: { unreviewed: 2, suspicious: 1 },
        approvals: { pending: 2, overdue: 1, waiting_for_others: 1, approved_mine: 1 },
      }),
      guard,
      keys,
      adminHealth: { openReports: 2, unreadFeedback: 1, errorKinds24h: 0 },
    }, now);
    expect(items.map(item => item.id)).toEqual([
      "detections-critical",
      "batch-failed",
      "reviews-suspicious",
      "approvals-overdue",
      "detections-open",
      "approvals-waiting",
      "attestation-off",
      "never-sealed",
      "reviews-unreviewed",
      "blocked",
      "approvals-mine",
      "overlap-k1",
      "admin-pending",
    ]);
    expect(items[0].tone).toBe("critical");
    expect(items[0].action.to).toBe("/crypto/detections");
    expect(items.find(item => item.id === "attestation-off")?.action.to).toBe("/crypto/keys?tab=sessions");
    expect(items.find(item => item.id === "blocked")?.action.to).toBe("/crypto/detections?tab=guard");
  });

  test("sealing is overdue after 200 events or an hour, not before", () => {
    const waiting = (pending: number, oldest: string) => attention({ overview: overview({ audit: { batches: 1, last_sealed_at: null, sealed_until: 1, pending_events: pending, oldest_pending_at: oldest, failed_batches: 0 } }) }, now).map(item => item.id);
    expect(waiting(150, "2026-11-18T11:30:00Z")).toEqual([]);
    expect(waiting(200, "2026-11-18T11:30:00Z")).toEqual(["seal-due"]);
    expect(waiting(3, "2026-11-18T10:30:00Z")).toEqual(["seal-due"]);
  });

  test("a temporary signing key is called out", () => {
    const keys: KeyState = { active_kid: "e", overlap_seconds: 360, supported_algorithms: ["ES256"], items: [{ kid: "e", alg: "ES256", status: "active", origin: "ephemeral", verify_until: null }] };
    expect(attention({ keys }, now).map(item => item.tone)).toEqual(["critical"]);
  });
});

describe("demonstration progress", () => {
  test("marks a step once, tells listeners, and resets across all 7 steps", () => {
    expect(DEMO_STEPS).toHaveLength(7);
    expect(DEMO_STEPS.at(-1)?.id).toBe("approval");
    resetDemo();
    let heard = 0;
    const stop = subscribeDemo(() => { heard += 1; });
    expect(nextStep(loadProgress())?.id).toBe(DEMO_STEPS[0].id);
    markDemo("valid", 1000);
    markDemo("valid", 2000);
    expect(loadProgress().valid).toBe(1000);
    expect(nextStep(loadProgress())?.id).toBe("misuse");
    resetDemo();
    expect(loadProgress()).toEqual({});
    stop();
    expect(heard).toBe(2);
  });
});

describe("files the console hands over", () => {
  test("a CSV quotes what needs quoting and disarms spreadsheet formulas", () => {
    const text = toCsv([{ a: 1, b: "x,y" }, { a: "=SUM(A1)", c: 'say "hi"' }]);
    expect(text).toBe('a,b,c\r\n1,"x,y",\r\n\'=SUM(A1),,"say ""hi"""\r\n');
  });

  test("the CRC-32 reference gives the standard check value", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  });

  test("the zip archive lists every file with its own CRC-32 and size", () => {
    const entries = [{ name: "runs/E1.csv", text: "a,b\r\n1,2\r\n" }, { name: "README.md", text: "# Bundle ✓\n" }];
    const archive = zip(entries, new Date(2026, 10, 18, 12, 0, 0));
    const view = new DataView(archive.buffer);
    const end = archive.length - 22;
    expect(view.getUint32(end, true)).toBe(0x06054b50);
    expect(view.getUint16(end + 10, true)).toBe(2);
    let offset = 0;
    for (const entry of entries) {
      const data = new TextEncoder().encode(entry.text);
      expect(view.getUint32(offset, true)).toBe(0x04034b50);
      expect(view.getUint32(offset + 14, true)).toBe(crc32(data));
      expect(view.getUint32(offset + 22, true)).toBe(data.length);
      const nameLength = view.getUint16(offset + 26, true);
      expect(new TextDecoder().decode(archive.slice(offset + 30, offset + 30 + nameLength))).toBe(entry.name);
      expect(new TextDecoder().decode(archive.slice(offset + 30 + nameLength, offset + 30 + nameLength + data.length))).toBe(entry.text);
      offset += 30 + nameLength + data.length;
    }
    expect(view.getUint32(end + 16, true)).toBe(offset);
  });
});

describe("evidence and bounds", () => {
  const requirement = (id: string, status: string): Requirement => ({ id, title: id, threat: "", security_requirement: "", control: "", test_method: "", status, last_result: null, evidence: {}, updated_at: "" });
  const run = (experiment: string, failed: number): RunSummary => ({ id: `${experiment}-run-0000`, experiment, title: experiment, environment: "browser", commit_sha: null, started_at: "", finished_at: null, passed: 3 - failed, failed, total: 3, notes: null, sample_count: 3, settings: {} });

  test("a checklist line is supported only when every part passed", () => {
    const item = { text: "Sender constraint", requirements: ["SR-04"], experiments: ["E2"] };
    expect(checklistState(item, [requirement("SR-04", "pass")], [run("E2", 0)]).state).toBe("supported");
    expect(checklistState(item, [requirement("SR-04", "pass")], [run("E2", 1)]).state).toBe("partly supported");
    expect(checklistState(item, [requirement("SR-04", "pending")], []).state).toBe("no evidence yet");
    expect(checklistState({ text: "Runbook", document: "docs/topic09-runbook.md" }, [], []).state).toBe("document");
  });

  test("a flood plan never leaves its bounds", () => {
    expect(clampPlan({ scenario: "valid", total: 10_000, concurrency: 0, ratePerSecond: Number.NaN })).toEqual({ scenario: "valid", total: LOAD_BOUNDS.total, concurrency: 1, ratePerSecond: 0 });
  });

  test("sha256Hex hashes strings, Uint8Arrays and ArrayBuffers to 64 lowercase hex characters", async () => {
    const abc = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
    expect(await sha256Hex("abc")).toBe(abc);
    expect(await sha256Hex(new TextEncoder().encode("abc"))).toBe(abc);
    expect(await sha256Hex(new TextEncoder().encode("abc").buffer)).toBe(abc);
  });

  test("findEvidenceByChecksum matches case-insensitively and ignores whitespace", () => {
    const items: EvidenceItem[] = [
      { id: "e1", kind: "export", title: "Wireshark PCAP", path: "file:capture.pcap", checksum: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", metadata: {}, created_at: "2026-11-20T12:00:00Z" },
    ];
    expect(findEvidenceByChecksum(items, "  BA7816BF8F01CFEA414140DE5DAE2223B00361A396177A9CB410FF61F20015AD ")?.id).toBe("e1");
    expect(findEvidenceByChecksum(items, "0".repeat(64))).toBeNull();
    expect(findEvidenceByChecksum(items, "   ")).toBeNull();
  });

  test("formatEvidenceCitation builds a report-ready Markdown block with requirements and chained event", () => {
    const text = formatEvidenceCitation({
      kind: "report",
      title: "DPoP Replay Refusal",
      path: "request:POST_/crypto/api/sandbox/items",
      checksum: "a".repeat(64),
      created_at: "2026-11-20T12:00:00Z",
      metadata: {
        event_id: 413,
        requirements: ["SR-04", "SR-11"],
        source: "Request Studio",
        environment: "browser",
        notes: "401 dpop_replayed on second attempt",
      },
    });
    expect(text).toContain("- **DPoP Replay Refusal** (`report` · `request:POST_/crypto/api/sandbox/items`)");
    expect(text).toContain(`- SHA-256: \`${"a".repeat(64)}\``);
    expect(text).toContain("- Chained event: #413");
    expect(text).toContain("- Requirements: SR-04, SR-11");
    expect(text).toContain("- Source: Request Studio · browser");
    expect(text).toContain("- Notes: 401 dpop_replayed on second attempt");
  });

  test("buildNoteArtifact creates a deterministic Markdown note, slug, path and metadata", async () => {
    const note = buildNoteArtifact({
      title: "k6 DPoP Flood #1",
      kind: "report",
      requirementIds: ["SR-04", "SR-04", " CR-05 "],
      source: "k6 CLI",
      environment: "cloudflare-edge",
      summary: "p95 latency stayed at 14ms under 200 RPS.",
      rawData: '{"p95_ms":14}',
      recordedAt: "2026-11-20T12:00:00Z",
    });
    expect(note.slug).toBe("k6-dpop-flood-1");
    expect(note.filename).toBe("k6-dpop-flood-1.md");
    expect(note.path).toBe("note:k6-dpop-flood-1.md");
    expect(note.markdown).toContain("# k6 DPoP Flood #1");
    expect(note.markdown).toContain("- **Requirements:** SR-04, CR-05");
    expect(note.markdown).toContain('{"p95_ms":14}');
    expect(note.metadata).toMatchObject({
      format: "cryptotrust-note-v1",
      source: "k6 CLI",
      environment: "cloudflare-edge",
      requirements: ["SR-04", "CR-05"],
      has_raw_data: true,
      bytes: note.bytes.byteLength,
    });
    expect((await sha256Hex(note.bytes)).length).toBe(64);
  });
});

describe("CryptoTrust showcase architecture & zero academic branding", () => {
  const presentationSources = import.meta.glob<string>("./presentation/**/*.{ts,tsx}", {
    query: "?raw",
    import: "default",
    eager: true,
  });

  test("formatControlId / rawControlId and formatChecklistReason keep SR IDs clean without breaking DB compatibility", () => {
    expect(formatControlId("T9-SR-04")).toBe("SR-04");
    expect(formatControlId("T9-SR-14")).toBe("CR-05");
    expect(formatControlId("CR-06")).toBe("CR-06");
    expect(rawControlId("SR-09")).toBe("SR-09");
    expect(rawControlId("t9-sr-15")).toBe("CR-06");
    expect(formatChecklistReason("T9-SR-09 pass, T9-SR-16; docs/topic09-runbook.md")).toBe("SR-09 pass, CR-07; Sổ tay vận hành & xoay khóa");
    expect(benchmarkTitle("E2", "fallback")).toContain("DPoP");
  });

  test("10-layer Zero-Trust blueprint is complete and free of academic/course terms", () => {
    const layers = getArchitectureLayers();
    expect(layers).toHaveLength(10);
    expect(layers.map(l => l.step)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    for (const layer of layers) {
      const text = `${layer.title} ${layer.tagline} ${layer.summary} ${layer.principle} ${layer.mechanism} ${layer.controls.join(" ")}`;
      expect(text).not.toMatch(/topic\s*0?9|nt219|t9-sr|academic proposal|of the brief/i);
    }
  });

  test("no presentation source file in CryptoTrust SOC contains academic/course branding", () => {
    const forbidden = /topic\s*0?9|nt219|t9-sr|academic proposal|of the brief|labs\/topic09|lab:topic09|research profile p2/i;
    const hits = Object.entries(presentationSources).flatMap(([file, code]) =>
      code
        .split("\n")
        .map((line, index) => [line, index + 1] as const)
        .filter(([line]) => forbidden.test(line))
        .map(([line, lineNo]) => `${file}:${lineNo}: ${line.trim()}`),
    );
    expect(hits).toEqual([]);
  });
});
