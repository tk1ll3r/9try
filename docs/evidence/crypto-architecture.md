# CryptoTrust Gateway architecture

Topic 09 adds a second, administrator-only plane to Gnouht Together. The existing
user plane keeps its routes, tables, policies, and Worker paths. The new plane is
reachable at `/crypto` and `/crypto/api/*`, and it is backed by its own role,
sessions, token, audit chain, detections, and evaluation tables.

## 1. Deployment shape

The role-gated workspace and Worker are deployed at `https://9try.gnouht.space/`.
The product bundle includes `/crypto`, but no production SIEM or GAN upstream is
configured; Docker OpenSearch and generated data stay in the isolated local lab.
The 2026-10-23 product deployment changed Worker/assets only and did not run
database migrations.

```
Browser (Vite dev: http://127.0.0.1:5173)
  │  same-origin fetch /crypto/api/*
  ▼
Cloudflare Worker (wrangler dev: http://127.0.0.1:8787)
  │  DPoP proof + five-minute admin token + Supabase JWT
  ▼
Supabase Auth ── JWT / JWKS
Supabase Postgres ── security-definer RPCs, RLS, append-only event chain
Supabase Realtime ── existing app only, not the admin evidence plane
```

In local development Vite proxies only `/crypto/api` to `wrangler dev`. The
browser origin stays `http://127.0.0.1:5173`, so the DPoP `htu` value is stable.
Wrangler still presents its configured route host internally; the local
`CRYPTO_HTU_ORIGIN` list accepts both `127.0.0.1:5173` and `127.0.0.1:8787`.
This is a local-only workaround. It is not part of the production configuration.

## 2. Enforcement steps (the gateway as PEP)

Every request to `/crypto/api/*` walks the same named steps in `worker/crypto/pep.js`, cheapest first. A
refusal stops the request at its step; the answer carries the trace in `X-Decision-Trace` and the step
times in `Server-Timing`, and never a token or secret.

| # | Step | What is checked | Code |
| --- | --- | --- | --- |
| 1 | guard | The caller's address (hashed) is not blocked and is within its per-address budget. Runs before any signature check, so a flood of forged tokens costs a counter, not a verification (threat T10). | `guard.js` `admit` |
| 2 | token | Gateway token: `typ` `at+jwt`; the algorithm allowed for the token's `kid` (the key record decides, never the header — RFC 8725); signature, issuer, audience, expiry. The Supabase session of the same person is verified as well and must name the same subject. | `tokens.js` |
| 3 | proof | DPoP (RFC 9449): `typ`, ES256 key in the header, signature, age, `htm`, `htu`, `ath`, `cnf.jkt` of the token, `jti` not seen before. | `dpop.js`, `guard.js` replay memory |
| 4 | quota | Budget of the signed-in principal per plane. | `guard.js` `quota` |
| 5 | policy | `policy.js`: deny by default; role, attribute (zone) and relationship (owner/shared) rules; each decision carries `policy_id`, `policy_version`, reason. | `policy.js` |
| 6 | backend | The handler. For the admin plane the database checks the role, scope and live session again (`private.assert_crypto_admin`) in every RPC; for the sandbox the resource checks ownership itself, whatever the gateway decided. | `routes/*.js`, migrations |

Planes (`pep.js`): `public` (only the guard: the JWKS), `mint` (Supabase sign-in + first proof → bound
gateway token), `admin` (the console and account administration), `sandbox` (invented items for the
experiments: profile `p0` accepts the token as a bearer token, `p1` demands the proof).

Failed token or proof checks count against the caller; above the `strike` limit the address is blocked for
60 s, doubling per repeat up to 15 min. Blocks, limits and lifting a block are in the console (Guard); a
lift is written to the hash chain before it takes effect. Counters are spread over eight Durable Object
instances by a hash of the key.

