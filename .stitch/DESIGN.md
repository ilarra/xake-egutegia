---
name: xake.app
colors:
  background: '#ffffff'
  on-background: '#111614'
  surface: '#ffffff'
  surface-bright: '#ffffff'
  surface-dim: '#dfe4e0'
  surface-container-lowest: '#ffffff'
  surface-container-low: '#f7f9f8'
  surface-container: '#f4f6f5'
  surface-container-high: '#eaf0ed'
  surface-container-highest: '#dfe4e0'
  surface-variant: '#f4f6f5'
  on-surface: '#111614'
  on-surface-variant: '#3a4640'
  inverse-surface: '#082d20'
  inverse-on-surface: '#f7faf8'
  outline: '#525d57'
  outline-variant: '#dfe4e0'
  surface-tint: '#0e543a'
  primary: '#0e543a'
  on-primary: '#ffffff'
  primary-container: '#eaf4ef'
  on-primary-container: '#0b4630'
  inverse-primary: '#5cd098'
  secondary: '#082d20'
  on-secondary: '#f7faf8'
  secondary-container: '#052016'
  on-secondary-container: '#bed7ca'
  tertiary: '#d47710'
  on-tertiary: '#170e02'
  tertiary-container: '#fdf3e2'
  on-tertiary-container: '#8c4602'
  error: '#a63217'
  on-error: '#ffffff'
  error-container: '#fdeee9'
  on-error-container: '#8c1d18'
  primary-fixed: '#eaf4ef'
  primary-fixed-dim: '#c8d5cd'
  on-primary-fixed: '#082d20'
  on-primary-fixed-variant: '#0b4630'
  secondary-fixed: '#e6f4ec'
  secondary-fixed-dim: '#b5dec6'
  on-secondary-fixed: '#0b3b2a'
  on-secondary-fixed-variant: '#3a4640'
  tertiary-fixed: '#fdf3e2'
  tertiary-fixed-dim: '#ebcb95'
  on-tertiary-fixed: '#170e02'
  on-tertiary-fixed-variant: '#8c4602'
typography:
  display-lg:
    fontFamily: Fraunces
    fontSize: 38px
    fontWeight: '800'
    lineHeight: 41px
    letterSpacing: -0.028em
  brand-word:
    fontFamily: Fraunces
    fontSize: 25px
    fontWeight: '800'
    lineHeight: 25px
    letterSpacing: -0.03em
  date-day:
    fontFamily: Fraunces
    fontSize: 23px
    fontWeight: '800'
    lineHeight: 23px
    letterSpacing: -0.03em
  headline-md:
    fontFamily: Fraunces
    fontSize: 17px
    fontWeight: '700'
    lineHeight: 21px
    letterSpacing: -0.015em
  body-base:
    fontFamily: DM Sans
    fontSize: 15px
    fontWeight: '400'
    lineHeight: 22.5px
    letterSpacing: '0'
  body-bold:
    fontFamily: DM Sans
    fontSize: 15px
    fontWeight: '600'
    lineHeight: 22.5px
    letterSpacing: '0'
  label-sm:
    fontFamily: DM Sans
    fontSize: 13px
    fontWeight: '600'
    lineHeight: 18px
    letterSpacing: '0'
rounded:
  xs: 4px
  sm: 6px
  DEFAULT: 6px
  md: 8px
  lg: 12px
  full: 999px
spacing:
  unit: 4px
  xs: 4px
  sm: 8px
  md: 16px
  lg: 24px
  xl: 32px
  gutter: 16px
  margin-mobile: 20px
  margin-desktop: 20px
  max-width: 1080px
---

# Design System: xake.app

## 1. Visual Theme & Atmosphere

**xake.app** pairs a crisp, subtractive gallery light ground with the authority of a classic chess tournament hall. Rather than boxing every tournament into floating gray cards or piling on decorative badges, the interface borrows the quiet discipline of a printed tournament score-sheet and an editorial calendar: pure white paper, hairline rules, bold tabular numerals, and underlined typographic links that let tournament dates, towns, ratings, and posters breathe.

