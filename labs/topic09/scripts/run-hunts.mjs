import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { rules } from "./hunt-rules.mjs";

const labDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const openSearchUrl = process.env.TOPIC09_OPENSEARCH_URL ?? "http://127.0.0.1:9200";
const target = new URL(openSearchUrl);
const loopbackTarget = target.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(target.hostname);
const dockerTarget = process.env.TOPIC09_DOCKER_NETWORK === "1" && target.protocol === "http:" && target.hostname === "opensearch" && target.port === "9200";
if (!loopbackTarget && !dockerTarget) {
  throw new Error("Refusing to query a non-loopback OpenSearch endpoint.");
}
const runArg = process.argv.find(value => value.startsWith("--run-id="))?.slice("--run-id=".length);
const pointer = JSON.parse(await readFile(resolve(labDir, ".lab-data/latest-run.json"), "utf8"));
const runId = runArg ?? pointer.run_id;
if (!/^[A-Za-z0-9._:-]{1,120}$/.test(runId)) throw new Error("Invalid run id.");


async function search(index, body) {
  const response = await fetch(`${target.origin}/${index}/_search`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`OpenSearch ${response.status}: ${text.slice(0, 300)}`);
  return JSON.parse(text);
}

async function putHunt(doc) {
  const response = await fetch(`${target.origin}/crypto-lab-hunts-v1/_doc/${encodeURIComponent(doc.detection_id)}`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(doc),
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error(`Could not save ${doc.rule_id}: HTTP ${response.status}`);
}

const output = [];
for (const rule of rules) {
  const result = await search("crypto-lab-events-v1", {
    size: 1000,
    track_total_hits: true,
    _source: ["event_id", "event_time", "run_id", "profile", "scenario_id", "attack_id", "object_ref_hash"],
    query: { bool: { filter: [{ term: { "run_id.keyword": runId } }, rule.query] } },
    sort: [{ event_time: "asc" }, { "event_id.keyword": "asc" }],
  });
  const hits = result.hits?.hits ?? [];
  const matched = hits.map(hit => hit._source);
  const distinctObjects = new Set(matched.map(event => event.object_ref_hash).filter(Boolean)).size;
  if (rule.minimumDistinctObjects && distinctObjects < rule.minimumDistinctObjects) continue;
  if (rule.minimumEvents && matched.length < rule.minimumEvents) continue;
  if (!matched.length) continue;

  const first = matched[0];
  const last = matched.at(-1);
  const detectionId = createHash("sha256").update(`${runId}:${rule.id}`).digest("hex").slice(0, 32);
  const extra = rule.minimumDistinctObjects ? ` across ${distinctObjects} distinct object references` : "";
  const doc = {
    detection_id: detectionId,
    created_at: new Date().toISOString(),
    run_id: runId,
    profile: first.profile ?? "unknown",
    rule_id: rule.id,
    title: rule.title,
    severity: rule.severity,
    confidence: rule.severity === "critical" ? 0.99 : 0.93,
    status: "open",
    attack_id: rule.attack,
    event_count: matched.length,
    first_seen: first.event_time,
    last_seen: last.event_time,
    evidence_summary: `${matched.length} telemetry records matched${extra}; raw credentials and payloads are not included.`,
    source: "topic09-local-hunt-runner",
    scenario_id: first.scenario_id,
  };
  await putHunt(doc);
  output.push({ rule_id: rule.id, detection_id: detectionId, event_count: matched.length, title: rule.title });
}

process.stdout.write(`${JSON.stringify({ run_id: runId, profile: pointer.profile, hunts_written: output.length, hunts: output }, null, 2)}\n`);