Keys (`tokens.js`, key store in the `CryptoGuard` Durable Object): the configured ES256 key, plus keys made
by rotation (ES256 or EdDSA). Rotation makes a new key active and keeps the previous one verifying for the
token lifetime plus a minute; `/crypto/api/.well-known/jwks.json` publishes the public halves. A key in its
overlap can be retired at once when it may be compromised (`POST /crypto/api/keys/:kid/retire`); its tokens
then fail with `unknown_kid`, and the key that signs cannot be retired before a rotation. After a rotation or
a retirement the public halves and states are mirrored to `crypto_keys`, so the history outlives the store.

**No path around the gateway (attestation).** The database functions are reachable through PostgREST by any
signed-in account; without more, an admin's Supabase token and a session id (it is in the gateway token)
would be enough to call them directly, skipping guard, DPoP, quota and policy. With attestation on, every
RPC the Worker makes carries `X-Crypto-Gateway: v1.<unix seconds>.<HMAC-SHA256(secret, "v1.<seconds>.<account
id>.<function>")>`, and `private.assert_crypto_admin` refuses a call whose header is missing, older than 60 s,
or made for another account or function (`request.path`). The secret is a Worker secret and a row in
`private.crypto_settings` set by the service role (`crypto_set_gateway_secret`); while it is not set nothing
changes, and the Overview says so. The same RPC carries `X-Crypto-Request-Id`, which joins chained events
to the gateway's edge log.

The browser keeps a non-exportable P-256 key per page load (`DpopSession`), renews the token before the
five-minute boundary, and retries once after a `401` if the Supabase session was refreshed. A copied
token without the private key fails step 3. Revoking a session sets `revoked_at`; the next request fails in
the database at `crypto_touch_session`.

Admin roles are granted only in the database: by the owner in SQL, or by another admin through account
administration (§2a). An account without the role gets no CryptoTrust surface at all: `/crypto` leads to
the home page, the navigation has no entry, the gateway refuses its token request, and every RPC refuses it.

## 2a. Account administration

The admin role (`crypto_admin`) is the CryptoTrust role: whoever holds it opens `/crypto` and manages every
account in Control → Accounts. Reading goes through `crypto_accounts` (list, search, filters) and
`crypto_account` (one account; opening it is itself logged). Every change goes through one function,
`crypto_account_action` (migration 0088), behind the gateway's admin plane:

| Area | Actions |
| --- | --- |
| Profile | edit display name, username, bio; remove the picture |
| Permissions | grant or remove Admin and Security auditor; turn features on or off |
| Friends | make two accounts friends, end a friendship or request, remove a relationship label, remove a block |
| Content | delete a post, a comment, a 24-hour photo |
| Sign-in | end every session; suspend for 1 h – 30 days or until lifted; lift a suspension |

Each change requires a reason (3–300 characters) and is appended to the hash chain with its before and
after values. Guards: an admin cannot remove their own admin role, the last admin cannot be removed, and an
admin account cannot be suspended before its role is removed. The gateway checks the action name, its
fields and the reason before the database is called (`routes/accounts.js`).

Suspension sets `auth.users.banned_until` and deletes the account's `auth.sessions`, so sign-in and
token refresh stop at once; an access token already issued stays valid until it expires (at most an hour).
A deleted post's photo becomes unreadable (the storage policy needs the post row) but its file stays in the
bucket.

## 3. Data model

All crypto tables have RLS enabled and no direct `SELECT`, `INSERT`, `UPDATE`,
or `DELETE` grant to `anon` or `authenticated`. The dashboard reads through
`public.crypto_*` security-definer RPCs. The Worker is the only browser-facing
caller; service-role scripts write local evaluation data.

| Area | Tables |
| --- | --- |
| Role and sessions | `admin_roles`, `crypto_admin_sessions` |
| Security log | `crypto_security_events`, `crypto_keys`, `crypto_audit_batches` |
| Detection | `crypto_detection_rules`, `crypto_detections` |
| Evaluation | `crypto_requirements`, `crypto_test_runs`, `crypto_test_results`, `crypto_scenarios` |
| Benchmarks and evidence | `crypto_benchmarks`, `crypto_evidence` |

The dashboard RPCs are:

```
crypto_overview, crypto_telemetry, crypto_access, crypto_detections,
crypto_ack_detection, crypto_lab, crypto_benchmarks, crypto_traceability,
crypto_audit, crypto_evidence, crypto_verify_chain
```