Anchoring the top of every page is a rich **Deep Tournament Baize** masthead—a dark forest-felt band edged with a single 2px **Tournament Clock Amber** rule. That architectural contrast separates controls from content in one stroke: filtering, location, language (EU/ES), and theme live compactly inside the baize command band, while the main canvas stays open, calm, and scannable in both light mode and its deep-forest dark counterpart.

## 2. Color Palette & Roles

### Primary Foundation
- **Gallery Paper White (`#ffffff`)** — Primary page background (`--bg`) and surface (`--surface`) in light mode, maximizing contrast for dense calendar and standings data.
- **Chalk Mist (`#f4f6f5`)** — Subtle recessed surface (`--surface-subtle`) for inputs, footer bands, summary callouts, and collapsible today drawers; **Whisper Fog (`#f7f9f8`)** serves as gentle row hover (`--surface-hover`).
- **Deep Tournament Baize (`#082d20`)** — Masthead background, territory hub hero backdrop, and active section pill fill; paired with **Recessed Felt (`#052016`)** for inset dark filter controls and segmented toggles.
- **Score-Sheet Hairline (`#dfe4e0`)** — Primary structural divider (`--border`) separating fixture rows, tables, and panels; **Slate Rule (`#bcc6bf`)** strengthens interactive borders and button outlines (`--border-strong`).
- **Dark Mode Counterpart** — Deep nocturnal forest ground **Obsidian Baize (`#08110d`)**, elevated card surface **Pine Slate (`#0d1914`)**, subtle fill **Forest Tint (`#13231c`)**, and muted pine rules (`#20362c` / `#315244`).

### Accent & Interactive
- **Tournament Baize Green (`#0e543a`)** — Primary interactive brand accent (`--accent`) for primary buttons, live-round indicators, map dots for standard tournaments, cadence bars, and focus rings; darkens to **Deep Club Green (`#093e2a`)** on hover.
- **Club Ink Green (`#0b4630`)** — Accessible inline-link and active-metadata color (`--accent-ink`) on light surfaces, backed by **Mint Wash (`#eaf4ef`)** for soft tinted banners and push-notification pills.
- **Tournament Clock Amber (`#d47710`)** — Restrained single focal accent reserved for high-intent CTAs (weekly newsletter button, primary modal action), the 2px masthead underline, FIDE ELO markers, active tab indicators, and pinned-player highlights; deepens to **Burnished Amber (`#bc6609`)** on hover, with **Warm Amber Ink (`#8c4602`)** for readable amber text on white and **Amber Parchment (`#fdf3e2`)** / **Honey Rule (`#ebcb95`)** for tinted callouts.
- **Dark Mode Accents** — Brightens to **Emerald Felt (`#5cd098`)** / **Mint Glow (`#6ee0aa`)** for primary actions and **Warm Clock Gold (`#eb9b34`)** / **Soft Gold Text (`#f5b454`)** for focal highlights, keeping text contrast crisp on dark pine surfaces.

### Typography & Text Hierarchy
- **Charcoal Ink (`#111614`)** — Primary headings, tournament titles, date numerals, and high-priority values (`--ink`).
- **Pine Slate Ink (`#3a4640`)** — Secondary prose, tournament summaries, and metadata rows (`--ink-secondary`).
- **Muted Moss (`#525d57`)** — Tertiary labels, timestamps, distances, counts, and footer credits (`--ink-muted`).
- **Baize Ivory (`#f7faf8`) & Sage Mist (`#bed7ca`)** — High-contrast primary and muted text colors on the dark baize masthead.
- **Dark Mode Text** — **Crisp Off-White (`#edf3ef`)**, **Soft Sage (`#bacbc1`)**, and **Muted Lichen (`#93aa9e`)**.

