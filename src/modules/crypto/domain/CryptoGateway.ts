/** Shapes returned by the CryptoTrust Worker RPC bridge. Only the fields the console draws are listed. */

import type { GuardState, KeyState, RequestPort } from "./Exchange";
import type { RunDetail, RunDraft, RunList } from "./Run";

export interface AdminRole {
  role: string;
  scope: string;
  granted_at?: string;
  granted_by?: string | null;
  revoked_at?: string | null;
}

export interface AdminSession {
  id: string;
  jkt: string;
  created_at: string;
  last_seen_at: string;
  expires_at: string;
  revoked_at: string | null;
  ip_hash: string | null;
  ua_hash: string | null;
}

export interface SecurityEvent {
  id: number;
  event_time: string;
  source?: string;
  event_type: string;
  actor_id?: string | null;
  session_id?: string | null;
  route?: string | null;
  method?: string | null;
  status?: number | null;
  decision: string;
  reason?: string | null;
  request_id?: string | null;
  dpop_status?: string | null;
  token_alg?: string | null;
  token_kid?: string | null;
  tls_version?: string | null;
  tls_cipher?: string | null;
  latency_ms?: number | null;
  country?: string | null;
  asn?: number | null;
  body_hash?: string | null;
  prev_hash?: string | null;
  event_hash?: string | null;
  metadata?: Record<string, unknown> | null;
  plane?: string | null;
  stage?: string | null;
  policy_version?: string | null;
  backend_object_authz?: string | null;
  ip_hash?: string | null;
}

export interface ChainState {
  head_event_id: number;
  head_hash: string;
  leaf_index?: number | null;
  updated_at: string;
}

export interface SignedTreeHead {
  tree_size: number;
  root_hash: string;
  timestamp_ms: number;
  kid: string;
  alg: string;
  created_at?: string;
}

export interface Requirement {
  id: string;
  title: string;
  threat: string;
  security_requirement: string;
  control: string;
  test_method: string;
  status: string;
  last_result: string | null;
  evidence: Record<string, unknown>;
  updated_at: string;
  latest_test?: {
    test_id: string;
    status: string;
    evidence: Record<string, unknown>;
    created_at: string;
  } | null;
}

export interface TestRun {
  id: string;
  suite: string;
  commit_sha: string | null;
  environment: string;
  started_at: string;
  finished_at: string | null;
  passed: number;
  failed: number;
  total: number;
  notes: string | null;
}

export interface Scenario {
  id: number;
  run_id: string;
  scenario: string;
  expected: string;
  observed: string;
  passed: boolean;
  evidence: Record<string, unknown>;
  created_at: string;
}

export interface TestResult {
  id: number;
  run_id: string;
  requirement_id: string | null;
  test_id: string;
  status: string;
  evidence: Record<string, unknown>;
  created_at: string;
}

export interface Benchmark {
  id: number;
  run_id: string | null;
  experiment: string;
  algorithm: string;
  operation: string;
  params: Record<string, unknown>;
  iterations: number | null;
  p50_ms: number | null;
  p95_ms: number | null;
  p99_ms: number | null;
  mean_ms: number | null;
  ops_per_sec: number | null;
  cycles: number | null;
  instructions: number | null;
  environment: Record<string, unknown>;
  commit_sha: string | null;
  created_at: string;
}

export interface BenchmarkSummary {
  experiment: string;
  algorithm: string;
  operation: string;
  samples: number;
  p50_ms: number | null;
  p95_ms: number | null;
  p99_ms: number | null;
  ops_per_sec: number | null;
}

export interface Detection {
  id: number;
  event_id: number | null;
  rule_id: string;
  rule_title?: string;
  title: string;
  severity: string;
  confidence: number;
  status: string;
  evidence: Record<string, unknown>;
  created_at: string;
  acknowledged_at: string | null;
  acknowledged_by: string | null;
  fingerprint?: string | null;
  closed_at?: string | null;
  closed_by?: string | null;
  resolution?: string | null;
  event_type?: string | null;
  event_time?: string | null;
}

