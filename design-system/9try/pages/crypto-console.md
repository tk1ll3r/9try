# CryptoTrust console (`/crypto`) — ops overrides (Vibrant Block + Graphidy)

Overrides `../MASTER.md` for the admin console only. Integrates the 9try Vibrant Block design language
with high-tech dark operations aesthetics and the **Graphidy** interactive cryptographic trust simulation:
a dark operations look of its own, always dark whatever the app theme, retaining 9try's tactile neo-brutalist
tactile feel (2px borders, hard offset shadows, springy presses).

## Style & Graphidy Enhancements

- **Vibrant Block Tactility**: Cards and navigation tabs feature 2px solid borders (`border-2 border-[var(--border)]`)
  and bold offset block shadows (`box-shadow: 3px 3px 0 var(--edge)` / `4px 4px 0 var(--edge)`).
- **Interactive Graphidy Stage**: Interactive HTML5 Canvas component (`GraphidyCanvas.tsx`) simulating
  the cryptographic trust network (Gateway, SIEM, DPoP, Ed25519, Audit Chain, Token Policy).
  Features N-body gravitational drift, spring-tethered nodes, interactive mouse repulsion/drag,
  radar attestation sweep, defense energy shield against simulated attacks, and real-time cryptographic attestation packet pulses. Respects `prefers-reduced-motion`.
- **Cyber-grid Backdrop**: Subtly textured 24px blueprint background grid with cyan dots for high-tech security operations clarity.
- **9try Soul & Vibe (Tactile Security Operations)**:
  - **User Persona Card (`.ops-persona-card`)**: High-contrast card with vibrant gradient avatar ring (`#fb7185`, `#38bdf8`, `#4ade80`), live presence indicator, and DPoP cryptographic binding status.
  - **Quick Action Bar (`.ops-quick-actions`, `.ops-quick-btn`)**: Springy tactile action triggers for instant cryptographic actions (Test DPoP, Attack Simulation, Merkle Audit).
  - **Playful Security Badges (`.ops-icon-badge`, `.ops-badge-*`)**: Playful icons (🛡️, ⚡, 🔒, 🧪) grounded in neo-brutalist 2px borders and block shadows.
  - **Security HUD Panel (`.ops-hud-panel`)**: Phosphor monospaced telemetry for cryptographic standards (TLS 1.3, RFC 9449, RFC 9421).
- **Springy Interactions**: Active button and tab presses translate slightly (`translate(-2px, -2px)` on hover, `translate(0, 0)` on active) with snappy spring feedback.

## Colour tokens (scoped by `data-surface="ops"` on the console root)

| Token | Value | Use | Measured |
| --- | --- | --- | --- |
| `--paper` | `#0F172A` | page | |
| `--surface` | `#1B2336` | cards, tables | |
| `--soft` | `#272F42` | wells, hover, table head | |
| `--ink` | `#F8FAFC` | text | 15.0:1 on cards |
| `--muted` | `#94A3B8` | secondary text | 6.1:1 on cards, 5.2:1 on wells |
| `--border` | `#334155` | decorative edges | |
| `--edge` | `#000000` | offset block shadows | |
| `--field-line` | `#64748B` | input boundaries | 3.3:1 |
| `--ok` | `#22C55E` / `#4ADE80` | good state, primary action fill (`--on-ok` `#0F172A`, 7.8:1) | 6.9:1 on cards |
| `--warn` | `#F59E0B` | warning | 7.3:1 |
| `--danger` | `#F87171` | refusal, failure text (fills `#EF4444` with `#000` text, 5.6:1) | 5.7:1 |
| `--info` / `--cyan` | `#38BDF8` | information, links | 7.3:1 |
| `--rose` | `#FB7185` | high-visibility alert / trust accent | 6.2:1 |
| `--focus` | `#38BDF8` | focus ring | |

## Typography

Fira Sans (text) and Fira Code (ids, hashes, routes, reason codes), loaded only in the console's chunk.
Body 14px, labels 12–13px, never under 12px. Numbers `tabular-nums`.

## Layout

- Dense (8–32px spacing), max width 1280px.
- Status bar: phones a 2-column grid of the four states that matter (gateway, detections, log,
  attestation) with "More" for the rest; 4 columns from `sm`, all 7 from `xl`. Each says when it was read
  and shows "stale" when the last read is older than two refresh periods.
- Tables become label/value cards under `sm`.
- One primary action per section (`--ok` fill); secondary actions are outlined.

## Feedback

Spinner and disabled state while an action runs; the error under the action that caused it
(`role="alert"`, with a retry); a short success line (`role="status"`); live counts announced once through
one status region.
