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

## 2. Access chain

Every dashboard data request, after the token mint, passes six checks. A failure stops the request at that
step; the later checks do not run.

| Step | Check | Where |
| --- | --- | --- |
| 1 | A valid Supabase access token identifies the user. | Worker verifies the JWT against Supabase JWKS; legacy signed tokens fall back to `/auth/v1/user`. |
| 2 | The user has an unrevoked `crypto_admin` row with the required scope. | Worker calls `my_admin_roles`; the database checks `admin_roles`. |
| 3 | A five-minute Worker token exists. It is ES256, has `cnf.jkt`, and names a database session id. | `POST /crypto/api/token`; the Worker signs with `CRYPTO_ADMIN_PRIVATE_JWK`. |
| 4 | A fresh DPoP proof matches the token key, method, URL, and access token. | Worker checks `typ`, `alg`, `jwk`, `jti`, `htm`, `htu`, `iat`, `ath`; the replay cache is a Durable Object. |
| 5 | The session is live. | The Worker calls `crypto_touch_session` on every protected request; `assert_crypto_admin` repeats the check in every RPC. |
| 6 | The database authorizes the specific RPC and scope. | `private.assert_crypto_admin('read' or 'operate', p_session_id)` inside each security-definer function. |

The browser keeps a P-256 key per page load, renews the admin token before the
five-minute boundary, and retries once after a `401` if the Supabase session
was refreshed. The key is not stored as a bearer credential. A copied admin
token without the private key fails step 4.

Revoking a session sets `revoked_at`. The next request fails at
`crypto_touch_session`, and the RPC would fail again at `assert_crypto_admin`.
`crypto_list_sessions` and `crypto_revoke_session` also require the caller's
live session; the revoke function takes both the target and the actor session
ids, so a revoked actor cannot revoke another session.

The role seed is deliberately narrow. Migration `0064_crypto_admin.sql` grants
`crypto_admin` only when exactly one profile has `lower(username) = 'tk1ll3r'`.
There is no client-side grant or revoke endpoint.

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
service role could still modify rows, but the chain check detects that. The
signed batch table is the second layer: `crypto_audit_batches` stores a root
hash and an ES256 signature over a range of events, with the public key in
`crypto_keys`. The local seed signs one batch; automatic batch sealing on a
schedule is not implemented.

## 5. SIEM and detection plane

The Worker writes request metadata to the `CryptoTelemetry` Durable Object and
to the database when the database path is used. The access and telemetry views
show both sources separately, because the Durable Object counter is operational
telemetry and the database rows are the evidence chain.

Detection rules H1-H10 cover wrong-key tokens, missing proofs, non-admin token
requests, revoked-session replay, token bursts, chain breaks, clock skew,
unknown routes, slow requests, and administrative changes. `crypto_detections`
returns the detection queue and the full rule catalogue. Acknowledging a
detection is an `operate` action, writes an audit event, and records the actor
and timestamp.

The local integration lab injects representative requests and records the
observed status, reason, and evidence for each check. The dashboard's Detections
section shows the seeded examples; the Lab section shows the raw run history.

### Separate research SIEM path

The Topic 09 Compose lab under `labs/topic09/` is a separate data plane. Keycloak issues disposable local tokens; Envoy calls an authorization bridge, which validates the JWT and asks OPA for a decision; Envoy then reaches the two workload fixtures over mTLS. Vector normalizes and forwards sanitized events to the loopback-only OpenSearch service. Vault runs only in development mode for the Transit exercise.

The CryptoTrust Worker exposes five read-only SIEM routes: `/crypto/api/siem/summary`, `/crypto/api/siem/events`, `/crypto/api/siem/detections`, `/crypto/api/siem/benchmarks`, and `/crypto/api/siem/datasets`. The DPoP-protected `/crypto/api/siem/generate` and job-status routes proxy only to the configured local GAN service. These use the same admin token, DPoP proof, live session touch, and database admin authorization as the existing console. Queries use four fixed indexes, a 30-day maximum window, a 100-document maximum page, allowlisted request filters and response fields, no-store responses, and opaque `search_after` cursors. The browser cannot choose an OpenSearch URL, index, or query body.

