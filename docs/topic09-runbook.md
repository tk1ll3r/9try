# Topic 09 runbook — CryptoTrust gateway, lab and evidence

For NT219 Topic 09 (Cloud Gateway, SIEM and cryptographic trust). What to run, in which order, and what to
do when something goes wrong. Architecture: [`evidence/crypto-architecture.md`](evidence/crypto-architecture.md).
Measured results: [`evidence/topic09-lab-results.md`](evidence/topic09-lab-results.md).

## 1. Parts and where they run

| Part | Where | Holds |
| --- | --- | --- |
| Console `/crypto` | the app (Cloudflare static assets) | nothing secret; a non-exportable DPoP key per page load |
| Gateway `/crypto/api/*` | Cloudflare Worker (`worker/crypto/`) | signing key (`CRYPTO_ADMIN_PRIVATE_JWK` secret), key store with the audit key, replay memory, counters and blocks (Durable Objects), edge log, attestation secret (`CRYPTO_DB_GATEWAY_SECRET`, optional) |
| Evidence plane | Supabase Postgres (migrations 0064–0068, 0087, 0088, 0090) | admin roles and sessions, hash-chained security log and its signed batches, requirements, runs, detections, key registry |
| Research lab | Docker on one machine (`labs/topic09`) | Keycloak, Envoy, authorization bridge, OPA, two mTLS workloads, SPIRE, Vault, Vector, OpenSearch, CTGAN |

The lab is never reachable from the product: its ports are loopback only and its credentials are disposable.

## 2. Release (the owner runs these)

1. Database first: `npx supabase db push` (applies 0087 `crypto_runs`, 0088 `crypto_accounts`, 0089 and
   0090 `crypto_operations`). Check with `npx supabase migration list` that the remote shows 0090.
2. Then the site and the Worker: `npm run deploy` (builds, then deploys assets and the Worker together).
3. Worker secrets, once: `SUPABASE_URL`, `SUPABASE_JWKS_URL`, `CRYPTO_ADMIN_PRIVATE_JWK`, `CRYPTO_ADMIN_KID`,
   `CRYPTO_ALLOWED_ORIGINS` (`npx wrangler secret put <name>`). Optional: `CRYPTO_LIMITS` (JSON) to change a
   guard limit, e.g. `{"strike":{"limit":30}}`.
4. Smoke check as the admin: open `/crypto` → the status bar is green except Attestation; Request Studio →
   Send (valid) → six green steps; Audit → Seal now → Verify gives four passes; Accounts lists accounts.
   As a normal account: `/crypto` leads home.
5. Gateway attestation (recommended, in this order — the other order locks the console out until step b):
   a. `npx wrangler secret put CRYPTO_DB_GATEWAY_SECRET` with a random value of 32+ characters
      (`openssl rand -base64 32`), then `npm run deploy`;
   b. in the Supabase SQL editor (service role): `select public.crypto_set_gateway_secret('<same value>');`
   c. reload `/crypto`: Attestation turns green. To turn it off: `select public.crypto_set_gateway_secret(null);`

Order matters: a Worker that calls `crypto_record_run`, `crypto_account_action` or the 0090 functions before
the migration answers `502 database_error` for those routes (the rest of the console keeps working).

### 2a. Attestation v3 (0130, then 0131) — prepared 2026-12-05

The Worker → database proof becomes one signed door, `public.gw(text)`: RFC 9421 `hmac-sha256` over the
method, the RFC 9530 Content-Digest of the exact call, the request id, the session and the subject, with a
nonce the database remembers. Keys live in Supabase Vault and in the Worker secret `CRYPTO_GW_KEYS`.

1. **Database, 0130 only.** Move `0131_gateway_attestation_v3_required.sql` out of `supabase/migrations/`,
   run `npx --no-install supabase@2.119.0 db push --dry-run` (it must list 0130 only), then `db push`,
   then put 0131 back. 0130 is `dual`: the live Worker keeps working unchanged.
2. **Two keys.** `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`, twice.
   In the SQL editor: `select public.crypto_install_gw_key('u-2612', 'user', '<first>');` and
   `select public.crypto_install_gw_key('s-2612', 'service', '<second>');`.
3. **Worker secret.** `npx wrangler secret put CRYPTO_GW_KEYS` with
   `{"user":{"keyid":"u-2612","secret":"<first>"},"service":{"keyid":"s-2612","secret":"<second>"}}`.
