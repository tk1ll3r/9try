# Launch plan: opening Gnouht Together to more people

Prepared 2026-11-30 together with migrations 0119–0122. Read this before the first wider invite and again each week of the launch.

## 1. Before the first invite

All of `docs/deployment.md` → "Prepared 2026-11-30" must be released and read back:

- `/privacy` and `/terms` open while signed out; `privacy@gnouht.space` reaches a mailbox someone reads.
- `/admin` opens for the app admin and shows today's numbers (it needs 0122).
- The push card appears once on a fresh phone; on an iPhone in Safari it shows the "Thêm vào Màn hình chính" steps instead.
- Someone outside the friend group signs up with Google and gets a name (0120 reads `full_name`/`name`), the welcome card in Kênh chung, and the push card.
- Leaked Password Protection is on in the Supabase dashboard.

## 2. Invite cluster by cluster, not everyone at once

The app is worth opening when your own friends are in it. A stranger with no friends sees an empty Mode screen. So:

1. **Pick one cluster** (a class, a dorm floor, a club) of 15–40 people who already know each other. Find one or two people in it who will post the first photos.
2. **Send the invite link from the app** (Mode with no friends → "Mời 3 bạn thân", or a group → share). The link makes the friendship at once, so the new person lands with a friend.
3. **Wait two or three days.** Watch `/admin`: new accounts, how many came back the next day, how many turned push on, open reports, errors.
4. **Next cluster** only when the last one has a few people active every day and nothing in `/admin` is red.

Kênh chung tells everyone active in the last 14 days, at most once every 15 minutes each. With many new people in a short time it gets loud, which is one more reason to go one cluster at a time.

## 3. The 7-day challenge

A season asks each person, every day for 7 days, for **one photo (moment) and 10 minutes of meditation, chanting or focus**. A day runs from 04:00 to 04:00 Vietnam time, like a meditation day. Seven full days give a badge.

Run sheet:

| When | What |
|---|---|
| 3–5 days before | Decide the start day. Tell the clusters already in. |
| The day before at the latest | `/admin` → "Mở mùa thử thách": start day and season name (e.g. "Thử thách tháng 12"). Everyone active in the last 14 days gets one notification at **08:00 on the first day**. Mode shows "Sắp bắt đầu" until then. |
| Each day | Post your own photo and practice early; it shows on friends' cards. Look at `/admin` for errors and reports. |
| Day 8 | Badges are given at 04:15 for whoever finished (also at once when a person opens the card). The card stays for two days after the end. |

Limits: seasons cannot overlap, the start day is today or at most 60 days ahead, and a season is always 7 days. Badges are kept in `challenge_badges`, but **the profile does not show them yet**.

## 4. What to look at in `/admin`

| Tile | Healthy | Act when |
|---|---|---|
| Sức khỏe: Hôm nay / 7 ngày / 30 ngày, Độ gắn bó (today ÷ 30 days) | Above ~20% | It falls for a week: ask the newest cluster what is missing |
| "+N trong 7 ngày" | Rises after each invite | New accounts but DAU flat: they come once and leave; look at the first screen they see |
| Có thông báo đẩy | Most active people have one | Under half: the push card is not reaching people; check iPhone installs |
| Có @username / Có ảnh đại diện / Có tên hiển thị | Rising | Many without a name: sign-up path broken |
| Báo cáo đang chờ | 0 at the end of each day | Any: review the same day (remove, dismiss, or mute in Kênh chung) |
| Lỗi 24 giờ, list under "Lỗi trên thiết bị" | A few, known kinds | A new kind or a jump: open the list, the release id tells which deploy |
| CSP reports (in errors, kind `csp`) | None after 3–5 days | Only then switch `Content-Security-Policy-Report-Only` to `Content-Security-Policy` in `public/_headers` |
| Cơ sở dữ liệu, "N ảnh · N hôm nay" | Steady growth | See section 5 |

## 5. When to pay

Plan quotas change; check the dashboards for current numbers.

- **Supabase Pro** (about 25 USD a month): move at about **250–300 people active a day**, or earlier if any of these comes near: Realtime **200** connections at once (the Free limit; each open app holds one), database **500 MB**, egress or Edge Function invocations near the monthly quota. Pro also gives daily backups and no pause after a quiet week.
- **Cloudflare R2** keeps photos (0117). Free tier: 10 GB stored, 1 million writes and 10 million reads a month, no egress charge. At most 30 new photos a person a day (0122) keeps one person from filling it. Look at "files today" in `/admin`.
- **Cloudflare Workers**: since 0119 only `/api/*`, `/media/*` and `/crypto/api/*` run the Worker. 100,000 requests a day on Free; media reads are the bulk. Move to Workers Paid (5 USD a month) when the Workers dashboard shows more than ~60,000 on a busy day.

## 6. If something goes wrong

- **Someone posts something harmful**: report it from the message, wish or post menu, then decide in `/admin` → "Báo cáo đang chờ". Remove it, or mute the writer in Kênh chung for 1 hour, 24 hours or 7 days. For a person who keeps doing it, suspend the account from the ops console.
- **Pushes stop**: `docs/deployment.md` has the push checks; most often an Edge Function was not redeployed after a migration.
- **The site breaks after a deploy**: errors in `/admin` carry the build id; redeploy the previous build (`npm run deploy` from the last good commit).
