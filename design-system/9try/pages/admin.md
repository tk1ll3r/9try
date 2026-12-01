# The admin pages (`/admin`) — a light, quiet dashboard

Overrides `../MASTER.md` for `/admin` only (chosen by the owner on 2026-12-01: "bảng điều khiển sáng, gọn"). The app's
light or dark theme still applies; the pages trade the app's blush surfaces and stickers for neutral panels, so that
numbers read for a long time. Rose is kept for data and for the few things that need the eye.

Implementation: `src/modules/admin/presentation/admin.css`, scoped by `[data-surface="admin"]` (the page and the member
drawer), and the components in `src/modules/admin/presentation/ui/`.

## Tokens

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| `--a-panel` | `#FFFFFF` | `#1D1519` | panels, tables, KPI cards |
| `--a-plane` | `#F7F4F6` | `#150F12` | the member drawer's ground |
| `--a-line` | `#EBE5E8` | `#3A2D34` | hairlines, empty day cells |
| `--a-soft` | `#F6F2F4` | `#261C21` | wells, table header, hover |
| `--a-ink` / `--a-muted` | `#23161D` / `#6B5761` | `#F6EEF2` / `#C0AAB5` | text |
| `--chart-1` | `#D62872` | `#E85A9C` | the main series, bars, sparklines |
| `--chart-2` | `#257DE0` | `#338CED` | the second series (the raw daily line under its average) |
| `--seq-0…6` | `#F6F1F3` → `#8F1A4C` | `#2A1F25` → `#F59CC4` | magnitude: heatmap, cohort cells |

Validated with the dataviz skill's `validate_palette.js`: the chart pair passes every categorical check on both
surfaces (`#FFFCFD`, `#21141C`); both sequential ramps grow steadily in OKLab lightness, and each step's text colour
(dark on steps 0–4 in light and 5–6 in dark, light otherwise) keeps 5:1 at least.

## Layout

- As wide as 1440px; a 12-column grid of panels (`span-4…8` from 1024px, full width below).
- Header: title, "Cập nhật lúc …", the period (7/30/90 days, kept in `?days=`) on the dashboard and the analysis, Reload.
- Tabs underlined and sticky, with a count where something waits (reports, device errors).
- Feedback of an action is a toast at the foot (above the phone's bar); a member opens in a drawer from the right
  (the whole screen on a phone), from any tab (`?user=`).

## Components

- **Panel** — title, a line on how it is counted, its buttons (CSV, …), its content. 18px corners, 1px hairline.
- **KPI card** — label, the number (900 weight, tabular), the move against the previous period as an arrow and words
  (green when it is good, red when it is not, never colour alone; "không đổi" when flat), a sparkline, a note.
- **Charts** — hand-drawn SVG: one axis, recessive grid, 2px lines (3px for the emphasised series), bars with 4px rounded
  tops, a dashed average; a crosshair and tooltip on hover; a legend and direct labels for two series, none for one;
  every chart has a table with the same numbers for screen readers.
- **Tables** — sortable headers where the server sorts, a ⋯ menu per row, the first cell opens the row; on a phone each
  row becomes a stacked block with labelled values.
- **Actions** — every account action asks first in a dialog with a reason (3–300 characters) kept in both logs;
  destructive ones are red; deleting an account needs the @username typed back.
