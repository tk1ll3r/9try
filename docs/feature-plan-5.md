# Plan 5 — Thiền: one room screen with the Buddha's halo, the residents below, and the path to "Thích …"

## Context

The owner asks (2026-11-08): merge the shared room (Phòng chung, already in the app) with the meditation screen that shows the time sat. On top, the Buddha's halo; below, the residents of G who are meditating, or online but not meditating. The longer people meditate, the brighter the halo. At a milestone a person "enters the order" and gets a Dharma name "Thích …".

Owner's answers (2026-11-08):
- **Halo:** one shared halo only. It brightens with the total time of the people meditating in the room now.
- **Milestones:** several ranks. Quy y (Phật tử) at 1 h total; vào tu with a Dharma name "Thích …" (Sa di) at 10 h; a higher rank (Đại đức) at 100 h. Each rank has its own colour.
- **Dharma name:** the app suggests 3, the person picks 1, and it stays fixed. Names are unique and never those of well-known monks.
- **Online:** "đang mở app", from the existing presence feature. That means friends who chose to share their online status (the default is nobody).

Today the pieces are separate: `/meditate` (`MeditatePage`: start a sit, room links), `/meditate/room/:id` (`RoomPage`: lotus pond of the people sitting), `/meditate/session` (`SessionPage`: dark full-screen sit, lotus, clock). Rooms come from `list_meditation_room` (0072): people sitting in the shared room who are on the board or friends, or in a group room. Online status comes from `useFriendPresence()` (presence module) plus `useAcceptedFriends()` (friends module) for names and avatars.

State of the tree: the Hội thao role-switch work and migration `0076_admin_plays.sql` are built, tested, and **neither committed nor deployed** (the owner was given the commands). This plan therefore uses migration **0077**.

## Ranks (shared by the database and the screens)

Total counted time = sum of `meditation_days.seconds`.

| Level | From | Title | Colour (ring around the avatar, chip) |
|---|---|---|---|
| 0 | — | (no title) | none |
| 1 | 1 h | Phật tử (đã quy y) | lam, the grey-blue of the lay robe |
| 2 | 10 h | Sa di, gets "Thích …" | vàng nghệ (saffron) |
| 3 | 100 h | Đại đức | vàng kim (gold) with a soft glow |

On meditation screens a person with a Dharma name shows it as the main name, e.g. "Thích Tâm An", or "Đại đức Thích Tâm An" at level 3. Their usual name appears small underneath. Elsewhere in the app names do not change.

## Database — `0077_meditation_halo.sql`

- **`meditation_dharma_names`:** `user_id` (primary key, references profiles, delete cascade), `name` (unique, not null), `taken_at`. RLS is on, and the table is reachable only through RPCs.
- **Helpers:**
  - `private.meditation_total(user)` returns the sum of a person's counted seconds.
  - `private.meditation_level(seconds)` returns 0–3.
  - `private.dharma_parts()` returns two lists of Buddhist syllables:
    - first syllable: Tâm, Minh, Thiện, Tuệ, Pháp, Hạnh, Đức, Trí, Từ, Chân, Nhật, Thanh, Huệ, Giác, Diệu, Tịnh, Viên, Bảo, Phước, Quảng…
    - second syllable: An, Hòa, Nghiêm, Quang, Liên, Định, Thông, Hải, Không, Đạo, Nhẫn, Hiền, Lạc, Chiếu, Như, Duyên, Huy, Tâm…
  - `private.dharma_blocked` lists well-known monks whose names must never be given: Nhất Hạnh, Quảng Đức, Thanh Từ, Minh Tuệ, Trí Quang, Huyền Quang, Trí Tịnh, Thiện Hoa, Chân Quang, Pháp Hòa, Nhật Từ, Minh Châu, Thiện Siêu, Tịnh Khiết, Đôn Hậu, Giác Nhiên, Trí Thủ, and similar.
- **`suggest_dharma_names()`:** returns 3 random free names `Thích X Y` (X ≠ Y, not blocked, not taken). Only for a caller at level ≥ 2 without a name; otherwise it raises `not eligible` or `already named`. Calling it again gives new suggestions ("Gợi ý khác").
- **`take_dharma_name(p_name)`:** checks that the caller is at level ≥ 2 and has no name yet. The name must be built from the two lists and must not be blocked; a taken name raises `name taken`. It then inserts the name and sends `emit_meditation(me, null)`. The name is final.
- **Recreated read functions** (drop and create again, because the returned columns change; grants restored):
  - `list_meditation_room` and `list_meditation_board` gain `level smallint` and `dharma_name text`.
  - `get_meditation_profile` gains `level`, `dharma_name`, and `next_level_seconds` (time to the next rank).
  - `get_meditation_hall` gains `sangha`: the named members, highest rank first.
  - Visibility rules stay as they are (board opt-out, blocks, friends, groups).
- **`meditation_end`:** also returns `level_before`, `level_after`, and `needs_name` (level ≥ 2 and no name yet). It is redefined from 0072 with the same body plus these fields.
- **Errors** get short codes with Vietnamese text in `src/kernel/errors.ts` and English in `src/kernel/locales/en.ts`.

## Screens — `src/modules/meditation/`