`crypto_log_event`, `crypto_register_session`, `crypto_touch_session`,
`crypto_list_sessions`, and `crypto_revoke_session` support the session and
audit lifecycle. `crypto_ingest_events` is executable by `service_role` only.

Migration 0090 adds the response and integrity functions (all behind `assert_crypto_admin`):

```
crypto_sweep_input, crypto_record_detections, crypto_close_detections,
crypto_set_detection_rule, crypto_audit_pending, crypto_record_batch,
crypto_audit_batch, crypto_mark_batch, crypto_register_keys,
crypto_revoke_other_sessions, crypto_record_evidence
```

and `crypto_set_gateway_secret`, executable by `service_role` only.

## 4. Security event chain

Each event is hashed as:

```
event_hash = SHA-256(prev_hash || canonical_event_payload)
```

`private.crypto_event_payload` builds one canonical JSON object. The append
function takes a transaction-scoped advisory lock, reads the chain head, writes
the event, and advances `private.crypto_event_chain` in the same transaction.
The verifier walks the rows in id order and recomputes every hash. It reports
`ok`, `checked`, `first_bad_event_id`, `computed_head`, `stored_head`, and
`head_event_id`. Changing a stored field makes `crypto_verify_chain` return
`ok = false`.

The table is append-only at the application boundary: clients cannot update or
delete it, and only security-definer functions append. A database owner or
service role could still modify rows, but the chain check detects a change to
one row. It does not detect a rewrite: whoever can write the table can
recompute every hash after an edit (experiment E7 shows it). Two layers close
that gap.

**Signed batches (`worker/crypto/audit.js`, migration 0090).** Sealing takes
the `event_hash` of every event after the last sealed batch (up to 5000 per
batch), computes their Merkle root as in RFC 6962 §2.1 (leaf `0x00‖hash`, node
`0x01‖left‖right`), and signs `{iss, sub: audit-batch, from, to, n, root, head,
iat}` as a JWT of type `crypto-audit-batch+jwt`. The signing key is the *audit
key*: separate from the token keys, generated in the gateway's key store
(Durable Object), never sent to the database. Its public half is kept for good
and published at `/crypto/api/.well-known/audit-keys.json`.
`crypto_record_batch` refuses a batch that leaves a gap, overlaps a sealed one,
or whose head is not the stored event. Checking a batch
(`POST /crypto/api/audit/batches/:id/verify`) recomputes the root from the
hashes stored now and verifies the signature with the key store's public key —
not with a key read from the database, which an attacker who rewrote the table
could also have replaced. Four checks: signature, range, root, head. A failure
raises detection H6 and is written to the chain. The detection sweep seals by
itself once 200 events wait or the oldest has waited an hour; the evidence
bundle seals before it is built.

**Request ids.** `append_crypto_event` takes the gateway's request id from the
`X-Crypto-Request-Id` header of the RPC call and hashes it with the event, so
each chained event can be joined to the gateway's edge log (rule H10).

## 5. SIEM and detection plane

The Worker writes request metadata to the `CryptoTelemetry` Durable Object and
to the database when the database path is used. The access and telemetry views
show both sources separately, because the Durable Object counter is operational
telemetry and the database rows are the evidence chain.

**Runtime detection (`worker/crypto/detect.js`, migration 0090).** A sweep reads
the last 24 hours of the edge log and the chained admin events of the same
window, evaluates the rules, and records what fired once per fingerprint
(`rule | group | window start`, windows aligned to the epoch so the fingerprint
does not move between sweeps). When a recorded burst grows within its window,
its evidence (count, last seen, request ids) is updated instead of adding a
second detection. The console sweeps when it opens and every minute while it is
open; an operator can sweep on demand. Each detection carries what is needed to
act: the guard key of the caller (Block caller), request ids (opened in
Telemetry), the reasons, and the rule's ATT&CK/OWASP mapping.

