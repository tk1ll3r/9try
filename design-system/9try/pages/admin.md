# The admin pages (`/admin`) — Quiet Signal Soft

Overrides `../MASTER.md` for `/admin/*` only (`layout: "standalone"`, scoped by `[data-surface="admin"]` sharing `--q-*` tokens from `src/kernel/ui/console.css`).

Shares the monochrome white–black–zinc + restrained red (`--q-sig` / `--q-sig-ink`) palette with `/crypto`, softened for executive operations: `16px` panel/KPI radii, `10px` control/nav radii, gentle Light-mode elevation, refined inset `3px` rounded pill Left Accent Border on active sidebar links, zero pink radial glows, zero `backdrop-filter: blur`, and zero rainbow KPI top strips.

## Shared Tokens & Sequential Scale (`console.css` + `admin.css`)

- Maps `--a-plane`, `--a-panel`, `--a-soft`, `--a-hover`, `--a-line`, `--a-line-strong`, `--a-ink`, `--a-muted` directly to `--q-*`.
- Emphasis chart tokens: `--chart-1: var(--q-ink)` (primary solid), `--chart-2: var(--q-series)` (secondary), `--chart-3: var(--q-muted)` (baseline/dashed), `--chart-4: var(--q-faint)`, `--chart-5: var(--q-sig-ink)` (errors/drops).
- **WCAG AAA Monochrome Sequential Scale (`--q-seq-0..6`):**
  - Light: `#FAFAFA`, `#E4E4E7`, `#D4D4D8`, `#A1A1AA` (dark ink `#09090B`) → `#52525B`, `#3F3F46`, `#18181B` (light ink `#FAFAFA`).
  - Dark: `#141417`, `#27272A`, `#3F3F46`, `#52525B` (light ink `#FAFAFA`) → `#A1A1AA`, `#D4D4D8`, `#FAFAFA` (dark ink `#09090B`).
  - All 14 cell/text pairings exceed 7.3:1 contrast in both themes (verified by Axe in `e2e/admin.spec.ts`).

## Typography, Charts & Dual-Control Governance

- **Typography:** `Be Vietnam Pro` with `tabular-nums` on KPI values, stat tiles, and headings; `Fira Code` strictly for monospaced table numerics, IDs, cron schedules, and diffs.
- **DataViz (hand-drawn responsive SVG, zero chart library):**
  - `LineChart` / `BarChart`: monochrome emphasis lines (solid `--q-ink` primary, dashed `--q-muted` 7d average).
  - `StackedContentChart`: Quiet Signal **small-multiples grid** (one monochrome mini-bar card per channel with total + share % and interactive focus).
  - `DonutChart`: ranked monochrome horizontal bar list (preserving `<figure aria-label>`).
  - `FunnelChart`, `HBars`, `QuotaBullet`: flat `--q-ink` / `--q-series` bars (no rainbow gradients); red reserved for the largest funnel drop-off (`data-drop="true"`) and `danger` thresholds.
  - `Heatmap` & `CohortTable`: monochrome `--q-seq-0..6` scale with bordered empty cells.
- **Two-Person Approval Integration (migration `0129`):**
  - Granting `crypto_admin`, granting `app_admin`, and permanently deleting an account submit a two-person approval request (`admin_request_approval`) to `/crypto/review` instead of mutating immediately.
  - `MemberDrawer` (`Quyền & Thao tác`) displays approval status (`Chờ duyệt`, `Đã duyệt — còn mm:ss`, `Từ chối`) with `"Thực hiện"` and `"Hủy yêu cầu"` buttons; `/admin` Overview surfaces an actionable banner when requests are approved and ready to execute.
  - All `/admin/*` and `/tournaments/admin` RPCs flow exclusively through the CryptoTrust Gateway (`/crypto/api/app-admin/*`) with DPoP proof and v2 HMAC DB attestation.
