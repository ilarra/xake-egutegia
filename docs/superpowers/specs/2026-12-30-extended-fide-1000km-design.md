# Extended FIDE Tournaments (1,000 km Radius) — Design Spec

- **Date:** 2026-12-30
- **Status:** Ready for user approval
- **Project:** `xake-egutegia` (`https://xake.app`)
- **Approach chosen:** Approach A — Separate lazy-loaded static dataset (`public/tournaments-extended.json`)

---

## 1. Intent & Why

Users of `xake.app` (centered on Oñati, Gipuzkoa, `43.0342°N, -2.4136°E`) want to discover **open, individual, FIDE-rated tournaments** (Standard, Rapid, and Blitz) up to a **1,000 km straight-line radius** from Oñati for weekend trips, school holidays, and vacation play. That radius touches **10 country codes**:

- **Spain (`ES`)** — mainland & Balearics (excludes Canary Islands)
- **France (`FR`)** — metropolitan France
- **Portugal (`PT`)** — mainland Portugal (incl. Porto & Lisbon)
- **Andorra (`AD`)**
- **Monaco (`MC`)** — ~798 km
- **Switzerland (`CH`)** — western & central Switzerland (e.g. Geneva, Lausanne, Zurich)
- **Italy (`IT`)** — northwest Italy (e.g. Turin, Milan, Genoa)
- **Luxembourg (`LU`)** — ~981 km
- **Belgium (`BE`)** — e.g. Brussels, Antwerp, Ghent
- **United Kingdom (`GB`)** — southern England, South Wales (~941 km), plus Jersey (~687 km) & Guernsey (~713 km) grouped under `GB` *(Designer call: keeps the country pills tidy)*

At the same time, the default local Euskal Herria / Navarra calendar must stay fast, focused, and completely free of distant noise. Extended tournaments remain **hidden by default** and appear only when a user explicitly widens or unconstrains the geographic filter on `xake.app`.

---

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
- Ingest open, individual **FIDE-rated** tournaments (`fide-standard`, `fide-rapid`, `fide-blitz`) across all 10 country codes touched by a 1,000 km straight-line radius from Oñati.
- Keep extended events completely hidden by default on `xake.app`, and completely excluded from `vault/projects/julen-xake/`, the personal `Xake Torneos` Google Calendar, default `/calendar.ics`, weekly email newsletters, and WhatsApp communities.
- Merge and filter extended events seamlessly inside the existing `xake.app` UI (origin town / browser geolocation, distance, FIDE Standard/Rapid/Blitz, birth year / category, duration, search, plus country pills when extended scope is active) using a lazy-loaded static JSON file (`public/tournaments-extended.json`).
- Deduplicate extended events across upstream feeds and against curated local tournaments (`data/tournaments/*.json`) so no Basque/Navarra event ever appears twice.

### Non-Goals (Phase 1)
- Static `/t/[slug]` detail pages, SEO indexing, email contest alerts, poster scraping, or live `#live` round tracking for extended events (extended cards link directly to verified external official/federation/FIDE URLs).
- Including non-FIDE events, team leagues, club internals, or closed/invitational championships in the extended feed.
- Modifying `vault/projects/julen-xake/`, the `Xake Torneos` Google Calendar, `/home/ilarra/hub/scripts/xake_public_sync.py`, weekly newsletter digests, or WhatsApp community matching.

### Anti-Goals
- Polluting the default local calendar, default `.ics`, newsletters, or `index.astro`'s initial HTML/JS payload with hundreds of distant events.
- Letting noisy league/internal entries (e.g. `"Primera Provincial Rondas 1-3"`, `"Championnat interne"`, `"Taça de Portugal"`, `"4NCL Division 2"`, `"Campionato Italiano a Squadre"`) flood the extended open list.
- Fabricating coordinates for unrecognized cities or breaking any existing local schema/test invariant.

---

## 3. Approaches Considered

