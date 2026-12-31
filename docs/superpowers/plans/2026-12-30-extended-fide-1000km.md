# Extended FIDE Tournaments (1,000 km Radius) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an opt-in, lazy-loaded dataset of open, individual FIDE-rated tournaments (Standard, Rapid, Blitz) within a 1,000 km straight-line radius of Oñati across 10 country codes (`ES`, `FR`, `PT`, `AD`, `MC`, `CH`, `IT`, `LU`, `BE`, `GB`), completely hidden by default and isolated from local Basque/Navarra feeds.

**Architecture:** A standalone Node 22+ sync pipeline (`scripts/sync-extended-fide.mjs` + focused helpers under `scripts/extended/`) ingests FEDA, FFE, and FIDE (13 federations) with optional `info64`/`torneosdeajedrez` enrichment, Nominatim geocoding cache, open-individual noise filtering, and cross-source/local deduplication into `data/extended-fide.json`. `scripts/build-dataset.mjs` validates and emits minified `public/tournaments-extended.json` and `src/generated/tournaments-extended.json`. The homepage lazily fetches `/tournaments-extended.json` once on demand when the user selects an extended distance (`250`/`500`/`1000`/`extended-all`) or arrives via an extended URL (`extended=1`, `km > 120`, `country=<CC>`), leaving `eloOnly` untouched (Option A) and keeping local non-FIDE events visible alongside extended FIDE opens.

**Tech Stack:** Astro 5, TypeScript (strict), Node 22+ ESM (zero new runtime npm dependencies), Vitest, Cloudflare Pages Functions / Node HTTP server (`src/server.ts`), Vanilla CSS.

**Spec:** [docs/superpowers/specs/2026-12-30-extended-fide-1000km-design.md](../specs/2026-12-30-extended-fide-1000km-design.md)

## Global Constraints

- **Zero new runtime npm dependencies:** use built-in `fetch`, `node:https` (HTTP/1.1 for `info64.org`), and `node:fs`.
- **Geography & origin:** Oñati origin `43.0342°N, -2.4136°E`; 1,000 km straight-line radius gate; exactly 10 country codes (`ES`, `FR`, `PT`, `AD`, `MC`, `CH`, `IT`, `LU`, `BE`, `GB`) covering 13 FIDE federations (`ESP`, `FRA`, `POR`, `AND`, `MCO`, `SUI`, `ITA`, `LUX`, `BEL`, `ENG`, `WAL`, `JCI`, `GCI`). Local records omit `country` and map `province === 'Iparralde'` to `'FR'`, otherwise `'ES'`.
- **Strict isolation:** never modify `vault/projects/julen-xake/`, `Xake Torneos` Google Calendar, `xake_public_sync.py`, weekly newsletter digests, or WhatsApp communities. Never add extended files under `data/tournaments/`. Never add a new `.github/workflows/` cron commit-back workflow.
- **Zero default bloat:** initial page load on `/` must never inline extended data or fetch `/tournaments-extended.json` when `includeExtended === false`.
- **Option A (`eloOnly` independence):** extended distance options set `includeExtended = true` and leave `eloOnly` untouched; selecting a local option resets `includeExtended = false` and `country = null` while leaving `eloOnly` untouched.
- **Never emit `/t/<slug>` for extended events:** extended cards and extended ICS entries must link directly to verified `http://` or `https://` `source_url` (never `drive.google.com`).
- **Never fabricate coordinates:** skip and log unresolved or placeholder cities (`various`, `clubes`, empty); respect Nominatim `<= 1 req/s` with identifying `User-Agent: xake.app tournament sync (mailto:xakeegutegia@gmail.com)`.
- **No unprompted git commits/pushes:** follow `~/hub/AGENTS.md` — commit or push only when explicitly asked by the user.

## Review Focus

1. **Stale/failed lazy load on scope toggle:** if `/tournaments-extended.json` fails to load, local results stay visible with a non-blocking EU/ES error banner and the next scope toggle retries; if the user switches back to local before an in-flight fetch resolves, the resolved payload caches in memory without rendering extended cards into local view. *(Pinned in Task 4: `tests/extended-ui.test.ts`)*
2. **Unsafe or malformed extended URLs/dates:** `build-dataset.mjs` rejects extended records missing `http://`/`https://` `source_url`, containing `drive.google.com`, or having `date_end < date_start`; `renderExtendedCardLinks` never emits `javascript:` or `/t/<slug>` links. *(Pinned in Task 2: `tests/build-dataset.test.ts` & Task 4: `tests/extended-ui.test.ts`)*
3. **Cross-source duplicates vs distinct rating sections:** two feeds reporting the same tournament collapse into one record using URL priority (`official > info64 > FFE > torneosdeajedrez/chess-results > FIDE`), while distinct rating sections on the same date & city (`Open A` vs `Open B`, `U1800` vs `U2200`, `Principal` vs `U1600`) remain separate records. *(Pinned in Task 5: `tests/extended-classify-dedupe.test.ts`)*
4. **Restricted pools with `"Open"` in title & youth filter isolation:** `"Open Senior +50"`, `"Open Femenino"`, `"Open Universitario"`, FEDA `femenino` flag, and FEDA `edad_min >= 50` are hard-dropped even with `"Open"` in title; unmarked kept opens set `audience: 'open'`, `eligible_categories: ['open']`, `age_data_complete: true` so `birthYear=2016` with `includeOpen=false` excludes them. *(Pinned in Task 1: `tests/filter-and-ics.test.ts` & Task 5: `tests/extended-classify-dedupe.test.ts`)*
5. **1,000 km straight-line vs road-distance boundary:** London (~958 km straight / ~1,226 km road), Milan (~940 km / ~1,203 km), and Brussels (~955 km / ~1,222 km) pass the 1,000 km straight-line dataset gate while Amsterdam (~1,130 km) and Tenerife (~2,060 km) are rejected; selecting `"extended-all"` sets `includeExtended = true, maxKm = null` so London/Milan/Brussels stay visible, whereas `"1000"` caps estimated road distance at `<= 1,000 km`. *(Pinned in Task 1, Task 2 & Task 4)*

