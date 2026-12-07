# Deploy Gnouht Together

## Prepared 2026-12-05 (not released): attestation v3 — 0130 now, 0131 after a clean day

The cloud is at 0129. Steps, in order, are in `docs/topic09-runbook.md` §2a:
1. `db push` **0130 only** (move 0131 aside for the push; the dry run must list 0130 alone).
2. Install two keys with `public.crypto_install_gw_key` (SQL editor), and the same JSON as the Worker secret `CRYPTO_GW_KEYS`.
3. `functions deploy admin-delete-account`.
4. `npm run deploy` (Worker and site together: the console now mints with `ath`, uses sandbox tokens, and reads the bare `unauthorized`).
5. After a clean day (`private.gw_stats`), `db push` 0131.
7. **0133 + key store** (P1c): before the deploy, `npx wrangler secret put CRYPTO_KEK` (32 random bytes, base64url) and `npx wrangler secret put CRYPTO_DPOP_NONCE_KEY` (32+ characters). Push 0133 with 0130/0132. The deploy runs wrangler migration `v4` (new `CryptoKeyStore`); the store makes a new token key on first use, so tokens signed by the old env key are refused once and the consoles mint again by themselves. Remove `CRYPTO_ADMIN_PRIVATE_JWK` afterwards (`npx wrangler secret delete CRYPTO_ADMIN_PRIVATE_JWK`). Rollback: delete `CRYPTO_KEK` (the Worker returns to the legacy path) or `npx wrangler rollback`.
8. **0134 + audit v2 & transparency** (P1d): generate a 32-byte random secret (`node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`), set `npx wrangler secret put CRYPTO_PSEUDONYM_KEY`, and install the same value in the Supabase SQL editor via `select public.crypto_install_pseudonym_key('<same value>');`. Push 0134 with 0130/0132/0133 (0131 still aside until after a clean day). Existing IP guard blocks expire on switch to keyed HMAC `ip_hash`. After deploy, seal once in `/crypto/audit` and run `node scripts/audit-witness.mjs` to anchor the first STH in `docs/evidence/sth-witness.jsonl`.
9. **0135 + passkey step-up & PKCE** (P1e): optionally set `npx wrangler secret put CRYPTO_STEPUP_KEY` (32+ random characters; falls back to `CRYPTO_DPOP_NONCE_KEY`). Push 0135 with 0130/0132/0133/0134 (`passkey_required` defaults to `false`). After deploy: open a 30-minute enrollment window in SQL (`select public.crypto_open_passkey_bootstrap(30);`), register your passkey(s) in `/crypto/access`, verify step-up reload in `/crypto` and `/admin`, then close bootstrap (`select public.crypto_open_passkey_bootstrap(0);`) and enforce (`select public.crypto_set_passkey_required(true);`). Rollback enforcement anytime via `select public.crypto_set_passkey_required(false);`. Test the fallback `signInWithOAuth` PKCE flow once manually; switch `Content-Security-Policy-Report-Only` to `Content-Security-Policy` in `public/_headers` after 7 clean days in `/api/csp-report`.
10. **0136 + multi-org SOC & continuous jobs** (P2): push `0136_soc_multi_org_and_continuous_jobs.sql` (migrates `crypto_detections` → `soc.alerts` with `_legacy` backup + private compatibility view, seeds orgs `9try` and disabled `lab`, registers `svc:cron` and schedules `pg_cron` `soc-tick` + `soc-retention`). Deploy Worker with `CRYPTO_SOC_CRON=off` first (`wrangler.jsonc` adds `* * * * *`, 2 crons total), verify `/crypto/api/soc/orgs` and `/crypto/api/soc/jobs`, then enable `CRYPTO_SOC_CRON=on` and verify `soc.jobs` (`worker-cron` + `soc-tick`) and Worker cron CPU p99 ≤ 10 ms. Rollback: set `CRYPTO_SOC_CRON=off` (and optionally `select cron.unschedule('soc-tick');`).
11. **0137 + signed external log ingestion** (P3): push `0137_soc_signed_ingestion.sql` (`soc.sources`, `soc.ingest_batches`, `soc.ingest_usage`, `svc:ingest` principal, `source_activate` dual-control). Deploy Worker with `CRYPTO_INGEST=off` first (never set `CRYPTO_INGEST_ALLOW_LOCAL_HTTP` in production), register and approve the lab org's forwarder source(s) in `/crypto/keys?tab=sources` (generate Ed25519 keypair in-browser or paste public JWK), then set `CRYPTO_INGEST=on` and enable org `lab` when ready. Rollback: set `CRYPTO_INGEST=off` (or revoke an individual source in one click).
6. **0132** (capabilities, approval tiers, catalogue, dead code) goes with step 1 or any time after it: push 0130 + 0132 together (0131 still aside). The Worker of step 4 already sends capability scopes and needs 0132's `crypto_request_approval`; deploy it after 0132.

Also in this release: the Worker checks sign-in tokens only against the project's JWKS (ES256; no `/auth/v1/user` fallback), separate audiences for the admin and sandbox planes (sandbox tokens from `POST /crypto/api/sandbox/token`, 120 s), required claims and maximum age, a refused credential outside the sandbox is answered with `unauthorized` only, development origins left the production CORS list, the chat's mute goes through the gateway.

Local evidence before release: `gateway_attestation_v3.test.sql` 35/35 on PGlite and on local Postgres; the deployed Worker code run against a database with 0130 passed its own gateway check 34/35 (the one miss, `keys.retire_now`, is the 0129 approval gate, fixed in P1b); the new Worker 36/37 with every v3 check passing (direct 403, gateway 200, replay 403 `replayed`, changed body 403 `digest_mismatch`).

## Deployed 2026-12-03 16:44 +07 (found 2026-12-05): site and Worker version `718fccd7`

`wrangler deployments list` shows a deploy at 09:44 UTC after the 15:49 release (version `718fccd7-1b33-443a-8060-c4cf7289cfb9`, live entry `/assets/index-DV1N2m93.js`). It carried the update-recovery work (`swUpdate.ts`, `UpdatePrompt`, `push-handler.js`, workbox cache `gnouht-static-v3`); no migration. Committed afterwards as `4c20453`.

## Released 2026-12-03 15:49 +07: Admin Gateway (`0127–0128`) + CryptoTrust SOC Quiet Signal & Two-Person Approvals (`0129`)

Released at the owner's request ("deploy"):
1. **Database (`supabase@2.119.0 db push`):** dry-run listed `0127_app_admin_gateway_protection.sql`, `0128_close_remaining_admin_sidechannels.sql`, `0129_soc_review_and_approvals.sql` only (`0125–0126` already applied); pushed cleanly (`migration list --linked` synced through `0129`).
2. **Edge Function (`admin-delete-account`):** deployed (`723 kB`) on project `ighesmnxyzxpnyaxrpdf`.
3. **Worker & Site (`npm run deploy`):** uploaded 276 changed assets + Worker (`206.44 KiB / 51.16 KiB gzip`), Version ID `89f08876-37d9-4847-b815-514759cb7910`, live entry `/assets/index-D69j_0fZ.js` = `dist/index.html` (zero `127.0.0.1`).
4. **Live Read-Back:** `/`, `/admin`, `/crypto`, `/crypto/review` → `200`; `/crypto/api/.well-known/jwks.json` → `200` (public key only); unauthenticated `/crypto/api/approvals`, `/crypto/api/review/admin-trail`, `/crypto/api/app-admin/rpc/admin_health` → `401 admin_token_required`; unauthenticated `admin-delete-account` → `401`.
5. **Optional DB attestation activation (owner step if desired):** verify `CRYPTO_DB_GATEWAY_SECRET` is set as a Worker secret first, then run `select public.crypto_set_gateway_secret('<same value>');` via `service_role`.

## Released 2026-12-01 (prepared the same day): /admin operations and analytics (0124)

Released by Claude at the owner's request ("deploy cho mình nhé"): the dry run listed only 0124, `db push` applied it (cloud now 0124); `admin-delete-account` deployed; `npm run deploy` → worker version `3d1e8e83-d620-4cb7-9156-88361c215e33`, live entry `index-B-i1DvIb.js` = `dist/index.html`. Read back: `/`, `/admin`, `/privacy`, `/terms` 200; anonymous `admin_dashboard`, `admin_analytics`, `admin_cohorts` refused (42501); `admin-delete-account` without a token 401. Step 4's signed-in checks are the owner's.

The steps were:

