# 9try design system — Soft Glass & Aurora 2.1

Source of truth for the consumer look of the app ("Kính & Cực quang mềm mượt"). Page overrides live in `pages/`:
`pages/crypto-console.md` (`/crypto`, Quiet Signal) and `pages/admin.md` (`/admin`, Quiet Signal Soft). Refined on 2026-11-27 with the
owner: soft blush silk in light mode and velvet plum in dark mode, whisper-soft hairlines, large rounded
corners, frosted floating chrome (auto-solid on weak devices), ambient radial aurora, Nunito headings with
Be Vietnam Pro body text (Vietnamese-first). Every colour pair below meets WCAG 2.2 AA contrast.

Implementation: tokens in `src/styles.css`, components in `src/kernel/ui/*`. Code uses tokens
(`var(--…)`), never raw hex, except illustrations and the meditation room's own light.

## Style

Airy, delicate, and tactile: `1px` hairline borders (`--border`), generous rounded corners (`14–34px`),
whisper multi-layer ambient shadows (`--e1`, `--e2`, `--e3`), radial-gradient `.aurora` behind screens
(zero `filter: blur`, static on mobile & `[data-perf="lite"]`), and frosted glass (`.glass-bar`,
`.glass-sheet`, `.glass-pill`) reserved strictly for floating chrome (mobile bottom nav pill, popovers,
upload pill) — never on scrolling cards. Smooth spring presses (`scale(.97)`, `--spring-snappy`), zero
hard comic offset shadows.

## Colour tokens

| Token | Light | Dark | Use | Measured |
| --- | --- | --- | --- | --- |
| `--paper` | `#FFF6F9` | `#150A0F` | page | |
| `--surface` | `#FFFCFD` | `#21141C` | cards, bars, sheets | |
| `--soft` | `#FCE8F0` | `#311F2A` | wells, chips, hover | |
| `--ink` | `#2B1422` | `#FFF3F8` | primary text | 15.8:1 / 17.5:1 on paper |
| `--muted` | `#664A58` | `#CBB0BD` | secondary text | ≥ 6.4:1 / ≥ 7.1:1 |
| `--brand` | `#D62872` | `#FF75BA` | rose accent, own chat bubble | white 5.05:1 / `--on-brand` 8.8:1 |
| `--brand-ink` | `#A61B57` | `#FF8EC6` | brand-coloured text | ≥ 6.6:1 on soft |
| `--on-brand` | `#FFFFFF` | `#150A0F` | text on `--brand` | |
| `--cta` | `#2B1422` | `#FFF3F8` | primary action button | ≥ 15.8:1 / ≥ 17.5:1 |
| `--on-cta` | `#FFF6F9` | `#150A0F` | text on `--cta` | |
| `--lime` | `#F8C6DC` | `#F4A3CB` | soft secondary pills (dark ink in both themes) | ≥ 10.2:1 |
| `--border` | `#ECD5DF` | `#4A3341` | hairline 1px card & bar edges | |
| `--edge` | `#D8B8C7` | `#6B495C` | soft emphasis hairline | |
| `--field-line` | `#9D7588` | `#8F6B7F` | input boundaries | 3.7:1 / 3.6:1 (≥ 3:1, WCAG 1.4.11) |
| `--focus` | `#B82163` | `#FF9ACA` | focus ring | |
| `--ok` / `--ok-bg` | `#15803D` / `#DCFCE7` | `#4ADE80` / `#052E16` | success | 4.6:1 / 8.6:1 |
| `--warn` / `--warn-bg` | `#B45309` / `#FEF3C7` | `#FBBF24` / `#3B2402` | warning | 4.5:1 / 8.7:1 |
| `--danger` / `--danger-bg` | `#B91C1C` / `#FEE2E2` | `#F87171` / `#3F0B0B` | error, destructive | 5.3:1 / 6.0:1 |
| `--info` / `--info-bg` | `#1D4ED8` / `#DBEAFE` | `#93C5FD` / `#172554` | information | 5.5:1 / 8.2:1 |

Status is never colour alone: each status carries a word or an icon.

## Typography

| Role | Font | Size / weight |
| --- | --- | --- |
| Display (h1, page titles) | Nunito 800 | 28–48px, line-height 1.16 (Vietnamese diacritic clearance) |
| Title (h2, card titles) | Nunito 800 | 18–20px |
| Body | Be Vietnam Pro 400 | 16px on phones (no iOS zoom in fields), line-height 1.5 |
| Label, button | Be Vietnam Pro 600 | 14–15px |
| Caption, metadata | Be Vietnam Pro 500 | 12px minimum |
| Dense (`data-dense`) | Be Vietnam Pro 600 | 11px — only count badges, calendar grid, mobile bottom nav labels |

Self-hosted (`@fontsource`, `font-display: swap`, Vietnamese + Latin subsets by `unicode-range`).
Numbers in columns and timers use `tabular-nums`.

## Shape, space, depth