/** What a detection's evidence holds when the gateway raised it (detect.js). Older rows may lack fields. */
export interface DetectionEvidence {
  count?: number;
  threshold?: number;
  window_seconds?: number;
  first_seen?: string;
  last_seen?: string;
  group?: string;
  ip_hash?: string | null;
  actor_hash?: string | null;
  guard_key?: string | null;
  routes?: string[];
  reasons?: string[];
  request_ids?: string[];
  technique?: string;
  owasp?: string;
  kind?: "missing" | "unknown";
  event_types?: string[];
  chain_event_ids?: number[];
  batch_id?: string;
  first_bad_event_id?: number;
}

export interface SweepResult {
  swept_at: string;
  edge_available: boolean;
  scanned: { edge_events: number | null; edge_truncated: boolean | null; chain_events: number; window_seconds: number };
  found: number;
  /** Rules that matched in this sweep, new or already recorded. */
  matched: string[];
  inserted: number;
  /** Detections already recorded whose burst has grown since: their evidence was brought up to date. */
  updated: number;
  skipped: number;
  rules: string[];
  ids: number[];
  chain: { ok: boolean; checked: number; first_bad_event_id: number | null };
  sealed: number;
}

export interface AuditPending {
  sealed_until: number;
  from_event_id: number | null;
  to_event_id: number | null;
  pending_total: number;
  oldest_pending_at: string | null;
  due: boolean;
}

export interface BatchCheck {
  batch_id: string;
  from_event_id: number;
  to_event_id: number;
  kid: string | null;
  ok: boolean;
  checks: { signature: boolean; range: boolean; root: boolean; head: boolean };
  problem: string | null;
  count: number;
  detection_id: number | null;
}

export interface AuditKey {
  kid: string;
  alg: string;
  status: string;
  kty?: string;
  crv?: string;
}

export interface EvidenceRecord {
  kind: "bundle" | "export" | "report";
  title: string;
  path: string;
  checksum: string;
  metadata?: Record<string, unknown>;
}

export interface DetectionRule {
  id: string;
  title: string;
  description: string;
  severity: string;
  enabled: boolean;
  config: Record<string, unknown>;
  created_at: string;
}

export interface AuditBatch {
  id: string;
  from_event_id: number;
  to_event_id: number;
  root_hash: string;
  signature: string | null;
  kid: string | null;
  created_at: string;
  verified_at: string | null;
  metadata: Record<string, unknown>;
}

export interface CryptoKey {
  kid: string;
  algorithm: string;
  purpose: string;
  public_jwk: Record<string, unknown>;
  status: string;
  created_at: string;
  activated_at: string | null;
  retired_at: string | null;
  metadata: Record<string, unknown>;
}