4. **Edge Function.** `npx --no-install supabase@2.119.0 functions deploy admin-delete-account` (forwards
   the signed call).
5. **Site and Worker.** `npm run deploy`. Read back: `/crypto` opens, the "Xác thực DB" tile says
   "đang chuyển"; in SQL `select * from private.gw_stats order by day desc;` shows `ok:user` growing.
6. **After a clean day, 0131.** `db push` (lists 0131 only). The tile says "đang bật"; a direct call to a
   `crypto_*`/`admin_*` function with an admin session is refused. 0131 refuses to apply if no user key is
   installed.

Rollback before 0131: `npx wrangler secret put CRYPTO_ATTESTATION` with `v2` (the legacy header) and
redeploy, or `npx wrangler rollback`. After 0131, break-glass (chained, visible in the audit):
`select public.crypto_set_attestation_mode('dual');` — then an older Worker works again; switch back with
`'v3'` once fixed. Retire a leaked key with `select public.crypto_retire_gw_key('<keyid>');` and install a new one.

### 2b. Who may do what (0132)

Roles give capabilities: `crypto_admin` reads, operates, approves and audits; `security_auditor` reads and audits.
Actions have a tier in `private.crypto_action_tiers`: **tightening** (retire a key early, block, revoke a session,
suspend for a day or less) is one operator with a reason, reviewed afterwards in the audit chain; **loosening**
(switch off H6/H10/H14, grant a role or feature, delete an account, change attestation, activate a source) needs a
second, eligible admin (role held 7 days, account 30 days old, not granted by the requester in 30 days). A solo
admin may self-approve after 30 minutes, which raises H14. Change a tier with
`update private.crypto_action_tiers set tier = 'dual' where action = '<action>';` (chained by the next action).

## 3. Local stack

```sh
export PATH=$HOME/.local/share/pi-node/node-v22.23.3-linux-x64/bin:$PATH   # Node 22 on this machine
npx supabase@2.119.0 migration up --local      # local database to the newest migration
npx wrangler@4.162.0 dev --port 8787 --ip 127.0.0.1   # gateway (reads .dev.vars)
npm run dev                                     # app at http://127.0.0.1:5173, proxies /crypto/api to 8787
```

Gateway end-to-end check (35 checks, writes `docs/evidence/crypto-gateway-check.json`): set
`SUPABASE_PUBLISHABLE_KEY` and `SUPABASE_SERVICE_ROLE_KEY` to the local keys and `CRYPTO_DB_GATEWAY_SECRET` to
the value in `.dev.vars`, then `node scripts/crypto-gateway-check.mjs`. It rotates the local signing key and
retires the previous one, seals and verifies a batch (and replaces one stored hash for a moment to see the
batch fail), ends the admin's other local sessions, and turns attestation on in the local database for one
check and off again.

## 4. Lab and experiments

```sh
sh labs/topic09/scripts/init-certs.sh                      # once
cd labs/topic09 && TOPIC09_UID="$(id -u)" TOPIC09_GID="$(id -g)" docker compose up -d --build && cd -
docker compose -f labs/topic09/compose.yaml --profile bootstrap run --rm vault-init
npm run lab:topic09:bridge          # keep running; restart it after any container restart (addresses change)
npm run lab:topic09:experiment -- all --reps=30
npm run lab:topic09:report          # rewrites docs/evidence/topic09-lab-results.md
```

Each run is written to `labs/topic09/.lab-data/results/<id>-<time>.json|.csv` and, when the local database
answers, stored as a run the console lists (Experiments → Saved runs) and bundles.

Hardware counters for E1-cycles need `sudo sysctl kernel.perf_event_paranoid=1` (until reboot). Without it the
run records cycles and instructions as unavailable, never as zero.

E11 stops and starts lab containers; run it last or restart the bridge afterwards. E5 needs the SPIRE
server (`npm run lab:topic09:spire` starts the SPIRE profile).

## 5. Demonstration (about 12 minutes)

The Overview lists the same path with a check mark on each step done in this browser ("Again" clears them),
and "Needs attention" says what to fix first.