- Corners: `14px` (controls), `20px` (tiles, sheets), `28px` (cards, floating nav pill), `34px` (dialogs), pills for chips and badges.
- Edges: hairline `1px` `--border` on cards/panels; `1.5px` `--field-line` on inputs; ambient shadows `--e1` / `--e2` / `--e3`.
- Spacing: 4/8 scale; touch targets ≥ 44×44px with ≥ 8px between them.
- Floating chrome (bottom nav pill, popovers, upload pill) uses `.glass-bar` / `.glass-sheet` / `.glass-pill` and degrades cleanly to opaque `--surface` on `[data-perf="lite"]`.

## Components

- **Button** — primary: `--cta` warm plum fill, `--on-cta` text, soft bloom on hover; secondary: `--lime` soft blush fill, dark ink text; ghost: transparent with `--border` hairline; danger: `--danger` fill. All ≥ 44px, press scale `.97`, disabled at 50% opacity.
- **Card** — `--surface`, `1px` `--border`, `28px` corners, `20px` padding, whisper `--e1` shadow.
- **Field** — `--surface` fill, `1.5px` `--field-line`, `14px` corners, 16px text on phones, soft focus bloom.
- **Bars** — floating frosted glass pill on mobile (`rounded-[28px]`, sliding `--ink` active pill, soft rose-gradient Camera orb in center); translucent soft sidebar on desktop.
- **Chat** — own bubble `--brand` / `--on-brand`; others `--surface` with `1px` hairline + `--e1`; reactions flow cleanly below bubble with zero overlap against "Đã xem".

## Mode Stage Accent — Soft Glass × Graffiti Pop (`/` & `/mode`)

Scoped strictly to the Mode stage and Feed showcase so utility screens stay serene while Mode feels vivid and expressive:

- **Tokens**: `--pop-ink` (`#2B1422` light / rose-pearl mix dark), `--pop-shadow` (`#2B1422` light / neon-rose plum dark), `--pop-dot` (subtle `20px` zine dot-grid over `.aurora`).
- **Story Stage (`.story-stage`)**: keeps generous `28px` rounded corners, framed with `2px solid var(--pop-ink)` and a dual-layer mode-tinted offset shadow (`5px 5px 0 var(--story)` + soft ambient depth).
- **Mode Foot & Buttons (`.mode-foot-change`, `.suggest-add`, `.feed-news-tag`)**: pill-rounded stickers with `1.5–2px` `--pop-ink` strokes and compact color-shifting offset shadows.
- **Feed Zine Cards**: tilted street-marker highlight behind `"Bảng tin"` & Mode hero, vibrant pastel `28px` Quote stickers (`4px 4px 0 var(--pop-shadow)`), Polaroid-framed photos (`1.5px solid var(--pop-ink)`), and active `/mode` friend cards combining offset mode shadows with soft halos (`.mode-glow`).

## Graffiti Pop beyond Mode: the landing page and shared pictures (2026-12-01)

The sticker accent also dresses the public landing page (`src/app/landing/landing.css`, `lp-*` classes) and the
pictures people share (the week's picture, `src/modules/home/presentation/weekPoster.ts`; the share card,
`src/kernel/shareCard.ts`). Utility screens (settings, `/admin`, the console) stay serene.

- **The G**: the mark of `public/icon.svg` (white G, pale dot, rose gradient `#f472b6`→`#be185d`, corner 128/512),
  described once in `src/kernel/brand.ts`; `<GMark>` draws it on a page, `drawGMark()` on a canvas. It is the
  signature: header, footer, the last poster of the landing page, a stamp on a shared picture. One per view of a
  picture is enough beside the footer mark; never recoloured, never stretched.
- **Stickers**: `--pop-ink` rim (1.5–2.5px), a rose offset shadow (`3–8px`, no blur), lime or surface fill,
  `#2b1422` text on lime in both themes.
- **Marker**: a rose stroke behind the lower part of a few words (`.lp-marker`), never a whole paragraph.
- **Tilt**: −6° to 8°, only from 1024px up on a page (a phone reads everything straight), and through the
  `rotate` property so that pop-in animations do not undo it.
- **Shared picture** (1080×1920, its own colours in both themes): plum `#1d0f17` ground with a dot grid, the
  chosen photo full-bleed across the top, a strip of rose tape across its foot with the G and "TUẦN QUA CỦA TÔI",
  the leading number over a marker stroke, up to three more, the G and the address at the foot.

## Accessibility rules (enforced by `e2e/ui-audit.spec.ts`)

- Text ≥ 12px except elements marked `data-dense` (11px).
- Every control ≥ 44px tall; no horizontal scroll from 320 to 1280px; zero text overlaps.
- axe: no `color-contrast`, `button-name`, `link-name`, `label`, `aria-*` or `heading-order` violation,
  light and dark.
- Pinch zoom stays available; reduced motion and `[data-perf="lite"]` disable decorative animations & blur.
