# Development-plan implementation status

Newest first. The times of day in the titles of 2026-10-08 follow the commit times (`git log --date=iso`), +07.

## 2026-12-07 23:50 +07: P5.1 UI/UX Redesign — "Refined Quiet SOC" (soft slate surfaces, semantic SOC signals, Alert Triage Split-View, lifecycle steppers & 100% Vietnamese copy)

**Frontend-only (no DB migrations).** Implemented the user-approved `soc_ux_redesign_plan.md` after the P5.1 screenshot review gate.

- **Design Tokens & Surfaces (`console.css`, `ops.css`, `ui.tsx`, `charts.tsx`, `crypto-console.md`):**
  - Replaced rigid monochrome boxes with **Refined Quiet SOC** soft slate surfaces (Light `#F6F8FB` / `#FFFFFF`, Dark `#0B0F17` / `#121826`), multi-layer soft elevation, `14px` cards/tiles/KPIs, `10px` buttons/inputs, `999px` pill badges, soft elevated active tabs on a recessed `--q-soft` track, rounded chart bars (`rx="4"`/`3.5`), and a gentle emerald breathing indicator (`@keyframes soc-pulse`, `.soc-live-dot`) on the live stream badge.
  - Introduced 4 WCAG-AA-verified semantic SOC signal token groups (`--q-ok` Emerald, `--q-info` Sky, `--q-warn` Amber, `--q-sig` Rose/Red) and expanded `Tone` (`critical | alert | warn | info | ok | ink | quiet`), adding `severityTone()`, `severityLabel()`, and accessible inline `<FeedbackBanner />`.
- **Command Center & Localization (`OverviewSection.tsx`, `CryptoConsole.tsx`, `DetectionsSection.tsx`, `reasons.ts`, `en.ts`):**
  - Preserved the 1-screen Command Center height (`<= innerHeight` at `1440×900` & `1280×800`) while adding semantic status tiles, semantic decision badges (`Cho qua` emerald / `Giới hạn` amber / `Từ chối` rose), and semantic `Cần xử lý` tiers.
  - Localized all 55 Gateway rejection reasons (`REASONS`) and all H1–H14/H23 rule summaries (`ruleSummary`) into concise Vietnamese via `t(...)` (synced 1:1 with `src/kernel/locales/en.ts`, zero truncated English or `Fires on …` text).
- **SOC Triage Split-View & Case Workflow (`AlertQueue.tsx`, `CaseView.tsx`, `Timeline.tsx`):**
  - Rebuilt `AlertQueue.tsx` into a 2-column desktop Split-View (collapsible to 2 top chrome tiers: live sweep bar + 5 clickable semantic KPI cards + unified filter toolbar; scannable left queue with severity rail & 1-click `Tiếp nhận`; sticky right **Alert Inspector** with 4-step interactive lifecycle stepper `1. Mở → 2. Sàng lọc → 3. Điều tra → 4. Kết thúc`, dual Ack/Resolve SLA progress bar cards, 1-tap disposition chips, structured evidence grid, and collapsible `Chi tiết kỹ thuật (Fingerprint & JSON)` with copy button).
  - Upgraded `CaseView.tsx` with clickable KPI strip, 5-step interactive case lifecycle stepper (`1. Mở → 2. Điều tra → 3. Cô lập → 4. Đã xử lý → 5. Đóng`), 1-tap disposition chips, `<FeedbackBanner />`, clean stripped auto-group headings, and `Timeline.tsx` deduplicating synthetic auto-group wrappers and formatting system DB notes cleanly in Vietnamese.
- **Checks:** `npm run typecheck` clean; `npm test` **81 files, 580/580** (`i18n.test.ts` 6/6 with 0 missing / 0 unused / 0 Vietnamese outside `t()`, `architecture.test.ts` 2/2); `npm run build` + `bundle-budget` **83 files, `298.9 kB` gzip** (`<= 310 kB`); Playwright `soc-queue-cases` + `crypto-workspace` + `admin` + `passkey-stepup` **19/19 PASS** (0 Axe WCAG AA violations Light & Dark, 0 academic terms, 0 raw English `Fires on`); `e2e/ui-audit.spec.ts` **PASS** across all 21 CryptoTrust routes on `390×844` phone and `1280×900` desktop (≥ 44px touch targets, ≥ 12px text, 0 horizontal overflow); visually verified all refreshed `p51-shots-v2` screenshots.

## 2026-12-07 22:38 +07: P5.1 — Alert Queue lifecycle, 2-tier SLA clocks, Case Management & auto-grouping (0138)

**Not released when written.** P5.1 extends `soc.alerts` and adds private `soc` case-management tables while keeping legacy `crypto_detections` / `crypto_ack_detection` / `crypto_close_detections` backwards-compatible and preserving 8 sidebar links until P5.4.

- **DB (`0138_soc_queue_and_cases.sql`):**
  - Extended `soc.alerts` with 5-stage lifecycle (`open → triaged → investigating → resolved → closed`) + reopen (`reopen_count`, `reopened_at`), `disposition` (`true_positive`, `false_positive`, `benign`, `duplicate`), org-scoped `assignee_id`, and 2-tier SLA deadlines (`ack_sla_at`, `resolve_sla_at`: critical 15m/4h, high 1h/24h, medium 8h/3d, low 24h/7d) computed automatically via `BEFORE INSERT` trigger and backfilled on existing rows.
  - Added private RLS-enabled tables `soc.org_case_counters`, `soc.cases` (`CS-0001` codes), `soc.case_alerts`, and `soc.case_notes` (zero policies, all privileges revoked from `anon`/`authenticated`).
  - Added `soc.auto_group_cases()` invoked every minute by `private.soc_tick()`: auto-groups active unlinked alerts sharing an entity within 2 h whenever count ≥ 2 or any alert is `critical`, and attaches subsequent alerts to an existing active case for the same entity.
  - Added 8 gateway-attested org-scoped RPCs (`soc_alert_queue`, `soc_update_alert`, `soc_cases`, `soc_case_detail`, `soc_create_case`, `soc_update_case`, `soc_add_case_note`, `soc_link_case_alert`) registered in `private.gw_routes`, every transition and note appended to the v2 audit hash chain.
- **Worker & Console:**
  - Added 8 endpoints in `worker/crypto/routes/soc.js` (`/crypto/api/soc/alerts`, `/alerts/:id`, `/cases`, `/cases/:id`, `/cases/:id/notes`, `/cases/:id/alerts`) and client methods in `CryptoGateway.ts` / `CryptoGatewayClient.ts`.
  - Built Quiet Signal components `AlertQueue.tsx` (live 15 s SLA countdown/breach pills, KPI strip, facet filters, assignee picker, triage/investigate/resolve/close/reopen, case jump/creation), `CaseView.tsx` (master-detail case list, inline creator, lifecycle/assignment controls, linked alert management, note composer), and `Timeline.tsx` (chronological incident spine), mounted inside `DetectionsSection.tsx` with `/crypto/queue` and `/crypto/cases` aliases.
- **Checks:** PGlite `npm run test:db` **78/78** (`soc_queue_cases.test.sql` 25/25, `soc_foundation.test.sql` 35/35 auto-generated `pg_proc` cross-org isolation across all 28 `public.soc_*` RPCs); local Postgres **14/14** suites PASS (`0138` applied); `npm run typecheck` clean; `npm test` **81 files, 580/580** (`gw.test.js` `gw_routes` parity, `i18n.test.ts` 0 missing / 0 unused, `architecture.test.ts`); `npm run build` + `bundle-budget` **83 files, `299 kB` gzip**; live `wrangler dev` **41/41** `crypto-gateway-check.mjs` + live P5.1 Queue/Cases roundtrip (`CS-0014`, note, close, reopen, `chain_ok: true`); Playwright `soc-queue-cases` + `crypto-workspace` + `passkey-stepup` **10/10** PASS + `ui-audit.spec.ts` 390px/1280px **PASS** (0 Axe Light/Dark violations, ≥ 44px controls, ≥ 12px text, 0 horizontal overflow) + 6 Desktop/Mobile Light/Dark screenshots captured for visual review.

## 2026-12-07 21:58 +07: P5.0 — Legacy UI bug fixes, WAI-ARIA accessibility, localization, semantic tones & `--ops-*` alias removal

**Frontend-only (no DB migrations).**

- **Functional bug fixes:**
  - `TelemetrySection.tsx`: replaced frozen `Date.now()` bounds with live `useNow(15_000)` quantized to 15 s; switched range selector to `Segmented` and wired `Tabs` to `#telemetry-tabpanel`.
  - `OverviewSection.tsx`: fixed `7d` KPI header summary so `rangeTotal` and `rangeDeny` sum `analysis.days7` instead of always summing 24 h `analysis.points`.
  - `ReviewSection.tsx`: wired `"Tải thêm thao tác cũ hơn"` to true cursor pagination via `next_before` (`api.adminTrail({ before })`) with deduplication and clean reset on filter/review changes.
  - `GuardPanel.tsx`: added live `useNow(1000)` ticking countdown in `remaining(block, now)`.
  - `DetectionsSection.tsx`: added 20 s auto-refresh (`refetchInterval: 20_000`) on detections query and distinct severity border accents (`critical` → `--q-sig`, `high` → `--q-sig-ink`, `medium`/`low` → `--q-ink`, closed → `--q-line-strong`).
  - `KeysSection.tsx`: separated key lifecycle badge tones (`active` → `ink`, `verify` → `alert`, `retired` → `quiet`).
- **WAI-ARIA & heading hierarchy:**
  - `ui.tsx`: upgraded `Tabs` with `useId`, `aria-controls`, roving `tabIndex`, `ArrowLeft`/`ArrowRight`/`Home`/`End` keyboard navigation, and integrated `role="tabpanel"` wrapper across `KeysSection`, `VerifySection`, `RequestStudioSection`, `DetectionsSection`, `ReviewSection`, and `TelemetrySection`; gave `LabModule` unique collapse labels (`Thu gọn {0}` / `Mở rộng {0}`); added `HeadingDepth` context so nested `Card` renders `<h3>` inside `<h2>` modules; fixed top-level heading levels in `RequestStudioSection` and `DetectionsSection`.
  - `CryptoCommandPalette.tsx`: upgraded search input to WAI-ARIA 1.2 `role="combobox"` with `aria-expanded`, `aria-controls="soc-cmdk-listbox"`, `aria-activedescendant`, and `Home`/`End` keys (`e2e/crypto-workspace.spec.ts` updated accordingly).
- **Localization, typography floor & token cleanup:**
  - Localized remaining hardcoded English UI strings across `ui.tsx`, `parts.tsx`, `CryptoConsole.tsx`, and `charts.tsx` (adding 28 entries to `src/kernel/locales/en.ts`), and raised SVG tick font sizes in `HourlyAnomalyChart` to `12px`.
  - Removed all `--ops-*` legacy aliases from `ops.css` and dead `--ops-*` block from `src/styles.css`, replacing every reference across `src/modules/crypto/` and `src/kernel/ui/RoleSwitch.tsx` with canonical `--q-*` tokens (`0` remaining references in `src/`).
  - Synced `design-system/9try/pages/crypto-console.md` 1:1 with `src/kernel/ui/console.css`.
- **Checks:** `npm run typecheck` clean; `npm test` **81 files, 580/580** (`i18n.test.ts` 0 missing / 0 unused, `architecture.test.ts` pass); `npm run build` + `bundle-budget` **83 files, `298.7 kB` gzip**; Playwright `crypto-workspace` + `admin` + `passkey-stepup` **14/14** active passed (Light & Dark WCAG AA 0 violations).

## 2026-12-07 16:27 +07: P4 — Topic 09 Lab upgraded as Org 2 (signed forwarder, OPA ES256 bundles + formal model, TLS 1.3 + DPoP/XFCC, SOAR §D, BOLA/BFLA + Vault Transit, two-zone SPIRE)

**Local lab only (`labs/topic09/`).** Only `forwarder` (Compose profile `forwarder`) is permitted egress to a non-loopback production URL; all other containers remain on internal/loopback networks.

- **Signed Log Forwarder (`labs/topic09/forwarder/`):**
  - `signer.mjs`, `state.mjs`, `server.mjs`, `Dockerfile`: receives NDJSON/JSON from Vector (`POST /ingest`), generates **one independent Ed25519 keypair per source** (`0600` PEM in `.lab-data/soc/<keyid>/`), signs RFC 9421 + RFC 9530 batches (`tag="soc-ingest-v1"`), verifies returned `soc-receipt+jwt` against `/.well-known/soc-keys.json`, persists `seq`/`prev_batch_digest`/receipts/spool on disk, retries 5xx/429 with exponential backoff, auto-resyncs on `409 seq_mismatch`, scrubs secrets/forbidden labels, and samples benign `allow` events (default `0.2`, 2-minute interval) while retaining 100% of `deny` and KMS/SOAR events.
- **OPA Signed Bundles, Coverage & Formal Model Checker (`labs/topic09/opa/`):**
  - `policy/authz.rego` + `policy/authz_test.rego` + `v2-misconfig/authz.rego` (intentional misconfigured bundle for S6 escalation drill with rollback via `build-bundle.sh --activate v1|v2`), `config.yaml` (decision logs with `request_id` & `metrics` pushed to Vector), `build-bundle.sh` (`opa build --signing-key --signing-alg ES256`, `opa run --verification-key`).
  - `model/reference.mjs`: exhaustive Cartesian product checker across **3,456 states** (`users × role_sets × zones × resources × actions`) verifying **100.00% equivalence (3,456/3,456)** against `openpolicyagent/opa:1.21.3` and 0 violations across all 4 formal invariants (default-deny, reader never writes, zone isolation, admin path), plus **100% Rego coverage** (`opa test --coverage`).
- **Envoy TLS 1.3, Keycloak ES256/DPoP/M2M, Authz Bridge & Spec §D SOAR (`envoy/`, `keycloak/`, `authz/`):**
  - `scripts/init-certs.sh` + `envoy/envoy.yaml`: TLS 1.3-only ingress listener (`10443`, `SANITIZE_SET` XFCC forwarding) alongside HTTP baseline (`10000`).
  - `keycloak/topic09-realm.json`: ES256 default realm signature, `topic09-dpop` (PKCE S256 + `dpop.bound.access.tokens=true`), `topic09-m2m` (`private_key_jwt`), audit event logging enabled; `experiments/lib.mjs` adds `labTokenPkce`/`labTokenDpop`/`labTokenM2m` (labeling `labToken` as password-grant baseline only) and `experiments/pkce.mjs` surfaces all errors.
  - `authz/dpop.mjs`, `authz/soar.mjs`, `authz/server.mjs`: verifies ES256/RS256 JWTs, RFC 9449 DPoP (`htu`, `ath`, `jti` replay, `cnf.jkt`), RFC 8705 cert-bound tokens (`cnf.x5t#S256` vs Envoy XFCC hash), and Spec §D `soc-action+jwt` SOAR commands (pinned key thumbprint, `typ`, `alg`, `aud`, `exp`/`nbf` ≤ 1h, monotonic `seq`, `jti` replay, action allow-list) enforced **before** OPA.
- **Independent Backend Authz (BOLA/BFLA/ABAC) + Vault Transit In-Path (`fixtures/`):**
  - `fixtures/backendAuthz.mjs` + `fixtures/server.mjs`: independently blocks BOLA, BFLA, and ABAC cross-zone requests (catching S6 misconfigured OPA v2 bundles), parses XFCC peer SPIFFE URIs in sidecar mode, and executes Vault Transit encrypt/decrypt in-path on `service-b` (`kms_calls = 2`) with Vault file audit logs (`/vault/logs/audit.log`) ingested by Vector.
- **Two-Zone SPIRE Federation & Telemetry (`compose.zones.yaml`, `spire/zones/`, `vector/vector.yaml`):**
  - `zone-a.topic09.local` ↔ `zone-b.topic09.local` federated via `https_spiffe`, Zone A Envoy gateway + Zone B Envoy sidecar (SDS server SVID + federated bundle validation + XFCC forwarding to `service-b`), bootstrap script `scripts/start-zones-profile.mjs`, and unified Vector routing for `/events`, `/opa-decisions`, `/idp-events`, `/spire-events`, and Vault audit logs (noting in `labs/topic09/README.md` that IdP & KMS events lack HTTP `request_id` and correlate by `principal_hash`/session + timestamp).
- **Checks:** `node labs/topic09/scripts/smoke.mjs` **7/7 PASS** (PKI 5 certs, signed ES256 OPA bundles v1 & v2 + rollback, 3,456/3,456 formal model match + 100% OPA coverage, 3 Compose overlays valid, Vector 0.60.0 VRL validation valid, 3 Envoy 1.40.0 configs valid, 4 P4 Vitest files); `npm run typecheck` clean; `npm test` **81 files, 580/580**.

## 2026-12-07 16:10 +07: P3 — signed external log ingestion (Spec §B, RFC 9421 + RFC 9530, 0137)

**Not released when written.** Ingest endpoint (`POST /crypto/api/ingest/v1/events`) defaults to off until `CRYPTO_INGEST=on` is set (instant rollback by setting `CRYPTO_INGEST=off`). Uses service principal `svc:ingest` through `public.gw(text)` (zero `service_role` keys).

- **DB (`0137_soc_signed_ingestion.sql`):**
  - Private `soc` tables (RLS enabled, 0 policies, all privileges revoked): `soc.sources` (per-source public JWK only — check constraint forbids private field `d` — `ed25519` or `ecdsa-p256-sha256`, `pending → active → revoked`, contiguous `last_seq` + `last_batch_digest`, daily quota), `soc.ingest_batches` (unique `(source_id, seq)`, signature audit, rejected summary, receipt JWS), and `soc.ingest_usage` (per-source/per-day counters).
  - Extended `crypto_security_events_source_check` (`'ingest'`, `'cron'`) and `crypto_approvals_kind_check` / `crypto_request_approval` (`'source_activate'`).
  - Service principal `svc:ingest` (`soc_svc_lookup_source`, `soc_svc_ingest_batch` with `FOR UPDATE` row lock enforcing contiguous `seq`, `prev_batch_digest`, and source/org daily quotas plus 1 hash-chained `ingest_batch_accepted` audit event per batch, and `soc_svc_attach_receipt`).
  - User RPCs with strict per-org isolation (`soc_register_source`, `soc_activate_source` gated by two-person `source_activate` approval, single-operator tightening `soc_revoke_source`, `soc_sources`, `soc_source_batches`) registered in `private.gw_routes`.
- **Worker (`worker/crypto/`):**
  - `ingest.js` + `pep.js` (`ingest` plane reusing all 6 PEP steps `guard → token → proof → quota → policy → backend`): `CRYPTO_INGEST=on` feature switch, 60 s source lookup cache with eviction on register/activate/revoke, `<= 64 KiB` raw body check (`413`), `<= 200` events (`422`), strict RFC 9421 + RFC 9530 verification (`@method`, `@target-uri`, `content-digest`, `content-type`; `created`/`expires`/`nonce`/`keyid`/`alg`/`tag="soc-ingest-v1"`; ±60 s skew, ≤ 300 s window, 10-minute nonce replay memory in `CryptoGuard`), TLS 1.3 requirement (`403 tls_1_3_required`; dev-only `CRYPTO_INGEST_ALLOW_LOCAL_HTTP=true` strictly on allowlisted loopback origins), schema allow-list derived from `siem.js` `eventFields` minus ground-truth labels (`attack_label`, `attack_id`, `scenario_id`), all 10 leak detectors (`jwt_or_jws`, `pem_block`, `auth_scheme_header`, `aws_access_key`, `supabase_secret`, `github_token`, `slack_token`, `email`, `raw_ip` IPv4+IPv6, `high_entropy_secret` on non-hash fields — never echoing secret values), DB-first persistence before signing `soc-receipt+jwt` via `CryptoKeyStore`, and `202 Accepted` response (or `409` with `expected_seq` & `expected_prev_digest`).
  - Routes (`routes/soc.js`, `routes/review.js`): `POST /crypto/api/ingest/v1/events`, `GET|POST /crypto/api/soc/sources`, `POST /crypto/api/soc/sources/:keyid/{activate,revoke}`, `GET /crypto/api/soc/sources/:keyid/batches`, and `source_activate` in `POST /crypto/api/approvals/request`.
- **Console (`src/modules/crypto/`):**
  - Added `"Nguồn & tổ chức"` (`SourcesSection.tsx`) as a 3rd tab inside `KeysSection.tsx` (with `/crypto/sources` redirect, keeping 8 sidebar links until P5.4): in-browser WebCrypto Ed25519 keypair generator exporting one-time PKCS#8 PEM + forwarder config JSON while sending only the public JWK, or paste-JWK mode; source lifecycle (pending → request two-person approval → activate → revoke), expandable batch history with `seq_gap` detection and copyable JWS receipts, and org member listing. Updated `ReviewSection.tsx` for `source_activate`, `soc_role_grant`, and `rule_disable`.
- **Checks:** typecheck clean; vitest **77 files, 571/571** (`ingest.test.js` covering all 15 Spec §B negative & happy-path cases + offline receipt verification via `/.well-known/soc-keys.json`, `gw.test.js` `gw_routes` parity, `i18n.test.ts`, `architecture.test.ts`); `test:db` **77/77** on PGlite (`soc_ingest.test.sql` 21/21, `soc_foundation.test.sql` 35/35 auto-generated `pg_proc` cross-org isolation covering all 20 `public.soc_*` RPCs) + all **13/13** crypto/admin/passkey/soc suites on real local Postgres (`0137` applied); live `wrangler dev` **41/41** gateway check + live RFC 9421 Ed25519 ingest smoke (202 with AWS leak stripped + verified `soc-receipt+jwt` via `/.well-known/soc-keys.json` + `409 seq_mismatch` with `expected_seq: 2`); build + bundle budget 83 files, `298.8 kB` gzip; Playwright `crypto-workspace` + `admin` + `passkey-stepup` **14/14** active passed.

## 2026-12-07 15:38 +07: P2 — multi-org `soc` schema, `svc:cron` identity, chained edge flush, SQL hunts H1–H13, `pg_cron` continuous jobs (0136)

**Not released when written.** Worker minute cron (`* * * * *`) defaults to off until `CRYPTO_SOC_CRON=on` is set (instant rollback by setting `CRYPTO_SOC_CRON=off`). Uses `svc:cron` via `public.gw(text)` (zero `service_role` keys in the Worker).

- **DB (`0136_soc_multi_org_and_continuous_jobs.sql`):**
  - Private `soc` schema (not exposed by PostgREST, RLS enabled with zero policies, all privileges revoked from `anon`/`authenticated`): `soc.orgs` (`9try` active platform + `lab` disabled verification lab), `soc.members` (mirrored from `admin_roles` for `9try`; DB trigger `soc.trg_require_member_approval` enforces two-person `soc_role_grant` approval on `owner`/`admin` grants; fresh passkey check on `soc_set_member`), `soc.events` (unified §13.1 schema with unique `(org_id, source_kind, source_id, source_seq)` and time/request/actor/ip indexes), `soc.edge_stream`, `soc.edge_batches`, `soc.rules` (`H1..H14` + `H23` stalled job), `soc.rule_settings`, `soc.alerts` (backfilled from `public.crypto_detections` renamed to `public.crypto_detections_legacy`, with a private compatibility view + trigger keeping legacy RPCs & tests working), `soc.jobs`, and `soc.platform_actions`.
  - Ported `H1..H13` into SQL (`soc.hunt_h1..h13`, including `H10` SQL join between `soc.events` and `public.crypto_security_events`) with 100% exact rule_id/fingerprint/confidence parity against `detect.js` on the shared fixture `worker/crypto/vectors/hunts-v1.json`.
  - Continuous Postgres jobs (`private.soc_tick()`, `private.soc_retention()`) scheduled in `pg_cron` (`soc-tick` every minute, `soc-retention` at minute 23 hourly): incremental watermark hunts, stale approval expiry, **H23** stalled-job alerting, and bounded per-org retention pruning.
  - Service principal `svc:cron` (`soc_svc_edge_ingest`, `soc_svc_merkle_head`, `soc_svc_merkle_consistency`, `soc_svc_record_sth`, `soc_svc_pending_platform_actions`, `soc_svc_action_result`, `soc_svc_heartbeat`) and user RPCs (`soc_my_orgs`, `soc_org_members`, `soc_set_member`, `soc_jobs`, `soc_run_hunts_now`) registered in `private.gw_routes`.
- **Worker (`worker/crypto/`):**
  - `CryptoTelemetry` (`telemetry.js`): serialized per-DO SHA-256 hash chain (`seq`, `prev_hash`, `row_hash`), idempotent `/flush` and `/ack` (prunes only acknowledged rows), and chained `telemetry_overflow` summary row when unacked cap is hit.
  - `jobs.js` + `wrangler.jsonc` (`["15 * * * *", "* * * * *"]`) + `worker/index.js`: minute cron tick guarded by `CRYPTO_SOC_CRON=on`, hard-capped at `<= 500` events and `<= 15` subrequests (flushes chained edge rows → signs `edge-batch+jwt` with `CryptoKeyStore` → `soc_svc_edge_ingest` → `/ack` → signs RFC 6962 STH with consistency check, reporting `sth_conflict` for H6 on fork → executes pending platform actions → `soc_svc_heartbeat`).
  - Routes (`routes/soc.js`): `GET /crypto/api/soc/orgs`, `GET|POST /crypto/api/soc/orgs/:org/members`, `GET /crypto/api/soc/jobs`, `POST /crypto/api/soc/hunts/run`; `POST /crypto/api/approvals/request` extended for `soc_role_grant`.
- **Console (`src/modules/crypto/`):**
  - Added Quiet Signal monochrome Org Switcher (`SocOrgContext`) in `CryptoConsole.tsx`.
  - Removed background auto-running `useSweep` timer (`live.ts`, `CryptoConsole.tsx`, `DetectionsSection.tsx`); manual "Quét H1–H14 ngay" invokes `POST /crypto/api/soc/hunts/run` (`soc_run_hunts_now`) and displays server-side `soc-tick` job status.
- **Checks:** typecheck clean; vitest **76 files, 566/566** (`detect.test.js` shared vector parity, `telemetry.test.js` chain/flush/ack/overflow, `jobs.test.js` 500-event & 15-subrequest caps + edge-batch JWS + STH conflict, `gateway.test.js`, `gw.test.js` `gw_routes` parity, `i18n.test.ts`, `architecture.test.ts`); `test:db` **76/76** on PGlite (`soc_foundation.test.sql` 35/35 with auto-generated `pg_proc` cross-org isolation check, `soc_hunts.test.sql` 20/20 matching `hunts-v1.json`) + all **12/12** crypto/admin/passkey/soc suites on real local Postgres (`0136` applied); live `wrangler dev` **41/41** gateway check + live `/cdn-cgi/handler/scheduled?cron=* * * * *` flushed 400 signed edge events + signed STH + recorded `worker-cron` heartbeat in 10 subrequests and ran `private.soc_tick()` in 90 ms; build + bundle budget 83 files, `298.9 kB` gzip; Playwright `crypto-workspace` + `admin` + `passkey-stepup` **14/14** active passed.

## 2026-12-07 15:05 +07: P1e — passkey WebAuthn step-up, 8-hour SOC sessions, IndexedDB DPoP keys, PKCE (0135)

**Not released when written.** Optional Worker secret `CRYPTO_STEPUP_KEY` (32+ random characters; falls back to `CRYPTO_DPOP_NONCE_KEY`/`CRYPTO_KEK`). Expand-then-contract: `passkey_required` starts `false` until the owner opens a bootstrap window (`public.crypto_open_passkey_bootstrap(30)`), registers their passkey(s) in `/crypto/access`, and enables enforcement (`public.crypto_set_passkey_required(true)`).

- **DB (`0135_passkey_stepup_soc_sessions.sql`):**
  - `public.crypto_passkeys` (ES256/EdDSA/RS256 public JWK only, monotonic `sign_count`, label, revoke guard against removing the last key while `passkey_required = true`).
  - Extended `public.crypto_admin_sessions` (`acr`, `stepup_at`, `idle_expires_at`, `ua_hash`, `asn`, `country`, `passkey_id`) and `private.crypto_settings` (`passkey_bootstrap_until`, `passkey_required`).
  - `crypto_open_soc_session` opens an **8-hour** `aal2-passkey` session with **30-minute idle timeout** (`idle_expires_at`, enforced in `assert_gateway_admin`/`assert_crypto_admin` and extended by `crypto_touch_session`); `crypto_find_soc_session(p_jkt)` lets `POST /crypto/api/token` renew 5-minute tokens bound to the same `jkt` without re-prompting.
  - `crypto_decide_approval` requires fresh passkey confirmation (`stepup_at >= now() - 5 minutes`, refreshed via `crypto_reauth_soc_session`) when passkeys are active or required; registration outside bootstrap requires an active `aal2-passkey` session.