| # | Where | Do | Shows |
| --- | --- | --- | --- |
| 1 | Request Studio | Valid request → Send | the six steps pass; request id → Open in Telemetry shows the recorded decision |
| 2 | Request Studio | Replayed proof, Stolen token another key, Algorithm confusion (HS256) | each refused at a named step, with the reason in words and its RFC |
| 3 | Request Studio | Another person's object · roles only, then · relationship | gateway allows and the backend refuses; with the relationship rule the gateway refuses |
| 4 | DDoS Shield | Invalid signatures, 300 requests | refusals turn into a block within a second; card 4 lists the detections raised (H12, H13) |
| 5 | Detections | open H11/H13 → Block caller (another address) or Close with a note | detection → response, both in the chain; the console's own address cannot be blocked |
| 6 | Keys | Rotate to EdDSA; for early retirement during overlap click "Yêu cầu thu hồi" on the verify-overlap key row | new key signs; old key verifies during the 6-minute overlap; early retirement requires two-person approval |
| 7 | `/admin/members` → `/crypto/review` | Submit an `app_admin` grant or account deletion request, approve from a second `crypto_admin` (or solo self-approve after 30 min → H14), then execute within 1 h; also review admin trail | two-person approval (`approval_requested` → `approval_decided` → `approval_executed`) and admin trail review (`admin_events_reviewed`) in the hash chain |
| 8 | Audit | Seal now → Verify | a signed batch: signature, range, Merkle root, head all pass |
| 9 | Experiments | Run and download the bundle | CSV/JSON of every run, the signed batches, traceability matrix, checklist; its SHA-256 recorded in the chain (Evidence → Files and bundles) |
| 10 | terminal | `npm run lab:topic09:experiment -- E2-cert E11` | certificate-bound tokens; failure injection on the lab path |

Before a demonstration: lift every block in Guard (a blocked browser only measures refusals), close the
detections of earlier test runs (Detections → Select all shown → Close, "Raised by my own test run"), and
use a throwaway account for step 7. Opening many pages within a minute spends the token budget (10 per
minute): the status bar then says "rate limited" for a minute.

## 6. Key rotation

- **Routine (console):** Keys → choose ES256 or EdDSA → Rotate. The new key signs at once; the previous key
  verifies for 6 minutes (token lifetime + 1 minute) and is then retired. Recorded in the chain.
- **Early retirement (two-person approval):** Keys → verify-overlap row → "Yêu cầu thu hồi" (writes `approval_requested`) → approve on `/crypto/review` by a second `crypto_admin` (or solo self-approve after 30 min, raising H14) → "Thực hiện thu hồi" within 1 hour. Keys past their overlap window can be retired directly. The active signing key cannot be retired before a rotation.
- **Audit key:** Keys → Rotate audit key. New batches are signed by the new key; old batches keep verifying
  with the old public key, which stays at `/crypto/api/.well-known/audit-keys.json`.
- **Configured key (secret):** generate a P-256 JWK, `npx wrangler secret put CRYPTO_ADMIN_PRIVATE_JWK` and
  `CRYPTO_ADMIN_KID` with a new id, deploy. Tokens of the old key fail at their next request and the console
  takes a new token by itself.
- **Suspected compromise:** rotate, submit early retirement approval ("Yêu cầu thu hồi") and execute once approved, replace the
  secret, then Keys → Phiên → End other sessions. A rotated key in the store only stops signing; retiring ends its
  overlap; replacing the secret removes it.

## 7. Incidents

