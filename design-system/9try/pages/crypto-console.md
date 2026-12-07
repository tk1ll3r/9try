# CryptoTrust SOC (`/crypto`) — Refined Quiet SOC

Overrides `../MASTER.md` for `/crypto/*` only (`layout: "standalone"`, scoped by `[data-surface="ops"]` sharing `--q-*` tokens from `src/kernel/ui/console.css`).

## Philosophy

Refined, low-glare **Slate** operations console with **4 restrained semantic SOC signals** (Emerald = healthy/live/SLA met, Sky = investigating/auto-grouped/case link, Amber = high severity/warning/approaching SLA, Rose/Red = critical/SLA breach/deny/block). Zero background grid, zero neon glow, zero `backdrop-filter: blur`, zero hardcoded hex colors in components or charts.

- **Geometry & Depth:** Soft `14px` cards/panes, `10px` buttons/inputs/nav items, `12px` segmented tab tracks with elevated soft active pills, `999px` status & SLA pills, gentle multi-layer elevation on Light and subtle top-inner highlights on Dark.
- **1-Screen Command Center Home (`/crypto`):** Fits `1440×900` and `1280×800` with zero outer page scroll (`document.scrollingElement.scrollHeight <= innerHeight`). Features compact summary bar (`[24 giờ | 7 ngày]`), 6 semantic Status Tiles, enlarged **24h Hourly Anomaly Chart**, **Recent Decisions** (localized Vietnamese refusal reasons), and **Attention Queue**.
- **SOC Triage Split-View (`AlertQueue` & `CaseView`):** Compact 2-tier top chrome (KPI + unified filter toolbar) leading straight into a 2-column Desktop split-view (left: scannable 2-line queue with 1-click `Tiếp nhận`; right: sticky Inspector with 4-step/5-step lifecycle stepper, dual SLA progress cards, 1-tap TP/FP disposition chips, collapsible `Chi tiết kỹ thuật`, and deduplicated Vietnamese `Timeline`).

## Shared Refined Quiet SOC Tokens (`src/kernel/ui/console.css`)

| Token | Light | Dark | Use / Contrast |
| --- | --- | --- | --- |
| `--q-canvas` | `#F6F8FB` | `#0B0F17` | calm slate workspace background |
| `--q-panel` | `#FFFFFF` | `#121826` | cards, tables, modals, sidebar |
| `--q-soft` / `--q-hover` | `#F8FAFC` / `#F1F5F9` | `#182032` / `#1E293B` | recessed tracks, active hover wells |
| `--q-line` / `--q-line-strong` | `#E2E8F0` / `#CBD5E1` | `#232F44` / `#334155` | soft hairlines & emphasis dividers |
| `--q-ink` / `--q-on-ink` | `#0F172A` / `#FFFFFF` | `#F1F5F9` / `#0B0F17` | primary text & primary CTA (`≥ 16:1`) |
| `--q-muted` | `#475569` | `#94A3B8` | secondary text (`≥ 6.9:1`) |
| `--q-ok` / `--q-ok-ink` / `--q-ok-soft` | `#059669` / `#047857` / `#ECFDF5` | `#10B981` / `#34D399` / `#0C2A22` | live pulse, healthy, allow, SLA met (`≥ 5.2:1`) |
| `--q-info` / `--q-info-ink` / `--q-info-soft` | `#0284C7` / `#0369A1` / `#F0F9FF` | `#38BDF8` / `#7DD3FC` / `#0E2338` | investigating, auto-grouped, case link, medium (`≥ 5.6:1`) |
| `--q-warn` / `--q-warn-ink` / `--q-warn-soft` | `#D97706` / `#92400E` / `#FFFBEB` | `#F59E0B` / `#FCD34D` / `#2D210B` | high severity, pending, approaching SLA (`≥ 6.9:1`) |
| `--q-sig` / `--q-sig-ink` / `--q-sig-soft` | `#DC2626` / `#B91C1C` / `#FEF2F2` | `#DC2626` / `#FCA5A5` / `#2E151B` | critical severity, SLA breach, deny, block (`≥ 4.8:1`) |
| `--q-series` / `--q-band` | `#475569` / `#E2E8F0` | `#94A3B8` / `#1E293B` | chart bars & 7-day baseline band |

## Semantic `Tone` & Shape Coding

Status is never color alone:
- `critical` (`■`): solid `--q-sig` fill + `--q-on-sig` text.
- `alert` (`▲`): `--q-sig-soft` fill + `--q-sig-ink` text.
- `warn` (`▲`): `--q-warn-soft` fill + `--q-warn-ink` text.
- `info` (`●`): `--q-info-soft` fill + `--q-info-ink` text.
- `ok` (`✓`): `--q-ok-soft` fill + `--q-ok-ink` text.
- `ink` (`◆`): `--q-panel` fill + `--q-ink` text.
- `quiet` (`○`): `--q-soft` fill + `--q-muted` text.

## Typography & Accessibility

- `Be Vietnam Pro` (`font-sans tabular-nums`) for all Vietnamese headings, badges, labels, and tiles; `Fira Code` (400/500/600, lazy-loaded with console) strictly for Latin IDs, `kid`, hashes, routes, HTTP methods, and timestamps.
- Enforced by `e2e/crypto-workspace.spec.ts`, `e2e/soc-queue-cases.spec.ts` & `e2e/ui-audit.spec.ts`: `>= 44px` controls, `>= 12px` text (11px only inside `[data-dense]`), zero horizontal overflow at `390×844`, 0 Axe WCAG AA violations in Light & Dark modes.
