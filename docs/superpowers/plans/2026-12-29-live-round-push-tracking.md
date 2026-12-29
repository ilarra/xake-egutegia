# Live Round Tracking & Web Push Notifications Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add opt-in Web Push live round notifications (with optional single-player pinning) and a cached mobile-first pairings/results/standings view at `/t/<slug>#live` for `info64.org` and `chess-results.com` individual tournaments.

**Architecture:** Extend `src/server.ts` and `/data/newsletter.sqlite` with an in-process 60-second heartbeat scheduler, `info64.org` and `chess-results.com` HTML parsers, a single monotonic snapshot commit path (`persistLiveSnapshot`), RFC 8291/8292 Web Push delivery via `web-push`, `/api/live/*` routes, `public/sw.js` `push`/`notificationclick` handlers, and a dynamically hydrated live card on `/t/<slug>`. Keep `src/worker.ts` compiling cleanly with a `501` JSON response for `/api/live/*`.

**Tech Stack:** TypeScript 5.8, Astro 5 (`output: 'static'`), Node 22 (`node:sqlite`, `esbuild` bundle `dist-server/server.mjs`), `web-push`, Vitest 5.

**Spec:** [docs/superpowers/specs/2026-12-29-live-round-push-tracking-design.md](../specs/2026-12-29-live-round-push-tracking-design.md)

## Global Constraints

- Node 22 single-container production runtime (`Dockerfile` copies only `dist/` and `dist-server/server.mjs`, not `node_modules/`); `web-push` must bundle cleanly via `esbuild` into `dist-server/server.mjs` (or adjust `Dockerfile` / use a Web Crypto RFC 8291/8292 fallback if bundling fails).
- Static Astro output (`output: 'static'`): live pairings, results, standings, and rosters are fetched dynamically via `/api/live/*` with `Cache-Control: no-store` and `X-Robots-Tag: noindex, nofollow`.
- `info64.org` fetches must use HTTP/1.1 (`10s` timeout, realistic browser `User-Agent`); future rounds with bye-only rows (`=` / `0`, blank Black player) must NOT count as paired rounds.
- `chess-results.com` fetches must pass `&turdet=YES` on `art=0`/`art=1`/`art=2`, parse both `<th>` and `<td>` cells in the `table.CRs1` header row (`White`/`Black` use `<td class="CR">`), parse `declared_total_rounds` from `art=0` (`Número de rondas` / `Number of rounds` / `Ronden`) rather than `max(rd=)`, and reject `"Record not found"`, `"Serverfehler"`, and `"Laufzeitfehler"` without overwriting cached snapshots.
- Individual events only in v1 (skip `participants_unit === 'teams'`, `info64.org/team/`, and `chess-results.com` `art=46`); multi-section individual events supported via deterministic `sectionKey` derived from `section.label` (`'main'` for single-section).
- Live UI visibility window: `[date_start - 1 day, date_end + 7 days]` (Europe/Madrid). Push tracking closes (`409`) once `final_detected_at` is set or `todayISO > date_end + 1 day`.
- Polling schedule: unwatched contests are never polled; active window starts on `date_start` at `max(0, (time_start ?? 09:00) - 30 min)`; overnight quiet hours `22:30–08:30` Europe/Madrid; post-pairing quiet delay `10 min` (blitz), `20 min` (rapid), `45 min` (classical/unknown) + `0–5 min` jitter; steady-state polling random `5–10 min`; error backoff `min(60, 5 * 2 ** min(consecutive_errors, 4))` min + `0–60s` jitter.
- Option A cadence only: `round_pairings:<N>` + `final_standings:<N>` (gated by `todayISO >= date_end` and authoritative `declared_total_rounds` or explicit final-ranking marker; forfeit notations `+-`, `-+`, `1F`, `0F` count as finished).
- Push delivery: `TTL: 3600`, `urgency: 'high'`, auto-delete subscription on HTTP `404`/`410`, up to 3 attempts (`2 min` / `10 min` backoff), reclaim `'sending'` rows stuck > `5 min`, defer `final_standings` watch expiry until pending retries finish or `final_detected_at + 60 min`.
- Privacy & retention: update `src/pages/privacy.astro` (EU + ES) for browser push delivery processors (Google FCM, Mozilla Autopush, Apple Push) and optional pinned player names (including minors); daily purge deletes expired watches (including `pinned_player_name`), send logs, orphaned `push_subscriptions`, and `snapshot_json` past `date_end + 7 days`; never expose endpoints, encryption keys, `manageToken`, or player names in public APIs, HTML, logs, or Umami analytics.
- Per `AGENTS.md`: commit or push **only** when the user explicitly asks. Skip commit steps during execution unless asked.

## Review Focus

1. **`info64.org` bye-only future round and `chess-results.com` partial `rd=` selector without future rounds** — must NOT advance `currentRound` or falsely emit `final_standings` (pinned in Task 2).
2. **On-demand `GET ?refresh=1` observing Round 4 right before the scheduler heartbeat ticks** — must persist Round 4, advance `latest_event_key` while keeping `last_fanned_out_event_key` behind, and fan out to existing watchers without sending a stale push to a new watcher subscribing right after (pinned in Tasks 1 and 5).
3. **Subscribing during an upstream outage (`needs_baseline = 1`)** — returns `200`; on recovery, notifies a pre-Round-1 subscriber on Round 1, but silently seeds baseline without pushing for a mid-tournament subscriber (`currentRound >= 2` or `todayISO > date_start`) (pinned in Tasks 4 and 5).
4. **Accented/punctuation-variant player names and unsafe HTML characters from upstream** — `normalizePlayerKey` matches `"Larrañaga Urcelay, Julen"` vs `"Larranaga Urcelay, Julen"` across pairings/byes/standings, and `<script>` in player/club names is HTML-escaped in rendered output and omitted from Umami analytics (pinned in Tasks 1, 6, and 7).
5. **Container restart mid-fan-out + dead (`410`) and transient (`503`) push errors + `date_end + 7d` retention purge** — stranded `'sending'` rows > 5 min recover, `410` deletes the subscription via cascade, `503` retries on `2 min`/`10 min` before `final_standings` expires watches, and expired watches / minor names / orphaned subscriptions / `snapshot_json` are purged after `date_end + 7 days` (pinned in Task 4).

