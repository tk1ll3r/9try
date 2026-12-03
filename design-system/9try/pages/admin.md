# The admin pages (`/admin`) — Unified Adaptive Executive Slate Glass Command Center

Overrides `../MASTER.md` for `/admin/*` only (`layout: "standalone"`, scoped by `[data-surface="admin"]`). Designed with `ui-ux-pro-max` (`Executive Dashboard` + `Glassmorphism` + `Bento Grid`, `Variance 6 · Motion 4 · Density 8`) so operational metrics, unified account/content governance, and live controls read clearly at a glance in both Light and Dark themes.

**Single Authority for Administration:** Every admin execution power (account governance, security role grants, social graph management, feed global pinning/removal, public channel announcements & moderation, feedback inbox, runtime controls) lives inside `/admin/*`. Consumer screens run in pure User mode; admins switch between `User` and `Admin` via the unified `RoleSwitch` control (`src/kernel/ui/RoleSwitch.tsx`).

Implementation: `src/modules/admin/presentation/admin.css`, `AdminPage.tsx` (standalone workspace with collapsible sidebar + `Ctrl+K` Command Palette + 60s auto-refresh toggle), and `src/modules/admin/presentation/sections/`.

## Tokens

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| `--a-plane` | `#F1F5F9` | `#0B1120` | workspace canvas & drawer background |
| `--a-panel` | `#FFFFFF` | `#131C31` | bento panels, KPI cards, tables, modals |
| `--a-line` | `#E2E8F0` | `#23304A` | crisp hairlines, table dividers |
| `--a-soft` | `#F8FAFC` | `#1A253D` | wells, table header, stat tiles, hover |
| `--a-ink` / `--a-muted` | `#0F172A` / `#475569` | `#F8FAFC` / `#94A3B8` | primary & secondary text (`>= 6.5:1`) |
| `--chart-1` | `#E11D48` | `#FB7185` | primary brand series (DAU, Moments, Rose) |
| `--chart-2` | `#2563EB` | `#60A5FA` | secondary data series (Chat, Blue) |
| `--chart-3` | `#059669` | `#34D399` | positive / Meditation / Emerald |
| `--chart-4` | `#D97706` | `#FBBF24` | warning / Feed / Amber |
| `--chart-5` | `#7C3AED` | `#A78BFA` | tertiary / Channel & Wishes / Violet |
| `--seq-0…6` | `#F1F5F9` → `#9F1239` | `#1A253D` → `#FDA4AF` | magnitude: 7×24 heatmap & weekly cohorts |

## Typography & Layout

- **Fonts:** `Be Vietnam Pro` for Vietnamese UI copy and headings; `Fira Code` (lazy-loaded with `/admin`) for tabular KPI numbers, percentages, cron schedules, table numerics, and audit IDs.
- **Standalone Shell (`layout: "standalone"`):** Collapsible 248px left sidebar grouped into 3 operational zones (*Giám sát · Cộng đồng · Vận hành*) with live counter badges; sticky frosted-glass Command Top Bar (up to `1560px` content width) with `Ctrl+K` Command Palette, period selector (`7/30/90 ngày`), 60s auto-refresh toggle, `CryptoTrust` SOC shortcut (for `crypto_admin`), `ThemeSwitch`, and unified `RoleSwitch` (`User | Admin`). Mobile (`< 1024px`) uses a clean slide-out drawer with zero consumer bottom-nav overlap.
- **Bento Hierarchy:** Smart Insights alert banner → Live Operational Posture strip (Public Chat status, slow mode, active banner, admin roster counts) → 4 Hero KPI cards → 4 Compact Target Strip metrics → 12-column Bento grid (`span-4` to `span-12`).

## Unified Operations & DataViz

- **5-Tab `MemberDrawer`:** *Hoạt động · Nội dung · Bạn bè · Quyền & Thao tác · Lịch sử* — full auth metadata (`Copy ID`, active sessions, providers), Feed posts (global Pin/Unpin + Delete), Comments/Moments deletion, Friends/Requests/Blocks/Groups + inline `FriendPicker`, Security Roles (`crypto_admin` / `security_auditor`, gated by `crypto_admin`), custom feature grant/revoke, and Before → After audit diffs.
- **Unified `/admin/moderation`:** Reports queue + **Bảng tin (Feed)** global Pin/Unpin & removal + **Kênh chung** message pinning/removal + official **Public Channel Announcement Composer** (with optional immediate pin) + Wishes moderation.
- **URL-Synced Filters & `Ctrl+K`:** `/admin/members?filter=admins|suspended|muted|new` syncs with the URL and is reachable directly from `Ctrl+K` quick actions.
- **Charts:** Hand-drawn responsive SVG (zero chart library): `AreaLineChart`, `StackedContentChart`, `FunnelChart`, `DonutChart`, `QuotaBullet`, `Heatmap`, and `CohortTable`. Every chart ships with an `sr-only` data table and keyboard/hover readouts.
- **Bulk & Destructive Actions:** Multi-select checkbox column + floating bottom Bulk Action Bar (`notify.send`, `mute.set`, CSV export); every destructive or state-changing action requires a dialog with written reason (3–300 chars) audited in both `admin_actions` and CryptoTrust's hash chain.
