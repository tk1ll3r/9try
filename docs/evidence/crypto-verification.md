# CryptoTrust verification report

Date: 2026-10-23  
Environment: local Linux, Node 22.23.3, local Supabase at `127.0.0.1:54321`,
Wrangler at `127.0.0.1:8787`, Vite at `127.0.0.1:5173`.  
Scope: local auth/database/lab checks plus the product deployment verification
in §7. The product deploy did not run `supabase db push` or configure a public
SIEM/GAN endpoint; no production secret values are recorded here.

## 1. Reproducible commands

```bash
export SUPABASE_PUBLISHABLE_KEY="$(npx supabase status -o env | grep '^PUBLISHABLE_KEY=' | cut -d= -f2- | tr -d '"')"
export SUPABASE_SERVICE_ROLE_KEY="$(npx supabase status -o env | grep '^SERVICE_ROLE_KEY=' | cut -d= -f2- | tr -d '"')"

npm run typecheck
npm test
npm run test:db
npm run test:db:local -- crypto_trust
npm run build

node scripts/crypto-gateway-check.mjs
node scripts/bench-crypto.mjs
node scripts/seed-crypto-evaluation.mjs
node scripts/check-crypto-mfa.mjs
```

`scripts/bench-crypto.mjs`, `scripts/seed-crypto-evaluation.mjs`, and
`scripts/check-crypto-mfa.mjs` refuse a remote Supabase URL.

## 2. Results

| Check | Result | Evidence |
| --- | --- | --- |
| `npm run typecheck` | pass | TypeScript project build |
| `npm run build` | pass | Vite build; the existing large-map chunk warning remains |
| `npm test` | 273 passed | Includes SIEM/GAN redirect-safety regression tests. |
| `npm run test:db` | pass, including `crypto_trust.test.sql` 39/39 | PGlite disposable database |
| `npm run test:db:local -- crypto_trust` | pass 39/39 | Local Postgres |
| Gateway lab | 12/12 | `docs/evidence/crypto-gateway-check.json`, run `a073f575-9dc4-4ab6-8ea8-7ee48cfb012d` |
| Benchmark | 12 operations, 30 samples each | `docs/evidence/crypto-benchmarks.json`, run `a75ba447-1b94-402f-8880-17b5774586c2` |
| MFA probe | local TOTP enrollment returns 422 `mfa_totp_enroll_not_enabled` | `docs/evidence/crypto-mfa-local.json` |
| Browser smoke | all nine sections render; audit verify passes; normal account denied; no real HTTP errors | local Playwright run |
| Workspace switch | admin header/menu switch and non-admin hiding, 2/2 | `e2e/crypto-workspace.spec.ts` |
| Topic 09 CTGAN + Worker | 100 rows, 100 indexed, 10 hunts, 25 epochs, all constraints pass | `docs/evidence/topic09-ctgan-run.json` |
| Product deployment | pass; CryptoTrust bundles and `/crypto` route verified live | §7 below |

The earlier landing/location translation failures are resolved in the current
tree. The latest full unit run passes all 273 tests.

## 3. Gateway checks

The lab exercises the real Worker, real local Supabase Auth, real Postgres
RPCs, and the Durable Object replay cache:

1. `gateway.admin_token` — admin gets a 5-minute token (300 seconds).
2. `gateway.short_lived` — `exp - iat = 300`.
3. `gateway.overview` — a DPoP-bound token reads the overview.
4. `gateway.replay` — reusing the same proof returns `401 dpop_replayed`.
5. `gateway.wrong_key` — a token used with another P-256 key returns
   `401 dpop_key_mismatch`.
6. `gateway.missing_proof` — a protected call without DPoP returns
   `401 dpop_required`.
7. `gateway.non_admin` — the normal account returns
   `403 admin_role_required`.
8. `gateway.rate_limit` — the eleventh and twelfth token requests return `429`.
9. `gateway.revoke` — revoke returns `200`; the old token then returns `403`.
10. `gateway.unknown_route` — `404 crypto_route_not_found`.
11. `gateway.audit_chain` — `ok = true`.
12. `gateway.audit_events` — the audit view has recorded events.

The final run is after the `crypto_touch_session` and two-argument revoke
hardening. The older 9/12 runs remain in the Lab history and are labelled as
superseded; the latest lab metric shows the current 12/12 result.

## 4. Database assertions

`crypto_trust.test.sql` covers 39 assertions: feature gates, no direct table
access, anonymous denial, normal-account denial, admin reads, session
registration, session listing, detection acknowledgement, rule catalogue,
service-role ingestion, chain verification, tamper detection, revoked-actor
denial, and role revocation. It runs in PGlite and local Postgres.