## File Structure

- **Create:**
  - `src/lib/live/types.ts` — shared snapshot, source, watch, send, and API types.
  - `src/lib/live/sources.ts` — `normalizePlayerKey`, `resolveLiveSources`, `isLiveUiVisible`, `isLiveTrackingOpen`.
  - `src/lib/live/store.ts` — SQLite accessors, `persistLiveSnapshot` monotonic commit helper, watch/send CRUD, retry claims, and daily retention purge.
  - `src/lib/live/parsers/html.ts` — minimal HTML entity decoder, tag stripper, and table-row/cell extractor (zero heavy DOM deps).
  - `src/lib/live/parsers/info64.ts` — HTTP/1.1 fetcher and `info64.org` base/round/standings parsers.
  - `src/lib/live/parsers/chess-results.ts` — `chess-results.com` `art=0`/`art=1`/`art=2` parsers and fetcher.
  - `src/lib/live/parsers/index.ts` — dispatcher `fetchLiveContestSnapshot`.
  - `src/lib/live/messages.ts` — bilingual EU/ES Web Push payload builder.
  - `src/lib/live/push.ts` — `readVapidConfigFromEnv` and `createWebPushSender` wrapping `web-push`.
  - `src/lib/live/scheduler.ts` — play-window timing, backoff, fan-out, retry/recovery pass, daily purge, and 60s heartbeat handle.
  - `src/lib/live/handlers.ts` — `/api/live/*` and `/api/admin/run-live-tracking` handlers with in-flight coalescing, 2-min refresh cooldown, and rate limiting.
  - `src/lib/live/client.ts` — pure testable live view helpers + `initLiveTracker` controller for `/t/<slug>#live`.
  - Tests: `tests/live-store.test.ts`, `tests/live-parsers.test.ts`, `tests/live-messages-push.test.ts`, `tests/live-scheduler.test.ts`, `tests/live-api.test.ts`, `tests/live-client.test.ts`.
- **Modify:**
  - `package.json`, `package-lock.json` — add `web-push` and `@types/web-push`.
  - `src/lib/newsletter/schema.ts` — add `live_contest_states`, `push_subscriptions`, `live_contest_watches`, `live_push_sends` + indexes.
  - `src/server.ts` — wire `/api/live/*`, `/api/admin/run-live-tracking`, `live?: LiveServerOptions`, and 60s heartbeat inside `isEntrypoint()`.
  - `src/worker.ts` — return `501` JSON for `/api/live/*` and `/api/admin/run-live-tracking`.
  - `public/sw.js` — bump `CACHE_VERSION` to `'xake-v2'`, add `push` and `notificationclick` listeners.
  - `src/lib/i18n.ts` — add EU/ES live tracking strings.
  - `src/lib/analytics.ts` — add `LIVE_*` event constants (no PII).
  - `src/pages/privacy.astro` — document Web Push delivery processors, pinned player names (including minors), immediate deletion on unsubscribe, and 7-day purge.
  - `src/pages/t/[slug].astro` — mount `<section id="live" class="live-tracker-card hidden">` and pass eligible live sources config to `initLiveTracker`.
  - `src/styles/global.css` — live card, section pills, pin highlight, tabs, responsive rows, dark/light tokens.
  - Tests: `tests/pwa.test.ts`, `tests/server.test.ts`, `tests/analytics.test.ts`.

---

### Task 1: Live Types, Source Resolution, SQLite Schema & Store

**Files:**
- Create: `src/lib/live/types.ts`
- Create: `src/lib/live/sources.ts`
- Create: `src/lib/live/store.ts`
- Modify: `src/lib/newsletter/schema.ts:120-126`
- Test: `tests/live-store.test.ts`

