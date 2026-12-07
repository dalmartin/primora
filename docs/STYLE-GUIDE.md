# Primora style guide

How the dashboard and popup look, and the rules new features follow so they match. The theme is
**Sapphire**: deep sapphire and silver, a classical serif with a clean sans, fine ornament around
the edges, and the data itself kept plain and easy to scan.

Files:

| File | What lives there |
|---|---|
| `shared/themes/sapphire.css` | Every color, font and radius token, light and dark. Change colors here only. |
| `shared/themes/sapphire-ornaments.css` | Frames, dividers, monogram ring, status-tag inner rule. Has its own knobs. |
| `shared/themes/base.css` | Shared components: buttons, inputs, status tags. Tokens only, no raw colors. |
| `shared/theme.css` | Imports the three above. Delete the ornaments line for a plain look. |
| `shared/theme.ts` | Theme list and default. Light/dark is not set here: it follows the system. |
| `extension/entrypoints/dashboard/style.css` | Dashboard layout and its components. |
| `extension/entrypoints/popup/style.css` | Popup layout (380px wide). |

## 1. Principles

1. **Ornament frames the data; it never touches it.** Frames, rules and jewels go on panel edges,
   dividers and labels. Table cells, numbers and form fields stay plain.
2. **Serif for names, sans for data.** Company names and headings are in the serif; roles, dates,
   counts and controls are in the sans.
3. **One accent, one warm note.** Sapphire carries links, focus and primary actions. Ruby is rare: rejection, deletion,
   the selected filter, and the small jewels in the ornament. Never use ruby for a primary action.
4. **Everything comes from tokens.** No hex values outside `sapphire.css`. Tints use
   `color-mix(in srgb, var(--token) N%, transparent)`, never new hues.
5. **Works in light and dark, at 375px, with a keyboard.** Check all three before calling a feature done.

## 2. Color

Tokens (light / dark values live in `sapphire.css`):

| Token | Use |
|---|---|
| `--bg` | Page background (silvery paper / deep sapphire) |
| `--surface` | Panels, inputs, dialogs |
| `--surface-2` | Sidebar, hover fills |
| `--border` / `--border-strong` / `--border-input` | Row dividers / panel and button outlines / input outlines |
| `--text` / `--text-muted` | Body text / secondary text and labels |
| `--accent` | Links, focus rings, active sort |
| `--primary-bg` / `--primary-text` / `--primary-border` | The one main button per view (sapphire in light, silver in dark) |
| `--ruby` (`--danger`) | Rejected, delete, errors, ornament jewels, selected-filter bar |
| `--silver` | Ornament lines (through `--orn-color`) |

**Status colors** climb a sapphire scale as an application gets further:

| Status | Look |
|---|---|
| Applied | Silver outline on the surface |
| OA | Pale sapphire |
| Interview | Mid sapphire |
| Offer | Solid sapphire (light) / pale silver-blue (dark) |
| Likely ghosted | Faded pewter |
| Rejected | Ruby |

Each status has `--st-<name>-bg`, `--st-<name>` (text) and `--st-<name>-line` (rule). Put the
class `st-<name>` on an element and it gets `--bg-st`, `--fg-st` and `--ln-st` to use. Don't
reference the raw status tokens in new components.

**Charts** use `--hit-oa`, `--hit-interview`, `--hit-offer` (one sapphire ramp, light to dark),
`--miss` and `--wait` (hatched). A new chart reuses these; ask before adding a series color.

## 3. Typography

Three bundled fonts (SIL OFL, in `shared/themes/sapphire/`; nothing loads from the web):

| Token | Font | Use |
|---|---|---|
| `--font-display` | Cormorant Garamond (300–700, italic) | Headings, company names, wordmark, spaced-capital labels |
| `--font` | Figtree (300–900) | Everything else: body, table data, buttons, inputs |
| `--font-script` | Pinyon Script | The "P" monogram only. Never for text. |

**Scale.** Pick from this list; don't invent sizes in between.

| Size | Role | Style |
|---|---|---|
| 48px | Page title (`.main-head h1`) | Serif 500, line-height 1 (36px on phones) |
| 42px | Sign-in title | Serif 500 |
| 30px | Section and dialog titles | Serif 500 |
| 27px / 22px | Wordmark (dashboard / popup) | Serif 600 |
| 18px | Subtitle and tagline | Serif italic, muted, old-style numbers |
| 17.5px | Company names in tables (16px in the popup) | Serif 600, lining numbers |
| 14px | Body, roles, inputs | Sans 400 |
| 13.5px | Dates, filters, menus | Sans |
| 12.5px / 12px | Notes, meta, "41d ago" | Sans, muted |
| 11.5px | Labels: column headers, eyebrows, form labels, card titles | Serif 700, uppercase, letter-spacing .16–.2em |
| 10.5px | Status tags | Sans 600, uppercase, letter-spacing .1em |
| 12px | Primary button | Sans 600, uppercase, letter-spacing .12em |

**Numbers.**
- Wherever numbers line up in a column or count (tables, sidebar counts, badges), add the class
  `num` for lining, fixed-width digits.
- Inside italic serif sentences (subtitles), use old-style numbers: `.subtitle .num` does this.

**Labels.** The fonts carry no true small caps, so never use `font-variant: small-caps` (the browser
fakes it badly). Use spaced capitals: the `.eyebrow` class, or `.caps` from `base.css`.

**Other rules.**
- Headings use `text-wrap: balance`.
- Long single-line values (roles, file names) truncate with an ellipsis and a `title` tooltip.
- Write copy plainly, in sentence case ("Add application", not "Add Application").

## 4. Ornament

Everything is CSS, opt-in by class, and in `sapphire-ornaments.css`:

| Class | What it draws | Use on |
|---|---|---|
| `.ornate` | Inner frame broken at the corners, with a ringed ruby rosette in each corner | Main panels: tables, results, dialogs, the sign-in card, the filter menu |
| `.ornate.light` | One continuous inner rule, no rosettes | Small cards (popup) |
| `.orn-rule` | Two hairlines meeting an open lozenge with a ruby jewel (`<hr className="orn-rule" />`) | Between sidebar sections, under the sign-in title |
| `.eyebrow` | Spaced-capital label followed by a hairline | Section labels, fieldset legends |
| `.monogram` | Double ring around the script "P" | Brand mark only |
| status tags | Fine inner rule inside the box | Automatic on `.status-pill` / `.status-select` |

Knobs at the top of the file: `--orn-color`, `--orn-inset` (7px, measured from the outer edge of
the border), `--orn-gap`, `--orn-rosette` (0 hides rosettes) and `--orn-jewel` (set it to
`var(--orn-color)` for all-silver).

**Rules.**
- At most one `.ornate` frame around any given content: never nest framed panels.
- An `.ornate` panel needs a 1px border (`.panel` has one) and at least 14px of padding.
- **Content must not reach the frame.** Anything that can be wider than the panel goes inside
  `<div className="scroll-x">`, never with `overflow` on the panel itself.
- Rosettes and lines are geometric: don't add drawn flourishes, icons-as-decoration, emoji or
  dingbat characters.
- If a new decoration is needed, add it to the ornaments file behind a class so it can be removed
  in one place.

## 5. Components

- **Panel** (`.panel`): surface, 1px `--border-strong`, `--radius` (4px), `--shadow-card`, 22×24px
  padding. Add `.ornate` for the frame.
- **Buttons** (`.btn`): sans 500 with a 3px radius.
  - `.btn-primary`: one per view, uppercase with spaced letters.
  - `.btn-ghost`: secondary actions in rows.
  - `.btn-danger`: the confirm step of a delete.
  - Deleting always asks first (Delete → Delete / Keep).
- **Status tag** (`.status-select` in tables and the popup, `.status-pill` for read-only): square
  box, spaced capitals, inner rule, CSS arrow. Never round it.
- **Checkbox** (`.check`): a square box; when checked it shows a sapphire square inset inside it.
  Use for multi-select filters.
- **Segmented control** (`.segmented`): a row of labelled radio buttons for one-of-few choices
  (e.g. Applied: any time / 7 / 30 / 90 days).
- **Chip** (`.chip`): a square removable filter tag with a CSS × that turns ruby on hover. Show
  active filters as chips with a "Clear all" link.
- **Drop-down menu**: use `<details>` with a `.btn` summary and an `.ornate` panel. It closes on an
  outside click or Escape (see `FilterMenu` in the dashboard).
- **Dialog**: a native `<dialog>` opened with `showModal()`, `.panel.ornate`, with a 30px serif
  title and form labels as spaced capitals. Escape and Cancel close it.
- **Tables** (`.apps`):
  - Headers are spaced capitals, and clicking one sorts (`aria-sort`).
  - Rows have 11px of vertical padding and 1px `--border` dividers, with a faint accent tint on hover.
  - Row actions only appear on hover or keyboard focus (`.on-hover`), but stay visible on touch screens.
- **Sidebar filter** (`.filter`): label + count. Selected state is a surface fill with a 2px ruby
  bar on the left.
- **Status marker** (`.dot.st-<name>`): a small diamond in the status colors. Use it in lists and
  chips, not tags.

## 6. Layout

- **Dashboard:** a 248px sidebar (sticky, `--surface-2`) and a main column (max 1240px, 36px side
  padding, 20px vertical rhythm between blocks).
- **Popup:** 380px wide, 14px padding, cards stacked 8px apart.
- **Breakpoints:**
  - ≤1180px hides the Source column.
  - 761–1000px also hides Resume.
  - ≤760px turns the sidebar into a top bar with a filter row you can swipe sideways. Table rows
    become cards and the toolbar stacks.
  - Hide less useful columns before letting the table scroll.
- **Sorting:** the useful sorts are also in the sort menu, because phones have no column headers.
  When adding a sortable column people will want on a phone, add it to `SORT_OPTIONS` too.

## 7. Motion

- Only small, quick motion: dialogs and menus rise 6px and fade in over 150–180ms.
- Animate only `transform` and `opacity`, always inside
  `@media (prefers-reduced-motion: no-preference)`.
- No decorative motion, and no counters that tick up.

## 8. Accessibility

- Keep the global `:focus-visible` ring (2px `--accent`). Custom controls must show it.
- Every control has a visible label or an `aria-label`.
- Use `.sr-only` for labels that are hidden but still read aloud. A `.sr-only` element inside a
  scroll area needs a positioned parent (the `.scroll-x` class already is one).
- Status is never shown by color alone: tags have text, and markers sit next to a label.
- Check contrast in both light and dark when adding a token pairing; body text needs at least
  4.5:1 against its background.
- Keyboard: `/` focuses search, Escape closes menus and dialogs, and filters are real checkboxes and radio buttons.

## 9. Checklist for a new feature

1. Use existing tokens, classes and the type scale; add a token to `sapphire.css` only if nothing
   fits, with light and dark values.
2. Serif for names and headings, sans for data, spaced capitals for labels.
3. Frame main panels with `.ornate`; keep wide content in `.scroll-x`.
4. Ruby only for rejection, deletion, errors and the ornament jewels.
5. Check light, dark, 375px, a ~900px window, keyboard only, and `prefers-reduced-motion`.
6. Take screenshots (`extension/e2e/e2e.py` saves them to `extension/e2e/shots-<browser>/`) and
   look at them before merging.