export interface EvidenceItem {
  id: string;
  kind: string;
  title: string;
  path: string;
  checksum: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

/** The subset of the gateway client the presentation layer is allowed to call. */
export interface CryptoConsoleApi extends RequestPort {
  overview(): Promise<Overview>;
  access(): Promise<AccessState>;
  telemetry(from?: string, to?: string): Promise<Telemetry>;
  edgeTelemetry(from?: number, to?: number): Promise<EdgeTelemetry>;
  detections(status?: string): Promise<Detections>;
  siemSummary(from?: string, to?: string): Promise<SiemSummary>;
  siemEvents(filters?: { from?: string; to?: string; source?: string; decision?: string; requestId?: string; after?: string; limit?: number }): Promise<SiemEventsPage>;
  siemDetections(filters?: { from?: string; to?: string; status?: string; severity?: string; ruleId?: string; after?: string; limit?: number }): Promise<SiemDetectionsPage>;
  siemBenchmarks(filters?: { from?: string; to?: string; profile?: string; after?: string; limit?: number }): Promise<SiemBenchmarksPage>;
  siemDatasets(filters?: { from?: string; to?: string; after?: string; limit?: number }): Promise<SiemDatasetsPage>;
  generateDataset(input: { sample_count: number; seed: number; condition: string }): Promise<{ job_id: string; status: "running"; profile: string }>;
  datasetJob(jobId: string): Promise<SiemDatasetJob>;
  ackDetection(id: number): Promise<unknown>;
  revokeSession(id: string): Promise<unknown>;
  verifyChain(): Promise<ChainVerification>;
  lab(): Promise<Lab>;
  benchmarks(): Promise<Benchmarks>;
  traceability(): Promise<Traceability>;
  audit(): Promise<Audit>;
  evidence(): Promise<Evidence>;
  me(): Promise<Me>;
  guard(): Promise<GuardState>;
  block(key: string, seconds: number, reason: string): Promise<{ ok: boolean; until: number }>;
  unblock(key: string): Promise<{ ok: boolean }>;
  keys(): Promise<KeyState>;
  rotateKey(alg: string): Promise<{ ok: boolean; kid: string; alg: string; verify_until: number }>;
  recordRun(run: RunDraft): Promise<{ run_id: string }>;
  runs(): Promise<RunList>;
  run(id: string): Promise<RunDetail>;
  edgeEvents(filters?: { requestId?: string; plane?: string; decision?: string; limit?: number }): Promise<{ items: SecurityEvent[] }>;
  sweepDetections(options?: { windowSeconds?: number; seal?: boolean }): Promise<SweepResult>;
  closeDetections(ids: number[], resolution: string): Promise<{ closed: number; ids: number[] }>;
  setRule(id: string, enabled: boolean): Promise<{ rule_id: string; enabled: boolean }>;
  auditPending(): Promise<AuditPending>;
  sealAudit(): Promise<{ sealed: number; batches: { id: string; from_event_id: number; to_event_id: number; count: number; root_hash: string; kid: string }[]; sth?: SignedTreeHead | null }>;
  signTreeHead?(): Promise<{ signed: boolean; unchanged?: boolean; sth: SignedTreeHead | null }>;
  exportAudit?(from?: number, limit?: number): Promise<Record<string, unknown>>;
  verifyBatch(id: string): Promise<BatchCheck>;
  auditKeys(): Promise<{ keys: AuditKey[] }>;
  rotateAuditKey(alg: string): Promise<{ ok: boolean; kid: string; alg: string }>;
  retireKey(kid: string): Promise<{ ok: boolean; kid: string }>;
  requestKeyRetire(kid: string, reason: string): Promise<ApprovalItem>;
  revokeOtherSessions(): Promise<{ revoked: number }>;
  recordEvidence(item: EvidenceRecord): Promise<{ id: string; event_id: number }>;
  adminHealth(): Promise<AdminHealthSummary>;
  adminTrail(filters?: { status?: "unreviewed" | "suspicious" | "reviewed" | "all"; limit?: number; before?: number }): Promise<AdminTrailPage>;
  reviewAdminEvents(ids: number[], verdict: "ok" | "suspicious" | "resolved", note?: string): Promise<{ updated: number; verdict: string; event_id: number }>;
  approvals(status?: "pending" | "approved" | "history" | "all"): Promise<ApprovalsList>;
  decideApproval(id: string, decision: "approve" | "reject", note: string): Promise<ApprovalItem>;
  cancelApproval(id: string): Promise<ApprovalItem>;
  passkeys?(): Promise<PasskeysList>;
  registerPasskey?(label: string): Promise<{ id: string; credential_id: string; alg: string; label: string; created_at: string }>;
  revokePasskey?(id: string): Promise<{ id: string; revoked: boolean }>;
  socOrgs?(): Promise<SocOrgsResponse>;
  socOrgMembers?(org: string): Promise<SocMembersResponse>;
  socSetMember?(org: string, input: { user_id: string; role: string; revoke?: boolean }): Promise<{ org: string; user_id: string; role: string; revoked_at: string | null }>;
  socJobs?(org?: string): Promise<SocJobsResponse>;
  runSocHunts?(org?: string, windowSeconds?: number): Promise<SweepResult & { org?: string }>;
  requestApproval?(kind: "rule_disable" | "soc_role_grant" | "source_activate", target: string, reason: string): Promise<ApprovalItem>;
  socSources?(org?: string): Promise<SocSourcesResponse>;
  registerSocSource?(input: SocRegisterSourceInput): Promise<SocSource>;
  activateSocSource?(org: string, keyid: string): Promise<{ id: string; org: string; keyid: string; state: string; approval_id: string | null; activated_at: string }>;
  revokeSocSource?(org: string, keyid: string, reason: string): Promise<{ id: string; org: string; keyid: string; state: string; revoked_at: string }>;
  socSourceBatches?(org: string, keyid: string, limit?: number): Promise<SocSourceBatchesResponse>;
  socAlertQueue?(filters?: { org?: string; status?: string; severity?: string; assignee?: string; sla?: string; limit?: number }): Promise<SocAlertQueueResponse>;
  socUpdateAlert?(id: number, input: SocUpdateAlertInput): Promise<{ id: number; status: string; disposition: string | null; assignee_id: string | null; reopen_count: number }>;
  socCases?(filters?: { org?: string; status?: string; severity?: string; limit?: number }): Promise<SocCasesResponse>;
  socCaseDetail?(org: string, id: number): Promise<SocCaseDetailResponse>;
  socCreateCase?(input: SocCreateCaseInput): Promise<{ id: number; code: string; title: string; severity: string; status: string; alert_count: number }>;
  socUpdateCase?(id: number, input: SocUpdateCaseInput): Promise<{ id: number; code: string; status: string; disposition: string | null; reopen_count: number }>;
  socAddCaseNote?(id: number, org: string, body: string): Promise<SocCaseNote>;
  socLinkCaseAlert?(id: number, org: string, alertId: number, unlink?: boolean): Promise<{ case_id: number; code: string; alert_id: number; linked: boolean }>;
}

export type ApprovalKind = "role_grant" | "account_delete" | "key_retire" | "rule_disable" | "soc_role_grant" | "source_activate";
export type ApprovalStatus = "pending" | "approved" | "rejected" | "cancelled" | "expired" | "executed";

export interface ApprovalItem {
  id: string;
  kind: ApprovalKind;
  target: string;
  args: Record<string, unknown>;
  reason: string;
  status: ApprovalStatus;
  requested_by: string;
  requester_name?: string | null;
  requester_username?: string | null;
  requested_at: string;
  expires_at: string;
  decided_by: string | null;
  decider_name?: string | null;
  decided_at: string | null;
  decision_note: string | null;
  self_approved: boolean;
  execute_by: string | null;
  executed_by: string | null;
  executed_at: string | null;
  target_name?: string | null;
  target_username?: string | null;
}

export interface ApprovalsList {
  items: ApprovalItem[];
  solo_crypto_admin: boolean;
  self_approve_after_seconds: number;
  counts: { pending: number; overdue: number; approved: number; history: number };
}

export interface AdminTrailItem {
  id: number;
  event_time: string;
  event_type: string;
  request_id: string | null;
  actor_id: string | null;
  actor_name: string | null;
  actor_username: string | null;
  session_id: string | null;
  decision: string | null;
  reason: string | null;
  action: string;
  target: string | null;
  target_name: string | null;
  target_username: string | null;
  before: unknown;
  after: unknown;
  metadata: Record<string, unknown>;
  verdict: "unreviewed" | "ok" | "suspicious" | "resolved";
  review_note: string | null;
  reviewed_by: string | null;
  reviewed_by_name: string | null;
  reviewed_at: string | null;
  resolved_by: string | null;
  resolved_by_name: string | null;
  resolved_at: string | null;
}

export interface AdminTrailPage {
  items: AdminTrailItem[];
  next_before: number | null;
  counts: { unreviewed: number; suspicious: number; reviewed: number; total: number };
}

export interface AdminHealthSummary {
  users: number;
  openReports: number;
  unreadFeedback: number;
  errors24h: number;
  errorKinds24h: number;
  suspendedUsers: number;
  adminsCount?: number;
  cryptoAdminsCount?: number;
}

export interface Overview {
  generated_at: string;
  admin: { user_id: string; roles: AdminRole[] };
  public_metrics: { total_users: number; landing_page_views: number } | null;
  security_events: number;
  events_last_24h: number;
  allow_last_24h: number;
  deny_last_24h: number;
  open_detections: number;
  detections?: { open: number; critical_open: number; high_open: number };
  requirements: { total: number; pass: number; fail: number; failing?: string[] };
  sessions: { active: number; total: number };
  benchmarks: { count: number; last_at: string | null };
  last_event: SecurityEvent | null;
  chain: ChainState | null;
  audit?: { batches: number; last_sealed_at: string | null; sealed_until: number; pending_events: number; oldest_pending_at: string | null; failed_batches: number };
  /** Whether the database refuses crypto calls that did not come through the gateway (migration 0090). */
  attestation?: "off" | "dual" | "enforced";
  reviews?: { unreviewed: number; suspicious: number };
  approvals?: { pending: number; overdue: number; waiting_for_others: number; approved_mine: number };
}

export interface TelemetrySummary {
  total: number;
  allow: number;
  deny: number;
  info: number;
  p50_ms: number | null;
  p95_ms: number | null;
  p99_ms: number | null;
  error_rate: number;
}

export interface Telemetry {
  generated_at: string;
  from: string;
  to: string;
  summary: TelemetrySummary;
  by_day: { day: string; total: number; allow: number; deny: number }[];
  by_route: { route: string; total: number; deny: number }[];
  by_status: { status: number; total: number }[];
  by_tls: { tls_version: string; tls_cipher: string; total: number }[];
  recent: SecurityEvent[];
}

export interface HourlyBucket {
  hour: number;
  total: number;
  allow: number;
  deny: number;
  unauthorized: number;
  limited: number;
  errors: number;
}

export interface EdgeTelemetry {
  generated_at: string;
  from: number;
  to: number;
  summary: Omit<TelemetrySummary, "error_rate">;
  by_route: { route: string; total: number }[];
  by_status: { status: number; total: number }[];
  by_day: { day: string; total: number }[];
  by_hour?: HourlyBucket[];
  by_reason?: { reason: string; total: number }[];
  recent: SecurityEvent[];
}

export interface AccessState {
  generated_at: string;
  roles: AdminRole[];
  sessions: AdminSession[];
  events: SecurityEvent[];
  policy: {
    token_ttl_seconds: number;
    session_ttl_seconds: number;
    dpop_required: boolean;
    scopes: string[];
    admin_role: string;
  };
}

export interface Detections {
  generated_at: string;
  items: Detection[];
  counts: { total: number; open: number; acknowledged: number; closed: number; critical: number; critical_open?: number };
  rules: DetectionRule[];
}

export interface Lab {
  generated_at: string;
  runs: TestRun[];
  scenarios: Scenario[];
  results: TestResult[];
  summary: { runs: number; scenarios: number; passed: number; failed: number };
}

export interface Benchmarks {
  generated_at: string;
  rows: Benchmark[];
  summary: BenchmarkSummary[];
  runs: TestRun[];
}

export interface SiemEvent {
  event_id: string;
  event_time: string;
  request_id?: string;
  source: string;
  event_type: string;
  principal_hash?: string;
  client_id?: string;
  workload_id?: string;
  authn_method?: string;
  token_type?: string;
  alg?: string;
  kid?: string;
  aud_hash?: string;
  scope_set?: string[];
  proof_status?: string;
  policy_id?: string;
  policy_version?: string;
  decision?: string;
  decision_reason?: string;
  route_template?: string;
  backend_object_authz?: string;
  status_code?: number;
  gateway_cycles?: number;
  crypto_verify_cycles?: number;
  policy_eval_us?: number;
  kms_calls?: number;
  tls_peer_fingerprint?: string;
  attack_label?: string;
  attack_id?: string;
  event_integrity?: string;
  latency_ms?: number;
  run_id?: string;
  profile?: string;
  scenario_id?: string;
  proof_jti_hash?: string;
  object_ref_hash?: string;
  workload_identity?: string;
  token_binding?: string;
  signature_status?: string;
  credential_change?: string;
  ingested_at?: string;
}

export interface SiemHunt {
  detection_id: string;
  created_at: string;
  run_id?: string;
  rule_id: string;
  title: string;
  severity: string;
  confidence?: number;
  status: string;
  attack_id?: string;
  event_count?: number;
  first_seen?: string;
  last_seen?: string;
  evidence_summary?: string;
  mitre_technique?: string;
  source?: string;
  profile?: string;
  scenario_id?: string;
}

export interface SiemSummary {
  generated_at: string;
  from: string;
  to: string;
  total: number;
  allow: number;
  deny: number;
  p50_ms: number | null;
  p95_ms: number | null;
  p99_ms: number | null;
  by_source: { source: string; total: number }[];
  source_status: "ok";
}

export interface SiemEventsPage {
  generated_at: string;
  from: string;
  to: string;
  total: number;
  items: SiemEvent[];
  next_cursor: string | null;
  source_status: "ok";
}

export interface SiemDetectionsPage {
  generated_at: string;
  from: string;
  to: string;
  total: number;
  items: SiemHunt[];
  next_cursor: string | null;
  source_status: "ok";
}

export interface SiemBenchmark {
  benchmark_id: string;
  run_id: string;
  created_at: string;
  profile: string;
  mode: string;
  operation: string;
  algorithm: string;
  sample_count: number;
  warmup_requests: number;
  p50_ms: number;
  p95_ms: number;
  p99_ms: number;
  mean_ms: number;
  ops_per_sec: number | null;
  cpu_user_ms: number;
  cpu_system_ms: number;
  hardware_cycles: number | null;
  hardware_instructions: number | null;
  runtime: string;
}

export interface SiemBenchmarksPage {
  generated_at: string;
  from: string;
  to: string;
  total: number;
  items: SiemBenchmark[];
  next_cursor: string | null;
  source_status: "ok";
}

export interface SiemDatasetRun {
  dataset_id: string;
  run_id: string;
  status: string;
  created_at: string;
  finished_at?: string;
  profile: string;
  generator: string;
  generator_version: string;
  condition: string;
  seed: number;
  sample_count: number;
  benign_count: number;
  attack_count: number;
  class_counts: Record<string, number>;
  training_rows: number;
  train_rows: number;
  holdout_rows: number;
  epochs: number;
  batch_size: number;
  pac: number;
  loss_curve: { epoch: number; generator_loss: number; discriminator_loss: number }[];
  training_data: string;
  synthetic_only: boolean;
  labels_excluded_from_hunt_queries: boolean;
  indexed_events: number;
  hunts: { rule_id: string; event_count: number; severity: string }[];
  hunt_count: number;
  quality: {
    conditioned_categorical_js_distance_mean: number;
    conditioned_normalized_wasserstein_mean: number;
    conditioned_pairwise_categorical_js_distance_mean?: number;
    conditioned_numeric_pairwise_correlation_mae_mean?: number | null;
    conditioned_by_class: Record<string, {
      reference_rows: number;
      generated_rows: number;
      categorical_js_distance: number;
      normalized_wasserstein: number;
      pairwise_categorical_js_distance?: number;
      numeric_pairwise_correlation_mae?: number | null;
      categorical_by_column: Record<string, number>;
      wasserstein_by_column: Record<string, number>;
    }>;
    duplicate_rate: number;
    distinct_rows: number;
    quality_reference: string;
  };
  utility?: {
    status: "evaluated" | "not_evaluated";
    reason?: string;
    method?: string;
    task?: string;
    predictors_excluded?: string[];
    reference_train_rows?: number;
    synthetic_train_rows?: number;
    test_rows?: number;
    synthetic_to_reference_macro_f1_ratio?: number | null;
    synthetic_train?: {
      macro_f1: number;
      balanced_accuracy: number;
      attack_precision: number;
      attack_recall: number;
      attack_f1: number;
      attack_false_positive_rate: number | null;
      per_class_recall: Record<string, number>;
      test_class_counts: Record<string, number>;
    };
    reference_train?: {
      macro_f1: number;
      balanced_accuracy: number;
      attack_precision: number;
      attack_recall: number;
      attack_f1: number;
      attack_false_positive_rate: number | null;
      per_class_recall: Record<string, number>;
      test_class_counts: Record<string, number>;
    };
    interpretation?: string;
    attack_label_excluded_from_features?: boolean;
  };
  constraints: { valid_label_rows: number; all_rows_valid: boolean; semantic_projection: string; checks: Record<string, boolean> };
  host: { python: string; device: string; epochs: number };
}

export interface SiemDatasetsPage {
  generated_at: string;
  from: string;
  to: string;
  total: number;
  items: SiemDatasetRun[];
  next_cursor: string | null;
  source_status: "ok";
}

export interface SiemDatasetJob {
  job_id: string;
  status: "running" | "completed" | "failed";
  started_at?: string;
  manifest?: SiemDatasetRun;
  error?: string;
}

export interface Traceability {
  generated_at: string;
  items: Requirement[];
  coverage: { total: number; pass: number; fail: number; pending: number; blocked: number; with_test: number };
}

export interface Audit {
  generated_at: string;
  chain: ChainState | null;
  sth?: SignedTreeHead | null;
  counts: { events: number; batches: number; sths?: number; keys: number };
  pending?: { sealed_until: number; events: number; oldest_at: string | null };
  events: SecurityEvent[];
  batches: AuditBatch[];
  keys: CryptoKey[];
}

export interface Evidence {
  generated_at: string;
  items: EvidenceItem[];
  counts: { kind: string; total: number }[];
}

export interface ChainVerification {
  ok: boolean;
  problem?: "link" | "leaf_gap" | "head_mismatch" | null;
  checked: number;
  first_bad_event_id: number | null;
  computed_head: string;
  stored_head: string | null;
  head_event_id: number | null;
  tree_size?: number;
  redacted_metadata?: number;
  verified_at: string;
}

export interface PasskeyItem {
  id: string;
  credential_id: string;
  alg: string;
  sign_count: number;
  transports: string[];
  label: string;
  created_at: string;
  last_used_at: string | null;
}

export interface PasskeysList {
  passkey_required: boolean;
  bootstrap_open: boolean;
  bootstrap_until: string | null;
  items: PasskeyItem[];
}

export interface SocOrg {
  id: string;
  slug: string;
  name: string;
  kind: "platform" | "lab" | "customer";
  enabled: boolean;
  retention_days: number;
  daily_event_quota: number;
  role: "owner" | "admin" | "analyst" | "viewer" | "auditor";
  granted_at?: string;
}

export interface SocOrgsResponse {
  generated_at: string;
  items: SocOrg[];
}

export interface SocMember {
  user_id: string;
  role: string;
  username: string | null;
  display_name: string | null;
  granted_by: string | null;
  granted_at: string;
  revoked_at: string | null;
}

export interface SocMembersResponse {
  generated_at: string;
  org: Omit<SocOrg, "role" | "granted_at">;
  my_role: string;
  items: SocMember[];
}

export interface SocJob {
  name: string;
  kind: "pg_cron" | "worker_cron" | "hunt";
  expected_interval_seconds: number;
  watermark_id: number;
  watermark_time: string | null;
  last_started_at: string | null;
  last_ok_at: string | null;
  last_error_at: string | null;
  last_error: string | null;
  last_duration_ms: number | null;
  run_count: number;
  stalled: boolean;
  metadata: Record<string, unknown>;
}

export interface SocJobsResponse {
  generated_at: string;
  org: string;
  items: SocJob[];
  edge_streams: { source_id: string; last_seq: number; last_hash: string; gap_count: number; updated_at: string }[];
}

export type SocSourceKind = "forwarder" | "envoy" | "opa" | "keycloak" | "spire" | "vault" | "bridge" | "custom";
export type SocSourceAlg = "ed25519" | "ecdsa-p256-sha256";
export type SocSourceState = "pending" | "active" | "revoked";

export interface SocSource {
  id: string;
  keyid: string;
  name: string;
  kind: SocSourceKind;
  alg: SocSourceAlg;
  state: SocSourceState;
  last_seq: number;
  last_batch_digest: string;
  daily_quota: number;
  today_events?: number;
  today_rejected?: number;
  today_batches?: number;
  created_at: string;
  activated_at: string | null;
  last_seen_at: string | null;
  revoked_at: string | null;
  revoke_reason: string | null;
}

export interface SocSourcesResponse {
  generated_at: string;
  org: { id: string; slug: string; name: string; kind: string; enabled: boolean; daily_event_quota: number };
  items: SocSource[];
}

export interface SocRegisterSourceInput {
  org: string;
  keyid: string;
  name: string;
  kind: SocSourceKind;
  alg: SocSourceAlg;
  public_jwk: Record<string, unknown>;
  daily_quota?: number;
}

export interface SocSourceBatch {
  id: string;
  seq: number;
  batch_digest: string;
  prev_batch_digest: string;
  event_count: number;
  accepted_count: number;
  rejected_count: number;
  rejected_summary: { index?: number; field?: string; detector?: string; reason?: string }[];
  receipt: string | null;
  receipt_kid: string | null;
  sent_at: string | null;
  received_at: string;
  seq_gap: boolean;
}

export interface SocSourceBatchesResponse {
  generated_at: string;
  org: string;
  keyid: string;
  last_seq: number;
  items: SocSourceBatch[];
}

export type SocAlertStatus = "open" | "triaged" | "investigating" | "resolved" | "closed";
export type SocCaseStatus = "open" | "investigating" | "contained" | "resolved" | "closed";
export type SocDisposition = "true_positive" | "false_positive" | "benign" | "duplicate";
export type SocSeverity = "low" | "medium" | "high" | "critical";

export interface SocAssigneeOption {
  user_id: string;
  role: string;
  display_name: string | null;
  username: string | null;
}

export interface SocAlertItem {
  id: number;
  event_id: number | null;
  rule_id: string;
  rule_title: string | null;
  title: string;
  severity: SocSeverity;
  confidence: number;
  status: SocAlertStatus;
  raw_status?: string;
  disposition: SocDisposition | null;
  fingerprint: string | null;
  evidence: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  acknowledged_at: string | null;
  triaged_at: string | null;
  resolved_at: string | null;
  closed_at: string | null;
  reopened_at: string | null;
  reopen_count: number;
  resolution: string | null;
  ack_sla_at: string | null;
  resolve_sla_at: string | null;
  ack_sla_breached: boolean;
  resolve_sla_breached: boolean;
  assignee_id: string | null;
  assignee_name: string | null;
  assignee_username: string | null;
  case_id: number | null;
  case_code: string | null;
  case_status: SocCaseStatus | null;
}

export interface SocAlertQueueResponse {
  org: string;
  generated_at: string;
  items: SocAlertItem[];
  counts: {
    total: number;
    open: number;
    triaged: number;
    investigating: number;
    resolved: number;
    closed: number;
    active: number;
    critical_open: number;
    unassigned: number;
    ack_sla_breached: number;
    resolve_sla_breached: number;
  };
  rules: DetectionRule[];
  members: SocAssigneeOption[];
}

export interface SocUpdateAlertInput {
  org: string;
  status?: SocAlertStatus;
  disposition?: SocDisposition;
  assignee_id?: string | null;
  clear_assignee?: boolean;
  note?: string;
}

export interface SocCaseSummary {
  id: number;
  code: string;
  title: string;
  summary: string | null;
  severity: SocSeverity;
  status: SocCaseStatus;
  disposition: SocDisposition | null;
  entity_key: string | null;
  auto_grouped: boolean;
  reopen_count: number;
  reopened_at: string | null;
  resolved_at: string | null;
  closed_at: string | null;
  created_at: string;
  updated_at: string;
  assignee_id: string | null;
  assignee_name: string | null;
  assignee_username: string | null;
  alert_count: number;
  note_count: number;
  sla_breached_count: number;
}

export interface SocCasesResponse {
  org: string;
  generated_at: string;
  items: SocCaseSummary[];
  counts: {
    total: number;
    open: number;
    investigating: number;
    contained: number;
    resolved: number;
    closed: number;
    active: number;
    critical_open: number;
  };
  members: SocAssigneeOption[];
}

export interface SocCaseNote {
  id: number;
  kind: "note" | "status_change" | "assignment" | "alert_linked" | "alert_unlinked" | "auto_grouped";
  body: string;
  metadata: Record<string, unknown>;
  author_id: string | null;
  author_name: string | null;
  author_username: string | null;
  created_at: string;
}

export interface SocTimelineEntry {
  id: string;
  at: string;
  kind: string;
  title: string;
  detail?: string;
  actor?: string;
  severity?: SocSeverity;
  alert_id?: number;
  metadata?: Record<string, unknown>;
}

export interface SocCaseDetailResponse {
  org: string;
  generated_at: string;
  case: Omit<SocCaseSummary, "alert_count" | "note_count" | "sla_breached_count"> & { created_by?: string | null };
  alerts: (Pick<
    SocAlertItem,
    "id" | "rule_id" | "rule_title" | "title" | "severity" | "confidence" | "status" | "disposition" | "fingerprint" | "evidence" | "created_at" | "ack_sla_at" | "resolve_sla_at" | "ack_sla_breached" | "resolve_sla_breached" | "assignee_id" | "assignee_name"
  > & { added_at: string })[];
  notes: SocCaseNote[];
  timeline: SocTimelineEntry[];
}

export interface SocCreateCaseInput {
  org: string;
  title: string;
  severity?: SocSeverity;
  alert_ids?: number[];
  assignee_id?: string | null;
  summary?: string;
}

export interface SocUpdateCaseInput {
  org: string;
  status?: SocCaseStatus;
  severity?: SocSeverity;
  disposition?: SocDisposition;
  assignee_id?: string | null;
  clear_assignee?: boolean;
  title?: string;
  summary?: string;
  note?: string;
}

export interface Me {
  roles: AdminRole[];
  session_id: string;
  expires_at: number;
  scope: string;
  jkt: string;
  kid?: string;
  alg?: string;
  acr?: string;
  /** The guard's key for the address this console calls from. */
  guard_key?: string;
}