### Functional States
- **Registration Urgency / Error (`#a63217`)** — Terracotta rust (`--warn`) for approaching registration deadlines, extended-radius notices, and destructive actions; paired with **Blush Clay (`#fdeee9`)** fill and **Terracotta Border (`#f3c4b9`)** (consolidated with banner error `#8c1d18` / `#fdecec`). Dark mode shifts to **Coral Alert (`#f4866b`)**.
- **Confirmation / Success (`#0b3b2a`)** — Deep forest text on **Pale Mint (`#e6f4ec`)** with `#b5dec6` hairline border (dark mode `#c5f0d8` on `#133526`).
- **Data Visualization Neutrals** — Cartographic sea (`#eaf0ed` / dark `#0b1812`), land (`#f9fbfa` / dark `#11221b`), dashed provincial borders (`#d0dbd4`), and coastal stroke (`#8ca396`).

## 3. Typography Rules

### Hierarchy & Weights
The design enforces a strict **2-font pairing** loaded from Google Fonts with zero third typeface:
- **Display & Editorial Serif — `Fraunces` (optical size 9–144, weights 600–800):** Expressive, warm soft-serif with tight negative tracking that gives chess titles, the `xake.app` wordmark, month section dividers, and oversized calendar date numbers unmistakable publication character.
- **Functional UI & Data Sans — `DM Sans` (optical size 9–40, weights 400–700):** Clean geometric-humanist sans-serif used for every control, filter, table cell, body summary, and SVG chart label.

| Role | Font | Size | Weight | Line Height | Letter Spacing | Usage |
|:---|:---|:---|:---|:---|:---|:---|
| **Detail / Hub Title** | Fraunces | `clamp(1.7rem, 3.2vw, 2.35rem)` (27–38px) | 800 (ExtraBold) | 1.08 | `-0.028em` | Tournament detail & territory hub H1 |
| **Brand Wordmark** | Fraunces | `1.55rem` (~25px) | 800 (ExtraBold) | 1.0 | `-0.03em` | Masthead `xake.app` logo |
| **Calendar Date Day** | Fraunces | `1.45rem` (~23px) / `1.0625rem` range | 800 (ExtraBold) | 1.0 | `-0.03em` | Architectural date column on fixture rows |
| **Section / Card Heading** | Fraunces | `1.0625rem` (17px) | 700 (Bold) | 1.25 | `-0.015em` | Month headers, tournament row titles, modal & standings headings |
| **Body Copy** | DM Sans | `0.9375rem` (15px) | 400–600 | 1.5–1.55 | `0` | Summaries, tabs, definition list values, privacy prose |
| **UI & Metadata (`--text-sm`)** | DM Sans | `0.8125rem` (13px) | 500–700 | 1.3–1.45 | `0` | Controls, metadata rows, standings tables, buttons, footer |

### Spacing Principles
- **Strict 3-Size Body Scale:** Virtually all interface text collapses to just three sizes (`17px` headings, `15px` body, `13px` controls/metadata), eliminating visual jitter across dense listings.
- **Tabular Numerals Everywhere:** `font-variant-numeric: tabular-nums` is systematically applied to dates, distances, ELO ranges, round standings, points, counts, and form controls so columns align like a printed pairing sheet.
- **Editorial Measure:** Summaries and prose cap at `max-width: 65ch` (`48–60ch` for callouts and empty states) to preserve comfortable reading length.

## 4. Component Stylings

### Buttons
- **Shape:** Crisp `6px` corners (`--radius-sm`), communicating disciplined utility rather than playful pill softness (pills `999px` are reserved specifically for live-round section selectors and push-alert toggles).
- **Focal CTA (`.btn-amber`):** Solid **Tournament Clock Amber** fill (`#d47710`) with high-contrast dark espresso text (`#170e02`), `36px` height, `0 15px` horizontal padding, `700` weight. Used sparingly—once in the filter rail for the newsletter CTA and for primary modal confirmations.
- **Primary Brand (`.btn-primary`, `.btn-live`):** Solid **Tournament Baize Green** (`#0e543a`) with white text (`#081811` in dark mode).
- **Default / Secondary (`.btn`):** Flat white surface with `1px solid` Slate Rule border (`#bcc6bf`), shifting to Chalk Mist (`#f4f6f5`) on hover.
- **Ghost & Understated Utility Actions (`.btn-ghost`, `.utility-action`):** Borderless underlined text links (`text-underline-offset: 3px`) deliberately used instead of button walls for secondary actions.
- **Transitions:** Uniform `150–160ms cubic-bezier(0.22, 1, 0.36, 1)` color/border/background transitions.