---

## File Structure

- **Core Types & Filter (`src/lib/types.ts`, `src/lib/filter.ts`):** `CountryCode`, `TournamentScope`, extended `FilterState`, country resolution, extended filtering (Option A), `km <= 1500` URL round-trip, unconfirmed-card exemption, and `~Xh Ym` drive-time formatting.
- **Dataset Validator & Builder (`scripts/build-dataset.mjs`, `.gitignore`):** validates optional `data/extended-fide.json` with strict allowlist/privacy/radius rules and emits minified `public/tournaments-extended.json` and `src/generated/tournaments-extended.json` (emitting `[]` if absent).
- **ICS, Basque Map & SW (`src/lib/ics.ts`, `functions/calendar.ics.ts`, `src/lib/visuals.ts`, `public/sw.js`):** opt-in extended ICS with external URLs, Basque-only map pin filtering with scope note + full cadence chart, and SW network-first caching for `/tournaments-extended.json`.
- **Frontend UI & Lazy Loader (`src/lib/i18n.ts`, `src/lib/extended-ui.ts`, `src/pages/index.astro`, `src/styles/global.css`):** grouped distance selector, lazy fetch + retry/stale-guard, conditional country pills, extended card rendering without `/t/<slug>`, newsletter CTA param stripping, and Umami events.
- **Sync Pipeline (`scripts/extended/classify.mjs`, `scripts/extended/dedupe.mjs`, `scripts/extended/parsers.mjs`, `scripts/extended/geocode.mjs`, `scripts/sync-extended-fide.mjs`, `package.json`):** modular parsers, noise filtering, eligibility extraction, Nominatim geocoding cache, cross-source & local dedupe, and `npm run sync-extended [--dry-run]`.

---

### Task 1: Extended Types, Country Resolution, Filter Logic & Drive Formatting

**Files:**
- Modify: `src/lib/types.ts`
- Modify: `src/lib/filter.ts`
- Test: `tests/filter-and-ics.test.ts`

**Interfaces:**
- Consumes: `SITE_CONFIG` (`src/lib/config.ts`), existing `Tournament` & `FilterState` shapes.
- Produces:
  - `src/lib/types.ts`: `export type CountryCode = 'ES' | 'FR' | 'PT' | 'AD' | 'MC' | 'CH' | 'IT' | 'LU' | 'BE' | 'GB'`, `export type TournamentScope = 'local' | 'extended'`; optional `scope?: TournamentScope`, `country?: CountryCode`, `fide_event_id?: string | null` on `Tournament`; `includeExtended: boolean` and `country: CountryCode | null` on `FilterState`.
  - `src/lib/filter.ts`:
    - `export const EXTENDED_COUNTRY_CODES: readonly CountryCode[]`
    - `export function resolveTournamentCountry(t: Pick<Tournament, 'country' | 'province'>): CountryCode`
    - `export function isExtendedTournament(t: Pick<Tournament, 'scope'>): boolean`
    - `export function formatDriveEstimate(km: number | null, driveMin: number | null): string`

- [ ] **Step 1: Write failing tests in `tests/filter-and-ics.test.ts`**

Add a `describe('extended FIDE scope filtering, URLs, and formatting', ...)` block asserting:
- Default `filterTournaments(mixedLocalAndExtended, defaultFilterState(), FIXED_TODAY)` excludes `scope: 'extended'` records.
- With `includeExtended: true, eloOnly: false`, BOTH extended FIDE opens AND local non-FIDE events remain visible (**Option A**); setting `eloOnly: true` hides local non-FIDE while keeping FIDE local + extended.
- `resolveTournamentCountry` returns `t.country` when set, `'FR'` for local `province: 'Iparralde'`, and `'ES'` for local Basque/Navarra records; setting `country: 'FR'` returns both extended `FR` opens and local `Iparralde` records while excluding `ES`/`GB`.
- Extended adult open (`audience: 'open'`, `eligible_categories: ['open']`, `age_data_complete: true`) is excluded when `birthYear: 2016, includeOpen: false` and included when `includeOpen: true`.
- `isUnconfirmedContest` returns `false` for a `scope: 'extended'` tournament even when `location: null`, `bases_url: null`, `poster_path: null`, `time_start: null`, `registration_url: null`.
- `parseFilterSearchParams` accepts `km=1000` and `km=1500` (rejects `1501`), auto-enables `includeExtended: true` for `extended=1`, `extended=true`, `km=250` (`> 120`), or `country=fr` (normalized to `'FR'`), keeps `includeExtended: false` for `km=120`, and `serializeFilterSearchParams` emits `extended=1` and `country=<CC>` only when active (round-tripping cleanly).
- Distance boundary: an extended tournament in London (`51.5074, -0.1278`, ~958 km straight-line from Oñati, ~1,226 km road) is included when `{ includeExtended: true, maxKm: null }` (`extended-all`) and excluded when `{ includeExtended: true, maxKm: 1000 }`.
- `formatDriveEstimate(0, 0) === '0 km'`, `formatDriveEstimate(45, 42) === '~45 km · ~42 min'`, `formatDriveEstimate(460, 385) === '~460 km · ~6h 25m'`, `formatDriveEstimate(504, 420) === '~504 km · ~7h'`, `formatDriveEstimate(null, null) === ''`.