The full local `test:db:local` run also hits unrelated, state-dependent
failures in older relationship/schedule/expense tests on the persistent local
database. The CryptoTrust file passes when run on its own, and the full
disposable PGlite suite passes.

## 5. Browser smoke

The Playwright run signs in as `tk1ll3r`, injects the Supabase session, opens
`/crypto`, and visits Overview, Access, Telemetry, Detections, Lab, Benchmarks,
Traceability, Audit, and Evidence. It checks that the expected section marker
renders, clicks the chain verifier, and acknowledges one open detection. It also
signs in as the normal account, opens `/crypto`, and confirms “Admin access
only”, no CryptoTrust navigation entry, and no dashboard data. The only console
errors are the local Supabase Realtime WebSocket 503 warnings from the existing
app; the crypto API made no failing HTTP request.

The focused workspace-switch suite separately verifies the visible header
entry, the account-menu “Chuyển sang CryptoTrust” action, return navigation,
and that an account without `crypto_admin` sees neither switch. Gateway API
responses are mocked in this browser test; real DPoP/SIEM/GAN behavior is
covered by the local Worker run below.

## 6. Evidence index

| Evidence | Path |
| --- | --- |
| Gateway lab | `docs/evidence/crypto-gateway-check.json` |
| Benchmark | `docs/evidence/crypto-benchmarks.json` |
| Key, audit batch, detections | `docs/evidence/crypto-key-and-detections.json` |
| Local MFA probe | `docs/evidence/crypto-mfa-local.json` |
| Architecture | `docs/evidence/crypto-architecture.md` |
| MFA and Cloudflare Access | `docs/evidence/crypto-mfa-cloudflare-access.md` |
| Topic 09 OIDC Authorization Code + PKCE | `docs/evidence/topic09-oauth-pkce.json` |
| Topic 09 CTGAN run | `docs/evidence/topic09-ctgan-run.json` |
| Topic 09 SPIRE SVID renewal and static/P2 exploratory benchmarks | `docs/evidence/topic09-spire-svid.json` |

The existing CryptoTrust evidence records remain indexed in `crypto_evidence`
and visible on `/crypto/evidence`. The Topic 09 run report is a repository
artifact and was not submitted to the production evidence index. No evidence
file contains a private key, a Supabase password, or a production credential.

## 7. Product deployment and live route verification

On 2026-10-23, `npm run deploy` published the static app and Worker to
`https://9try.gnouht.space/` (Cloudflare Worker version
`b9db5989-145c-4b53-ab94-fcc7f12a5c63`). The deployment used the linked
project's publishable browser key in memory. It did not run database
migrations or add production SIEM/GAN endpoints.

Live HTTP checks after deployment:

| Check | Result |
| --- | --- |
| `/` | HTTP 200, HTML delivered |
| `/crypto` | HTTP 200, SPA HTML delivered |
| unauthenticated `/crypto/api/siem/datasets` | HTTP 401, admin/DPoP gate active |
| JavaScript bundle scan | header switch, account-menu switch, CryptoTrust console, and DPoP route all present across 163 deployed JS assets |

The header/menu entries are shown only when `my_features` returns
`crypto_admin`. Sign in as the `tk1ll3r` CryptoTrust administrator to exercise
the switch. A normal account should not see those entries. The hosted product
does not contact the local Docker GAN or OpenSearch stack.

### 7.1 Admin workspace visibility follow-up

After the first release, the production role and `my_features()` both returned
`crypto_admin`, while an already-open app session could retain its older feature
list. `admin_roles` did not publish the private `features` event used by the
navigation cache. Migration `0068_crypto_admin_feature_realtime.sql` adds that
event for role changes and sends a one-time refresh to existing CryptoTrust
admin sessions. The client also refreshes capabilities when the app regains
focus or reconnects.

The follow-up deployed on 2026-10-23 as Worker version
`19acfcd6-3276-443b-9305-7d6ff47ecc09`. The `CryptoTrust` switch is prominent
in the desktop sidebar and header, and appears in the account menu under
“Admin workspace”; it remains visible only to accounts with the server-granted
`crypto_admin` capability. The updated JavaScript bundle was verified live.
The role remains enforced by Supabase and the CryptoTrust Worker.

## 8. Topic 09 CTGAN integration run

The real local path was exercised through a fresh DPoP admin session:

1. The Worker listed the two existing local dataset manifests.
2. `POST /crypto/api/siem/generate` requested a mixed 100-row CTGAN run.
3. The Worker authenticated to the Docker GAN service; Vector ingested the
   events and OpenSearch indexed them.
4. Job completion returned 100 indexed events, 10 independent hunts, a
   25-epoch loss curve, and passing scenario constraints.