### Cards & Subtractive Score-Sheet Rows
- **No Floating Box Clutter:** Tournament rows (`.fixture-card`), detail views (`.detail-card`), and standings sections (`.standings-block`) sit directly on the page canvas with transparent backgrounds, zero box-shadows, and `0` border-radius—separated solely by `1px solid var(--border)` rules and `1.5px solid var(--ink)` month/section anchor rules.
- **Fixture Row Anatomy:** 3-column CSS Grid (`74px` right-ruled date column, `58×78px` `4px`-rounded poster thumbnail, fluid `1fr` body) with `16px` gap and `16px 8px` padding. Full-row click area via an `::after` stretched link on the title while interactive child controls float at `z-index: 2`.
- **Live & State Accents:** Currently running tournaments gain an inset `3px` left baize bar (`box-shadow: inset 3px 0 0 var(--accent)`), while finished-today entries dim to `0.72` opacity (restoring to `1` on hover) or tuck into a subtle `Chalk Mist` collapsible `<details>` drawer.
- **Elevated Exception:** Only the interactive **Live Round Tracking Card** (`.live-tracker-card`) and **Poster Frame** use bordered cards (`8px` radius, `1px` border, and for live tracking a `2.5px` green top accent rule).

### Navigation & Masthead Filter Rail
- **Two-Tier Baize Header:** Top row pairs the `36px` rounded brand mark + `Fraunces` wordmark on the left with compact right-aligned actions: an EU/ES segmented toggle (`.seg-control`), theme toggle, and outlined `Submit tournament` button.
- **Single-Row Filter Rail (`.filter-rail`):** Separated by a subtle translucent white hairline (`rgba(255, 255, 255, 0.16)`), housing dark recessed `36px`-tall controls for origin town + geolocation, driving-distance radius, birth-year input, an expandable `More filters +` drawer button (with amber active-count badge), the focal amber newsletter button pushed `margin-left: auto`, and a quiet `.ics` calendar trigger.
- **Active Filter Highlight:** Any populated rail control swaps to a `Tournament Clock Amber` border with a `16%` amber wash.
- **Secondary Sub-Bar & Footer:** Below the masthead, an underline tab bar (`2px` amber bottom border on `aria-selected="true"`) pairs with a tabular result count and underlined reset action. The footer anchors to the bottom (`margin-top: auto`) on `Chalk Mist` with horizontal province/category hub links.

### Inputs & Forms
- **Masthead Inputs:** Borderless inputs/selects nested inside dark recessed `36px` `.rail-control` shells with white semibold text and `#bed7ca` placeholders.
- **Page Forms (Newsletter & Alerts):** Soft `Chalk Mist` fill (`--surface-subtle`) with `1px solid var(--border-strong)`, `6px` radius, and `9px 12px` padding; on focus they brighten to pure white surface with a green border and `2px` `:focus-visible` outline (`2px` offset; amber inside the masthead).
- **Checkboxes:** Native checkboxes tinted cleanly with `accent-color: var(--accent)` (or `--amber` inside the masthead).