**Interfaces:**
- Consumes: `D1LikeDatabase` from `src/lib/newsletter/types.ts`, `openSqliteDatabase` from `src/lib/newsletter/sqlite-db.ts`, `normalizeChessResultsUrl` from `src/lib/stats.ts`, `addDaysISO` from `src/lib/newsletter/validation.ts`, `Tournament` from `src/lib/types.ts`.
- Produces:
  - `src/lib/live/types.ts`: `LiveProvider`, `LivePlayerRef`, `LivePairingRow`, `LiveStandingRow`, `LiveContestSnapshot`, `LiveSource`, `LiveContestStateRow`, `PushSubscriptionRow`, `LiveWatchRow`, `LivePushSendRow`, `LivePushPayload`, `LiveTrackingRunSummary`, `LiveEventType` (`'round_pairings' | 'final_standings'`).
  - `src/lib/live/sources.ts`:
    - `normalizePlayerKey(name: string): string`
    - `resolveLiveSources(t: Tournament): LiveSource[]`
    - `isLiveUiVisible(t: Pick<Tournament, 'date_start' | 'date_end'>, todayISO: string): boolean`
    - `isLiveTrackingOpen(t: Pick<Tournament, 'date_end'>, state: Pick<LiveContestStateRow, 'final_detected_at'> | null, todayISO: string): boolean`
  - `src/lib/live/store.ts`:
    - `getLiveState(db, slug, sectionKey): Promise<LiveContestStateRow | null>`
    - `listActiveWatchedTargets(db): Promise<Array<{ slug: string; sectionKey: string }>>`
    - `persistLiveSnapshot(db, input: { slug: string; sectionKey: string; provider: LiveProvider; sourceUrl: string; snapshot: LiveContestSnapshot; declaredTotalRounds?: number | null; nowIso: string; todayISO: string; nextCheckAt?: string | null }): Promise<{ state: LiveContestStateRow; advancedEventKey: string | null; isNewRound: boolean; isNewFinal: boolean }>`
    - `recordLiveFetchError(db, input: { slug: string; sectionKey: string; provider: LiveProvider; sourceUrl: string; error: string; nowIso: string; nextCheckAt: string }): Promise<LiveContestStateRow>`
    - `updateLiveNextCheckAt(db, slug, sectionKey, nextCheckAt, nowIso): Promise<void>`
    - `markLiveEventFannedOut(db, slug, sectionKey, eventKey, nowIso): Promise<void>`
    - `upsertPushSubscription(db, input: { endpoint: string; p256dh: string; auth: string; lang: Lang; userAgent: string | null; nowIso: string }): Promise<PushSubscriptionRow>`
    - `deletePushSubscriptionById(db, subscriptionId: number): Promise<void>`
    - `upsertLiveWatch(db, input: { subscriptionId: number; slug: string; sectionKey: string; pinnedPlayerKey: string | null; pinnedPlayerName: string | null; manageToken: string; needsBaseline: boolean; lastNotifiedEventKey: string | null; nowIso: string }): Promise<LiveWatchRow>`
    - `findLiveWatchByManageToken(db, manageToken: string): Promise<LiveWatchRow | null>`
    - `findLiveWatchByEndpoint(db, endpoint: string, slug: string, sectionKey: string): Promise<(LiveWatchRow & { endpoint: string; lang: Lang }) | null>`
    - `updateLiveWatchPin(db, manageToken: string, input: { pinnedPlayerKey: string | null; pinnedPlayerName: string | null; lang?: Lang; nowIso: string }): Promise<boolean>`
    - `deleteLiveWatchAndOrphanSub(db, watchId: number, subscriptionId: number): Promise<void>`
    - `listActiveWatchesForTarget(db, slug: string, sectionKey: string): Promise<Array<LiveWatchRow & { endpoint: string; p256dh: string; auth: string; lang: Lang }>>`
    - `resolveNeedsBaselineWatches(db, input: { slug: string; sectionKey: string; dateStart: string; todayISO: string; currentRound: number; latestEventKey: string | null; nowIso: string }): Promise<number>`
    - `expireWatchesForTarget(db, slug: string, sectionKey: string, nowIso: string): Promise<number>`
    - `claimLivePushSend(db, watchId: number, eventKey: string, nowIso: string): Promise<boolean>`
    - `markLivePushSendSent(db, watchId: number, eventKey: string, nowIso: string): Promise<void>`
    - `markLivePushSendFailed(db, watchId: number, eventKey: string, error: string, nextRetryAt: string | null, nowIso: string): Promise<void>`
    - `updateWatchLastNotified(db, watchId: number, eventKey: string, nowIso: string): Promise<void>`
    - `countPendingRetriesForEvent(db, slug: string, sectionKey: string, eventKey: string): Promise<number>`
    - `reclaimStuckSendingRows(db, staleBeforeIso: string, maxAttempts: number, nowIso: string): Promise<number>`
    - `claimRetryablePushSends(db, nowIso: string, maxAttempts: number): Promise<Array<LivePushSendRow & { watch_id: number; slug: string; section_key: string; pinned_player_key: string | null; pinned_player_name: string | null; endpoint: string; p256dh: string; auth: string; lang: Lang; subscription_id: number }>>`
    - `purgeExpiredLiveData(db, tournaments: Tournament[], todayISO: string): Promise<{ deletedWatches: number; deletedSubscriptions: number; clearedStates: number }>`

- [ ] **Step 1: Write failing tests in `tests/live-store.test.ts`**

Test cases with explicit assertions:
- `normalizePlayerKey('Larrañaga Urcelay, Julen') === normalizePlayerKey('Larranaga Urcelay Julen')` and returns `'larranaga urcelay julen'`.
- `resolveLiveSources` skips `participants_unit: 'teams'`, `info64.org/team/...`, and `art=46` URLs; returns `sectionKey: 'main'` for single-section `chess-results.com` (normalizing `s4.chess-results.com` and stripping `SNode`) and `info64.org` (`source_url` fallback); returns deterministic unique `sectionKey`s for multi-section `field_stats.sections`.
- `isLiveUiVisible` returns `true` on `date_start - 1d` and `date_end + 7d`, `false` on `date_start - 2d` and `date_end + 8d`.
- `isLiveTrackingOpen` returns `false` when `final_detected_at !== null` or `todayISO > date_end + 1d`.
- `persistLiveSnapshot` advances `highest_paired_round` and `latest_event_key` monotonically (writing a round 3 snapshot after round 4 never regresses `highest_paired_round` or `latest_event_key`), leaves `last_fanned_out_event_key` untouched so fan-out sees pending work, refuses `round_pairings:<N>` when all rows have `isBye: true`, and refuses `final_standings` before `date_end`.
- `recordLiveFetchError` increments `consecutive_errors` without overwriting existing `snapshot_json`.
- `purgeExpiredLiveData` deletes expired watches (including `pinned_player_name`) + cascaded `live_push_sends`, orphaned `push_subscriptions`, and clears `snapshot_json` (deleting unwatched rows) strictly past `date_end + 7d`, while preserving active/recent tournaments.

- [ ] **Step 2: Run test to verify failure**

Run: `npx vitest run tests/live-store.test.ts`
Expected: FAIL (missing modules).

- [ ] **Step 3: Implement schema + `types.ts` + `sources.ts` + `store.ts`**

