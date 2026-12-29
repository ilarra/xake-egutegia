# xake.app Live Round Tracking & Web Push Notifications — Design

- **Date:** 2026-12-29
- **Repo:** `~/Projects/xake-egutegia` (`https://xake.app`)
- **Status:** Draft (pending approval)

## 1. Intent & Why

Parents, players, and coaches following an active multi-round chess tournament currently have to keep refreshing `info64.org` or `chess-results.com` on their phones between rounds to see when pairings drop, what board they are on, and how the standings look. Those external sites are awkward on mobile, and `chess-results.com` intermittently throws server errors (`Serverfehler`) under traffic spikes.

Now that `xake.app` is installable as an Android PWA with a root service worker (`public/sw.js`) and web app manifest (`public/manifest.webmanifest`), adding **Web Push notifications plus a cached in-app live progress view** inside `/t/<slug>#live` lets users follow a specific tournament in semi-real time, get notified when each round is ready (optionally personalized for one pinned player), and jump straight into fast mobile pairings, previous-round results, and standings without hammering upstream federation sites.

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- **One-tap Web Push opt-in per contest (and section):** Users subscribe directly from `/t/<slug>` with zero email address, password, or confirmation link. Multi-section individual events let users follow a specific section independently.
- **Optional single-player pinning** *(user decision)*: Users can select one player from the tournament roster (stored locally even without push, and synced to the server watch when push is enabled). Push notifications highlight that player's board, color, opponent, and accumulated points (or bye / final rank), and the live view pins their card at the top and highlights their row.
- **Pairings-first notification cadence — Option A** *(user decision)*: Send **1 push per round** when real pairings for the next round appear (ignoring pre-entered bye rows on `info64.org`), plus **1 push** when final standings settle after the last round. No immediate push on subscribe for a round that is already paired.
- **Smart play-window polling** *(user decision)*: Poll only contests with at least one active push follower, using randomized **5–10 minute** intervals during active round-transition windows, a post-pairing quiet delay derived from the tournament's time control, overnight quiet hours (`22:30–08:30` Europe/Madrid), exponential backoff on upstream errors, and automatic expiry after completion or `date_end + 1 day`.
- **Cached in-app live view (`/t/<slug>#live`):** Tapping a push notification opens the installed PWA directly to `/t/<slug>#live` (or `?section=<key>#live` for multi-section events), hydrated from our SQLite snapshot cache with bilingual `EU` / `ES` tabs for `[Pairings R#]` (showing accumulated points per player), `[Results R#-1]`, and `[Standings]`.
- **Dual upstream support:** Support both `info64.org` and `chess-results.com` individual tournaments (covering all 7 ongoing tournaments and 40 of 72 total entries in the current catalog).

### Non-Goals (v1)
- Team tournaments (`participants_unit === 'teams'`, `info64.org/team/...`, `chess-results.com` `art=46`) — keep the existing external tracking link.
- Separate notifications when all results of a round finish (Option B was declined in favor of Option A).
- Mid-round board-by-board result notifications.
- Live move-by-move PGN broadcasts (keep the existing external `live_url` button).
- Pinning multiple players on a single subscription (0 or 1 player per watch in v1).
- Migrating pre-tournament email alerts or the weekly digest newsletter onto Web Push.
- User accounts, logins, or cross-device watch synchronization.

### Anti-Goals
- Firing false notifications caused by pre-entered bye rows (`=` / `0` with no Black opponent) on `info64.org` before real White-vs-Black pairings exist.
- Sending duplicate push notifications across server restarts, retries, or overlapping scheduler ticks.
- Sending an immediate stale push when a user subscribes mid-tournament to a round that is already posted.
- Polling tournaments that have zero active push watchers, or forwarding bursts of end-user taps directly to `chess-results.com`.
- Overwriting a valid cached snapshot when an upstream fetch returns an error, timeout, `"Record not found"`, or ASP.NET `Serverfehler`.
- Exposing push `endpoint` URLs, `p256dh` / `auth` keys, `manage_token`s, or VAPID private keys in public API responses, HTML, logs, or Umami analytics.
- Regressing static Astro builds, `.ics` calendar feeds, email alerts, community publishing, or Cloudflare Worker compilation (`src/worker.ts`).

## 3. Constraints