### Domain-Specific Components
- **Subtractive Research-Visuals Overview Band:** A 2-column (`1.35fr / 1fr`) data-viz band directly below the tab bar combining a custom schematic **Euskal Herria SVG Territory Map** (Cantabrian coast, dashed provincial hairlines, interactive clustered town dots colored green for standard and amber for FIDE, plus dashed amber driving-radius circle around the selected origin) with a clickable **Monthly Cadence Bar Chart** (stacked green/amber bars) and a horizontal 4-territory summary strip.
- **Live Round Tracker & Top-5 Standings:** Compact score-sheet tables (`border-collapse: collapse`, tabular points/tiebreaks, `3px` amber left highlight on a pinned player row) paired with a sticky amber-bordered pinned-player summary card and native Web Push subscription pill.
- **Modals & Poster Lightbox:** Native `<dialog>` elements (`12px` radius, `max-width: 520px`, `760px` for poster lightbox) with modern top-layer CSS entry/exit transitions (`@starting-style` + `transition-behavior: allow-discrete`, `200ms` fade + subtle `6px` upward settle) and dark baize-tinted backdrops (`rgba(5, 18, 12, 0.62)` / `0.84`), honoring `prefers-reduced-motion`.

## 5. Layout Principles

### Grid & Structure
- **Centered Editorial Container:** `max-width: 1080px` with `20px` horizontal edge padding across all views.
- **Asymmetric Content Grids:**
  - Overview visuals: `1.35fr` map / `1fr` monthly cadence (`24px` gap), collapsing to 1 column at `820px`.
  - Tournament detail page: fluid `1fr` editorial sheet + `316px` right sidebar (poster + venue map, `36px` gap), stacking at `840px`.
  - Newsletter signup: `1.45fr` form / `0.85fr` sticky editorial art sidebar (`44px` gap), stacking at `860px`.
  - Standings & form fields: 2-column grids collapsing to 1 column at `680px` / `640px`.
- **Responsive Breakpoints:** Desktop-first progressive collapse at `980px` (filter rail wraps), `860px` / `840px` / `820px` (two-column splits stack), `680px` (mobile compact filter summary bar + collapsible visual band + 2-column fixture row hiding the left date block in favor of an inline date), `640px` / `560px` / `520px` (single-column forms, definition lists, and tightened live tables).

### Whitespace Strategy
- **4px Base Rhythm:** Spacing steps cleanly through `4px`, `8px`, `12px`, `16px`, `20px`, `24px`, `32px`, and `44–56px` page bottom breathing room.
- **Line-Driven Separation:** Because cards are unboxed, whitespace and `1px` hairlines carry all hierarchy: `30px` between month groups, `16px` vertical rhythm inside rows, and `24–28px` between major detail sections separated by `1.5px` ink rules.

### Alignment & Visual Balance
- **Left-Aligned Architectural Rigor:** Virtually all content—including headings, date numerals, forms, and tables—is left-aligned on strong vertical axes. Only empty states and numeric table columns (`Pts`, `Res`, `TB`) center.
- **Editorial Restraint:** Metadata items use plain typography with subtle `6px` status dots (amber for FIDE, green for live) rather than heavy pill badges, preventing visual noise even when rows carry ratings, sections, birth-year cohorts, and previous-edition stats.

### Responsive Behavior & Touch
- **Mobile Collapse Without Clutter:** Below `680px`, the full filter rail condenses into a single dark summary chip (`Oñati · Iragazkiak`) beside the amber newsletter CTA, and the map/chart band folds behind a clean disclosure toggle so tournament rows appear immediately above the fold.
- **Touch & Motion Accessibility:** Interactive controls maintain `34–36px` heights (full-width CTAs on narrow mobile), horizontal table overflow uses smooth touch scrolling, and `@media (prefers-reduced-motion: reduce)` collapses transitions and smooth scrolling cleanly.

## 6. Design System Notes for Stitch Generation

### Language to Use
Describe screens as a **subtractive editorial chess tournament calendar** with a **printed score-sheet aesthetic**, **crisp pure-white gallery paper canvas**, **hairline rules instead of boxed cards**, a **Deep Tournament Baize dark green masthead anchored by a 2px amber rule**, **Fraunces expressive editorial serif headings paired with DM Sans tabular data**, and **restrained Tournament Clock Amber focal CTAs**. Emphasize zero drop-shadows, high typographic density without clutter, and effortless scannability.