Append the exact SQLite DDL from Spec Section 5.3 (`live_contest_states`, `push_subscriptions`, `live_contest_watches`, `live_push_sends`, and the 3 indexes) to `NEWSLETTER_SCHEMA_SQL` in `src/lib/newsletter/schema.ts`. Create `types.ts`, `sources.ts`, and `store.ts` matching the signatures above. Use `INSERT OR IGNORE` in `claimLivePushSend` (checking `meta.changes === 1`). Use `ON DELETE CASCADE` on `subscription_id` and `watch_id` foreign keys.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/live-store.test.ts`
Expected: PASS.

---

### Task 2: Upstream HTML Parsers (`info64.org` & `chess-results.com`)

**Files:**
- Create: `src/lib/live/parsers/html.ts`
- Create: `src/lib/live/parsers/info64.ts`
- Create: `src/lib/live/parsers/chess-results.ts`
- Create: `src/lib/live/parsers/index.ts`
- Test: `tests/live-parsers.test.ts`

**Interfaces:**
- Consumes: `LiveContestSnapshot`, `LivePairingRow`, `LivePlayerRef`, `LiveStandingRow`, `LiveSource` from `src/lib/live/types.ts`; `normalizePlayerKey` from `src/lib/live/sources.ts`.
- Produces:
  - `src/lib/live/parsers/html.ts`: `decodeHtmlEntities(raw: string): string`, `stripHtmlTags(raw: string): string`, `extractTableRows(tableHtml: string): string[][]` (treats both `<th>` and `<td>` as cells).
  - `src/lib/live/parsers/info64.ts`: `parseInfo64BaseHtml(html: string): { totalRounds: number | null; roundNumbers: number[]; players: LivePlayerRef[] }`, `parseInfo64RoundHtml(html: string): LivePairingRow[]`, `parseInfo64StandingsHtml(html: string): LiveStandingRow[]`, `fetchInfo64Html(url: string, timeoutMs?: number): Promise<string>` (explicit `node:https` HTTP/1.1 with realistic browser `User-Agent`, `10_000` ms default timeout, redirect cap 3), `fetchInfo64Snapshot(input: { sourceUrl: string; dateEnd: string; todayISO: string; cachedRound?: number; nowIso: string; fetchHtml?: (url: string) => Promise<string> }): Promise<{ snapshot: LiveContestSnapshot; declaredTotalRounds: number | null }>`.
  - `src/lib/live/parsers/chess-results.ts`: `assertValidChessResultsHtml(html: string): void`, `parseChessResultsOverviewHtml(html: string): { roundNumbers: number[]; currentRoundFromHtml: number | null }`, `parseChessResultsRosterHtml(html: string): { declaredTotalRounds: number | null; players: LivePlayerRef[] }`, `parseChessResultsPairingsHtml(html: string): LivePairingRow[]`, `parseChessResultsStandingsHtml(html: string): { standings: LiveStandingRow[]; hasFinalMarker: boolean }`, `fetchChessResultsSnapshot(input: { sourceUrl: string; dateEnd: string; todayISO: string; cachedTotalRounds?: number | null; cachedRound?: number; nowIso: string; fetchHtml?: (url: string) => Promise<string> }): Promise<{ snapshot: LiveContestSnapshot; declaredTotalRounds: number | null }>`.
  - `src/lib/live/parsers/index.ts`: `fetchLiveContestSnapshot(input: { source: LiveSource; dateEnd: string; todayISO: string; cachedTotalRounds?: number | null; cachedRound?: number; nowIso: string; fetchHtml?: (url: string) => Promise<string> }): Promise<{ snapshot: LiveContestSnapshot; declaredTotalRounds: number | null }>`.

- [ ] **Step 1: Write failing tests in `tests/live-parsers.test.ts`**

Use realistic inline HTML fixtures modeled directly on today's live responses:
- `info64` Round 4 fixture (`<table id="pairing-table">`, `Odriozola Coscolin, Dani` `3.0` vs `Rodriguez Alvarez, Hugo` `3.0`, plus a bye row with blank Black player and `=`): parses real paired rows + bye row (`isBye: true`, `blackName: null`), normalizes `&frac12;` / `0.5` to `½`.
- `info64` Round 5 bye-only fixture (all rows have `=`/`0` and empty/`&nbsp;` Black cell): `fetchInfo64Snapshot` keeps `currentRound: 4` and does NOT advance to Round 5.
- `info64` standings fixture (`<table id="standings-table">`): extracts `pos`, `name`, `playerKey`, `points`, `tiebreak` (`BH/C1` or first numeric tiebreak), `elo` (`0` -> `null`), `club` (`Origin`).
- `chess-results` `art=2` pairings fixture with `<td class="CR">White</td>` and `<td class="CR">Black</td>` header cells: verifies header mapping works for `<th>` and `<td>`, extracts `board`, `whitePoints`, `blackPoints`, `result` (`&frac12; - &frac12;` -> `½ - ½`), `whiteElo`, `blackElo`.
- `chess-results` `art=0` roster fixture containing `Número de rondas 5`: parses `declaredTotalRounds: 5` and starting roster players.
- `chess-results` partial `rd=` selector (only `rd=1` link exists, all R1 boards finished, `dateEnd === todayISO`):
  - When `art=0` says `Número de rondas 5`: `isFinal` MUST be `false`.
  - When `art=0` omits round count (`declaredTotalRounds: null`) and `art=1` has no final marker: `isFinal` MUST be `false`.
  - When `currentRound === 5 === declaredTotalRounds`, all non-bye boards have results including forfeit `+-` / `1F`, and `todayISO >= dateEnd`: `isFinal` is `true`.
  - Same with `todayISO < dateEnd`: `isFinal` is `false`.
  - When `art=1` has `Clasificación final` / `Final Ranking` heading and `todayISO >= dateEnd`: `isFinal` is `true`.
- `assertValidChessResultsHtml` throws on `"Record not found"`, `"Serverfehler"`, and `"Laufzeitfehler"`.
- Cold cache with `currentRound === 0` populates `players` from `art=0` (chess-results) / base page (info64).

- [ ] **Step 2: Run test to verify failure**

Run: `npx vitest run tests/live-parsers.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `html.ts`, `info64.ts`, `chess-results.ts`, `index.ts`**