### Domain (`domain/Meditation.ts`)
- `Level` and a `levels` table (threshold, title, colour token) with `levelOf(seconds)` and `toNextLevel(totalSeconds)`.
- `haloGlow(members, now, skew)`: sum the live seconds of the people sitting now (same formula as `RoomPage`'s `shown`), map them to 0.1–1 as `0.1 + 0.9·(1 − e^(−minutes/90))`. The result rises quickly at first and never jumps.
- `meditationName(member)`: the Dharma name with its rank title, or the usual name.
- `RoomMember`, `BoardRow`, `MeditationProfile` and `SitSummary` gain the new fields. The repository adds `suggestNames()` and `takeName(name)`.

### `Halo.tsx` (new)
- A respectful seated-Buddha silhouette in SVG: top-knot, long ears, lotus position, hands in dhyana mudra, golden gradient, sitting on a small lotus pedestal.
- Behind it a head halo (disc and ring), a body mandorla, and slow rays.
- CSS variables control it: `--glow` (0–1) sets brightness, size and ray opacity; `--breath` gives a gentle pulse while sitting.
- Motion uses only transform and opacity. It holds still under `prefers-reduced-motion` and `data-perf="lite"`.
- It has an accessible label, e.g. "Hào quang · 3 người đang thiền".

### `RoomView.tsx` (new): the merged screen
It is used by `/meditate` (shared room) and `/meditate/room/:id` (group rooms). `MeditatePage` and `RoomPage` become thin wrappers; `/meditate/room/chung` redirects to `/meditate`. From top to bottom:
1. **Header:** "Thiền", "Phòng chung · N người đang thiền", the board and hall buttons, and room chips (Phòng chung, my groups).
2. **Halo scene** (dark `sit-screen` card): the halo at the room's `haloGlow`, with a line such as "Cả phòng đã thiền 1 giờ 12 phút".
3. **Sit panel** in the same card:
   - Idle: my rank chip and Dharma name (if any), duration chips, "Bắt đầu thiền", and options (breath, sound) folded.
   - Sitting or paused: my clock and "Quay lại phiên thiền".
4. **Residents:**
   - "Đang thiền · N": avatar with a rank ring, display name per `meditationName`, a live timer, and "tạm dừng" when paused.
   - "Đang online · M" (shared room only): friends whose presence is `active`, not sitting, shown dimmer with "chưa vào thiền".
   - When nobody is online, a hint: "Chỉ bạn bè chia sẻ trạng thái online mới hiện ở đây", with a link to `/me/privacy` to share mine.
5. **Me:** today, streak, today's rank, and a progress line to the next rank ("Còn 3 giờ 20 phút nữa để vào tu"). If I'm eligible but unnamed, a card "Chọn pháp danh".
6. The evening "5 phút trước khi ngủ" card stays.

### `SessionPage`
- The big lotus is replaced by the halo scene. `--breath` follows the chosen breath, and the brightness is the room's glow, including me.
- The clock and breath words stay as they are.
- Under the clock, a compact "Cùng thiền" strip: up to 8 avatars of others sitting in the same room, with timers, then "+N". It stays visible at low opacity while the controls fade.
- Leaving still pauses, as today (`sit.setOnScreen`).
- Summary: if `level_after > level_before`, a ceremony card ("Quy y" / "Vào tu" / "Đại đức") in the rank colour. If `needs_name`, the button "Chọn pháp danh" opens the sheet.

### `DharmaNameSheet.tsx` (new)
Three suggested names as large cards, "Gợi ý khác", then a confirm step ("Pháp danh không đổi được sau khi chọn"), then a short celebration. Errors such as `name taken` lead to fresh suggestions.

### Board and Hall
- `BoardPage` rows: rank ring and `meditationName`.
- `HallPage`: a new section "Tăng đoàn" (named members, highest rank first).
- `friendSignals` links to `/meditate`.

## Tests and checks

- **pgTAP `meditation_halo.test.sql`:**
  - Level at 59 min, 1 h, 10 h and 100 h.
  - Suggestions refused below 10 h, and refused when already named.
  - 3 distinct, well-formed suggestions; none blocked.
  - `take_dharma_name`: valid name accepted; a second name refused; a taken name, an invented syllable and a blocked name refused.
  - Room and board rows carry level and name, and a blocked person stays hidden.
  - `meditation_end` reports the level change.
  - Anonymous callers refused.
  - Update `meditation.test.sql` for the recreated functions.
- **Unit tests:** `levelOf` and `toNextLevel` at the thresholds; `haloGlow` stays within bounds, rises with time and with more people, and ignores paused people's running time; `meditationName`.
- **e2e `meditation.spec.ts`:**
  - The home is the room: halo visible; Lan sitting with a timer; an online friend under "Đang online".
  - Start → session shows the halo and the "Cùng thiền" strip → leave/resume → end.
  - The summary shows the level-up and "Chọn pháp danh"; pick a name.
  - The board shows "Thích …".
  - Screenshots at 390 px; no horizontal overflow.
  - `ui-audit` routes are unchanged.
- **The usual checks:**
  - typecheck, `npm test`, `npm run test:db`
  - `scripts/check-rpcs.mjs`, bundle budget (≤ 310 kB to Mode)
  - full Playwright with `--workers=3`, using Node 22 from `~/.local/share/pi-node/current/bin`
  - screenshots of the home, session, summary, name sheet and board, checked by eye in light and dark.

## Commits and release

1. Commit the pending Hội thao work first as its own commit (role switch, winner-only desk, 0076).
2. Then commit this plan's work per step.
3. Author `Nguyễn Văn Thương <nguyenvanthuongqb10@gmail.com>`; no push.
4. Deploy steps for the owner (Claude Code's permission check refuses production commands unless the owner says "deploy"):
   1. `npx supabase db push --linked` (0076, 0077)
   2. the tournament reset SQL in the scratchpad, if not yet run
   3. `npm run deploy`
5. Read-only checks afterwards: `/meditate` 200, live assets = `dist/`, anonymous `suggest_dharma_names` refused.
6. Record in `docs/feature-plan-5.md`, `docs/implementation-progress.md`, `docs/deployment.md` and memory.

## Out of scope

- Per-person halos (owner chose one shared halo).
- Changing or removing a Dharma name after choosing it.
- App-wide online status beyond friends who share it.
- Notifications about someone entering the order.