| Rule | Signal | Default threshold | Maps to |
| --- | --- | --- | --- |
| H1 | `dpop_key_mismatch` | 1 per actor / 5 min | T1550.001 · API2 |
| H2 | `dpop_required`, `dpop_invalid:*` except clock skew | 3 per address / 5 min | T1550.001 · API2 |
| H3 | `admin_role_required:non_admin_token_request` | 1 per actor / 1 h | API5 |
| H4 | `not_authorized:session_ended` | 1 per actor / 1 h | T1550.001 · API2 |
| H5 | 429 on `/crypto/api/token` | 1 per address / 5 min | T1499.003 · API4 |
| H6 | chain recomputation fails, or a signed batch no longer matches | 1 | T1562.008 |
| H7 | `dpop_invalid:stale`, `dpop_invalid:issued_in_future` | 3 per address / 5 min | — |
| H8 | `crypto_route_not_found` | 5 per address / 5 min | T1595.003 · API9 |
| H9 | allowed request slower than 1500 ms | 3 per route / 15 min | — |
| H10 | a gateway write without its chained event, or a chained admin event without a gateway request | 1 per hour | T1562.008 |
| H11 | `dpop_replayed` | 1 per actor / 5 min | T1550.001 · API2 |
| H12 | `auto_block_created` | 1 per address / 5 min | T1499 · API4 |
| H13 | `admin_token_invalid:` alg not allowed, alg/key mismatch, unknown kid, bad signature, wrong type, malformed | 3 per address / 5 min | API2, API8 |
| H14 | `approval_self_approved` — sole active `crypto_admin` self-approved a dual-control request after 30 min | 1 per approval | T1078 · API5:2023 |

Thresholds and windows live in the rule's `config` in the database and can be
changed there; a rule can be switched off from the console (recorded). Closing
a detection needs a written resolution (3–300 characters), kept with it and in
the chain. Acknowledging, closing, switching a rule and blocking from a
detection are `operate` actions.

The local integration check (`scripts/crypto-gateway-check.mjs`) misuses the
gateway on purpose and then requires one sweep to match H1, H3, H4, H5, H11, H12
and H13 and a second sweep to record none of them again.

### Separate research SIEM path

The Topic 09 Compose lab under `labs/topic09/` is a separate data plane. Keycloak issues disposable local tokens; Envoy calls an authorization bridge, which validates the JWT and asks OPA for a decision; Envoy then reaches the two workload fixtures over mTLS. Vector normalizes and forwards sanitized events to the loopback-only OpenSearch service. Vault runs only in development mode for the Transit exercise.

The CryptoTrust Worker exposes five read-only SIEM routes: `/crypto/api/siem/summary`, `/crypto/api/siem/events`, `/crypto/api/siem/detections`, `/crypto/api/siem/benchmarks`, and `/crypto/api/siem/datasets`. The DPoP-protected `/crypto/api/siem/generate` and job-status routes proxy only to the configured local GAN service. These use the same admin token, DPoP proof, live session touch, and database admin authorization as the existing console. Queries use four fixed indexes, a 30-day maximum window, a 100-document maximum page, allowlisted request filters and response fields, no-store responses, and opaque `search_after` cursors. The browser cannot choose an OpenSearch URL, index, or query body.

For the local Worker, set `CRYPTO_SIEM_URL=http://127.0.0.1:9200` in the existing `.dev.vars`. HTTP without an API key is accepted only for localhost/loopback hosts. A non-local endpoint must use HTTPS and `CRYPTO_SIEM_API_KEY`, stored as a Worker secret. SIEM data remains separate from `crypto_security_events` and its hash chain; an unavailable SIEM is rendered as unavailable, not as an empty result.

The default lab profile uses a static workload certificate with a SPIFFE URI SAN, generated by `labs/topic09/scripts/init-certs.sh`: a local mTLS baseline. The optional SPIRE profile (`compose.spire.yaml`) attests Envoy by UID and executable path and rotates its short-lived X.509-SVID (`spiffe://topic09.local/ns/research/sa/envoy-gateway`, 120 s TTL) through SDS; it covers one trust domain, and the fixtures' server certificates stay static (E5, `topic09-spire-svid.json`). Certificate-bound OAuth tokens (RFC 8705 `cnf.x5t#S256`) and the DPoP-versus-certificate comparison are measured in E2-cert on a purpose-built TLS 1.3 resource server, not on the Envoy path. The GAN uses only deterministic simulated events, has no public product endpoint, and does not claim real-attack fidelity or privacy protection.