- [ ] **Step 2: Run tests to verify failure**

Run: `npx vitest run tests/filter-and-ics.test.ts`
Expected: FAIL (missing `includeExtended`, `country`, `resolveTournamentCountry`, `formatDriveEstimate`).

- [ ] **Step 3: Implement type and filter changes in `src/lib/types.ts` and `src/lib/filter.ts`**

- In `src/lib/types.ts`: add `CountryCode`, `TournamentScope`, optional fields on `Tournament`, and `includeExtended` + `country` on `FilterState`.
- In `src/lib/filter.ts`:
  - Export `EXTENDED_COUNTRY_CODES = ['ES', 'FR', 'PT', 'AD', 'MC', 'CH', 'IT', 'LU', 'BE', 'GB'] as const` and `VALID_COUNTRY_CODES`.
  - Implement `resolveTournamentCountry`, `isExtendedTournament`, `formatDriveEstimate`.
  - Update `defaultFilterState()` with `includeExtended: false, country: null`.
  - Update `isUnconfirmedContest` parameter type to include `scope?: TournamentScope` and return `false` immediately when `t.scope === 'extended'`.
  - Update `filterTournaments`: exclude `t.scope === 'extended'` when `!state.includeExtended`; when `state.country !== null`, require `resolveTournamentCountry(t) === state.country`. Keep `state.eloOnly` check unchanged (Option A).
  - Update `parseFilterSearchParams` (`km <= 1500`; `extended=1|true`; `country` uppercased & validated; auto-set `includeExtended = true` if `maxKm > 120` or valid `country`) and `serializeFilterSearchParams`.

- [ ] **Step 4: Run tests and typecheck**

Run: `npx vitest run tests/filter-and-ics.test.ts && npm run check`
Expected: PASS (all tests green, 0 errors in `astro check`).

---

### Task 2: Extended Dataset Validation & Build Emission (`scripts/build-dataset.mjs`)

**Files:**
- Modify: `scripts/build-dataset.mjs`
- Modify: `.gitignore`
- Create: `tests/build-dataset.test.ts`

**Interfaces:**
- Consumes: `data/tournaments/*.json`, optional `data/extended-fide.json`.
- Produces:
  - `scripts/build-dataset.mjs`:
    - `export const ONATI_LAT = 43.0342`, `export const ONATI_LNG = -2.4136`, `export const EXTENDED_RADIUS_KM = 1000`
    - `export function haversineKm(lat1, lng1, lat2, lng2)`
    - `export function validateRecord(rec, filename, opts?)`
    - `export function validateExtendedRecord(rec, contextLabel)`
    - `export function buildDatasets(opts?: { dataDir?: string; extendedPath?: string; generatedDir?: string; publicDir?: string; quiet?: boolean })`
  - Outputs: `src/generated/tournaments.json`, `public/tournaments.json`, **minified** `public/tournaments-extended.json`, and `src/generated/tournaments-extended.json`.

- [ ] **Step 1: Write failing tests in `tests/build-dataset.test.ts`**

Using temp directories (`fs.mkdtempSync`), test `validateExtendedRecord` and `buildDatasets`:
- When `data/extended-fide.json` is absent, `buildDatasets` succeeds and emits `[]` to both `public/tournaments-extended.json` and `src/generated/tournaments-extended.json`.
- Valid extended record (e.g., London `51.5074, -0.1278`, `country: 'GB'`, `scope: 'extended'`, `elo_rated: true`, `elo_types: ['fide-standard']`, `source_url: 'https://ratings.fide.com/tournament_information.phtml?event=518035'`, `fide_event_id: '518035'`) passes validation, emits minified JSON (no pretty newlines) in `public/tournaments-extended.json`, and normalizes `s1.chess-results.com` URLs.
- Rejects:
  - `scope !== 'extended'` or invalid `country` (e.g. `'NL'`).
  - `elo_rated !== true`, empty `elo_types`, or non-FIDE `'feda'` in `elo_types`.
  - Missing/empty `source_url`, non-`http(s)://` `source_url` (e.g. `javascript:alert(1)`), or any `drive.google.com` URL.
  - Forbidden private key (`notes`, `status`, `drive_url`, `calendar_event_id`).
  - `date_end < date_start`.
  - Coordinates outside wider box (`lat` `[34, 53]`, `lng` `[-10.5, 11]`) OR > 1,000 km straight-line from Oñati (Amsterdam `52.3676, 4.9041` ~1,130 km; Tenerife `28.4636, -16.2518`).
  - Duplicate extended slugs or extended slug colliding with a local tournament slug.

- [ ] **Step 2: Run test to verify failure**

Run: `npx vitest run tests/build-dataset.test.ts`
Expected: FAIL (exports not defined / top-level CLI executes on import).

- [ ] **Step 3: Implement extended validation & dual output in `scripts/build-dataset.mjs` and update `.gitignore`**