- **Production runtime:** Single-container Node 22 server in Dokploy (`Dockerfile`), built from `src/server.ts` into `dist-server/server.mjs` via `esbuild` (`npm run build:server`), backed by WAL-mode SQLite (`/data/newsletter.sqlite`) through `node:sqlite` (`src/lib/newsletter/sqlite-db.ts`).
- **Docker packaging:** The `Dockerfile` runner stage only copies `dist/` and `dist-server/server.mjs` (not `node_modules/`). If `web-push` is added, it must bundle cleanly into `dist-server/server.mjs` via `esbuild` (otherwise install production dependencies in the runner stage or use a small Web Crypto RFC 8291/8292 sender).
- **Static Astro site (`output: 'static'`):** Tournament pages are pre-rendered at build time, so live pairings, results, standings, and rosters must be loaded dynamically from `/api/live/...`.
- **Upstream quirks observed in live checks (2026-12-29):**
  - `info64.org`: rejects HTTP/2 in some clients (`PROTOCOL_ERROR`); requests must use HTTP/1.1 with a realistic browser `User-Agent` and timeout. Round tables live at `/<slug>/<round>` and standings at `/<slug>/standings`. Future rounds exist with bye-only rows (`=` / `0`, blank Black player), which must not count as paired rounds.
  - `chess-results.com`: requires `&turdet=YES` on `art=2&rd=N` (pairings), `art=1&rd=N` (standings), and `art=0` (starting roster) to reliably render `table.CRs1` with full round links (`rd=1..N`). Intermittent responses include `"Record not found"` and ASP.NET `Serverfehler` / runtime error HTML.
