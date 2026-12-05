# Topic 09 — graduate implementation and research plan

Date: 2026-10-24  
Scope: graduate-level project with an isolated local lab and a role-gated CryptoTrust workspace deployed in the product. SIEM and GAN data services remain local.  
Working title: **Cloud Gateway SIEM and Cryptographic Trust Architecture**

This plan expands the Topic 09 proposal in `Topic_09_Cloud_Gateway_SIEM_Cryptographic_Trust_Architecture_Revised.docx`. It records the research questions, the current repository baseline, the implementation delivered in this workspace, and a staged path to a defensible evaluation.

The Vietnamese NT219 report follows one admin request through all ten course stages. The console presents the same document under Report at `/crypto/workflow`, where each requirement ID opens its evidence. [NT219 course report](nt219-workflow.md)

## 0. Status on 2026-11-18

> **2026-12-05:** the figures in this section come from the 2026-11-14 runs and are kept as written then. The generated [`evidence/topic09-lab-results.md`](evidence/topic09-lab-results.md) shows later runs, and [`evidence/topic09-independent-review.md`](evidence/topic09-independent-review.md) lists what still has to be measured. Cite results by run id.

What exists now, and the answers the measurements give. Every number below comes from a recorded run; the
full tables, settings and limits of each run are in [`evidence/topic09-lab-results.md`](evidence/topic09-lab-results.md)
(generated from the run files), and the operating procedures in [`topic09-runbook.md`](topic09-runbook.md).