| Signal | Action |
| --- | --- |
| A flood (Telemetry: many 401/429; Guard: blocks) | The guard blocks forged-credential floods by itself. For a distributed flood add a Cloudflare WAF rate-limit rule on `/crypto/api/*`; lower `strike` or `sandboxIp` through `CRYPTO_LIMITS` if needed. |
| A legitimate admin is blocked | Guard → Lift (written to the chain). Causes: running the test suite repeatedly from one address. |
| Stolen admin token suspected | Nothing to do for the token alone: without the DPoP key it fails at the proof step (H1, H11 show the attempts). Revoke the session (Access) if the device itself is suspect, or End other sessions. |
| Admin account compromised | From another admin: Accounts → the account → Permissions → remove Admin (its console sessions end), then Sign out everywhere; rotate and retire the key (§6). Read Admin history and Audit for what it changed. |
| H1 / H11 (token with another key, replayed proof) | A token or proof was copied. The refusal already happened; find the account in the evidence (`actor_hash`), end its other sessions, and close with a note. |
| H2 / H13 (bad proofs, forged tokens) from one address | A probing or forging client. Block caller from the detection (15 min), watch for H12. |
| H3 (normal account asked for an admin token) | Read the account in Accounts; repeated attempts justify a suspension with a reason. |
| H4 (ended session used again) | A device kept a revoked token. Expected after "End other sessions"; otherwise treat as a stolen device. |
| H6 (chain or batch mismatch) | Stored events changed. See "Chain verification fails" below; the detection names the first bad event or the batch. |
| H10 (logs disagree) | Kind `unknown`: a chained admin event the gateway never saw — someone called the database directly; turn attestation on (§2 step 5) and rotate the admin's password. Kind `missing`: a gateway write without its chained event — check the database for failed writes around that time. |
| H12 (caller blocked) | The guard acted; nothing to do unless it is your own test (lift it in Guard). |
| H14 (solo self-approved high-risk action) | A sole active `crypto_admin` self-approved a dual-control request after the 30-minute waiting window. Audit the linked `approval_self_approved` event in `/crypto/review` and `/crypto/audit`, verify legitimacy, and close the detection with a note. |
| Pending/overdue approval (`> 1 h`) or break-glass emergency | Review pending requests in `/crypto/review`. In a break-glass emergency where no `crypto_admin` can approve through the UI, `service_role` or direct SQL (`postgres` role, outside `authenticated`) bypasses the dual-control trigger intentionally and is recorded in Postgres/audit logs. |
| Abusive user | Accounts → delete content, end friendships as needed, Suspend with a reason. |
| Chain verification fails (Audit → Verify) | Do not repair rows. Verify every signed batch: the first failing batch bounds the change. Export the Audit view and the evidence bundle, note the first bad event id; treat as a database-level compromise. A chain that verifies while a batch fails means the chain was rewritten end to end. |
| `guard_unavailable` (503) | The Durable Object did not answer; requests are refused (fail closed). Check Cloudflare status; nothing in the app degrades open. |
| `database_error` on runs, accounts, detections or audit | Migration 0087/0088/0090 missing on that database: apply it. |
| Every console call answers 403 `not_authorized:gateway_attestation` | The database has an attestation secret the Worker does not (or another one). Set the same value in both, or `select public.crypto_set_gateway_secret(null);`. |

## 8. Rollback

- **Site/Worker:** `npx wrangler rollback` to the previous version (Cloudflare dashboard → Workers → Deployments
  shows them). The Durable Objects keep their data across versions.
- **Database:** migrations are not reverted. 0087/0088/0090 add functions, columns and seed rows; an older
  Worker does not call them, so rolling the Worker back is enough — but turn attestation off first
  (`select public.crypto_set_gateway_secret(null);`) if the older Worker does not send the header. To withdraw account administration without a release:
  `revoke execute on function public.crypto_account_action(uuid, uuid, text, jsonb, text) from authenticated;`.
- **Lab:** `docker compose -f labs/topic09/compose.yaml down -v` removes containers and volumes;
  `labs/topic09/.lab-data` holds certificates and results (ignored by git).

## 9. Residual risks (what this design does not cover)

- High-risk mutations (`crypto_admin` / `app_admin` role grants, permanent account deletion, and early overlap key retirement) enforce two-person approval at the database/gateway boundary (`0129`); other routine account operations remain single-admin with mandatory reason, before/after diff, and post-hoc review in `/crypto/review`. A sole active `crypto_admin` retains a 30-minute break-glass self-approval path that automatically raises H14.
- Suspension stops new sign-ins and refreshes; an access token already issued works until it expires (≤ 1 h).
- The guard counts per address hash; a distributed flood needs the Cloudflare edge (WAF/rate limiting) in front.
- The admin token is bound to a browser key (DPoP), not to a hardware key; a compromised browser holds both.
- Request signatures (RFC 9421) and certificate-bound tokens are measured in the lab, not enforced on the product Worker.
- Detection runs while an admin console is open (every minute) or on demand; there is no scheduled sweep, which would need a service credential in the Worker. The edge log keeps 7 days or 5000 rows, so the next sweep catches up within that.
- Events after the last signed batch are protected by the hash chain only until the next seal (at most 200 events or an hour while a console is open). The audit key lives in a Durable Object, not an HSM.
- Gateway attestation is off until the owner sets the secret; with it on, a copied header still works for one account and one function for 60 seconds.
- The lab has one SPIFFE trust domain, development-mode Vault, and a bearer-token Vector intake; the lab pipeline's own telemetry signing is evaluated offline (E7). The product log is sealed in signed batches.
- Hunt quality on generated held-out data is lower than on the development corpus (E12): single-field hunts flag generated rows whose fields resemble other attacks.
- No post-quantum suite: Node 22 does not expose ML-DSA.
- Hardware cycle counts need `perf` permission on the measuring host.