Keep HTML parsing pure and strict:
- `info64.ts`: on routine polling (`cachedRound >= 1`), probe `cachedRound + 2`, `cachedRound + 1`, and `cachedRound` (at most 3 round requests) instead of all rounds; on cold cache, probe downward from highest round link until the first round with `pairings.some(r => !r.isBye)`. Build deduplicated `players` union from base roster + pairings + standings.
- `chess-results.ts`: always append `&turdet=YES` (and `lan=2` if absent) and normalize via `normalizeChessResultsUrl`. Fetch `art=0&turdet=YES` when `cachedTotalRounds == null` or `currentRound === 0`. Treat `res` as finished when non-empty and not `'-'` / `'—'` / `'...'` / `'vs'` (counts `'1 - 0'`, `'0 - 1'`, `'½ - ½'`, `'+'`, `'-'`, `'+-'`, `'-+'`, `'1F'`, `'0F'`, `'='`). Map columns by normalized header label (`m.`/`brd.`/`bo.`, `white`/`blancas`, `black`/`negras`, `pts.`, `resultado`/`res.`, `rk.`/`pos.`, `nombre`/`name`, `elo`/`fide`, `des 1`/`tb1`/`bh`).

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/live-parsers.test.ts`
Expected: PASS.

---

### Task 3: Localized Notification Messages & Web Push Sender (`web-push`)

**Files:**
- Modify: `package.json`, `package-lock.json`
- Create: `src/lib/live/messages.ts`
- Create: `src/lib/live/push.ts`
- Test: `tests/live-messages-push.test.ts`

**Interfaces:**
- Consumes: `LiveContestSnapshot`, `LiveEventType`, `LivePushPayload` from `src/lib/live/types.ts`; `Lang` from `src/lib/types.ts`.
- Produces:
  - `src/lib/live/messages.ts`: `buildLivePushPayload(input: { slug: string; sectionKey: string; sectionLabel?: string | null; title: string; lang: Lang; eventType: LiveEventType; round: number; snapshot: LiveContestSnapshot; pinnedPlayerKey?: string | null; pinnedPlayerName?: string | null }): LivePushPayload`
  - `src/lib/live/push.ts`:
    - `export interface VapidConfig { publicKey: string; privateKey: string; subject: string }`
    - `export interface PushSendResult { ok: boolean; statusCode?: number; gone?: boolean; error?: string }`
    - `export interface WebPushSender { send(sub: { endpoint: string; p256dh: string; auth: string }, payload: LivePushPayload): Promise<PushSendResult> }`
    - `readVapidConfigFromEnv(env?: Record<string, string | undefined>): VapidConfig | null`
    - `createWebPushSender(config: VapidConfig, sendNotificationFn?: typeof webPush.sendNotification): WebPushSender`

- [ ] **Step 1: Install `web-push` and `@types/web-push`**

Run: `npm install web-push && npm install -D @types/web-push` in `/home/ilarra/Projects/xake-egutegia`.

- [ ] **Step 2: Write failing tests in `tests/live-messages-push.test.ts`**

Assertions using the exact Spec Section 5.5 copy:
- Pinned player playing White (EU): title `"I Donostiako Gazte Sub-18 — R4"`, body `"7. mahaia (Zuriak): Larranaga Urcelay, Julen (1.5) vs Koroteev, Mikhail (1.5)"`, `url: "/t/2026-12-28-i-donostiako-gazte-sub-18-txapelketa#live"`, `tag: "live:2026-12-28-i-donostiako-gazte-sub-18-txapelketa:main"`.
- Pinned player playing Black (ES): `"Mesa 7 (Negras): Koroteev, Mikhail (1.5) vs Larranaga Urcelay, Julen (1.5)"`.
- Pinned player bye (EU & ES): `"<Player> (<Pts>) — Atsedena"` and `"<Player> (<Pts>) — Descanso"`.
- Pinned player final standings (EU & ES): title ends with `"Sailkapen finala"` / `"Clasificación final"`, body `"#3 <Player> (2.5 pt)"`.
- Multi-section event appends `(${sectionLabel})` to title and sets `url: "/t/<slug>?section=<sectionKey>#live"`.
- No pin (or pinned player absent from table) falls back to tournament-wide copy (`"4. txandako parekatzeak prest (8 mahai)"` / `"Emparejamientos de la ronda 4 listos (8 mesas)"` / `"Sailkapen finala prest (16 jokalari)"` / `"Clasificación final lista (16 jugadores)"`).
- `readVapidConfigFromEnv` returns `null` when either key is missing; defaults `subject` to `'mailto:xakeegutegia@gmail.com'`.
- `createWebPushSender` sends `TTL: 3600`, `urgency: 'high'`, classifies `404`/`410` as `{ ok: false, gone: true, statusCode }`, and `503`/network error as `{ ok: false, gone: false, statusCode?, error }`.

- [ ] **Step 3: Run test to verify failure**

Run: `npx vitest run tests/live-messages-push.test.ts`
Expected: FAIL.

- [ ] **Step 4: Implement `messages.ts` and `push.ts`, then verify `esbuild` bundling**

Implement exact templates from Spec Section 5.5 and wrap `web-push`. Immediately run `npm run build:server` to confirm `web-push` bundles cleanly into `dist-server/server.mjs` (if `esbuild` fails on a CJS dynamic require, hand back or adjust bundling per the spec note before proceeding).

- [ ] **Step 5: Run tests and server bundle check**

Run: `npx vitest run tests/live-messages-push.test.ts && npm run build:server`
Expected: PASS and `dist-server/server.mjs` builds cleanly.

---

### Task 4: Play-Window Scheduler, Fan-Out, Retry/Recovery & Daily Purge

**Files:**
- Create: `src/lib/live/scheduler.ts`
- Test: `tests/live-scheduler.test.ts`

**Interfaces:**
- Consumes: Task 1 store/sources, Task 2 `fetchLiveContestSnapshot`, Task 3 `buildLivePushPayload` + `WebPushSender`, `getMadridNow` + `parseTimeToMinutes` from `src/lib/filter.ts`, `addDaysISO` from `src/lib/newsletter/validation.ts`, `D1LikeDatabase` from `src/lib/newsletter/types.ts`, `Tournament` from `src/lib/types.ts`.
- Produces:
  - `export interface LiveSchedulerDeps { db: D1LikeDatabase; tournaments: Tournament[]; pushSender: WebPushSender | null; now?: () => Date; random?: () => number; fetchHtml?: (url: string) => Promise<string> }`
  - `computeNextCheckAt(input: { tournament: Pick<Tournament, 'date_start' | 'date_end' | 'time_start' | 'time_control'>; now: Date; isNewRound: boolean; consecutiveErrors: number; random?: () => number }): Date`
  - `fanOutLiveEvent(deps: LiveSchedulerDeps, slug: string, sectionKey: string, dryRun?: boolean): Promise<{ sent: number; failed: number; pruned: number }>`
  - `runRetryAndRecoveryPass(deps: LiveSchedulerDeps, dryRun?: boolean): Promise<{ sent: number; failed: number; pruned: number }>`
  - `runLiveTrackingCycle(deps: LiveSchedulerDeps, opts?: { slug?: string; sectionKey?: string; force?: boolean; dryRun?: boolean }): Promise<LiveTrackingRunSummary>`
  - `startLiveTrackingHeartbeat(deps: LiveSchedulerDeps, intervalMs?: number): { stop(): void }`

- [ ] **Step 1: Write failing tests in `tests/live-scheduler.test.ts`**

Use deterministic `now`, `random: () => 0.5`, mock `fetchHtml`, and mock `pushSender`:
- `computeNextCheckAt`:
  - Before `date_start` `(time_start ?? 09:00) - 30 min`: jumps to that start moment (Europe/Madrid DST-aware).
  - Overnight `22:30–08:30` Europe/Madrid: jumps to next `08:30` Europe/Madrid.
  - `isNewRound: true`: `blitz` `10m + 2.5m`, `rapid` `20m + 2.5m`, `classical`/null `45m + 2.5m`.
  - Steady-state (`isNewRound: false`, `consecutiveErrors: 0`): `5m + 2.5m` (`random = 0.5`).
  - Errors (`consecutiveErrors: 1, 2, 5`): `10m`, `20m`, `60m` (+ `0–60s` jitter).
- Unwatched tournament is never fetched in `runLiveTrackingCycle`.
- Outage recovery (`needs_baseline = 1`):
  - Pre-Round-1 subscriber (`date_start === todayISO`, R1 drops): clears `needs_baseline` and **receives** Round 1 push.
  - Mid-tournament subscriber (`currentRound === 2`): clears `needs_baseline`, seeds `last_notified_event_key = 'round_pairings:2'`, and receives **no** push.
- HTTP `410` from `pushSender` deletes the `push_subscriptions` row (cascading watches & send logs) and increments `pruned`.
- HTTP `503` marks `'failed'` with `next_retry_at = now + 2 min` (`attempts: 1`); retry after 2 min fails -> `next_retry_at = now + 10 min` (`attempts: 2`); retry after 10 min succeeds -> `'sent'`, and **only then** does `final_standings` mark the watch `expired`.
- A `'sending'` row whose `updated_at` is 6 minutes old is reclaimed by `runRetryAndRecoveryPass` and retried.
- `final_standings` expiry gives up waiting after `final_detected_at + 60 min`.
- `runLiveTrackingCycle` runs `purgeExpiredLiveData` at most once per 24h (tracked via module/scheduler state) and purges expired watches, `pinned_player_name`, orphan subscriptions, and `snapshot_json` past `date_end + 7 days`.
- `startLiveTrackingHeartbeat` guards against overlapping ticks and clears interval on `stop()`.

- [ ] **Step 2: Run test to verify failure**

Run: `npx vitest run tests/live-scheduler.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `src/lib/live/scheduler.ts`**