**Delivered.** The CryptoTrust gateway as a policy enforcement point with six named steps (guard → token →
proof → quota → policy → backend), a flood guard that refuses before any signature check, a key store with
rotation (ES256/EdDSA) and a published JWKS, a policy decision function with three modes, a sandbox for
experiments, and account administration for the admin role. The console gains Request Studio (24 request
variants), DDoS Shield (bounded flood), Keys, Guard, Accounts and Experiments (runs, CSV/JSON export, an
evidence bundle with the traceability matrix and the brief's checklist). Nine lab experiments run from one
command (`npm run lab:topic09:experiment -- all --reps=30`) and record runs in the same shape as the console.

**Added on 2026-11-18 (product side of F5/F6).** What the console showed before was partly seeded; now each
part runs on the product:
- *Runtime detection* — rules H1–H13 over the gateway's own log, swept every minute while a console is open,
  recorded once per fingerprint, each detection mapped to ATT&CK/OWASP and actionable (block the caller, close
  with a note). The local gateway check misuses the gateway and requires one sweep to match H1, H3, H4, H5,
  H11, H12, H13 and a second to record nothing again (35/35 checks); console experiment F6 does the same
  for H11/H13 and passes 4/4.
- *Signed audit batches* — the E7 result (a hash chain alone can be rewritten end to end) applied: runs of
  chained events are sealed under an RFC 6962 Merkle root signed by an audit key held in the gateway's key
  store, never in the database. Replacing one stored event hash makes the batch fail on its root and raises
  H6; restoring it passes again (gateway check `audit.changed_hash_detected`). The Merkle code matches the
  Certificate Transparency test vectors.
- *No path around the gateway* — with attestation on, a direct database call with a live admin session is
  refused (403) and the same call through the gateway passes (`attestation.no_bypass`); every chained event
  carries the gateway request id, and rule H10 compares the two logs.
- *Key lifecycle* — retire a key before its overlap ends (its token is refused at once with `unknown_kid`),
  end every other admin session, and record an evidence bundle's SHA-256 in the chain.

**RQ1 — sender constraint.** A stolen token was accepted in 120 of 120 attempts under bearer and in 0 of 120
under DPoP, certificate-bound (RFC 8705) and both (E2-cert; four kinds of theft, 30 repetitions). At a TLS 1.3
resource server with a reused connection, the median round trip was 0.39 ms bearer, 0.44 ms certificate-bound,
0.82 ms DPoP and 0.88 ms both, over 10,200 requests per mode: the proof costs the client a signature and the
server a verification and a replay lookup per request, while the certificate binding is checked once per
connection. A new mutual-TLS connection cost 8.0 ms against 1.3 ms on a reused one (E5).

**RQ2 — fine-grained authorization.** For three people, five objects and three policy modes, a role-only
gateway let through every request for another person's object; the resource server refused all of them, so the
final answer was right in every mode (E8, console). The attribute rule stopped requests from another zone; the
relationship rule moved every refusal to the gateway. Gateway allow does not replace the backend's object check.
OPA and the in-process rules gave the intended answer in 8 of 8 policy cases (E3).

**RQ3 — detection.** On the development corpus the ten hunts reached macro precision 0.90, recall 1.00, F1 0.92
(240 events). On five held-out CTGAN corpora (500 events) recall stayed 1.00 but precision fell to 0.62
(F1 0.72): single-field hunts flag generated rows whose fields resemble another attack, and H03/H10 overlap by
design. Telemetry integrity (E7): a sequence counter detects deletion, reordering and insertion but not a
changed field; an unkeyed hash chain detects every local change but not a consistent rewrite; a keyed chain and
Ed25519-signed batches detect all seven tamperings, for about 2–3 µs and 85 bytes per event.

**RQ4 — where the time goes.** In Node's OpenSSL, verification took a median of 1.5 µs (HS256), 16 µs (RS256),
56 µs (ES256) and 74 µs (EdDSA); RSA signing 432 µs (E1-cycles). A policy decision took about 1 µs in process
and 1.0 ms from OPA over loopback HTTP (E3); a Vault Transit signature 0.93 ms against 27 µs with a software key
(E6). For RFC 9421 the signature dominates small bodies (Ed25519 verify 107 µs at 256 B) and the SHA-256 digest
large ones (862 µs at 1 MiB, E4). Hardware cycle counts were not readable on this host
(`perf_event_paranoid = 4`); the runs record them as unavailable.

**Fail-closed.** With the policy service, the authorization bridge or the workload stopped, the lab path refused
(403/503) and served again within about half a second of the restart; an unreachable or late PDP is a refusal
(E3, E11). Two availability trade-offs are recorded rather than hidden: a token issued before the identity
provider went down keeps working on cached keys, and a stopped telemetry sink drops events without holding
requests.

## 1. Research goal

Build and evaluate a cloud gateway that combines user identity, sender-constrained access, workload identity, fine-grained authorization, key management, and SIEM detection. The graduate contribution should be a reproducible comparison of the trust controls and their operational cost across multiple request profiles and attack scenarios.

The core research questions are:

1. How much do DPoP and certificate-bound/mTLS request paths change unauthorized replay success, gateway latency, CPU cost, and implementation complexity?
2. Does combining RBAC with object ownership, zone attributes, and explicit relationships reduce object-level authorization failures compared with role-only policy?
3. Which telemetry fields and hunts detect the selected trust failures, with what detection delay, precision, recall, and false-positive rate?
4. How do signature verification, policy evaluation, KMS calls, and SIEM ingestion contribute to end-to-end p50/p95/p99 latency?

Treat the result as an experimental system and a measurement study. Do not claim that a local Docker fixture proves production-cloud assurance.

## 2. Current baseline in this repository

| Area | Present implementation | Research gap |
| --- | --- | --- |
| Admin product surface | CryptoTrust opens at a separate `/crypto` route after selecting the Crypto admin role. Its monitor, control, and research sections use a dedicated responsive layout. | Confirm the full journey at phone and desktop widths and keep the ordinary user plane separate. |
| Browser-to-Worker trust | CryptoGatewayClient mints a short-lived ES256 token and sends a fresh DPoP proof per protected request. The Worker checks the Supabase identity, DPoP binding/replay guard, role, and live session. | Compare DPoP sender constraint with certificate-bound access tokens in a controlled request path; report supported claims and replay outcomes. |
| Database evidence | Migrations define admin role/session data, security events, an append-only hash chain, detections, requirements, test runs, benchmarks, and evidence records. | Add cross-run lab provenance without mixing research telemetry with the database audit chain. |
| Existing UI patterns | `StatsPage` uses a period selector and module-owned statistic cards; `ExpenseStatsPage` combines period filters, breakdowns, trends, and empty states; `FeedbackPage` shows recipient gating, loading/error/retry states, and accessible status messages. | Carry these patterns into SIEM filters, source status, hunt review, benchmark comparisons, and mobile navigation. |
| Local research stack | Keycloak, Envoy, OPA, two HTTPS fixtures, Vector, OpenSearch, Vault, CPU CTGAN, and the SPIRE overlay have run. SPIRE attests Envoy by UID and executable path, rotates its short-lived X.509-SVID through SDS, and both fixtures verify the SPIFFE identity; policy allows and denies were confirmed. | The SPIRE profile covers one trust domain and dynamically issues only Envoy's client certificate; fixture server certificates remain static. |
| Research SIEM in UI | Worker endpoints query fixed OpenSearch event, hunt, benchmark, and dataset indexes only after the existing DPoP/admin/session checks. The console shows connection state, filtered events, independent lab hunts, and profile results. | The Worker and static workspace are deployed; production SIEM credentials/egress and a hosted GAN endpoint remain unconfigured. |
| Evaluation artifacts | Deterministic synthetic telemetry, ten hunt definitions, direct-grant baseline, interactive Authorization Code + PKCE positive/negative cases, SPIRE serial-change evidence, exploratory 60-sample static/P2 gateway runs, class-matched pairwise fidelity, and a TSTR/TRTR classifier comparison are available. | Add repeated randomized profile and GAN seeds with confidence intervals, DPoP-versus-certificate-bound token runs, cloud-provider identity, hardware counters, a second trust domain, and an external held-out corpus. |

The authenticated browser flow was exercised against the local Keycloak and Envoy stack. Product UI deployment evidence is recorded separately in [`evidence/crypto-verification.md`](evidence/crypto-verification.md); local lab results do not imply hosted SIEM/GAN deployment.

### Topic document track alignment

The revised topic defines six implementation tracks. The local work is a starting baseline for those tracks; the graduate claim depends on closing the gaps below.

| Topic track | Current repository/lab evidence | Graduate reinforcement and exit evidence |
| --- | --- | --- |
| A — North–south API access | E2-cert compares bearer, DPoP, certificate-bound and both at one TLS 1.3 resource server (0 of 120 thefts accepted under any binding). Keycloak RS256 tokens pass through Envoy and JWT/OPA authorization. `topic09-pkce` is a public client with S256 required and direct grants disabled; Alice is allowed and Bob is denied through the same policy. Redirect, state, and verifier negatives are recorded. The direct-access-grant client remains a separate automation baseline. | Compare bearer, DPoP, certificate-bound token, and combined modes using the same issuer/resource/policy. Add replay and binding-mismatch evidence. |
| B — East–west workload trust | E5: the workload accepts only the gateway SPIFFE id from the lab CA, a SPIRE-minted SVID until it expires, and refuses other CAs, other ids and expired certificates. The default Envoy profile uses a static certificate. The optional SPIRE profile uses a join-token-attested local agent, Unix UID/path selectors, SDS, and an automatically renewed SVID; both fixtures accepted the SPIRE-issued SPIFFE identity over mTLS. | Repeat randomized static/dynamic runs with confidence intervals; add a second trust domain, cloud node attestation, and dynamically issued fixture server certificates. |
| C — Fine-grained authorization | E3 and E8 compare in-process and OPA decisions and the three policy modes against the backend check. OPA combines role, owner, zone, and relationship inputs before the mock service route is allowed. | Add policy tests and a real resource-server object/property check. Demonstrate that gateway allow does not replace application business authorization. Compare RBAC, RBAC+ABAC, and RBAC+ABAC+relationship policies. |
| D — End-to-end request integrity | RFC 9421 signatures over method, target, content type and an RFC 9530 Content-Digest; reproduces the RFC 9421 B.2.6 Ed25519 vector and the RFC 9530 example (E4). Twelve tampering cases behave as expected. | Enforce it at a gateway that terminates TLS between hops; it is measured, not enforced, on the product Worker. |
| E — SIEM cryptographic evidence | E7 compares sequence numbers, an unkeyed chain, a keyed chain and Ed25519-signed batches against seven tamperings; E12 scores the ten hunts on development and held-out corpora. Sanitized local events flow through Vector to OpenSearch. The local intake uses a disposable bearer token over an internal Docker HTTP network; it does not demonstrate authenticated TLS/mTLS or cryptographic event origin. The app's database hash chain is separate from the research index. | Add authenticated TLS/mTLS ingestion, producer/source provenance, bounded lag and loss measurements, and tamper/gap checks. Evaluate batch signatures or a chain for critical events; keep secrets and raw tokens out of telemetry. |
| F — Crypto-agility | The gateway key store holds ES256 and EdDSA keys; the algorithm belongs to the key id; rotation with overlap is measured in the console (E9) and the gateway check. E1/E1-cycles compare HS256, ES256, EdDSA and RS256. | A post-quantum profile needs a runtime that exposes ML-DSA (Node 22 does not). |

The source topic's R1–R20 references are mapped to implementation decisions in Sections 4, 6, 8, and 9. External security datasets are optional context for detection methods; they do not replace a cloud-gateway corpus with matching identity, policy, and request semantics.

## 3. Architecture and trust boundaries

```mermaid
flowchart LR
  U[Human principal] --> KC[Keycloak OIDC]
  KC --> E[Envoy gateway]
  SS[SPIRE Server] --> SA[SPIRE Agent]
  SA -->|Workload API + SDS| E
  E --> X[Authorization bridge]
  X --> O[OPA policy decision]
  E == mTLS + SPIFFE URI SAN ==> A[Service A fixture]
  E == mTLS + SPIFFE URI SAN ==> B[Service B fixture]
  X --> V[Vector ingest]
  A --> V
  B --> V
  V --> OS[OpenSearch events / hunts / benchmarks]
  UI[CryptoTrust admin UI] -->|DPoP + live admin session| W[Cloudflare Worker]
  W -->|fixed index queries| OS
  KMS[Vault Transit dev fixture] -. separate KMS exercises .-> X
```

There are two intentionally separate paths:

- **App control plane:** browser → CryptoTrust Worker → Supabase authorization/evidence RPCs. SIEM reads use the same Worker, but OpenSearch remains a distinct research data source.
- **Research data plane:** local Keycloak token → Envoy → JWT validation and OPA decision → HTTPS workload protected by mTLS. Vector forwards redacted telemetry to local OpenSearch.

The default profile's static test CA establishes a repeatable workload certificate identity. The SPIRE overlay adds local join-token node attestation, Unix workload selectors, and short-lived SVID delivery to Envoy through SDS. It currently uses one trust domain and keeps fixture server certificates static; federation and cloud node attestation are not present. The inbound Envoy listener is plain HTTP bound to loopback; the measured mTLS link is Envoy-to-workload.

Vector ingestion is also a local fixture: the producers use a disposable bearer token over the internal Docker HTTP network. This demonstrates a bounded local intake path, not the Topic's authenticated telemetry transport or cryptographic origin requirements.

## 4. Implementation phases

### Phase A — reproducible local foundation (implemented; runtime smoke passed)

1. Create an isolated Compose project with pinned service versions and loopback-only published ports.
2. Import a disposable Keycloak realm with reader, operator, platform-admin, and adversarial reader personas.
3. Route two fixture services through Envoy `ext_authz`; validate JWT signature, issuer, audience, authorized party, expiry, and key id; fail closed if the policy service is unavailable.
4. Ask OPA to combine role, ownership, zone, and relationship checks. Keep user claims and object data explicit in the decision input.
5. Require Envoy's client certificate at each backend and match the expected SPIFFE URI SAN. Generate local keys outside tracked files.
6. Send sanitized events through Vector to a loopback-only OpenSearch instance. Use stable event/run/profile identifiers and separate event, hunt, benchmark, and dataset-manifest indexes.
7. Read those indexes from the CryptoTrust UI only through DPoP-protected Worker routes with a bounded time window, bounded page size, allowlisted fields, and unavailable/error states.
8. Seed a labeled synthetic profile, run ten queries over security fields rather than the ground-truth label, and save local benchmark artifacts with raw latency samples.
9. Run the local CTGAN profile against the deterministic event simulator; validate scenario invariants before Vector ingestion, macro-score class-conditional held-out fidelity, and preserve CSV/manifest/hunt provenance under the ignored lab-data directory.

### Phase B — complete the graduate comparison (next implementation tranche)

1. **Implemented local profile:** `topic09-pkce` runs Authorization Code + PKCE with S256; browser callback state, ID-token nonce/signature, issuer, audience, authorized party, API audience, and client ID are validated. Redirect, state, and wrong-verifier negatives pass. Keep the direct-access grant restricted to disposable noninteractive fixtures.
2. Add SPIRE server and agent with explicit node/workload selectors; issue and rotate SVIDs through the Workload API. Replace static cert issuance in the SPIRE profile while keeping the static profile as a baseline.
3. Add an inbound TLS test profile and verify the certificate thumbprint in the token's `cnf` claim for certificate-bound access. Keep certificate-bound OAuth semantics distinct from ordinary mTLS between Envoy and a backend.
4. Implement a DPoP-protected request profile at the research gateway. Check `typ`, `alg`, `jwk`, `jti`, `iat`, `htm`, `htu`, `ath`, token `cnf.jkt`, replay state, and clock skew.
5. Compare four modes: bearer-only control; DPoP-bound token; certificate-bound token; combined sender constraint. Use the same token issuer, resources, identity, policy inputs, and dataset where possible.
6. Compare authorization policies: RBAC only; RBAC + owner/zone ABAC; RBAC + ABAC + relationship tuples. Keep deny-by-default and record policy version with each event.
7. Add a second workload trust domain or cluster and test SPIFFE federation/identity mapping. Keep all addresses and test credentials in a local or disposable cloud account.
8. Add Vault Transit operations to the measured request profile: encrypt/decrypt or sign/verify, KMS allow/deny, key version, rotation, and failure handling. Do not place plaintext or key material in telemetry.
9. Add a second log-source format or cloud audit fixture and normalize it to the same event schema. Measure source-to-index ingestion lag and document dropped/retried events.

### Phase C — evaluation and dissertation evidence

1. Freeze the versioned workload corpus and policy bundle. Store profile, scenario, run, commit, image digest, seed, and configuration hash on every artifact.
2. Use benign, attack, and edge-case partitions. Keep attack labels only in evaluation metadata; hunts query observable fields and never use the answer label.
3. Run at least 30 independent repetitions per profile. Treat 1,000 measured requests as a pilot; target at least 10,000 per mode for p99 reporting, interleave or randomize profile order to limit time/load bias, and report a stated confidence-interval method with its assumptions. Document warmup and connection reuse.
4. Collect p50/p95/p99 latency, throughput, process CPU/memory, cycles/instructions when the host permits counters, policy-evaluation time, KMS calls, and event ingestion lag.
5. Compute detection precision, recall, F1, false-positive rate, and time-to-detect from the held-out ground truth. Report per-hunt confusion matrices and the exact denominator.
6. Repeat across key rotation, policy changes, cache cold/warm, dropped telemetry, OPA/KMS outage, clock skew, invalid `kid`, revoked credentials, and object enumeration.
7. Preserve raw CSV/JSON samples, summary scripts, environment metadata, diagrams, requirement traceability, limitations, and a reproducibility guide. Redact credentials and identifiers before publishing.

## 5. Twelve-week graduate schedule

| Week | Work | Exit artifact |
| --- | --- | --- |
| 1 | Convert the topic document into research questions, threat model, trust boundaries, assumptions, and measurable hypotheses. | Approved problem statement, scope, and claim/limitation list. |
| 2 | Define versioned identity, authorization, telemetry, hunt, and benchmark schemas; freeze the synthetic profile format. | Schema document and data-flow diagram. |
| 3 | Establish Keycloak RS256/JWKS validation and an Authorization Code + PKCE client profile; retain direct grant only for synthetic automation. Add key-id rotation cases and actor/resource identifiers. | Identity profile, PKCE negative cases, and invalid-token evidence. |
| 4 | Complete Envoy routes, OPA RBAC/ABAC/relationship policy, default deny, and object ownership scenarios. | Policy bundle with version and decision examples. |
| 5 | Integrate SPIRE agent/server and SVID rotation; maintain static mTLS baseline for comparison. | Workload identity profile and issuance/rotation evidence. |
| 6 | Integrate Vault Transit; record allowed/denied KMS operation outcomes and rotation behavior. | KMS profile and key lifecycle evidence. |
| 7 | Normalize app, gateway, workload, and cloud-audit events; validate redaction and SIEM lag measurement. | Event contract and source coverage matrix. |
| 8 | Complete and tune ten hunts; set thresholds using training data only. | Rule catalogue, hunt queries, and train-set report. |
| 9 | Run P0 synthetic and P1 local integration profiles; add a second trust domain or cluster. | Repeatable run manifests and cross-zone evidence. |
| 10 | Run cryptographic and gateway comparisons with warmup, repeated samples, CPU counters, and documented hardware conditions. | Raw measurements and benchmark summary. |
| 11 | Evaluate held-out attack scenarios, false positives, detection delay, resilience, and failure modes. | Confusion matrices, p99/lag analysis, limitations. |
| 12 | Finalize traceability, architecture/UI evidence, reproducibility guide, dissertation results, and viva/demo flow. | Reviewable report bundle and live demo script. |

The Compose scaffold covers a subset of Weeks 2–5 and 7–10. PKCE has positive and negative smoke evidence; SPIRE issuance, automatic serial rotation, and an initial static-versus-SPIRE profile comparison are recorded. Sender-constraint comparisons, repeated randomized runs, and the measured/reviewed dissertation exit artifacts remain future work.

## 6. Profiles, experiments, and measurements

### Profiles

| Profile | Purpose | Current state |
| --- | --- | --- |
| P0 — synthetic corpus | Exercise 10 hunts and SIEM UI without relying on external providers. | Seed and hunt scripts exist. |
| P1 — local integration | Keycloak JWT → Envoy → OPA → mTLS fixture; compare direct mTLS baseline. | Runtime-smoked with an allow and policy-deny request; benchmark scripts are available. |
| P2 — dynamic workload identity | SPIRE-issued short-lived SVIDs, rotation, second trust domain, and cloud-audit source. | Local one-domain profile has UID/path attestation, Envoy SDS serial rotation, verified requests to both fixtures, and one 60-sample exploratory gateway run. Add federation/cloud identity and repeated measurements. |
| P3 — sender-constrained OAuth | Compare DPoP and certificate-bound token verification at the resource gateway. | Planned; the current P1 bearer JWT is not a certificate-bound token. |

### Independent variables

- Sender constraint: bearer, DPoP, certificate-bound access token, or combined.
- Signature suite: RS256 baseline, ES256, EdDSA/Ed25519, and a post-quantum candidate where the library/toolchain supports the intended protocol safely.
- Policy model: role only, role + attributes, role + attributes + relationships.
- Workload identity: static local SPIFFE-formatted certificate versus SPIRE-issued short-lived SVID.
- Telemetry profile: no sink, local Vector/OpenSearch, and an additional normalized source.
- Failure state: normal, cache cold, OPA/KMS unavailable, rotated key, replay, clock skew, and telemetry backpressure.

### Measures and reporting rules

- **Latency:** wall-clock p50/p95/p99 and mean for isolated verification, policy evaluation, KMS, end-to-end request, and SIEM indexing. Record sample count, warmup, concurrency, connection reuse, and percentiles' estimator.
- **Cost:** process user/system CPU and memory; hardware cycles/instructions only where host counters are available and permissioned. Do not infer cycles from elapsed time.
- **Security outcomes:** unauthorized requests denied, replay prevented, unknown key rejected, token/certificate binding mismatch rejected, fail-closed behavior, and object-level checks.
- **Detection:** true/false positives and negatives, precision, recall, F1, false-positive rate, and event-time-to-detection. Report label source separately from hunt input fields.
- **SIEM:** event count, source coverage, duplicate/drop behavior, source-to-index lag, query time, and correlation completeness by `request_id`, `run_id`, and `scenario_id`.
- **Reproducibility:** source commit, image tags and digests, Node/runtime, OS/CPU, memory, policy hash, configuration hash, run ID, sample seed, and raw result files.

## 7. Hunt catalogue and traceability

The implemented seed is designed to exercise these ten independent query conditions:

| Rule | Observable condition | Related requirement/theme |
| --- | --- | --- |
| LAB-H01 | Replayed proof `jti` / replay state | DPoP replay resistance |
| LAB-H02 | Token confirmation binding mismatch | Sender-constrained token verification |
| LAB-H03 | Invalid signature, disallowed algorithm, or unknown key id | JWT validation and key rotation |
| LAB-H04 | Unapproved role/privilege change | Administrative change control |
| LAB-H05 | Repeated object-level authorization denials across distinct references | OWASP API1:2023 BOLA |
| LAB-H06 | Untrusted workload certificate/SPIFFE identity | Workload authentication |
| LAB-H07 | KMS operation denied or outside policy | Key custody and least privilege |
| LAB-H08 | Cloud role assumed outside the allowlist | Cloud identity and credential change |
| LAB-H09 | Broken event integrity or sequence gap | Evidence integrity and telemetry health |
| LAB-H10 | Burst of invalid token signatures | Authentication abuse and rate control |

These seed rules provide a starter catalog, not final detection coverage. For the final study, each rule needs a hypothesis, field provenance, threshold rationale, expected false-positive sources, ATT&CK/OWASP mapping when supportable, and held-out evaluation results.

### Threat mapping (OWASP API Security 2023, MITRE ATT&CK)

A mapping is listed only where the recorded fields support it: the hunt or test names the observable that
carries the evidence.

| Hunt / test | Observable evidence | OWASP API 2023 | ATT&CK (Enterprise, cloud) |
| --- | --- | --- | --- |
| LAB-H01, `proof.replay`, E2/E2-cert thefts | reused proof `jti`; token presented without its key or certificate | API2 Broken Authentication | T1528 Steal Application Access Token → T1550.001 Use Alternate Authentication Material: Application Access Token |
| LAB-H02, `proof.wrong_key` | `cnf` binding mismatch | API2 | T1550.001 |
| LAB-H03, token variants (`alg` none/HS256, unknown `kid`, bad signature) | `alg`, `kid`, `signature_status` | API2, API8 Security Misconfiguration | — (a forgery attempt; no technique is claimed) |
| LAB-H04 | `credential_change = role_escalation` | API5 Broken Function Level Authorization | T1098 Account Manipulation |
| LAB-H05, `policy.bola_*`, E8 | repeated object-level denials across distinct `object_ref_hash` | API1 Broken Object Level Authorization | — |
| `policy.function` | role refused for a write | API5 | — |
| LAB-H06, E5 | `mtls_peer_rejected`, unknown workload identity | API8 | — |
| LAB-H07, E6 | KMS operation denied by policy | API8 | — |
| LAB-H08 | role assumed outside the allowlist | — | T1078.004 Valid Accounts: Cloud Accounts; T1098.001 Additional Cloud Credentials when a credential is added |
| LAB-H09, E7 | chain mismatch or sequence gap | — | T1562.008 Impair Defenses: Disable or Modify Cloud Logs |
| LAB-H10, DDoS Shield, `guard` | burst of signature failures; 429 and blocks | API4 Unrestricted Resource Consumption | T1499 Endpoint Denial of Service |

The product's runtime rules (H1–H13, `worker/crypto/detect.js`) carry their mapping in the rule's `config`,
and every detection they raise copies it:

| Product rule | Observable in the gateway log | OWASP API 2023 | ATT&CK |
| --- | --- | --- | --- |
| H1 token with another key, H11 replayed proof, H2 bad proof | `dpop_key_mismatch`, `dpop_replayed`, `dpop_invalid:*` | API2 | T1550.001 |
| H4 ended session used again | `not_authorized:session_ended` from the database | API2 | T1550.001 |
| H3 normal account asks for an admin token | `admin_role_required:non_admin_token_request` | API5 | — |
| H5 token endpoint burst, H12 caller blocked | 429 on the token route; `auto_block_created` | API4 | T1499.003, T1499 |
| H13 forged or downgraded tokens | `admin_token_invalid:` algorithm, key id, signature, type | API2, API8 | — (no technique claimed) |
| H8 unknown routes | `crypto_route_not_found` | API9 | T1595.003 |
| H6 chain or batch mismatch, H10 logs disagree | recomputed chain, signed batch check, request ids missing on either side | — | T1562.008 |

The synthetic and generated corpora say these observables can be detected; they do not say how often the
techniques occur. ATT&CK ids should be checked against the current ATT&CK release when the report is written.

## 8. UI plan based on existing system patterns

Reuse patterns already present in the repository and carry the relevant behavior into the standalone CryptoTrust surface:

| Comparable screen/source | Existing pattern to retain | CryptoTrust application |
| --- | --- | --- |
| [`StatsPage.tsx`](../src/modules/stats/presentation/StatsPage.tsx) | Domain-owned metric cards and an accessible 7/30-day selector with `aria-pressed`. | Use shared time-window controls and metrics on Overview and Telemetry; keep SIEM-specific counts owned by the Crypto module. |
| [`ExpenseStatsPage.tsx`](../src/modules/expenses/presentation/ExpenseStatsPage.tsx) | Period selection, compact breakdowns, trends, and explicit empty states. | Show source/decision breakdowns and event percentiles; distinguish an empty time window from an unavailable SIEM. |
| [`FeedbackPage.tsx`](../src/modules/feedback/presentation/FeedbackPage.tsx) | Recipient gating, loading/error/retry states, accessible notices, and clear scope. | Gate the console by the admin feature, preserve pending/error states for Worker queries, and explain the active data source and local-lab scope. |
| [`crypto.module.ts`](../src/modules/crypto/crypto.module.ts), [`SignedInApp.tsx`](../src/app/SignedInApp.tsx), and [`AccountMenu.tsx`](../src/modules/identity/presentation/AccountMenu.tsx) | Feature-gated navigation, a standalone route, and return-to-app navigation. | Keep `/crypto` as a distinct CryptoTrust page while preserving the main app route and the route-level server authorization check. |
| [`AppShell.tsx`](../src/app/AppShell.tsx) and [`AccountMenu.tsx`](../src/modules/identity/presentation/AccountMenu.tsx) | The shared shell owns cross-feature navigation and the account popover. | Offer a visible CryptoTrust switch in both places for accounts with the server-granted `crypto_admin` capability, and preserve the return path. |
| [`CryptoConsole.tsx`](../src/modules/crypto/presentation/CryptoConsole.tsx) | Existing Card, Button, Badge, Table, Metric, color tokens, responsive sidebar, and horizontally scrollable mobile tabs. | Build research SIEM and benchmark screens inside the established CryptoTrust visual system instead of adding a second component language. |

### Screen behavior and acceptance criteria

| Screen | User task and current behavior | Acceptance condition for the graduate demo |
| --- | --- | --- |
| Overview | Check CryptoTrust controls and local SIEM connectivity; current UI shows event/allow/deny/latency metrics and a distinct unavailable state. | A failed SIEM query never appears as zero events; show the selected window, `generated_at`, and source status. |
| Attack data | Train the local CPU CTGAN profile, choose a mix or attack condition, and inspect distribution, loss, class-conditional marginal and pairwise holdout distances, TSTR/TRTR task utility, constraint checks, index arrival, and hunt coverage. | Show seed/profile/epoch provenance; separate selected class counts from within-class fidelity; expose per-class recall and the excluded label/outcome predictors; refuse invalid scenario rows before indexing; state that hosted product has no public generator/SIEM connection. |
| Access | Inspect role, scope, DPoP session, and revoke state. | Revoke requires a confirmation; a revoked or expired session is visibly distinct and cannot keep querying. |
| Telemetry | Filter by period, source, decision, and exact request ID; use cursor pagination. | Changing any filter resets the cursor; long identifiers are truncated visually but copyable only if explicitly designed; no token, body, or raw object reference is rendered. |
| Detections | Review CryptoTrust operational detections and Topic 09 lab hunts. | Keep the two data sources visibly separate; show rule ID, severity, status, count, time, run/profile provenance, and the limits of synthetic evidence. |
| Benchmarks | Compare CryptoTrust primitive runs with Topic 09 gateway profile records. | Keep these result families separate; show sample count, warmup, profile/mode, percentile method, and null hardware counters as unavailable rather than zero. |
| Lab / Evidence | Review local test runs, traceability, and artifacts. | Preserve run IDs and requirement links; label generated fixtures; make absent evidence explicit and do not imply a production deployment. |

Shared interaction requirements: section links stay horizontally scrollable with selected state on phones and form a Monitor / Control / Research sidebar on wide screens. Controls remain keyboard-operable with visible focus and at least 44 px touch targets where practical. Tables may scroll horizontally. Use an Apply action for exact correlation input and avoid issuing a request for every keystroke. Preserve loading, empty, error, retry, and stale-cursor states. Never display raw tokens, secret values, request bodies, or full sensitive object identifiers.

The implementation provides the separate role-gated page, entry points in the app header and account menu, SIEM status, event query, lab hunt filters, gateway profile table, and a local CTGAN dataset studio with marginal/pairwise fidelity and TSTR/TRTR charts. Before the dissertation demo, manually review keyboard access, screen-reader labels, dark mode, 320–390 px width, long IDs, empty indexes, delayed indexing, stale cursors, revoked sessions, and Worker/SIEM failure states.

## 9. References and comparable systems

| Reference | Use in this topic |
| --- | --- |
| [RFC 9846 — TLS 1.3](https://www.rfc-editor.org/rfc/rfc9846) | Current TLS 1.3 specification; RFC 8446 is the earlier version it obsoletes. |
| [RFC 9449 — DPoP](https://www.rfc-editor.org/rfc/rfc9449) | Per-request proof, token key binding, `ath`, `htu`/`htm`, and replay considerations. |
| [RFC 8705 — OAuth mTLS and certificate-bound tokens](https://www.rfc-editor.org/rfc/rfc8705) | Distinguish upstream workload mTLS from OAuth certificate-bound access-token semantics. |
| [RFC 9700 — OAuth 2.0 Security BCP](https://www.rfc-editor.org/rfc/rfc9700) | Authorization-server and OAuth deployment choices. |
| [OpenID Connect Core 1.0](https://openid.net/specs/openid-connect-core-1_0.html) and [RFC 7519 — JWT](https://www.rfc-editor.org/rfc/rfc7519) | Define the user authentication/token context and distinguish ID tokens from API access tokens. |
| [RFC 8725 — JWT BCP](https://www.rfc-editor.org/rfc/rfc8725) | Algorithm allowlists, claim validation, key selection, and token confusion risks. |
| [RFC 8707 — Resource Indicators](https://www.rfc-editor.org/rfc/rfc8707) and [RFC 7523 — JWT client authentication](https://www.rfc-editor.org/rfc/rfc7523) | Resource audience selection and a possible asymmetric machine-client profile. |
| [RFC 9421 — HTTP Message Signatures](https://www.rfc-editor.org/rfc/rfc9421) and [RFC 9530 — Digest Fields](https://www.rfc-editor.org/rfc/rfc9530) | Optional signed-request/body-integrity extension after the core comparison is reproducible. |
| [OPA-Envoy integration](https://www.openpolicyagent.org/docs/envoy) and [standalone Envoy tutorial](https://www.openpolicyagent.org/docs/envoy/tutorial-standalone-envoy) | PDP/PEP boundary and policy context; compare the current small HTTP bridge with the native OPA-Envoy gRPC integration. |
| [OPA deployment and security guidance](https://www.openpolicyagent.org/docs/deploy) | Policy bundle delivery, deployment boundaries, and controls for a shared PDP. |
| [SPIFFE concepts](https://spiffe.io/docs/latest/spiffe-about/spiffe-concepts/) and [SPIRE concepts](https://spiffe.io/docs/latest/spire-about/spire-concepts/) | Workload IDs, SVID issuance, attestation, and rotation; the local static certificate profile is only a baseline. |
| [SPIFFE X.509-SVID specification](https://spiffe.io/docs/latest/spiffe-specs/x509-svid/) | Required identity format and validation profile when moving from static certificates to SPIRE. |
| [OWASP API Security Top 10](https://owasp.org/www-project-api-security/) | BOLA, broken authentication, function-level authorization, and resource abuse scenarios. |
| [MITRE ATT&CK](https://attack.mitre.org/) | Map observable scenarios to techniques only when the telemetry and threat behavior support the mapping. |
| [NIST PQC standardization](https://csrc.nist.gov/projects/post-quantum-cryptography/post-quantum-cryptography-standardization) | Select candidate algorithms for an explicitly labeled exploratory profile; do not imply PQC support in the current gateway. |
| [Keycloak container and realm import docs](https://www.keycloak.org/server/containers) | Reproducible identity fixture setup and local realm import. |
| [Vector HTTP source](https://vector.dev/docs/reference/configuration/sources/http_server/) and [Elasticsearch/OpenSearch sink](https://vector.dev/docs/reference/configuration/sinks/elasticsearch/) | Local event intake, normalization, retries, and OpenSearch compatibility. |
| [Envoy external authorization filter](https://www.envoyproxy.io/docs/envoy/latest/configuration/http/http_filters/ext_authz_filter) | Fail-closed gateway authorization and request-context handling. |
| [RFC 5425 — Syslog over TLS](https://www.rfc-editor.org/rfc/rfc5425) and [RFC 5848 — Signed Syslog Messages](https://www.rfc-editor.org/rfc/rfc5848) | Optional transport-authentication and signed-event comparison for the telemetry-integrity experiment. |
| [LANL multi-source security events](https://csr.lanl.gov/data/cyber1/) and [OTRF Security-Datasets](https://github.com/OTRF/Security-Datasets) | Supplemental detection-method references; document their schema and label mismatch before considering any external data. |

## 10. Risks, limits, and decision gates

- **Token binding distinction:** mTLS from Envoy to a fixture does not make the human's OAuth access token certificate-bound. P3 must implement and validate the `cnf` certificate thumbprint explicitly.
- **Static local PKI:** the default generated certificate remains a useful baseline. The SPIRE profile demonstrates local attestation, short-lived SVID delivery, and Envoy SDS serial rotation, but neither profile demonstrates federation or production trust-domain lifecycle.
- **Synthetic truth labels:** seed labels are evaluation metadata. They cannot be treated as organic attack prevalence or as proof of real-world detection quality.
- **Cycles:** `hardware_cycles` and `hardware_instructions` remain null until collected on a host with working performance counters. Cloud/container virtualization may make these counters unavailable or incomparable.
- **SIEM semantics:** event ingest acceptance and indexed visibility differ. Measure both and include a bounded polling rule; do not call an accepted Vector response an indexed event.
- **Production separation:** Docker services and synthetic data remain local and use lab-only credentials. The product deploy publishes the role-gated dashboard and Worker code only; it did not run database migrations or configure production SIEM/GAN upstreams.
- **Version upkeep:** image tags are pinned in the local scaffold for repeatability. Review current vendor security updates and record immutable digests before any public or shared deployment.

The local Docker → Vector → OpenSearch → DPoP Worker → dataset studio path passes with a 100-row CTGAN run, 10 hunts, 25 loss epochs, and indexed dataset metadata visible as soon as the job completes. Header and account-menu workspace switching pass browser tests. SPIRE now issues and rotates Envoy's SVID; both workload fixtures verified it over mTLS. One exploratory 60-sample run per static/P2 profile is recorded, while repeated statistical comparisons remain. Other research gates include sender-constraint comparison, multi-seed robustness, a second trust domain, an external held-out corpus, and final evidence review.