- Add `'scope'`, `'country'`, `'fide_event_id'` to `OPTIONAL_KEYS`.
- Implement and export `haversineKm`, `validateRecord` (accepting `{ publicDir }` for poster existence checks), `validateExtendedRecord`, and `buildDatasets(opts)`.
- Guard the CLI entrypoint with `if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))` so Vitest can import cleanly.
- Add `public/tournaments-extended.json` to `.gitignore`.

- [ ] **Step 4: Run tests and `npm run validate-data`**

Run: `npx vitest run tests/build-dataset.test.ts && npm run validate-data`
Expected: PASS; `public/tournaments-extended.json` and `src/generated/tournaments-extended.json` emitted cleanly (`[]` until Task 7 populates data).

---

### Task 3: Opt-in Extended ICS, Basque Overview Map Isolation & Service Worker Caching

**Files:**
- Modify: `src/lib/ics.ts`
- Modify: `functions/calendar.ics.ts`
- Modify: `src/lib/visuals.ts`
- Modify: `public/sw.js`
- Test: `tests/filter-and-ics.test.ts`, `tests/visuals.test.ts`, `tests/pwa.test.ts`

**Interfaces:**
- Consumes: `src/generated/tournaments-extended.json`, `FilterState.includeExtended`, `FilterState.country`, `Tournament.scope`.
- Produces:
  - `src/lib/ics.ts`: `generateIcs` uses external `t.source_url` (validated `^https?://`) as `URL:` and description link for `t.scope === 'extended'`, never `/t/<slug>`.
  - `functions/calendar.ics.ts`: `onRequestGet` stays local-only by default; when `state.includeExtended === true`, merges `extendedTournamentsData as Tournament[]` before calling `filterTournaments`; includes `state.country` in `X-WR-CALNAME` when set.
  - `src/lib/visuals.ts`: `renderOverviewVisualHtml(tournaments, opts)` accepts optional `includeExtended?: boolean`; when `true`, filters map dots to `t.scope !== 'extended'`, suppresses radius ring when `maxKm && maxKm > 150`, renders `<span class="vis-map-scope-note">` (`Euskal Herriko mapa bakarrik` / `Mapa limitado a Euskal Herria`), and keeps `renderMonthlyCadenceSvg` across all matched tournaments.
  - `public/sw.js`: network-first + runtime cache fallback for `/tournaments-extended.json` alongside `/tournaments.json` (keeping `CACHE_VERSION = 'xake-v2'`).

- [ ] **Step 1: Write failing tests in `tests/filter-and-ics.test.ts`, `tests/visuals.test.ts`, and `tests/pwa.test.ts`**

- `tests/filter-and-ics.test.ts`:
  - `generateIcs` with an extended event emits `URL:https://example.org/open-paris` and never `/t/<extended-slug>`.
  - `onRequestGet` for `/calendar.ics` (default) includes local events and excludes extended; with `?extended=1&country=FR` includes `FR` in `X-WR-CALNAME` and accepts extended URL params cleanly.
- `tests/visuals.test.ts`:
  - `renderOverviewVisualHtml([localEvent, londonExtendedEvent], { lang: 'eu', origin: onati, maxKm: 1000, includeExtended: true })` excludes `londonExtendedEvent.slug` from map SVG dots, omits `vis-map-radius` when `maxKm > 150`, includes `'Euskal Herriko mapa bakarrik'` (and `'Mapa limitado a Euskal Herria'` in `'es'`), while monthly cadence bar count includes BOTH local and extended events.
- `tests/pwa.test.ts`:
  - Verify `public/sw.js` contains `'/tournaments-extended.json'` in the same network-first handler as `'/tournaments.json'` and keeps `'xake-v2'`.

- [ ] **Step 2: Run tests to verify failure**

Run: `npx vitest run tests/filter-and-ics.test.ts tests/visuals.test.ts tests/pwa.test.ts`
Expected: FAIL on the new assertions.

- [ ] **Step 3: Implement changes in `src/lib/ics.ts`, `functions/calendar.ics.ts`, `src/lib/visuals.ts`, and `public/sw.js`**

- `src/lib/ics.ts`: resolve `eventUrl` to validated `http(s)://` `t.source_url` when `t.scope === 'extended'`, else `${siteUrl}/t/${t.slug}`; adjust link label (`Webgunea` / `Web oficial` for extended).
- `functions/calendar.ics.ts`: import `extendedTournamentsData from '../src/generated/tournaments-extended.json'`; pass `state.includeExtended ? [...(tournamentsData as Tournament[]), ...(extendedTournamentsData as Tournament[])] : (tournamentsData as Tournament[])` into `filterTournaments`; append `state.country` to `labelParts` when set.
- `src/lib/visuals.ts`: add `includeExtended?: boolean` to `renderOverviewVisualHtml` opts; compute `mapTournaments = includeExtended ? tournaments.filter((t) => t.scope !== 'extended') : tournaments`; pass `maxKm: maxKm && maxKm <= 150 ? maxKm : null` to `renderTerritoryMapSvg`; render localized `.vis-map-scope-note` when `includeExtended` is true; keep `cadenceSvg = renderMonthlyCadenceSvg(tournaments, lang)` across all matched events.
- `public/sw.js`: update `if (url.pathname === '/manifest.webmanifest' || url.pathname === '/tournaments.json' || url.pathname === '/tournaments-extended.json')`.

- [ ] **Step 4: Run tests and typecheck**

Run: `npx vitest run tests/filter-and-ics.test.ts tests/visuals.test.ts tests/pwa.test.ts && npm run check`
Expected: PASS (0 errors).