| Approach | Description | Trade-offs | Status |
|---|---|---|---|
| **A. Separate lazy-loaded static dataset (`public/tournaments-extended.json`)** | Standalone Node sync script writes `data/extended-fide.json` + caches; `build-dataset.mjs` validates and emits `public/tournaments-extended.json` and `src/generated/tournaments-extended.json`. Browser fetches it once on demand when the user expands geographic scope. | Zero initial load bloat, fast Astro builds, full static/Cloudflare parity, strict isolation from `vault/` and `xake_public_sync.py`. Extended events do not get static `/t/[slug]` SEO pages. | **Chosen by user** |
| **B. Unified dataset in `data/tournaments/` with `scope: 'local' \| 'extended'`** | Store extended records alongside local records and hide them by default via `includeExtended: false`. | Gives every event a `/t/[slug]` page, but swells the Astro build from ~83 pages to 700–1,000+ thin auto-generated pages, bloats `tournaments.json` and inline HTML, and complicates `xake_public_sync.py` pruning. | Rejected |
| **C. Server-side SQLite + `/api/extended-tournaments` on Dokploy** | Periodically fetch FIDE/FEDA/FFE/info64 inside the Dokploy Node server and serve filtered queries dynamically. | Avoids daily bulk JSON diffs in git, but puts scraping/geocoding inside the production container, adds runtime scheduling/failure modes, and breaks static/Cloudflare compatibility. | Rejected |

---

## 4. Data Sources & Ingestion Pipeline (`scripts/sync-extended-fide.mjs`)

- Standalone Node 22+ script invoked as `npm run sync-extended` (supports `--dry-run` and prints summary stats: per-country counts, filtered-out counts by reason, geocode misses, cross-source merges, and local dedupe drops).
- Zero new runtime npm dependencies (uses built-in `fetch`, `node:https` for `info64.org` HTTP/1.1, and `node:fs`).
- Polite request timeouts (10 s), bounded concurrency, and persistent local caches under `data/` (e.g. `data/geocode-cache.json`, `data/fide-event-cache.json`, `data/ffe-event-cache.json`) so repeat runs only fetch newly registered events or uncached cities.

### 4.1 Primary Sources (all live-verified `HTTP 200`, no Cloudflare challenge)

1. **FEDA Tournament Map (Spain, `ES`)**
   - URL: `https://feda.org/feda/feda2k16/php/mapa.php` — embedded JSON in `<script type="application/json" id="map-torneos-data">`.
   - Fields: `idtorneo` (FIDE Event ID), `nombre`, `ciudad`, `provincia`, `fechai_raw`, `fechaf`, `tipo` (`STD` / `RPD` / `BLZ` / blank), `ritmo`, `ronda`, `tipo_torneo` (`Open` vs `Oficial`), `web`, `premios`, `elo_max`, `edad_min`, `edad_max`, `femenino`.
   - Rule: Keep `Open` entries with confirmed FIDE status (`idtorneo` present, or matched against FIDE registry); infer format from `ritmo` when `tipo` is blank and verify against FIDE when an ID is available.
2. **FFE Official Calendar (France, `FR`)**
   - URL: `https://www.echecs.asso.fr/ListeTournois.aspx?Action=ANNONCE` (paginated via ASP.NET pager postbacks) + detail pages `https://www.echecs.asso.fr/FicheTournoi.aspx?Ref=<id>`.
   - Fields: département code + city, exact start/end dates, explicit `Prise en compte Elo FIDE` flag, rounds, cadence, venue address, prizes, Senior & Youth fees, organizer/contact.
   - Rule: Keep only tournaments explicitly homologated for FIDE Elo (`Prise en compte Elo FIDE` non-empty) and matching the open-individual filter.
3. **FIDE Official Registry (all 13 federations covering the 10 country codes: `ESP`→`ES`, `FRA`→`FR`, `POR`→`PT`, `AND`→`AD`, `MCO`→`MC`, `SUI`→`CH`, `ITA`→`IT`, `LUX`→`LU`, `BEL`→`BE`, `ENG`/`WAL`/`JCI`/`GCI`→`GB`)**
   - List API: `https://ratings.fide.com/a_tournaments.php?country=<FED>` with header `X-Requested-With: XMLHttpRequest` (returns JSON array of `[eventId, name, city, system, startDate, endDate, periodLabel, periodDate, ...]`).
   - Detail page: `https://ratings.fide.com/tournament_information.phtml?event=<id>` — extracts official `Time Control` (maps to `fide-standard` / `fide-rapid` / `fide-blitz`), `End Date`, and `Number of players` (cached permanently per event ID once fetched).
   - Role: Ground-truth FIDE confirmation; fills Spanish/French Rapid & Blitz opens not covered by FEDA `Open` or FFE Classical listings; serves as primary discovery source for `PT`, `AD`, `CH`, `IT`, `BE`, and `GB`.
