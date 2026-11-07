# Plan 4 — Hội thao 2.0: one screen per content with a bracket, admin-run matches with live scores, final bets, a coin leaderboard, coin transfers, a real admin dashboard

## Context

Plan 3 is live (checked 2026-11-07 15:35: cloud at 0074, site = build `7888c6fe`, anonymous board reads refused). The owner now asks (2026-11-07) to rework Hội thao because it is hard to follow and to bet:
- each content (nội dung) in its own section with a bracket diagram that is easy to follow; betting leaner and nicer, per match;
- every match is opened by the admin (betting only after that); the admin updates the score live so residents see who wins; a placed bet cannot be changed;
- a coin leaderboard of every member on the Hội thao dashboard; members can send coins and ask others for coins (owner chose: both);
- the admin manages each account's coins, the contents and the athletes — the data for tomorrow is already in the app, so editing what exists (no bracket generator);
- tomorrow (2026-11-08) only Đơn nam, Đơn nữ, Đôi nam nữ are played; the other contents show "Sắp diễn ra";
- smooth UI/UX and system; build everything, then deploy once (owner's choice).

Today the brackets are hard-coded in `src/modules/tournaments/domain/brackets.ts`; results/votes/bets live in 0069/0070 (now on the cloud, frozen). A market opens itself on the first bet, and a bet can be changed or withdrawn — both go against the new rules. The PDF schedules in `Hội thao/` have no times or courts; the Đơn nam sheet marks Nguyễn Như Thuật (match 18) as withdrawn.

## Database — migration `0075_tournaments_v2.sql`

**Structure moves to the database** (seeded from `brackets.ts` by a one-off script whose output is pasted into the migration; `brackets.ts` is then deleted):
- `tournament_categories(id text pk, name, sport, format_note, status coming_soon|scheduled|live|finished|hidden, play_date date, sort_order, pools jsonb, updated_at)`. Seed: `bd-ms`, `bd-ws`, `bd-xd` = `scheduled`, 2026-11-08; `bd-md`, `bd-wd`, `tt-men`, `tt-women` = `coming_soon`.
- `tournament_matches(match_id text pk = category||'-'||number, category_id fk cascade, number, round, round_order, pool, side_a jsonb, side_b jsonb (the existing `Entrant` shape: player / winner / loser / pool place), scheduled_at, court, state scheduled|live|finished, live_score text ≤ 40)`.
- `private.valid_tournament_match_id` becomes a shape check (`^[a-z][a-z0-9-]{1,24}-[0-9]{1,3}$`) so admin-renamed/new contents fit; RPCs check existence in `tournament_matches`.
- A trigger on `tournament_match_results` keeps `tournament_matches.state/live_score` in step (result → `finished`; result cleared → back to `scheduled`).
- `get_tournament_structure()` → one jsonb of categories with pools and matches (read by every signed-in person; tables RPC-only).

**Match flow (admin only, `private.assert_tournament_admin`)**: `scheduled` → admin **opens betting** (`open_tournament_bet_market`, now the only way a market exists) → admin **starts the match** (`admin_start_tournament_match`: state `live`, market locked) → admin **updates the live score** as often as needed (`admin_set_tournament_live_score`) → admin **finishes** with the winner (existing `save_tournament_result`, which settles: 2× for winners when ≥ 6 bettors, refunds otherwise) or records a **W.O.** (score `W.O`). `cancel_tournament_bet_market` stays for postponed matches. Every change sends the private `tournaments` event (the page patches at once).

**Final bets**: `place_tournament_bet` is redefined: the market must exist and be `open`, the match `scheduled`, the stake ≥ 1 and ≤ wallet; a second bet on the same match is refused (`bet already placed`); no withdraw path. House reserve check kept.

**Coin leaderboard**: `list_tournament_coin_board()` → rank, user, name, avatar, balance, coins in open bets, is_me — every wallet holder (the caller's wallet is created on first read, 100 starter coins as today); blocked pairs hidden from each other.

**Transfers between members**: `tournament_coin_transfers(id, from_user, to_user, amount 1–10 000, kind gift|ask, status pending|done|declined|cancelled, note ≤ 80, created_at, decided_at)`; ledger reasons gain `transfer_in`, `transfer_out`, `adjust`.
- `send_tournament_coins(p_to, p_amount, p_note)` — immediate; both wallets locked in id order; balance must cover it.
- `ask_tournament_coins(p_from, p_amount, p_note)` → pending + inbox notification; `answer_tournament_coin_ask(p_id, p_accept)` by the asked person moves the coins; `cancel_tournament_coin_ask(p_id)` by the asker.
- `list_tournament_coin_transfers()` → my pending asks (in/out) and recent history. Limits: no self, no blocked pair, ≤ 20 asks a day, one pending ask per pair.

**Admin dashboard RPCs**: `admin_adjust_tournament_coins(p_user, p_delta, p_note)` (ledger `adjust`, never below 0); `admin_list_tournament_wallets()` (balance, open stakes, last activity, recent ledger); `admin_update_tournament_category(p_id, p_name, p_status, p_play_date, p_sort)`; `admin_add_tournament_category(p_id, p_name, p_sport)` (empty, `coming_soon`); `admin_delete_tournament_category(p_id)` (refunds its open markets first); `admin_rename_tournament_entrant(p_category, p_old, p_new)` (every match slot and pool of that content); `admin_set_tournament_match(p_match, p_scheduled_at, p_court, p_side_a_name, p_side_b_name)` (time, court, and the names of player slots).

Errors get short codes + Vietnamese text in `src/kernel/errors.ts`; new notifications (asks, gifts, answers) get English in `supabase/functions/_shared/notificationTexts.ts`.

## Screens — `src/modules/tournaments/`

Child routes under Hội thao: `/tournaments` (Trận đấu), `/tournaments/coins` (Bảng xu), `/tournaments/admin` (Quản trị, nav entry only for `app_admin`). Built with the plan-3 tokens and kernel parts (`Segmented`, `Chip`, glass sheets, `useFlip`, `NumberTicker`-style tabular numbers).

- **Hero**: my wallet, my rank on the coin board, "N trận đang đá" with a live dot.
- **Trận đấu**: a chip per content (Đơn nam · Đơn nữ · Đôi nam nữ first, with the date; "Sắp diễn ra" contents dimmed with a badge and no bracket). Inside a content, `Segmented` **Sơ đồ nhánh | Lịch đấu**:
  - `Bracket.tsx`: rounds as columns, match cards placed between their feeders, SVG connector lines, horizontal scroll with snap, the winner's line highlighted; pool tables above the knockout for table tennis (existing `poolStandings`).
  - Lịch đấu: matches by round (and time/court once the admin sets them), live ones first.
  - Match card states: chưa mở · đang mở cược (pool totals) · đang đá (live score, pulsing) · kết thúc (winner, score) · W.O.
- **Match sheet** (bottom sheet): both sides, live score, state; **bet**: two big side buttons, stake chips 10 · 20 · 50 · 100 · Tất cả + custom, one confirm "Cược 50 xu cho …" with "Không thể đổi sau khi đặt"; after betting, a locked "Bạn đã cược …" card; the free prediction vote stays as one row. **Admin controls** in the same sheet: Mở cược → Bắt đầu trận → tỉ số trực tiếp (input + Cập nhật) → Kết thúc (chọn bên thắng + tỉ số) / W.O. / Hủy cược.
- **Bảng xu**: podium + list (rank, avatar, name, balance, coins in play), my row pinned and highlighted, reorder with `useFlip`; on a row: Gửi xu / Xin xu (small sheet: amount chips + note); an inbox of asks to answer and my pending asks; recent transfers.
- **Quản trị**: tabs *Điều khiển trận* (today's matches with their next action), *Nội dung* (status, date, name, order, rename athlete, match time/court/slot names, add placeholder, delete with confirm), *Ví* (search a member, ± coins with a note, their ledger), *Yêu cầu nạp* (existing), *Quỹ*.
- Data: `get_tournament_structure` cached (invalidated by the realtime event), state/game/board/transfers queries as today; optimistic bet placement (`useAction` `settle: "mutation"`); the existing private `tournaments` channel invalidates on every event, so a live score shows within a second.

## Tests and checks

- pgTAP `tournaments_v2.test.sql`: seed (7 contents, 3 scheduled for 2026-11-08), bet refused before the admin opens, after the match starts, and a second time; live score and state admin-only; finish settles; coin board; send/ask/accept/decline/cancel, insufficient balance, blocked pair, daily limit; admin adjust (never below 0), rename athlete, delete content refunds; anonymous refused. Update `tournament_coin_game.test.sql` and `tournaments.test.sql` to the new rules (no auto-open, no withdraw).
- Unit: bracket layout (column/row placement, connectors), entrant resolution from DB rows.
- e2e `tournaments.spec.ts` rewritten: content chips + coming soon, bracket renders and scrolls at 390 px, bet once (second attempt locked), admin opens → starts → live score → finishes, coin board, send and ask coins; `ui-audit` routes add `/tournaments/coins`, `/tournaments/admin`.
- Then the usual: typecheck, `npm test`, `npm run test:db`, local stack `migration up --local` + `test:db:local`, `scripts/check-rpcs.mjs`, bundle budget, full Playwright `--workers=3`; screenshots of the three screens checked by eye.

## Deploy (once, at the end)

`supabase db push --linked --dry-run` (expect only 0075), then `db push --linked`; `functions deploy process-reminders send-test-push --use-api` (new texts); `npm run deploy`; read-only checks (`/tournaments` 200, live assets = `dist/`, anonymous `get_tournament_structure` refused). Record in `docs/deployment.md`, the progress log, and memory. Commits per step, author `Nguyễn Văn Thương`, no push.

## Out of scope

A bracket generator from a list of names; drag-and-drop bracket editing; real money (coins stay free play).
