# Flow — Interface System

Read this before changing UI. It records decisions so new screens match old ones.
(Maintained with the interface-design skill; audited Dec 2026 with impeccable,
web-design-guidelines, Emil Kowalski's motion skills, taste-skill, ui-ux-pro-max, shadcn.)

## Direction
Instrument: calm, precise, fast. An agency operator capturing notes across client stores.
Two voices: what the user wrote = Instrument Sans at full contrast; anything machine-made or
structural (tags, times, counts, dates, status) = IBM Plex Mono in the AI tone (`text-ai`, `text-ai-muted`).
Separation comes from space and tone, never cards. One accent (`--primary`), and it only means
"interactive". Dark is the default; light is "warm paper".

## Depth
Flat. Tonal steps + hairlines. `shadow-float` only on floating layers (popovers, command menu,
tooltips, toasts, hover toolbar, FAB). Nothing casts a shadow at rest.
Dark surfaces: sidebar #181b23 < background #1b1e27 < surface #232733 < popover #262b38 < elevated #2c3140.
Borders: `--border` #30354a (hairlines), `--border-strong`/`--input` #4a5168 (fields).

## Colour
- Accent: buttons, links, focus ring, selection, active chip. Never for status dots or decoration.
- Status/AI marks use `bg-ai` / `text-ai`; pinned and neutral bullets use `bg-muted-foreground`.
- Highlights for "just changed": `bg-accent-quiet`, on at once, fading over 1.2s.
- Text ramp, 4 tiers: foreground → muted-foreground → ai → ai-muted. No opacity-faded text
  (`/50`, `/60`) for anything that must be read; use the next tier.
- Contrast: every text tier ≥ 4.5:1 on background and surface in both themes.
- Tag colours only as 6–8px dots via `tagAccent()`, never fills.

## Type (use tokens, never `text-[Npx]`)
| token        | size  | use |
|--------------|-------|-----|
| `text-micro` | 11px  | mono meta: times, counts, tags, status |
| `text-meta`  | 12px  | small labels, tooltips |
| `text-ui`    | 13px  | controls, menu rows, nav, section labels |
| `text-body-sm` | 14px | content in dense lists (pad, clients, recent) |
| `text-body`  | 15px  | prose (user-adjustable via `--flow-text-size`) |
| `text-title` | 18px  | dialog titles, client names |
| `text-display` | 24px | the one page heading |
Exception: the Pad's "Now" line is 17px so it leads the page without a box.
On touch screens every input/editor renders at ≥16px (styles.css, unlayered) so iOS never zooms.
Copy: curly quotes (’ “ ”), real ellipsis (…), mono labels lowercase, buttons sentence case.

## Spacing
4px base (2px only for optical nudges). Scale 2·4·6·8·12·16·24·32·40.
Pad sections: `gap-8` between, rows `py-1.5`. Page padding px-4 mobile, px-6–8 desktop.
Reading column `--flow-content-width` 46rem; Home write pane 42% (max 560px); Pad max 760px.

## Radius
4 `rounded-sm` (checkbox, kbd) · 6 `rounded-md` (buttons, inputs, rows) · 8 `rounded-lg`
(popovers, composer, rare containers) · full (chips, dots, send, FAB). No `rounded-xl`.

## Controls
Desktop heights: 24 (inline icon actions, hit area extended with `after:-inset-2.5`) · 28 (chips) ·
32 (default) · 36 (primary). Touch: 44px rows/buttons (`h-11 sm:h-8`), never a target under 32px.
Icon-only buttons: `aria-label` + `IconTip` (themed tooltip) — not the native `title`.
Loading: `LoadingRows` skeletons shaped like the list, shown only after 150ms. No "loading…" text.

## Motion
- Curves: enter `--ease-enter` cubic-bezier(.2,0,0,1); UI `cubic-bezier(.23,1,.32,1)`;
  drawers/sheets `cubic-bezier(.32,.72,0,1)`. Never `ease-in`, never `transition-all`.
- Durations: hover/colour 150ms · popover/menu 150 in / 100 out · dialog 200 / 150 ·
  sheet 400 / 250 · tooltip 125.
- Command menu (⌘K): no animation — it's opened from the keyboard all day.
- New notes: `animate-flow-in` (160ms, 4px rise + fade) on the optimistic row only.
- Press feedback: `pressable` (scale .97) on primary buttons only; not on rows, menu items, tabs.
- Animate transform/opacity only (no width/height). `prefers-reduced-motion` keeps fades,
  drops travel, zoom and endless pulses.

## Mobile / native
Safe areas on nav (top), dock composer, FAB, bottom sheet, side drawer. No tap highlight,
`touch-action: manipulation` on controls, no overscroll bounce on the shell, pinch-zoom allowed.
Hover-only actions also show on `(hover: none)`. Theme-color meta follows the theme.