4. **Optional Enrichment Pass**
   - **`info64.org/events.json?start=<today>&end=<+12m>`** (fetched over HTTP/1.1 via `node:https`, since `info64.org` resets HTTP/2) — attaches direct `info64.org/<slug>` links when a Spanish FEDA/FIDE record matches by normalized `(date_start, city, title)`.
   - **`torneosdeajedrez.org/torneos/fide/`** (`pais-espana`, `pais-portugal`, `pais-italia`, `pais-suiza`) — optional best-effort enrichment to attach official websites, bases links, or `chess-results.com` links where FIDE-only records have no public URL.

### 4.2 Open Individual FIDE Filtering Rules (Noise Control)

- **Date window:** Keep upcoming tournaments with `date_end >= today` (Europe/Madrid) and `date_start <= today + 12 months`. Discard past events so `data/extended-fide.json` stays compact.
- **Required FIDE status:** `elo_rated === true` and non-empty `elo_types` subset of `['fide-standard', 'fide-rapid', 'fide-blitz']`.
- **FIDE system filter:** When system code is available from FIDE, keep Swiss (`s`) by default. Exclude round-robin (`r`) and knockout (`k`) unless the title explicitly identifies an open tournament (`/\b(open|abierto|obert|aberto)\b/i`).
- **Deterministic exclusion rules** (applied to accent-folded, lowercased title; structured FEDA flags applied alongside title checks):
  - **Team / league events:** `equipos`, `por equipos`, `liga`, `interclub`, `interclubs`, `division`, `divisional`, `provincial`, `regional`, `zonal`, `preferente`, `primera`, `segunda`, `tercera`, `serie a`, `serie b`, `serie c`, `squadre`, `4ncl`, `taca`, `team`, `mannschaft`, `clubes`, `nationale 1`, `nationale 2`, `nationale 3`, `nationale 4`, `campeonato por equipos`, `campionato.*squadre`.
  - **Closed / internal / round-slice / norm-invitational events:** `interne`, `social`, `cerrado`, `ferme`, `invitational`, `invite`, `norm`, `gm norm`, `im norm`, `round-robin`, `all-play-all`, `rondas 1-`, `rounds 1-`, `ronde `, `phase `, `eliminatoria`, `qualif`.
  - **Hard-dropped restricted pools *(even when the title contains `"Open"`)*:** `senior`, `veteranos`, `+50`, `+65`, `femenino`, `women`, `girls` (plus FEDA `femenino` flag), `escolar`, `universitario`, `universitaire`, and FEDA `edad_min >= 50`.
  - **Kept opens:** unrestricted opens, Elo-capped opens (`U1800`, `Sub-2200`, `-1600`, `Open A`, `Open B`, `Masters`, `Challengers`), and youth opens (`Sub-18`, `U16`, etc., parsing FEDA `edad_min` / `edad_max`).
  - **Federation championships (`campeonato de `, `championnat de `, `campionato `, `championship`):** drop by default; keep **only** when the title explicitly contains `open`, `abierto`, `obert`, or `aberto` and is not matched by a hard-drop rule above.
  - *Designer note:* Exact regex tuning is refined during implementation against live `--dry-run` output (sampling kept vs dropped titles per country) so noise stays near zero without dropping genuine opens.

### 4.3 Geocoding & 1,000 km Radius Gate

- Resolve coordinates using `data/geocode-cache.json` keyed by `<CC>|<normalized-city>`.
- On cache miss, query OpenStreetMap Nominatim (`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=<cc>&q=<city>`), respecting **<= 1 request/second** with an identifying `User-Agent` (`xake.app tournament sync (mailto:xakeegutegia@gmail.com)`), and persist both hits and negative misses (with retry TTL) in `data/geocode-cache.json`.
- **Never fabricate coordinates:** skip and log any tournament whose city cannot be resolved (or that resolves to `"various"` / `"clubes"` / empty).
- Compute `haversineKm(43.0342, -2.4136, lat, lng)` from Oñati and **keep only events with straight-line distance `<= 1000` km**.