## 6. Evaluation map

Requirements: the gateway's SR-01 … SR-12 and CR-01 … CR-03 (migration 0065), the brief's T9-SR-01 …
T9-SR-12 (0087), T9-SR-13 for account administration (0088), and T9-SR-14 signed batches, T9-SR-15 no
path around the gateway, T9-SR-16 runtime detection and response (0090). A recorded run sets the status of every
requirement it tested: pass when all its checks passed, fail otherwise.

**Unified `/admin` through the CryptoTrust Gateway + Two-Person Approval (0127–0129, 2026-12-03).** Every `/admin/*`
and `/tournaments/admin` operational RPC and the `admin-delete-account` proxy now passes through the 6-stage CryptoTrust
Gateway (`/crypto/api/app-admin/*`) with a DPoP-bound token, v2 session-bound HMAC DB attestation (`private.assert_app_admin`),
and hash-chained audit events (`policy_version = 'app-admin-v1' | 'app-admin-v2'`). Migration `0129` adds:
- **Admin action review (`crypto_admin_reviews`)**: `crypto_admin` operators review `/admin` operations in `/crypto/review`
  with strict transitions (`unreviewed → ok | suspicious`, `suspicious → resolved`) logged as `admin_events_reviewed`.
- **Two-person approval (`crypto_approvals`)**: DB triggers on `public.admin_roles` (`crypto_admin`) and `public.feature_grants`
  (`app_admin`), `admin_prepare_account_deletion`, and the Worker's early overlap key retirement handler require a single-use,
  non-expired (`24h` pending / `1h` execute) approval from a second `crypto_admin`. When only one active `crypto_admin` exists,
  self-approval unlocks after a 30-minute waiting period and automatically raises detection **H14** (`approval_self_approved`).

Experiments (each recorded as a run: settings, raw samples, checks, percentiles):

| Id | Runs in | What it shows |
| --- | --- | --- |
| E1 | console | WebCrypto verify/sign of HS256, ES256, EdDSA, RS256 in the browser |
| E1-cycles | lab | the same in Node's OpenSSL; cycles and instructions when `perf` is permitted |
| E2 | console | bearer (p0) against DPoP (p1) at the sandbox: stolen token and replay |
| E2-cert | lab | bearer, DPoP, certificate-bound (RFC 8705), both — four theft attempts each, 10,200 requests per mode |
| E3 | lab | in-process decision against OPA over HTTP; fail-closed when the PDP is down or late |
| E4 | lab | RFC 9421 + RFC 9530 checked against the RFC vectors; cost by body size; 12 tampering cases |
| E5 | lab | workload identities over mTLS, a SPIRE SVID until it expires, handshake against reuse |
| E6 | lab | software keys against Vault Transit: latency, least privilege, no export, rotation |
| E7 | lab | sequence, hash chain, keyed chain, signed batches against seven log tamperings |
| E8 | console | gateway decision against backend object check, three policy modes |
| E9 | console | key rotation with overlap |
| E10 | console | latency at 1, 5, 25 connections |
| E11 | lab | stopping each dependency of the lab path: refused or served, time to recover |
| E12 | lab | the ten hunts' precision, recall and F1 on development and held-out corpora |
| F6 | console | replayed proof and forged tokens raise H11 and H13 once; the log is sealed and the batch verifies |
| security-suite | console | the 24 request variants of the Request Studio |
| load | console | a bounded flood against the sandbox (DDoS Shield) |

