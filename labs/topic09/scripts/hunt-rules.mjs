// The ten lab hunts. Each queries observable security fields only, never the evaluation label.
// Used by run-hunts.mjs (writes detections) and experiments/e12-hunts.mjs (measures them).
//
// attack: the scenario a hunt is written for; label: the matching ground-truth label of the corpora.

export const rules = [
  { id: "LAB-H01", title: "Replayed proof identifier", severity: "high", attack: "LAB-ATT-01", label: "proof-jti-replay", query: { term: { "event_type.keyword": "dpop_replay" } } },
  { id: "LAB-H02", title: "Token confirmation binding mismatch", severity: "critical", attack: "LAB-ATT-02", label: "token-binding-mismatch", query: { term: { "token_binding.keyword": "mismatch" } } },
  { id: "LAB-H03", title: "Invalid signature, algorithm, or key id", severity: "critical", attack: "LAB-ATT-03", label: "invalid-signature-or-algorithm", query: { bool: { should: [{ term: { "signature_status.keyword": "invalid" } }, { term: { "alg.keyword": "none" } }, { term: { "kid.keyword": "unknown" } }], minimum_should_match: 1 } } },
  { id: "LAB-H04", title: "Unapproved privilege change", severity: "high", attack: "LAB-ATT-04", label: "unapproved-role-change", query: { term: { "credential_change.keyword": "role_escalation" } } },
  { id: "LAB-H05", title: "Repeated object-level authorization denials", severity: "high", attack: "LAB-ATT-05", label: "object-enumeration", query: { bool: { filter: [{ term: { "event_type.keyword": "object_authorization" } }, { term: { "decision.keyword": "deny" } }] } }, minimumDistinctObjects: 3 },
  { id: "LAB-H06", title: "Untrusted workload certificate", severity: "critical", attack: "LAB-ATT-06", label: "untrusted-workload-certificate", query: { bool: { should: [{ term: { "event_type.keyword": "mtls_peer_rejected" } }, { term: { "proof_status.keyword": "peer_invalid" } }], minimum_should_match: 1 } } },
  { id: "LAB-H07", title: "KMS operation denied by policy", severity: "high", attack: "LAB-ATT-07", label: "kms-policy-denied", query: { bool: { should: [{ term: { "event_type.keyword": "kms_policy_denied" } }, { range: { kms_calls: { gte: 10 } } }], minimum_should_match: 1 } } },
  { id: "LAB-H08", title: "Cloud role assumed outside the allowlist", severity: "high", attack: "LAB-ATT-08", label: "unexpected-cloud-role", query: { term: { "credential_change.keyword": "cloud_role_assumption" } } },
  { id: "LAB-H09", title: "Telemetry integrity gap", severity: "critical", attack: "LAB-ATT-09", label: "telemetry-integrity-gap", query: { bool: { should: [{ term: { "event_integrity.keyword": "broken" } }, { term: { "event_type.keyword": "log_chain_gap" } }], minimum_should_match: 1 } } },
  { id: "LAB-H10", title: "Burst of token signature failures", severity: "high", attack: "LAB-ATT-10", label: "signature-failure-burst", query: { bool: { filter: [{ term: { "event_type.keyword": "token_signature_rejected" } }, { term: { "signature_status.keyword": "invalid" } }] } }, minimumEvents: 5 },
];