5. The final Worker dataset query returned three manifests, including the new
   run, and the SIEM summary counted 767 events.

The run ID, per-class counts, per-class held-out fidelity metrics, constraint
checks, and hunt results are recorded in
[`topic09-ctgan-run.json`](topic09-ctgan-run.json). The generator compares
against the held-out partition of its deterministic simulator; this does not
measure fidelity to real production attack traffic.

## 9. 2026-11-14: gateway steps, account administration and the lab experiments

Local stack: Supabase at 0088, `wrangler dev`, Vite, the Topic 09 Docker lab with the port bridge.

| Check | Result |
| --- | --- |
| `npm run typecheck`, `npm test` | pass; Worker tests cover the six steps, the guard, policy modes, rotation and account routes |
| `npm run test:db` | `crypto_trust` 39/39, `crypto_runs` 17/17, `crypto_accounts` 32/32 |
| `node scripts/crypto-gateway-check.mjs` | 25/25 (`docs/evidence/crypto-gateway-check.json`) |
| Console in Chromium against the local stack | Request Studio 24/24 variants as expected; DDoS Shield (300 forged tokens: blocked after 0.9 s); account administration (edit, feature, friendship, suspend → sign-in refused `user_banned`, lift, self-lockout refused); a normal account at `/crypto` lands on `/` |
| Console experiments | E1, E2, E8 (3/3), E9 (4/4), E10, security-suite 24/24, saved and bundled |
| Lab experiments, 30 repetitions | PKCE 4/4, E1-cycles 2/2, E2-cert 4/4, E3 3/3, E4 4/4, E5 3/3, E6 5/5, E7 5/5, E11 4/4, E12 2/3 — [`topic09-lab-results.md`](topic09-lab-results.md) |

E12's failed check is a quality target set for this study (F1 ≥ 0.8 for every hunt on held-out data), not a
requirement: six hunts fall below it on generated corpora, and the results file lists the labels behind their
false positives. Corrections made while measuring are kept in the run history: a first E3 run used a 1 ms
budget that a fast OPA answer could meet (replaced by a PDP that answers after 500 ms); a first E5 run measured
a Node client setting (`maxSockets` without keep-alive) rather than the handshake; a first E12 run keyed events
by a field one corpus lacks. The report uses the newest run of each experiment.

## 10. 2026-11-18: detection, signed batches, attestation and the console's operations

Local stack: Supabase at 0090, `wrangler dev` with `CRYPTO_DB_GATEWAY_SECRET` in `.dev.vars`, Vite.

| Check | Result |
| --- | --- |
| `npm run typecheck`, `npm test` | pass, 349 tests; new: `worker/crypto/detect.test.js` (each rule on its signal, silence on ordinary traffic, stable fingerprints, H10 both directions), `worker/crypto/audit.test.js` (Merkle root against the Certificate Transparency vectors and an independent implementation; four batch checks; ES256 and EdDSA), five gateway tests (sweep, seal and verify, retire, attestation header, `session_ended`), `src/modules/crypto/crypto.test.ts` (reasons, attention, demo progress, zip CRC-32, CSV, checklist, flood bounds) |
| `npm run test:db` and `test:db:local` | `crypto_operations` 43/43 (fingerprints, growing bursts update, rule switch, close with a reason, request id in the hashed payload, batch gap/overlap/head/private-key refusals, H6 from a changed event, key registry, other sessions, evidence checksum, attestation: missing, other function, older than a minute); `crypto_trust` 39/39, `crypto_runs` 17/17, `crypto_accounts` 32/32 on both PGlite and the local Postgres |
| `node scripts/crypto-gateway-check.mjs` | 35/35: the 25 earlier checks plus own address not blockable (409), one sweep matches H1 H3 H4 H5 H11 H12 H13, a second records none again, seal and verify, a replaced event hash fails the batch on its root and raises H6 then passes once restored, the sealed event carries the gateway request id, report checksum recorded, previous key retired (its token `unknown_kid`, the signing key 409), other sessions ended (`session_ended`), attestation on: direct call 403, forged header 403, through the gateway 200 |
| Console in Chromium | status bar, Needs attention, demonstration path with marks; Request Studio replay → explanation and Open in Telemetry by request id; Detections with growing evidence; Audit seal → verify 4/4; Access, Keys; F6 4/4 saved; no horizontal scroll at 360 px on any of the 14 sections |
| `npx playwright test e2e/crypto-*.spec.ts` | 4/4 (gateway unreachable shown, old section addresses redirected, 14 sections) |
| `scripts/bundle-budget.mjs --check` | 306.7 kB gzip to the first screen (budget 310): the gateway client now loads with the console, not with the app |