---

### Task 4: Frontend Extended Scope UI, Lazy Loader, Country Pills, Cards & Styles

**Files:**
- Create: `src/lib/extended-ui.ts`
- Modify: `src/lib/i18n.ts`
- Modify: `src/pages/index.astro`
- Modify: `src/styles/global.css`
- Create: `tests/extended-ui.test.ts`

**Interfaces:**
- Consumes: `EXTENDED_COUNTRY_CODES`, `resolveTournamentCountry`, `formatDriveEstimate`, `serializeFilterSearchParams` (`src/lib/filter.ts`); `COPY` (`src/lib/i18n.ts`); `UMAMI_EVENTS` (`src/lib/analytics.ts`).
- Produces (`src/lib/extended-ui.ts`):
  - `export function resolveMaxKmSelectValue(state: Pick<FilterState, 'includeExtended' | 'maxKm'>): string`
  - `export function applyMaxKmSelectValue(state: FilterState, rawValue: string): FilterState`
  - `export function buildNewsletterHref(state: FilterState, lang: Lang): string`
  - `export function getAvailableCountries(extended: readonly Tournament[]): CountryCode[]`
  - `export function renderExtendedCardLinks(t: Pick<Tournament, 'slug' | 'town' | 'province' | 'country' | 'source_url' | 'fide_event_id'>, lang: Lang): string[]`
  - `export function createExtendedLoader(fetchFn?: typeof fetch): { load: () => Promise<Tournament[]>; getCached: () => Tournament[] | null; isLoading: () => boolean; hasError: () => boolean }`

- [ ] **Step 1: Write failing tests in `tests/extended-ui.test.ts`**

Assert:
- `resolveMaxKmSelectValue`: `{ includeExtended: false, maxKm: null } -> ''`, `{ includeExtended: true, maxKm: null } -> 'extended-all'`, `{ includeExtended: true, maxKm: 500 } -> '500'`, `{ includeExtended: false, maxKm: 75 } -> '75'`.
- `applyMaxKmSelectValue` (**Option A**):
  - Selecting `'500'` or `'extended-all'` sets `includeExtended: true` (`maxKm: 500` or `null`) and preserves `eloOnly: false` AND `eloOnly: true` untouched.
  - Selecting `''` or `'75'` resets `includeExtended: false`, `country: null`, sets `maxKm`, and leaves `eloOnly` untouched.
- `buildNewsletterHref`: strips `extended` and `country`, omits `km` when `km > 120`, keeps `km <= 120`, `origin`, `birthYear`, `elo`, and `lang`.
- `getAvailableCountries`: returns distinct present countries in canonical order `['ES', 'FR', 'PT', 'AD', 'MC', 'CH', 'IT', 'LU', 'BE', 'GB']`.
- `renderExtendedCardLinks`:
  - Returns primary external link to `source_url` (`target="_blank" rel="noopener"`, `data-track-link-type="extended_fide"`) plus secondary `FIDE →` (`https://ratings.fide.com/tournament_information.phtml?event=<id>`, `data-track-link-type="extended_fide_info"`) when `fide_event_id` is present and `source_url` is not `ratings.fide.com`.
  - Omits duplicate secondary FIDE link when `source_url` already points to `ratings.fide.com`.
  - Rejects non-`http(s)://` URLs (e.g. `javascript:alert(1)`) and NEVER outputs `/t/`.
- `createExtendedLoader`:
  - Never calls `fetchFn` until `load()` is invoked.
  - Calls `fetchFn('/tournaments-extended.json')` once; caches result across repeated & concurrent calls.
  - On HTTP error or non-array JSON, rejects/marks `hasError() === true`, leaves cache null, and allows a subsequent `load()` call to retry and succeed.

- [ ] **Step 2: Run test to verify failure**

Run: `npx vitest run tests/extended-ui.test.ts`
Expected: FAIL (`src/lib/extended-ui.ts` not found).

- [ ] **Step 3: Implement `src/lib/i18n.ts`, `src/lib/extended-ui.ts`, `src/pages/index.astro`, and `src/styles/global.css`**

- `src/lib/i18n.ts`: add EU/ES strings:
  - `distanceGroupLocal`: `'Euskal Herria eta ingurua'` / `'Euskal Herria y entorno'`
  - `distanceGroupExtended`: `'Eremu zabaldua (+ FIDE openak ≤ 1.000 km)'` / `'Área ampliada (+ opens FIDE ≤ 1.000 km)'`
  - `distanceAllLocal`: `'Bertako guztiak'` / `'Todos locales'`
  - `distanceExtendedAll`: `'Guztiak (bertakoak + FIDE openak, 1.000 km)'` / `'Todos (locales + opens FIDE, radio 1.000 km)'`
  - `extendedLoading`: `'FIDE openak kargatzen...'` / `'Cargando opens FIDE...'`
  - `extendedLoadError`: `'Ezin izan dira FIDE open zabalduak kargatu. Bertako txapelketak erakusten ari dira.'` / `'No se pudieron cargar los opens FIDE ampliados. Se muestran los torneos locales.'`
  - `countryFilterAria`: `'Iragazi herrialdeka'` / `'Filtrar por país'`
  - `countryAll`: `'Herrialde guztiak'` / `'Todos los países'`
  - `linkOfficialSite`: `'Web ofiziala →'` / `'Web oficial →'`
  - `linkFideInfo`: `'FIDE →'` / `'FIDE →'`