### 4.4 Deduplication

1. **Cross-source merge (extended vs extended):**
   - Primary key: exact `fide_event_id`. Merge richer fields onto one record, preferring `source_url` in order: official tournament website (`web`) > `info64` > `FFE` > `torneosdeajedrez` / `chess-results` > `FIDE tournament_information.phtml`.
   - Secondary fuzzy dedupe: same `date_start`, same `country`, within `20 km`, and normalized title token Jaccard overlap `>= 0.7` (collapse duplicates from different feeds while preserving distinct rating sections whose section tokens differ, e.g. `Open A` vs `Open B`, `U1800` vs `U2200`, `Principal` vs `U1600`).
2. **Local dedupe (extended vs `data/tournaments/*.json`):**
   - Drop any extended event that matches an existing curated local tournament by:
     - identical normalized `info64` / `chess_results` / `source_url` URL, OR
     - `date_start` within ±1 day, distance within `25 km`, and normalized title token Jaccard overlap `>= 0.6`.

---

## 5. Data Schema & Validation (`src/lib/types.ts`, `scripts/build-dataset.mjs`)

### 5.1 Type Extensions (`src/lib/types.ts`)
Add optional fields to `Tournament` (100% backward compatible with all existing local JSON files):
- `scope?: 'local' | 'extended'` — omitted (treated as `'local'`) for curated `data/tournaments/*.json` records; always `'extended'` in `data/extended-fide.json`.
- `country?: CountryCode` — `'ES' | 'FR' | 'PT' | 'AD' | 'MC' | 'CH' | 'IT' | 'LU' | 'BE' | 'GB'` (omitted on local records; resolved via helper that maps `province === 'Iparralde'` to `'FR'` and defaults other omitted local records to `'ES'`, matching `src/data/towns.json` and `scripts/sync-holidays.mjs` — *Designer call*).
- `fide_event_id?: string | null` — FIDE event ID string (e.g. `"518035"`) when known.

### 5.1.1 Eligibility Defaults & Unconfirmed-Card Exemption *(Designer call)*
- On extended records, extract `min_birth_year` / `max_birth_year` and `eligible_categories` from structured FEDA fields (`edad_min` / `edad_max`) or explicit title tokens (`Sub-18`, `U16`, `U12`, etc.).
- When no age restriction is present, set `audience: 'open'`, `eligible_categories: ['open']`, `min_birth_year: null`, `max_birth_year: null`, and **`age_data_complete: true`** — preventing `matchesBirthYear()` and category pills from flooding youth views with adult European opens.
- Exempt `t.scope === 'extended'` inside `isUnconfirmedContest()` (`src/lib/filter.ts`) so ongoing/today extended FIDE opens (which normally lack `bases_url`, `poster_path`, `time_start`, or `registration_url`) appear cleanly in the regular list instead of collapsing into the local *"unconfirmed today"* drawer.

Add `CountryCode` and extend `FilterState`:
- `includeExtended: boolean` (default `false`)
- `country: CountryCode | null` (default `null`)

### 5.2 Storage & Build Validation
- Store extended source data in `data/extended-fide.json` (JSON array, **outside** `data/tournaments/` so `xake_public_sync.py` never touches or prunes it).
- Update `scripts/build-dataset.mjs` (runs on `validate-data`, `predev`, `prebuild`) to validate `data/extended-fide.json` when present (if missing or empty, emit `[]` cleanly so builds never fail):
  - Same strict allowlist & privacy rules (no `drive.google.com`, no private keys like `status`, `notes`, `drive_url`, `calendar_event_id`).
  - Require `scope === 'extended'`, valid `country` in the 10-code set, `elo_rated === true`, non-empty `elo_types` subset of `['fide-standard', 'fide-rapid', 'fide-blitz']`, valid `http://` or `https://` `source_url`, valid ISO dates (`date_end >= date_start`).
  - Wider bounding box: `lat` in `[34, 53]`, `lng` in `[-10.5, 11]`, **and** `haversineKm(43.0342, -2.4136, lat, lng) <= 1000`.
  - Emit **minified** `public/tournaments-extended.json` (for fast lazy download in the browser) and `src/generated/tournaments-extended.json` (for opt-in `/calendar.ics?extended=1`).