1. `npx --no-install supabase@2.119.0 db push --dry-run` must list **0124 only**; then `db push`.
2. `npx --no-install supabase@2.119.0 functions deploy admin-delete-account` (new; checks the caller's token, as `delete-account`).
3. `npm run deploy`.
4. Read back: `/admin` and its 8 tabs as the app admin; switch the period; open a member; on a test account (the QA one), suspend for an hour and lift it, then look for the two `app-admin-v1` events in the console's audit; anonymous `admin_dashboard` refused.

## Released by the owner 2026-12-01: admin area, the week's picture, the landing page (0123)

The cloud is at 0122. In this order:

1. `npx --no-install supabase@2.119.0 db push --dry-run` must list **0123 only**; then `db push`.
2. Redeploy `process-reminders` (and `send-test-push`): `notificationTexts.ts` reads Kênh chung's lines as messages and knows the new challenge notice.
3. `npm run deploy`.
4. Read back: `/` (the new landing page), `/privacy`, `/admin` and its tabs as the app admin, the week's card on Sunday evening (or `/` with a clock in a test), anonymous `admin_member` refused.

## Released 2026-11-30 about 22:59 +07 (prepared the same day): one-tap push, pre-public safety, Kênh chung alerts, focus & weekly recap, `/admin` and the 7-day challenge (0119–0122)

Released by Claude at the owner's request: `db push` applied 0119–0122 (the dry run listed only those, nothing set aside); `process-reminders` and `send-test-push` deployed; `npm run deploy` → worker version `f45babb2-812f-4a9e-985b-e2ee3549fd71`, live entry `index-CT2Ryq2f.js` = `dist/index.html`. Read back: `/`, `/privacy`, `/terms`, `/admin`, `/meditate` 200; HSTS and CSP Report-Only present; `/api/csp-report` 204; anon `get_public_site_metrics` returns `hourly_activity`; anon `admin_health` 401. Steps 4, 5, 7 and 8 below are still the owner's.

The cloud was at 0118. Release order (database before site):

1. `npx --no-install supabase@2.119.0 db push --dry-run`: it must list **0119, 0120, 0121, 0122 only**. If it also lists 0097/0099/0105 (Ma sói), move those three out of `supabase/migrations/` first, then push, then put them back. Then `db push`.
2. Redeploy the Edge Functions `process-reminders` and `send-test-push` (new notification kinds `admin_report`, `public_chat`, `weekly_recap`, `challenge` and their English texts in `_shared/notificationTexts.ts`; `public_chat` is not urgent).
3. `npm run deploy`. This changes `run_worker_first` to `/api/*`, `/media/*`, `/crypto/api/*` and runs wrangler migration `v3`, which deletes the `PublicRequestCounter` Durable Object (the request total on the landing page is gone; the hourly-activity chart replaces it).
4. Supabase dashboard → Authentication: turn on Leaked Password Protection.
5. Cloudflare Email Routing: route `privacy@gnouht.space` to a mailbox you read. Google Cloud OAuth consent screen: privacy policy `https://9try.gnouht.space/privacy`, terms `https://9try.gnouht.space/terms`.
6. Read back:
   - `/privacy` and `/terms` signed out; the landing page shows "hoạt động theo giờ".
   - `/admin` as the app admin.
   - On a phone that never allowed notifications, the push card shows once, about 2.5 s after Mode loads.
   - `curl -sI https://9try.gnouht.space/` has `strict-transport-security` and `content-security-policy-report-only`.
   - `curl -s -o /dev/null -w '%{http_code}' -X POST https://9try.gnouht.space/api/csp-report -H 'content-type: application/csp-report' -d '{}'` answers 204.
7. After 3–5 days with no `csp` entries under "Lỗi trên thiết bị" in `/admin`, rename the header `Content-Security-Policy-Report-Only` to `Content-Security-Policy` in `public/_headers` and deploy the site again.
8. Launch day: `/admin` → "Mở mùa thử thách" (see `docs/launch-plan.md`).

What it changes for people:
- Push: a device that already allows notifications signs up by itself. Otherwise a card asks once ("Để sau" waits 3 days, twice at most). On an iPhone in Safari, the card shows how to add the app to the Home Screen.
- New Google accounts get their name. A newcomer's join card appears in Kênh chung with "Nhắn lời chào". Kênh chung messages notify people active in the last 14 days, at most one push per 15 minutes each. New feed posts make one inbox row per person, with at most one push an hour.
- Reports on Kênh chung messages, wishes and feed posts go to the admin; the admin can mute a writer in Kênh chung. At most 30 new photos a person a day.
- Focus sessions of 25 or 50 minutes count toward meditation time. "Tuần qua của bạn" shows on Sunday evening. The 7-day challenge card appears while a season is on.
- Security: location sharing read policy fixed (the recipient of any live shared location could read the positions of every live session), merged duplicate policies, indexes on foreign keys.

Checks before release:
- typecheck clean; unit tests 466/466.
- PGlite pgTAP: the four new files 34/34, 24/24, 9/9, 15/15.
- Playwright 180 passed (the 3 first-run failures fixed or passing on rerun); ui-audit 5/5 (preview build, 1 worker).
- First screen 292.2 kB gzip, under the 310 kB budget.
- On the local Supabase stack, 0119–0122 apply. Three older files fail there because of the stack's own data (110 profiles including crowd accounts, a meditation-honor reminder left pending, realtime partitions ending 2026-10-08); they pass on PGlite.

## Released 2026-11-25 (site only): tinh chỉnh UI/UX Thiền & tối ưu tốc độ tải ứng dụng

Meditation polish: removes Section 4 (*Nhiệm vụ lên 9 bậc tu tập*) from `WishMissionsDialog`, strips decorative AI-style icons (`Sparkles`, `TreePine`, `Flame`, `Award`, lock clutter, and redundant header shortcut icons duplicating the shell sub-tabs), switches the `Cây ước` tab icon to `Leaf`, trims verbose copy across `RoomView`, `BodhiTreePage`, `SessionPage`, `RankPathCard`, and `SanctuaryHallScene`, and fixes mobile 390px wrapping on the practice switcher and rank ladder. App-wide load optimization: trims Workbox SW install precache from 206 files (`1,931.5 kB`) to 15 core shell files (`441.3 kB`), splits `lucide-react` into `lucide-core` + lazy `lucide-extra`, converts eager feature repositories & Meditation runtime (`SitController`, `Sound`, `LivePill`) to lazy loading, removes the top-level `await` in `src/app/modules.ts`, detaches `DialogPanel` (`12.7 kB gzip`) from Home via `lazyWidget`, warms auth/signed-in/home chunks in parallel from `src/main.tsx`, and defers `AppShell` secondary-tab preloading by 3.5s so Home does not contend with `CalendarPage`/`temporal-polyfill`/`ChatPage`. Verified: `npm run typecheck`, `node scripts/bundle-budget.mjs --check` (`269.0 kB gzip` / `72 files`, down from `313.9 kB`), unit tests 31/31 (`architecture`, `modules`, `meditation`, `privateData`, `realtime`), Playwright E2E 44/44 (`meditation`, `landing`, `ui`). No database migration changes (`0001`–`0116` already synced). Worker version `bcf97fba-d465-4f71-96c7-3c4f4614f650`, live entry `assets/index-2L9JV1_e.js` = `dist/index.html`, live `/`, `/meditate`, `/meditate/tree`, `/meditate/board`, `/meditate/hall`, `/sw.js` (15 precache entries) all `200`.

## Released 2026-11-25 (site and database): Chánh điện Tụng kinh 2.5D, lộ trình 9 bậc & Cây Cổ Thụ Điều Ước (0115)

Database pushed first with `--include-all` (`0115_meditation_chanting_and_bodhi_tree.sql` only, sitting before 0116): extends `meditation_sessions` (`kind`, `sutra`, `beads`), adds `list_sanctuary_seats`, `meditation_ring_bell` (Level 7+, 20 s cooldown, `'meditation-bell'` broadcast), and the server-wide Bodhi Wishing Tree (`bodhi_wishes`, `bodhi_wish_blessings`, `get_bodhi_tree`, `hang_bodhi_wish`, `toggle_bodhi_blessing`, `remove_bodhi_wish`). `meditation_chanting_tree.test.sql` 49/49, `meditation.test.sql` 46/46, `meditation_halo.test.sql` 36/36, `security_hardening.test.sql` 22/22 on PGlite; `meditation.test.ts` 15/15, `modules.test.ts` 8/8, `architecture.test.ts` 2/2, `e2e/meditation.spec.ts` 2/2. Site merges Meditation & Chanting/Buddha Recitation into `/meditate` with the 9-level ladder (`RankPathCard`), moves the illustrated 2.5D Vector SVG Temple Sanctuary (`SanctuaryHallScene`) inside `/meditate/session` (plus preview modal), and adds the floating Missions dialog (`WishMissionsDialog`) on `/meditate/tree`. Worker version `ccab16bf-b1c5-4b53-9108-a1b68902ea5e`, live entry `index-BlTjYGnb.js` = `dist/index.html`, no `127.0.0.1` in assets; `/`, `/meditate`, `/meditate/tree`, `/meditate/board`, `/meditate/hall` all 200; anonymous `get_bodhi_tree` and `list_sanctuary_seats` refused (`401`); `db push --linked --dry-run` reports up to date (`0001`–`0116`). Ma sói, UNO and Mèo Nổ stay off the menu.

## Released 2026-11-25 (site): concede a Tiến Lên hand

While a hand is in progress the table has **Chịu thua**. It asks first. Two players: the other person wins. Three or four: the one who conceded sits out and ranks after everyone who kept playing; the first to concede is last. A lead that was conceded, once everyone else passes, opens a new round. `cardGames.test.ts` 11/11. No database change. Worker version `b58b20c8-df1a-4628-bb29-27b6c9a67836`, live entry `index-Extbi15n.js`, Tiến Lên chunk `TienLenPage-d0k6Wc5L.js`. First screen still 313.1 kB gzip / 71 files.

## Released 2026-11-25 (site and database): close a Tiến Lên room after the hand

A finished room stayed `ended`, and `card_game_cancel` / `card_game_leave` only accepted `lobby`, so the table offered "Chơi ván mới" and nothing else. `0116_card_game_close_after_match.sql` allows both while the room is `lobby` or `ended`. A hand still in progress stays locked. On a finished Tiến Lên table the host gets "Hủy phòng" (confirm, then the room is deleted) and a guest gets "Rời bàn". `card_games.test.sql` 32/32 on PGlite. `0115_meditation_chanting_and_bodhi_tree.sql` was set aside; the dry run listed 0116 only; `migration list` shows 0116 on the cloud and 0115 local only. Worker version `af7b8e93-b2d6-47b7-ba83-1ab8f46b2a26`, live entry `index-DBUWPEyK.js`. First screen 313.1 kB gzip / 71 files, 2 kB over the 311 kB guard, same file count as the release below. Ma sói, UNO and Mèo Nổ stay off the menu.

## Released 2026-11-25 (site and database): Tiến Lên

The menu item Tiến Lên opens `/games/tien-len`. Ma sói, UNO and Mèo Nổ stay off the menu (a local dev server with `VITE_BOARD_GAMES=1` still shows the hub). Database, with `--include-all` because these sit before 0113: `0097`, `0099` and `0105` (the card-room code looks at `werewolf_games`, so those tables had to exist), then `0109_card_games.sql` and `0114_card_game_cancel.sql`. `card_games.test.sql` 25/25 on PGlite before the push. Worker version `9279d1ba-77c7-421b-872c-8a7192eea1f6`, live entry `index-DyfBU3fI.js`. First screen 310 kB / 71 files.



## Released 2026-11-24 23:53 +07 (database only): 0112, the conversation list's counts bounded

Measured on an embedded database (scripts like db-smoke's PGlite, 150 direct conversations and one group, 3,020 against 95,000 messages): `list_messages` 1.5 → 2.2 ms (its index holds), `list_conversations` 9.9 → 39 ms: for each conversation it counted every message of the fortnight and every unread one, on every call, and it is called again after every message. 0112 recreates it (0108's otherwise) counting each conversation's newest thousand messages at most, straight off messages_by_conversation: unread is exact up to a thousand (the app shows "99+"), the fortnight's count (friend signals stop growing at 60) stops there. 95,000 messages: 39 → 23 ms; 3,020: 9 ms, unchanged. New test supabase/tests/database/conversation_counts.test.sql (7 exact, 1,200 → 1,000, newest shown, read → 0); all 57 database test files pass. Pushed with 0097/0099/0105/0109 set aside and put back; the dry run listed 0112 only; `migration list` has 0110–0112 on the cloud. The site did not change. Seen and left: `search_messages` takes about 370 ms over a group's 50,000 messages (a scan; it runs only when someone searches). Next migration 0113.

## Released 2026-11-24 23:45 +07 (site only): a conversation opened at its address asks for its messages at once

ChatPage drew the thread only once the list of conversations and the rooms had answered, so a conversation opened from a push, a link or a cold start asked for its messages one round after them. It now asks for them as the page opens (`warmThread` on the route's id), beside the list; the thread then finds them there or on their way. New browser test (the messages are asked before a slow list answers; fails without it). chat, rooms, channel and mentions tests 70/70 twice over on a build (one earlier run had a mentions test time out under load; 12/12 alone and 70/70 after). The first deploy attempt at 23:43 did not take (live stayed `index-Jx6j4sxM`); the second did: Worker version `abb2e05b`, live entry `index-COu9s8fd.js` = the build, cloud project in it, no mock address.

## Released 2026-11-24 23:39 +07 (site only): a notification tapped while the app is open no longer reloads it

`public/push-handler.js` brought an open app to the front and called `navigate()` on it: a full new load of the app (a second or more on a phone, the kept tabs lost). It now focuses the window and asks the app to change screen itself (`postMessage` `{type: "gnouht:open", url}` with a reply port, `src/app/OpenFromPush.tsx` mounted in App.tsx, plain in-app paths only); only an app that does not answer within 500 ms (a build from before this one) is loaded at the address. Unit tests for the handler (answered: no reload; silent: reload; no window: a new one) and a browser test (the page keeps its state, the app answers, an outside address is ignored). Unit 411/411; push, chat, ui, account 61/61 on a build; first screen 307.9 kB / 71 files (budget 311 / 111). The new worker file is live (`/push-handler.js` has `gnouht:open`); phones take it with the next version, as with any update. Worker version `8a072e33`, live entry `index-Jx6j4sxM.js`.

## Released 2026-11-24 23:36 +07 (site only): back on screen, the app catches up at once

The query defaults turn off refetch on focus and on reconnect, and data waited for the realtime line to be joined again; a phone freezes a page in the background and its line is only found dead a while after the page comes back, so a chat opened again (or from a push) could miss what came meanwhile for that while. `RealtimeBridge` now treats coming back on screen after 15 s or more (`resumeAfterMs`), and the browser's `online` event, as if every event had come: an open thread and the feed read their newest page, the counts their number. Shorter looks away ask nothing. New browser test (fails without it). Full browser suite on a build 158 passed, 11 skipped, none failing; unit tests 409/409. Worker version `91cc2e90`, live entry `index-C3dtDGEG.js` = the build. Database untouched (0111, the meditation day without its 4-hour cap, was added and pushed by another tool this evening; next migration 0112).

## Released 2026-11-24 (database only): a meditation day has no hour cap

`0111_meditation_day_uncapped.sql` is on the cloud. A counted day no longer stops at 4 hours; one sit still stops at its planned length. Ma sói and the card games stayed local: `0097`, `0099`, `0105` and `0109` were moved aside, the dry run listed 0111 only, the push applied it, and the four files were put back. `migration list --linked` shows 0111 on both sides and those four remote columns empty. No site build and no Edge Function.


## Released 2026-11-24 13:19 +07 (site only): a message written offline survives the app being closed

Offline, a message already waited (TanStack pauses the send) with its ring and went once the network came back; but it lived only in memory and its words had left the box, so closing the app first lost it. Messages of words on their way are now kept on the device per conversation (`gnouht-chat-outbox:<id>`, wiped at sign-out with the drafts) and sent again when the conversation opens, with their own id (the server keeps one). Photos are not kept (their pictures live only while the app is open). New browser test, which fails without the resend; chat, rooms, channel, mentions and account tests 34/34 on a build; unit tests 409/409. Worker version `70c39e94`, live entry `index-Dar1AKLu.js` = the build.

## Released 2026-11-24 13:03 +07 (site only): the last Vietnamese outside t()

With the owner's yes: "Quy trình NT219", "Thu gọn" / "Mở công cụ" (crypto OverviewSection) and "Thu gọn" / "Mở module" (crypto ui.tsx) go through t(), with English entries; src/i18n.test.ts passes again, 409/409 unit tests. e2e/crypto-workspace.spec.ts:71 then failed on two "Log evidence" links: the console header's quick action and the overview's evidence card, both to /crypto/evidence?tab=record (same name, same place: not an accessibility fault); the test now clicks the one in the header, as its comment says. Full browser suite on a build afterwards: 156 passed, 11 skipped (on purpose), none failing; unit tests 409/409. Live entry `index-D7OQNvGu.js` = the build.

## Released 2026-11-24 12:51 +07 (site only): the inbox draws only what changed

Each notification is its own kept component (`InboxRow`, memo, the time to the minute as a prop) and the list keeps unchanged notifications as the same objects (`shareById`): a notification that comes in on top draws its own line, not all 20–60 under it. english, mentions and ui browser tests 41/41 on a build. Worker version `d91224c9`, live entry `index-vZq0R2n-.js` = the build.

## Released 2026-11-24 12:42 +07 (site only): the home feed reads its newest page on an event

The "feed" event (a friend posts, reacts, comments) read every page of the home feed again, one after another; it now reads the newest page and puts it in place (`src/kernel/newestPage.ts`: `withNewestPage`, shared with the chat thread, keeps a post on its way at the top and tells a post from its share; `refreshNewestPage` coalesces calls, lets a load on its way finish first, and reads again when the list changed meanwhile, as an optimistic reaction does). Measured with three pages loaded: a new post costs one request instead of three. The realtime map marks `feed/posts` old (`refetchType: "none"`); `useFeedPages` listens once however many screens use it. feed, moments, presence and chat browser tests 40/40 on a build. Worker version `5f857d48`, live entry `index-CDPiNMO5.js` = the build.

## Released 2026-11-24 12:22 +07 (site only): two layouts on a 320px phone

The profile form's fields ran out of their card (one grid column as wide as the widest field, the time zone list); it is one card wide now. The "Kết bạn để thấy mode của nhau" card on Mode squeezed its words to one or two a line beside its button; the button goes under them on a narrow phone. Swept at 320px with a check for anything wider than the screen: Mode, Lịch, Thông báo, Thiền, Menu, Hồ sơ, Quan hệ (what remains is inside rows that scroll sideways on purpose). profile, presence, ui and standards browser tests 42/42. Worker version `a625a7f4`, live entry `index-WK-KJdZJ.js` = the build.

## Released 2026-11-24 12:17 +07 (prepared from 11:56, site only)

Released with `npm run deploy` (tsc passes again: the crypto work's types were finished meanwhile; its Vietnamese outside t() still fails src/i18n.test.ts, left as the owner said). Worker version `89b952f0`; live entry `index-C8TZvJor.js` = the build; `/chat` 200; cloud project in the build, no 127.0.0.1, no card-game code; database unchanged (0110 already live), no function changed.

Added after, same release: the conversation options no longer overlap on a phone (the rename button went under the group's name and badge; the badge milestones wrap by words instead of running out of the card, in the group page too); a long press keeps the message menu open when the finger lets go (the click that followed closed it on its backdrop; new browser test, which fails without the fix); the reactions fit a 320px screen; the "@" list shows a person's name whole (the same name was repeated as a handle); one's own sent photos are not asked of the server again. The list of conversations on a phone reaches .75rem above the bottom bar (it stopped 82px short at every size: a fixed 14.5rem), the page still not scrolling (measured at 320×640, 390×844, 430×932, 768×1024; ui/chat/channel browser tests 57/57).

`npm run deploy` (or the `vite build` copy while the crypto types still fail): typing in the chat box draws once per letter (twice before: the moving selection set the "@" state again with the same values; measured 40 commits for 40 letters, was 80); a photo's full-screen viewer is made the first time it opens, not under every photo of a thread. chat.spec and mentions.spec 24/24 on the dev server. Measured and left: opening a thread is one task of about 140 ms on a CPU slowed four times (about 35 ms on a phone), the 50 bubbles drawn and laid out at once; mounting them in steps or `content-visibility` would touch the bottom anchoring, not worth the risk now.

## Released 2026-11-24 11:50 +07: chat follow-ups and 0110

Database first, then the site. Board Game stays out: move `0097_werewolf.sql`, `0099_werewolf_moderated.sql`, `0105_board_game_codes.sql` and `0109_card_games.sql` aside; `npx supabase@2.119.0 db push --linked --dry-run` must list **0110 only**; push; put the four back. Then `npm run deploy` (no function changed).

Released that way, except the site's build: another tool's unfinished crypto work (`OverviewSection.tsx`: `data.detections` possibly undefined, `data.attestation` possibly undefined; Vietnamese outside t() there) failed `tsc`, and the owner said to ship it as it stands, so the site was built with `vite build` alone (a copy of scripts/deploy.mjs). Read back: live entry `index-Chl3fCYk.js` = the build, `/chat` 200, cloud project in the build, no card-game code; `migration list` has 0110 on the cloud, 0097/0099/0105/0109 local only. Risk left: the admin's crypto overview breaks if the server's answer has no `detections`. Since the last full browser run: the own-photos change (a photo sent shows from the device at once, no "Đang gửi N ảnh…" line, no second download), chat.spec 20/20 on the dev server; the groups and expenses tests were brought up to 0108 (`list_my_groups`, the renamed edit button).

- 0110: reading a conversation tells the reader's other screens with "chat-read" (unread counts only) instead of "chat", which made them read the thread, who read what, the pins and the nicknames again after each message read. Measured: a message that comes in costs 9 requests instead of 13 (8 with the site's own duplicate reload of the list gone). A build before this one ignores "chat-read": its unread count catches up with the next message or within 15 minutes.
- Site: the 11:10 release trimmed a thread's older pages when the chat screen was only hidden (kept under another tab), so a reader who went back lost their place; now the trim happens when a conversation is opened. The box to write measures its height only when it may change (Safari, which has no field-sizing, laid out the whole chat on every letter); a bubble is drawn about once when a thread opens (2.7 times before: the faces that load later went to every bubble); the shell no longer draws itself and its ~110 links again each time a request starts or ends (the loading bar is its own component).

## Released 2026-11-24 11:10 +07: a smoother chat, group photos and badges (0108); Board Game held back

Database: 0097, 0099, 0105 and 0109 (Ma sói, room codes, card games) stepped aside, the dry run listed **0108 only** (group name/photo by any member, group activity badges), pushed, the four put back; `migration list --linked` shows 0105 and 0109 local only. `process-reminders` and `send-test-push` deployed again (notificationTexts.ts changed). Site deployed (Worker version `0c1cdf7f`): the live entry is `index-Bft3BNNO.js`, as built; the cloud project is in the build; no card-game or Ma sói code in it (`import.meta.env.DEV` keeps Board game out).

The chat (measured on a phone-sized Chromium, CPU ×4, 120 ms per request): a message that comes in while three pages are loaded shows in 296 ms (was 801: every page was read again one after another; now only the newest page, merged by `withNewest`); a conversation opened again draws its newest page only (149 ms, was 313 with a 112 ms freeze); its messages start loading when a finger touches it in the list; scrolling history draws 9 times (was 47) and a bubble no longer shrinks under a finger that starts a scroll; messages on their way live apart from the server's (`outbox`) and show a small ring instead of a "Đang gửi…" line that made the thread jump; a reaction no longer locks the send button nor drops a second reaction; "đang nhập…" goes when that person's message arrives; reading marks are sent once per burst. Before it: tsc, 405 unit tests, every database test, 30 chat/room/mention/channel browser tests on the build.

## Released 2026-11-21 23:27 +07 (prepared 14:25): message notifications with words and face, mentions in groups, a lighter thread, dialogs above the iPhone keyboard

Database first, then the push worker, then the site. Ma sói stays out, so its three files step aside for the push:

1. Move `supabase/migrations/0097_werewolf.sql`, `0099_werewolf_moderated.sql` and `0105_board_game_codes.sql` out of the folder. `npx supabase@2.119.0 db push --linked --dry-run` must list **0106 and 0107 only**; then without `--dry-run`; then put the three back.
2. `npx supabase@2.119.0 functions deploy process-reminders send-test-push --use-api`: the push carries the sender's face (`icon`), its kind (`kind`), and a message's words are no longer put through the English sentences.
3. `npm run deploy`. (The order is the safe one, but either works: this site with a database before 0107 reads the inbox with `*`, sends a message with names again without them when the database does not know `p_mentions`, and ignores a failed small picture; the old site with 0107 calls `post_message` as before, the new argument has a default.)

What 0107 changes for people: a message's notification says who wrote what (title: the sender, or the group with "Tên: …" as the text), shows the sender's face on Android and in the inbox (iPhone shows the app's icon: iOS ignores a page's own icon), is brought up to date by each new message and pushed again (before: "Tin nhắn mới · X" with nothing under it, and no push for a second message until the first was read). Someone named with "@" in a group or a room gets "An nhắc đến bạn trong …" even with that conversation muted; "Có người nhắc đến bạn trong nhóm" can be turned off in the notification settings. "Xem trước riêng tư" still hides name, words and face on the lock screen. Later the same afternoon (still 0107, not released): "@mọi người" does not ring through a mute; reading a conversation marks its mentions read and cancels their waiting pushes; taking a message back or changing its words does the same in the notifications; a message's notification no longer tells every member's app to read its inbox again. The site part: signing out stops this browser's pushes (they carry message words now); a new version waits while a message, a post or a photo is on its way (protects from the deploy after this one: phones apply this one with the 12:27 code); no ring for the conversation one is reading (not on Safari), one ring for a burst of messages (30 s), solid-lime mentions readable in the dark theme, the feed and the chat drawing only what changed.

Released at 23:27 in the order above: the dry run listed 0106 and 0107 only, both applied, the three Ma sói files back in the folder; `process-reminders` and `send-test-push` deployed; the site deployed (Worker version `392b1571`). Read back: the live entry is `index-DkMBinGa.js`, the same as the local build; the cloud project's address is in the build and 127.0.0.1 is not; `/chat` answers 200; `migration list --linked` shows 0106 and 0107 on the cloud, 0097/0099/0105 local only. Before it: tsc clean, 389 unit tests, every database test passing. Since the last full browser run (150/11/0): names of people with no name in feed, moments and expenses, the 2-minute cap on a held update, the mention list's screen-reader status.

## Released 2026-11-21 about 12:27 +07 (site only, `npm run deploy`, version fd7f5647): chat with the keyboard up, updates without a button, the push-switch filter of 10:40

Read back right after: the live entry is `index-cDPpNZCS.js` (the same as the local build), the update banner's text is gone from it, the drag guard is in the chat chunk, the build talks to the cloud project (not 127.0.0.1), `/chat` answers 200. The push key in `.env.local` was checked against the live site's before deploying: the same. Database unchanged (0106 and Ma sói still not pushed). Phones on the earlier build see the "Cập nhật" banner one last time.

## Released 2026-11-21 about 10:30 +07 (read back at 10:50): everything of 2026-11-20/21 except Ma sói

Read with read-only commands at 10:50: `migration list --linked` shows the cloud with **0096, 0098, 0100, 0101, 0102, 0103, 0104** and without **0097, 0099, 0105** (Ma sói, whose screens are hidden since 10:29); `functions list` shows `process-reminders` v13 and `send-test-push` v12 deployed at 10:32 (so the push sender's own endpoint check is live); the live site carries the link-preview tags (`og.png?v=20261121`), the group screens, nicknames, the new-friend card, the sign-out cleanup and the Escape fix of the menus, and no Board game screen. `0089_bets_pay_any_size.sql` was removed from the folder that morning and never reached the cloud.

Not live yet:
- **Ma sói** — to try it locally: `VITE_BOARD_GAMES=1` in `.env.development.local` (git-ignored, read by `vite` only; a build never includes the module, `src/app/modules.ts` loads it with a dev-only dynamic import), then `npm run werewolf:bots -- MS-XXXXXX --bots 5` seats bots by room code. Playwright sets `VITE_BOARD_GAMES=0`, so the tests see the released app.
  When it comes back for real: put `gamesModule` back in `src/app/modules.ts`, drop the `test.skip` in `e2e/werewolf.spec.ts`, then `npx supabase@2.119.0 db push --linked --include-all --dry-run` must list 0097, 0099, 0105 only (they sit before the cloud's last migration, hence `--include-all`), then without `--dry-run`, then `npm run deploy`.
- **`0106_safe_streak_time_zone.sql` (11:00):** the moment streak badge reads its owner's time zone through `private.safe_time_zone`, so a profile stored before 0104 with an unknown zone cannot break friends' Mode screen. To push it while Ma sói stays out: move `0097_werewolf.sql`, `0099_werewolf_moderated.sql` and `0105_board_game_codes.sql` out of the folder, `npx supabase@2.119.0 db push --linked --dry-run` must list 0106 only, push, and put the three back. (With Ma sói back, a single `--include-all` push takes all four.)
- **(Released 12:27, see above.) Site changes of 12:14–12:21 (no database change): chat with the keyboard up on a phone, and updates without a button.** The app no longer shows "Có bản mới · Cập nhật": it looks for a new version when it opens, when it comes back on screen and every 30 minutes, and takes it (reloads) in the first 10 seconds after opening, when it goes off screen, or on the way to another screen; never while a field holds unsent text or during a meditation session (`src/app/UpdatePrompt.tsx`). `npm run deploy` is all it takes. Phones still on the old build keep the old banner for this one release: the first time someone presses it (or closes and reopens the app twice), they are on the new behaviour for good.
- **(Released 12:27.) A site change of 10:40:** the push switches offer "Ván Ma sói bắt đầu" only while Board game is on (the live build still shows it). `npm run deploy` when convenient.

## Prepared 2026-11-20/21 (kept for the record): public channel, Ma sói, pins, group photos, nicknames, new-friend history, link previews (not released)

Read on 2026-11-21 00:30 with `db push --linked --dry-run --include-all`: the cloud lacks **0089** (held back: it resets every coin wallet) and **0096–0102**, nothing else; 0103 and 0104 were added after that read. All nine are checked on a clean database (`npm run test:db`, 51/51 files) and applied to the local stack.

| Migration | What | Safe before the site? |
| --- | --- | --- |
| `0096_public_channel_and_pins` | one public conversation everyone is in, pinned messages, `chat_permissions`, topic `public-chat:<id>` | yes (the live build shows it as an ordinary chat until the site is out) |
| `0097_werewolf` | Ma sói: five tables, its functions, topic `werewolf:<id>` | yes, additive |
| `0098_pins_and_moderation` | pinned posts (own / admin for everyone), admin takedown with a notice, every participant pins messages | yes, additive |
| `0099_werewolf_moderated` | game master, chosen cards, rematch | yes |
| `0100_group_photos_and_members` | a photo for one group with a card in its chat, `add_group_members`, `update_group`, `list_group_moments`; replaces `post_moment` (one more defaulted argument) and `list_moments` (two more columns) | yes: the live build calls both by name |
| `0101_chat_nicknames` | nicknames per conversation, `list_conversation_people` | yes, additive |
| `0102_new_friend_history` | new friends see posts and photos from 7 days before the friendship by default (owner's choice: all / week / none); friendships accepted before it keep seeing everything | yes: same signatures |
| `0103_push_endpoint_hosts` | a device's push address must be a browser's push service (Google, Mozilla, Apple, Microsoft); NOT VALID, so stored rows are not checked, and the sender drops any that do not fit | yes; deploy the functions (step 3) for the sender's own check |
| `0104_known_time_zones` | a profile's, an event's and a meetup's time zone must be one Postgres knows (`public.is_known_time_zone`); NOT VALID, stored rows are not checked | yes |
| `0105_board_game_codes` | a room code per Ma sói game (`MS-XXXXXX`), `find_board_game`; `werewolf_state` and `werewolf_list` wrapped to add the code and (list) the winner, the 0099 bodies moved to `private` unchanged | yes, additive; Board game is hidden in the app since 2026-11-21, so nothing calls it yet |

Steps, with Node 22 on the PATH (`export PATH=~/.local/share/pi-node/node-v22.23.3-linux-x64/bin:$PATH`):

1. **`0089_bets_pay_any_size.sql` is no longer in the folder** (gone on 2026-11-21 about 10:30, with Hội thao hidden; the tournament DB tests were changed to match). Nothing needs moving aside: `npx supabase@2.119.0 db push --linked --dry-run` must list 0096–0105 only; then the same without `--dry-run`.
2. `npm run deploy` (builds for the linked project, uploads the site and the Worker). `npm run deploy -- --dry-run` was run on 2026-11-21 and passed.
3. `npx supabase@2.119.0 functions deploy process-reminders send-test-push --use-api`: the English push texts of "Kênh chung", "Ván Ma sói đã bắt đầu", "Admin đã gỡ một bài viết của bạn", "… đã thêm bạn vào nhóm …" (also pending since 2026-11-19).
4. Checks after: `/`, `/games`, `/chat`, `/groups` answer 200; `curl -s https://9try.gnouht.space/ | grep og:image` names `og.png?v=20261121`, and `/og.png` answers an image. Signed in as the admin: the public channel is first in the chat list, a message's menu offers "Ghim tin nhắn", a group's page shows "Ảnh của nhóm", the privacy screen shows "Bạn mới xem được tin cũ".
5. Link previews: Facebook keeps its old card for a while; paste the address into https://developers.facebook.com/tools/debug/ and press "Scrape Again". Zalo refreshes by itself within a day. The picture is drawn by `node scripts/build-og.mjs`; change `?v=` in `index.html` whenever it changes.

The app admin (feature `app_admin`, @tk1ll3r) pins in the public channel and may take back anyone's message there; nobody is pinned by the migration, so the rules are written and pinned by hand.

**Changed by other tools on 2026-11-20 (reviewed, kept):** Gemini Antigravity's UI audit (21:23–23:40) changed `vite.config.ts` (Ma sói and expenses pages left out of the offline precache), `public/_headers` (`index.html`, `sw.js`, the manifest always revalidated), `playwright.config.ts`, and contrast/touch/leak fixes in about twenty components; the suites above include them. A second run (2026-11-21 00:52–01:03) added Ma sói deck presets ("Cơ bản", "Kịch tính", "Đầy đủ vai", fit to the table), a wolves/village balance bar, custom night and day times within the server's limits (20–300 s, 30–600 s), role chips, the game master's spoken call lines and seer results from the game's own events, and an icon block for the empty feed; reviewed on 2026-11-21 01:20 (typecheck, 369 unit tests, the Ma sói browser tests, budget 304.1 kB).

## Released 2026-11-19 ~18:15 +07: a Dharma name of one's own

0095 pushed alone (0089 held aside again, then restored), then `npm run deploy` (Worker version `17a0c2f1-fa76-4043-aab4-153b396c9644`). Read after: `private.dharma_name_problem` accepts "Thích Tâm An" and "Thích Đức Hải" on the cloud (its locale is en_US.UTF-8) and refuses "Thích Minh Tuệ"; nobody had a name yet, so the new case-insensitive unique index met no duplicate. Still pending: 0089, and the Edge Functions deploy.

## Released 2026-11-19 ~17:40 +07: friends hear of new posts, friend suggestions, the new inbox, the longer meditation path, 240 friendships

At the owner's word, with 0089 held back again (moved out of the folder for the push and put back): 0091 (a new post notifies the author's friends, category `feed_post`; `suggest_friends`, never @kvie), 0092 and 0094 (friendships added directly, nobody notified), 0093 (the meditation path: nine levels, a Dharma name at 2 hours). Then `npm run deploy` (Worker version `cf29bc84-b106-4068-93da-27e4d6e9155a`).

Read after (read-only queries): `private.seeded_friendships` holds 240 accepted pairs, 20 each for ankocan, chua hihi, giaphuc, khoideptrai123, newbiegame24, nhaphuonglet, phucbieber_08, quaon, quaonluon, and, after the owner confirmed the matches, @nhaan_tha2nh (thanhnhan), @toilatuankha (kha.danghcmut), @vdh014 (vodoanhieu2007). "hanzo" has no account. None involves @kvie; no friend notification was written by it. To take them all back: the `delete … using private.seeded_friendships` in the header of 0092.

The cloud now has everything up to 0094 except **0089** (`db push --linked --include-all` when coins may be reset). `functions deploy process-reminders send-test-push --use-api` is still to be run by the owner; until then a push about a new post reads in Vietnamese on an English device.

## Released 2026-11-19 ~15:35 +07: 0090, the new look, Mode as a stage, chat full screen on a phone

At the owner's choice ("0090 + site", 0089 held back so no wallet is reset): `0089_bets_pay_any_size.sql` was moved out of the folder for the push and put back after, so the cloud has 0090 and **not 0089**. Then `npm run deploy` (Worker version `2df9e660-781d-4898-9ec1-3fe562703cf6`).

Checked after: `/`, `/chat`, `/mode`, `/crypto` answer 200; an anonymous `/crypto/api/siem/datasets` answers 401; the live build talks to the cloud project (not localhost) and carries the new stage (`mode-home-stage`), the bottom-bar fix (`shell-top`) and the full-screen chat (`data-chat-open`).

Still to do:

- **0089 now sits before the last applied migration**, so a plain `db push` refuses it (`DbPushMissingRemoteError`). When the coins may be reset: `npx supabase@2.119.0 db push --linked --include-all --dry-run` (should list 0089 only), then the same without `--dry-run`. What it does to live data is described below.
- `npx supabase@2.119.0 functions deploy process-reminders send-test-push --use-api` (push texts in English) was not run: the permission check refused it to me. The owner runs it.
- Gateway attestation stays off until its optional step 5 below.

## Release of the new look, CryptoTrust operations and the bet rules (prepared 2026-11-19)

Read on 2026-11-19 with `db push --linked --dry-run`: the cloud is at 0088; a push applies `0089_bets_pay_any_size.sql` and `0090_crypto_operations.sql` and nothing else. `npm run deploy -- --dry-run` builds for the linked project and wrangler accepts the Worker (bindings PUBLIC_REQUESTS, CRYPTO_GUARD, CRYPTO_TELEMETRY, ASSETS). Checks before release: typecheck, 349 unit tests, first screen 308.5 kB gzip (budget 310), 114 browser tests on a production build, `ui-audit` 5/5 (touch targets, text size, overflow, axe in both themes, 14 console sections).

**Hội thao is hidden in this build** (owner, 2026-11-19): no menu entry and no route; `/tournaments` leads home. The code and the data stay; adding `tournamentsModule` back in `src/app/modules.ts` brings it back.

**0089 changes live data when it is pushed:** every coin wallet is set to 1000, bets on markets that are not settled are deleted, and the house fund is raised to at least 1,000,000. Push it when no betting is open.

With Node 22 on the PATH (`export PATH=~/.local/share/pi-node/node-v22.23.3-linux-x64/bin:$PATH`):

1. `npx supabase@2.119.0 db push --linked --dry-run` should list 0089 and 0090 only; then `npx supabase@2.119.0 db push --linked`. 0090 is safe before the site: the live build does not call its new functions, and gateway attestation stays off until `crypto_set_gateway_secret` is run.
2. `npx supabase@2.119.0 functions deploy process-reminders send-test-push --use-api`: the push texts know reposts, reactions, comments and replies in English.
3. `npm run deploy` (site and Worker; the Worker carries the new detection, sealing and verification routes of `/crypto/api`).
4. Read-only checks: `db push --linked --dry-run` says up to date; the live `index.html` names the assets of `dist/index.html`; `/`, `/crypto` answer 200; an anonymous `/crypto/api/siem/datasets` answers 401. Signed in as the admin, `/crypto` shows the status bar with "Gateway: answering".
5. Optional, gateway attestation (docs/topic09-runbook.md): Worker secret first (`npx wrangler secret put CRYPTO_DB_GATEWAY_SECRET`), then `select public.crypto_set_gateway_secret('<same value>');` in the SQL editor.

## Bets pay with any number of bettors, everyone back to 1000 coins (prepared 2026-11-14)

Migration `0089_bets_pay_any_size.sql`: a market settles as soon as anyone bet (right pick = twice the stake, wrong pick = stake lost; the 6-bettor minimum is gone), new wallets start at 1000, and **on push** every wallet is set to 1000, bets on unsettled markets are dropped and the house fund is raised to at least 1,000,000. Push it **before betting opens** on the doubles day, or bets placed that morning are wiped. Then `npm run deploy` for the new wording in the bet sheet (the old build still works, only its note about 6 bettors is stale).

## Release of the home screen (Mode on top, the feed under it) and the feed follow-ups (prepared 2026-11-12)

Not deployed. With Node 22 on the PATH (`export PATH=~/.local/share/pi-node/node-v22.23.3-linux-x64/bin:$PATH`):

1. `npx supabase@2.119.0 db push --linked --dry-run` should list `0086_feed_followups.sql` and nothing else; then `npx supabase@2.119.0 db push --linked`. It is safe to run before the site: `list_feed` and `get_feed_post` keep every column the live build reads and add two (`posted_at`, `edited_at`). From that moment a share of a post tells its author, and removing a post or a comment clears the notes that led to it.
2. `npx supabase@2.119.0 functions deploy process-reminders send-test-push --use-api`: the push texts know "… đã đăng lại bài viết của bạn" in English.
3. `npm run deploy` (builds and uploads the site and the Worker). Database first: this build calls `edit_feed_post` and `list_feed_reactions`. The Worker's music route changes with it (edge cache, own pages only).
4. Read-only checks: the dry run says "up to date"; the live `index.html` names the same assets as `dist/index.html`; `/`, `/mode`, `/feed/<any id>` answer 200; `curl -s https://9try.gnouht.space/api/music/hot` answers tracks, and the same with `-H "Sec-Fetch-Site: cross-site"` answers 403; an anonymous call to `/rest/v1/rpc/list_feed_reactions` is refused (42501).

An installed app keeps the old build until the update prompt is accepted. That build shows the feed at `/` and Mode at `/mode`; both keep working against the new database.

## Release of the Home feed and the new look (prepared 2026-11-11, released by 2026-11-12)

Released. Read on 2026-11-12 17:00 +07: `db push --linked --dry-run` says the cloud is up to date at 0085, so 0078–0085 are applied (0082 music from a free catalog, answers to comments and hearts on them; 0083 sharing a post again; 0084 chart songs from Deezer; 0085 sharing a photo again), and the live `index.html` named the assets of the working tree's build of 2026-11-12 10:40; `/api/music/hot` and `/api/music/search` answered. Those eight migration files are frozen. The steps as they were prepared for 0078–0081:

1. `npx supabase@2.119.0 db push --linked --dry-run` should list 0077 (if plan 5 was not released yet), 0078, 0079, 0080, 0081 and nothing else; then `npx supabase@2.119.0 db push --linked`.
   - 0078 closes habits and notes to the API (functions revoked, tables revoked, the notes trigger dropped, no new repeating task). Their rows stay and are still in "Tải dữ liệu của bạn".
   - 0079 the Home feed: tables, the private `feed` bucket and its three storage rules, the functions, `feed_reaction` off for push until asked for, the media sweep covering the bucket, `export_my_feed`.
   - 0080 eleven indexes on foreign keys a screen or a cascade uses, and drops the duplicate `moment_post_days_recent`.
   - 0081 the "… vừa bật mode" alert leads to `/mode`; alerts already in inboxes follow.
2. `npx supabase@2.119.0 functions deploy process-reminders send-test-push --use-api`: the push texts know "… thả cảm xúc vào bài viết của bạn" and "… bình luận bài viết của bạn" in English.
3. `npm run deploy` (builds and uploads the site). Deploy the database first: this build calls `list_feed` on its first screen.
4. Read-only checks: `migration list --linked` ends at 0081; the live `index.html` names the same assets as `dist/index.html`; `/`, `/mode`, `/meditate` answer 200; an anonymous call to `/rest/v1/rpc/list_feed` is refused (42501); `storage.buckets` has `feed`, private.

An installed app keeps the old build until the update prompt is accepted. Until then its Habits and Notes screens get a refusal from the server; its Mode screen still works.

Dropping the habits and notes tables for good is a separate step, for when no installed app runs a build older than this one: `drop table public.note_shares, public.personal_notes, public.routine_completions;` and the functions 0078 revoked, plus the `notes`/`routine_completions` keys of `export_my_data`.

## Release of plan 5 (prepared 2026-11-08)

1. `npx supabase db push --linked --dry-run` shows only `0077_meditation_halo.sql`; then `npx supabase db push --linked`.
2. `npm run deploy` (Node 22). No Edge Function changes.
3. Read-only checks: `/meditate` 200, live assets = `dist/`, anonymous `suggest_dharma_names` refused (42501).

The Hội thao role switch (`591cd58`, migration 0076) and the tournament reset were run by the owner on 2026-11-08 around 00:30.

## Releases of 2026-11-07

- Plan 3 (about 15:30): migrations 0069–0074, `process-reminders` and `send-test-push`, site `7888c6fe`.
- Plan 4 (about 23:50): migration 0075, the same two functions, site `ae0f607a-26f0-411b-bf95-e53833153a72`. Checked: live assets = `dist/`, `/tournaments` 200, anonymous structure read refused.

## Release of plan 3 (prepared 2026-11-07)

Cloud read on 2026-11-07 14:20 +07: migrations 0001–0068 applied, 0069–0074 pending; functions `delete-account` v3, `calendar-feed` v3, `process-reminders` v3, `send-test-push` v2. In this order, with Node 22 on the PATH (`export PATH=~/.local/share/pi-node/node-v22.23.3-linux-x64/bin:$PATH`):

1. `npx supabase@2.119.0 db push --linked` — applies 0069 tournaments, 0070 coin game (admin by grant), 0071 map retired, 0072 meditation, 0073 relationships v2, 0074 faster reads. 0071 stops every running location share; 0073 ends relationships kept between people who are no longer friends and drops the unused 0060 map.
2. `npx supabase@2.119.0 functions deploy process-reminders send-test-push --use-api` — the push texts know "Đang thiền", the hall of fame and the coin notifications in English.
3. `npm run deploy` — builds with the linked project's key and uploads the site.
4. Read-only checks: `migration list --linked` ends at 0074; the live `index.html` names the same assets as `dist/index.html`; `/`, `/meditate`, `/crypto` answer 200; an anonymous call to `/rest/v1/rpc/list_meditation_board` is refused.

## Latest update (checked 2026-10-24)

- The CryptoTrust workspace switch is clearer in the authenticated app: the desktop header shows “CryptoTrust · Admin” and “Topic 09 workspace”; the compact mobile header shows “Admin Crypto”. The desktop sidebar and account menu retain their labeled entry.
- Production build and the focused workspace-switch browser checks passed. Worker version `bfa24e47-0777-4596-8e68-9470b5997a31` is live at `https://9try.gnouht.space/`.
- Live HTML and JavaScript serve the new switch label, `/crypto` returns HTTP 200, and the unauthenticated CryptoTrust datasets API remains HTTP 401.

## Latest update (checked 2026-10-23)

- The 2026-10-23 CryptoTrust workspace follow-up is live at `https://9try.gnouht.space/`, Cloudflare Worker version `19acfcd6-3276-443b-9305-7d6ff47ecc09`.
- Supabase migration `0068_crypto_admin_feature_realtime.sql` is applied. It sends a private `features` event after admin-role changes and refreshes existing CryptoTrust admin sessions once when installed.
- The `tk1ll3r` profile has an active `crypto_admin` role with `*` scope; a production query confirmed that `my_features()` includes `crypto_admin` and that the role-change event trigger is installed.
- The switch is available in the desktop sidebar and header, and in the account menu under “Admin workspace”. Unauthenticated `/crypto/api/siem/datasets` remains HTTP 401.

## Status at previous release (checked 2026-10-22)

- The frontend is deployed at `https://9try.gnouht.space/`, Cloudflare Worker version `a76fabdf-d9c3-407b-a13f-b6bf97e16fe8`. The home page, `/api/public-request-count`, and `/me/relationships` returned HTTP 200 after deploy. The Worker binds the request-count Durable Object and static assets.
- Supabase migrations 0001–0063 are applied in both the linked production and local databases; no migration is pending. No schema push was needed for this release.
- The `process-reminders` and `send-test-push` Edge Functions were redeployed with the updated shared notification text.
- Production TypeScript/Vite build and dry-run passed. `npm test` passed 270/270; the embedded database suite passed all 35 files. Relationship/feedback Playwright flows passed 6/6, mobile UI audit passed, including the near-bottom scroll check, and the registered-screen touch/overflow audit passed.
- The full 113-test Playwright run passed 92 tests and failed 21 in a mix of legacy sign-in/navigation expectations and unrelated map, profile, schedule, and expense flows. The real local Supabase SQL run passed all relationship-specific files; 11 other files had Realtime assertions return no persisted broadcast rows. These suite failures remain to be investigated separately.
- The build still warns that `MapCanvas` is about 1.05 MB (285 KB gzip). This is a known bundle-size issue.

### Previous production observations (checked 2026-10-12)

- The frontend versions `0f6a110b-97eb-4ef8-8301-89fe3461d8bc` and `a40de03e-080c-4eaa-b507-3e5115a3fc34` were active during earlier checks. The older TypeScript/Vite build, location assets, 9 map Playwright checks, and the location-sharing-across-screens check passed with mocked GPS/backend data.
- Migration 0054 fixes the state-table alias in 0053 that caused location sharing to fail during trigger updates. Migration 0055 makes nearby alerts automatic for reciprocal active shares, with optional per-user radius and repeat customizations. Migration 0049 records daily moment posts; migration 0051 initially set streak badges at four consecutive local posting days, and migration 0052 lowers the threshold to three. Production `get_public_site_metrics()` returned 28 registered users and 286 landing-page openings at 06:15 UTC.
- Nearby alerts are automatic; neither friend needs to enable an alert toggle. Defaults are 500 m and a 30-minute repeat interval. Both positions must have updated within 2 minutes and have GPS accuracy at or below 200 m; approximate positions can qualify, with both accuracy values added to the measured distance to reduce false alerts. Optional radius and repeat customizations remain in the map settings. The push worker was `process-reminders` v6; its VAPID pair, worker secret, and database vault entries were verified during that release.
- New location shares default to continuous until the user stops them. The GPS watcher stays with the signed-in session while navigating to other app screens, and the global banner can stop it. The browser may suspend GPS when its tab is hidden or the screen is locked; the web app cannot guarantee background updates on iOS or Android.
- `delete-account` v5, `calendar-feed` v3, `process-reminders` v6, and `send-test-push` v6 were active at the 06:22 UTC function check.
- `/api/public-request-count` returned 22,560 at 06:22 UTC. Its historical host-specific baseline is Cloudflare's sampled 22,521 requests through 05:22 UTC; the estimate's 95% confidence interval is 22,110–22,931. The count includes app-host assets and automated traffic. Cloudflare's 23,170 requests and 347 unique visitors are separate seven-day zone-wide metrics, so they do not match this first-deploy app-host counter or registered-user count.
- The landing-page opening baseline is a Cloudflare RUM estimate through 04:57 UTC. Openings between that snapshot and release are not included; the page records new openings after release and refreshes visible totals once a minute.
- The seven-day Cloudflare edge baseline is collected; the Supabase baseline and staging load run remain pending. See [`performance-plan.md`](performance-plan.md) before choosing a load target or changing capacity.

For a future release, with the Supabase CLI linked and Node 22 on the PATH, apply pending migrations before deploying the frontend. Deploy any changed Edge Functions, then run `npm run deploy` to fetch the linked project's publishable key in memory, build, and upload the app. `npm run deploy -- --dry-run` verifies the production build and Worker configuration without publishing. Confirm the migration list is current, inspect active function versions, and check the public page plus `/api/public-request-count`.

## Quick path: the web app at 9try.gnouht.space

The web app is static files on Cloudflare (`wrangler.jsonc`, Workers static assets). The backend stays the Supabase project named in `.env.local`.

```bash
npx wrangler@4 login      # once, opens the browser
npm run deploy            # typecheck, build for the linked Supabase project, upload, bind 9try.gnouht.space
```

`wrangler deploy` creates the DNS record and certificate for `9try.gnouht.space` only. It does not touch `mcp.gnouht.space`, its tunnel or its Access policy.

Historical setup checks from the first deployment (2026-10-08); recheck account settings before a future release:

1. Supabase dashboard, Authentication → URL Configuration: add `https://9try.gnouht.space/**` to the redirect URLs, and set the Site URL to `https://9try.gnouht.space` (no `/**`: the pattern belongs in the redirect list only). The 2026-10-08 check found the redirect entry and a Site URL ending in `/**`; verify the current value before testing sign-in.
2. The database must have every migration in `supabase/migrations/`. The 2026-10-12 release applied migrations through 0051; see the current status above for the last verification.
3. Sign-in by code inside an installed app needs the email template of section 1.

Checked before the first deploy: the production build passes the 32 browser tests in preview mode, contains no server secret and no demo route, and `wrangler deploy --dry-run` accepts the configuration.

First deploy: 2026-10-08, from commit `ccfe3b8` on the local branch `refactor/foundation`, Cloudflare version `ca7d292b`. Checked on the live site: status 200 with the security headers, deep links answered with the app, hashed assets cached as immutable, the sign-in screen renders, the service worker activates and the shell then opens offline. Not checked: an actual sign-in (it sends an email), and anything behind sign-in.

Earlier live-site checks (superseded by the status above):

- Since 2026-10-08 the database has all 29 migrations; the owner ran `db push` and `npm run deploy`. On the morning of 2026-10-08 the site was the version of commit `2873a45`: it exchanges the token of the sign-in email's button and has the Google button.
- No Edge Function is deployed. Until they are: deleting an account fails and a calendar feed address answers "not found". To a browser a missing function looks like a lost connection (its preflight request is answered 404, checked on the live project on 2026-10-08), so the app says it could not call the server and that the feature may not be turned on there. `npx supabase@2.119.0 functions deploy calendar-feed delete-account --use-api` covers both; they need no secret of their own. `process-reminders` is only needed for push, and also needs `CRON_SECRET`, the VAPID keys and a scheduler (section 3).
- Migration 0030 is applied (read with `migration list --linked` on 2026-10-08, 15:10). Before it was, "Nhắc việc" stores a reminder that never arrives. With it, the database puts a due reminder into the inbox every minute, without the worker. It relies on pg_cron, which migration 0015 tries to enable; if the push prints "pg_cron is unavailable", turn the extension on under Database → Extensions and run `select cron.schedule('deliver-due-reminders', '* * * * *', 'select private.deliver_due_reminders()');` in the SQL editor.
- On 2026-10-08, 15:10, the live site served a build with the language switch, so the calendar, the account menu, the settings screen, the statistics screen and English are deployed. The work of the app development plan (section below) is not.
- Cloudflare adds its Web Analytics script (`static.cloudflareinsights.com`) to the pages. It is a zone setting, not part of the app; turn it off in the Cloudflare dashboard under Web Analytics if it is not wanted.
- A request for a file that does not exist under `/assets/` is answered with the app's HTML and status 200, as every unknown path is.
- Push notifications are off: `VITE_WEB_PUSH_VAPID_PUBLIC_KEY` is empty.

## Putting the work of the app development plan on the cloud

Written on 2026-10-08 and brought up to date on 2026-10-09. The commands are for the owner to run, with Node 22 on the PATH. Each step works without the later ones.

On 2026-10-09 the owner ran steps 1 and 3: read at 09:07 that day, the cloud database was at migration 0037 and the four functions were active. Step 2 had not reached the site by 09:10 (its newest deployment was still the one of 2026-10-08), and step 4 had not been run: the project had no push key and the vault no entry for the worker. Migration 0038 was written after that and waits for another `db push`.

### 1. The database

```bash
npx supabase@2.119.0 db push --linked     # applies what is not there yet; on 2026-10-09 that is 0038
```

After the push, read-only: `npx supabase@2.119.0 migration list --linked` shows no pending migration. If the push printed "pg_net is unavailable", turn the extension on under Database → Extensions; push then still needs step 4.

### 2. The web app

```bash
npm run deploy
```

The app works on a database without the new migrations (it says a feature is not there yet), so the order of steps 1 and 2 does not matter. Step 4 ends with this same command, so whoever runs step 4 can skip this one.

### 3. The functions

```bash
npx supabase@2.119.0 functions deploy delete-account calendar-feed process-reminders send-test-push --use-api
```

`delete-account` and `calendar-feed` need no secret of their own. `delete-account` now answers a browser's preflight request; before, a deployed copy would still have failed from the web app.

### 4. Push notifications

Push needs a key pair that browsers and the server share (VAPID), a secret between the database and the worker, and the worker's address where the database can read it. One command makes and places all of them, deploys the two functions that send pushes, checks that everything agrees, and deploys the web app, which has the public key built in:

```bash
npm run push:setup
```

It needs step 1 done, the Supabase CLI linked to the project, and `.env.local` with the app's settings. It deploys `process-reminders` and `send-test-push` itself, from this folder, so these two are the current version and start with the new secrets. It prints each thing it does and no secret: the private key and the worker's secret go from the command to Supabase and are kept nowhere else, not in a file of this repository and not in the terminal's history. Only the public key is written down, as `VITE_WEB_PUSH_VAPID_PUBLIC_KEY` in `.env.local`.

Running it again is safe. It keeps the key pair, replaces the worker's secret on both sides, checks and deploys again. When something does not answer it stops and says why:

| It says | What to do |
|---|---|
| "supabase … failed", with what the CLI printed | Usually the CLI's sign-in or the link to the project: `npx supabase@2.119.0 login`, `npx supabase@2.119.0 link` |
| The worker answered 401, 503 or 404, after a minute of asking | Run it again. If it stays: the function's logs in the Supabase dashboard |
| The database's own call to the worker failed or left no trace | Turn `pg_net` on under Database → Extensions, then run it again |
| The web app was not deployed | Fix what the deploy printed (for a sign-in problem: `npx wrangler@4 login`), then `npm run deploy` |
| The project already has a push key pair, but `.env.local` does not hold its public half | Put the public key back into `.env.local`. If it is lost: `npm run push:setup -- --new-keys` |

`--new-keys` replaces the key pair. A device that was signed up under the old pair signs itself up again the next time its app is opened with the new build; until then it gets no push.

Then, in the app, on each device: Cài đặt → Thông báo đẩy → "Bật thông báo đẩy", and "Gửi thông báo thử". The list of devices shows what each device's push service answered.

On iPhone and iPad a web app gets push only after it was added to the Home Screen, and only asks for permission in direct answer to a tap. The settings screen says so on such a device.

What the command does, for doing it by hand or for looking at one part:

```bash
npx web-push generate-vapid-keys          # a public and a private key; keep the private one out of every file of this repository
openssl rand -hex 32                      # the worker's secret
npx supabase@2.119.0 secrets set CRON_SECRET=<secret> WEB_PUSH_VAPID_PUBLIC_KEY=<public key> WEB_PUSH_VAPID_PRIVATE_KEY=<private key> WEB_PUSH_CONTACT=mailto:admin@gnouht.space
```

Then the two functions are deployed again (step 3), the public key goes into `.env.local` as `VITE_WEB_PUSH_VAPID_PUBLIC_KEY=<public key>`, and `npm run deploy` follows. The database learns where the worker is in the Supabase dashboard's SQL editor; the values are stored encrypted:

```sql
select vault.create_secret('https://<project ref>.supabase.co/functions/v1/process-reminders', 'push_worker_url');
select vault.create_secret('<the same secret>', 'push_worker_secret');

select private.kick_push_worker();
select status_code, content from net._http_response order by created desc limit 1;   -- a few seconds later: 200 and {"ok":true,…}
```

A 401 means the two secrets differ. A 503 with "push not configured" means the function does not have the three `WEB_PUSH_*` secrets.

#### Checking push without a phone

```bash
DENO=/path/to/deno npm run test:push:local
```

This sends real pushes on one machine and never reaches the cloud project. It builds the app for the local Supabase stack, runs the two functions on Deno, signs a browser up with a real push service, and follows a friend request and chat messages from the database through the worker to a notification the service worker shows. It also checks the language of a push, the private preview, quiet hours, a kind that is turned off, an address the browser gave up, a replaced key pair, and a tap on a notification. The push service of the test browser is not always reliable: when it does not deliver the first push at all, the command says "NOT CHECKED" and ends with code 2, which says nothing about the app; a line that starts with "skip" is a step that depended on that service's own timing. It needs the local stack with every migration applied, Deno 2, and a way out to the internet. It says nothing about a phone: an installed iPhone app and Android have their own push services and their own rules.

### 5. The expense ledger

Migration 0036 gives the capability `couple_expenses` to the account whose username is `tk1ll3r` when it runs, and prints one of two notices during `db push`:

- `couple_expenses was granted to user <id> (username tk1ll3r, signs in as <address>).` Check that the address is yours. If it is not, take the grant back with the statement below.
- `No account has the username tk1ll3r…` Nothing was granted. Set the username in the app's profile first, or grant by id.

In the Supabase dashboard's SQL editor:

```sql
select id, username from public.profiles where lower(username) = 'tk1ll3r';       -- the account's id
select private.grant_feature('<user id>', 'couple_expenses');                     -- give
select private.revoke_feature('<user id>', 'couple_expenses');                    -- take back; the entries stay
select user_id, feature, granted_at, revoked_at from public.feature_grants;        -- who has what
```

The grant belongs to the user id. Renaming the account does not lose it, and someone who takes the name `tk1ll3r` later does not get it. An account that has the app open sees "Chi tiêu" in the Menu a few minutes after a grant, or at once after a reload.

## Putting the work of feature plan 2 on the cloud

Written on 2026-10-09. The plan is [feature-plan-2.md](feature-plan-2.md); it adds migrations 0039 to 0044, two Storage buckets, a second job in the push worker and two map styles. The commands are for the owner to run, with Node 22 on the PATH, in this order. Read at 22:33 that day with `db push --linked --dry-run`: the cloud database was at 0038, and 0039 to 0044 were the ones a push would apply. The owner ran the three commands in the night of 2026-10-10; read at 02:40, the database was up to date and the site was the new build. From then on a correction to 0039 to 0044 is a new migration.

The order matters. The new build sends messages through `post_message` and opens the ledger through `list_expense_books`, which exist from 0041 and 0043: a site deployed before the database push cannot send a chat message or open the ledger.

```bash
npx supabase@2.119.0 db push --linked          # 0038 if it is still waiting, then 0039 to 0044
npm run push:setup                             # push keys and secrets, the worker's address, process-reminders and send-test-push, then the web app
npx supabase@2.119.0 functions deploy delete-account --use-api
```

Where push is already set up, `npm run push:setup` can be run again (it keeps the key pair), or replaced by `npx supabase@2.119.0 functions deploy process-reminders delete-account --use-api` and `npm run deploy`.

What each part needs:

| Part | Needs |
|---|---|
| The .ics import, the landing page, the map's look | `npm run deploy` only. The import falls back to nothing: on a database without 0039 it says the feature is not there yet |
| Photos on Mode | 0040, which makes the bucket `moments` and the job `moments-expire`. Without the worker deployed and called by the database (`npm run push:setup`), expired photos stop being readable all the same, and their files stay in the bucket until the worker runs |
| Chat: replies, reactions, edits, unsend, seen, typing, mute, search | 0041 |
| Chat: photos and cards | 0042, which makes the bucket `chat` |
| Shared expense books | 0043 and 0044. Books that exist get their owner as their first member |
| Deleting an account that has photos | `delete-account` deployed again |

After the push, read-only: `npx supabase@2.119.0 migration list --linked` shows no pending migration, and the dashboard lists the buckets `moments` and `chat` under Storage, both private.

`.env.local` must not set `VITE_MAP_STYLE_URL`, or the build draws the map with that one style in both looks. The line was taken out of this machine's `.env.local` on 2026-10-09.

What only a phone can show, and was not checked: the camera opening from "Đăng ảnh" inside the installed app on an iPhone and on Android, a push for a new photo, dragging the sheet on the map with a finger, and the card a chat app draws for the site's address.

## Sign-in email (SMTP)

`gnouht.space` receives mail through Cloudflare Email Routing (its MX records point to `route*.mx.cloudflare.net`). That service forwards mail; it has no SMTP for sending. Supabase's built-in mailer is for testing only and allows a few messages an hour. Sign-in emails need a sending service that is allowed to send as `@gnouht.space`. Two fit:

| | Resend | Cloudflare Email Service |
|---|---|---|
| Cost | Free plan: 3,000 emails a month, 100 a day | Needs the Workers Paid plan; 3,000 a month included, then $0.35 per 1,000. In beta |
| SMTP host and port | `smtp.resend.com`, 465 | `smtp.mx.cloudflare.net`, 465 (implicit TLS) |
| Username | `resend` | `api_token` |
| Password | a Resend API key | a Cloudflare API token with "Email Sending: Edit" |
| DNS | Resend lists the records (DKIM, SPF and MX on a `send` subdomain); it can add them to Cloudflare for you | Added when the domain is onboarded for Email Sending |

Steps, the same for both:

1. In the sending service, add the domain `gnouht.space` and wait until it shows as verified. The records for sending live next to the Email Routing records; receiving keeps working. Do not change the records of `mcp.gnouht.space`.
2. Supabase dashboard → Authentication → Emails → SMTP Settings: turn on custom SMTP and enter the host, port, username and password above. Sender email `no-reply@gnouht.space`, sender name `Gnouht Together`. The password is a secret: type it into the dashboard, never into a file of this repository. Resend can also fill these fields itself through its Supabase integration.
3. Authentication → Emails → Templates, for both "Magic Link" and "Confirm signup": subject `Mã đăng nhập Gnouht Together`, body from `supabase/templates/magic_link.html`. The code in that template is what lets an installed app sign in. The button links to the app itself (`<redirect address>?token_hash=…`), not to `supabase.co`, so the mail's links match the sender's domain; the app exchanges the token in `src/kernel/auth.tsx`. Deploy the app before pasting the template, and keep Site URL = `https://9try.gnouht.space` with `https://9try.gnouht.space/**` in Redirect URLs.
4. Authentication → Rate Limits: raise "emails per hour" from the default to what a class needs, for example 100.
5. Add a DMARC record so mailboxes trust the domain: TXT `_dmarc.gnouht.space` = `v=DMARC1; p=none; rua=mailto:<an address you read>`.
6. Sign in once from `https://9try.gnouht.space` with an address outside your own accounts, and check that the mail arrives, is not in Spam, shows the 6-digit code, and that the link returns to `9try.gnouht.space`.

## Sign-in with Google

The sign-in screen shows "Tiếp tục với Google" only while the Supabase project has the Google provider turned on. It reads the project's public settings (`/auth/v1/settings`) each time the screen opens, so the button appears by itself once the steps below are done, with no new build, and goes away if the provider is turned off. With the provider off, the server answers a request for Google with a bare JSON error ("provider is not enabled"); that is why the button is not shown then.

Supabase links sign-ins that share a verified email address to one account, so someone who signed in by email before and now uses Google with the same address should get the same account (documented behaviour, not tested on this project). Google gives the name, the email address and the picture address. The name is offered in the profile form and saved only when the form is.

Steps, all in dashboards:

1. Supabase dashboard → Authentication → Sign In / Providers → Google: copy the "Callback URL (for OAuth)". It ends in `/auth/v1/callback`.
2. Google Cloud console → new project → Google Auth Platform (the OAuth consent screen): app name `Gnouht Together`, audience "External". Under Branding → Authorized domains add `gnouht.space` and the host of the callback URL (`<project ref>.supabase.co`). Leave the logo empty: a logo starts Google's brand review.
3. Audience → "Publish app". While the app is in "Testing", only the listed test users can sign in. The scopes in use (`openid`, `email`, `profile`) need no review.
4. Clients → Create client → "Web application". Authorized JavaScript origins: `https://9try.gnouht.space`. Authorized redirect URIs: the callback URL from step 1. Keep the client ID and the client secret.
5. Back in Supabase, on the Google provider: turn it on, paste the client ID and the client secret, save. The secret goes into the dashboard only, never into a file of this repository.
6. Open `https://9try.gnouht.space` signed out: the Google button is there. Sign in with it and check that the app opens on the page that was asked for.

### Which domain Google's screen names

Google's screen says "continue to" followed by the domain it will return to. Through Supabase that is the project's address, `<project ref>.supabase.co`. Three ways change it:

| Way | Cost | What Google shows |
|---|---|---|
| Google returns straight to the app (`VITE_GOOGLE_CLIENT_ID`) | Free, built in | The app's own domain |
| Supabase custom domain, for example `auth.gnouht.space` | A paid Supabase plan plus the add-on, about $35 a month for one project | That subdomain |
| Google brand verification | Free, takes days | The app's name and logo. People report that Google refused it, or that the Supabase address stayed after approval, so do not count on it |

The first way is what the app does when the build knows the client ID (`src/kernel/google.ts`):

1. The app sends the browser to Google with `response_type=id_token`, the app's own origin as `redirect_uri`, and the SHA-256 hash of a random nonce. The nonce itself stays in this browser's storage.
2. Google returns to the app with an ID token in the address fragment. The app takes it out of the address and hands it to Supabase with the nonce (`signInWithIdToken`).
3. Supabase checks Google's signature, that the token was made for the project's client ID, and that the nonce matches the hash inside the token. A token that this browser did not ask for has no nonce here and is not sent on.

To turn it on:

1. Google Cloud console → Clients → the web client → Authorized redirect URIs: add `https://9try.gnouht.space`, exactly, with no slash at the end. For local work add `http://127.0.0.1:5173` too. Google can take some minutes to apply it.
2. `.env.local`: `VITE_GOOGLE_CLIENT_ID=<the client ID>`. It is public, and it must be the client ID entered on Supabase's Google provider. The line is there since 2026-10-08, read from the address the project itself sends people to.
3. `npm run deploy`.

Deploying before step 1 breaks the Google button: Google answers `redirect_uri_mismatch` on its own page. Without the line in `.env.local`, or in a browser that cannot keep the nonce, the button goes through Supabase's address as before. After sign-in the app opens the page that was asked for from the tab's own memory, because the address Google returns to is fixed.

Not verified: a real round trip through Google the direct way, the text Google shows for it, and sign-in from an installed app on iOS and Android. The way through Supabase's address reached Google's account chooser for the owner on 2026-10-08. The browser tests cover both ways against stand-ins for Google and for Supabase.

The sections below are the full checklist for a production launch.

## 1. Supabase project

Create the production Supabase project in the preferred region.

Apply all SQL migrations in `supabase/migrations/` **in filename order**.

Configure Auth:
- Site URL: `https://9try.gnouht.space`
- Development redirect(s): only the local origins actually used.
- Email template "Magic Link": include the 6-digit code `{{ .Token }}` next to the link, as in `supabase/templates/magic_link.html`. An installed app on iOS cannot finish sign-in from the link alone.

Realtime: the app listens on private channels named `user:<id>`. Migration 0017 adds the policy on `realtime.messages`; check in the project's Realtime settings that private channels are allowed.

The cloud project is at migration 0012. Migrations 0013–0029 are tested on an embedded Postgres only. Run `npx supabase test db supabase/tests/database` on a real local or staging stack before applying them. 0015 deletes availability shares between people who are no longer friends.

Frontend-safe environment values:

```
VITE_SUPABASE_URL=https://<project>.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=<publishable key>
VITE_APP_ORIGIN=https://9try.gnouht.space
VITE_WEB_PUSH_VAPID_PUBLIC_KEY=<public VAPID key>
```

`VITE_MAP_STYLE_URL` is optional. Left out, the map uses the app's own two styles, one for each look. Set, that one style is used for both.

Never put the Supabase service-role key or VAPID private key in a `VITE_*` variable.

## 2. Edge Functions

Deploy:
- `process-reminders`
- `delete-account`
- `calendar-feed`

`supabase/config.toml` turns the platform's JWT check off for `process-reminders` and `calendar-feed`. Neither is called with a user's token: the first compares `CRON_SECRET`, the second looks up the token in the address. `calendar-feed` is active in production; fetch a feed address with `curl` and subscribe to it from a calendar app when checking calendar-feed behavior.

Set server-only secrets:

```
SUPABASE_SERVICE_ROLE_KEY=<service-role key>
CRON_SECRET=<strong random value>
WEB_PUSH_VAPID_PUBLIC_KEY=<public VAPID key>
WEB_PUSH_VAPID_PRIVATE_KEY=<private VAPID key>
WEB_PUSH_CONTACT=mailto:<valid operational contact>
```

Use the Supabase-provided URL/anon configuration expected by Edge Functions for authenticated user calls.

## 3. Reminder scheduler

Since migration 0030 a personal reminder reaches the inbox without this worker: the database delivers it through pg_cron. The worker is what sends Web Push, for reminders and for every other notification.

Invoke `process-reminders` from a server-side scheduler such as Supabase cron/pg_cron or an authenticated Cloudflare Cron trigger.

Send:

```
Authorization: Bearer <CRON_SECRET>
```

The worker:
- recovers abandoned jobs,
- limits retry attempts,
- uses a dedupe key for in-app notifications,
- creates the in-app notification first,
- treats Web Push as best-effort,
- removes expired push subscriptions.

No open browser tab is required.

## 4. Frontend deployment

Build:

```bash
npm install
npm run typecheck
npm test
npm run build
```

Publish `dist/` to Cloudflare Pages or Cloudflare Workers static assets.

The PWA caches static shell assets only. Do not add blanket runtime caching for Supabase API responses or live-location data.

## 5. Cloudflare DNS and custom domain

Bind the frontend to:

```
gnouht.space
```

Optional:

```
www.gnouht.space
```

Do **not** alter:
- `mcp.gnouht.space` DNS,
- its tunnel route,
- its Cloudflare Access policy,
- any credentials used by that service.

The hosted frontend + Supabase backend remain online while a personal development computer is powered off.

## 6. Web Push verification

Test on real devices before production launch.

Important:
- permission must be initiated by a user action,
- push is not guaranteed or instantaneous,
- some platforms require the PWA to be installed before Web Push works,
- quiet hours and per-category preferences are enforced server-side.

Always rely on the in-app notification center as the durable source of truth.

## 7. Map provider

MapLibre is the renderer. The two styles are files of the app, `public/map/light.json` and `public/map/dark.json`, built by `npm run build:map` from OpenFreeMap's Positron style and the app's color tokens. The tiles, fonts and sprites they name are OpenFreeMap's public ones.

Keep attribution visible and review the selected map provider's current terms, quota and SLA before launch. If production requires a guaranteed SLA, replace the style/tile endpoint or self-host without changing location-domain rules.

## 8. Production acceptance checks

Before DNS cutover:

1. Apply migrations to a clean staging project.
2. Create at least two test users.
3. Verify friendship/blocking and profile privacy.
4. Verify group ownership transfer and invitation expiry.
5. Verify concurrent meetup RSVP cannot exceed capacity.
6. Verify free/busy does not expose title/description/location.
7. Verify recurring event behavior around timezone/DST boundaries.
8. Verify location stop removes the latest stored coordinate.
9. Verify reminder worker creates one in-app record on retry.
10. Verify account deletion requires group ownership transfer when necessary.
11. Verify PWA installation and offline shell behavior.
12. Verify sign-in with the emailed code inside an installed app on iOS and Android.
13. Verify with two signed-in browsers that a chat message, a friend request and a location update arrive without reloading.
14. Verify that a revoked calendar feed address answers "not found".
15. Run the GitHub Actions CI workflow successfully.

## 9. Backups and monitoring

Enable backup/PITR appropriate to the Supabase plan and rehearse restore using `docs/backup-restore.md`.

Monitor:
- database/storage growth,
- Edge Function errors,
- reminder retry/failure counts,
- push subscription churn,
- abnormal location write volume.