- **VAPID configuration:** Web Push requires `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and `VAPID_SUBJECT` (e.g. `mailto:xakeegutegia@gmail.com`) in Dokploy environment variables. When unset, the live view still works read-only and the push opt-in control degrades cleanly (disabled/hidden with no runtime crash).
- **iOS Web Push limitation:** On iOS Safari (16.4+), Web Push only works after adding the site to the Home Screen (`display-mode: standalone`). Show a concise inline install hint instead of a broken permission button on non-standalone iOS Safari.
- **Privacy & crawler hygiene:** `/api/live/*` responses return `Cache-Control: no-store` and `X-Robots-Tag: noindex, nofollow`. Never store or log raw push keys outside SQLite. Update `src/pages/privacy.astro` (EU + ES) to document Web Push delivery processors (browser push services: FCM, Mozilla Autopush, Apple Push), optional pinned player names (including minors in youth tournaments), immediate deletion on unsubscribe, and automatic post-tournament purge.

## 4. Approaches Considered

| Approach | Summary | Trade-offs |
| --- | --- | --- |
| **1. In-process poller in `src/server.ts` + SQLite snapshot cache + `/t/<slug>#live`** *(Chosen)* | Lightweight 60-second heartbeat inside the Dokploy Node server polls only watched active contests according to `next_check_at` in SQLite; caches normalized snapshots in SQLite; serves `/t/<slug>#live` and sends Web Push via `web-push`. | Zero extra cron plumbing beyond two VAPID env vars, instant loads for users, shields `chess-results.com` from burst traffic, keeps everything in one codebase. Assumes the single Dokploy Node container stays the production runtime. |
| **2. External cron hitting `/api/admin/run-live-tracking`** | Same parsers, cache, UI, and Web Push delivery, but `server.ts` remains purely request-driven and a 5-minute external/Dokploy cron triggers polling. | Easier if scaling to multiple replicas or migrating fully to Cloudflare Workers, at the cost of extra cron setup and coarser scheduling around fixed cron ticks. |
| **3. Push-only redirect to external sites** | Same poller and push notifications, but tapping opens `info64.org` / `chess-results.com` directly. | Smaller frontend build, but bounces users out of the installed PWA into unstyled external tables, loses pinned-player highlighting on screen, and drives user taps straight at flaky `chess-results.com` nodes. |

**Decision:** **Approach 1** (selected by user). We also keep `POST /api/admin/run-live-tracking` so polling can be exercised manually, in tests, or from an external scheduler later without refactoring.

## 5. Architecture & Behavior

### 5.1 Eligible Contests & Multi-Section Resolution

A dedicated helper `resolveLiveSources(tournament)` (in `src/lib/live/sources.ts`) extracts trackable individual sources:

- Skip tournaments where `field_stats?.participants_unit === 'teams'`, or URLs matching `info64.org/team/` or `chess-results.com` `art=46`.
- For multi-section events (`field_stats.sections.length >= 2`), emit one source per section that has a supported `info64.org` or `chess-results.com` URL, using a deterministic slugified `sectionKey` derived from `section.label` (falling back to `sec-<index>` if empty/colliding).
- For single-section events, emit one source with `sectionKey: 'main'` from `tournament.chess_results_url` (or `tournament.source_url` if it points to `info64.org`).
- Normalize `chess-results.com` URLs via `normalizeChessResultsUrl()` in `src/lib/stats.ts` (stripping transient `s<N>.` shard subdomains and `SNode`).

**Live UI visibility window on `/t/<slug>`:** Show the live section starting from `date_start - 1 day` through `date_end + 7 days` (Europe/Madrid) whenever `resolveLiveSources(tournament)` returns at least one source. This lets families open the roster, pin a player, and subscribe the evening before Round 1, and lets them still review final standings for a week afterward.

### 5.2 Normalized Snapshot Model & Upstream Parsers (`src/lib/live/parsers/`)

```ts
export type LiveProvider = 'info64' | 'chess-results';

export interface LivePlayerRef {
  playerKey: string;      // normalized key for cross-table matching
  name: string;           // raw display name ("Last, First")
  rank?: number | null;   // starting rank / seed when known
  elo?: number | null;
  club?: string | null;
}

export interface LivePairingRow {
  board: number;
  whiteName: string;
  whiteKey: string;
  whitePoints: string;    // e.g. "1.5"
  whiteElo: number | null;
  blackName: string | null; // null on bye / pairing-exempt row
  blackKey: string | null;
  blackPoints: string | null;
  blackElo: number | null;
  result: string | null;  // null while pending; e.g. "1 - 0", "½ - ½", "0 - 1", "=", "0"
  isBye: boolean;
}

export interface LiveStandingRow {
  pos: number;
  playerKey: string;
  name: string;
  points: string;
  tiebreak: string | null;
  elo: number | null;
  club: string | null;
}

export interface LiveContestSnapshot {
  provider: LiveProvider;
  sourceUrl: string;
  fetchedAt: string;           // ISO timestamp
  totalRounds: number | null;
  currentRound: number;        // 0 if roster-only (no real paired round yet)
  currentRoundComplete: boolean;
  isFinal: boolean;            // true when final round reached & all non-bye boards have results
  pairings: LivePairingRow[];          // for currentRound (empty when currentRound === 0)
  previousRound: number | null;        // currentRound - 1 when >= 1
  previousResults: LivePairingRow[];   // for previousRound
  standings: LiveStandingRow[];
  players: LivePlayerRef[];    // deduplicated union from roster, pairings, and standings
}
```

**Player key normalization (`normalizePlayerKey`):** Trim, strip Unicode combining diacritics (`NFD`), lowercase, collapse punctuation/hyphens/commas into single spaces, and collapse repeated whitespace. Example: `"Larrañaga Urcelay, Julen"` → `"larranaga urcelay julen"`. This keeps pinned-player matching stable across pairings, byes, and standings tables even when accents or spacing vary slightly.

**`info64.org` parser:**
1. Force HTTP/1.1 fetch (Node `http`/`https` or `undici` dispatcher configured without HTTP/2, with browser `User-Agent` and `10s` timeout).
2. Fetch base page (`/<slug>`) to extract round links (`/<slug>/<N>`) → `totalRounds` (info64 publishes all scheduled round links up front on the base page), plus initial player roster.
3. Probe round pages from highest candidate round downward (skipping already-empty ranges by checking the highest round > cached `currentRound` first, or scanning conservatively with minimal requests: at most cached `currentRound`, `currentRound + 1`, and `currentRound + 2` during routine polling; full downward scan only on cold cache).
4. **Real pairing guard:** A round qualifies as paired (`currentRound`) **only** when its table contains **at least 1 row where both White and Black player names are non-empty** (`isBye === false`). Rounds containing only bye rows (`=` / `0`, `&nbsp;` / blank Black cell) are treated as *not yet paired*.
5. Fetch `previousRound = currentRound - 1` (if `>= 1`) and `/<slug>/standings`.
6. Normalize result strings (`&frac12;` / `0.5` / `½`, forfeit tokens such as `+-` / `-+` / `1F` / `0F`), points, and Elo (`0` → `null`). Set `isFinal = true` **only** when `totalRounds !== null && currentRound === totalRounds`, `todayISO >= date_end`, and every non-bye row in `pairings` has a non-empty result (postponed/blank boards block `isFinal` until resolved; watches still expire naturally after `date_end + 1 day`).

**`chess-results.com` parser:**
1. Fetch `art=2&turdet=YES` (default pairings overview) with `10s` timeout and browser `User-Agent`; reject HTML containing `"Record not found"`, `"Serverfehler"`, or `"Laufzeitfehler"` as upstream errors (do not overwrite cached snapshot).
2. **Authoritative `totalRounds` (never derived from `rd=` links alone):** Because live `chess-results.com` round selectors often list only rounds *created so far*, fetch `art=0&turdet=YES` on cold cache (or whenever `total_rounds` is not yet stored in `live_contest_states`) and parse the declared round count (`Número de rondas <N>` / `Number of rounds <N>` / `Ronden <N>`). Cache `declared_total_rounds` on `live_contest_states` so routine polling does not refetch `art=0`. If `declared_total_rounds` cannot be parsed, leave `totalRounds = null` and rely solely on explicit final ranking markers (`Clasificación final` / `Final Ranking` heading) with `todayISO >= date_end` — **never** emit `final_standings` from `currentRound === max(rd=)`.
3. Parse available `rd=<N>` links from `art=2&turdet=YES` to find candidate rounds and fetch `art=2&rd=<currentRound>&turdet=YES` for `pairings` (requiring >= 1 non-bye White-vs-Black row in `table.CRs1`). If `currentRound === 0` (no pairings posted yet), reuse the `art=0&turdet=YES` response to populate `players` so users can pin a player before Round 1.
4. When `currentRound >= 2`, fetch `art=2&rd=<currentRound - 1>&turdet=YES` for `previousResults`.
5. Fetch `art=1&rd=<standingsRound>&turdet=YES` (or latest completed round / `art=1&turdet=YES`) for `standings`. Set `isFinal = true` only when (`declared_total_rounds !== null && currentRound === declared_total_rounds` and all non-bye boards have results, counting forfeit notations as finished) **or** the standings page explicitly carries a final-ranking marker, gated by `todayISO >= date_end`.
6. Map column headers dynamically by normalized header text (`M.`/`Brd.`/`Bo.`, `White`/`Blancas`, `Black`/`Negras`, `Pts.`, `Resultado`/`Res.`, `Rk.`/`Pos.`, `Nombre`/`Name`, `Elo`/`FIDE`) because `chess-results.com` shifts optional columns (titles, FED, club) across tournaments.

### 5.3 SQLite Schema (extending `src/lib/newsletter/schema.ts`)

Add four tables to `NEWSLETTER_SCHEMA_SQL` (auto-created cleanly on server boot via `CREATE TABLE IF NOT EXISTS`):

```sql
CREATE TABLE IF NOT EXISTS live_contest_states (
  slug TEXT NOT NULL,
  section_key TEXT NOT NULL,
  provider TEXT NOT NULL,
  source_url TEXT NOT NULL,
  declared_total_rounds INTEGER, -- authoritative count from art=0 / info64 round list
  snapshot_json TEXT,
  highest_paired_round INTEGER NOT NULL DEFAULT 0, -- monotonic event baseline (never regresses)
  final_detected_at TEXT,        -- ISO timestamp when final_standings was first confirmed
  latest_event_key TEXT,         -- e.g. 'round_pairings:4' or 'final_standings:9'
  last_fanned_out_event_key TEXT,-- highest event already queued/processed for watches
  round_detected_at TEXT,        -- ISO timestamp when latest round_pairings was first seen
  last_checked_at TEXT,
  next_check_at TEXT,
  consecutive_errors INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (slug, section_key)
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  lang TEXT NOT NULL DEFAULT 'eu',
  user_agent TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS live_contest_watches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  subscription_id INTEGER NOT NULL REFERENCES push_subscriptions(id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  section_key TEXT NOT NULL,
  pinned_player_key TEXT,
  pinned_player_name TEXT,
  manage_token TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'active',  -- 'active' | 'expired'
  needs_baseline INTEGER NOT NULL DEFAULT 0, -- 1 when subscribe ran during an upstream outage
  last_notified_event_key TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(subscription_id, slug, section_key)
);

CREATE TABLE IF NOT EXISTS live_push_sends (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  watch_id INTEGER NOT NULL REFERENCES live_contest_watches(id) ON DELETE CASCADE,
  event_key TEXT NOT NULL,
  status TEXT NOT NULL,          -- 'sending' | 'sent' | 'failed'
  attempts INTEGER NOT NULL DEFAULT 1,
  next_retry_at TEXT,            -- populated on transient failures (429/5xx/network)
  error TEXT,
  sent_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(watch_id, event_key)
);

CREATE INDEX IF NOT EXISTS idx_live_watches_status_slug_sec
  ON live_contest_watches(status, slug, section_key);
CREATE INDEX IF NOT EXISTS idx_live_states_next_check
  ON live_contest_states(next_check_at);
CREATE INDEX IF NOT EXISTS idx_live_push_sends_retry
  ON live_push_sends(status, next_retry_at);
```

### 5.4 Play-Window Scheduler (`src/lib/live/scheduler.ts`)

- **Trigger mechanism:** Started from the `isEntrypoint()` block in `src/server.ts` with a `60s` `setInterval` heartbeat (cleared cleanly on `SIGTERM`/`SIGINT` shutdown, guarded by an in-flight boolean so ticks never overlap). Also exposed via `POST /api/admin/run-live-tracking` (Bearer `ADMIN_SECRET`, accepting `{ slug?, sectionKey?, force?, dryRun? }`).
- **Scope:** Queries distinct `(slug, section_key)` pairs that have **at least one `active` row** in `live_contest_watches` (so unwatched tournaments are never polled in the background).
- **Active window (Europe/Madrid via `getMadridNow`):**
  - Before `date_start` at `max(0, (parseTimeToMinutes(time_start) ?? 9 * 60) - 30)` min → skip and set `next_check_at` to that start moment.
  - Overnight quiet hours (`22:30` to `08:30`) → skip and set `next_check_at` to the next `08:30` Europe/Madrid.
  - Expiry: if `todayISO > addDaysISO(date_end, 1)` OR the state has already recorded and fanned out `final_standings:<N>`, mark remaining `active` watches for that `(slug, section_key)` as `expired` and stop polling.
- **Polling cadence (when `now >= next_check_at`):**
  - On upstream fetch error: increment `consecutive_errors`, keep existing `snapshot_json` untouched, store `last_error`, and schedule backoff `min(60, 5 * 2 ** min(consecutive_errors, 4))` minutes plus `0–60s` jitter.
  - On success: reset `consecutive_errors = 0`, `last_error = null`, save refreshed `snapshot_json`.
  - **Post-pairing quiet delay** *(user decision)*: When a **new** `round_pairings:<N>` event is detected (where `N` is strictly greater than previously cached round), set `round_detected_at = now` and delay the next check for expected round play time before polling starts again:
    - `blitz`: `10 min` + random `0–5 min`
    - `rapid`: `20 min` + random `0–5 min`
    - `classical` or unknown: `45 min` + random `0–5 min`
  - **Steady-state polling** *(user decision)*: Once past the post-pairing delay (or while waiting for Round 1 / final standings), schedule `next_check_at = now + random(5..10 min)`.
- **Single commit path & event detection (`persistLiveSnapshot`):**
  - Every successful upstream fetch — whether from the scheduler, `GET /api/live/tournaments/:slug`, or `POST /api/live/push/subscribe` — writes through **one** helper (`persistLiveSnapshot()` in `src/lib/live/store.ts`).
  - Comparisons use monotonic state columns (`highest_paired_round` and `final_detected_at`), **never** the mutable display JSON alone:
    - `round_pairings:<N>`: emitted when `snapshot.currentRound > highest_paired_round` and `snapshot.pairings.some(r => !r.isBye)`. Advances `highest_paired_round = N`, `latest_event_key = 'round_pairings:' + N`, `round_detected_at = now`.
    - `final_standings:<N>`: emitted when `snapshot.isFinal === true` and `final_detected_at === null` (only after `totalRounds` is authoritatively known or explicit final-ranking heading is present, and `todayISO >= date_end`). Sets `final_detected_at = now`, `latest_event_key = 'final_standings:' + N`.
  - Changes to individual board results or standings mid-round still update `snapshot_json` silently in SQLite without changing `latest_event_key` or sending a push.
  - Because `latest_event_key` and `last_fanned_out_event_key` are tracked separately, an on-demand `GET ?refresh=1` that sees Round 4 **never** causes the scheduler to miss Round 4: it advances `latest_event_key` immediately and leaves `last_fanned_out_event_key` behind so the next fan-out pass (triggered asynchronously right away for `GET` refreshes, or after seeding a new watch on `subscribe`) notifies all existing active watchers cleanly.
- **Deferred baseline resolution (`needs_baseline`):**
  - When a `needs_baseline = 1` watch sees its first successful snapshot: if `todayISO <= date_start` and `snapshot.currentRound <= 1`, clear `needs_baseline = 0` and allow normal notification (so a pre-Round-1 outage never swallows Round 1). Otherwise (mid-tournament, `currentRound >= 2` or `todayISO > date_start`), silently set `last_notified_event_key = latest_event_key` and `needs_baseline = 0`.
- **Idempotent fan-out, bounded retries & stale-subscription cleanup:**
  - For each `active` watch on `(slug, section_key)` where `needs_baseline = 0` and `last_notified_event_key !== latest_event_key`:
    - Atomically insert `(watch_id, event_key, 'sending', attempts=1, updated_at=now)` into `live_push_sends` (`INSERT OR IGNORE`).
    - Send encrypted Web Push payload via `web-push` (`TTL: 3600`, `urgency: 'high'`).
    - On `2xx`: mark `live_push_sends.status = 'sent'`, `next_retry_at = null`, and update `live_contest_watches.last_notified_event_key = eventKey`.
    - On HTTP `404` or `410` from the push service: delete the `push_subscriptions` row (which cascades to its watches and send logs) so dead endpoints stop wasting work.
    - On transient errors (`429`, `5xx`, network): mark `status = 'failed'`, record `error`, and if `attempts < 3`, schedule `next_retry_at` at `2 min` (after attempt 1), `10 min` (after attempt 2), or terminal failure after attempt 3 (all well within `TTL: 3600`).
  - **Retry & crash-recovery pass** (runs on every `60s` scheduler heartbeat independent of upstream `next_check_at`):
    - Reclaim any `'sending'` row whose `updated_at` is older than `5 minutes` (e.g. from a container restart) as retryable if `attempts < 3`.
    - Retry any `'failed'` row with `attempts < 3` and `next_retry_at <= now` (incrementing `attempts` and setting `status = 'sending'`).
  - **Expiry timing:** Mark remaining `active` watches for `(slug, section_key)` as `expired` only after `todayISO > addDaysISO(date_end, 1)`, **or** once `final_detected_at` is set, `last_fanned_out_event_key` equals `latest_event_key`, and either zero retryable `live_push_sends` remain or `now >= final_detected_at + 60 min`.
- **Daily data-retention purge** (runs inside the scheduler heartbeat at most once every 24 hours):
  - Delete `expired` `live_contest_watches` (including `pinned_player_name`, often a minor's name) and their `live_push_sends` when `date_end + 7 days < todayISO` (matching the live UI visibility window).
  - Delete orphaned `push_subscriptions` that have zero remaining rows in `live_contest_watches`.
  - Clear `snapshot_json` (setting it to `NULL`, or deleting the `live_contest_states` row if no watches remain) when `date_end + 7 days < todayISO`, so full tournament rosters/pairings/standings are not retained indefinitely.

### 5.5 Notification Copy & Service Worker (`public/sw.js`)

Localized using the subscription's saved `lang` (`eu` or `es`).

**Push payload JSON:**
```json
{
  "title": "I Donostiako Gazte Sub-18 — R4",
  "body": "7. mahaia (Zuriak): Larranaga (1.5) vs Koroteev (1.5)",
  "url": "/t/2026-12-28-i-donostiako-gazte-sub-18-txapelketa#live",
  "tag": "live:2026-12-28-i-donostiako-gazte-sub-18-txapelketa:main"
}
```
(For multi-section events, `title` appends `(${sectionLabel})` and `url` uses `/t/<slug>?section=<sectionKey>#live`.)

**Message templates:**
- **Pinned player paired:**
  - EU: `<Board>. mahaia (<Zuriak/Beltzak>): <Player> (<Pts>) vs <Opponent> (<OppPts>)`
  - ES: `Mesa <Board> (<Blancas/Negras>): <Player> (<Pts>) vs <Opponent> (<OppPts>)`
- **Pinned player bye:**
  - EU: `<Player> (<Pts>) — Atsedena`
  - ES: `<Player> (<Pts>) — Descanso`
- **Pinned player final standings** *(if found in `standings`)*:
  - EU title: `<Title> — Sailkapen finala` / body: `#<Pos> <Player> (<Pts> pt)`
  - ES title: `<Title> — Clasificación final` / body: `#<Pos> <Player> (<Pts> pt)`
- **Tournament-wide (no pin, or pinned player not found in current table):**
  - Pairings EU: `<N>. txandako parekatzeak prest (<M> mahai)`
  - Pairings ES: `Emparejamientos de la ronda <N> listos (<M> mesas)`
  - Final EU: `Sailkapen finala prest (<K> jokalari)`
  - Final ES: `Clasificación final lista (<K> jugadores)`

**Service Worker updates (`public/sw.js`):**
- Bump `CACHE_VERSION` from `'xake-v1'` to `'xake-v2'`.
- Add `push` listener: parse JSON safely, call `self.registration.showNotification(title, { body, icon: '/icons/icon-192.png', badge: '/icons/icon-192.png', tag, renotify: true, data: { url } })`.
- Add `notificationclick` listener: close notification, validate `url` is same-origin relative path, search `clients.matchAll({ type: 'window', includeUncontrolled: true })` for an existing `xake.app` window to focus + navigate to `url`, or fall back to `clients.openWindow(url)`.
- Keep existing `/api/*` bypass unchanged so live snapshot API calls are never served stale from the SW cache.

### 5.6 API Surface (`/api/live/*`)

All endpoints return JSON with `X-Robots-Tag: noindex, nofollow`.

| Method & Path | Purpose | Auth / Rate Limit |
| --- | --- | --- |
| `GET /api/live/config` | Returns `{ pushEnabled: boolean, vapidPublicKey: string | null }`. | Public, `no-store`. |
| `GET /api/live/tournaments/:slug` | Query: `?section=<key>&refresh=1`. Returns `{ eligible, trackingOpen, sections, sectionKey, sourceUrl, provider, snapshot, lastCheckedAt, stale, error }`. Fetches live on demand only if uncached or (`refresh=1` and `last_checked_at` is older than 2 min). Uses `persistLiveSnapshot()`; if a newer round/finality event is detected and active watches exist, kicks off an async fan-out pass. | Public, `Cache-Control: no-store`. Coalesces concurrent upstream fetches per `(slug, sectionKey)` with an in-memory promise map. |
| `POST /api/live/push/subscribe` | Body: `{ endpoint, keys: { p256dh, auth }, slug, sectionKey, lang, pinnedPlayerKey?, pinnedPlayerName? }`. Rejects with `409` (`Tracking ended`) when `todayISO > addDaysISO(date_end, 1)` or `final_detected_at !== null`. Validates HTTPS endpoint and non-empty base64url keys; ensures an initial snapshot via `persistLiveSnapshot()` if missing. If the snapshot succeeded, seeds `last_notified_event_key` to `latest_event_key` (`needs_baseline = 0`, no immediate stale push). If the upstream fetch failed while uncached, still saves the watch (`200`) with `needs_baseline = 1` so one-tap opt-in works during upstream hiccups. Kicks off async fan-out only if the initial fetch advanced `latest_event_key` past `last_fanned_out_event_key` (for pre-existing watchers). Returns `{ ok: true, manageToken, active, pinnedPlayerKey, pinnedPlayerName }`. | IP rate-limited (same limiter pattern as `/api/subscribe`, e.g. 20 req / 10 min). |
| `POST /api/live/push/update` | Body: `{ manageToken, lang?, pinnedPlayerKey?, pinnedPlayerName? }`. Updates watch language or pinned player. | Valid `manageToken`. |
| `POST /api/live/push/unsubscribe` | Body: `{ manageToken }` or `{ endpoint, slug, sectionKey }`. Deletes watch row (and removes orphan `push_subscriptions` if no watches remain). | Valid `manageToken` or matching `endpoint`. |
| `POST /api/live/push/status` | Body: `{ endpoint, slug, sectionKey }`. Lets `/t/<slug>` restore active watch state & pinned player on revisit without leaking other watches. | Matches exact `endpoint`. |
| `POST /api/admin/run-live-tracking` | Runs a scheduler cycle immediately (`{ slug?, sectionKey?, force?, dryRun? }`). Returns summary counts (`checked`, `updated`, `events`, `sent`, `failed`, `pruned`, `expired`). | `Authorization: Bearer <ADMIN_SECRET>`. |

**Cloudflare Worker (`src/worker.ts`) parity:** Leave `src/worker.ts` compiling cleanly with zero breaking changes (returning `501` JSON for `/api/live/*` if hit on Worker, since production runs on Node/Dokploy).

### 5.7 Live View UI on `/t/<slug>#live`

Placed prominently near the top of the detail card in `src/pages/t/[slug].astro` (only hydrated dynamically when within the visibility window and eligible).

```text
┌──────────────────────────────────────────────────────────┐
│ ● ZUZENEAN / EN DIRECTO          Updated 15:42  [↻]  ↗  │
│ [ Sub-18 ]  [ Open ]           (if multi-section)       │
│                                                          │
│ [ 🔔 Follow rounds on this device ]   Pin player: [▾]   │
│                                                          │
│ ★ Pinned: Larranaga Urcelay, Julen (1.5 pts)            │
│   R4 · Board 7 (White) vs Koroteev, Mikhail (1.5)       │
│                                                          │
│ [ Pairings R4 ]  [ Results R3 ]  [ Standings ]          │
│ #1  Odriozola (3.0)     vs  Rodriguez (3.0)       —     │
│ #2  Iturbe (2.5)        vs  Irastorza (2.5)       —     │
│ ...                                                      │
└──────────────────────────────────────────────────────────┘
```

- **Section selector pills:** Shown only when `sections.length >= 2`; updates `?section=<key>#live` so links/notifications jump straight back to that section.
- **Push toggle button:** Checks `PushManager` + `Notification` support and `/api/live/config`.
  - If VAPID is disabled on server or `trackingOpen === false` (already final / past `date_end + 1 day`): hide button cleanly (read-only live view and local player pin remain available through `date_end + 7 days`).
  - If iOS non-standalone Safari: show compact inline note explaining *"Add to Home Screen to enable notifications"*.
  - If permission denied: show polite inline hint explaining how to re-enable in browser settings.
  - If subscribed: active pill button showing *"Following live rounds"* with 1-click stop.
  - Include a compact micro-link next to the opt-in control noting push delivery via browser push services and linking to `/privacy`.
- **Player pin picker:** Searchable `<input>` + `<datalist>` / compact dropdown populated from `snapshot.players`. Saved in `localStorage` keyed by `xake-live-pin:<slug>:<sectionKey>` even if the user only browses without push; automatically calls `/api/live/push/update` when a push watch is active.
- **Tabs:**
  - `Pairings R#`: board number, White (name + accumulated pts), result or `vs`, Black (name + accumulated pts). Bye rows rendered cleanly as `Atsedena / Descanso`. Defaults to this tab when `currentRound >= 1`.
  - `Results R#-1`: hidden when `previousRound === null`. Same layout showing completed board results.
  - `Standings`: rank, player, points, tiebreak (when available), Elo/club compactly on mobile. Defaults to this tab when `isFinal` is true.
- **Compact & accessible:** Uses existing `global.css` design tokens (`--baize`, `--amber`, `--surface`, `--border`), dark mode works automatically, mobile-first horizontal comfort without horizontal page overflow, and all labels bilingual via `src/lib/i18n.ts`.
- **Umami analytics:** Add safe non-PII events (never sending player names, endpoints, or tokens) — e.g. `live_view_open`, `live_push_subscribe`, `live_push_unsubscribe`, `live_pin_toggle`.

## 6. Decisions Made & What's Left to the Builder

### Decided by User
- First Web Push use case is semi-real-time round tracking for a chosen contest.
- Polling cadence: randomized 5–10 min checks inside estimated play windows derived from start time + time control.
- Trigger policy: **Option A** — 1 push when next-round pairings appear + 1 push when final standings settle (no separate mid-round or results-complete buzz).
- Optional **single-player pinning** included in v1 (pin affects both push notification copy and live UI highlight).
- Architecture: **Approach 1** — in-process poller in `src/server.ts` + SQLite snapshot cache + `/t/<slug>#live`.

### Engineering Calls (reviewable / overridable)
- **Single-section & multi-section individual events supported**; team events (`participants_unit === 'teams'`) excluded in v1.
- **Post-pairing quiet delays:** `10 min` (blitz), `20 min` (rapid), `45 min` (classical/unknown) + `0–5 min` jitter before polling resumes for the next round.
- **Overnight quiet hours:** `22:30–08:30` Europe/Madrid.
- **Live UI visibility window:** `date_start - 1 day` through `date_end + 7 days`.
- **Expiry:** watches expire when `final_standings` is sent or `today > date_end + 1 day`.
- **On-demand refresh cooldown:** `2 min` per `(slug, section_key)` with in-flight request coalescing.
- **No immediate stale push** on subscribe mid-tournament (`last_notified_event_key` seeded to current `latest_event_key`); subscribe stays `200` with `needs_baseline = 1` if upstream is down during opt-in, and rejects with `409` once `isFinal` or past `date_end + 1 day`.
- **Authoritative `totalRounds` & finality gating:** Parse `declared_total_rounds` from `chess-results.com` `art=0` (`Número de rondas` / `Number of rounds`) or `info64.org` round list (never from `max(rd=)` links), require `todayISO >= date_end`, and count forfeit results as complete.
- **Single snapshot commit path (`persistLiveSnapshot`):** Monotonic `highest_paired_round`, `final_detected_at`, `latest_event_key`, and `last_fanned_out_event_key` prevent on-demand `GET` refreshes from swallowing scheduler notifications or sending stale pushes.
- **Bounded push retries & crash recovery:** Up to 3 attempts (`2 min` / `10 min` backoff inside `TTL: 3600`), reclaiming `'sending'` rows stuck > `5 min`; `final_standings` expiry waits for pending retries (capped at `60 min`).
- **Auto-prune dead subscriptions** on HTTP `404`/`410` from push providers.
- **Privacy & retention purge:** Update `src/pages/privacy.astro` (EU + ES) for Web Push processors and pinned player names (including minors); daily purge deletes expired watches (and `pinned_player_name`), send logs, orphaned `push_subscriptions`, and `snapshot_json` after `date_end + 7 days`.
- **VAPID dependency:** add `web-push` (and `@types/web-push`), verifying clean bundling into `dist-server/server.mjs` (fallback plan: copy required runtime package or implement minimal Web Crypto RFC 8291/8292 sender if `esbuild` hits issues with `web-push` internals).
- **Local-only pin works without push**, synced to server watch when push is active.

### Left to the Builder
- Exact CSS layout, animation, and responsive table/card breakpoints matching `src/styles/global.css`.
- HTML parsing implementation details (lightweight regex/DOM helper with zero heavy browser/cheerio bloat unless strictly needed) and unit test fixtures captured from real `info64.org` and `chess-results.com` pages.
- Exact `esbuild` configuration adjustments if `web-push` needs bundling flags or external dependency handling in `Dockerfile`.
- Splitting code into clean modules under `src/lib/live/` (`types.ts`, `sources.ts`, `parsers/info64.ts`, `parsers/chess-results.ts`, `store.ts`, `push.ts`, `scheduler.ts`, `handlers.ts`, `messages.ts`).