---

## 6. Frontend UX, Filtering, URLs & Performance

### 6.1 Filter Logic & URL Params (`src/lib/filter.ts`)
- Raise `parseFilterSearchParams` `km` cap from `500` to `1500` (so road-distance caps up to 1,000 km+ work cleanly).
- Parse `extended=1` / `extended=true` → `includeExtended = true`. Also auto-enable `includeExtended = true` when URL contains `km > 120` or a valid `country` code (so shared extended links open directly into extended results).
- Parse `country=<CC>` when in the 10 valid country codes.
- `serializeFilterSearchParams`: emit `extended=1` only when `includeExtended === true`, and `country=<CC>` only when set.
- `filterTournaments()`:
  - Exclude `t.scope === 'extended'` whenever `!state.includeExtended`.
  - **Option A (chosen by user):** keep `includeExtended` and `eloOnly` completely independent — when `state.includeExtended === true` and `state.eloOnly === false`, local non-FIDE events remain visible alongside extended FIDE opens (extended records are always FIDE-rated, while local records continue to obey `state.eloOnly`).
  - When `state.country` is set, resolve each record's country as `t.country || (t.province === 'Iparralde' ? 'FR' : 'ES')` and require it to equal `state.country`.

### 6.2 Distance Dropdown & Extended Scope Control (`src/pages/index.astro`, `src/lib/i18n.ts`)
Replace the flat options inside `#max-km-select` with two localized `<optgroup>` sections:

- **Local (`Euskal Herria eta ingurua` / `Euskal Herria y entorno`):**
  - `""` — All local *(default; `includeExtended = false`, `maxKm = null`)*
  - `"25"` — ≤ 25 km (~25 min)
  - `"45"` — ≤ 45 km (~40 min)
  - `"75"` — ≤ 75 km (~1 h)
  - `"120"` — ≤ 120 km (~1h 30m)
- **Extended area (+ FIDE opens ≤ 1,000 km) (`Eremu zabaldua (+ FIDE openak ≤ 1.000 km)` / `Área ampliada (+ opens FIDE ≤ 1.000 km)`):**
  - `"250"` — ≤ 250 km (~3h 30m) *(`includeExtended = true`, `maxKm = 250`)*
  - `"500"` — ≤ 500 km (~7 h) *(`includeExtended = true`, `maxKm = 500`)*
  - `"1000"` — ≤ 1,000 km *(`includeExtended = true`, `maxKm = 1000`)*
  - `"extended-all"` — All (local + FIDE opens, 1,000 km radius) *(`includeExtended = true`, `maxKm = null` — ensures cities within 1,000 km straight-line whose estimated road distance exceeds 1,000 km, such as London, Milan, or Brussels, remain visible)*

*(Extended distance options set `includeExtended = true` and **leave `eloOnly` untouched** (Option A). Selecting any local option resets `includeExtended = false` and `country = null`, also leaving `eloOnly` untouched.)*

### 6.3 Lazy Loading & Error Handling (`src/pages/index.astro`)
- Initial page load **never** fetches `/tournaments-extended.json`.
- On the first transition to `state.includeExtended === true` (user selection or deep link URL):
  - Show a subtle loading state in `#results-count`.
  - Fetch `/tournaments-extended.json` once, validate it is an array, cache it in memory for the page lifetime, and re-render.
  - On network error, display a concise non-blocking notice (EU/ES) and keep rendering local results cleanly; allow retry on next scope toggle.

### 6.4 Country Filter Pills
- Hidden when `state.includeExtended === false`.
- Shown conditionally when `state.includeExtended === true` (inside `#secondary-filters` or a compact row directly below the rail) with pills for `All` + each country code actually present in the loaded extended dataset (`ES`, `FR`, `PT`, `AD`, `MC`, `CH`, `IT`, `LU`, `BE`, `GB`).