- `src/lib/extended-ui.ts`: implement all 6 exported helpers cleanly.
- `src/pages/index.astro`:
  - Update `#max-km-select` with `<optgroup id="optgroup-local" ...>` (`""`, `"25"`, `"45"`, `"75"`, `"120"`) and `<optgroup id="optgroup-extended" ...>` (`"250"`, `"500"`, `"1000"`, `"extended-all"`). **Pitfall:** do NOT put `data-i18n` on `<optgroup>` (because `BaseLayout.astro` overwrites `textContent`, wiping child `<option>`s); set `optgroup.label` inside `syncControlsFromState()` instead.
  - Add conditional `#country-filter-bar` (hidden unless `state.includeExtended && availableCountries.length > 0`) directly below `.filter-rail`, rendering `All` + country pills for present countries with `aria-pressed` and click delegation.
  - Add `#extended-error-banner` (`role="status"`, hidden unless `extendedLoader.hasError() && state.includeExtended`).
  - Wire lazy loading via `ensureExtendedLoaded()`: triggered only when `state.includeExtended === true` (on initial load if deep-linked, or on `#max-km-select` change). Shows `c.extendedLoading` in `#results-count` while loading; on resolve, re-renders using `state.includeExtended` (so if user switched back to local mid-flight, extended cards are NOT shown).
  - Combine `ALL_TOURNAMENTS` (local) + `(state.includeExtended ? extendedLoader.getCached() || [] : [])` inside `render()`, pass `includeExtended: state.includeExtended` to `renderOverviewVisualHtml`.
  - Update `renderCard()`: use `formatDriveEstimate(t.approx_km, t.approx_drive_min)`; for `t.scope === 'extended'`, render `<span class="tag tag-country">${cc}</span>`, link `<h3>` directly to safe `t.source_url` (`target="_blank" rel="noopener" data-track-link-type="extended_fide"`), skip poster / live links / `Check bases`, and use `renderExtendedCardLinks(t, lang)`.
  - Update `syncUrl()` to use `buildNewsletterHref(state, lang)` for both newsletter CTAs.
  - Update `hasActiveFilters()`, `resetFilters()`, mobile summary, ICS subscribe summary, and `trackFilterApply()` (include `extended: state.includeExtended`; emit `control: 'max_km'` and `control: 'country'`).
- `src/styles/global.css`: add compact dark/light-compatible styles for `.country-filter-bar`, `.tag-country`, `.extended-notice-banner`, and `.vis-map-scope-note`.

- [ ] **Step 4: Run tests, typecheck, and build**

Run: `npx vitest run tests/extended-ui.test.ts && npm run check && npm run build`
Expected: PASS (0 errors; static build succeeds without generating `/t/` pages for extended events).

---

### Task 5: Sync Filtering Rules, Eligibility Parser & Deduplication (`scripts/extended/classify.mjs`, `scripts/extended/dedupe.mjs`)

**Files:**
- Create: `scripts/extended/classify.mjs`
- Create: `scripts/extended/dedupe.mjs`
- Create: `tests/extended-classify-dedupe.test.ts`

**Interfaces:**
- Consumes: `haversineKm`, `ONATI_LAT`, `ONATI_LNG`, `EXTENDED_RADIUS_KM` (`scripts/build-dataset.mjs`).
- Produces:
  - `scripts/extended/classify.mjs`:
    - `export function normalizeText(str: string): string`
    - `export function tokenizeTitle(str: string): Set<string>`
    - `export function jaccardSimilarity(a: Set<string>, b: Set<string>): number`
    - `export function extractSectionSignature(title: string): string | null`
    - `export function mapTimeControl(raw: string | null | undefined): { eloType: 'fide-standard' | 'fide-rapid' | 'fide-blitz' | null; timeControl: 'classical' | 'rapid' | 'blitz' | null }`
    - `export function classifyExtendedCandidate(candidate, opts: { todayISO: string; maxDateISO: string }): { keep: boolean; reason?: string }`
    - `export function extractAgeEligibility(input: { title: string; edadMin?: number | null; edadMax?: number | null; dateStart: string }): { audience: 'youth' | 'open'; eligible_categories: string[]; categories_raw: string[]; min_birth_year: number | null; max_birth_year: number | null; age_data_complete: true }`
  - `scripts/extended/dedupe.mjs`:
    - `export function sourceUrlPriority(url: string | null | undefined): number`
    - `export function mergeCrossSource(candidates): { records: any[]; mergedCount: number }`
    - `export function dedupeAgainstLocal(extendedRecords, localRecords): { records: any[]; droppedCount: number }`
    - `export function toExtendedTournamentRecord(candidate, todayISO: string): object`

- [ ] **Step 1: Write failing tests in `tests/extended-classify-dedupe.test.ts`**