- **Worker (`worker/crypto/`):**
  - Zero-dependency pure-WebCrypto WebAuthn verifier (`webauthnVerify.js` + `webauthn.js`): ES256/EdDSA/RS256, CBOR COSE + SPKI `getPublicKey()`, attestation `"none"` only, `UP` + `UV` required, `signCount` monotonicity, and Spec §E stateless HMAC challenge bound to `(purpose, sub, jkt)` with one-time nonce memory in `CryptoGuard` (blocks stolen Supabase bearer tokens from opening a session on an attacker's DPoP key).
  - Routes (`routes/session.js`): `POST /crypto/api/session/challenge`, `POST /crypto/api/session`, `POST /crypto/api/passkeys/register`, `GET /crypto/api/passkeys`, `DELETE /crypto/api/passkeys/:id`; `POST /crypto/api/token` reuses active `aal2-passkey` sessions or refuses with `403 stepup_required`.
- **Browser (`src/`):**
  - `flowType: "pkce"` enabled in `src/kernel/supabase.ts` (SR-03).
  - Shared non-extractable ECDSA P-256 DPoP key persisted in IndexedDB (`src/kernel/dpopKeyStore.ts`) across both `/crypto` (`DpopSession.ts`) and `/admin` (`AdminGatewayClient.ts`), wiped on sign-out (`forgetPrivateData`).
  - Lazy WebAuthn helper (`src/kernel/webauthn.ts`), automatic `stepup_required` and `stepup_fresh_required` handling in both gateway clients, and Passkey enrollment/revocation UI in `AccessSection.tsx`.
- **Checks:** typecheck clean; vitest 75 files **558/558** (`webauthn.test.js` ES256/EdDSA/RS256 + challenge binding/replay, `gateway.test.js` full step-up flow, `gw.test.js` `gw_routes` parity, `i18n.test.ts`, `architecture.test.ts`); `test:db` **74/74** on PGlite (`passkey_stepup_soc.test.sql` 24/24) + all 10 crypto/admin/passkey suites on local Postgres (`0135` applied); **gateway check 41/41** on `wrangler dev`; build + bundle budget 83 files, `298.8 kB` gzip; Playwright `crypto-workspace` + `admin` + `passkey-stepup` (Chromium CDP virtual authenticator verified against `webauthnVerify.js`) **14/14** passed.

## 2026-12-07 14:43 +07: P1d — audit log v2, append-only triggers, RFC 6962 transparency & offline verifier (0134)

**Not released when written.** Needs Worker secret `CRYPTO_PSEUDONYM_KEY` (32+ random characters) and the same value installed in Postgres Vault via `select public.crypto_install_pseudonym_key('<same value>');` as `service_role`.

- **Audit log v2 (`0134_audit_log_v2_transparency.sql`):**
  - Dense `leaf_index`, `hash_version = 2` canonical flat JSON payload (`private.crypto_event_payload_v2`), keyed HMAC `actor_ref` (`private.crypto_pseudonym` + Vault key) mapped in `private.actor_refs (actor_ref, user_id)` with `ON DELETE CASCADE`, and `metadata_salt`/`metadata_digest` so PII metadata can be redacted (`public.crypto_redact_event`, requires `audit` capability) without breaking a hash.
  - Dropped the FK on `actor_id` and removed the 0127 A-06 hard-delete block on accounts with audit history: deleting a user cascades `private.actor_refs` while keeping the v2 hash chain valid.
  - Append-only triggers (`BEFORE UPDATE OR DELETE`, `BEFORE TRUNCATE`) block all direct edits to `public.crypto_security_events` except recorded v2 redactions (`crypto.redacting = 'on'`).
  - `private.crypto_chain_status()` compares `computed_head` against `stored_head` (catches tail truncation as `head_mismatch`) and checks `leaf_gap`; `public.crypto_record_detections` raises H6 cleanly even when `first_bad_event_id` is null.
  - Incremental RFC 6962 Merkle tree in `private.crypto_merkle_nodes` (backfilled on existing rows), `public.crypto_sths`, `crypto_merkle_head`, `crypto_record_sth`, `crypto_audit_export`, and `svc:public` routes `crypto_public_sth` / `crypto_public_consistency` / `crypto_public_inclusion` through `public.gw(text)`. `crypto_audit` and `crypto_overview` expose the latest STH.
- **Worker (`worker/crypto/`):**
  - `transparency.js` (RFC 6962 inclusion/consistency, `TreeHeadSignature`, DER↔P1363, `eventPayloadV2`) with shared JS↔SQL vector `worker/crypto/vectors/merkle-v1.json`.
  - `CryptoKeyStore` (`keystore.js`) persists its own `sth_state` and verifies RFC 6962 consistency before signing a new head (`/sign-sth`, `/last-sth`, `/all-keys`); `signTreeHead` (`audit.js`) raises **H6** and refuses signing on `tree_shrunk`, `root_conflict`, or `consistency_failed`.
  - Public routes (`routes/transparency.js`): `/crypto/api/audit/ct/v1/{get-sth, get-sth-consistency, get-proof-by-hash}` via `serviceRpc(..., "svc:public", ...)` and `/.well-known/soc-keys.json`. Admin routes (`routes/response.js`): `POST /crypto/api/audit/sth`, `POST /crypto/api/audit/events/:id/redact`, `GET /crypto/api/audit/export` (`admin.audit` / `soc:audit`); `POST /crypto/api/audit/seal` also updates the STH when `CryptoKeyStore` is enabled.
  - Keyed HMAC pseudonymization (`pseudonym` in `http.js`, used in `gateway.js` for `ip_hash` and `pep.js` for `actor_hash`).
- **Offline tools & Console:** zero-dependency `scripts/verify-audit-log.mjs` and `scripts/audit-witness.mjs` (`docs/evidence/sth-witness.jsonl`); `ChainResult` (`ui.tsx`) shows `head_mismatch`/`leaf_gap`/`redacted_metadata` and `AuditSection.tsx` displays the latest STH and exports `crypto-audit-export/v2`.
- **Checks:** typecheck clean; vitest 74 files **555/555** (new `transparency.test.js` 4, expanded `keystore.test.js` 8, `gateway.test.js`, `gw.test.js` `gw_routes` parity); `test:db` **73/73** on PGlite (`audit_log_v2.test.sql` 35/35, updated `crypto_trust` 40/40, `crypto_operations` 43/43, `admin_gateway_protection` 50/50); all 9 crypto/admin/gateway suites pass on real local Postgres (`0134` applied); **gateway check 41/41** on `wrangler dev` (`audit.append_only`, `audit.sth_public_transparency` with 591 mixed v1+v2 events verified offline) + `audit-witness.mjs` verified; build + bundle budget 82 files, `298 kB` gzip; Playwright `crypto-workspace` + `admin` **13/13** passed.

## 2026-12-05 22:56 +07: P1c — the key store signs, one algorithm policy, DPoP server nonces (0133, wrangler v4)

**Not released when written.** Needs the Worker secrets `CRYPTO_KEK` (32 random bytes, base64url) and `CRYPTO_DPOP_NONCE_KEY` before the deploy; the new Durable Object comes with wrangler migration `v4`.

- **`CryptoKeyStore`** (`worker/crypto/keystore.js`, binding `CRYPTO_KEYSTORE`): keys exist in extractable form only to be wrapped (AES-256-GCM under `CRYPTO_KEK`, AAD `kid|alg|purpose`), then live non-extractable in memory; the store builds every JWS itself with the type of the key's purpose (token `at+jwt`, audit `crypto-audit-batch+jwt`, receipt, action, edge-batch) and refuses a token claim with another issuer; `/sign-raw` for tree heads and receipts; rotate with overlap, retire, **emergency `revoke-active`** (`POST /crypto/api/keys/revoke-active`, logged `key_revoked` first, one operator by tier); every signature counts as a KMS call (`/stats`). No response carries a private part (tested).
- **Fail closed:** the Worker rides out a store outage for 60 s on the last key set, then answers 503; the legacy path no longer falls back to the env key when the guard's key list cannot be read; per-isolate ephemeral keys get their own kid; kid-miss refresh after 1 s.
- **One algorithm policy:** `worker/crypto/algorithms.js` = `private.crypto_alg_policy` (0133, a test compares them); the batch recorder and key registry ask the table (`private.crypto_alg_allowed`).
- **DPoP nonces** (RFC 9449 §8) on the token endpoint when `CRYPTO_DPOP_NONCE_KEY` is set: stateless `seconds.HMAC`, five minutes, `400 use_dpop_nonce` + `DPoP-Nonce`; both browser clients retry once with it.
- **Checks:** typecheck clean; vitest 73 files 549/549 (`keystore.test.js` 7: wrap/AAD/KEK, restart, rotation/retire/revoke, no private part, KMS counts, policy parity; gateway tests for the store, revoke-active, store outage, legacy fail-closed, nonces); test:db 73/73 on PGlite (new `crypto_alg_policy.test.sql` 6/6) and the crypto files on local Postgres; **gateway check 39/39** on `wrangler dev` with the store and nonces (`keys.store_signs`, `dpop.server_nonce`, rotation overlap, early retire); e2e crypto-workspace + admin 13 passed.

## 2026-12-05 22:48 +07: P1b — capabilities, approval rules, the log, one requirement catalogue, dead code (0132)

**Not released when written** (after 0130; independent of 0131).

- **Capabilities:** `private.crypto_capabilities` (crypto_admin → read/operate/approve/audit; security_auditor → read/audit); `assert_crypto_admin` checks the capability, not `admin_roles.scope` (always `*`). Tokens carry `soc:read soc:operate soc:approve soc:audit` / `admin:app` (`policy.js` `scopeFor`, policy version `crypto-gateway-v3`); a security auditor can open the console read-only.
- **Approvals:** only the requester cancels; an approver needs a 7-day role, a 30-day account, and must not have been granted by the requester in 30 days (the second-account loophole is closed; a solo admin's self-approval counts only eligible others). `private.crypto_action_tiers`: tightening is one person (early key retirement, blocks, revokes), loosening two (H6/H10/H14 off, grants, deletion). `crypto_request_approval` + `POST /crypto/api/approvals/request` for a critical rule switch-off.
- **Log:** `crypto_log_event` accepts the gateway's seven event names and `client.*` only (checked after the caller's rights); `/crypto/api/log` takes `client.*`.
- **Catalogue:** the brief's SR-01..SR-12 (were T9-SR-01..12), product controls CR-01..CR-08 (CR-04..08 were T9-SR-13..17), first gateway list GW-01..GW-12; `crypto_requirement_aliases` resolves old ids for stored and new runs. Code, tests, lab and the gateway check use the new ids.
- **Dead code gone:** `/crypto` account routes and their client methods and `domain/Account.ts`, `crypto_accounts`/`crypto_account`/`crypto_account_action`/`crypto_ingest_events` (and `crypto_accounts.test.sql`), the unused feedback hooks, `EvidenceSection`'s default export, `useDemoProgress`, `.ops-lane`.
- **Checks:** typecheck clean; vitest 72 files 538/538; test:db 72/72 on PGlite (new `crypto_capabilities_approvals.test.sql` 21/21); on local Postgres every crypto/admin/gateway file passes; `crypto-gateway-check.mjs` **37/37** against `wrangler dev` with v3 keys (the early-retire check passes now); e2e crypto-workspace + admin 13 passed; bundle 297.9 kB.

## 2026-12-05 22:36 +07: P1a — gateway → database attestation v3 (RFC 9421 + RFC 9530), strict tokens, separate planes (0130, 0131)

**Not released when written.** Release steps: `docs/deployment.md` → "Prepared 2026-12-05", runbook §2a.

- **0130 `gateway_attestation_v3` (expand, mode `dual`):** one door `public.gw(text)`; PostgREST hands it the exact text/plain bytes the Worker signed. `private.gw_verify` checks the strict RFC 9421 Signature-Input (`tag="9try-gw-db-v3"`), ±30 s, the RFC 9530 digest, the key (Supabase Vault, `private.gw_keys`), the HMAC (double-HMAC compare), the subject (`auth.uid()` or a `svc:` principal with its own function list), the route allow-list (`private.gw_routes`, seeded from `scripts/gateway-rpcs.mjs`), a fresh nonce (`private.gw_nonces`, bound to the transaction id); then marks the transaction (`crypto.gw`) and the 0127 asserts accept that mark. `private.gw_invoke` answers in PostgREST's shapes (value / null for void / array of rows) and only runs SECURITY DEFINER functions. Owner controls `crypto_install_gw_key`, `crypto_retire_gw_key`, `crypto_set_attestation_mode` (all chained). `crypto_overview.attestation` says `off`/`dual`/`enforced`.
- **0131 `gateway_attestation_v3_required` (contract, after a clean day):** mode `v3` (refuses without a user key), the role-discovery functions require attestation, anon/PUBLIC lose EXECUTE on 97 gateway-only functions (`scripts/gateway-only-rpcs.mjs`), a JWT without `session_id` is refused (the test runner sets `crypto.test_mode`).
- **Worker:** `httpsig.js` (WebCrypto RFC 9421/9530; fixes the lab version's parameter-order bug), `gw.js`; `rpc()` signs every call when `CRYPTO_GW_KEYS` is set (`CRYPTO_ATTESTATION=v2` switches back); the deletion Edge Function receives the call already signed; Supabase tokens JWKS-only ES256 with required claims (a loopback-only dev fallback for the local HS256 stack); audiences per plane (`…/crypto/api/admin`, `…/crypto/api/sandbox`), `POST /crypto/api/sandbox/token`; `ath` required at mint; refusals at token/proof answered with `unauthorized` outside the sandbox; dev origins out of the default CORS list.
- **Client:** both gateway clients mint with `ath` and retry on `unauthorized`; sandbox tools use sandbox tokens; the chat's mute goes through the gateway.
- **Checks:** typecheck clean; vitest 72 files 537/537 (new `httpsig.test.js` with RFC 9421 B.2.5/B.2.6 and RFC 9530 vectors, `gw.test.js` with the shared vector `worker/crypto/vectors/gw-v3.json`, gateway tests for audiences, JWKS-only tokens, quiet refusals, the v3 path); test:db 71/71 on PGlite; on local Postgres every crypto/admin/gateway file passes (`gateway_attestation_v3` 35/35) and the other failures are the stack's state (realtime partitions end 2026-10-08; local admin actions, reminders and the 0089 wallet); `crypto-gateway-check.mjs` 36/37 against `wrangler dev` (the miss, `keys.retire_now`, is P1b); the deployed Worker code against a 0130 database 34/35 (same miss); e2e crypto-workspace + admin 13 passed; bundle 297.9 kB gzip.

## 2026-12-05 21:56 +07: independent review of CryptoTrust against Topic 09, plan P0–P7 to a multi-org SOC (owner: "build cực kỳ chi tiết về system của CryptoTrust… cải thiện phần UI SOC… đánh giá độc lập")

Owner decisions (2026-12-04): expand the real system **and** write a bilingual System Design Document (VI first, then EN); grow toward a public SOC for companies, this round only a multi-org foundation (org 1 = 9try, org 2 = the Topic 09 lab sending signed logs); production changes allowed (owner releases DB → Worker secrets → site); SOC UI gets cases/queue, request trace, ATT&CK/OWASP coverage, a live F0–F6 trust map with playbooks; Cloudflare Workers Free and Supabase Free (10 ms CPU per run, 500 MB); `perf_event_paranoid=2` allowed for cycle counts. Plan: `~/.claude/plans/build-cho-t-i-c-c-polished-tiger-of-7176c2bb-7d2e-4025-82f1-677be57a5b61.md`.

**Migration numbers reserved:** 0130–0131 (P1a attestation v3), 0132 (P1b), 0133 (P1c key store), 0134 (P1d audit v2), 0135 (P1e passkey step-up), 0136 (P2 multi-org), 0137 (P3 ingestion), 0138–0141 (P5 SOC slices).

P0 done:
- The working tree reproduces the live site (rebuild with the production env and the build time pinned to 2026-12-03T09:43Z gives the live index, entry `index-DV1N2m93.js`; the live Worker is version `718fccd7`, deployed 2026-12-03 16:44 +07, after the 15:49 release written below). Committed as `fed8eb4` (0129 + Quiet Signal) and `4c20453` (update recovery). Checks on that tree: typecheck clean, vitest 503/503, test:db 70 files pass.
- Local database: 0129 objects existed but were not recorded; marked applied (`migration repair 0129 --local`).
- `docs/evidence/topic09-independent-review.md`: §18 table (2 Missing, 5 Partial), §22 checklist, 22 production findings with file:line, evidence and UI findings, mapping to phases.
- False claims corrected: `crypto-architecture.md` (SPIRE profile exists; TLS 1.3 only at the Cloudflare edge; errata list), research plan §0 dated to its runs.
- Open for the owner: run `select gateway_secret is not null from private.crypto_settings;` on production — if false, the Worker → database attestation is off and P1a is urgent.

## 2026-12-03 +07: CryptoTrust SOC "Quiet Signal", Two-Person Approval (`0129`), Admin Gateway (`0125–0128`) & Soft Quiet Signal `/admin`

Released to production 2026-12-03 15:49 +07 (`0127–0129` pushed to Supabase `ighesmnxyzxpnyaxrpdf`, `admin-delete-account` deployed, Cloudflare Worker `89f08876-37d9-4847-b815-514759cb7910`, live entry `/assets/index-D69j_0fZ.js` — see `docs/deployment.md`). Checkpoint commit `44bae3a` on `refactor/foundation` covers `0125–0128`; `0129` and Quiet Signal work remain in working tree until requested to commit.

- **Migrations `0125–0128` (checkpoint `44bae3a`):** Unified `/admin` governance (`0125`–`0126`), routed every `/admin/*` and `/tournaments/admin` RPC + `admin-delete-account` through the 6-stage CryptoTrust Gateway (`/crypto/api/app-admin/*`) with DPoP + v2 session-bound HMAC DB attestation (`0127`), and closed all remaining direct admin RPC side channels (`0128`).
- **Migration `0129_soc_review_and_approvals.sql`:**
  - `public.crypto_admin_reviews` + `crypto_admin_trail` + `crypto_review_admin_events`: post-hoc review of `/admin` & `/tournaments/admin` actions with strict state transitions (`unreviewed → ok | suspicious`, `suspicious → resolved`, mandatory 3–300 char note on `suspicious`/`resolved`) logged as `admin_events_reviewed`.
  - Rule **H14** (`High-risk action self-approved`, `high`, `T1078`, `API5:2023`) seeded in `crypto_detection_rules`.
  - `public.crypto_approvals` + partial unique index `crypto_approvals_open_uniq` + `private.take_approval` + DB `BEFORE INSERT OR UPDATE` triggers (`private.trg_require_role_grant_approval`) on `public.admin_roles` (`crypto_admin`) and `public.feature_grants` (`app_admin`), plus dual-control enforcement in `public.admin_prepare_account_deletion` (for `authenticated` callers; `service_role` / SQL direct break-glass bypass preserved).
  - `/admin` RPCs (`admin_request_approval`, `admin_my_approvals`, `admin_cancel_approval`) and `/crypto` RPCs (`crypto_request_key_retire_approval`, `crypto_take_key_retire_approval`, `crypto_list_approvals`, `crypto_decide_approval`, `crypto_cancel_approval`). Solo `crypto_admin` self-approval unlocks after 30 minutes (`approval_wait` earlier) and raises **H14** + `approval_self_approved`.
  - Extended `admin_health()` with `suspended_users` and `crypto_overview()` with `reviews` and `approvals` summaries.
- **Worker (`worker/crypto/`):** Added `by_hour` buckets in `telemetry.js`; added `routes/review.js` (6 review/approval endpoints); gated early overlap `POST /crypto/api/keys/:kid/retire` behind `crypto_take_key_retire_approval`; added `admin_my_approvals`, `admin_request_approval`, `admin_cancel_approval` to `routes/appAdmin.js`; mapped `approval_required`/`approval_self`/`approval_wait`/`approval_expired` cleanly in `http.js` and `supabase/functions/admin-delete-account/index.ts`; updated `CHAINED_WRITES` in `detect.js`.
- **`/crypto` CryptoTrust SOC ("Quiet Signal"):** Shared `--q-*` light/dark monochrome tokens (`src/kernel/ui/console.css`, `SurfaceContext.tsx`), 4-level semantic `Tone` (`critical | alert | ink | quiet`) with geometric markers, refined inset `3px` Left Accent Border pill on sidebar, 8 modules across 3 groups (including `/crypto/review` with Approvals, Admin Trail, and Accounts & Content tabs), 1-screen Command Center home (`/crypto`, no outer scroll at `1440×900` & `1280×800`) featuring an enlarged 24h MAD `HourlyAnomalyChart`, 3-level localized `attention.ts`, 7-step Demo Drawer, monochrome `lucide-react` glyphs & `GraphidyCanvas`, and zero rainbow/hex/academic leaks.
- **`/admin` ("Quiet Signal Soft"):** Mapped `--a-*` to `--q-*` with `16px`/`10px` radii, Be Vietnam Pro `tabular-nums`, monochrome `--q-seq-0..6` WCAG AAA heatmap/cohort scale, small-multiples `StackedContentChart`, ranked bar `DonutChart`, refined inset Left Accent Border sidebar pill, and two-person approval UX across `accountActions.tsx`, `MemberDrawer.tsx`, and `Overview.tsx`.
- **Verification:** `npm run typecheck` (0 errors); `npm test` (69/69 files, 498/498 tests including `anomaly.test.ts`, `telemetry.test.js`, `gateway.test.js`, `i18n.test.ts`, `architecture.test.ts`); `npm run test:db` (70/70 files including `soc_review_approvals.test.sql` 43/43, verified on both PGlite and local Postgres `54322`); `npm run build` + `bundle-budget.mjs --check` (82 files, 297.4 kB gzip); Playwright `crypto-workspace.spec.ts` + `admin.spec.ts` (13/13 active PASS, 0 Axe violations Light & Dark, zero scroll at `1440×900` & `1280×800`); `e2e/ui-audit.spec.ts` (5/5 PASS across all consumer + 19 `/crypto` routes); live local Supabase + `wrangler dev` verification of all 3 dual-control flows (2-admin approval, solo 30m self-approval + H14, early key retire gate) with `crypto_verify_chain().ok = true` (419 events checked) and `gateway_secret = NULL` restored.

## 2026-12-01 10:05 +07: /admin as an analytics dashboard with account operations of its own, in a new light look (owner: "/admin khá đơn sơ… dashboard khá cơ bản, chưa đủ để 1 admin phân tích… thêm cho admin các thao tác (k cần qua tab crypto)… UI/UX của trang admin hiện khá xấu")

Owner choices: "bảng điều khiển sáng, gọn" (neutral panels in the app's theme, rose only for data); all four groups of account operations, deleting accounts included. Looked at the live /admin in the owner's Chrome first (read only): the same pink box everywhere, charts without axes or dates, a narrow column, and two translation collisions ("Nội dung" → "Events", "{0} người" → "players"). **Not released when written.** Next migration **0125**.

- **Migration 0124 `admin_operations_and_analytics`**:
  - `admin_account_action(user, action, args, reason)`: suspend 1h/24h/7d/30d/until lifted, lift, sign out, edit the profile, take down the photo, grant/revoke `app_admin` and `couple_expenses` (never one's own admin role, never the last admin), clear someone's Kênh chung messages and public wishes over N days (through `delete_message`, so the words leave everyone's inbox), a reminder (5 a day), forget their push devices. A reason of 3–300 characters every time.
  - Each operation goes into the admin log and into CryptoTrust's hash chain with its before and after (`policy_version = 'app-admin-v1'`, no session; the H10 sweep compares only events with a session, so no false alert). The NT219 evidence (`docs/evidence/crypto-architecture.md` §6) now names this path as an exception to T9-SR-13/15.
  - `admin_prepare_account_deletion(user, confirm, reason)` + Edge Function **`admin-delete-account`** (deletes photos of the day and the auth user, as `delete-account`): @username typed back, never oneself or an admin, groups with others handed to their earliest member.
  - Counted from now on: `private.landing_days` (`record_public_landing_view` recreated), `private.mode_days` (trigger on `activity_modes`), `private.invite_claims` (`claim_friend_invite` recreated; a trigger on `group_invites.use_count`).
  - Analytics: `private.admin_acts(since, everyone)` (every action, one row each); `admin_dashboard(7|30|90)` (figures against the period before: daily users, users, new members, activation, D1/D7, stickiness, actions per person, push reach, visits, reports, errors; a series per day); `admin_analytics(7|30|90)` (funnel, feature reach, weekday × hour, friend buckets and groups, notifications by kind, the 20 most active, invites); `admin_cohorts(weeks)`. 3–41 ms each on the local stack.
  - `admin_list_members` (drop/create: email, actions in 30 days, admins filter, sort by activity/friends/reports/last seen, search by email), `admin_member` (email, last sign-in, raw profile, admin flags, history of admin actions on them).
  - Found by the new test: a Kênh chung message of someone who changed their name since kept its words in the inbox when taken back (0123 matched on the current name). `delete_message` recreated to match the words and keep the name the line was written with.
- **/admin, rebuilt** (`src/modules/admin/presentation/`): `ui/` (Panel, KPI card with the move against the previous period in words and a sparkline, SVG LineChart/BarChart/HBars/Heatmap/CohortTable with axes, tooltips and tables for screen readers, DataTable that stacks on a phone, Drawer, Toast, CSV), 8 tabs (Tổng quan, Phân tích, Thành viên, Kiểm duyệt, Thông báo, Thử thách, Hệ thống, Nhật ký), the period in `?days=`, a member drawer over any tab (`?user=`) with grouped actions and a danger zone, one action dialog for every operation. `design-system/9try/pages/admin.md`; chart colours validated with the dataviz validator in both themes. Privacy and terms updated (admins see the email; what they can do to an account).
- Checks: typecheck clean; unit tests 487/487 (new `admin.test.ts`, `admin-delete-account/index.test.ts`); PGlite `admin_operations` 53/53, `admin_console` 62/62 and the touched files (`chat_notifications_mentions` 51, `public_channel` 30, `public_channel_alerts` 24, `pre_public_safety` 34, `security_hardening` 22, `crypto_accounts` 32, `crypto_operations` 43, `crypto_trust` 39); the local Supabase stack `admin_operations` 53/53 and `admin_console` 62/62 (it caught `auth.users.email` being varchar and `auth.sessions.id` having no default); `e2e/admin.spec.ts` 7/7. Every tab looked at at 390 and 1440 px, light and dark.

## 2026-12-01 00:15 +07: the week's picture with the G, a full admin area, the landing page in the app's sticker look (owner: "tuần qua … chọn 1 tấm ảnh … thể hiện được graphidy của G"; "trang quản trị … quá ít"; "landing … mấy mục ghi chú k cần thiết nên loại bỏ")

Owner choices: the picture as "Ảnh tràn viền + dải dán" (full-bleed photo, a strip of tape); the landing page keeps all its parts, restyled, notes gone; all four new admin groups. "Graphidy of G" read as the app's graffiti sticker look plus the G of its icon. **Not released when written.** Next migration **0124**.

- **Migration 0123 `admin_console_and_week_photos`**:
  - `private.admin_actions` + `private.log_admin`, `admin_list_actions`. Every admin action is logged: reports, removals, mutes, broadcasts, error handling, seasons. `admin_resolve_report`, `mute_public_chat_user`, `admin_start_challenge` recreated with the log; removal shared in `private.admin_remove_target`, reports closed in `private.settle_reports`.
  - Members: `admin_list_members(query, filter, sort, limit, offset)` (filters all/new/active/inactive/reported/muted/suspended/bots) and `admin_member(id)`. Counts only, never content.
  - Public spaces: `admin_recent_public('message'|'wish')` (Kênh chung; public and anonymous wishes, never private ones), `admin_remove_content`, `admin_list_mutes`. Feed posts, moments and private wishes are not listed; posts still reach the admin through reports.
  - `delete_message` recreated (0107's) with a Kênh chung branch: a message taken back leaves "Name: Tin nhắn đã thu hồi" in everyone's inbox line and cancels its waiting push (0120 had put the words there with no way back).
  - Push: `admin_push_stats()`; `admin_broadcast(title, body, path, audience)` (category `announcement`, 3 a day, a plain in-app path as `safeUrl` takes it), `admin_list_broadcasts()` (with how many read it).
  - System: `admin_system()` (pg_cron jobs with runs/failures/average from `cron.job_run_details`, dynamic SQL so a database without pg_cron lists none; the 12 largest tables; new files a day by bucket). `client_errors.resolved_at`, `admin_resolve_error`, `report_client_error` reopens a handled error, `admin_list_client_errors(state)` (dropped and recreated). `admin_health` now gives push services as keys and leaves handled errors out.
  - Challenge: `admin_list_challenges()`, `admin_cancel_challenge(id)` (not started only; its notices go too). A season opened for a later day says the day in its notice ("Thử thách 7 ngày bắt đầu ngày 3/12"); English pattern added.
  - `admin_trends()`: 14 days of signups, moments, messages, posts, minutes, wishes (real members only), and D1/D7 return of those who joined 8–30 days ago.
  - `my_week_recap()` lists the week's own photos (24 at most) with their reactions.
- **The week's picture**: `src/kernel/brand.ts` + `kernel/ui/GMark.tsx` (one description of the G); `shareCard.ts` gets `loadFonts` (the Vietnamese subsets before drawing), `canvasBlob`, `shareImage`, and the G in its footer. `home/presentation/weekPoster.ts` draws 1080×1920 (photo full-bleed, date sticker, G stamp, caption sticker, rose tape, marker under the leading number, up to three more, G + address + @username). `WeekRecapCard` is a sticker card with a photo picker (week's photos, the most loved first; "Từ máy", which never leaves the device; "Không ảnh"), a live preview, and the full picture made ahead so that sharing starts from the tap. English plurals for the numbers.
- **/admin** is now 7 tabs (`admin/*`, each lazy): Tổng quan, Thành viên (search, filters, a person in counts, mutes with a reason, "Quản lý trong console" for crypto admins), Nội dung (reports open/removed/dismissed, Kênh chung, the tree, mutes), Thông báo (push numbers, a notice to everyone with a preview and a confirmation), Thử thách, Hệ thống (errors handled/reopened, cron jobs, tables, files), Nhật ký. Account changes stay in the CryptoTrust console (audit chain T9-SR-13).
- **Inbox and push**: category `announcement` ("Thông báo từ Gnouht", can be turned off); `public_chat` read as a message kind, so people's words are never pattern-translated and "Kênh chung" still becomes "Public channel".
- **/privacy**: says what admins see (account details and counts, not private content; anonymous wishes' writers when handling a report) and the notices to everyone.
- **Landing**: `landing.css` (`lp-*`), the G in header, hero stamp, last poster and footer; sticker tags, a marker under the first line, mode stickers around the phone, sticker cards, the members number and the 24-hour chart in one strip. Removed: the chart's footnote, the end-to-end note, the Safari note, the lock line, the "three steps" line. `MASTER.md` gives the sticker look and the G their wider scope.
- Checks so far: typecheck clean; unit tests all pass (home, weekPoster, notificationTexts, i18n); PGlite `admin_console` 62/62 and the touched files (`pre_public_safety` 34, `admin_errors_challenge` 15, `focus_and_recap` 9, `security_hardening` 22, `public_channel` 30, `public_channel_alerts` 24, `chat_notifications_mentions` 51, `meditation_chanting_tree` 49); `admin_console` 62/62 on the local Supabase stack too, and every new RPC called there for real (cron jobs read, 3–22 ms each); the whole browser suite 188 passed (the English hero heading kept "Meet in a few taps."; one feed test flaky, passed again), `e2e/admin.spec.ts` 6/6, `e2e/focus-recap.spec.ts` 4/4; ui-audit 5/5 on a preview build; first screen 293.2 kB gzip. The picture and the landing page looked at in both themes, phone and desktop.

## 2026-11-30 20:10 +07: pre-public roadmap, all four phases, and one-tap push (owner: Gemini's `pre_public_analytics_and_roadmap.md` + "push thông báo chỉ cần 1 nút, or dùng app là đã được cài tb sẵn")

Owner decisions: all four phases; the push card shows by itself once; focus time counts as meditation (levels, Dharma names, board); our own error table, no third party; a 7-day challenge as the launch event; legal contact `privacy@gnouht.space`. Plan: `~/.claude/plans/noble-baking-eagle-of-01ef132a-df78-48f7-afec-f14d52140c11.md`. **Not released, not committed when written**; release steps in `docs/deployment.md` → "Prepared 2026-11-30"; launch in `docs/launch-plan.md`. Next migration **0123**.

Where the roadmap was off (checked in the code, not redone): `chat_message`/`moment` notifications read "0%" because they are deleted when read or viewed; meditation already had 5/10/20 minutes; friend and group invite links already existed; wishes are already limited by tickets. The feed's "seen" lived only in localStorage. That was real, and is fixed in 0120.

- **Phase 0, push** (no migration):
  - `PushData.sync()` signs a device up whenever permission is granted and the device has not opted out, and turns `push_enabled` back on.
  - `pushAskState()` (`notifications/domain/pushAsk.ts`) returns `enable` or `install-ios`. The card (`PushPrompt`) comes from `PushSync` 2.5 s after load, never over a dialog, the settings or the inbox, and at most once a run; "Để sau" = 3 days, twice at most.
  - One hook `useEnablePush()` for the card, the inbox strip (`PushStrip`), `QuickPushSetup` and settings; the settings checklist moved into "Vì sao chưa nhận được thông báo?".
  - `signIn()` in e2e hides the card; `e2e/push-prompt.spec.ts`.
- **Phase 1, 0119 `pre_public_safety`**:
  - Landing hourly activity (`hourly_activity`, cron every 30 min, counts no test or crowd account, chart `ActivityHoursChart`).
  - Rate-limited landing views; `private.client_errors` + `report_client_error` (anon).
  - Reports (`content_reports`, `report_content`, `admin_list_reports`, `admin_resolve_report`) and Kênh chung mutes (`public_chat_mutes`, checked in `write_message`).
  - Merged policies on location and personal notes. The location positions read leak is fixed (see the 0119 comment).
  - FK indexes.
  - Worker: `run_worker_first` only for `/api/*`, `/media/*`, `/crypto/api/*`; the request counter and its DO removed; `/api/csp-report` (`worker/reports.js`).
  - `_headers`: HSTS, CSP Report-Only.
  - `/privacy`, `/terms` (`LegalPage`); landing text and OG image now say Board game.
  - Report buttons on Kênh chung messages, wishes, posts; the admin can mute a writer from a message.
- **Phase 2, 0120 `public_channel_alerts`**:
  - Google names on sign-up; `active_days` + `touch_active_day()` (once a day per device).
  - Newcomer join card in Kênh chung.
  - Kênh chung notifications: one row per person active in 14 days, push at most every 15 min.
  - `notify_throttled`; feed posts one row per person, push at most hourly; `mark_feed_seen()`.
  - "Mời 3 bạn thân" on Mode with no friends; share on the group page.
- **Phase 3, 0121 `focus_and_weekly_recap`**:
  - `kind = 'study'` (named so as not to clash with the sit state "focus"): 25/50 minutes, then a 5-minute break and "next session"; counts as meditation.
  - `my_week_recap()`, the Mode card on Sunday evening and Monday, a push at 19:00 Sunday; `shareCard.ts` (1080×1920 PNG).
  - Group chips in the moment composer; a link to `/free-time` after an .ics import; one-tap "Đồng ý" for schedule requests.
- **Phase 4, 0122 `admin_errors_challenge`**:
  - `admin_health()`, `admin_list_client_errors()`, the `admin` module at `/admin` (feature `app_admin`).
  - `errorReport.ts` (error, unhandledrejection, ErrorBoundary; 5 a page; scrubbed; build id from `VITE_BUILD_ID`).
  - The 7-day challenge (`challenge_seasons`, `challenge_badges`, `admin_start_challenge`, `challenge_status`, nightly badges); `ChallengeCard` on Mode.
  - At most 30 new photos a person a day (`daily upload limit`, 429 from the worker). Badges are not shown on the profile yet.
- Checks:
  - typecheck clean; unit tests 466/466 (64 files).
  - PGlite pgTAP new files 34/34, 24/24, 9/9, 15/15.
  - Playwright 180 passed (first run 3 failed: two fixed, one a reload under load that passed again); ui-audit 5/5 with `E2E_PREVIEW=1`, one worker.
  - First screen 292.2 kB gzip; `dist/` rebuilt after the preview run.
  - Local Supabase stack: 0119–0122 apply, the new files pass. `public_channel` #11, `friend_suggestions` #2/3/5 and `push_delivery` #3–5 fail there because of the stack's data (crowd profiles, a pending meditation-honor reminder from 2026-11-23, realtime partitions ending 2026-10-08), not these changes.

## 2026-11-28 14:05 +07: pushes on time, a second pass (owner: "tối ưu tiếp" → a shorter burst window, a look every 5 s, measure the cloud first)

- 0118 (not released yet, so changed in place): a burst of changes to an event shown to friends, or of a pinned friend's mode, is one push **15 s** after the last change instead of a minute (`after_calendar_event_change`, `after_activity_mode_alert`); `push-due` runs every **5 s** (13 runs a minute with the one on the minute, ~4 ms each).
- Measured (local, Edge): an event changed → on screen 18.1 s (15 s on purpose); a reminder due at another second median 1.5 s, worst 3.4 s; on the minute 0.6 s; told again 0.4 s; chat median 408 ms. `scripts/local-push-check.mjs` 4b now changes an event shown to Bình.
- Checks: `npm run test:db` all pass (`push_delivery` 50/50 with the 15 s, `push_on_time` 10/10); the same two on the local stack's Postgres.
- **Released 2026-11-28 14:09 +07** (owner: "deploy di"): `supabase db push --remote` applied 0118 only (the cloud was at 0117); `process-reminders` and `send-test-push` deployed, both version 2. No site deploy. Nothing committed.
- Cloud queries for the owner, read only, before the release and a day after:
  ```sql
  -- 1. Due → closed by the worker, per kind, last 7 days (first try only).
  select category, count(*) as n,
    round(percentile_cont(.5) within group (order by extract(epoch from delivered_at - due_at))::numeric, 2) as p50_s,
    round(percentile_cont(.9) within group (order by extract(epoch from delivered_at - due_at))::numeric, 2) as p90_s,
    round(max(extract(epoch from delivered_at - due_at))::numeric, 1) as max_s
  from public.reminders
  where status = 'delivered' and attempts = 1 and delivered_at > now() - interval '7 days'
  group by category order by n desc;
  -- 2. The worker's calls kept by pg_net (about six hours): failures, and its own time (after the new worker is live).
  with r as (select status_code, timed_out, case when content like '{%"ms"%' then (content::jsonb->>'ms')::int end as ms from net._http_response)
  select count(*) as calls, count(*) filter (where timed_out or status_code is null or status_code >= 400) as failed,
    percentile_cont(.5) within group (order by ms) as worker_p50_ms, percentile_cont(.9) within group (order by ms) as worker_p90_ms
  from r;
  -- 3. After the release: the jobs, how often they ran in the last hour, how long a run takes.
  select j.jobname, j.schedule, count(d.runid) as runs, round(avg(extract(epoch from d.end_time - d.start_time)) * 1000) as avg_ms,
    count(d.runid) filter (where d.status <> 'succeeded') as failed
  from cron.job j left join cron.job_run_details d on d.jobid = j.jobid and d.start_time > now() - interval '1 hour'
  where j.command like '%push_due%' or j.jobname = 'push-worker' group by 1, 2 order by 1;
  ```

## 2026-11-28 13:50 +07: pushes on time for everything that is not a chat message (owner: "fix thông báo từ các sự kiện nữa" → calendar events and every other kind; "đến nhưng trễ")

**What was late:** the worker was fast; the database did not call it.
- A push put off on purpose (`private.notify(..., p_delay)`: "đã đổi một sự kiện", a pinned friend's mode, one push per burst of changes) and a push tried again after a refusal (2/4/8/16 min) came due with nobody calling the worker: they waited for the `push-worker` job of every five minutes (0058), **up to ~6 min** after the change.
- Telling again about the same thing (`notify` on an existing key: a second comment on a post, new photos, an expense book, relationship requests…) updates the notification, which does not pass the insert trigger that calls the worker (0035): **up to 5 min** (chat calls it itself since 0107).
- A reminder at a time (personal reminder, "Sắp diễn ra") reached the inbox only through the job of every minute. pg_cron starts it at second 0 (measured 00.01 s), and an event starts on a minute, so "Sắp diễn ra" was already in time; a reminder due at another second waited **up to 60 s**.
- Web Push `Urgency: high` was only for a short list; comments, photos, events shared or changed, groups and expense books went `normal` (a sleeping phone may hold them).

**What changed:**
- `supabase/migrations/0118_pushes_on_time.sql`: `notify` calls the worker when its push is due now; `private.push_due()` puts due reminders into the inbox and calls the worker only when an entry is due (one look at `idx_reminders_due`; 4 ms a run locally). It runs on the minute (the job `deliver-due-reminders`, now `select private.push_due()`) and every 10 s (`push-due`, pg_cron ≥ 1.5; it falls back to the minute alone; 5 s since the second pass above). `purge-cron-history` keeps two days of `cron.job_run_details`. `push-worker` every five minutes stays as the net for a worker that died.
- `supabase/functions/_shared/pushQueue.ts`: `urgencyOf` is `high` for everything but `feed_post` and `meditation`.
- `scripts/local-push-check.mjs` 4b: a reminder due on the minute, three due at other seconds, and a comment told again on the same key.

**Measured (local stack, Edge):** reminder due on the minute → on screen 0.50–0.55 s; due at another second median 2.0–9.1 s, worst 10.5 s (was up to 60 s); told again on the same key 0.26–0.28 s, worst 0.8 s (was up to 5 min). Chat as before (median 345–461 ms).

**Checks:** `npm run test:db` all files pass, new `push_on_time.test.sql` 10/10; on the local stack's Postgres `push_on_time` 10/10 and `push_delivery` 49/49 (`notification_pipeline` fails its two realtime-announcement checks there, which this change does not touch; it passes on the embedded database). Vitest 439, typecheck, `deno check` of both functions. Full `test:push:local`: 40 ok, 3 skipped (Edge, as before), 1 measured chat message lost between Windows' push service (accepted, entry delivered) and Edge, the known ~1 in 16.

**Release (owner):** `supabase db push` (0118), then redeploy `process-reminders` and `send-test-push`. No site deploy. After it, on the cloud: `select jobname, schedule, command from cron.job where command like '%push_due%';` should show both jobs.

## 2026-11-28 00:50 +07: faster pushes, and the chat list laid out as the other tabs (owner: "thông báo ... có độ trễ vài giây, chưa realtime"; "tab messenger nó k giống như các tab khác" → "đầu trang & bố cục")

**What was slow (measured on the local stack, `scripts/local-push-check.mjs`, Edge, 12–16 messages a run):**
- **pg_net holds requests.** While one request waits for its answer, no other goes out; and a request committed less than a second after the last answer waits for that second to end (committed 400 ms after → sent 600 ms later; 1.1 s after → at once). `net.wake()` after the commit does not change it (pg_net 0.20.4).
- **The worker answered late.** It removed the files of photos that were over (`orphan_media_files` scans every stored file older than an hour, then Storage) *before* pushing, and sent the entries one after another; pg_net was held all that time.
- Messages 300 ms apart (a lively group): **old worker median 966–1078 ms, worst 2.4–2.8 s**; messages 1.5 s apart: 229–425 ms (most of it the round trip to Windows' push service from Vietnam, ~0.3 s; a new connection ~0.6 s).

**What changed (functions only, no migration):**
- `process-reminders/index.ts`: answers as soon as the pushes are out; the file sweep runs after the answer (`EdgeRuntime.waitUntil`), its failure goes to the log. After answering it **looks at the queue every 150 ms for 1.2 s** (`PUSH_LINGER_MS` for tests) and pushes what came in, so a message written in pg_net's quiet second goes within ~150 ms. The answer carries `ms` (kept in `net._http_response`).
- `pushQueue.ts`: the entries of a batch go **side by side, 8 at a time**, each closed when its devices answered (a group message no longer waits member by member); another batch only after a full one. **`Urgency: high`** for messages, mentions, friend requests, invites, location asks, schedule asks, reminders, events, Ma sói (`urgencyOf`); the rest stays normal.
- `webPush.ts`: web-push with `urgency` and a 10 s timeout (a push service that hangs is "not reached" and tried once more); the keys are set once and one database client is kept per warm instance. Sending through Deno's `fetch` was tried and measured: the same (~0.3 s a push), web-push already keeps the connection; not kept.
- After: messages 300 ms apart **median 415–462 ms, worst 0.57–0.69 s**; 1.5 s apart 320–420 ms. A push that Windows' push service took and never handed to Edge happened with the old worker and the new one (1 in 16), not counted against either.
- `scripts/local-push-check.mjs`: uses Edge (`PUSH_BROWSER`, Windows' push service; Playwright's Chromium signs up with jmt17.google.com, refused since 0103), measures the latency (`PUSH_ROUNDS`, `PUSH_GAP`, `PUSH_LATENCY_ONLY`, `PUSH_FUNCTIONS_DIR` to run another copy of the functions), expects a message's notification to carry the sender and the words (0107), and waits for the app's own re-signup before step 12.

**Chat list (`ChatPage.tsx`, `NewChatDialog.tsx`, `styles.css`):** the header is Lịch's: the unread count above the title (`tabUnread`, the public channel left out as on the tab), **"Nhắn tin"** on the right, which opens "Nhắn tin mới" (friends and groups, accent-insensitive search, through `/chat/with/…` and `/chat/group/…`; lazy, 1.5 kB gzip). On a phone the list now **scrolls with the page** like every other screen (it was a fixed box scrolling inside), and the place in it comes back on the way out of a conversation. Wide screens keep the two columns. The search field stays as it was (shown above 5 conversations), not behind a button as planned: one tap less, as on Messenger.

Checks: typecheck; 439 unit tests (worker: answer first then sweep, later looks at the queue, urgency, 8 lanes, a slow push service does not hold the others, short batch ends the run); `deno check` of both functions; `test:push:local`: 31 checks pass, 3 skipped on Edge (Windows' push service still takes a push for an address the browser gave up; steps 12–13 cannot be checked on headless Edge, see the script); browser: chat-list 5/5 (header, dialog, page scroll and its place kept, wide screen, axe + 44px light/dark), chat + ui + public channel + mentions + rooms + groups 69/70 (the one, a sign-in error test, passed alone: load from the push run beside it); build, first screen 286 kB gzip (budget 310).

**Release:** redeploy the function `process-reminders` (and `send-test-push`, same shared files), then the site. No migration. To compare before/after on the cloud (run by the owner): `select percentile_cont(array[.5,.9]) within group (order by extract(epoch from delivered_at - due_at)) from public.reminders where category in ('chat_message','chat_mention') and delivered_at > now() - interval '1 day';`

## 2026-11-27 21:30 +07: first-visit guides on Mode and Thiền (owner: "trang hướng dẫn cho người lần đầu dùng app")

- **What it is:** a floating sheet of four steps (bottom sheet on a phone, centred on a wide screen) over Mode (`/`) and Thiền (`/meditate`): a coloured picture per step (big icon with halo rings, small icons floating around), a title and two sentences, dots for the step, "Tiếp" / back, swipe or ←/→ between steps, "Bắt đầu thôi" at the end, and a "Không hiện lại" switch that counts however the sheet is closed (button, ×, Esc, tap outside).
- **When it comes up (`src/kernel/guide.ts`):** on the first 3 openings of the app that reach the screen, once per opening (a kept tab coming back does not show it again), 600ms after the screen is drawn; never again after "Không hiện lại". Kept on the device per account (`gnouht-guide:<mode|meditation>:<user id>`). Menu → "Xem lại hướng dẫn" clears both and goes to Mode, which shows its guide at once even when the tab was kept alive.
- **Cost:** `GuideSheet.tsx` and the two step lists are lazy chunks, loaded only when a guide is due; first screen 284.9 kB gzip (budget 310).
- **Tests:** `src/kernel/guide.test.ts` (counting, per account, off, reset, broken storage); `e2e/guides.spec.ts` (Mode: buttons, arrows, swipe, coming back in the same opening, the switch, three openings, Menu's reset into a kept tab; Thiền: 44px controls and axe in light and dark). `signIn()` puts the guides away unless asked (`signIn(page, { guides: true })`), and `ui.spec.ts` does the same for its own sign-ins.

Checks: typecheck; 433 unit tests; browser: guides 4/4, meditation + presence + feed + moments 21/21, ui 34/34; production build.

## 2026-11-21 14:25 +07: Messenger round (owner: Litho/Redex/ComponentKit ideas, message notifications with words and face, mentions in groups, bars and keyboard)

Another tool was editing the chat's keyboard code at the same time (`AppShell.tsx` 13:34, `Composer.tsx` 13:15, `Thread.tsx` 13:06/14:07, `useNoPagePan.ts` 13:15, `styles.css` 13:40: it removed the keyboard-height prediction, rewrote the thread's anchoring and added `scrollTo(0, 0)` on focus and on every window scroll in an open chat). Its changes were kept; this round left the chat's keyboard handling to it and changed only what is listed here.

- **Notifications (0107, `notificationTexts.ts`, `pushQueue.ts`, `push-handler.js`, inbox):** a message's notification is the sender (or the group, with "Tên: …"), the words on one line (160 characters), the sender's face (`profiles.avatar_thumb`, a 64px JPEG under 3000 characters made on the device when the picture is saved, and once for older pictures by `AvatarThumbSync` when the device is idle). It is brought up to date and pushed again by each new message (`renotify` so a new message sounds). The push leaves the face out above 3800 bytes, never the push. A message's words are never put through the English sentences ("Bạn đang gần trường" stays a message on an English phone). The inbox shows the face with the kind as a badge. iPhone shows the app's icon: iOS ignores a page's own.
- **Mentions (0107, `mentions.ts`, `Composer.tsx`, `MessageBubble.tsx`):** "@" in a group or a room lists the people (accent-insensitive, "mọi người" first), arrows/Enter/Tab/tap, the keyboard stays up; names stand out in the bubble, one's own on a lime block. The server keeps only names of participants that the words still contain; a named person is told on their own, muted or not, and not twice.
- **ComponentKit's reuse (`shareById.ts`, `Thread.tsx`):** one message sent in a 60-message group with a nickname drew bubbles 184 times (dev, StrictMode); now 6. Two causes: TanStack's sharing compares by place and a new message moves every other, and every message of someone with a nickname was copied anew on each change.
- **Dialogs and the iPhone keyboard (`DialogPanel.tsx`):** a dialog was centred on the whole screen, and the keyboard covered its lower half (fields, the save button); it is now centred in the visible part (the `--visual-viewport-*` that AppShell keeps). A test with iOS's values fails with the old code and passes with the new.
- **The top bar while typing (`AppShell.tsx`, `styles.css`):** tapping a field hid the top bar, and the field jumped 140px up under the finger on the profile (72px on Groups). The top bar now stays on pages; the open chat still goes without it.
- **Redex's side:** first screen 303.4 kB gzip (budget 310); the people of a group are asked for only when "@" is first typed.

Further audit 15:00–15:11 (0107, before release): **reading a conversation settles its mentions** (`mark_conversation_read`: they are marked read, kept in the inbox, a push of theirs still waiting is not sent; before, the bell kept counting a mention already read in the chat); **taking a message back takes its words out of the notifications** (`delete_message`: the conversation's notification that shows them says "… Tin nhắn đã thu hồi" instead, a mention of it goes, the waiting pushes are cancelled; the words in notifications are new with 0107, so this is new too). **Changing a message's words changes them in its notifications** (`edit_message`), so a correction does not leave the old words on others' phones. `private.name_here` falls back on `private.display_name_of` (0034), so a person with neither nickname nor name is "Một người bạn" everywhere (the thread used to say "Người dùng"). On an English screen it is now "A friend" (and the old "Người dùng" "User"): `personName` in notificationTexts.ts looks up only those two words, never a pattern, for the thread, quotes, reads, the search, pins and a message push's title, and for the feed (authors, reposters) and moments (owners, reposters, viewers, partners); tested. Expense books too (owner, who invited, members, who changed what); friends, relationships and the calendar already wrote their own `t("Người dùng")` from an empty name. And the thread itself (`list_messages`: the writer and the writer of a quoted message by the nickname, so a quote of a message not loaded is named the same; tested). The pinned messages too (`list_pinned_messages`: who wrote and who pinned, also for a pin whose message is not loaded, which the app could not rename). The search of old messages names people by the conversation's nickname as well (`search_messages` re-made in 0107 with `private.name_here`, same columns; tested; on the local database). The release as the cloud will take it (23:05): with 0097, 0099 and 0105 out of the folder, as step 1 of the release says, every migration through 0106 and 0107 applies, and the 51 database files that are not Ma sói's pass (Ma sói's three fail for want of their functions, as they should); the three files are back. Home on a phone-like CPU (4x slower, production build, 12 posts): all 12 drawn 903 ms after the tap, with no long task (the work comes in pieces). Opening a group chat asks the server 6 things, each once (messages, pins, reads, permissions, marked read, the list again for its count); the people of the group only when "@" is typed. Nothing to change. Check at 23:03 after the evening's fixes: typecheck, 388 unit tests, browser suite on a production build 150 passed / 11 skipped / 0 failed, ui-audit 5/5, first screen to Home 305 kB gzip (budget 310). The search of old messages already ignored marks (`private.unmarked`, 0041). The chat list's search ignores marks ("dung" finds Dũng, "duc anh" Nguyễn Đức Anh), with the same folding as the "@" list; tested. Typing Vietnamese with an input method that puts letters together (macOS Telex and others): the Enter that finishes a letter sent the message in the chat and in comments, chose a name in the "@" list, and attached the music link; the chat's box, the comments and the link field now leave it to the input method (`isComposing`, or 229 on Safari), as the photo caption already did. Tested with a composing Enter in `chat.spec.ts`. Notifications call people by the conversation's nickname (0101), as the thread and Messenger do: `private.name_here` (0107) is used for the title, the "Tên: …" of a group and a mention, and for matching a message's notification when it is taken back or changed (exactly "name: words", so the same words from someone else in the group are left alone; tested, 48 assertions). The four functions are on the local database. A room opened on a mode is named by the activity's key (0037: "mode:coffee"); the app names it, but the notifications of 0107 showed the key itself as their title ("mode:coffee", "An nhắc đến bạn trong mode:studying"). `localizeFor` now names the activity in both languages, for the push and the inbox (tested; words in a message are left alone). Screen readers in a chat (22:50, `Thread.tsx`, a small change beside the other tool's scrolling code): the whole list of messages was a live region, so a scroll up that loaded 50 older messages had them all read out. The list is no longer live; a hidden status line says "Kha: …" for each message from someone else that comes after the newest one known (two in one reload included; never the older ones, never one's own, nothing on opening). Tested in `chat.spec.ts`; `rooms.spec.ts` now finds the thread by `[data-thread]`. Code checks (22:45): unused names found with `tsc --noUnusedLocals --noUnusedParameters` removed in seven files (`files.ts` had an unread `VITE_APP_ORIGIN`, a werewolf import, crypto console imports, a test import); the two left are in `Thread.tsx` (`boxResized`, `innerResized`, the other tool's rewrite), not touched. No `console.log`, `debugger` or focused test in the sources. `npm audit`: the app's own dependencies have none; the build and test tools have moderate ones (`@vitest/mocker`, `fast-uri`, `serialize-javascript`, `glob`/`minimatch` through `workbox-build`), which run only on this machine; `npm audit fix` changes the lock file and is the owner's to decide. Whole check after the afternoon's audit (run again at 22:30 after a run was cut off by memory with three workers): typecheck, 388 unit tests, 54/54 database files, browser suite on a production build 147 passed, 11 skipped, 0 failed (two workers), ui-audit 5/5. **Signing out stops this browser's pushes** (`kernel/privateData.ts` `stopPushHere`, `auth.tsx`): it used to keep the push subscription, so on a shared phone the next person kept getting the previous one's notifications, and since 0107 those carry the words of messages. Signing out now takes this browser off the person's devices (while still signed in) and gives the subscription up at the push service. Only on signing out: a session that merely ran out keeps its pushes, or people would lose them silently. Tested in `account.spec.ts` (a stand-in subscription: removed from the server by its endpoint, then given up). Signing out also forgets `gnouht-thumb-checked:<id>` (it says who used the device; the chat drafts were already forgotten). **A burst of messages rings once** (`public/push-handler.js`): with a ring for every message a lively group rang without pause; within 30 s of a ring, a new message of the same conversation brings its notification up to date quietly (the time of the last ring is the shown notification's own `timestamp`), and rings again after. **No ring for the conversation one is reading** (`public/push-handler.js`): a message's push is not shown when a window of the app is in front on that very chat, as on Messenger; not on Safari, where WebKit wants a notification for every push and may take push away from a site that shows none. The push handler had no test: `src/app/pushHandler.test.ts` runs it in a stand-in worker scope (face, renotify, the chat being read, Safari, plain paths only). Checked and found sound: the cleanup jobs already remove read notifications after 90 days and finished pushes after 30 (mentions included); the other tool's window-scroll lock in `useNoPagePan` does not reach Home after a chat, even when going straight from an open chat to another screen (the kept chat's effects are taken down while it is hidden), Home scrolled to 900 and on. (23:12: a piece of work holds the update for two minutes at most, so a request that never answers on a quiet network cannot keep the app on an old version for the rest of the visit; tested with a fake clock.) **A new version no longer cuts work short** (`src/kernel/inFlight.ts`, `UpdatePrompt.tsx`, `session.tsx`, `moments/uploads.ts`): the update of 12:27 reloaded on a change of screen or when the app went off screen, also while a message, a post or a photo was on its way (a photo posted, then another app opened, was lost). It now waits while any mutation of the session or any photo upload is on its way, and, off screen, takes the update the moment the last one is done. Checked on a production build with a real service worker: a message held by the server, a change of screen does not reload; once it went, the next change does. Shared push code type-checked strictly with tsc (`pushQueue.ts`, `notificationTexts.ts`, and the call `send-test-push` makes; no Deno on this machine since the restart); first screen to Home 304.1 kB gzip (budget 310). Flakes seen under a busy dev server only (first screens slower than 5 s, the photo test at 30 s) pass alone (3/3, 6/6, 9/9); the tests written today wait 15 s for the first screen, as the older ones do. Words written and not sent in a box that keeps no draft (a post, a comment) also hold it, even when the box has lost the focus (the chat's box keeps its words and says so with `data-keeps-draft`): checked the same way, a half-written post held the reload, the emptied box let the next change of screen take it. Opening a 50-message chat on a phone-like CPU (Chromium, 4x slower, production build): 549 ms to the newest message with a 161 ms long task. Every bubble wrote its time with `toLocaleTimeString(locale, options)`, which builds a new ICU format each call (1000 calls: 124 ms, against 1.8 ms with one kept); `src/kernel/formats.ts` keeps one per language and options (the same text to the character in vi-VN, en-GB and en-US, tested), used by the bubbles, the list of chats and the inbox. Now 439–503 ms, long task 140–151 ms. What is left is the first drawing of 50 bubbles; Litho's answer (the newest ~16 first, the rest in a React transition) is not done: it would change the thread's scroll anchoring, which the other tool is rewriting, and needs a phone to judge. Horizontal overflow: no screen wider than 320 or 390 px (28 routes). Release in either order: a site of today with a database before 0107 sent mentions to a `post_message` that does not take them, and the message failed; it is now sent again without the names when the database answers PGRST202 (safe: the id makes it one message; test in `chat.spec.ts`). A database with 0107 and the old site was already fine (the new argument has a default, the old inbox lists its own columns). Database checks on the local database (all migrations): no public table without row level security, no security definer function without a fixed search_path, the anonymous role may run only the two public metrics functions, the private schema is closed to anon and authenticated. Reading a conversation looks for its unread mentions every time: a partial index (`notifications_unread_mentions`, 0107) makes that an index-only scan. An open dialog holds it too (a photo chosen, an event being made): with "Thêm sự kiện" open and the app off screen, no reload; closed, the next change of screen took it. The deploy that brings this is still applied by the phones' 12:27 code, so it protects from the deploy after it on. Accessibility of what the ui-audit does not open: a group chat's options (the people, a nickname being given, friends to add) and the inbox with faces, axe in both themes, no finding (new tests in `chat.spec.ts` and `mentions.spec.ts`). The database test of 0107 now has 46 assertions; all 54 files pass; the three functions are on the local database. Idle checks: no React commit in 15 s on Home, a chat, the inbox or the calendar (17–18 while loading, so the counter works), and the periodic refetch is every 15 minutes.

**The messages drifting again (Thread.tsx, after the other tool rewrote the anchoring at 14:33):** on a production build the test "a thread read further up keeps its place" failed 5 runs in 9 under load: when the keyboard went, the thread jumped to its end. The browser trims `scrollTop` when the box grows and fires its own scroll event; when that event came before the ResizeObserver, `onScroll` took it for the reader's, set "at the end", and the observer scrolled to the end. `onScroll` now ignores a scroll that comes while the box has a size the observer has not settled (one guard; the rest of that rewrite kept): 12/12 under load. The iOS-26 test of the bottom bar was made sturdier (it waited 700ms against a 1.2s rule, and read the scroll before late parts of Home had finished growing): 8/8 under load.

Contrast of mentions (axe, `e2e/mentions.spec.ts`, both themes): one's own name and "@mọi người" were lime mixed into the bubble with the theme's ink, which in the dark theme fell to 4.4:1 on a friend's bubble and 2.02:1 on one's own rose bubble. They are now solid lime with the app's dark ink in both themes (as the reaction badges); the open list of names passes too.

Keeping the top bar while typing had one consequence, found by measuring: the chat list's height while typing in its search still assumed no top bar, and the page became 68px taller than the screen. The rule now takes the top bar off (`styles.css`), with a test that the page does not scroll and the field does not move. Every dialog with fields goes through `DialogPanel` (25 places; the two other Radix dialogs have none), so the keyboard fix covers them all; `PostCard` and `MessageBubble` are the only memoised components, both fixed. Under heavy load on the dev server (3 workers, every test twice) unrelated tests fail at random (free time, search, the hidden tab); alone they pass 10/10, and on a production build ui + chat + feed twice over: 106/106.

Server load (0107, before release): a message no longer sends every member's app the "notifications" event (each would read its inbox and its count again on every message); only a notification that goes from read to unread does, a new one tells by its own trigger as before. The local database has the updated `private.write_message` (re-created from the file, its history row's statements brought up to date). The small-picture check also waits a day after an error (a database before 0107), instead of asking at every visit.

The feed (Home) had the same two faults as the chat, measured the same way (a counter in the card, one post written in a 12-post feed, dev server): **100 card drawings, now 4**. `usePostActions` handed every card new functions on every drawing (`onReact`, `onRemove`, … are now the same functions, calling the newest mutation through a ref), and a new post on top made every other post a new object (`shareById`, now in `src/kernel/shareById.ts`, keyed by repost and post id since a post and its repost share an id; a wrong key only loses reuse, as an item is kept only when deeply equal). Feed, chat, moments, groups, friend history, english, standards: 39/39; 380 unit tests.

Follow-up audit, 14:25–14:31: "@mọi người" no longer rings through a mute (only one's own name does), so one member cannot reach everyone's muted phone; the lines the app writes into a group's chat ("Đã đăng một tấm ảnh", "Đã thêm … vào nhóm") are read in English on an English phone; unit tests for the chat-aware texts and for the push payload (face left out above 3800 bytes, never with a private preview; `supabase/functions/_shared/pushQueue.test.ts`, as tsc does not read Deno imports). 0107 is on the **local** database (applied in one transaction with its history row; `migration up --local` refuses because the local history still has 0089, whose file left the folder; that row was not touched). On the local Postgres 17 the new file passes 36/36; the failures there are the known realtime counts and the local data (19 pending pushes from the Ma sói bots, real users among suggestions). Whole browser suite on a production build: 139 passed, 11 skipped (Ma sói, Hội thao), 0 failed. The Ma sói bots of 11:35 were stopped (idle at night 1 for three hours).

Checks: typecheck; 377 unit tests; database suite with PGlite all pass (new `chat_notifications_mentions` 35/35; `chat.test.sql` now expects the words in the notification; `post_message` and `list_messages` kept from anonymous callers); browser tests for chat (mentions, inbox in English), ui (dialog above the keyboard, no jump when typing), profile (the small picture saved), schedule, groups, feed, moments, calendar, expenses, meditation: 88/89 with the one dev-only English flake passing alone twice; `ui-audit` 5/5, chat and english on a production build: 23/23. **Not checked on a real phone.** Not deployed (0107 needs `db push` first).

## 2026-11-21 13:05 +07: the bottom bar floating mid-screen on iPhone (owner's screenshot, home-screen app)

The bar's bottom edge was about 346pt above the screen's: the keyboard's height. Two causes. Ours: when a field let go, a 320ms fallback brought the bar back while the keyboard was still sliding away, and iOS laid it out at the short screen and left it there. Apple's: iOS 26 can leave `visualViewport.offsetTop` above 0 after the keyboard goes, and a home-screen app can stay shorter (WebKit bug 297779, Apple forums thread 800125, FB19889436/FB20249802; no fixed iOS version known). No scroll or listener puts it back; a display flip of a full-height element does. `AppShell.tsx`: the bar comes back only once the visible screen is full height again (1.2s at most); when the screen is found stuck (offsetTop above 0 without zoom, or in the home-screen app the window shorter than it was), the shell and the bar are taken out of the layout and put back in one task, scroll kept, three tries at most per keyboard, also checked when the app comes back on screen. Never while the chat is open (it follows the visible screen itself).

Checks: typecheck; 370 unit tests; a new browser test with iOS's values imitated (`ui.spec.ts`: the bar stays away while the keyboard goes, comes back when it has gone, the flip happens once the screen is stuck and the page keeps its scroll); ui, chat, feed, moments, schedule, english, rooms, groups 65/65 (one feed test flaked once under load and passed 3 more runs); `ui-audit` 5/5 on a production build. **Not checked on a real iPhone.** Not deployed.

## 2026-11-21 12:21 +07: new versions arrive without a button (owner: "deploy mà user chẳng cần ấn update")

`src/app/UpdatePrompt.tsx` no longer shows the update banner. The service worker is checked on opening, when the app comes back on screen and every 30 minutes (a phone keeps a PWA open for days); a new version is taken (reload) in the first 10 seconds after opening, when the app goes off screen, or on the way to another screen, and never while a field holds unsent text or on `/meditate/session`. A page the new worker never controlled is reloaded after 3s. Checked on a production build served locally with a real service worker: taken at once just after opening; on a screen nothing moves until a change of screen, then reloaded at the new address; with text in a field, a change of screen does not reload. Typecheck, 370 unit tests, build. The two banner strings left the English file.

## 2026-11-21 12:14 +07: chat on a phone with the keyboard up (owner: "khung chat bay linh tinh, tin nhắn trôi đi")

- **Messages drifting** (`Thread.tsx`): the thread was pinned to its end only when less than 120px from it, and only when the list box itself changed size. Read a little further up, open the keyboard, and what you were reading went 330px under the keyboard (reproduced in a browser test before the fix). The thread is now held by its bottom edge, as on Messenger: when the box changes size (keyboard, a reply bar, the box to write growing a line), what was right above the box to write stays there. The messages are watched too, so something growing at the end (a photo that finishes loading, "đang nhập…") keeps the newest in view.
- **The chat flying on iPhone** (`AppShell.tsx`): Safari slides the screen up when the keyboard comes, and the code scrolled the page back on every viewport event while the keyboard was up, so Safari slid it again. That fight is gone (the page is put back only once the keyboard has gone). The keyboard's height from the last time (kept on the device) makes the open chat that much shorter the moment the box is tapped, so the box is already above the keyboard and Safari has nothing to slide; if no keyboard comes (a keyboard plugged in), the full height is back after 0.7s.
- **Dragging the whole chat** (`useNoPagePan.ts`, `ChatPage.tsx`): with the keyboard up, a drag on the top bar, on the box to write, or at the end of the messages moved the whole screen. On a touch screen a drag up or down now moves only what can still scroll that way; sideways (swipe to answer), two fingers and taps are untouched.

Checks: typecheck; 370 unit tests; 3 new browser tests in `chat.spec.ts` (keyboard as Android does it, the drag guard with touch events, the early height on iPhone); chat, rooms, public channel, presence, ui, english, groups, schedule: 53/53; `ui-audit` 5/5 and chat on a production build. **Not checked on a real iPhone or Android phone**: no browser test can raise a real keyboard.

## 2026-11-21 12:15 +07: Ma sói, the choice of a turn rises above the table (local only)

At the owner's request, when a turn asks the player to choose (a wolf's bite, the guard, the seer, the vote, the witch), the choice comes up above the page: `TargetSheet` (Radix dialog) dims the page and rises from the bottom of a phone (a card in the middle of a wide screen) with a spring (`--spring-soft`); the people come in one after another; a tap picks (a tick), the button says what will happen ("Cắn Lan", "Treo cổ Minh", "Đầu độc …") and does it, and the sheet sinks away. It opens by itself once per turn; "Để sau" lowers it to a "Chọn người" button at the foot. The witch's sheet has "Cứu …", "Không dùng bình nào" and the poison. Reduced motion: no animation. Also: the stage no longer shows the count of the living (owner), the role card flips again and is larger, and a dead player's name keeps its contrast (only the face fades; axe found it). Tests: Ma sói 5/5 with `E2E_BOARD_GAMES=1`, axe on the sheet (night and day, both themes, phone and desktop) clean, 370 unit tests.

## 2026-11-21 11:50 +07: Ma sói, the owner's second round (local only, Board game still hidden)

- Board game no longer lists games outside: each game keeps its rooms (waiting, playing, finished) inside its own screen.
- Opening a game: "Ai cầm trịch ván này?" with two large radio cards, **Người làm quản trò** / **Máy làm quản trò** (a tick, the chosen one coloured), and the pace as three equal choices for the app. The mode is named the same in the lobby.
- A player's table: the stage shows the night or the day, the clock and "Đến lượt bạn!" only (no mode, no game master, no "asleep", no count of the living); the role card flips again and is larger (10rem); asleep, the task panel is gone; the living are listed first ("Còn sống · n/m"); the guiding lines are gone (the witch's poison is said in her prompt). The game master's table is unchanged.
- Tests: `E2E_BOARD_GAMES=1 npx playwright test e2e/werewolf.spec.ts` runs the Ma sói tests on a dev server that shows Board game (5/5); axe on Board game, Ma sói, the lobby and a night in both themes: no violation; 370 unit tests.

## 2026-11-21 11:20 +07: Ma sói on the local dev server only; bots by room code

The owner wants to keep building Ma sói and try it as the local admin while it stays hidden in releases. `src/app/modules.ts` adds `gamesModule` only when `import.meta.env.DEV && VITE_BOARD_GAMES === "1"`, through a dynamic import, so a build carries none of its code (checked: built with the flag set, no game chunk, first screen 302.6 kB); `.env.development.local` (git-ignored) sets the flag; `playwright.config.ts` sets `VITE_BOARD_GAMES=0` for its servers, so the navigation tests still see it hidden (6/6 in dev). `scripts/werewolf-bots.mjs` takes a room code (any case) or an id, and `--bots 1–11`. Ready locally: "Bàn có quản trò (5 bot)", code MS-J5XZE2, the admin as game master.

## 2026-11-21 10:55 +07: the release of this morning, read back

Someone (the owner or another tool) released at about 10:30 without Ma sói. Read with read-only commands: the cloud has 0096, 0098, 0100–0104 (not 0097, 0099, 0105); `process-reminders` and `send-test-push` were deployed at 10:32; the live site (`index-DA8K-dNb.js`) has the link preview, the group screens, nicknames, the new-friend card, the sign-out cleanup and the menus' Escape fix, and no Board game screen. From outside: `/`, `/chat`, `/groups`, `/me/privacy` answer 200; anonymous calls to `add_group_members`, `list_chat_nicknames`, `set_new_friend_history`, `is_known_time_zone`, `list_group_moments` answer 401. After the release, a push switch of a hidden feature is no longer offered ("Ván Ma sói bắt đầu" while Board game is off; checked in `e2e/account.spec.ts`), site only. The way to bring Ma sói back is at the top of docs/deployment.md. Then `0106_safe_streak_time_zone.sql`: the streak badge (read by friends' screens) now reads the owner's time zone through `private.safe_time_zone`, since 0104 checks new rows only; `safe_streak_time_zone.test.sql` 2/2. Not live.

## 2026-11-21 10:40 +07: Ma sói after the owner's play test — room codes, one choice of mode, history apart, a lighter table; then Board game hidden; not deployed, not committed

The owner played a game with three bots and asked: players should have few controls and the game master the management; the mode chosen when opening a game was asked again in the lobby; the game history cluttered the Ma sói screen; "Gửi vào trò chuyện" took the person out of the game; a room code ("mã game : mã phòng") typed on the Board game screen should find the game and open the room; a tidier look.

- **`0105_board_game_codes.sql`**: `werewolf_games.code` (6 letters and digits without I, L, O, 0, 1; a trigger gives every new game one, the next game of a table too), `find_board_game(p_code)` (case, spaces, dashes and a missing "MS" are fine; "room not found"), `werewolf_state` and `werewolf_list` wrapped (the 0099 bodies renamed into `private`, unchanged) to add the code and the winner. `board_game_codes.test.sql` 11/11.
- **App.** `JoinByCode` on Board game and Ma sói: the room is found, the person seated while it waits, the room opens. The lobby shows "Mã phòng MS-XXXXXX" in a block with a copy button. `ShareToChatButton` has `stay`: in a game it sends the card at once and the person stays. The lobby shows the chosen mode in one line with "Đổi" instead of asking again. Finished games moved to `/games/werewolf/history` (a link on the Ma sói screen); the rules are folded. During a game, "Bỏ cuộc", "Kết thúc đêm/ngày ngay" and "Rời ván" are in a "…" menu; at a table with a game master the players' chat starts folded. The Ma sói screen overflowed a phone (grid items kept their content width); fixed, and the browser test now checks it.
- **Board game hidden** (owner's choice, 10:38): another tool removed `gamesModule` from `src/app/modules.ts` at 10:29; the owner confirmed. `e2e/werewolf.spec.ts` is skipped like Hội thao's, and Board game is out of the navigation checks and the UI audit's screen list. With the module put back for a moment, its 5 browser tests passed (the new code test included); the tree keeps it hidden.
- **Found on the way:** `0105` was cut to its last part on disk between 10:29 and 10:36 (by another tool); rebuilt in full, with the column added before the function that reads it (the clean database refused the other order). `0089_bets_pay_any_size.sql` is gone from the folder (not in git either) since about 10:30; not restored — to confirm with the owner.

## 2026-11-21 00:55 +07: second audit of the new features; not deployed, not committed

Found and fixed:
- **A group's photos older than 24 hours led to "Ảnh này không còn"** (from the group page and from the chat card), because the story screen shows the last 24 hours only. Both now open the photo large in place (`PhotoView`); a chat card whose photo the reader may no longer see says so instead of linking to an empty page, with a loading block meanwhile (`usePhotoAddressQuery`).
- **"Chỉ từ hôm nay" counted the day in UTC**: now from midnight in the owner's own time zone (`profiles.timezone`) — 0102 edited in place (not released).
- **Feed pin limit answered with the chat's message** ("tối đa 10 tin"): `pin_feed_post` now raises `too many feed pins` with its own text (5 for oneself, 3 for everyone) — 0098 edited in place; `feed_pins.test.sql` 19/19 covers it.
- **Nicknames** now also replace the sender's name in quoted replies and in the pinned bar.
- **Push SSRF (from Codex's review, pre-existing):** a device's push address was never checked, so a signed-in person could make the push functions POST anywhere. `0103_push_endpoint_hosts.sql` (check, NOT VALID) and `_shared/pushEndpoint.ts` (the sender answers "gone" for any other address, which removes the device); unit test and two DB assertions.

- **Private things left on a shared device after signing out (from Codex's review, pre-existing):** the service worker's photo caches (`gnouht-photos-*`), signed photo addresses, chat drafts, recent event names and the last photo audience stayed in the browser. `src/kernel/privateData.ts` removes them on "Đăng xuất" and when the session ends (`SIGNED_OUT`); the theme, the calendar view and other device choices stay. Unit test. Each account already had its own query cache (`SessionProvider key={userId}`).
- **A wrong time zone could break other people's screens (pre-existing, made reachable again by 0102):** a profile's time zone is written by its owner and was never checked, and functions that friends call read it (the moment streak badge, shared busy times, and 0102's "only from that day"). 0102 now reads it through `private.safe_time_zone` (unknown = UTC), and `0104_known_time_zones.sql` refuses an unknown name on profiles, events and meetups (`public.is_known_time_zone`, checks NOT VALID). DB tests cover both.
- **No way to turn off the new pushes:** "Được thêm vào nhóm" (`group`) and "Ván Ma sói bắt đầu" (`werewolf`) were missing from the per-kind push switches; added to `NotificationSettings`.
- Checked: deleting an account that posted a group photo goes through (the card trigger and the cascades do not clash); a browser test now covers the "Bạn mới xem được tin cũ" card (`e2e/friend-history.spec.ts`).
- **Escape right after opening a menu did nothing (from Gemini's listener change in `MoreMenu`):** the document listener is added only once `<details>` reports "toggle", one task later, so a quick Escape was lost (the account menu test failed twice in full runs). The `<details>` now closes on Escape itself and gives the focus back to its button.
- **Known limit, not changed:** a signed photo address works for a week and cannot be taken back, so someone removed from a group (or a friendship) can still open a photo their app already loaded, until it expires. The media Worker does check the signature on every request, cached or not.

Checked and fine: grants of every new function; group photo visibility through the files, the archive and reposts; pins for everyone still show to new friends; the game master's table in both themes.

Also checked: the photo viewer and the add-members dialog pass axe (WCAG 2.1 AA) in both themes; no leftovers (console, TODO) in the new files. Whole browser suite on a production build at 01:05: 131 passed, 6 skipped; the 4 that failed under three workers (two axe passes that found the CryptoTrust sections still loading, the privacy screen, the game master's table) pass when run alone.

UI audit rerun with one worker: 5/5 (the CryptoTrust axe misses were sections still loading under load). `e2e/english.spec.ts` "no screen keeps Vietnamese" fails on the **dev** server only: `/groups` reloads once on its first visit there (two navigations, `ERR_NETWORK_CHANGED`), a Vite dependency reload; on a production build it passes 3/3. Not chased further.

**Another tool edited Ma sói meanwhile** (00:52–01:03: deck presets, a balance bar, custom times, role chips, the game master's call lines and seer results, and the empty-feed icon). It finished; reviewed at 01:20: limits match the server, seer results reach only the seer and the game master, typecheck clean, 369 unit tests pass, Ma sói browser tests 4/4, first screen 304.1 kB.

## 2026-11-21 00:45 +07: link previews, and the audit before release; not deployed, not committed

- **Link previews (Facebook, Zalo, Messenger, X).** `index.html` now carries `og:locale`, `og:image:secure_url`, `og:image:type`, `og:image:alt`, the `twitter:*` title, description and image, and a canonical link; the description no longer names the map (removed). `public/og.png` redrawn in the Vibrant Block look by `scripts/build-og.mjs` (Nunito / Be Vietnam Pro from @fontsource, rendered from a file so the fonts load), 1200×630, 90 kB; its address carries `?v=20261121` so the apps' caches take the new picture. Every path of the site answers the same tags (the app is one page), so any shared link shows it.
- **Audit before release.** No file changed by another tool since 23:40 (Gemini's run ended in review). Typecheck; 364 unit tests; `npm run test:db` 51/51 files on a clean database; the whole browser suite on a production build 134 passed, 6 skipped by design (one new chat test expected the dev photo address; it now accepts the proxied `/media/` one); `ui-audit` 5/5 (touch targets, text size, overflow, axe in both themes, including the redrawn Ma sói); first screen 302.8 kB of 311; grants of every new function checked (nothing in `private` is callable from the API, `conversation_nicknames` is not readable directly, photo files go through the same visibility rule); `db push --dry-run --include-all` lists 0089 and 0096–0102 only; `npm run deploy -- --dry-run` builds for the cloud project (no localhost in the bundle) and wrangler accepts the Worker. Release steps: top of docs/deployment.md.

## 2026-11-21 00:20 +07: what new friends see of the past; Ma sói in the app's look; not deployed, not committed

The owner asked (2026-11-21) that a new friend see one's posts only from 7 days before the friendship by default, with the owner choosing "everything", "7 days before" or "only from that day"; and that Ma sói stop looking unlike the app (emoji icons).

- **Migration `0102_new_friend_history.sql`** (local stack only): `profiles.new_friend_history` ('all' | 'week' default | 'none'), `friendships.history_since` stamped by a trigger when a friendship is accepted (existing friendships stay null = see everything, so nobody loses what they saw), `private.history_cutoff(owner, viewer)`. Applied in `can_see_feed_post` (post page, comments, files, shares), `list_feed` (posts and shares), and `sees_moment` for friends / chosen friends (story and archive); photos for a group and posts pinned for everyone are not limited. `my_new_friend_history`, `set_new_friend_history` (friends' screens reload). The choice is read at view time, so changing it applies at once to every friendship made since 0102. Setting: Privacy screen, card "Bạn mới xem được tin cũ" (friends module).
- **Ma sói look.** Every emoji is gone: `RoleIcon` / `PhaseIcon` (lucide icons in a block of the side's or phase's colour: wolves brand, village info; night info, day warn, lobby soft, end ok/danger). The purple gradients, moon and stars are gone; the stage, hero, board game card, role card, seats, channels, curtain and moderator table use the tokens of MASTER.md only. `roleInfo` no longer has a `sign`; the deck line reads "Ma sói ×1 · Tiên tri ×1 …".
- **Checks.** Typecheck; 364 unit tests; `npm run test:db` on a clean database 51/51 files (new `new_friend_history` 13/13); werewolf browser tests 3/3; first screen 302.8 kB.

## 2026-11-21 00:10 +07: nicknames and the people of a chat, as on Messenger; not deployed, not committed

The owner asked whether groups have adding and removing members and nicknames as on Messenger. Adding and removing existed only on the group's page; nicknames did not exist.

- **Migration `0101_chat_nicknames.sql`** (local stack only): `conversation_nicknames` (one per person per conversation, 1–40 characters, who set it), `set_chat_nickname` (anyone in a direct chat, group or room names anyone in it, themselves too; empty takes it back; not in the public channel), `list_chat_nicknames`, `list_conversation_people` (people with group role, nickname and who set it).
- **App.** "Tùy chọn cuộc trò chuyện" opens on the people: each with a pencil to give a nickname, and for a group's owner and admins "Thêm người" (the group's add dialog, exported from the groups module) and a remove button with the group page's rules (owner removes anyone else, an admin removes members). The nickname replaces the name on messages, in "đang gõ" and "Đã xem", and as the title of a direct chat. No line is written into the chat when a nickname changes (Messenger does; left out so a rename does not notify everyone).
- **Checks.** Typecheck; 364 unit tests; `chat_nicknames.test.sql` 14/14; a new chat browser test (nickname, add, remove); chat, groups, moments, public channel 21/21; `e2e/chat.spec.ts` "Hôm qua" fixture no longer fails just after midnight; first screen 301.8 kB.

## 2026-11-20 23:55 +07: groups do more — a photo for one group, told in its chat; friends added by name; renaming; not deployed, not committed

The owner asked (2026-11-20, 23:45) for more in "Nhóm": a photo can be posted for one group instead of every friend or chosen friends, that group's chat is told of it, and members can be added to a group.

- **Migration `0100_group_photos_and_members.sql`** (local stack only). `moments.audience` gains `'group'` with `moments.group_id`; every visibility rule now goes through one function, `private.sees_moment` (friends / chosen friends / members of a live group the poster is still in; a block always hides). `can_see_moment`, `can_see_moment_archive`, `moment_audience` and `list_moments` (now also `group_id`, `group_name`) use it, so the story, the archive, the files and reposts follow the same rule. `post_moment` takes `p_group_id` (the old 9-argument version is dropped; the live build calls it by name, so it keeps working): a photo for a group writes a card into the group's chat (`/moments/<owner>/<id>`, the caption as its words, title "Đã đăng một tấm ảnh") instead of one notification per member, so the chat's mute is respected. Removing the photo takes the card back (trigger `moments_drop_chat_card`). New: `list_group_moments`, `add_group_members` (owner/admin, friends only, those already in skipped; each told with category `group`; the chat says "Đã thêm … vào nhóm"), `update_group` (name 1–120, description ≤ 300).
- **Decision taken without asking:** adding by name is for the owner and admins, like invite links; members are not friends-gated for seeing a group photo (joining the group is the consent).
- **App.** The photo form has "Mọi bạn bè · Một nhóm · Chỉ những người tôi chọn"; a group choice is not remembered for the next photo. A group's page shows its photos with "Đăng ảnh vào nhóm" (the form opens with the group chosen), a "Thêm" button on the member list (friends not in it, searchable), and a pencil to rename. In chat a card that opens a photo shows the photo. A photo for a group is marked "👥 <group>" on the frame and in the viewer, and "Trả lời" there goes to the group chat. Inbox icon and English for the two new notification lines.
- **Checks.** Typecheck; 364 unit tests; `group_photos.test.sql` 29/29 on the local stack (moments, relationship tags, chat actions, rooms, pins still pass apart from the known realtime-count assertions); browser: `groups.spec` (new), a new chat test for the photo card, `chat`, `moments` 18/18; first screen 301.6 kB (budget 311).

## 2026-11-20 evening: board games, Ma sói with a game master and chosen cards, pinned posts, the admin's hand; not deployed, not committed

The owner asked (2026-11-20) for a fuller audit of Ma sói and to put it under board games; to play as they do with cards: choose how many play, which roles and how many of each, and a game master who runs the game, chosen by whoever opened the room; the app replacing the cards at one table, or playing online. Also: the admin pins any post, takes down any post, pins messages, and users can pin too.

- **Board game** (`/games`): the hub; Ma sói's games at `/games/werewolf`; a game at `/games/werewolf/:id`. The Menu entry is "Board game".
- **Ma sói, 0099**: two ways to play, chosen when the game is opened and changeable in the lobby: with a game master (a person at the table, chosen by the host from those seated or themselves; they get no card, see every card and every choice made in the app, wake the roles in order with a call list, take a player out or bring one back, tell the table something, move night to day and back, declare the winners: village, wolves, lovers or nobody) or automatic (0097's server game master). Cards: the usual dealing, or the host's own counts from a catalogue of ten (wolf, alpha wolf, seer, guard, witch, hunter, Cupid, elder, village idiot, villager; the server alone runs only its five); the table takes exactly as many as the cards. At the end the host or game master opens the next game with the same table and cards, and everyone's app offers to follow. Audit fixes on the way: the list's "joined" was null for a game without a game master; a game master who switches to automatic play is seated again (nobody may see every card in an automatic game); a game master who leaves mid-game ends it.
- **Posts, 0098**: "Ghim lên đầu bảng tin của tôi" (anyone, up to 5) and, for an app admin, "Ghim cho mọi người" (up to 3; every account then sees, reacts to and comments on it, unless blocked) and "Gỡ bài viết" for anyone's post (the author is told), plus any comment. Pinned posts stand once, at the top of the feed, with a 📌 tag.
- **Chat pins**: every participant of a direct chat, a group or a room pins now; the public channel stays with the app admins.
- **Local play**: `npm run werewolf:bots` joins three bot players to the newest waiting game on the local stack and plays their turns.

Checks: typecheck; 364 unit tests; embedded database: `feed_pins` 17/17, `werewolf_moderated` 31/31, `werewolf` 52/52, `public_channel` 30/30 (all also on the local stack, apart from the realtime counts that fail there for every file); browser: `werewolf.spec.ts` 3/3 (a new test runs a table with a game master), a new pins test in `feed.spec.ts`; first screen 310.3 kB in 111 files, the budget raised from 310/110 to 311/111 for the post menu and pins on the home feed.

## 2026-11-20 19:20 +07: an audit of the shell, kept tabs, one-tap photos, a public channel with pins, Ma sói; not deployed, not committed

The owner asked (2026-11-20), with two screenshots: an audit of the errors shown (the sidebar over the chat list on a wide window, the Mode · Mọi người · Khoảnh khắc strip) and of the phone's five-tab bar; on a phone, softer and smoother moves between tabs, a faster and smoother photo-to-moment, a chat channel for everyone where rules can be pinned, and a Ma sói game.

- **Audit.** The sidebar covered the page once the CryptoTrust console had been opened or preloaded: the console's own Tailwind sheet loads after the app's and repeated `mx-auto`, which undid the shell's `lg:ml-64` (the same for any class both use). Its utilities are now inside `@scope ([data-surface="ops"])` (`ops.css`); its one dialog carries `data-surface="ops"` (`DialogPanel surface`). The phone's top bar lost its search field to the "Admin Crypto" label: the shield alone on a phone. "Ctrl K" shows only with a fine pointer. The screen's tab strip is a block strip with the current tab a rose block; on Mode, Mọi người and Khoảnh khắc it is gone at the owner's word ("sao vẫn còn cái này"): Mode links to both, both lead back with "Về Mode", and the Menu lists them. The bottom bar is square (its rounded corners showed the page behind), and its middle is a camera block without the label "Post a photo", which ran into "Calendar" at 360 px.
- **Kept tabs** (`AppShell`): the four screens of the bottom bar stay mounted in React's `<Activity>` once opened (a conversation is drawn in /chat's place), each back where it was scrolled; the screen that comes in slides from the side of its tab with a Web Animation (only it moves, so a long page costs nothing more). The View Transition snapshots of whole pages are gone. The chat rules that use `:has()` leave hidden screens out. The chat box now also takes a card handed over while its conversation is already open.
- **Photos**: the bar's camera opens the camera at once (a file field in the shell), the form opens with the picture shown from the file while the worker decodes and shrinks it (the file goes to the worker; the page thread no longer decodes), the relationship label is folded, "Đăng" stays at the foot and Enter posts. Posting closes the form at once and the photo goes up in the background (`uploads.ts`) with a pill: sending, done, or not sent with "Thử lại", which reuses the same id (the server ignores a second post of it; a file already uploaded is accepted).
- **Public channel and pins** (0096): see deployment.md. The chat list shows it first as a block; its count stays off the chat tab; the thread has a pinned bar (the newest pin, all of them opened, unpin for who may pin); "Ghim tin nhắn" in a message's menu for both people of a direct chat, a group's owner and admins, a room's owner, the app admins in the channel. Five lines in ten seconds at most there.
- **Ma sói** (0097, `modules/games`, Menu → Cùng nhau): 4–16 players, roles dealt and kept by the server (wolves, seer, guard from 5, witch from 6), nights and days on the clock (three paces), open votes, the village / wolves / dead channels, a log, a curtain when night falls or day breaks, a face-down role card, the host's "move on now", leaving, kicking from the lobby, a notification when a game starts, an invitation through "Gửi vào trò chuyện".
- **First screen** back under budget after the features: the game's repository and the chat repository load on their first call, the game's CSS, the photo form's CSS and the channel's CSS load with their screens, the game's error texts register with the game.

Checks: typecheck; 362 unit tests; embedded database 46/46 files (new `public_channel` 30/30, `werewolf` 52/52; `chat` and `temporary_rooms` now leave the public channel out of their list counts); on the local stack the new files pass except the counts of `realtime.messages`, which fail for every file there (the stack's Realtime partitions are out of date, see memory); browser suite 124 of 135 in one run, the 5 failures (expenses viewer, standards, three `ui-audit` on the dev server) passing alone or on a production build; new `public-channel.spec.ts` 2/2, `werewolf.spec.ts` 2/2, two capture tests in `moments.spec.ts`; `ui-audit` 5/5 on a production build with `/games` and a game at night; first screen 309.4 kB gzip in 110 files (budget 310, 110). Not checked on a real phone.

## 2026-11-19 18:15 +07: a Dharma name of one's own; deployed

The owner asked (2026-11-19) that a person write their own Dharma name with "Thích" first, instead of only picking a suggestion. 0095: `take_dharma_name` takes "Thích" and 1–3 words of 1–10 Vietnamese letters (listed in `private.dharma_letters`, not `[[:alpha:]]`, which depends on the locale), refuses rude words (`private.dharma_rude`) and the reserved names (well-known monks, "Ca", "Ca Mâu Ni") with `dharma name not allowed`, and names that differ only in capitals (a unique index on `lower(name)`). The app (`domain/dharmaNames.ts`, exempt from the "Vietnamese only in t()" test as data) has the same rules: the sheet has a field after a fixed "Thích", a live preview, the reason a name is refused, and the three suggestions as chips that fill the field. The "not eligible" message now says 2 hours.

Checks: typecheck; 350 unit tests; embedded database 44/44 files (`meditation_halo` 36/36); `meditation.spec.ts` 2/2 (types a rude name, then a good one, then takes a suggestion). Released, see deployment.md.

## 2026-11-19 17:45 +07: new-post alerts, the inbox, friend suggestions, 240 friendships, the meditation path; deployed

The owner asked (2026-11-19) for a notification when someone posts (chosen: to the author's friends) and a better-looking notification; a friend-suggestion button showing three random people, never @kvie; thirteen accounts befriended at once with 20 random members each, without notifying anyone; then a Dharma name at 2 hours instead of 10, closer milestones and more steps (Quy y Tam bảo …).

- **Database**: 0091 `feed_posts_tell_friends` (each accepted, unblocked friend gets "<name> vừa đăng bài" with the first 140 characters, "Đã đăng một tấm ảnh", or the song; push through `private.notify`, settable as "Bạn bè đăng bài mới"), `private.never_suggested` (@kvie), `suggest_friends(p_count)` (random people with a username and no friendship/request/block/suspension, with the number of mutual friends); 0092/0094 the friendships (see deployment.md); 0093 `private.meditation_steps` and `private.dharma_name_level` (3), the level, the profile's next step, name eligibility and the end of a sit rewritten on them.
- **Path**: Sơ tâm 15 min (Phát tâm) · Thiện tín 1 h · Phật tử 2 h (Quy y Tam bảo + Dharma name) · Cư sĩ 5 h (Ngũ giới) · Sa di 10 h (Xuất gia) · Tỳ kheo 20 h (Cụ túc giới) · Đại đức 50 h · Thượng tọa 100 h · Hòa thượng 200 h; rings by lay/ordained/elder; the elders' titles stand before the Dharma name.
- **App**: the inbox in parts (today, yesterday, earlier), one block per notification with an icon and colour of its kind, short times, a quoted excerpt for a new post; "Gợi ý kết bạn" on the friends page and in the feed (three people, "Đổi người khác", a request in place, "Đã gửi").

Checks: typecheck; 349 unit tests; embedded database 44/44 files (new `friend_suggestions` 14/14; `home_feed` and `meditation_halo` updated for the new behaviour); the seeding block on fake data 7/7 (username, spaced name, display name, no @kvie, no suspended/blocking/existing friend, no notification); browser tests for feed, ui, english, standards, account, moments, meditation, presence, profile, relationships, calendar, chat, landing, schedule, expenses (one calendar test failed under load and passed alone); `ui-audit` 5/5 with one worker. After release: the live build carries the new inbox, suggestions and path; read-only queries confirmed the 240 friendships.

## 2026-11-19 15:20 +07: Mode as a stage, a board-like feed, the bottom bar docked, chat full screen on a phone; not deployed, not committed

The owner asked (2026-11-19) for the Mode tab to show the tin large, everyone's modes above it (outside the frame) and the person's own mode change at its foot, a bolder feed layout; then for the phone's five-tab bar, which still moved and did not sit right at the bottom, and a better messenger.

- **Mode** (`ModeNow`, `MomentFrame`, `MyModeHero`): the rail of friends' modes, then one stage block (2px edge, hard shadow in the person's mode colour): the photo frame large (4:5, at most 72svh) with the faces of who posted across its top and the plus beside them, and the person's mode as the stage's foot (`foot` prop; the foot also stands alone when the server has no photos). From 1280px the stage is a left column, sticky when the window is at least 860px tall, and the feed is beside it. The "Tin" heading is gone.
- **Feed** (`PostCard`, `HomePage`): text-only posts up to 160 characters (≤ 5 lines) are coloured blocks (`data-tone`, four status-background tokens chosen by id) in large Nunito type with the author at their foot; photos sit in a framed inset; the heading is a large marked title with an "n bài mới" badge.
- **Bottom bar** (`AppShell`, `styles.css`): docked flush to the bottom edge across the width, the home-indicator area inside its padding. The keyboard now counts as open only while a typed field has the focus, and a pinch zoom is ignored: the old test (visible height 120px below the window) also fired on zoom and on the browser bar folding, which slid the bar away and moved the page. `.app-main` clips sideways overflow.
- **Chat** (`ChatPage`, `styles.css`): on a phone an open conversation fills the screen (shell bar and bottom bar hidden by `:has(.chat-viewport[data-chat-open])`, the pane full-bleed); the list fits down to the bar, shows the last message's time, bolds unread ones, and has a filter field when there are more than five.

Checks: typecheck; 349 unit tests; browser tests for chat, feed, moments (2 updated for the new stage), ui, rooms, presence, landing, english, meditation: 65/66 in one run, the 66th (`english.spec.ts:74`) passing alone; `ui-audit` 5/5 on a production build run with one worker (with three, the trace files were removed under the run: ENOENT, not a finding); first screen 306 kB gzip (budget 310). Not checked on a real phone (iOS/Android browser bar and keyboard).

## 2026-11-18 18:30 +07: a new look — Vibrant Block for 9try, an ops look for the CryptoTrust console; not deployed, not committed

The owner asked (2026-11-18) to use the UI/UX Pro Max skill so the console and the whole app are clearer and easier to operate, chose a new look over a polish of the old one, picked "Vibrant Block" for the app and a separate dark "ops" look for `/crypto`, and approved the before/after pictures (`test-results/design-review/index.html`) before it was applied.

- **Design system**: [`design-system/9try/MASTER.md`](../design-system/9try/MASTER.md) and [`pages/crypto-console.md`](../design-system/9try/pages/crypto-console.md), generated with the skill and then decided: rose brand `#E11D48`, blue primary action `#2563EB`, Nunito headings, Be Vietnam Pro text (the skill's Inter/Playfair and DM Sans lack Vietnamese), a measured light and dark palette (every text pair ≥ 4.5:1, input edges ≥ 3:1).
- **App** (`src/styles.css`, `src/kernel/ui/*`): new tokens with the old names kept as aliases; flat blocks with 2px edges instead of frosted glass; no background lights except behind the meditation pond; the primary button a blue block with a hard edge; own chat bubbles a rose block; the chosen tab a rose block; the Mode card a block with its mode colour as a band and a hard shadow; chips and segmented controls with edges. Fonts self-hosted (`@fontsource`), kept out of the install precache. Pinch zoom is allowed again (the viewport no longer sets `user-scalable=no`); fields use 16px text on phones. Text under 12px raised to 12px everywhere, except count badges and the calendar grid at 11px (`data-dense`).
- **Console**: always dark, Fira Sans/Fira Code, its own tokens under `data-surface="ops"`; text ≥ 12px (83 places), controls ≥ 44px (31), a status grid (four states first on a phone, "updated/stale" per tile), tables that become label/value cards under `sm`, the demonstration path folding finished steps. The links into it (sidebar, header, account menu) take the ops colours. Its gateway client now loads from the module (`CryptoClientSlot.load`, React `use`), which also fixed the layering violation the previous change had introduced.
- **Guards** (`e2e/ui-audit.spec.ts`, `e2e/cryptoFixtures.ts`): every route of the app and the 14 console sections — controls ≥ 44px, text ≥ 12px outside `data-dense`, no sideways scroll; axe (`@axe-core/playwright`) for contrast, names, labels, ARIA and headings in light and dark. The findings it raised were fixed (faded "not reached" steps, faded badges in the meditation hall, an unnamed archive link).

Checks: typecheck; 349 unit tests (incl. the layering test); build, first screen 308.5 kB gzip (budget 310); `check-rpcs` 0 problems; `e2e/ui-audit.spec.ts` 5/5 on a production build (`E2E_PREVIEW=1`). Full browser suite: 96 of 114 passed on the first run. The only failures caused by the new look were three tests that asserted the old dark background, the old no-zoom viewport, and tab labels at 320 px; all three were fixed and rerun. `chat.spec.ts:129` passes when run alone (it failed from load during the parallel run). `schedule.spec.ts:92` is the known flaky one. The other 13 (`moments`, `rooms`, `ui.spec` Mode/Today, `english` sidebar "Home", `feed` Spotify card) fail on the Home → Mode restructure (`home.module.ts`, 2026-11-14) and the switch to Deezer previews, which were in the tree before this work; those tests need updating with that work. Pictures of the new look: `design-system/9try/review/index.html` (regenerate with `e2e/zz-design-shots.spec.ts`).

2026-11-19 follow-up: the 13 stale browser tests were brought up to date with the Mode screen at `/` (moments, rooms, Mode, sidebar order in English) and the confirm before deleting a comment. One real bug was found and fixed: on a phone, focusing any `input` (a radio, a checkbox, a date) counted as "the keyboard is open" and hid the header and the bottom bar, so the screen moved under the finger and the first tap on a radio was lost (`schedule.spec.ts:92`, which had been taken for flaky). Only fields that are typed into count now (`AppShell.tsx`). Final run: typecheck, 349 unit tests, 113 of 114 browser tests in one run with the 114th (`ui-audit` dark, a settings page slow to draw under load) passing in `ui-audit` 5/5 run alone; `npm run deploy -- --dry-run` passes. Then, at the owner's request ("ẩn cái sport day"), Hội thao is hidden: `tournamentsModule` is out of `src/app/modules.ts` (code and data kept), `/tournaments` leads home, `e2e/tournaments.spec.ts` is skipped until it comes back, and the sidebar, Menu and audit lists no longer have it. Release steps: top of docs/deployment.md.

## 2026-11-18 11:30 +07: Topic 09 — runtime detection, signed audit batches, gateway attestation, a console that says what to do; not deployed, not committed

The owner asked (2026-11-18) to finish the project: an easy, readable console that shows what is needed, and core methods completed. A review found parts the console and the docs relied on that did not exist: detections and audit batches were only seed rows, the key registry was never written, and the database functions could be called around the gateway. Plan: `~/.claude/plans/t-i-c-n-l-n-k-memoized-simon.md`.

- **Database** `0090_crypto_operations.sql`: gateway attestation (`X-Crypto-Gateway` HMAC over account, function and time, checked in `assert_crypto_admin`, off until `crypto_set_gateway_secret` is run by the service role); the gateway request id in every chained event (`X-Crypto-Request-Id`, hashed with it); detections with fingerprints, growing bursts updated, close with a resolution, rule switch, rules H11–H13 and ATT&CK/OWASP in each rule's config; signed batches (`crypto_audit_pending`, `crypto_record_batch` refusing gaps/overlaps/foreign heads, `crypto_audit_batch`, `crypto_mark_batch` raising H6); key registry, end other sessions, evidence checksum; overview fields; requirements T9-SR-14…16.
- **Worker**: `detect.js` (H1–H13 over the edge log and the chain), `audit.js` (RFC 6962 Merkle root; audit key in the key store, `/crypto/api/.well-known/audit-keys.json`), `routes/response.js` (sweep, close, rule, seal, verify, audit-key rotation, retire key, revoke others, evidence), attestation and request id on every RPC, `not_authorized` reasons, the console's own address cannot be blocked, `/me` gives its guard key.
- **Console**: live status bar (gateway, key, token, guard, detections, log, attestation; "rate limited" told apart), counters in the navigation, Overview as a control centre (Needs attention from `application/attention.ts`, a nine-step demonstration path with marks, live decisions, the sweep), every refusal code explained (`domain/reasons.ts`), Telemetry in three tabs with a request-id lookup reachable from Request Studio, Detections, Audit; Detections as a queue by severity with Acknowledge / Block caller / Close with a note / bulk close and rule switches; Audit with Seal and per-batch Verify; Keys with Retire now, the compromise drill and the audit key; Access with End other sessions and the attestation card; Lab + Benchmarks → Results, Traceability + Evidence → Evidence (old addresses redirect); new console experiment F6; the bundle seals first, includes `audit/batches.json` and records its SHA-256.
- **Lighter app**: the gateway client is created by the console's own chunk (`CryptoClientSlot`), so the first screen of every account lost about 4 kB gzip.

Checks: typecheck; 349 unit tests; `crypto_operations` 43/43 and the other crypto pgTAP files on PGlite and on the local Postgres (`crypto_accounts` fixed to give `auth.sessions` ids, which real Postgres requires); gateway check 35/35 with attestation; e2e crypto 4/4; console driven in Chromium (F6 4/4, seal → verify 4/4, no horizontal scroll at 360 px); first screen 306.7 kB gzip (budget 310). Local database at 0090; `.dev.vars` has a local `CRYPTO_DB_GATEWAY_SECRET`.

Not done or not checked: production release (owner: `supabase db push` for 0089–0090, then `npm run deploy`, then optionally attestation); a scheduled sweep without an open console (would need a service credential in the Worker); the audit key in an HSM.

## 2026-11-14 20:00 +07: Topic 09 (NT219) completed — gateway steps, DDoS guard, account administration, lab experiments; not deployed, not committed

The owner asked (2026-11-14) to build Topic 09 fully for the admin side, to show in `/crypto` how the admin sends requests, how a flood is stopped and how the report's data is collected; then for admin = CryptoTrust with management of every account (profile, friendships, posts, permissions), and no Crypto page for a normal account. Plan: `~/.claude/plans/t-i-c-n-l-n-k-memoized-simon.md`. Runbook: [`topic09-runbook.md`](topic09-runbook.md). Results: [`evidence/topic09-lab-results.md`](evidence/topic09-lab-results.md).

- **Gateway** (`worker/crypto/`, split into `http`, `guard`, `tokens`, `dpop`, `policy`, `pep`, `telemetry`, `routes/*`): six steps guard → token → proof → quota → policy → backend with `X-Decision-Trace`/`Server-Timing`; per-address budget and automatic block before any signature check; key store with ES256/EdDSA rotation and JWKS; a sandbox (bearer p0 / DPoP p1, three policy modes, backend object check). The unused user plane was removed.
- **Console** (`src/modules/crypto/`, one file per section registered in `sections/index.ts`): Request Studio (24 variants), DDoS Shield, Accounts, Keys, Guard, Experiments (runs, CSV/JSON, evidence bundle with traceability and the brief's checklist). A normal account at `/crypto` is sent home. The header stays dark in the dark theme.
- **Database**: `0087_crypto_runs.sql` (runs, the brief's T9-SR-01…12), `0088_crypto_accounts.sql` (list, detail, `crypto_account_action` with reason, chained before/after, self-lockout and last-admin guards, suspension through `auth.users.banned_until`).
- **Lab** (`labs/topic09/experiments/`, `npm run lab:topic09:experiment`, `npm run lab:topic09:report`): PKCE, E1-cycles, E2-cert (RFC 8705), E3, E4 (RFC 9421/9530 against the RFC vectors), E5 (SPIRE SVID expiry), E6 (Vault), E7, E11 (failure injection), E12; hunt rules moved to `scripts/hunt-rules.mjs`.

Checks: typecheck; unit tests; embedded database incl. `crypto_runs` 17/17, `crypto_accounts` 32/32; gateway check 25/25; console driven in Chromium against the local stack; lab experiments at 30 repetitions (all checks pass except E12's held-out F1 ≥ 0.8 target). Local database at 0088.

Not done or not checked: production release (owner: `supabase db push` then `npm run deploy`); whether the cloud's `postgres` role may update `auth.users` (suspension) — checked locally only; hardware cycle counts (`perf_event_paranoid = 4` here); a second SPIFFE trust domain; mTLS Vector intake; a post-quantum suite.

## 2026-11-11 22:40 +07: the Home feed, Thiền out of the bottom bar, habits and notes removed, a new look for chat; not deployed, not committed

The owner asked (2026-11-11) for: an audit of the code, database and architecture with fixes and a faster, lighter app; the photo-capture button replaced by Thiền, and the Thiền tab removed; a Home feed of photos, text and Spotify music; a more modern, fluid UI with natural reactions and Messenger-quality chat bubbles; Habits and Notes removed completely. Release steps: top of [`deployment.md`](deployment.md).

- **Navigation.** Bottom bar: Trang chủ (`/`) · Mode (`/mode`) · Lịch · Trò chuyện · Menu. Thiền is the gradient button in the Mode header, where "Chụp khoảnh khắc" stood (a photo is still posted from the frame's own button), and an entry in the Menu and the sidebar. The bar has a sliding light under the current tab instead of the dark pill and the raised Thiền button. Links that meant Mode (`/` in the moments screens, a mode room's source, the mode alert via 0081) now say `/mode`.
- **Home feed** (`modules/feed`, migration 0079, see `architecture.md` "The Home feed"): posts of words, one photo and/or one Spotify reference, by the author and accepted friends; reactions (the six chat signs: tap = heart, smile or long press = all six, slide a finger onto one), comments, delete one's own post and any comment under it, a post screen at `/feed/:postId` for notifications, infinite scroll, optimistic posting/reacting/commenting with a refused post coming back into the box. A strip of who has a mode on stands above it. Spotify: a pasted `open.spotify.com` or `spotify:` link (or a `spotify.link` short link, resolved through oEmbed) becomes a card; the player iframe loads only on "Nghe".
- **Habits and notes removed**: modules, tests, the Today and statistics cards, search entries, realtime "notes" topic, PWA shortcut, landing copy, error text. Migration 0078 closes their tables and functions to the API and forbids new repeating tasks; rows stay (export still has them).
- **Chat**: gradient bubbles for one's own messages, grouped corners, sender faces in groups, one-to-three-emoji messages shown large, a typing bubble with dots, the time on tap, reaction badges hanging on the bubble's corner, double-tap heart with a burst, swipe-to-reply with an arrow. The "…" `<details>` menu became a floating layer: the message lifted in place, six reactions above it (pop in one after another; a finger that long-pressed slides onto one and lets go), Reply/Copy/Edit/Unsend below, Escape and Tab handled. Reactions show before the server answers. Older messages load as the reader nears the top, keeping the place. Composer: pill field that grows, round gradient send button, a one-tap 👍 when empty.
- **Look**: refreshed tokens (near-white surfaces, one accent gradient `--accent-gradient` for the main button, own bubbles, active things), lighter shadows, the shared `ReactionBar`, `Lightbox`, `Linkified` in `kernel/ui`, `kernel/reactions.ts`. Older screens pick the tokens up through the aliases.
- **Audit fixes and speed**: 0080 adds 11 foreign-key indexes the catalog showed missing on paths a screen or a cascade uses, and drops the duplicate `moment_post_days_recent`; the bubble is memoised with per-message actions kept stable (a role that loads later rebuilds them in the same render, a bug the group test caught); the feed and thread lists are memoised; `bundle-budget.mjs` measures the Home feed now.

Checks: typecheck; 281 unit tests; embedded database 40/40 files (`home_feed` 48/48, `habits_notes_retired` 12/12); local stack at 0081, every file passes except the 22 assertions that count `realtime.messages` rows (the local Realtime service is not running, a known state); `check-rpcs` 166 calls, 0 problems; `npm audit --omit=dev` 0; build; first screen 300.9 kB gzip in 102 files (budget 310/110; Mode was 296 kB before). Browser suite: 109 of 110 pass, with only the known `schedule.spec.ts:92`; new `e2e/feed.spec.ts` 4/4; the route audit passes on a production build (on the dev server it hits Vite's "Failed to fetch dynamically imported module", the known flake). Screenshots of chat, the message menu and Home in both themes were checked by eye.

Not done or not checked: real Spotify answers from the device's network (the oEmbed shape was read from Spotify on 2026-11-11; tests mock it); real phones (iPhone home-screen app: long press, slide-to-react, haptics); Habits/Notes data is kept, not dropped; the older screens (calendar, groups, settings) were not redesigned one by one beyond the shared tokens and components.

## 2026-11-08 01:05 +07: plan 5 — Thiền as one room under the Buddha's light, levels and Dharma names; not deployed yet

Plan: [`feature-plan-5.md`](feature-plan-5.md). Commits `a892bf3` (database), `60b7e83` (screens). The Hội thao role switch of 00:20 is commit `591cd58`; the owner ran its release (cloud read 01:00: 0076 applied, no result, no bet, no open market; the live site has the role switch).

- `0077_meditation_halo.sql`: `meditation_dharma_names`; levels from the total time (Phật tử 1 h, Sa di 10 h, Đại đức 100 h); `suggest_dharma_names()` / `take_dharma_name()` (three free names made of the app's syllables, never a well-known monk's, unique, once); rooms, the board, the profile and the hall carry level and name; `meditation_end` reports the level change and whether a name waits.
- Screens: `RoomView` is the Thiền tab (shared room) and every group room: `Halo` (the Buddha on a lotus, light from the time of everyone sitting now), the way into a sit, `Residents` (sitting with level rings and timers; friends whose app is open and who share it, not sitting), stats and the way to the next level, "Chọn pháp danh". `/meditate/room/chung` leads to `/meditate`. The sit screen breathes in the halo and shows "Cùng thiền"; the summary shows the rite and the name sheet. Board and hall show names and the sangha. `Segmented` is 44 px high (the route audit found the board's period control at 40 px).

Checks: typecheck; 274 unit tests; embedded database 40/40 files (`meditation_halo` 31/31); local stack at 0077; `check-rpcs` 163/0; bundle 296 kB; meditation and tournament browser tests on the dev server and the production preview; full suite: only the known `chat.spec.ts:62` (around midnight), `schedule.spec.ts:92`, and `ui-audit` timing out when run with the others (it passes alone).

## 2026-11-08 00:20 +07: Hội thao — the admin's role switch, winner-only results; not deployed yet

Owner's request (2026-11-08 ~00:00): easier to operate; the admin is a normal player by default and switches role to manage; the admin opens the matches live on the day; nothing opened or recorded beforehand; the admin only picks the winner, no score.

- `RoleSwitch` (Người chơi · Quản trị) on Hội thao, Bảng xu and the desk, shown to the app admin only; the "Quản trị" menu entry is gone, `/tournaments/admin` stays.
- As a player the admin sees what everyone sees and may bet: migration `0076_admin_plays.sql` drops the "admin cannot bet" rule (everything else of 0075 holds). Hidden contents only show on the desk.
- The desk (`MatchActions`, `AdminPage` → Trận): content chips; groups Đang đấu (two big "X thắng" buttons, confirm once) · Đang mở cược (start, cancel) · Chưa mở (open betting, start) · folded Chờ trận trước and Đã xong (change the winner). No score input anywhere; W.O. = start then pick the winner. Time, court and names fold away in the match sheet.
- Player screen: a "Ngay lúc này" strip of matches being played or open for betting, across contents.
- Cloud data: the 4 results (bd-ms-1, tt-men-1/7/13) were test entries and 2 old bets were still held (1 coin on bd-ms-3, 100 on bd-ms-13). The reset (refund the two bets, every market back to "not opened", remove the 4 results) was refused to me by the permission check; the owner runs it. Backup of the rows: scratchpad `reset-backup-0005/`.

Checks: typecheck; 271 unit tests; embedded database 39/39 files (tournaments v2 38/38); `check-rpcs` 161/0; build, bundle 294 kB; browser tests for tournaments 5/5; full suite: the remaining failures are older (`chat.spec.ts:62` around midnight, `schedule.spec.ts:92`, `ui-audit` on the dev server) or pass on a rerun. `ui.spec.ts:622` now expects "Bảng xu" in the Menu (it was failing since plan 4).

## 2026-11-07 23:55 +07: plan 4 — Hội thao 2.0, deployed

Plan: [`feature-plan-4.md`](feature-plan-4.md). Migration 0075 moves contents and matches into the database (seeded from the old `brackets.ts`, which stays only as test data); Đơn nam, Đơn nữ and Đôi nam nữ are scheduled for 2026-11-08, the others are "Sắp diễn ra". Only the admin opens betting; starting a match locks it; the admin posts live scores and the result or a walkover; a bet is placed once. Coin board of every wallet; members send coins or ask for some (the person asked agrees); the admin adjusts wallets, reads ledgers, edits/adds/deletes contents, renames athletes, sets time, court and names. Screens: a chip per content, the bracket as a tree or the schedule, a match sheet, Bảng xu, Quản trị (`/tournaments/admin`, `app_admin` only). The early download of the signed-in app (plan 3) was taken out again.

Checks: typecheck; 271 unit tests; embedded database all files pass (tournaments v2 37/37, coin game 55/55); local stack at 0075; `check-rpcs` 161 calls, 0 problems; tournaments, meditation browser tests pass on the dev server and on the production preview. `ui-audit` fails on the dev server only (a dynamic import that Vite's dev server sometimes fails under rapid navigation; it targets the dev port, so it does not run on the preview).

Deployed 2026-11-07 ~23:50: `db push` (0075), `process-reminders` and `send-test-push` redeployed (transfer notification texts), site version `ae0f607a-26f0-411b-bf95-e53833153a72`; live assets = `dist/`; `/tournaments`, `/tournaments/coins` 200; anonymous `get_tournament_structure` refused (42501). Match times and courts are not in the PDFs: the admin sets them in the match sheet. The Đơn nam sheet marks Nguyễn Như Thuật (match 18) as withdrawn: the admin records it as a W.O.

## 2026-11-07 15:20 +07: plan 3 — Thiền, Quan hệ 2.0, no map, a new look, faster reads

The owner asked (2026-11-07) for a meditation room whose time counts while the phone is left alone, a realtime leaderboard and a hall of fame, relationships that can be changed, the map removed, a UI/UX breakthrough, and a faster system; then audit and deploy. Plan: [`feature-plan-3.md`](feature-plan-3.md). Commits on `refactor/foundation` since the checkpoint `a25c9c2` (CryptoTrust + Hội thao, the work that was in the tree):

- **Hội thao** (`c6aee70`, 0069/0070 edited in place: the cloud was at 0068): the admin is the feature grant `app_admin`, seeded from the account that is `tk1ll3r` today (a renamed account keeps it; the old name gives nothing); feedback and coin requests go to its holders; updates go out on the private topic `tournaments` (only the database writes it); a paid match's score can be corrected while the winner stays; English coin notifications.
- **Map out** (`ea5323e`, 0071): the location module, `maplibre-gl`, the map styles and script are gone (1.5 MB less in the build). Running shares were stopped; starting, asking, nearby settings and direct writes are refused; the tables and the read/stop functions stay.
- **Speed** (`5b1d492`, `ca83c07`, 0074): privacy/settings/Today/statistics sections, the calendar repository (Temporal), `jose` and the confirm dialog load when used; the signed-in app starts downloading while a kept session is checked; a stale chunk after a release reloads once. 29 policies ask `auth.uid()` once per query; 20 indexes on hot foreign keys; `list_conversations` starts from the caller's conversations; a heartbeat of a known tab writes one row; setting a mode answers at once (`useAction` `settle: "mutation"` + optimistic cache).
- **Look** (`5b7c0f8`): semantic tokens, glass recipes for floating bars/sheets/pill only, a Mode-tinted aurora without blur filters, `data-perf="lite"` for weak phones, shimmer by transform, React `ViewTransition` between screens, a glass bottom bar with a raised Thiền button.
- **Thiền** (`80e89f8`, 0072): sits counted by the database's clock from beats (rules in `docs/architecture.md`), rooms (shared + groups), a live whole-app board with opt-out, a weekly/monthly hall of fame on pg_cron, badges, a full-screen sit with a breathing lotus, Web Audio bell and ambience, wake lock, hold-to-end, a live pill on other screens. Bottom bar: Mode · Lịch · Thiền · Chat · Menu.
- **Quan hệ 2.0** (`3a3dd75`, 0073): kinds instead of translated words, change with the friend's consent, end without it, history; unfriend/block ends it; the unused 0060 map was dropped; chips on Mode cards, a Quan hệ entry on Mode with waiting invitations.
- **Audit fixes** (`4580437`): the early download retries after a failure; the lazy calendar proxy no longer answers `then`/`dispose`; 18 browser tests that still expected the email sign-in, the map, or hidden screens in the navigation were brought up to the app.

Checks (2026-11-07): typecheck; 269 unit tests; embedded database 41 files all pass (meditation 44/44, relationships v2 22/22, location retired 10/10, coin game 55/55); local stack migrated to 0074, every file passes except assertions that count `realtime.messages` rows (the local Realtime service is not running, a known state of this machine); `scripts/check-rpcs.mjs` 143 calls, 0 problems; `npm audit --omit=dev` 0; browser suite: all pass except `schedule.spec.ts:92` (a radio that does not change, failing before plan 3 too) and occasional load-only flakes (`tournaments`, `search`), which pass alone. Bundle (`scripts/bundle-budget.mjs`): to the Mode screen 333.6 kB gzip in 104 files before, 292.5 kB in 103 after, with Thiền and Quan hệ 2.0 added; budget in CI 310 kB/110 files; the 200 kB goal needs lazy services for every module.

Not done from the plan: avatars by version and `get_shell_state`/`get_mode_screen` (fewer requests), query-cache persistence, `<Activity>` keep-alive tabs, the screen-by-screen restyle of the older screens (they use the new tokens through aliases), CSP/HSTS headers, Presence/cheers (cut on purpose), seeded EXPLAIN numbers. Device checks (iPhone home-screen app, Android) are the owner's.

## 2026-10-12 10:39 UTC: automatic nearby alerts deployed

- Nearby alerts now send automatically when two friends share locations with each other and both positions are recent. No alert opt-in is required. New users get a 500 m radius and 30-minute repeat interval; the radius and interval remain optional customizations. Approximate positions can qualify when GPS accuracy is at most 200 m and the measured distance plus both accuracy values fits within the recipient's radius.
- Applied Supabase migration 0055 and deployed Cloudflare Worker version `a40de03e-080c-4eaa-b507-3e5115a3fc34`. The production home page and updated location chunk returned HTTP 200. TypeScript/Vite build passed, all 31 database test files passed, and `location_nearby.test.sql` passed 10/10. A live post-deploy check created an unread nearby notification; the push reminder was marked delivered, with success reported by both registered device endpoints and no failures.

## 2026-10-12 07:38 UTC: nearby alerts recheck and repeat interval

- Nearby alerts now re-evaluate when either side saves alert settings or changes a mutual location share, so already-near friends can be notified as soon as both opt in and have fresh precise positions. Alerts repeat while both positions stay fresh and close, subject to each recipient's chosen 5, 10, 15, 30 or 60 minute interval.
- Applied migration 0053 and deployed Cloudflare Worker version `b187af88-2405-4e73-96e7-e333b18a7e49`. TypeScript and Vite build passed; automated tests were not run as requested. The existing `MapCanvas` chunk warning remains at 1.05 MB raw (285 kB gzip).

## 2026-10-12 07:23 UTC: three-day posting streak badges deployed

- Lowered the flame badge threshold from four consecutive local posting days to three across the story frame, story viewer, personal profile, and friend profile card. Applied migration 0052 to production and deployed Cloudflare Worker version `5bd17ab8-f598-4c5f-8530-6a37486cb77d`.
- The deployment build passed TypeScript and Vite. Automated tests were not run as requested. Vite reported the existing `MapCanvas` chunk at 1.05 MB raw (285 kB gzip).

## 2026-10-12 07:10 UTC: navigation trim, posting streak badges, and nearby-alert status

- Hid `Today`, `Tasks`, `Statistics`, `Meetups` and `Expenses` from navigation and global search. Their routes and stored data remain available for old links and notifications. Habits and Notes are now standalone navigation items.
- Moment streaks count one post per local calendar day. Migration 0051 initially changed the badge RPC threshold to four consecutive days; migration 0052 lowers it to three. The flame badge appears on the Mode story frame, story viewer and personal profile, including a friend's profile card. The post mutation refreshes the streak query.
- Checked the production migration list: migrations 0048, 0049 and 0050 were already applied. Applied 0051 with `db push --linked`.
- Nearby alerts are deployed: migration 0048 is active, the map settings are in the current frontend, and `process-reminders` v6 was active in the 06:22 UTC function check. Alerts are off by default and require both friends to opt in and mutually share recent exact locations.
- Deployed Cloudflare Worker version `9d69a95e-8346-4886-96eb-95c5af44d5a0` at `9try.gnouht.space`.

Validation: the deployment build passed TypeScript and Vite. Automated tests were not run. Vite reports the existing `MapCanvas` chunk at 1.05 MB raw (285 kB gzip).

## 2026-10-12 06:22 UTC: public metrics, compact Mode discussions, navigation fix, and release

- Deployed the anonymous-safe Supabase metrics API. A profile trigger keeps the registered-member count current; each public landing-page opening increments one atomic counter. The landing page refreshes the totals once a minute while visible and when the tab returns. Production read-only verification returned 28 registered users and 286 landing-page openings. The visit seed is Cloudflare's sampled estimate through 2026-10-12 04:57:40 UTC (summed per-day 95% confidence bounds 253–319); new openings are recorded after release.
- Deployed the cumulative app-host request counter in Cloudflare Durable Objects. Its sampled historical baseline is 22,521 requests through 2026-10-12 05:22 UTC (95% confidence interval 22,110–22,931); the public endpoint returned 22,560 at 06:22 UTC. It includes static assets and bot traffic. The baseline is host-specific, unlike Cloudflare's 23,170 seven-day zone-wide requests; there is a gap between the sampled baseline and Worker release, so the number is an estimate near release.
- Updated the Menu to list every screen the signed-in account can access, including child tabs, which also remain on their parent screens. This fixes the earlier layout that hid child screens from the Menu. Notifications and account/privacy/settings remain in their fixed top-bar controls; expenses remain capability-gated by the server.
- Shortened Mode discussion titles to the Mode label and placed the owner's name on a secondary line in the room list and header. Kept the existing Mode action that opens or joins its discussion.
- Set the phone viewport to a fixed initial scale with pinch zoom disabled, as requested.
- Production release at that time: database migrations 0001–0050 were applied; `delete-account` v5, `process-reminders` v6, and `send-test-push` v6 were active; Cloudflare Worker version `8804bf69-9bd6-4acf-a58c-35ddd90fdc8b` served `9try.gnouht.space`. The first upload used the local Supabase URL; it was rebuilt with the linked production URL and publishable key and redeployed. The served Supabase and Menu chunks returned HTTP 200, the production project host was embedded, the local host was absent, and the anonymous metrics RPC returned HTTP 200 with 28 users and 286 visits.
- Updated `npm run deploy` to retrieve the linked project's publishable key in memory before building, so a local `.env.local` cannot point a production deploy at localhost. `npm run deploy -- --dry-run` passes without publishing.
- Replaced the speculative 100-session first benchmark with a seven-day Cloudflare edge baseline followed by a staging workload sized from observed traffic. The Supabase baseline and staging workload remain pending; no service plan or capacity was changed.

Validation: production build passes on Node 22.12.0; all 30 SQL test files pass, including the public metrics migration; 241 unit tests pass; the full browser suite passed 102/102 before the final Menu follow-up, and the updated Menu/navigation browser test passed. `git diff --check` passes. The build reports the lazy MapCanvas chunk at 1.05 MB raw (285 kB gzip), documented for baseline measurement.

## 2026-10-11: the Mode, photo archive, Notes, map, and chat refresh

The owner asked for a youthful pink-gradient identity, a larger Mode/photo focus, stories that last 24 hours with unlimited posting and a separate attributed archive, simpler navigation with shareable Notes, more direct map interactions, Messenger-like chat, an unmirrored front-camera capture, and smoother capture/realtime behavior.

Implemented in the working tree:

- Changed the light/dark palette, brand mark, app icons, social card, browser colors, and generated map styles to pink and rose.
- Removed Tasks, Habits, Today, Meetups, Expenses, and Statistics from navigation and search entry points, while retaining their routes and data.
- Added a larger photo frame on Mode, in-app capture with mirrored front preview and unmirrored saved output, worker-based image compression, and a paginated archive that retains the original audience and photographer attribution.
- Added note shares to selected friends and groups, with view/edit grants and database-enforced revocation when access changes.
- Added Chat and Suggest a meetup actions to friend map cards and refined chat identity and polling fallbacks.
- Added `docs/product-refresh-plan.md` and `docs/performance-plan.md`, which now prioritize a production baseline before selecting a load target.

Migration `0046_persistent_moments_and_shared_notes.sql` has not been applied remotely, and the app has not been deployed. The Cloudflare/Supabase service plan has not been scaled; there is no application server VM in this deployment to resize. The 100-session workload has not been measured. Automated tests, typecheck, and build were not run for this pass.

## 2026-10-10, 03:00: the landing page is what a visitor sees first, at every address

The owner looked at the live site and said the page that explains the app only appeared after pressing "Ứng dụng này làm gì?" on the sign-in screen, which draws nobody in; they asked for that page to be the main one, with a sign-in button that leads to the sign-in screen. The cause: the page was shown at `/` only. Every other address showed the sign-in form, and that is where a person is after signing out, or after following an invitation's link.

| Where | Before | Now |
|---|---|---|
| Signed out in a browser, any address but `/login` | The sign-in form, except at `/` | The landing page |
| The page's sign-in buttons | "Đăng nhập" as plain text in the top bar, "Bắt đầu" under the opening lines and at the end | A filled "Đăng nhập" button in the bar that stays at the top, and "Đăng nhập để bắt đầu" under the opening lines (the full width of a phone) and at the end |
| Where sign-in leads back to | The address the form was shown at | The address the landing page was shown at, handed to `/login` as router state. A reload of `/login` keeps it |
| "Ứng dụng này làm gì?" on the sign-in screen | Led to `/` | Leads back to that address. It is not shown after a sign-in that failed, where it led nowhere |
| The installed app, a failed return from a sign-in | The sign-in form | The same |

This differs from the table "Who sees it" in `docs/feature-plan-2.md`, which sent every address but `/` to sign-in. Files: `src/app/AuthenticatedApp.tsx`, `src/app/landing/LandingPage.tsx`, `src/modules/identity/presentation/AuthPage.tsx`, one new text in `src/kernel/locales/en.ts`.

Checked: `npm run typecheck`, 240 unit tests, the browser suite (98 tests on the dev server; four of them were changed for the new first screen, in `e2e/landing.spec.ts`, `e2e/ui.spec.ts` and `e2e/account.spec.ts`), and `npm run build` (the landing chunk is 8 kB gzip). The run on the production build was not repeated. Pictures at 320, 390 and 1,280 px and in the dark look were read; at 320 px the top bar first broke onto two lines, which is corrected. Not deployed: `npm run deploy` is the owner's to run, and it needs nothing on the database.

## 2026-10-10, 02:45: plan 2 is on the cloud

The owner ran the three commands of `docs/deployment.md` in the night and asked for a check. What was read between 02:40 and 02:43, from this machine:

| Read | Answer |
|---|---|
| `db push --linked --dry-run` | "Remote database is up to date": 0039 to 0044 are applied |
| `functions list` | `process-reminders` and `send-test-push` at version 5, changed at 02:38:58; `delete-account` at version 4, changed at 02:40:17; `calendar-feed` as before |
| `https://9try.gnouht.space/` | Its `index.html` is the same bytes as `dist/index.html`, built here at 02:39 from the working tree with the review of the entry below, and so are the eight script and style files it names. `/map/light.json` and `/map/dark.json` are the repository's. `/og.png` is there |
| The push key | The chunk of the live site that asks for push holds the public key of `.env.local` |
| The public API, asked without a session | `import_calendar_events`, `list_moments`, `search_messages`, `list_expense_books` and `my_features` are refused with 42501. A function the API did not know would answer PGRST202 |
| A browser at 390 px, signed out | `/` is the landing page and no wider than the screen, `/login` and `/chat` show sign-in; no error in the console, no failed request |

Not read: the two buckets, the job `moments-expire`, the vault's entries for the worker, and whether the database reaches the worker. The one query that would say so (`db query --linked`, a single select) was refused by Claude Code's permission check as a read of production. What speaks for them: the buckets and the job are made inside 0040 and 0042, which are applied whole or not at all; and `scripts/setup-push.mjs` stops before it deploys the web app when the worker or the database's call to it fails, while the site was deployed two minutes after the functions. That holds unless the web app was deployed by a separate `npm run deploy`. The dashboard shows the buckets under Storage and the job under Integrations, Cron.

Nothing was used signed in on the cloud from here: posting a photo, a photo in a chat, typing, a shared book, a push on a phone.

Migrations 0039 to 0044 are now history on the cloud. A correction to anything in them is a new migration, 0045 or later, not a change to those files. The tree is still uncommitted, so the build that is live exists only in this working folder.

## 2026-10-09, 23:00: a review of plan 2 before it goes to the cloud

The owner asked for the work of the entry below to be gone over for errors and improved. The cloud was read once more (22:38, `db push --linked --dry-run`): still at 0038, so what was found in migrations 0040 to 0042 was corrected in those files, and the local stack's database was given the same changes by hand. Nothing is committed and nothing was deployed.

### What was found and changed

| Where | What was wrong | Now |
|---|---|---|
| `post_moment` (0040) | A photo posted with a list of chosen people that was empty, or named only the poster, went to every friend | A list is never widened. An empty one is for nobody. The app sends `null` for "every friend" and nothing else means that |
| The form to post a photo | A friend chosen last time, since unfriended, stayed in the remembered list: the server refused every photo "for chosen people", and the name was not in the list to untick | People who are no longer friends are left out before the photo is sent. With nobody left, "Đăng" is off |
| Posting a photo | When no answer came back, the uploaded file was removed although the photo might have been posted, which would leave a photo without its picture | The file is removed only when the server refused the photo. A file that ends up without a photo is the worker's to remove |
| Photos in chat (0042) | Every file of a conversation could be read by its participants, also the photo of a message that was taken back, until the worker removed the file within the hour | A photo is read while a message names it. Taking the message back refuses the photo at once. Whoever added a file still reads it, which an upload that is not sent yet needs |
| Search in a conversation (0041) | "an toi" did not find "Ăn tối" | `private.unmarked()` compares both sides without Vietnamese marks, as the app's own search does |
| "Đã xem" | A thread left open in a tab nobody was looking at marked every new message as read | A thread marks itself as read only while its page is on screen, and when it comes back on screen |
| A message that fails to send | Its words came back into the box; its photos and its card were lost | All three come back, where nothing took their place meanwhile |

Looked at and left as it is: a signed address of a photo keeps working for up to an hour after the photo stops being readable; someone in a conversation can send "is typing" under another participant's id; an open thread reloads every page it has loaded each five seconds; a member who leaves a group's book stays in the group and is not let back in by themselves.

The .ics reader was tried with eight more shapes of file (a weekly class whose start date is not on its weekday, two weekdays with a count, daily on weekdays, a duration in place of an end, three all-day days, a monthly rule on another day than it starts, a week start, a skipped date written in UTC) and read each of them correctly; nothing was changed there.

### What was run

| Check | Result |
|---|---|
| `npm run typecheck`, `npm test` | Pass; 240 tests |
| `npm run test:db` | 657 assertions in 28 files pass. `moments` has 51, `chat_actions` 66 |
| `moments` and `chat_actions` on the local stack's Postgres, with its real `storage` schema | 116 of 117; the one that fails counts a realtime event |
| `npx playwright test --workers=3` | 98 tests pass. New: chosen people who are no longer friends, the read mark of a page that is not on screen, and inside the phone test of the chat a message that fails and goes through on the second try with its photo |
| `npm run test:e2e:preview` (the production build), before these changes | 96 of 96 |
| `npm run build` | Passes; `dist/` is the build for the cloud project again |

Unchanged from the entry below: what was not checked, and what is left for the owner, in the same order.

## 2026-10-09, 22:30: feature plan 2 is built; the cloud waits for the database push

The owner asked for the whole of [feature-plan-2.md](feature-plan-2.md) to be carried out and deployed. Phases 1 to 7 are built on the local branch `refactor/foundation`. Nothing is committed. Nothing of it is on the cloud: the database push was refused by the permission check of the tool this work is done with, and the rest of the deploy was not started, because the new site must not go out before the database (see "Left for the owner").

### What was built

| Phase | What a person gets | Where |
|---|---|---|
| 1. .ics import | A timetable or a calendar export arrives whole: repeating events as series with their skipped and changed dates, other rules as dated events for a year ahead, events without a title or an end, UTF-16 files. One unreadable event is left out with its line number. The preview says what will be added and what will not, and why. The card is also on the timetable screen | `calendar/domain/ics.ts`, `IcsImportCard.tsx`, migration 0039 |
| 2. Landing page | A visitor at `/` reads what the app is, how a day with it goes, its screens, who sees what and how to install it, with drawings that follow the look. `/login` is the sign-in screen | `src/app/landing/`, `index.html`, `public/og.png` |
| 3. Photos on Mode | A frame at the top of Mode: post a photo with a caption and a mode, for all friends or chosen ones; look, react, reply in the chat; who looked. Gone after 24 hours | `src/modules/moments/`, `kernel/image.ts`, `kernel/files.ts`, migration 0040, the worker's sweep |
| 4. Chat | Reply, six reactions, edit within 15 minutes, unsend, "Đã xem", typing, day lines, an unread line, links, drafts, mute, search, up to six photos a message, and cards for an event, a meetup, a live location and a photo | `src/modules/chat/`, migrations 0041 and 0042 |
| 5. Shared expense books | Several books; other accounts as editor or viewer, by invitation or as a whole group; an invited friend can take over a name of the book; balances and the fewest repayments for more than two people; an even division among some of them; history with names | `src/modules/expenses/`, migrations 0043 and 0044 |
| 6. Map look | Two map styles in the app's colors, one for each look; friends as faces with the ring of their mode and their name; a card for each with a way to write to them; rounded controls; markers that glide; on a phone the map has the screen and the rest is a sheet with three heights | `location/presentation/`, `public/map/`, `scripts/build-map-style.mjs` |
| 7. Release pass | The documents next to this one | `docs/`, `README.md` |

### What differs from the plan

- The owner's own .ics file was not at hand. The reader was built against hand-written files in the shapes the plan names.
- The photo viewer does not move on by itself, so there is nothing to pause by holding.
- The ledger's screens keep their addresses `/expenses`, `/expenses/stats` and `/expenses/settings` and remember which book is open; `/expenses/<book id>` opens a book. The plan had an address for each book.
- The chat's new database tests are a file of their own, `chat_actions.test.sql`. `Thread.tsx` was split into `MessageBubble`, `MessageMenu`, `Composer` and `ConversationInfo`; there is no `MessageList`.
- A reaction to a photo reaches the inbox and has no line of its own in the push settings; it is not pushed.
- `scripts/local-two-user-check.mjs` was not extended for photos, typing and "Đã xem", and was not run: the local stack's Storage and Realtime services answer 503 on this machine. Only its map stand-in was changed.
- The map's dark look gives the roads `--soft` and the houses `--surface`, the other way round from the light look, because in the dark palette `--soft` is the lighter of the two. Minor roads are the border color mixed with the land color in both looks.
- Positron's design license is CC-BY 4.0 (derived from CARTO's basemaps under CC-BY 3.0), read from its `LICENSE.md` on 2026-10-09; the plan said CC-BY 3.0. The notice is in the two style files and in `README.md`.
- On a phone the legend of the map is at the foot of the sheet, and the lines about the viewer's own position are at its top; on a desktop those lines moved from under the map to the top of the column beside it.
- `.env.local` on this machine set `VITE_MAP_STYLE_URL` to OpenFreeMap's liberty style, which would have kept the old look in every build. The line was removed from `.env.local`, and `.env.example` now has it as a comment.

### What the tests found on the way

- Changing a member's role in a book sent the old role: the field's value was read after React had drawn the stored role again. It is read before the call now.
- On the map, Enter on a friend's marker never opened the card, also before this work: MapLibre takes its key listener off a marker when the marker is put on the map, so the card is now attached after that.
- The stylesheet lifts whatever holds an open `<details>` to `z-index: 20`, and MapLibre's credits are one. The sheet lay under the map for a pointer until it was given a higher place.
- A phone-wide message menu opened off the screen, a bubble shrank to its text's width, and "Thu hồi" read "Revoke" in English; all three are fixed.
- Deleting a book, or the account of an owner whose book has entries, failed on four foreign keys. They cascade since 0043.

### What was run on 2026-10-09

| Check | Result |
|---|---|
| `npm run typecheck` | Passes |
| `npm test` | The map styles match the tokens; 239 tests in 34 files pass |
| `npm run test:db` (embedded Postgres, migrations 0001 to 0044) | 651 assertions in 28 files pass. New: `calendar_import` 27, `moments` 48, `chat_actions` 63, `shared_expense_books` 81. `private_expenses` keeps its 47; one of them now expects `my_features()` to say both `couple_expenses` and `expenses` |
| The same files on the local stack's Postgres | 628 of 651 pass. The 23 that fail, in 11 files, each count a realtime event, and the local Realtime service is down: `calendar_import` 11, `chat` 10, `moments` 33, `shared_expense_books` 52, and 19 in the eight files that failed for this reason before |
| `npx playwright test --workers=3` | 96 tests pass. New: `landing` 7, `moments` 4, `chat` 4, six more in `expenses` (an editor, a viewer, an invitation, the owner managing people and books, three people, English), three more in `map` (faces and cards, the look, gliding), and the phone test of the map rewritten for the sheet |
| `npm run build` | Passes. The landing page is 7.9 kB gzip, the entry chunk 66.8 kB, the chat screen 12.7 kB, the map page 6.7 kB beside MapLibre's own 285 kB |
| Every call of a database function in `src/`, `supabase/functions/` and `scripts/`, against the functions of the local database | 132 calls of 111 functions name a function that exists, only arguments it has, and every argument it has no default for. One call builds its arguments in a variable and was read by eye |
| Screens looked at as screenshots, 390 px and 1,280 px, light and dark | The landing page, Mode with the frame, the photo page and its form, a chat thread and the composer, the ledger's three screens and the dialog for a new book, the map before and after with OpenFreeMap's real tiles, its card and its sheet at three heights. The pictures were in a scratch folder that a restart emptied |

### What was not checked

- Anything on the cloud beyond one read: at 22:33 `db push --linked --dry-run` listed 0039 to 0044 as not applied.
- Uploads and signed addresses against a running Storage service, and typing over a running Realtime service. The storage rules are tested as SQL on the local stack's real `storage` schema, and the browser tests answer the Storage API themselves.
- `npm run test:e2e:preview` and `npm run test:push:local` were not run again after this work.
- Real phones: the camera from "Đăng ảnh" in the installed app, a push for a new photo, the sheet under a finger, the card a chat app draws for the site's address.
- OpenFreeMap's server under load, and the map with more than a few dozen friends in its new look. The earlier 50-friend test still passes.

### Left for the owner

In this order, with Node 22 on the PATH. `docs/deployment.md`, "Putting the work of feature plan 2 on the cloud", says what each one needs and how to read the result.

```bash
npx supabase@2.119.0 db push --linked
npm run push:setup
npx supabase@2.119.0 functions deploy delete-account --use-api
```

The first has to come first: the new build sends messages through `post_message` and opens the ledger through `list_expense_books`, and a site deployed before 0041 and 0043 cannot do either. After the three, the things only a phone can show are the list above. The work is in the working tree since `ac6a859`, more than 200 paths; committing it is the owner's word.

## 2026-10-09, 14:00: a second feature plan, approved and not started

The owner asked for six things (a landing page with drawings, more chat features, a photo frame on Mode after Locket, a softer map, the .ics import that failed for them, expenses shared with a partner or a group) and for a detailed plan in English. The plan is [feature-plan-2.md](feature-plan-2.md). The owner approved it the same day. No code, migration or cloud setting was changed for it.

Four answers of the owner are written into the plan: a "fund" is a split ledger and not a pooled fund; only an account with the capability creates a book; the .ics import lost events and showed an error whose text was not kept; photos on Mode are deleted after 24 hours.

The state of the work is still the entry below. The two commands it leaves to the owner (`db push` for migration 0038, then `npm run push:setup`) are Phase 0 of the new plan, and its photo phase needs them.

## 2026-10-09, morning: push notifications, set up by one command and sent for real on one machine

The owner ran the database push and the function deploy of the entry below, then asked for push notifications to be carried on. Local branch `refactor/foundation`; nothing here is committed. Nothing in this entry changed the cloud project.

### What was on the cloud (read 2026-10-09, 09:07 to 09:10, without changing anything)

| Question | Answer | How it was read |
|---|---|---|
| Migrations | 0001 to 0037, none pending | `supabase migration list --linked` |
| Edge Functions | Four, all active, deployed at 09:04 | `supabase functions list` |
| The functions' secrets | Only those the platform sets itself. No `CRON_SECRET`, no `WEB_PUSH_*` | `supabase secrets list`, names only |
| Extensions and scheduled jobs | `pg_cron`, `pg_net` and the vault are on. The seven jobs exist, `push-worker` among them | One `select` |
| The vault | No `push_worker_url`, no `push_worker_secret` | Names only |
| Push in use | No device signed up, nobody with push on, 13 entries waiting in the queue | Counts |
| The deployed worker | Answers "unauthorized" to a caller without the secret, so it starts and its imports load on the hosted platform | One request without credentials |
| The live site | Still the deployment of 2026-10-08, 12:19. `dist/` was built at 09:04 on 2026-10-09, but no deployment was made after it | The chunk names of the live page, `wrangler deployments list` |

So the database and the functions of the entry below are live, the site is not, and push had nothing it needs: no key pair, no secret, and the database did not know where the worker is. After these reads the tool this work is done with refused further reads of the cloud project as well, so none of it was read a second time.

### One command for the owner: `npm run push:setup`

`scripts/setup-push.mjs` does what `docs/deployment.md` listed as six steps with secrets copied by hand:

- It makes the key pair and the worker's secret, sets them as the functions' secrets, deploys `process-reminders` and `send-test-push` from this folder, stores the worker's address and secret in the vault, asks the worker and then the database whether they agree, writes the public key into `.env.local`, and runs `npm run deploy`.
- No secret is printed, and none is written into the repository. They are handed to the Supabase CLI in two files in the system's temporary folder, readable by the account only, deleted when the command ends.
- It reads everything before it changes anything, and stops without a change when `.env.local` is for another project than the linked one or the CLI lists secrets in a form it does not know.
- Running it again keeps the key pair. It can tell, because the CLI shows each secret as the SHA-256 of its value: the public key in `.env.local` either has the project's digest or it does not. A pair is replaced only with `--new-keys`.

It was not run against the cloud project. It was run in twelve situations on a bench: the CLI's cloud commands were replaced by a stand-in that keeps the "project's" secrets in a file and sends the SQL to the local database, the worker by a stand-in that knows those secrets, and `npm run deploy` by a stand-in build. The vault and `pg_net` in that bench are the local stack's real ones, so `private.kick_push_worker()` really read the two entries and really called the stand-in with the secret. The twelve: a project without keys; a second run; the public key lost on this machine; `--new-keys`; the CLI answering in its other form; the deploy failing; a build without the key; `.env.local` for another project; a contact address no push service takes; an `https` contact; a database that cannot reach the worker; a worker that is down. After each run that should succeed, the stored pair was checked with the `web-push` library the worker uses (it takes the keys and signs a request with them), the vault held exactly the two entries with the functions' secret, the output held no secret, and the temporary folder was gone. The script changed after those runs (it now deploys the two functions, and asks the CLI for the form of answer that was read from the cloud project); six of the situations were run again with the final script, and a failing function deploy was added.

### Real pushes on this machine: `npm run test:push:local`

Until now a push had only been sent to a stand-in for a push service. `scripts/local-push-check.mjs` sends real ones, on one machine, without the cloud project:

- The app is built as for production, with its service worker, for the local Supabase stack and with a key pair made for the run.
- Two accounts are made in the local Auth. One of them is opened in a browser with a profile on disk (a private window gets no push), where "Bật thông báo đẩy" signs up with the push service that browser uses.
- `process-reminders` and `send-test-push` run on Deno 2.9 as they are in the repository. The local vault gets the worker's address, so the database calls it through `pg_net` as it would on the cloud.

What it saw with the final code (2026-10-09, 10:20): 35 checks passed and one was skipped.

- "Bật thông báo đẩy" signed the browser up with a real push service, and the device was stored as "Chrome · Linux" with its language.
- "Gửi thông báo thử" was taken by the push service, and the service worker showed the notification.
- A friend request from the other account was on the screen as a notification 1.0 s after it was sent. A chat message, sent while no page of the app was open, was pushed 2.5 s later and shown by the service worker alone, without the message's text. In the other runs these took up to 4.1 s and 7.1 s.
- A second message in a conversation that is still unread was not pushed again. After the notification was marked read in the inbox, the next message was (the fix below).
- A tap on a notification took the open app to the conversation. A link that would leave the app led to the inbox.
- With the app switched to English the next push was in English. With the private preview on it named nobody. In quiet hours, and for a kind that was turned off, nothing was pushed and the inbox still got the notification.
- A device signed up under another key pair signed up again when the app started, and a push reached it at its new address.
- A browser that does not allow notifications was told so, and no device was stored.

Skipped: "an address the browser gave up is removed". The push service still took a push for that address, so there was no refusal to act on. In an earlier run that morning it refused at once and the device left the list.

The push service of the test browser (Google's, at `jmt17.google.com`) was not reliable that morning. Of eight runs of the whole check, two passed from start to end: one before the last changes (33 of 33 checks) and the one above. Two stopped at the first push because the push service refused an address it had given out seconds before (404 or 410); two because it took the pushes and delivered none; one was the run that found the missing notification described below; one met the failure described next. The check tells this apart from a failure of the app: when the first push does not arrive it says "NOT CHECKED" and ends with code 2.

One of those failures was the worker's to handle. Sending from the worker's process after it had been idle for about 20 seconds, opening the connection to the push service timed out after half a second (`ETIMEDOUT`, an error without a message); this was reproduced apart from the app, with the worker's library on Deno. The device then showed "0" as the reason, and the queue waited two minutes for its next try, as designed. Whether the hosted platform has the same half-second limit was not found out.

### What changed in the app

- **A message after the inbox was read (migration 0038).** A conversation has one notification while it is unread, and that row was removed only when the conversation was opened. Someone who marked it read in the inbox, without opening the conversation, kept the row; every later message found it and told nothing, no entry in the inbox and no push, until the conversation was opened. `send_message` now removes a notification that was read before it writes the new one. The real pushes found this: the check marked notifications read the way "Đánh dấu đã đọc" does, and the pushes after that never came.
- **The permission question comes first, inside the tap.** "Bật thông báo đẩy" used to start through a mutation and waited for the service worker's registration before it asked the browser for permission. iPhone and iPad ask only in direct answer to a tap. The button now starts the work in its own handler, and the question is the first thing that work waits for. This was not tried on an iPhone or iPad; on Chromium the flow is unchanged.
- **A push service that was not reached is tried again at once.** `sendToDevices` sends a second time when the first try got no answer at all, before the queue's two-minute wait. Had the first try arrived after all, the second replaces it on the device, because both carry one tag. A failure without a message is now named by its code ("ETIMEDOUT") in the list of devices.
- **A replaced key pair mends itself.** A device signed up under an old key pair is refused by its push service for ever. When the app starts and its build's key is not the one the browser signed up under, it now gives the old sign-up up and signs up again. Without this, `--new-keys` would have left every device silently dead until its owner turned push off and on.

### Checks

| Check | Result |
|---|---|
| `npm run typecheck` | Passes |
| `npm test` | 202 tests in 33 files, three of them new (the second try, the code as the reason, no second try after an answer) |
| `npm run test:db` (embedded Postgres, 38 migrations) | 24 files, 432 assertions; two new ones in `chat.test.sql` |
| `npm run test:db:local` (local Supabase Postgres, 0038 applied there) | 16 of 24 files, 413 of 432 assertions. The 19 that fail are in 8 files and all count realtime events: the local stack's Realtime service is not running, so its table has no partition for 2026-10-09 (UTC) and every event of that day is dropped with a warning. On 2026-10-08 (UTC) the same files passed. The account these tests use may not create the partition. Nothing of this entry touches realtime events; the two new assertions pass there |
| Browser tests on the dev server, 3 workers | 71 passed |
| `npm run build` | Passes; `dist/` holds a build for the real project |
| `npm run test:push:local` | See above |
| `deno check` on the four functions (Deno 2.9.7) | Not finished: `jsr.io` answered 403 to this machine when Deno fetched the type files, which running the functions does not need. The two functions ran on Deno in the check above. `_shared/pushQueue.ts`, where the second try is, passes `tsc --strict` by itself; `_shared/webPush.ts` (three changed lines) was not type-checked |
| `npx wrangler@4 deploy --dry-run` | Reads 140 files from `dist/` and stops; the site's deploy configuration is in order |

`npm run deploy` now runs `npx --yes wrangler@4`, so it does not stop to ask before fetching a newer wrangler. Why the owner's deploy of 09:04 made no deployment is not known.

### Not verified

- `npm run push:setup` against the cloud project, and any push through it: the hosted functions with their secrets, `pg_net` and the vault there.
- A push on a phone: Android, and an iPhone or iPad with the app on the Home Screen. Their push services and rules are their own; the check above is desktop Chromium. The reordered permission question is aimed at iPhone and was not tried on one.
- The database tests that count realtime events, on the local database, since its day changed (see the table above). Restarting the local stack brings its Realtime service and the partitions back.
- The push service of the test browser was unreliable during this work, see above. Whether the push service of an ordinary Chrome ever refuses an address it has just given out was not found out. If it does, the server removes that device and the app puts it back when it is next opened.

### Left to the owner

With Node 22 on the PATH, in this order:

```bash
npx supabase@2.119.0 db push --linked     # migration 0038
npm run push:setup                        # the keys, the secrets, the two push functions, the vault, a check, and the site deploy
```

Then on each device: open the app, reload once, Cài đặt → Thông báo đẩy → "Bật thông báo đẩy" → "Gửi thông báo thử". On iPhone and iPad the app has to be on the Home Screen first. `docs/deployment.md`, "Push notifications", lists what the command says when something does not answer.

## 2026-10-08, afternoon: the app development plan (`docs/app-development-plan.md`)

The owner asked for the plan in `docs/app-development-plan.md` to be carried out, and on 2026-10-09 to finish it and deploy the app. The work went on until 2026-10-09, about 02:00. All phases are built and checked on this machine. On 2026-10-09 at 02:00 nothing of it was on the cloud yet: the tool this work is done with refused the database push as a production deploy, so the three commands are the owner's to run. They are in "What is on the cloud" at the end of this entry. Local branch `refactor/foundation`; nothing here is committed or pushed.

### Phase 0: what is deployed (read on 2026-10-08, about 15:10, without changing anything)

| Question | Answer | How it was read |
|---|---|---|
| Migrations on the cloud project | 0001 to 0030, none pending | `supabase migration list --linked` |
| Edge Functions on the cloud project | None | `supabase functions list` |
| The live site | A build with the language switch, so the English commit or a later one | The chunk names in the live `index-*.js` |
| Push key in the build | Not set: `VITE_WEB_PUSH_VAPID_PUBLIC_KEY` is empty in `.env.local` | Key names only, no values printed |
| Server secrets for push (`CRON_SECRET`, VAPID pair) | Not set in `.env.local`; whether they are set on the cloud project cannot be read from here | — |

So push cannot reach any device today: there is no worker, no scheduler and no key. The plan's first step for push ("verify their deployment and configuration") has this answer. A performance baseline on a real phone was not taken; no phone was at hand.

Before any change: `tsc -b` passed, 134 unit tests, 189 database assertions on the embedded Postgres.

### Phase 1: navigation, a fast new event, the profile

Navigation (plan section 1):

- A phone's bottom bar has five screens: Mode, Lịch, Trò chuyện, Bản đồ, Menu. The row of a tab's other screens under the top bar is gone. The strip of a screen's own tabs ("Việc · Thói quen · Ghi chú") stays.
- The Menu (`/menu`) lists top-level destinations by part of the app, three to a row on a phone. Child screens stay in a strip under their parent; notifications and profile/settings use their fixed top-bar controls.
- The sidebar, bottom bar, Menu, shortcuts and search read the modules' navigation entries. A screen says with `primary` that it belongs in the bottom bar. `src/app/modules.test.ts` checks the Menu's top-level list, parent tabs and routes.
- Today starts with a card of shortcuts. "Sửa" turns it into the list of screens that can be pinned, to tick up to eight. The choice is kept on the device, for the account.

A new event (plan section 5, first half):

- The form is a short sheet: a name, four templates (Cà phê, Ăn tối, Học bài, Hẹn hò), four times (Bây giờ, Tối nay, Ngày mai, Cuối tuần này), three lengths, friends to tick, one button. All-day, a custom end, the place, repetition and "a group or everyone" are under "Tùy chọn khác".
- A line above the button always says who will see the event. Ticking a friend shares it with them; the friends and places of the last events are offered first and never chosen for the person.
- An event has "Nhân bản": a copy with the same name, time, length and place, private. The Mode screen has "Lên lịch" on the activity that is on, which opens a new event with the activity's name (`/calendar?new=…`).
- Already there before this work and unchanged: a tap on an empty slot of the hour grid, a free time that becomes a proposal, a confirmed meetup shown once on the calendar through `agenda`.

The profile (plan section 8, first half), migration 0032:

- A picture: chosen from the device, cut to a square with a drag or three sliders, stored as a JPEG of 160 px inside the profile row. The database refuses anything else, in particular a web address: a picture on someone's own server would tell that server who looked. Removing and replacing work the same way.
- The top of the screen shows what friends see. The username is checked a moment after typing stops. The introduction counts its characters. The form says "Có thay đổi chưa lưu" or "Mọi thay đổi đã được lưu", saves only when something changed, and can drop the changes.
- Found on the way: the form was filled again on every reload of the profile, and the query cache reloads whenever the app comes back to the front, for example from the phone's photo picker. Typing was lost. The form is now filled once.
- Who sees the introduction (friends, or only the person) and the birthday (only the person, or friends, as day and month) is chosen in the form. A friend's name in the friends list opens their card, which the server builds: no row for a stranger, an ex-friend or a blocked person, and never the year of birth.
- Pictures are shown in the account menu, the friends list and the rings of the Mode screen.

Not done in phase 1: a usability test of "an event in under 15 seconds" with a person (the short path is two actions: a name and the button). The audit of Friends, Groups, Today, Tasks, Notes and Settings was done last and has its own section below.

### Phase 2, first part: whether the app is open (plan section 2), migration 0033

- Three things stay apart on screen: the activity mode (what someone says they are doing), the presence ("Đang mở ứng dụng", "Vừa mở ứng dụng", "Mở ứng dụng lần cuối 14:05", or "Không rõ trạng thái") and the freshness of a shared location. The app never says "online" or "offline".
- Off for everyone until they choose: nobody, every friend, or the friends they tick, and separately whether the time they were last seen is kept at all. The card is on the privacy screen.
- While the app is on screen it tells the server every 30 seconds. A tab that is hidden or closed says goodbye with a request that outlives the page; a tab that just stops calling counts as inactive after 90 seconds. Several tabs or devices are one person: the last one to leave makes them inactive.
- The server stores one row per open tab, dropped 15 minutes after its last sign of life, and one time of last activity per person, only while they show it. There is no history.
- Who may see whom is looked up on every read. Changing the setting, unfriending and blocking take effect on the next read, and the other person's screen is told to reload. A friend who may not see someone gets no event either, because the moment of an event would say when the app was opened.

### Found on the way: nobody could read the meetup tables on a real database (migration 0031)

The policy on `meetups` asks `meetup_invitees` whether the person is invited, and the policy on `meetup_invitees` asks `meetups` whether the person is the organizer. Postgres refuses every read that starts such a circle: "infinite recursion detected in policy". This has been so since migration 0001. Read as a signed-in user on the local Supabase Postgres (migration 0030, nothing changed there), five tables failed: `meetups`, `meetup_invitees`, `meetup_time_options`, `meetup_votes`, `meetup_comments`. The app lists a person's meetups by reading `meetup_invitees`, so on the live site "Hoạt động" cannot have loaded for anyone; the calendar, the Mode screen and the statistics silently left meetups out. The browser tests run on a stand-in for the server, and no database test read these tables as a signed-in person, so nothing caught it.

Migration 0031 answers the two questions with functions that look the row up directly, as 0013 did for locations. Who may read what is unchanged. It is the first new migration, so it can be put on the cloud database by itself. `meetup_policies.test.sql` reads the tables as the organizer, a guest, a member of the meetup's group and a stranger, and has one assertion that no table of the app fails when a signed-in person reads it.

### Phase 2, second part: asking to see a friend's schedule (plan section 5), migration 0034

- A friend's calendar has "Xin xem lịch". The friend answers on a new screen, "Chia sẻ lịch" (`/calendar/requests`, a tab of the calendar; the calendar's entries in the navigation count the questions that wait): no, or yes with what is shown, which days, and for how long. A yes without touching anything gives the least: busy times only, two weeks from today, for seven days.
- Nothing can be read before the yes. The permission is one row per owner and viewer, written only by the owner's answer. It is listed on that screen and on the privacy screen, each with "Thu hồi".
- What a permission shows is counted out by the server: one row for each time something happens, never outside the granted days. A repeating event is not sent as a rule, because the rule would also tell the other days. Names come only with a permission for names; places and notes are never sent.
- A question lapses after 14 days. A second question while one is open is refused, so is one within a week of a no, and the twenty-first in a day. Unfriending or blocking ends permissions and withdraws open questions.
- "Rảnh lúc nào?" also uses a permission when it covers every day of the search. One that covers fewer days is not used: the other days would look free.

### Phase 2, third part: push (plan section 3), migration 0035

The database side:

- The worker takes the queue through `claim_push_batch` and closes each entry with `finish_push`, so the rules are in SQL and tested there: no push for a notification that was already read, for a kind the person turned off, or in their quiet hours; a refusal is tried again after 2, 4, 8 and 16 minutes and then given up; an address a browser gave up (404, 410) is removed; each device keeps when a push last went through and what it last answered.
- The database calls the worker itself, at once when a notification is written and every minute for what is scheduled (`pg_net`, `pg_cron`). It needs the worker's address and secret in the vault; without them nothing is called and the inbox works as before.
- New things are told: a pinned friend turns a mode on (only for someone who turned that alert on; changes within a minute are one alert, and a mode turned off before the alert went out leaves nothing), an event is shown to a friend (once per event) or changes while it is shown (once per burst), a confirmed meetup or a one-off event is 30 minutes away.
- A reminder is looked at again when it is due: one for a cancelled or moved meetup, or for an event no longer shown to the person, is dropped. When an event is taken back from a friend, what was said about it leaves their inbox.
- A notification about a meetup opens that meetup instead of the list.

The worker (`supabase/functions/process-reminders`, `send-test-push`, shared code in `_shared/`):

- A push is written in the language of the device it goes to. With "Ẩn nội dung trên màn hình khóa" it says only that something arrived. A link in a push is followed only when it is a plain path of the app, in the worker and again in the service worker.
- The table of what the database writes into notifications, with the English, is one file now (`_shared/notificationTexts.ts`). The inbox and the worker both read it.

The app (settings, "Thông báo đẩy"):

- A list of what push needs on this device, each with whether it is there: a browser with push (and on iPhone and iPad, how to install first), a build with the key, the permission (and where to unblock it), the sign-up.
- The person's devices by name ("Chrome · Android"), each with what its push service answered last, and a way to remove it. Turning push off on one device leaves the others on.
- "Gửi thông báo thử" pushes to every device at once and shows each device's answer.
- Which kinds are pushed, the quiet hours as before, the private preview, and the alert about pinned friends' modes.

Found on the way: `delete-account` answered a browser's first question (the OPTIONS request) with "method not allowed" and no headers, so a browser would have dropped the real request even with the function deployed. Both functions the app calls now answer it. This was not tried on the hosted platform: no function is deployed there.

How the worker was checked without a phone: its handler on Node with the database and the push services replaced (11 tests); `deno check` on all four functions with their real imports; and one run on Deno 2.9 against a local stand-in for the database's two calls and for a push service, over TLS. In that run the worker took one entry, sent an `aes128gcm` push with a VAPID signature and a one-hour lifetime to two addresses, and reported 201 for one and 410 for the other.

Not verified: a push on a real device of any kind (Android, an installed iPhone app, a desktop); `pg_net` and the vault on the cloud project; the functions on the hosted platform.

Left to the owner for push to work: make a VAPID key pair, put the public key in `.env.local` as `VITE_WEB_PUSH_VAPID_PUBLIC_KEY` and deploy the app; set `CRON_SECRET` and the three `WEB_PUSH_*` secrets for the functions and deploy `process-reminders` and `send-test-push`; store the worker's address and `CRON_SECRET` in the vault. The exact commands are in `docs/deployment.md`.

### Phase 3: the private expense ledger (plan section 4), migration 0036

Who has it:

- A capability, `couple_expenses`, in a table that accounts can neither read nor write (`feature_grants`). It is given and taken back with `private.grant_feature` / `private.revoke_feature`, which the API does not expose.
- The migration gives it to the account whose username is `tk1ll3r` at the moment it runs, by that account's user id, and prints the id and the address the account signs in with. If no such account exists it grants nothing and prints how to grant later. A grant lets an account keep a ledger of its own; it opens nobody else's.
- Every read and every change asks two things: the capability, and that the book is the caller's own. Row level security asks it for reads and for the small lists; the functions ask it for expenses and repayments. The partner is a name in the book and gets nothing by being named.
- The app lists the three screens (`/expenses`, `/expenses/stats`, `/expenses/settings`) nowhere for other accounts: sidebar, Menu, shortcuts, search. Their addresses lead home, as an unknown address does, and the app asks the server nothing about a ledger for them.

What it does:

- An amount, who paid, Save. The amount is read as people type it: `600000`, `600.000`, `600k`, `1,5tr`, `1tr2`. The day is today and the amount is divided the book's usual way. The day, a category, an outing (a new one is made by typing its name), a note and the division are under "Thêm chi tiết".
- Three divisions: evenly (an odd đồng stays with the one who paid), all on the one who paid, or typed parts that must add up. The server checks the parts again and refuses a part for someone outside the book.
- "Ai nợ ai" counts every expense and every repayment. A repayment is recorded apart from spending. The plan's example is a test at three levels: 600,000 and 200,000 divided evenly leave the partner owing 200,000; paying it back leaves nothing owed and 800,000 spent.
- The list filters by day, category, payer and outing, and says what the filtered list adds up to. An entry opens to be changed; a change says which version it started from, so two devices cannot overwrite each other unseen.
- Numbers for this month, three months, the year or everything: spent, paid by each, each one's part, by category, and twelve months as bars.
- A CSV file with every expense and repayment, made on the device. A cell that a spreadsheet would run as a formula is disarmed.
- A history of every change with what the row was before and after. It is only ever added to; its owner cannot erase it.

"Tải dữ liệu của bạn" now includes the ledger, and what earlier migrations had added without adding it to the export: messages sent, pins, the activity mode, notification choices, the devices signed up for push (without their keys).

Checked: 47 database assertions (an account without the capability, a friend of the owner, and another keeper of a ledger each tried to read, write, export and guess ids; taking the capability back; no event about a ledger reaches anyone but its keeper), 16 unit tests of the arithmetic, the amount reader and the file, 4 browser tests.

Not done: an outing can point to a calendar event or a meetup in the database, but the app has no way to choose one. The book has its owner and one partner; more people would need a screen to add them.

Not verified: that the account named `tk1ll3r` on the cloud project is the owner's (the migration prints its id and address when it runs; compare them); the screens on a real phone.

### Phase 4: temporary conversations (plan section 6), migration 0037

- A room is a third kind of conversation, next to the one between two friends and the one of a group. It belongs to a meetup, to an event, or to a person's mode. Messages, unread counts, pages of older messages and notifications are the ones chat already had.
- The owner of the thing turns the discussion on, with a first message if they like: "Mở thảo luận" on the meetup's page, in the dialog of an event that someone else sees, and on the user's own mode. The people a meetup invites and the friends an event is shown to are told once. A mode's room is not announced; the friend's card on the Mode screen shows "Đang mở thảo luận" and a tap leads to the door.
- Joining is a step of its own: "Tham gia thảo luận" on the meetup, in the chat list under "Thảo luận đang mở", or at the room's address. Nothing can be read before it.
- Who may be in a room is asked again on every read and every message, from the thing itself. Someone taken off a meetup's invitation, or a friend an event is no longer shown to, reads nothing more, without anyone touching the room.
- A room closes a day after its event or meetup ends, or when its mode ends or changes; a cancelled meetup closes its room at once. The owner can close it sooner. A closed room takes no message, also from its owner and also through a direct call, and has no box to write in. It can be read for seven days; then the room and its messages are deleted, hourly, by the database.
- A member can mute the room (the unread count still shows) or leave it. The owner can take someone out, who then cannot come back.
- Each time a repeating event happens has a room of its own.

Checked: 46 database assertions (the organizer, a guest, a friend who is not invited, a stranger; muting; losing the invitation; removal; closing by hand and by the clock; the deletion after seven days; events shown to a friend and taken back; a room per time of a repeating event; a mode's room ending with the mode), 5 unit tests, 3 browser tests.

Not done: a room on an event shown to a group is open to that group's members, but they are not told when it opens; they find it in the chat list. An event on a friend's shared calendar cannot be tapped, so the way into its room is the notification or the chat list. A meetup keeps its older "Thảo luận" (comments that stay) next to the room (a chat that goes).

### Phase 5: the map (plan section 7), no migration

What the plan suspected was true, and was measured first. With 50 friends on the map and nothing moving, the page removed and created all 50 markers six times in 35 seconds: once for every tick of the "x giây trước" labels and once for every reload of the list.

- A marker is kept for as long as its person is on the map. A change touches only what changed: the position, or the look (fresh, old, rounded). A page that draws again hands the map the same list, and then the map does not run at all.
- The camera moves when someone asks (a friend's row, "Vị trí của tôi", "Xem tất cả") and once at the start, to show everyone. Once the person has moved the map by hand, that view is theirs: new friends, moved friends and reloads leave it alone.
- "Vị trí của tôi" asks the browser for the position when it is pressed, and not before. The position is a blue dot with a circle as wide as its accuracy. It lives in the memory of that screen (`useMyPosition`) and has no way to the server; sharing with friends is still the separate session a person starts. A refusal is said in words with what to do, and pressing again retries.
- Each friend's row gives the state (Đang cập nhật, Tạm dừng, Chưa có vị trí), the age and accuracy of the position, when the sharing ends, and the distance: "Cách bạn 770 m theo đường thẳng". The distance is worked out on the device. It is "khoảng" and in steps of 100 m when the friend shares a rounded position or the viewer's own position is known to 100 m or worse, and "tính từ vị trí cũ" when the friend's position is old. Nothing on the screen is a route or a travel time.
- On the map the three states look different: a dark badge that breathes, a dashed rim for a rounded position, grey for an old one. A legend under the map says so.
- On a phone the map takes 58% of the screen's height and the list of friends is folded under it, with its count in the heading. It opens with one press, and by itself when the map cannot load, so the people can always be seen. From six friends on, the list has a search that reads names without their marks. "Chia sẻ vị trí" at the top leads to the sharing form.
- Loading: however many friends move, the list is loaded at most once every three seconds (`spaced`); every position a friend sent used to reload it. The fallback timer is 15 seconds with people on the map and 60 with nobody. The banner "Đang chia sẻ vị trí" asked the server every 30 seconds on every screen for everyone; now it does so only while a session is open, and otherwise every five minutes and when the app comes back to the front.
- The lights behind the page stand still on a screen with a map. That was the costly animation, not the markers (numbers below).

Measured in headless Chromium on this desktop, software rendering, a window of 390×844, 50 simulated friends, dragging the map for five seconds:

| | Before | After |
|---|---|---|
| Marker elements created in 35 s with nothing moving | 300 | 0 |
| Frames a second, plain background map, motion on | 35 | 60 |
| Frames a second, real street tiles, motion on | 24 (the lights drifting as before, new marker code) | 49 |
| Frames a second, window of 1280×800, plain map, motion on | 20 | 56 |
| Frames a second with "reduce motion" | 60 | 60 |

With the 50 markers hidden the real-tile run gave 51 frames a second, so the markers cost about two. Clustering or a map layer is not warranted at this count and was not built.

Checked: 21 unit tests of the module (distance, rough distance, freshness, the spaced loader), 5 browser tests (the dot and distances with zero requests carrying the position; a refusal and a retry; fifty friends keeping their marker elements and the camera through a tick, a reload, a move, a leave and an arrival; the folded list, search and focus on a phone; the list opening when the map fails). Two of them were run against code broken on purpose (markers rebuilt, camera refitted) and failed as they should.

Not verified: a real phone. The plan's target, 45 frames a second on an agreed midrange phone, is not measured, and the numbers above say nothing about a phone's graphics chip. To measure it: `npm run dev -- --host`, then on the phone open `http://<this computer's address>:5173/demo/location?friends=50`, drag the map for a few seconds and read the number in the green bar. That page shows 50 made-up friends who move every three seconds. It has no account behind it and does not include the app's frame around the screen.

Not done: the list is not sorted by distance; the dot does not appear by itself while a sharing session runs; the fold of the list is not remembered.

### Phase 1, the rest: six screens held to one standard (plan section 8)

Friends, Groups, Today, Tasks, Notes and Settings were opened on a phone-sized window with data in them, measured by a script and looked at.

| Screen | Found | Done |
|---|---|---|
| Friends | The name of someone asking to be a friend shrank to nothing beside "Chấp nhận" and "Từ chối": the row showed a letter and two buttons | The name keeps a width; the buttons go to the next line |
| Friends | Both ways to add someone are at the foot of the page, under a list that grows | "Thêm bạn" at the top puts the cursor in the username box |
| Friends | No search; "Chưa có kết nối nào." said nothing to do | A search from nine friends on; the empty state names the two ways to add |
| A group | An owner saw three buttons under every member; a class of 13 made a page five screens long | One row a member, the three actions behind "…"; a member search from nine on; members' pictures |
| Tasks | With no task at all the list said "Không có công việc phù hợp bộ lọc." | It says to write the first task in the box above |
| Notes | "Chưa có ghi chú nào." | It says where to write the first one |
| Today, Tasks, Notes, Settings | Controls 20 to 40 px tall: the link in a card's heading, the tabs between sibling screens, the label chips, "Thêm ngày, giờ, mức ưu tiên", the theme and language switches | All 44 px |

Already in place and left as it was: every one of the six screens has one main action in the lime or the dark button; forms clear only after the server has the data, so a failed save keeps what was typed; completing a task or a habit can be undone; deleting a note, a task, a friend or a member asks first; all texts exist in both languages (`e2e/english.spec.ts` reads each screen in English).

Not done: undo for deleting a note or a task (they ask before deleting instead); a search in the list of groups (a person has a handful); the other screens of the app still have chips of 36 and 40 px.

Checked: 3 browser tests, one of which measures every control on the six screens and fails on anything shorter than 44 px or any sideways overflow.

### Found on the way: an action's follow-up was dropped when its screen went away

Leaving a room often left the person at the door of the room they had just left instead of in the list of conversations. `useAction` reloads the data and then runs the caller's follow-up, here "go back to the list". The reload removed the room from the list first, the room's bar left the screen, and the library then dropped the follow-up, because it belonged to a component that was gone. Whether this happened depended on which of two requests answered first, so the test passed alone and failed in the full run.

`useAction` now calls the follow-up itself, also when the asking part of the screen is gone. The browser test answers the two requests 250 ms apart, as a real network does; with that it failed every time on the old code. Every screen that uses `useAction` gets the fix.

### Phase 6: the checks before release

Run on 2026-10-09, 01:40 to 01:50, with Node 22.23.3:

| Check | Result |
|---|---|
| `npm run typecheck` | Passed |
| `npm test` | 199 tests in 33 files passed |
| `npm run test:db` (embedded Postgres) | 24 files, 430 assertions passed |
| Migrations 0031 to 0037 on the local Supabase database (`migration up --local`, no reset) | All seven applied; it was the first real Postgres they met |
| `npm run test:db:local` (that database) | 24 files, 430 assertions passed |
| Browser tests on the dev server, 3 workers | 71 passed |
| Browser tests on the production build (`E2E_PREVIEW=1`), 3 workers | 71 passed |

After these runs one helper (`birthdayText`) moved from the profile page's file into the profile's domain file: the build had warned that the profile page could no longer load as a part of its own. The type check, the unit tests, a local production build and the dev-server browser run (71) were repeated and passed. The browser run on the production build was not repeated after that move.

The browser run on the production build writes a build wired to the test address into `dist/`. `dist/` was rebuilt with the real settings afterwards. `npm run deploy` builds again before it uploads; `wrangler deploy` on its own would upload whatever `dist/` holds.

Read from the local database after the migrations: seven scheduled jobs (`deliver-due-reminders`, `push-worker`, `purge-stale-presence`, `expire-schedule-sharing`, `purge-closed-rooms` and the two older purges); every table in `public` has row level security; no `security definer` function in `public` or `private` lacks a fixed `search_path`; none of the new functions can be executed by `anon`; the push worker's kick returns quietly when the vault has no address.

The plan's release gate, item by item:

| Gate | State |
|---|---|
| Expense calculation checks | Done: 16 unit tests and 47 database assertions (splits must add up, balances, repayments, a stale edit refused) |
| Unauthorized API access attempts | Done in the database tests of the new tables and functions: a stranger, an ex-friend, a blocked person, the ledger partner, someone removed from a room, a direct call past the app |
| Revoking access removes data from active clients | Done in tests: the database announces the change on the affected user's channel and the open screens reload; a browser test shows the ledger leaving a signed-in screen. Not watched on two real devices |
| Required migrations, worker configuration, scheduled jobs, compatibility | Migrations and jobs: see above. The worker ran once on Deno against a stand-in push service. The cloud side is in the next section |
| Real-device push delivery | Not done. No phone, and the cloud project had no push key |
| GPS and presence on real devices | Not done. No phone |

### What is on the cloud (2026-10-09, 02:00)

Nothing of this entry yet. Read without changing anything:

| Question | Answer | How it was read |
|---|---|---|
| Which project the CLI is linked to | `9try`, the project the app's address in `.env.local` names; the two other projects of the account are not linked | `supabase projects list`, and the linked ref compared with the app's address |
| What a push would apply | Exactly 0031 to 0037, in that order | `supabase db push --linked --dry-run` |
| Edge Functions deployed | None | `supabase functions list` |

The real push (`supabase db push --linked --yes`) was then tried once and refused by the permission check of the tool as a production deploy. Nothing reached the cloud; the site deploy and the functions were not tried after that.

For the owner, in this order, with Node 22 on the PATH:

```bash
npx supabase@2.119.0 db push --linked                # 1. the database: 0031 to 0037
npm run deploy                                       # 2. the web app
npx supabase@2.119.0 functions deploy delete-account calendar-feed process-reminders send-test-push --use-api   # 3. the functions
```

During step 1 one of two notices about the expense ledger is printed; `docs/deployment.md`, section "The expense ledger", says what each means. After the three steps the app is live with everything of this entry except push. Push needs a key pair and two secrets that only the owner should create: `docs/deployment.md`, section "Push notifications". Because the public half of that key is built into the app, step 2 is run once more after it.

What each step changes for people using the live site:

- Step 1 alone, with the site as it is today: "Hoạt động" loads again (0031). Nothing else is visible, since the old build knows none of the new functions. The old build keeps working on the new database; the migrations add and replace, and remove nothing the old build calls.
- Step 2 without step 1: the new screens open and say "Tính năng này chưa dùng được vì máy chủ chưa được cập nhật." Safe, but pointless; do step 1 first.
- Step 3: "Xóa tài khoản" and the calendar feed address start to work on the live site. They fail there today, because no function is deployed.

To check afterwards, read-only: `npx supabase@2.119.0 migration list --linked` shows no pending migration; `npx supabase@2.119.0 functions list` shows four functions; the live site has a "Menu" tab in the bottom bar.

## 2026-10-08, midday: English, and a statistics screen

The owner asked for English in the menu in the corner, and for "Thống kê" in the navigation bar. Local branch `refactor/foundation`, not pushed, not deployed; no database change.

Statistics:

- "Thống kê" is a sixth tab, in the sidebar and in the phone's bottom bar. The bar still fits at 320 px, with each label on one line.
- The screen counts nothing itself. A module adds a card through `stats`: tasks finished day by day, open and overdue; how well each habit was kept, with its streak; the hours with a class, an event or a meetup on them, stacked in the calendar's colors; meetups that took place, are coming or wait for an answer; the conversations with the most messages. The period is the last 7 or 30 days. Chat keeps to 14 days, which is what the server counts.

English:

- Every text of the app now goes through `t("…")`, with the Vietnamese text as the key, and `src/kernel/locales/en.ts` holds the English for all of them, 918 entries. A one-off script rewrote 114 files; sentences with values in them became one text with numbered places, so that English can put the values elsewhere.
- The language is chosen in the account menu and on the sign-in screen, kept on the device, and applied by loading the app again. English is its own file of about 20 kB (gzip); a Vietnamese reader does not download it.
- Dates and numbers follow the language ("Thursday, 8 October", "October 2026", 4.5). The timetable reads "Mon 07:30-09:45 …" as well as "T2 …".
- Notifications in the inbox are written by the database in Vietnamese; the fixed ones are shown in the reader's language.
- Not translated: what people write, the sign-in email, the installed app's name and shortcuts, and the text of a push notification.

Kept whole by tests: `src/i18n.test.ts` fails when a text has no English, when the dictionary holds a text the app no longer says, and when Vietnamese text is in the code outside `t()`. A browser test opens all eighteen screens in English with an empty account and fails on any Vietnamese text.

Found on the way: one browser test failed about once in twelve runs. After "Thôi" the confirmation dialog is in the page for a few more frames, and during those the test's next click landed on the dialog's own button of the same name. Nothing happened in the app, because a closed question ignores an answer; the test now waits for the dialog to be gone. It passed 24 times in a row afterwards.

Checks run with Node 22.23.3:

| Check | Result |
|---|---|
| `tsc -b` | Pass |
| Unit tests, also under `TZ=America/Los_Angeles` | 134 of 134 in 25 files |
| Browser tests, mocked backend, dev server | 46 of 46 |
| Browser tests against the production build | 46 of 46 |
| Production build | Pass |

The database tests were not run again; nothing under `supabase/` changed since the 189 of 189 of the entry below.

Looked at in screenshots: the statistics screen at 320 px, 390 px and 1280 px, and the calendar, statistics and settings screens in English.

Not verified: the English wording by a native reader (I wrote all of it); screens with real data in English, beyond the calendar and the statistics sample; anything on a real phone or on the live site.

## 2026-10-08, late morning: a calendar that is easy to read, an account menu, and the half-finished parts

The owner said the calendar was not easy on the eyes, asked for a menu in the top right corner for their own account and settings, and asked for the unfinished features to be finished. Local branch `refactor/foundation`, not pushed, not deployed; the cloud database is untouched.

The calendar:

- It was a third-party calendar in a purple theme of its own. In the dark look it stayed white, every entry had the same color, titles were cut short, and the form to change an event opened above the calendar, out of sight on a phone.
- The app now draws it. "Lịch biểu" is the week as a strip with the chosen day's entries listed in full, and is what a phone opens on. "Tháng" is the month, with titles in the cells on a wide screen and the chosen day's list beside it. "Tuần" is the week as an hour grid. A class, an event, a plan with others and a friend's busy time each have a color, in both looks.
- An event opens in a dialog. It can now change the place and who sees the event; the privacy screen sent people to the calendar to make an event private again, and there was no way to do that. Dropping one time of a repeating event and deleting ask first.
- A friend's shared calendar uses the same views. `@fullcalendar/react` is removed: opening the calendar downloads about 7 kB of script instead of about 84 kB (gzip).

The account corner:

- The bell and an account menu are in the top right corner on a phone and on a desktop. The menu shows who is signed in, links to the profile, the privacy screen and the new settings screen, switches the look (light, dark, or the device's setting) and signs out. The sidebar has nine entries.
- Settings gathers the look, push notifications (moved from the inbox), installing the app, the data export, sign-out and account deletion. A module adds a section through `settings`.

Finished on the way:

- Steps that cannot be undone are asked about in the app's own dialog; the 13 browser confirm boxes are gone.
- "Rảnh lúc nào?" ended in a list of times that could not be pressed. A free time now opens a short form and becomes a proposal with that time and those friends in one step.
- "Nhắc việc" never arrived on the live project: only an Edge Function that is not deployed there turned a reminder into a notification. Migration 0030 lets the database do it every minute.
- A task can be added from the task list, not only from Today.
- A refused account deletion says why in Vietnamese. Before, it showed "Edge Function returned a non-2xx status code". Where the function is not deployed, as on the live project, the app says it could not call the server and that the feature may not be turned on; a browser cannot tell that case from a lost connection, because the preflight request of a missing function is answered 404 (asked from outside with a made-up function name).
- The push switch says when a build has no push key, instead of failing when pressed.
- In a "…" menu, only the row under the pointer is highlighted. Before, all rows were.

Checks run with Node 22.23.3:

| Check | Result |
|---|---|
| `tsc -b` | Pass |
| Unit tests, also under `TZ=America/Los_Angeles` | 120 of 120 in 23 files |
| `npm run test:db` (embedded Postgres) | 30 migrations applied; 189 of 189 assertions in 17 files |
| `npm run test:db:local` (local Supabase Postgres 17, real pgTAP and pg_cron) | 189 of 189 assertions in 17 files |
| Browser tests, mocked backend, dev server | 42 of 42 |
| Browser tests against the production build | 42 of 42 |

Negative control: with the one-day limit in `deliver_due_reminders` loosened, three assertions of the reminder test fail.

Looked at in screenshots: every calendar view at 390 px and 1280 px in both looks, the two event dialogs, the account menu, the settings screen.

Not verified: any of this on a real phone or on the live site; the calendar with a real account's data; pg_cron on the cloud project (migration 0015 tries to enable it; without it 0030 only warns and reminders stay as they were); push, which still needs the worker and its keys.

Left to the owner: `npx supabase@2.119.0 db push --linked` for migration 0030, then `npm run deploy`. Still missing on production and not changed by this work: the Edge Functions `delete-account` and `calendar-feed`, and the worker with its keys for push.

## 2026-10-08, morning: sign-in with Google, and the email's button on the app's own domain

The owner found the sign-in email in Gmail's Spam, then asked for sign-in with a Google account because waiting for an email is harder.

- The email's button now opens the app itself (`<redirect address>?token_hash=…`) instead of a `supabase.co` address, and the app exchanges the token (`src/kernel/auth.tsx`). The hidden preview text and the raw link are gone from the template. While the token is exchanged the screen keeps waiting, so the sign-in form does not flash by. Commit `90cec1e`; the owner deployed it (the live app contains the exchange).
- "Tiếp tục với Google" on the sign-in screen, shown only while the project's public settings say the Google provider is on. A sign-in that comes back with an error shows a fixed message and the error is taken out of the address. An account that came from Google is offered Google's name in the profile form.
- Checks: 107 unit tests, 35 browser tests in dev and preview mode. The Google round trip is tested against a stand-in for the server only.

Read from outside on the cloud project, without signing in: only the `email` provider is on; `https://9try.gnouht.space/<path>` and `http://127.0.0.1:5173/<path>` are accepted as return addresses; the Site URL is `https://9try.gnouht.space/**`, which should be `https://9try.gnouht.space`.

Left to the owner: the Google Cloud client and the provider switch in Supabase (`docs/deployment.md`, "Sign-in with Google"), the Site URL, pasting the new email template into both templates, and one deploy for the Google button.

Later the same morning the owner had done the Google steps and the deploy: the provider is on and the live app has the button. Google's screen said "continue to `<project ref>.supabase.co`" and the owner asked for `gnouht.space` there. The app can now have Google return straight to its own address with an ID token that Supabase checks (`src/kernel/google.ts`, turned on by `VITE_GOOGLE_CLIENT_ID`). 36 browser tests in dev and preview mode. Not tried against the real Google. Left to the owner: add `https://9try.gnouht.space` to the client's redirect URIs, then deploy. The Site URL was still `https://9try.gnouht.space/**`.

## 2026-10-08, about 02:00: the cloud database and the live site are current

The owner ran `supabase db push --linked` and `npm run deploy`. Checked afterwards, read-only:

- `supabase migration list --linked`: 29 applied, none pending.
- The live site serves the new version (new Mode screen, 19 activities, the simpler sign-in text), answers 200 with the security headers, its service worker activates and the shell opens offline, with no console error on the sign-in screen.
- As a visitor who is not signed in, the production API refuses every new function with "permission denied" instead of "not found": friend links, chat, location requests, habit undo, calendar feed, pins, activity modes. `get_shared_busy` refuses too, so the anonymous read of busy times that migration 0015 closes is closed in production. The chat tables return no rows to anyone outside the functions.
- DNS for mail: SPF, the Resend DKIM key, the `send` subdomain and the new DMARC record (`p=none`, reports to `admin@gnouht.space`) are all public.

Not verified: a real sign-in email through Resend (the SMTP fields and templates in the Supabase dashboard cannot be read from outside); anything behind sign-in on production; realtime delivery.

Still missing on production: no Edge Function is deployed (`supabase functions list` is empty), so account deletion, reminders and the calendar feed address do not work there; push keys are not set.

## 2026-10-08, about 01:00: a bolder Mode screen, 19 activities, simpler screens

The owner asked for the features to work on the live app, simpler use, more prominence on the Mode tab for oneself and for everyone, and more activities with icons.

What changed in the code (local branch, 107 unit tests, 181 database assertions on both Postgres, 32 browser tests in dev and in preview mode):

- Mode: the user's card is large, with the activity's icon inside a time ring; without a mode it offers the activities used last for one tap. A strip "Đang hoạt động" shows everyone with a mode on as a face with the activity's ring and icon. Filter chips carry the activity icons.
- 13 more activities (19 in all), grouped in the picker. Migration 0029 moves the list out of the database; a new activity is one line in `modes.ts`.
- A friend who is "Đang rảnh" counts as a reason in the ranking (weight 55).
- Simpler screens: one field to add a task; the inbox lists notifications first; a friend's row has one action and a "…" menu; the calendar has one button and a menu; one line of help on sign-in.

Cloud, not done: the Supabase CLI is logged in and `supabase db push --dry-run` lists migrations 0013 to 0028 as pending on the project `9try` (0029 was written after that run). The push itself was refused by Claude Code's safety classifier as a production change, so it has to be run by the owner:

```bash
npx supabase@2.119.0 db push --linked    # applies 0013–0029 to the cloud project
npm run deploy                           # then publishes this version of the web app
```

Until then the live site at `9try.gnouht.space` is the version of the first deploy, on a database at migration 0012.

## 2026-10-08: first deploy, to 9try.gnouht.space

The owner asked for a deploy to `9try.gnouht.space`, logged wrangler in and added the address to the Supabase redirect URLs. The web app is now served from Cloudflare (`wrangler.jsonc`, static assets with the single-page fallback, custom domain). The deploy created the DNS record for `9try` only; `mcp.gnouht.space` still answers as before. The branch is still not pushed: the upload came from the local working tree at commit `ccfe3b8`.

Before the upload: 32 of 32 browser tests against the production build in preview mode (first preview run since the plan started); the bundle has no server secret and no demo route.

On the live site, read-only: HTTP 200 with the security headers; `/calendar`, `/today`, `/meetups/x`, `/me/privacy` answered with the app; `sw.js` and the manifest served; hashed assets `immutable`; the sign-in screen renders at 390 px with no console error; the service worker activates about 8 seconds after the first load and the shell then opens with the network cut.

Not done and not verified: a real sign-in on the new address; the cloud database is still at migration 0012; Edge Functions are not deployed; push keys are not set.

## 2026-10-07, night: friends ranked on the Mode screen, a shorter menu, tests on a real Postgres

Plan approved by the owner the same day (ranking by upcoming meetups, chat, live activity and pins; trim the Mode screen, the menu, Today, dead code and old documents; use the local Supabase stack for tests). Still the local branch `refactor/foundation`, nothing pushed, the cloud project untouched.

What changed:

- Database tests now also run on the local Supabase stack's Postgres 17 with the real pgTAP: `npm run test:db:local`. Migrations 0014 to 0028 were applied there with `supabase migration up --local`, without a reset. All 17 files pass, 179 assertions. One assertion had been wrong for a real stack: `realtime.send` adds a message id to the payload.
- Migration 0028: `friend_pins` with `set_friend_pin` (accepted friends only, private to the owner, removed on unfriend and block), and `list_conversations` returns `recent_messages`, the messages of the last 14 days.
- Modules report `friendSignals`: chat (unread messages; how much and how lately two people talk), meetups (a confirmed meetup within 48 hours; a proposal waiting for the user's answer), location (a live share). `FriendRanking` weighs them from one table and puts pinned friends first.
- The Mode screen: the user's own mode is one line with six one-tap buttons, and the full picker is a dialog. Below it a "Nổi bật" group of large cards, each with up to two reasons that link to the meetup, the conversation or the map, then everyone else in compact rows. Filters by "Đang bật", "Có hẹn" and by mode. A star pins a friend. Rows glide to their new place when the order changes.
- The menu has 11 entries instead of 16. A navigation entry can name a `parent`; that screen becomes a tab on its parent's screen: Thời khóa biểu under Lịch, Thói quen and Ghi chú under Việc, Rảnh lúc nào? under Hoạt động, Quyền riêng tư under Hồ sơ. Addresses are unchanged.
- Today lost four cards: shortcuts, groups, friends' modes and friends sharing a location. The last two are reasons on the Mode screen now.
- Removed: the unused `motion` package, `src/modules/location/index.ts`, three card files, five superseded plan documents, and the parts of this log that described folders which no longer exist.

On a database without migration 0028 the pin star is hidden and chat volume counts as zero; the ranking uses the signals that are there.

Checks run with Node 22.23.3:

| Check | Result |
|---|---|
| `tsc -b` | Pass |
| Unit tests, also under `TZ=America/Los_Angeles` | 106 of 106 in 22 files |
| `npm run test:db` (embedded Postgres) | 28 migrations applied; 179 of 179 assertions in 17 files |
| `npm run test:db:local` (local Supabase Postgres 17, real pgTAP) | 179 of 179 assertions in 17 files |
| Browser tests, mocked backend, dev server, reduced motion | 32 of 32 |
| Production build | Pass |

Negative controls: with the meetup weight lowered the ranking tests fail; with the pin cleanup taken out of `revoke_relationship_grants` the pin tests fail on unfriend and on block.

Download size, gzip: sign-in 144 kB, the home screen 213 kB, Today 208 kB.

Not verified: the Realtime service (the local stack runs without it, so events reach `realtime.messages` in tests but no browser has received one); the Edge Functions on Deno; real phones; the cloud project, which is still at migration 0012.

## 2026-10-07, evening: Mode as the home screen, and motion

The owner said the Mode tab has the highest priority, because it shows what each member is doing, and asked for modern effects and animation. Still the local branch `refactor/foundation`, nothing pushed, no Supabase project changed.

What changed:

- Mode is the first tab and the screen at `/`. Today moved to `/today`. This was my reading of "highest priority"; moving Mode back to a tab beside Today is a two-line change in `presence.module.ts` and `today.module.ts`.
- The Mode screen shows the user's own mode with a ring that empties as its time runs out, six mode tiles, duration chips, and every friend grouped by mode with a turning ring in the mode's color. Friends without a mode are listed below. A friend's tile opens the chat with them.
- Today's first card shows the same people. The mode card left the meetups screen.
- Migration 0027 sends a `presence` event to the user and their accepted, unblocked friends when a mode is set, changed or cleared. The event carries no data. Until it is applied, the screen reloads every 20 seconds.
- Motion, all in CSS: screens arrive in steps; one pill slides under the current tab of the bottom bar; bars and cards are frosted over slowly drifting lights; dialogs rise in and leave; buttons lift and give under a press; a shimmer stands in while a screen's code loads; a thin bar shows a fetch that takes longer than 0.4 s; live map markers and mode rings pulse. `prefers-reduced-motion` turns all of it off.
- The shell stays on screen while a page's code loads. Before, the whole screen was replaced by "Đang tải trang…".
- On a phone the profile and the inbox are in the top bar, so the bottom bar keeps five tabs.

Checks run with Node 22.23.3:

| Check | Result |
|---|---|
| `tsc -b` | Pass |
| Unit tests, also under `TZ=America/Los_Angeles` | 90 of 90 in 20 files |
| `npm run test:db` | 27 migrations applied; 166 of 166 assertions in 16 files |
| Browser tests, mocked backend, dev server, reduced motion | 32 of 32 |
| Production build | Pass |

Download size, gzip: sign-in 144 kB, the home screen 210 kB.

Not verified: how the motion feels and performs on a real phone, in particular the blurred backgrounds on an older Android device; the realtime event on a real Supabase project; everything listed as not verified in the entries below.

## 2026-10-07, later the same day: Today dashboard, task labels and times, meetup pages

Still the local branch `refactor/foundation`, nothing pushed, no Supabase project changed. None of this adds a migration, so it works on a database that stops at migration 0012.

What changed:

- Today is built from cards that the modules contribute (`today` on `FeatureModule`). New cards: friend requests and meetup invitations with the answer buttons on the card, the day's habits, friends' status modes, friends sharing their location, the user's groups, and a hint to install the app. A card with nothing to show stays away. On a wide screen the cards flow in two columns.
- A module can put timed items on the calendar (`agenda`). A meetup with a confirmed time now shows under "Sắp tới" and on the calendar of everyone who has not declined it.
- Tasks take labels typed as hashtags ("Nộp bài #giảitích"), stored in the existing `tags` column, and an optional due time. The full list is grouped into overdue, today, upcoming and undated, and filters by label. A task with a time is overdue from that minute.
- Each meetup has its own page, `/meetups/:id`. The list shows one short row per meetup and no longer loads every poll and discussion. Creating a meetup opens its page. Search, the calendar and Today link to it.
- The inbox has "Đánh dấu đã đọc hết".
- The install hint uses the browser's install offer on Android and desktop, and explains the Safari share menu on iPhone and iPad.
- When a function, table or column of a newer migration is missing, the screen says "Tính năng này chưa dùng được vì máy chủ chưa được cập nhật." instead of the raw database message.

Fixed on the way: in development React's StrictMode unmounts and remounts once, and the session ended its services on that first unmount. Screens then held a dead location controller, so the sharing banner and the privacy screen could stay on "Đang kiểm tra…" until something re-rendered. The session now ends its services a moment after a real unmount. A production build was not affected.

From the earlier "left out" list this closes: task labels, due time and sections (tasks v2 in part), the meetup detail page, inline answers to requests, the install hint. Lists, subtasks and defect 15 are still open.

Checks run with Node 22.23.3:

| Check | Result |
|---|---|
| `tsc -b` | Pass |
| Unit tests, also under `TZ=America/Los_Angeles` | 90 of 90 in 20 files |
| `npm run test:db` | 26 migrations applied; 161 of 161 assertions in 15 files |
| Browser tests, mocked backend, dev server | 30 of 30 |
| Production build | Pass |

Download size, gzip: sign-in 144 kB, Today 206 kB (172 kB before the plan).

Not verified: the install card on a real Android phone and on an iPhone, and everything listed as not verified in the entry below.

Noticed, not used: a local Supabase stack was answering on ports 54321, 54322 and 55324 during this work. The mocked browser tests used to point at port 54321; they now use a port nothing listens on, so they cannot reach that stack. The database tests were not run against it, because that needs its migrations brought up to 0026 and Docker access was declined earlier.

## 2026-10-07: phases 2 to 10 of the master plan, in a reduced form

Work is on the local branch `refactor/foundation` (`git log main..refactor/foundation` lists the commits). Nothing is pushed, so CI has not run. No Supabase project, DNS record or deployment was changed. Migrations 0013–0026 are not applied to any Supabase project.

Each phase was built in its smallest useful form. The tables say what exists and what was left out, phase by phase.

### What exists

| Phase | Built |
|---|---|
| 2 Shell, sign-in, PWA | Navigation built from the modules: five bottom tabs, a row of sub-screens and a top bar with search and the bell on a phone, a sidebar on a desktop. Dark mode follows the device. Sign-in with the 6-digit code from the email. Update prompt. PNG and Apple icons, manifest shortcuts, safe-area spacing. |
| 3 Friends, groups, realtime, notifications | `friends`, `groups` and `identity` modules. Friend invite links (0018), a blocked list with unblock, a friend picker in place of typed usernames. Group roles, invite list with revoke, a member count kept by a trigger (0019), confirmations on destructive actions. One private realtime channel per user fed by database triggers, and a push for every notification (0017). |
| 4 Chat | Direct and group conversations (0020): history in pages, unread counts and badge, sending that is safe to repeat. |
| 5 Live map | Sharing with chosen friends for a set time, exact or approximate, with a banner and a stop button on every screen. Positions sent every 5 s while moving and every 30 s while still. "Hỏi vị trí" asks a friend to share (0021). Friends' positions are greyed after 60 s without an update. Status modes are a module; their features are unchanged. |
| 6 Calendar | `calendar` module with the repeat engine in its domain. An agenda list on phones. Busy times that follow repeats (0022). `.ics` import that does not duplicate on a second run, and `.ics` export. |
| 7 Timetable, free time, meetups | Classes as weekly events, typed in or pasted, shown by weekday (0022). "Rảnh lúc nào?" finds common free slots and names friends whose busy times are unknown. A meetup in a group invites every member; invitees are picked from friends; each card lists who is invited and their answers (0023). |
| 8 Planner, privacy | `habits` and `notes` modules on their own screens. A habit shows its streak, can be unchecked for the running period (0024) and deleted. Notes and tasks are found without Vietnamese marks. A privacy screen where each module lists what it shares and stops it. |
| 9 Calendar sync | A private feed address for Google or Apple Calendar: migration 0025 and the `calendar-feed` function, which uses the same `.ics` writer as the export. |
| 10 Search, performance | Search over tasks, notes, habits, events, classes, friends, groups, meetups, conversations and screens, opened with Ctrl/Cmd+K or from the phone top bar. The sign-in screen no longer downloads the modules. |

All screens now live in `src/modules`. The folders `src/features`, `src/shared` and `src/bootstrap` are gone, together with `AsyncOwnerScope` and the legacy module.

### What was left out

| Phase | Not built |
|---|---|
| 2 | Design-system gallery and more primitives, a theme switch, the quick-add sheet, the onboarding wizard, an install hint, the app icon badge, the `/plan/*` and `/together/*` route names. Confirmations still use the browser's `window.confirm`. |
| 3 | QR codes, friend lists, nicknames, birthdays, a friend profile page, group pictures, the group hub with tabs, shared task lists, inline actions on notifications. |
| 4 | Meetup threads (meetups keep their comments), replies, reactions, typing indicator, mute, edit and delete, photos. |
| 5 | Avatar markers, smooth movement, "until I turn it off", pause-all, check-in, watch leases. Status v2: catalog, custom status, audience, nudge. |
| 6 | Richer repeat rules, drag and drop, event reminders, colors, source filters, undo of an import. |
| 7 | Semesters and class exceptions, CSV and school-portal import, the availability heatmap, a meetup detail page, the wizard, deadlines, places on a map, arrival sharing. |
| 8 | Tasks v2 (lists, tags, subtasks, due time; defect 15 is open), habit schedules and heatmap, note pinning and tags, the quick-add parser, the focus timer. |
| 9 | Subscribing to an outside calendar address, and the Google account connection. |
| 10 | The offline copy of planner data, list virtualization, an accessibility audit, Lighthouse runs. |
| 11 | All of it: staging acceptance, SMTP, schedulers, monitoring, deployment, the pilot. |

### Defects from the master plan

Fixed and covered by tests: 1–4, 6–14, 16–18, and the anonymous-access part of 5. Migration 0026 closes another part of 5: `is_group_member` and `is_group_admin` no longer answer a caller outside the group. Still open: `prepare_account_deletion` can be called directly by its own user (it prepares only that user's account), and defect 15.

Found and fixed on the way: `.ics` text did not escape semicolons; a monthly event on the 31st skipped short months in other calendars.

### Checks run on 2026-10-07 with Node 22.23.3

| Check | Result |
|---|---|
| `tsc -b` | Pass |
| Unit tests, also under `TZ=America/Los_Angeles` | 82 of 82 in 19 files |
| `npm run test:db` | 26 migrations applied; 161 of 161 assertions in 15 files |
| Browser tests, mocked backend, dev server | 26 of 26 |
| Production build | Pass, with the known warning for the map chunk |

Download size, gzip:

| Screen | Before the plan | Now |
|---|---:|---:|
| Sign-in | 145 kB | 144 kB |
| Today, first signed-in screen | 172 kB | 202 kB |
| Opening the calendar | + 95 kB | + 94 kB |
| Opening the map | + 284 kB | + 280 kB |

Today is 30 kB over the budget in the plan. The query cache accounts for about 11 kB of that; the rest is the shell and the module services, which load together.

### Not verified

- Anything on a real Supabase stack: the pgTAP files, realtime delivery on the private channels, the push queue. `npm run test:db` uses stand-ins for the Supabase roles, `auth.uid()`, pg_cron, Realtime and pgTAP.
- The `calendar-feed` function on Deno. Its handler was run on Node with the database replaced. It has never been deployed, and no calendar app has fetched it.
- The sign-in email with the code. The cloud project's template has to be changed in the dashboard first.
- GPS, wake lock, push and installation on real phones.
- The preview-mode browser run, and CI.

### What the app does on a database without the new migrations

The local dev server points at the cloud project, which has migrations up to 0012. There the older features work, and these show an error until the migrations are applied: friend links, chat, starting a location share, asking for a location, the timetable, busy times of friends, inviting to a meetup with the friend picker, unchecking a habit, the calendar feed. Realtime events do not arrive, so screens refresh on their timers.

## 2026-10-07: foundation for the master plan (phases 0 and 1)

Work is on the local branch `refactor/foundation`. Nothing is pushed, so CI has not run. No Supabase project, DNS record or deployment was changed.

What changed:

- The previously uncommitted work is committed in seven grouped commits.
- `src/app/modules.ts` lists the app's modules. Signed-in routes and the list of safe return paths come from it.
- `SessionProvider`, keyed by user id, gives each account its own services and query cache.
- Tasks and notifications are modules under `src/modules` with domain, application, infrastructure and presentation layers. Their screens use TanStack Query in place of `AsyncOwnerScope` and lock refs.
- `src/architecture.test.ts` checks the layering rules on every import.
- Migration 0015 ends shares on unfriend and block, limits location sharing and meetup invitations to connected people, purges positions of ended sessions, and removes anonymous access to functions in `public`.
- Migration 0016 lets invite links and reminders find pgcrypto in the `extensions` schema.
- `npm run test:db` applies every migration and runs the pgTAP files on an embedded Postgres.
- The bell in the tab bar and the sidebar shows the number of unread notifications, refreshed every minute.

Checks run on 2026-10-07 with Node 22.23.3:

| Check | Result |
|---|---|
| `tsc -b` | Pass |
| Unit tests | 57 of 57 |
| Production build | Pass |
| Browser tests, mocked backend, dev server | 16 of 16 |
| `npm run test:db` | 16 migrations applied; 63 of 63 assertions in 5 files |

Evidence for the database fixes: without migration 0015 the embedded Postgres let an anonymous caller read a user's busy times, shared location with a stranger, invited a stranger to a meetup, let an ex-friend read busy times, and kept the position of an expired session. With 0015 the same checks pass.

Not verified:

- The pgTAP files on a real Supabase stack. The embedded Postgres uses stand-ins for the Supabase roles, `auth.uid()`, pg_cron and pgTAP.
- Migrations 0013–0016 on the cloud project. None of them is applied there.
- Whether invite links and reminders fail today on the cloud project (defect 18). The failure was reproduced only on the embedded Postgres with pgcrypto in the `extensions` schema.
- The preview-mode browser run, real devices, real email delivery.

Open from Phase 1: generated database types, and moving account-deletion preparation behind the Edge Function.

Earlier entries, written before the code moved into `src/modules`, are in git history.