### 6.5 Extended Card Rendering & Drive Time Formatting
- Format drive estimates cleanly as `~Xh Ym` when `>= 60 min` (e.g. `~460 km · ~6h 25m`), instead of `~385 min` (keeping `< 60 min` as `~40 min`).
- For `t.scope === 'extended'`:
  - Show a compact country badge (`ES`, `FR`, `PT`, `AD`, `MC`, `CH`, `IT`, `LU`, `BE`, `GB`) alongside the FIDE Elo badge (`FIDE Standard` / `FIDE Rapid` / `FIDE Blitz`).
  - Render card title and primary action link directly to `t.source_url` (`target="_blank" rel="noopener"`, `data-track-link-type="extended_fide"`). **Never** emit a `/t/<slug>` link for extended records.
  - When `t.fide_event_id` is present and `t.source_url` does not already point to `ratings.fide.com`, add a secondary `"FIDE →"` link (`https://ratings.fide.com/tournament_information.phtml?event=${t.fide_event_id}`, `target="_blank" rel="noopener"`, `data-track-link-type="extended_fide_info"`).
  - Do not render poster thumbnails, live tracking links, or "Check bases" tags pointing to `/t/<slug>`.

### 6.6 Basque Overview Map Behavior
- When `state.includeExtended === true`, pass only local-area (`t.scope !== 'extended'`) tournaments into the Basque SVG map (`renderOverviewVisualHtml`), while keeping the monthly cadence chart computed across **all** matched tournaments, with a subtle localized note (`Euskal Herriko mapa bakarrik` / `Mapa limitado a Euskal Herria`). This prevents pins from Lisbon, London, or Milan from clipping outside the Basque bounding box.

### 6.7 ICS, Newsletter, Service Worker & Analytics
- **`functions/calendar.ics.ts`:** Local-only by default. When `extended=1` (or `km > 120` / `country`) is explicitly present in query params, merges `src/generated/tournaments-extended.json` into the filter input and emits each extended event's external `source_url` as its `URL` field instead of `/t/<slug>`.
- **`newsletterCtaLink` (`src/pages/index.astro`):** Strips `extended` and `country` (and omits `km` when `km > 120`) so weekly newsletter sign-ups remain focused on the local Basque/Navarra digest.
- **`public/sw.js`:** Cache `/tournaments-extended.json` with the same network-first + runtime cache fallback rule as `/tournaments.json` (keeping `CACHE_VERSION = 'xake-v2'`).
- **Umami analytics:** Reuse `FILTER_APPLY` (`control: 'max_km' | 'country'`, adding `extended: state.includeExtended`) and `OUTBOUND_TOURNAMENT_LINK` (`link_type: 'extended_fide' | 'extended_fide_info'`).

---

## 7. Freshness & Operational Cadence

- Run `npm run sync-extended` manually first (with `--dry-run` inspection) to populate `data/extended-fide.json`, `data/geocode-cache.json`, `data/fide-event-cache.json`, and `data/ffe-event-cache.json`.
- **Designer call (scheduler & caches):** Keep the sync script local to this repo (`npm run sync-extended`, **no** new `.github/workflows/` cron commit-back workflow) so it matches the existing local scheduled-task pattern used for daily tournament syncs and avoids cold-fetching FIDE/FFE/Nominatim from shared datacenter IPs. Commit `data/extended-fide.json`, `data/geocode-cache.json`, `data/fide-event-cache.json`, and `data/ffe-event-cache.json` so every scheduled run stays incremental.
- Schedule a weekly or twice-weekly run (separate from the daily local sync, since international FIDE/FEDA/FFE opens change slowly) that commits the updated data/cache files and pushes to `origin/main` to trigger the existing GitHub Actions build + Dokploy deploy.

---

## 8. What's Left to the Builder

- Internal modular layout of `scripts/sync-extended-fide.mjs` (parser helpers for FEDA, FFE, FIDE, `info64`, `torneosdeajedrez`, and Nominatim geocoding).
- Exact exclusion/inclusion regex tuning verified against live `--dry-run` counts across all 10 country codes.
- Exact CSS styling for country pills, extended optgroup, country badges, and the subtle map-scope note (consistent with existing dark/light design tokens).
- Exact EU/ES wording for the new `src/lib/i18n.ts` keys.
- Unit tests covering `build-dataset.mjs` extended validation, `filter.ts` (`includeExtended`, `country`, `km <= 1500`), drive-time formatting, `calendar.ics` opt-in extended mode, and sync script parsing/filtering/deduplication helpers.