Pin all spec rules from §4.2, §4.4, §5.1.1:
- Date window: drops `date_end < todayISO` and `date_start > today + 12 months`; keeps ongoing/upcoming within 12 months.
- FIDE system: keeps Swiss (`s`); drops round-robin (`r`) and knockout (`k`) unless title explicitly contains `Open`/`Abierto`/`Obert`/`Aberto`.
- Hard drops EVEN with `"Open"` in title: `"Open Senior +50"`, `"Open Veteranos +65"`, `"Open Femenino de Madrid"`, `"London Women Open"`, `"Open Escolar"`, `"Open Universitario"`, FEDA `femenino: true`, FEDA `edad_min: 50`.
- Team/league/internal/norm drops: `"Primera Provincial Rondas 1-3"`, `"Championnat interne"`, `"Taça de Portugal"`, `"4NCL Division 2"`, `"Campionato Italiano a Squadre"`, `"Nationale 2"`, `"GM Norm Invitational"`, `"Torneo Cerrado"`.
- Federation championships: drops `"Campeonato de España Absoluto"` / `"Championnat de France"`; keeps `"Campeonato Open de Asturias"` (not hard-dropped).
- Kept opens & eligibility: `"Open Internacional U1800"` → kept, `audience: 'open'`, `eligible_categories: ['open']`, `age_data_complete: true`; `"Open Sub-16 Primavera"` (2027) → kept, `audience: 'youth'`, `eligible_categories: ['sub-16']`, `min_birth_year: 2011`, `age_data_complete: true`; FEDA `edad_max: 14` → `min_birth_year: tourneyYear - 14`.
- `mergeCrossSource`:
  - Merges two records with identical `fide_event_id` picking URL priority `official web > info64 > FFE > torneosdeajedrez/chess-results > FIDE`.
  - Merges fuzzy duplicates (same `date_start`, same `country`, `<= 20 km`, Jaccard `>= 0.7`, same section).
  - Preserves distinct sections on same date & city: `"Open Internacional Benasque A"` vs `"Open Internacional Benasque B"`, and `"Open Madrid U1800"` vs `"Open Madrid U2200"`.
- `dedupeAgainstLocal`:
  - Drops extended event sharing normalized `chess_results_url` / `info64` / `source_url` with a local record.
  - Drops extended event matching local record within ±1 day, `<= 25 km`, and Jaccard `>= 0.6`.
  - Keeps distinct extended event in the same town on a different date or with a different title.
- `toExtendedTournamentRecord`: produces records that pass `validateExtendedRecord` with zero errors.

- [ ] **Step 2: Run test to verify failure**

Run: `npx vitest run tests/extended-classify-dedupe.test.ts`
Expected: FAIL (modules not found).

- [ ] **Step 3: Implement `scripts/extended/classify.mjs` and `scripts/extended/dedupe.mjs`**

Implement exact normalization, regex classifiers, section-signature detector, age-eligibility extractor, URL priority ranker, cross-source merger, local deduplicator, and canonical record builder.

- [ ] **Step 4: Run test to verify pass**

Run: `npx vitest run tests/extended-classify-dedupe.test.ts`
Expected: PASS.

---

### Task 6: Source Parsers (`scripts/extended/parsers.mjs`) & Nominatim Geocode Cache (`scripts/extended/geocode.mjs`)

**Files:**
- Create: `scripts/extended/parsers.mjs`
- Create: `scripts/extended/geocode.mjs`
- Create: `tests/extended-parsers-geocode.test.ts`

**Interfaces:**
- Consumes: `mapTimeControl` (`scripts/extended/classify.mjs`).
- Produces:
  - `scripts/extended/parsers.mjs`:
    - `export const FIDE_FED_TO_COUNTRY: Record<string, string>` (all 13 federations → 10 country codes)
    - `export function parseFedaHtml(html: string): RawCandidate[]`
    - `export function parseFfeListHtml(html: string): { refs: string[]; formState: Record<string, string>; nextPageTargets: string[] }`
    - `export function parseFfeDetailHtml(html: string, ref: string): RawCandidate | null`
    - `export function parseFideListPayload(rows: unknown, fed: string): RawCandidate[]`
    - `export function parseFideDetailHtml(html: string): { timeControlRaw: string | null; endDate: string | null; playersCount: number | null; registeredDate: string | null }`
    - `export function parseInfo64Payload(events: unknown): Array<{ title: string; city: string; dateStart: string; url: string }>`
    - `export function parseTorneosDeAjedrezHtml(html: string): Array<{ title: string; city: string; dateStart: string; url: string | null; chessResultsUrl: string | null }>`
  - `scripts/extended/geocode.mjs`:
    - `export function geocodeCacheKey(country: string, city: string): string`
    - `export function isUsableCity(city: string | null | undefined): boolean`
    - `export function createGeocoder(opts: { cachePath: string; fetchFn?: typeof fetch; minDelayMs?: number; missTtlDays?: number; now?: () => number; userAgent?: string }): { resolve: (country: string, city: string, province?: string | null) => Promise<{ lat: number; lng: number } | null>; save: () => void; stats: () => { hits: number; fetched: number; misses: number; skippedBadCity: number } }`

- [ ] **Step 1: Write failing tests in `tests/extended-parsers-geocode.test.ts`**

Using realistic HTML/JSON fixtures (zero network calls):
- `parseFedaHtml`: extracts `<script type="application/json" id="map-torneos-data">`, preserves `idtorneo`, `tipo`, `ritmo`, `web`, `edad_min`, `edad_max`, `femenino`, `tipo_torneo`, converts dates to ISO `YYYY-MM-DD`.
- `parseFfeListHtml` & `parseFfeDetailHtml`: extracts `Ref=<id>` links + ASP.NET `__VIEWSTATE` / pager postback targets; detail parser extracts département, city, ISO dates, `Prise en compte Elo FIDE` (returning null or `elo_rated: false` when blank), rounds, cadence, fees, and external URL.
- `parseFideListPayload` & `parseFideDetailHtml`: maps all 13 federations (including `ENG`, `WAL`, `JCI`, `GCI` → `'GB'`, `MCO` → `'MC'`, `LUX` → `'LU'`), parses FIDE row arrays, and extracts `Time Control`, `End Date`, `Number of players` from `tournament_information.phtml`.
- `parseInfo64Payload` & `parseTorneosDeAjedrezHtml`: extracts enrichment URLs cleanly.
- `createGeocoder`:
  - Returns cached hit without calling `fetchFn`.
  - Queries Nominatim with `countrycodes=<cc>` and `User-Agent: xake.app tournament sync (mailto:xakeegutegia@gmail.com)`, persists hit to temp cache file.
  - Caches negative miss (`miss: true`) and skips re-querying within `missTtlDays`, then retries after TTL expires.
  - Rejects `"Various"`, `"Clubes"`, `""` without calling `fetchFn` and never fabricates coordinates.
  - Enforces `minDelayMs` between consecutive network requests.