Exact UTC↔Europe/Madrid conversion using `Intl.DateTimeFormat` parts (reusing `getMadridNow`) without external date libraries. Keep retry recovery running on every heartbeat tick independent of upstream `next_check_at`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/live-scheduler.test.ts`
Expected: PASS.

---

### Task 5: Live HTTP API Routes, Server/Worker Integration & `public/sw.js` Push Handlers

**Files:**
- Create: `src/lib/live/handlers.ts`
- Modify: `src/server.ts` (add `live?: LiveServerOptions` to `AppServerOptions`, wire `/api/live/*` & `/api/admin/run-live-tracking`, start heartbeat in `isEntrypoint()`, stop heartbeat in `shutdown()`/`server.on('close')`)
- Modify: `src/worker.ts` (return `501` JSON for `/api/live/*` and `/api/admin/run-live-tracking`)
- Modify: `public/sw.js` (bump `CACHE_VERSION` to `'xake-v2'`, add `push` and `notificationclick` listeners)
- Test: `tests/live-api.test.ts`
- Modify: `tests/pwa.test.ts`, `tests/server.test.ts`

**Interfaces:**
- Consumes: Tasks 1–4; `isAdminAuthorized`, `jsonResponse`, `readJsonBody` from `src/lib/newsletter/handlers.ts`; `generateHexToken`, `normalizeLang` from `src/lib/newsletter/validation.ts`; `getMadridTodayISO` from `src/lib/filter.ts`.
- Produces:
  - `export interface LiveApiDeps { db: D1LikeDatabase; tournaments: Tournament[]; vapidPublicKey: string | null; pushSender: WebPushSender | null; now?: () => Date; random?: () => number; adminSecret?: string; fetchHtml?: (url: string) => Promise<string>; scheduleFanOut?: (slug: string, sectionKey: string) => void }`
  - `handleLiveApi(request: Request, deps: LiveApiDeps): Promise<Response | null>`
  - Routes:
    - `GET /api/live/config`
    - `GET /api/live/tournaments/:slug` (`?section=<key>&refresh=1`)
    - `POST /api/live/push/subscribe` (IP rate limit: 20 req / 10 min in `src/server.ts`)
    - `POST /api/live/push/update`
    - `POST /api/live/push/unsubscribe`
    - `POST /api/live/push/status`
    - `POST /api/admin/run-live-tracking` (Bearer `ADMIN_SECRET`)

- [ ] **Step 1: Write failing tests in `tests/live-api.test.ts` and update `tests/pwa.test.ts` + `tests/server.test.ts`**

Test assertions:
- `GET /api/live/config` returns `{ pushEnabled, vapidPublicKey }` with `Cache-Control: no-store` and `X-Robots-Tag: noindex, nofollow`.
- `GET /api/live/tournaments/:slug?refresh=1`: coalesces 2 concurrent uncached calls into 1 upstream fetch; enforces 2-min cooldown; returns `{ eligible, trackingOpen, sections, sectionKey, sourceUrl, provider, snapshot, lastCheckedAt, stale, error }`; when a `?refresh=1` fetch advances from Round 3 to Round 4, it updates `latest_event_key = 'round_pairings:4'` and invokes `scheduleFanOut` (leaving existing subscribers notified — never swallowed!).
- `POST /api/live/push/subscribe`:
  - Rejects non-HTTPS endpoints / missing keys with `400`.
  - Rejects closed contests (`final_detected_at !== null` or `todayISO > date_end + 1d`) with `409`.
  - Succeeds (`200`) on open contest, seeds `last_notified_event_key = latest_event_key` (`needs_baseline = 0`, no stale push), and returns `{ ok: true, manageToken, active: true, pinnedPlayerKey, pinnedPlayerName }`.
  - Succeeds (`200`) when initial upstream fetch fails on uncached contest, storing `needs_baseline = 1`.
  - IP rate limit enforced at 20 req / 10 min in `server.test.ts` (configurable via `options.live.subscribeRateLimit`).
- `POST /api/live/push/update`, `/api/live/push/status`, `/api/live/push/unsubscribe` enforce `manageToken` / exact `endpoint` match and never leak other watches.
- `POST /api/admin/run-live-tracking` returns `401` without Bearer secret and runs a cycle with secret.
- `tests/pwa.test.ts` checks `public/sw.js` contains `'xake-v2'`, `'push'`, `'notificationclick'`, and rejects cross-origin notification click URLs (same-origin relative path guard).
- `tests/server.test.ts` verifies `/api/live/config` responds `200` and `/api/live/push/subscribe` rate-limits cleanly.

- [ ] **Step 2: Run tests to verify failure**

Run: `npx vitest run tests/live-api.test.ts tests/pwa.test.ts tests/server.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `handlers.ts`, update `src/server.ts`, `src/worker.ts`, and `public/sw.js`**

- In `handlers.ts`: keep an in-memory `Map<string, Promise<...>>` for per-`(slug, sectionKey)` fetch coalescing. When `scheduleFanOut` is not injected, default to `void fanOutLiveEvent(...).catch(...)` inside `src/server.ts` so `GET ?refresh=1` doesn't block the user's HTTP response.
- In `src/server.ts`: read VAPID config via `readVapidConfigFromEnv()`; allow injecting mock `pushSender`, `vapidPublicKey`, `fetchHtml`, and `subscribeRateLimit` via `options.live` for tests. Start `startLiveTrackingHeartbeat` in `isEntrypoint()` only (not inside `createAppServer()`, so tests control ticks deterministically).
- In `public/sw.js`: bump `CACHE_VERSION = 'xake-v2'`; add `push` (`showNotification` with `icon: '/icons/icon-192.png'`, `badge: '/icons/icon-192.png'`, `tag`, `renotify: true`, `data: { url }`) and `notificationclick` (close notification, allow only relative path starting with `'/'` and not `'//'`, focus+navigate existing same-origin client or `openWindow`).

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/live-api.test.ts tests/pwa.test.ts tests/server.test.ts`
Expected: PASS.

---

### Task 6: Bilingual Copy (`i18n.ts`), Non-PII Analytics (`analytics.ts`) & Privacy Notice (`privacy.astro`)

**Files:**
- Modify: `src/lib/i18n.ts`
- Modify: `src/lib/analytics.ts`
- Modify: `src/pages/privacy.astro`
- Test: `tests/analytics.test.ts`

**Interfaces:**
- Consumes: existing `COPY` structure in `src/lib/i18n.ts`, `UMAMI_EVENTS` in `src/lib/analytics.ts`.
- Produces:
  - EU & ES keys in `COPY`: `liveCardHeading`, `liveUpdatedAt`, `liveRefreshBtn`, `liveRefreshing`, `liveFollowBtn`, `liveFollowingBtn`, `livePushIosHint`, `livePushDeniedHint`, `livePushPrivacyNote`, `livePinLabel`, `livePinPlaceholder`, `livePinClear`, `livePinnedTag`, `liveTabPairings`, `liveTabResults`, `liveTabStandings`, `liveByeLabel`, `liveBoardLabel`, `liveWhiteLabel`, `liveBlackLabel`, `liveStandingsColRank`, `liveStandingsColPlayer`, `liveStandingsColPts`, `liveStandingsColTb`, `liveEmptyPairings`, `liveEmptyStandings`, `liveErrorFallback`, `liveStaleNote`, `liveExternalLink`.
  - `UMAMI_EVENTS`: `LIVE_VIEW_OPEN: 'live-view-open'`, `LIVE_PUSH_SUBSCRIBE: 'live-push-subscribe'`, `LIVE_PUSH_UNSUBSCRIBE: 'live-push-unsubscribe'`, `LIVE_PIN_TOGGLE: 'live-pin-toggle'`.

- [ ] **Step 1: Add failing test assertions in `tests/analytics.test.ts`**

Verify `UMAMI_EVENTS.LIVE_VIEW_OPEN`, `LIVE_PUSH_SUBSCRIBE`, `LIVE_PUSH_UNSUBSCRIBE`, `LIVE_PIN_TOGGLE` exist and that `sanitizeEventProps` strips accidental email values while preserving `{ slug, section, has_pin, lang }`.

- [ ] **Step 2: Run test to verify failure**

Run: `npx vitest run tests/analytics.test.ts`
Expected: FAIL.

- [ ] **Step 3: Update `src/lib/i18n.ts`, `src/lib/analytics.ts`, and `src/pages/privacy.astro`**

In `src/pages/privacy.astro` (both `data-hub-eu` and `data-hub-es` + visible Basque text), document:
- Web Push subscription data (`endpoint`, encryption keys, language, optional pinned player name — including minors in youth tournaments) and technical push send logs.
- Browser push delivery services (Google FCM, Mozilla Autopush, Apple Push) as delivery processors alongside Hetzner (EU) and Resend.
- Immediate deletion when disabling notifications on a tournament.
- Automatic deletion of expired watches (including `pinned_player_name`), send logs, orphaned push subscriptions, and cached live tournament snapshots 7 days after the tournament ends.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/analytics.test.ts`
Expected: PASS.

---

### Task 7: Live Tracking UI on `/t/<slug>#live` + Client Controller + Styles

**Files:**
- Create: `src/lib/live/client.ts`
- Modify: `src/pages/t/[slug].astro`
- Modify: `src/styles/global.css`
- Test: `tests/live-client.test.ts`

**Interfaces:**
- Consumes: Task 1 `LiveContestSnapshot`/`LiveSource`/`normalizePlayerKey`, Task 6 `COPY`/`UMAMI_EVENTS`, Task 5 `/api/live/*` routes.
- Produces:
  - `src/lib/live/client.ts`:
    - `export interface LiveClientConfig { slug: string; dateStart: string; dateEnd: string; sections: Array<{ sectionKey: string; label: string; sourceUrl: string }> }`
    - `urlBase64ToUint8Array(base64String: string): Uint8Array`
    - `isIosNonStandalone(userAgent: string, isStandalone: boolean): boolean`
    - `pickDefaultLiveTab(snapshot: LiveContestSnapshot | null): 'pairings' | 'results' | 'standings'`
    - `findPinnedPlayerView(snapshot: LiveContestSnapshot, pinnedKey: string, lang: Lang): { name: string; points: string | null; pairingLine: string | null; rankLine: string | null } | null`
    - `renderLiveBodyHtml(snapshot: LiveContestSnapshot, tab: 'pairings' | 'results' | 'standings', pinnedKey: string | null, lang: Lang): string`
    - `initLiveTracker(config: LiveClientConfig): void`

- [ ] **Step 1: Write failing tests in `tests/live-client.test.ts`**

Assertions:
- `urlBase64ToUint8Array` converts a known base64url VAPID string accurately.
- `isIosNonStandalone` returns `true` for iPhone/iPad Safari when `isStandalone === false`, `false` when `isStandalone === true` or on Android Chrome.
- `pickDefaultLiveTab` returns `'standings'` when `snapshot === null`, `currentRound === 0`, or `isFinal === true`; `'pairings'` otherwise.
- `findPinnedPlayerView` matches `"Larrañaga Urcelay, Julen"` with `"larranaga urcelay julen"` across pairings (White/Black), bye rows, and standings.
- `renderLiveBodyHtml` escapes `<script>alert(1)</script>` and attribute quotes in player names and club names (`&lt;script&gt;`), highlights the pinned player row with `is-pinned`, and omits raw HTML injection.

- [ ] **Step 2: Run test to verify failure**

Run: `npx vitest run tests/live-client.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `src/lib/live/client.ts`, mount UI in `src/pages/t/[slug].astro`, and add styles in `src/styles/global.css`**

- In `src/pages/t/[slug].astro`: compute `liveSources = resolveLiveSources(t)` at build time and embed it in `detailI18nPayload` (keeping static HTML clean). Render `<section id="live" class="live-tracker-card hidden">` right below `.detail-actions` inside `.detail-card`, initialized via `initLiveTracker(...)` only when `isLiveUiVisible(t, getMadridNow().dateISO)` and `liveSources.length > 0`.
- In `client.ts`:
  - Read initial `?section=` query param (defaulting to first section) and update URL via `history.replaceState` when switching section pills.
  - Fetch `/api/live/config` + `/api/live/tournaments/:slug?section=<key>`.
  - Hide push toggle button when `!pushEnabled || !trackingOpen`; show inline iOS hint on non-standalone iOS Safari; show denied hint when `Notification.permission === 'denied'`; show privacy micro-link next to opt-in.
  - Persist local pin in `localStorage` under `xake-live-pin:<slug>:<sectionKey>` and automatically POST `/api/live/push/update` when a watch `manageToken` is active.
  - Re-check existing browser `pushManager.getSubscription()` on load and call `POST /api/live/push/status` to restore active watch state + pinned player.
  - Refresh button calls `?refresh=1`, disabling for 10s to feel responsive while the server enforces the 2-min cooldown.
  - Fire `UMAMI_EVENTS.LIVE_*` events with **no** player names, endpoints, or tokens.
  - Listen for `xake:langchange` to re-render labels, tabs, and pinned summary immediately.
- In `global.css`: compact mobile-friendly styles using existing `--baize`, `--amber`, `--surface`, `--surface-subtle`, `--border`, `--accent-soft` tokens, automatic dark-mode compatibility, and no horizontal page overflow.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/live-client.test.ts`
Expected: PASS.

---

### Task 8: Full Verification & Bundled Server Smoke Check

**Files:**
- Verify only (no new product files).

- [ ] **Step 1: Run full typecheck, unit tests, static build, and server bundle**

Run in `/home/ilarra/Projects/xake-egutegia`:
```bash
npm run check && npm test && npm run build && npm run build:server
```
Expected: All four exit `0` with `0 errors`, all test files passing, static site built, and `dist-server/server.mjs` emitted cleanly.

- [ ] **Step 2: Smoke-test the bundled production server (`dist-server/server.mjs`)**

Run a quick ephemeral Node 22 check starting `node dist-server/server.mjs` on `PORT=0` (or a free local port like `3999`) with `DIST_DIR=./dist` and `NEWSLETTER_DB_PATH=/tmp/xake-live-smoke.sqlite` (delete temp file afterward): verify `GET /healthz` (`200 ok`), `GET /api/live/config` (`200` JSON with `pushEnabled: false`, `X-Robots-Tag: noindex, nofollow`), and `GET /sw.js` (`200`, `Cache-Control: no-cache`, contains `xake-v2` and `notificationclick`).

- [ ] **Step 3: Check git status**

Run: `git status --short`
Expected: Only the expected new/modified files from Tasks 1–7, no stray temporary files. Do **not** commit or push unless the user asks.

- [ ] **Step 4: Report completion and Dokploy setup instructions**

Note the 3 env vars to add in Dokploy (`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT=mailto:xakeegutegia@gmail.com`) and the exact command to generate a keypair (`npx web-push generate-vapid-keys`).