Lab runs: `npm run lab:topic09:experiment -- <id>|all [--reps=30]`; the report is
[`topic09-lab-results.md`](topic09-lab-results.md) (`npm run lab:topic09:report`). The console's
Experiments section runs the console experiments, lists every run, exports CSV/JSON, and builds the
evidence bundle (runs, traceability matrix, the brief's checklist).

Other reproducible checks: `scripts/crypto-gateway-check.mjs` (35 end-to-end gateway checks against
`wrangler dev` and the local database, attestation included when `CRYPTO_DB_GATEWAY_SECRET` is set),
`worker/crypto/*.test.js` (gateway, guard, policy, accounts, detection rules, Merkle root against the
Certificate Transparency vectors), `src/modules/crypto/crypto.test.ts`, and the pgTAP files
`crypto_trust`, `crypto_runs`, `crypto_accounts`, `crypto_operations`.

## 6a. Data flows F0–F6 of the brief

| Flow | Path here | Protection | Evidence |
| --- | --- | --- | --- |
| F0 key and trust provisioning | Worker secret and key store → gateway; lab CA and SPIRE → workloads; Vault Transit keys | key id with a bound algorithm, rotation with overlap, published JWKS without private parts; short-lived SVIDs; non-exportable Transit keys | E9, E6, E5, gateway check `keys.rotation_overlap` |
| F1 interactive login | browser ↔ Supabase Auth (product); browser ↔ Keycloak (lab) | TLS; Authorization Code + PKCE S256 in the lab, state and nonce checked | PKCE |
| F2 north–south call | browser → Worker gateway → Supabase RPC; client → Envoy → workload (lab) | TLS 1.3 at the Cloudflare edge (product; the lab Envoy listener is plain HTTP until P4), guard, ES256/EdDSA token with `cnf.jkt`, DPoP per request, quota, policy, database role check | security-suite, E2, E2-cert, load |
| F3 service to service | Envoy → service-a/b (lab) | mTLS with the gateway's SPIFFE id from the lab CA or a SPIRE SVID | E5 |
| F4 policy decision | gateway → `policy.js` (in process); authorization bridge → OPA (lab) | deny by default, versioned decision with a reason; refusal when the PDP is down or late | E3, E8, E11 |
| F5 telemetry | gateway → edge log (Durable Object) and Postgres hash chain; lab producers → Vector → OpenSearch | identifiers and hashes only; append-only chain with a verifier; batches signed by the gateway's audit key; request ids join the two logs | Audit → Seal/Verify, F6, E7, E12, gateway check `audit.*`, `correlation.request_id` |
| F6 response | detection sweep → console → block/unblock, close with a note, rule switch (H1–H14), revoke one or every other session, rotate or dual-control early key retire, two-person approvals & admin trail review | admin role + bound live session; DB-enforced two-person approval for `crypto_admin`/`app_admin` grants, account deletion, and early overlap key retirement; solo 30-min break-glass raises H14 | F6, gateway check `detect.*`, `keys.retire_now`, `sessions.revoke_others`, `guard.*`, `crypto_operations.test.sql`, `soc_review_approvals.test.sql` |

Trust boundaries crossed: public internet → Cloudflare edge (F2); Worker → Supabase (F2, F4 in the database,
F5); gateway → backend object check (F2); Envoy → workloads (F3); producers → SIEM (F5); console → response
actions (F6). In the lab, loopback → Docker internal networks through the port bridge.

## 7. Trust boundaries and limitations

| Risk | Control | Residual limitation |
| --- | --- | --- |
| Stolen Supabase JWT | Admin role, Worker token, DPoP key, live session | Password-only sign-in locally. Production adds Cloudflare Access MFA. |
| Stolen admin token | Five-minute expiry and `cnf.jkt` binding | A stolen browser with the private key is a compromised device, not a token replay. |
| Replayed proof | Unique `jti`, short `iat` window, Durable Object replay cache | Cache state is local to the Worker deployment. |
| Normal account probing | UI gate, Worker role check, database role check | The role check is the authority; UI hiding is not. |
| Revoked device | `crypto_admin_sessions` plus per-request touch | Worker tokens already issued remain bytes until the next protected request. |
| Tampered audit row | Hash chain and verifier; batches signed by a key outside the database; H6 | Events after the last sealed batch are protected by the chain only until the next seal (at most 200 events or one hour while a console is open). |
| Call around the gateway | Gateway attestation: HMAC over account, function and time, checked in `assert_crypto_admin`; H10 compares the two logs | Off until the owner sets the secret in both places. A copied header works for one account and one function for 60 s. |
| Misuse nobody notices | Rules H1–H13 swept every minute while a console is open | No scheduled sweep without a console (it would need a service credential in the Worker); the edge log keeps 7 days / 5000 rows, so the next sweep catches up within that. |
| Origin confusion | Allowlist, same-origin proxy, DPoP `htu` | Local Wrangler rewrites the route host; local env accepts both origins. |
| Flood of forged tokens | Per-address budget and automatic block before any signature check (guard step) | Counted per address hash; many addresses (a botnet) need the Cloudflare edge in front. |
| Token endpoint burst | Per-subject rate limit in a Durable Object | Distributed local Workers would not share the cache. |
| Admin misuse of account administration | Admin role + live bound session, reason, chained before/after record, self-lockout guards | An admin can still make any listed change; the record makes it visible, not impossible. |
| Local MFA gap | Config and probe evidence | Local Supabase Auth disables TOTP despite the config; see the MFA document. |
| Signed request body | RFC 9421 + RFC 9530 implemented and measured in the lab (E4) | Not enforced on the product Worker: the admin plane runs over one TLS hop with DPoP. |

The local plane does not use production secrets, does not deploy, and does not
call a remote Supabase project. `.dev.vars` is excluded from git. The Worker
signing key and the seeded evaluation data are local test material.

## 8. Production checklist

1. Apply migrations `0064` to `0068`, `0087`, `0088` and `0090` to the production database
   with a reviewed migration run, before deploying the Worker that calls them.
2. Set Worker secrets: `SUPABASE_URL`, `SUPABASE_JWKS_URL`,
   `CRYPTO_ADMIN_PRIVATE_JWK`, `CRYPTO_ADMIN_KID`, and the production
   `CRYPTO_ALLOWED_ORIGINS`. Never commit the JWK.
3. Confirm the Worker route and Durable Object migration are deployed together.
3a. Optional, recommended: turn on gateway attestation — `CRYPTO_DB_GATEWAY_SECRET` as a Worker
   secret first, deploy, then `select public.crypto_set_gateway_secret('<same value>')` as the
   service role. Access → Gateway attestation turns green.
4. Put Cloudflare Access in front of `/crypto` and `/crypto/api/*` with an
   allow policy for the administrator and an MFA requirement. Do not change the
   separate `mcp.gnouht.space` DNS, tunnel, or Access policy.
5. Enroll the administrator in the production MFA path. Run the acceptance
   checks in `docs/evidence/crypto-mfa-cloudflare-access.md`.
6. Verify the deployed audit chain, one revoked session, one normal-account
   denial, and one token burst. Keep the evidence links in the dashboard.

## Errata (2026-12-05)

Recorded by the independent review (`topic09-independent-review.md`); numbers elsewhere must be cited from the generated `topic09-lab-results.md` with their run id.

- Attestation of the Worker → database path is **off unless `crypto_set_gateway_secret` has been run**: `crypto_gateway_attested()` returns true when no secret is set (migration 0127). `platform-g-before-after-live.json` describes a run with the secret set; it is not proof that production enforces it.
- Lab run files record commit `d358a5f`, which predates the experiment code (first committed in `96193b0`); their provenance is the working tree of that day, not that commit.
- The latest recorded PKCE run (2026-11-19) failed 0/4 because the script's error was swallowed; the passing run is 2026-11-14.
- The presentation slides give SPIFFE ID `spiffe://9try.internal/...` and a 60-minute rotation; the lab uses `spiffe://topic09.local/ns/research/sa/envoy-gateway` with a 120 s TTL. Slide 3 credits the JWT negatives to E1; they are in E11.
- E12's held-out recall of 1.0 is built in: `apply_scenario_projection` (`labs/topic09/gan/server.py`) writes the fields the hunts query. Treat E12 as a pipeline check, not a detection result.
- Latency figures in `topic09-research-plan.md` §0 come from the 2026-11-14 runs; the generated results file shows the 2026-11-19 runs. They differ by more than either run's confidence interval.