### Color References
- **Page Ground:** Gallery Paper White (`#ffffff`) with Chalk Mist (`#f4f6f5`) subtle fills and Score-Sheet Hairline (`#dfe4e0`) dividers.
- **Header / Hero Band:** Deep Tournament Baize (`#082d20`) with Recessed Felt (`#052016`) controls, Baize Ivory (`#f7faf8`) text, and Sage Mist (`#bed7ca`) secondary labels.
- **Primary Brand Interactive:** Tournament Baize Green (`#0e543a`) and Club Ink Green (`#0b4630`) links.
- **Single Focal Accent:** Tournament Clock Amber (`#d47710`) with dark espresso text (`#170e02`) for primary CTAs and FIDE ELO indicators; Warm Amber Ink (`#8c4602`) for text badges.
- **Urgency / Deadlines:** Terracotta Rust (`#a63217`) on Blush Clay (`#fdeee9`).
- **Dark Mode:** Obsidian Baize (`#08110d`) background, Pine Slate (`#0d1914`) cards, Emerald Felt (`#5cd098`) accent, Warm Clock Gold (`#eb9b34`) focal accent.

### Component Prompts
- **Tournament Calendar Listing:** *"Create a subtractive editorial chess calendar on a pure white `#ffffff` ground (`1080px` max width). Top it with a Deep Tournament Baize (`#082d20`) masthead bordered below by a 2px Tournament Clock Amber (`#d47710`) line, containing a bold Fraunces `xake.app` wordmark, EU/ES language toggle, and a single horizontal row of dark recessed `#052016` filter controls plus one solid amber CTA button on the right. Below the header, show an unboxed list grouped by Fraunces month headings with `1.5px` charcoal rules; each row uses a 3-column layout—an open left date column with bold tabular Fraunces numerals and a right hairline divider, a `58×78px` tournament poster thumbnail, and a clean typographic stack of title, town, driving distance, FIDE amber dot indicator, and underlined green links—separated only by `1px` `#dfe4e0` lines with no card boxes or shadows."*
- **Territory Hub Hero & Overview Data Viz:** *"Design a territory hub header as a `12px`-rounded Deep Tournament Baize (`#082d20`) editorial banner with a subtle dark gradient over chess baize photography, large bold white Fraunces display heading, sage intro copy, an amber primary button, and underlined white utility links. Below it, place an unboxed 2-column research-visuals strip with a minimal schematic Basque territory SVG map (pale sage sea `#eaf0ed`, near-white land `#f9fbfa`, green standard dots and amber FIDE dots) beside a compact monthly stacked bar chart and a 4-province hairline count strip."*
- **Live Round Tracker Card:** *"Create a tournament live-round tracking card on white `#ffffff` with a `1px` `#dfe4e0` border, `8px` corners, and a `2.5px` Tournament Baize Green (`#0e543a`) top accent rule. Include a Fraunces heading with a green live dot, rounded pill toggles for tournament sections, a mint-tinted push notification pill, a compact player-pin search input, and a crisp border-collapsed pairings table using DM Sans tabular numerals where the pinned player's row is highlighted with an Amber Parchment (`#fdf3e2`) fill and a `3px` amber left bar."*

### Incremental Iteration
When refining screens in this system:
1. **Subtract before adding:** Remove gray card boxes, drop shadows, and pill cages around metadata first—let `1px` hairlines, tabular alignment, and typography carry the structure.
2. **Guard the amber budget:** Keep Tournament Clock Amber (`#d47710`) strictly for the primary CTA, FIDE ELO markers, active indicators, and the masthead accent line; route everything else through Tournament Baize Green (`#0e543a`) and neutral ink.
3. **Preserve numeric clarity:** Always check that dates, distances, ELO spans, and standings remain aligned with tabular numerals and concise 13px/15px/17px sizing across desktop and `680px` mobile layouts.