For the local Worker, set `CRYPTO_SIEM_URL=http://127.0.0.1:9200` in the existing `.dev.vars`. HTTP without an API key is accepted only for localhost/loopback hosts. A non-local endpoint must use HTTPS and `CRYPTO_SIEM_API_KEY`, stored as a Worker secret. SIEM data remains separate from `crypto_security_events` and its hash chain; an unavailable SIEM is rendered as unavailable, not as an empty result.

The local workload certificate has a SPIFFE URI SAN, but its key is generated by `labs/topic09/scripts/init-certs.sh`. It is a static local mTLS baseline, not a SPIRE-issued SVID. The GAN uses only deterministic simulated events, has no public product endpoint, and does not claim real-attack fidelity or privacy protection. SPIRE attestation, SVID rotation, certificate-bound OAuth access tokens, and DPoP-versus-mTLS measurements are described in [`../topic09-research-plan.md`](../topic09-research-plan.md) and are not claimed as implemented.

## 6. Evaluation map

The seeded requirements cover SR-01 through SR-12 and CR-01 through CR-03. Each requirement has a threat,
a security requirement, a control, and a test method. `crypto_traceability`
joins the latest test result per requirement, so an old failing run does not
hide a later pass. `crypto_lab` keeps all runs and scenarios, including
superseded failures, as an audit trail; the newest lab run is shown separately.

The reproducible checks are:

- `scripts/crypto-gateway-check.mjs` — 12 end-to-end gateway checks.
- `scripts/bench-crypto.mjs` — WebCrypto/jose percentiles and raw samples.
- `scripts/seed-crypto-evaluation.mjs` — public key, signed batch, detections.
- `scripts/check-crypto-mfa.mjs` — local MFA capability probe.
- `supabase/tests/database/crypto_trust.test.sql` — 39 pgTAP assertions.

## 7. Trust boundaries and limitations

| Risk | Control | Residual limitation |
| --- | --- | --- |
| Stolen Supabase JWT | Admin role, Worker token, DPoP key, live session | Password-only sign-in locally. Production adds Cloudflare Access MFA. |
| Stolen admin token | Five-minute expiry and `cnf.jkt` binding | A stolen browser with the private key is a compromised device, not a token replay. |
| Replayed proof | Unique `jti`, short `iat` window, Durable Object replay cache | Cache state is local to the Worker deployment. |
| Normal account probing | UI gate, Worker role check, database role check | The role check is the authority; UI hiding is not. |
| Revoked device | `crypto_admin_sessions` plus per-request touch | Worker tokens already issued remain bytes until the next protected request. |
| Tampered audit row | Hash chain and verifier | A database owner can rewrite the chain; signed batches are the external anchor. |
| Origin confusion | Allowlist, same-origin proxy, DPoP `htu` | Local Wrangler rewrites the route host; local env accepts both origins. |
| Token endpoint burst | Per-subject rate limit in a Durable Object | Distributed local Workers would not share the cache. |
| Local MFA gap | Config and probe evidence | Local Supabase Auth disables TOTP despite the config; see the MFA document. |
| Signed request body | Not implemented | RFC 9421 and a service assertion remain deployment hardening. |

The local plane does not use production secrets, does not deploy, and does not
call a remote Supabase project. `.dev.vars` is excluded from git. The Worker
signing key and the seeded evaluation data are local test material.

## 8. Production checklist

1. Apply migrations `0064` to `0067` to the production database with a reviewed
   migration run. Do not run an unreviewed `supabase db push`.
2. Set Worker secrets: `SUPABASE_URL`, `SUPABASE_JWKS_URL`,
   `CRYPTO_ADMIN_PRIVATE_JWK`, `CRYPTO_ADMIN_KID`, and the production
   `CRYPTO_ALLOWED_ORIGINS`. Never commit the JWK.
3. Confirm the Worker route and Durable Object migration are deployed together.
4. Put Cloudflare Access in front of `/crypto` and `/crypto/api/*` with an
   allow policy for the administrator and an MFA requirement. Do not change the
   separate `mcp.gnouht.space` DNS, tunnel, or Access policy.
5. Enroll the administrator in the production MFA path. Run the acceptance
   checks in `docs/evidence/crypto-mfa-cloudflare-access.md`.
6. Verify the deployed audit chain, one revoked session, one normal-account
   denial, and one token burst. Keep the evidence links in the dashboard.
