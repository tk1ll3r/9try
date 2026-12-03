# CryptoTrust SOC (`/crypto`) — Tactical Slate Sharp

Overrides `../MASTER.md` for `/crypto/*` only (`layout: "standalone"`, scoped by `[data-surface="ops"]`).
Shares `/admin`'s standalone Command Center architecture (collapsible sidebar, sticky glass Command Bar, mobile drawer, `Ctrl+K` Command Palette, Bento telemetry grid, Adaptive Light & Dark toggle) while tightening every surface for high-signal security operations and live Zero-Trust showcase:

- **Sharper geometry**: `6–10px` angular radii (vs `/admin`'s `12–16px`), crisp `1px` machined borders (`--ops-line` / `--ops-line-strong`), `2–3px` top/left tactical status rails (`.ops-kpi`, `.ops-posture`, `.ops-lane`), zero bulky `2px` offset shadows.
- **Tactical grid canvas**: subtle `24px` technical hairline grid over Obsidian Slate (`#070B14`) in Dark and Cool Steel (`#EEF2F6`) in Light.
- **7 Unified Workspaces across 3 Always-Open Pillars** (100% product-grade Vietnamese UI with full English parity, zero academic/course branding; all 11 legacy routes redirect cleanly with query params preserved, and `/crypto/accounts` redirects to `/admin/members`):
  1. **Giám sát & Phòng thủ (4):**
     - `Tổng quan SOC` (`/crypto`) — Threat Posture, 4 KPIs, clickable 6-Stage PEP Pipeline strip, 6-Step Guided Live Verification bar, 4-lane Hacker & Abuse Radar (`H1–H13`), Live Decisions & Admin Trail.
     - `Giả lập Tấn công & PEP` (`/crypto/requests`, tabs `pep` | `ddos`) — 1-tap Attack Presets elevated below the live PEP schematic, 24-variant customizer, and bounded DDoS Flood Shield.
     - `Phát hiện & Chặn nguồn` (`/crypto/detections`, tabs `alerts` | `guard`) — H1–H13 alert queue, 4 threat lanes, 1-click source blocking, and Edge Guard quotas.
     - `Lưu lượng Gateway` (`/crypto/telemetry`, tabs `gateway` | `chain` | `siem`) — Live edge decisions, refusal breakdown, request-ID tracer, and SHA-256 snapshots.
  2. **Hạ tầng Mật mã (2):**
     - `Khóa ký & Phiên DPoP` (`/crypto/keys`, tabs `keys` | `sessions`) — Ed25519/ES256 JWKS lifecycle, zero-downtime 360s overlap rotation, P-256 DPoP sessions, and DB HMAC attestation.
     - `Chuỗi Audit & Merkle` (`/crypto/audit`) — Append-only SHA-256 hash chain, RFC 6962 signed Merkle batches, and 4-point external Audit key verification.
  3. **Kiểm chứng & Kiến trúc (1):**
     - `Kiến trúc & Kiểm chứng` (`/crypto/verify`, tabs `architecture` | `matrix` | `benchmarks` | `files` | `record` | `datasets`) — Interactive 10-layer Zero-Trust blueprint, `SR-01..16` Control Matrix, browser cryptographic benchmarks (`p50/p95/p99`) & ZIP export, SHA-256 Evidence Logger/Verifier, and CTGAN attack dataset studio.

## Colour tokens (scoped by `[data-surface="ops"]`, WCAG AA >= 4.5:1)

| Token | Light (Cool Steel) | Dark (Obsidian Slate) | Use |
| --- | --- | --- | --- |
| `--ops-plane` | `#EEF2F6` | `#070B14` | workspace canvas with 24px technical grid |
| `--ops-panel` | `#FFFFFF` | `#0F172A` | bento panels, KPI cards, tables, modals |
| `--ops-soft` | `#F3F6FA` | `#162036` | inset wells, hover rows, table headers |
| `--ops-line` / `--ops-line-strong` | `#CBD5E1` / `#94A3B8` | `#23334F` / `#385078` | 1px machined dividers & focus edges |
| `--ops-ink` / `--ops-muted` | `#0A0F1C` / `#475569` | `#F8FAFC` / `#94A3B8` | primary & secondary text |
| `--ops-accent` | `#0369A1` (`--ops-on-accent: #FFFFFF`, 5.9:1) | `#38BDF8` (`--ops-on-accent: #070B14`) | primary actions, active nav rail, telemetry links |
| `--ops-ok` | `#065F46` | `#34D399` | verified state, allow events |
| `--ops-warn` | `#92400E` | `#FBBF24` | review required, degraded posture |
| `--ops-danger` | `#B91C1C` | `#FB7185` | critical alert, block actor, deny events |
| `--ops-violet` | `#6D28D9` | `#A78BFA` | Merkle batches, audit integrity |

## Typography & Interaction

- `Be Vietnam Pro` for Vietnamese operational copy and section headings; `Fira Code` (lazy-loaded with `/crypto`) for rule IDs (`H1–H13`), `SR-xx` control badges, hashes, routes, DPoP thumbprints, latency, and `tabular-nums` counters.
- Top Command Bar includes `Ctrl+K`, `Ghi bằng chứng`, `Bản đồ tin cậy`, `Tải lại`, responsive `RoleSwitch` (`User | Admin`), and `ThemeSwitch` (Light/Dark). All interactive controls honor `>= 44px` touch targets (`min-h-11`), `>= 12px` text, and `prefers-reduced-motion`.
