# CryptoTrust SOC (`/crypto`) — Quiet Signal

Overrides `../MASTER.md` for `/crypto/*` only (`layout: "standalone"`, scoped by `[data-surface="ops"]` sharing `--q-*` tokens from `src/kernel/ui/console.css`).

## Philosophy

High-signal monochrome operations console: **white–black–zinc** at rest so **red (`--q-sig` / `--q-sig-ink`) fires ONLY for real anomalies, security alerts, overdue approvals, and destructive actions**. Zero 24px background grid, zero radial glow, zero `backdrop-filter: blur`, zero rainbow Tailwind utility colors, zero hardcoded hex colors in components or charts.

- **Geometry:** `10px` cards/panels, `8px` controls/buttons/tabs/inputs, crisp `1px` borders (`--q-line` / `--q-line-strong`), refined inset `3px` rounded pill Left Accent Border on active sidebar items, and clean group dividers.
- **1-Screen Command Center Home (`/crypto`):** Fits `1440×900` and `1280×800` with zero outer page scroll (`document.scrollingElement.scrollHeight <= innerHeight`). Features a compact summary bar (`[24 giờ | 7 ngày]`), 6 clickable Status Tiles (`Gateway`, `Cảnh báo`, `Chuỗi audit`, `Khóa ký`, `Bảo vệ`, `Xác thực DB`), an enlarged **24h Hourly Anomaly Chart** (`HourlyAnomalyChart` with 7-day MAD baseline band, red anomaly column highlights, and top-3 changes summary), **Recent Decisions** (with pause/resume), and the 3-level localized **Attention Queue** (`critical ■`, `attention ▲`, `info ◆`).
- **8 Unified Modules across 3 Groups** (zero academic branding; all legacy routes redirect cleanly; `/crypto/accounts` redirects to `/admin/members` for dual admins):
  1. **Vận hành:** `Tình hình` (`/crypto`), `Cảnh báo` (`/crypto/detections?tab=alerts|guard|rules` with 5 threat lanes including `Khác` for `H7/H9/H14`), `Kiểm duyệt` (`/crypto/review?tab=approvals|trail|content` — two-person approvals with solo 30m self-approval + H14 alert, admin action review trail, and `/admin` health overview).
  2. **Điều tra:** `Lưu lượng` (`/crypto/telemetry?tab=gateway|chain|siem`), `Mô phỏng tấn công` (`/crypto/requests?tab=pep|ddos`).
  3. **Tin cậy & bằng chứng:** `Khóa & phiên` (`/crypto/keys?tab=keys|sessions` — early overlap retirement gated by two-person approval), `Chuỗi audit` (`/crypto/audit` — hash chain + Merkle sealing), `Bằng chứng` (`/crypto/verify?tab=architecture|matrix|benchmarks|files|record|datasets`, with toggleable monochrome `GraphidyCanvas` Trust Mesh).

## Shared Quiet Signal Tokens (`src/kernel/ui/console.css`)

| Token | Light | Dark | Use / Contrast |
| --- | --- | --- | --- |
| `--q-canvas` | `#F4F4F5` | `#09090B` | workspace background |
| `--q-panel` | `#FFFFFF` | `#141417` | cards, tables, modals, sidebar |
| `--q-soft` / `--q-hover` | `#FAFAFA` / `#F0F0F2` | `#1A1A1E` / `#222226` | wells, active nav pill, table headers |
| `--q-line` / `--q-line-strong` | `#E4E4E7` / `#D4D4D8` | `#27272A` / `#3F3F46` | hairlines & emphasis dividers |
| `--q-ink` / `--q-on-ink` | `#09090B` / `#FFFFFF` | `#FAFAFA` / `#09090B` | primary text & primary CTA (`≥ 18:1`) |
| `--q-muted` | `#52525B` | `#A1A1AA` | secondary text (`≥ 7.2:1`) |
| `--q-sig` / `--q-on-sig` | `#DC2626` / `#FFFFFF` | `#DC2626` / `#FFFFFF` | critical badge, anomaly dot, danger button (`≥ 4.8:1` AA) |
| `--q-sig-ink` / `--q-sig-soft` | `#B91C1C` / `#FEF2F2` | `#F87171` / `#2A1416` | alert badge/text & soft anomaly wash (`≥ 6.4:1`) |
| `--q-series` / `--q-band` | `#3F3F46` / `#E4E4E7` | `#D4D4D8` / `#27272A` | neutral chart bars & baseline band |

## 4-Level Semantic `Tone` & Shape Coding

Status is never color alone:
- `critical` (`■`): solid `--q-sig` fill + `--q-on-sig` text.
- `alert` (`▲`): `--q-sig-soft` fill + `--q-sig-ink` text + red border.
- `ink` (`◆`): `--q-panel` fill + `--q-ink` text + `--q-ink` border.
- `quiet` (`○` / `✓`): `--q-soft` fill + `--q-muted` text + `--q-line` border.

## Typography & Accessibility

- `Be Vietnam Pro` (`font-sans tabular-nums`) for all Vietnamese headings, badges, labels, and tiles; `Fira Code` (400/500/600, lazy-loaded with console) strictly for Latin IDs, `kid`, hashes, routes, HTTP methods, and timestamps.
- Minimal 5-item Topbar: `CryptoTrust SOC / <module>`, live status reload dot, `Tìm nhanh` (`Ctrl K`), `Trình diễn` (7-step Radix Drawer), ThemeSwitch + `RoleSwitch`.
- Enforced by `e2e/crypto-workspace.spec.ts` & `e2e/ui-audit.spec.ts`: `>= 44px` controls, `>= 12px` text (11px only inside `[data-dense]`), zero horizontal overflow at `390×844`, 0 Axe WCAG AA violations in Light & Dark modes.