- [ ] **Step 2: Run test to verify failure**

Run: `npx vitest run tests/extended-parsers-geocode.test.ts`
Expected: FAIL (modules not found).

- [ ] **Step 3: Implement `scripts/extended/parsers.mjs` and `scripts/extended/geocode.mjs`**

Implement each parser and the persistent Nominatim geocoder cleanly with defensive HTML/entity decoding and zero external dependencies.

- [ ] **Step 4: Run test to verify pass**

Run: `npx vitest run tests/extended-parsers-geocode.test.ts`
Expected: PASS.

---

### Task 7: Sync CLI Orchestrator (`scripts/sync-extended-fide.mjs`), Live Audit & Full Verification

**Files:**
- Create: `scripts/sync-extended-fide.mjs`
- Modify: `package.json`
- Generated/Updated on live sync: `data/extended-fide.json`, `data/geocode-cache.json`, `data/fide-event-cache.json`, `data/ffe-event-cache.json`

**Interfaces:**
- Consumes: `scripts/extended/classify.mjs`, `scripts/extended/dedupe.mjs`, `scripts/extended/parsers.mjs`, `scripts/extended/geocode.mjs`, `scripts/build-dataset.mjs` (`validateExtendedRecord`, `haversineKm`, `ONATI_LAT`, `ONATI_LNG`, `EXTENDED_RADIUS_KM`).
- Produces:
  - `package.json` script: `"sync-extended": "node scripts/sync-extended-fide.mjs"`
  - `scripts/sync-extended-fide.mjs`: CLI supporting `--dry-run` and `--skip-enrichment`; uses `fetch` (10 s timeout, bounded concurrency 4) + `node:https` HTTP/1.1 for `info64.org`; persists `data/fide-event-cache.json`, `data/ffe-event-cache.json`, and `data/geocode-cache.json`; writes `data/extended-fide.json` when not `--dry-run`; prints structured summary (per-country counts, filtered-out counts by reason, geocode misses, cross-source merges, local dedupe drops, and sample kept/dropped titles in `--dry-run`).

- [ ] **Step 1: Add `"sync-extended"` script to `package.json` and implement `scripts/sync-extended-fide.mjs`**

- Fetch FEDA `mapa.php`, FFE paginated list + cached details, FIDE list for all 13 federations + cached details (only fetching details for upcoming events that pass cheap pre-filter rules so cold runs stay fast and polite!).
- Fetch optional enrichment (`info64.org/events.json` over HTTP/1.1 via `node:https`, and `torneosdeajedrez.org/torneos/fide/pais-{espana,portugal,italia,suiza}/`) with non-fatal error handling (log warning and continue).
- Attach enrichment links by normalized `(date_start, city, title)` match.
- Run `classifyExtendedCandidate`, geocode via `createGeocoder`, filter `<= 1,000 km` from Oñati, run `mergeCrossSource`, load `data/tournaments/*.json` and run `dedupeAgainstLocal`, convert with `toExtendedTournamentRecord`, and verify every record with `validateExtendedRecord` before writing `data/extended-fide.json`.
- Always save caches (`geocode-cache.json`, `fide-event-cache.json`, `ffe-event-cache.json`) even in `--dry-run`? No — in `--dry-run`, do NOT overwrite `data/extended-fide.json` (and keep caches read-only or opt-in unless writing), so `--dry-run` leaves the working tree untouched!

- [ ] **Step 2: Run live `--dry-run` audit**

Run: `npm run sync-extended -- --dry-run`
Expected: Exits 0, prints per-country counts across touched countries, filtered-out counts by reason, geocode misses, cross-source merges, local dedupe drops, and sample kept/dropped titles. Inspect output for any false positives (leagues, closed nationals, team rounds, senior/women opens) or dropped genuine opens; if any regex needs tuning, add a regression test in `tests/extended-classify-dedupe.test.ts` and adjust `scripts/extended/classify.mjs`.

- [ ] **Step 3: Populate dataset and run full verification suite**

Run:
```bash
npm run sync-extended && npm run validate-data && npm run check && npm test && npm run build && npm run build:server
```
Expected:
- `data/extended-fide.json` + 3 cache files populated cleanly.
- `npm run validate-data`: 0 schema errors, emits `public/tournaments-extended.json` and `src/generated/tournaments-extended.json`.
- `npm run check`: 0 errors, 0 warnings.
- `npm test`: all test suites pass.
- `npm run build` & `npm run build:server`: succeed cleanly; verify `dist/tournaments-extended.json` exists and `dist/t/` contains ONLY local tournament pages (no extended slugs).

- [ ] **Step 4: Report completion (do NOT commit or push unless the user asks)**

Summarize sync stats, verification command outputs, and `git status` cleanly.
