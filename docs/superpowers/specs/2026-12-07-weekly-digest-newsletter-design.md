# xake.app Personalized Weekly Digest Newsletter — Design

- **Date:** 2026-12-07
- **Repo:** `~/Projects/xake-egutegia` (`https://xake.app`)
- **Status:** Draft (pending approval)

## 1. Intent & Why

Families, players, and club coordinators across Euskal Herria and Nafarroa miss relevant local tournaments because checking federation sites regularly is tedious, and not everyone wants a live `.ics` subscription cluttering their personal calendar.

A personalized weekly email digest solves that with zero friction while building an owned, high-intent audience that leaves **both monetization paths open**:

1. **Sponsors & featured listings:** A high-reach, free weekly digest creates predictable inventory for clearly labeled sponsor blocks or featured tournaments (chess academies, clubs promoting opens, shops/books).
2. **Future paid features for families & clubs:** Owning the subscriber database and exact filter preferences makes it straightforward to layer paid tiers later (e.g., instant new-tournament alerts, multi-child profiles, pre-tournament opponent/Elo intelligence, or club dashboards) without migrating off a third-party newsletter SaaS.

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- **Frictionless, pre-filled signup:** A dedicated preferences page (`/newsletter`) linked from the main filter bar (alongside `.ics`) and from provincial/category hubs (`/bizkaia`, `/araba`, `/gipuzkoa`, `/nafarroa`, `/escolar`, `/fide`), automatically pre-populated with whatever filters the user already selected (`town`, `km`, `birth`, `open`, `cat`, `elo`, `eloType`, `dur`, `lang`).
- **True per-subscriber filtering:** Reuse `src/lib/filter.ts` directly inside the sender so every subscriber receives tournaments matched to their exact origin town, road-distance radius, birth year / category, FIDE ELO preference, duration, and language (`EU` or `ES`).
- **Weekly cadence, zero spam:** Send once per week (Monday morning) with a 6-week lookahead, highlighting newly added tournaments and closing registration deadlines. Skip sending when a subscriber has 0 matching tournaments that week.
- **Monetization-ready from day one (dormant in v1):** Support one optional, clearly labeled sponsor / featured-tournament slot per email, targeted by province/audience and omitted cleanly when no active sponsor is configured.
- **GDPR / LSSI-CE compliant & passwordless:** Explicit consent checkbox (covering both the weekly tournament digest and occasional clearly labeled chess sponsors/featured tournaments), double opt-in confirmation email, signed/opaque magic link to edit preferences, 1-click unsubscribe (`List-Unsubscribe` + `List-Unsubscribe-Post: List-Unsubscribe=One-Click`) that deletes the subscriber record immediately, and a concise bilingual `/privacy` page under `xake.app` + `xakeegutegia@gmail.com` (no personal name disclosed while non-commercial).
- **$0/month starting infrastructure:** Cloudflare Workers + Cloudflare D1 + Resend free tier.

### Non-Goals (v1)
- User accounts, passwords, or OAuth logins.
- Payment processing / Stripe checkout / paid-tier enforcement (only a `plan` column reserved in the schema).
- Instant event-triggered alerts (reserved as a potential future paid upgrade).
- Multiple child profiles under a single email (v1 stores one filter set; schema stays extensible).
- Self-serve sponsor booking portal or custom drag-and-drop email campaign editor.

### Anti-Goals
- Sending duplicate weekly digests on cron retries or catch-up runs.
- Sending digests to unconfirmed (`pending`) or unsubscribed/bounced addresses.
- Exposing subscriber emails, tokens, or admin keys in public JSON, HTML, logs, or analytics.
- Regressing existing static Astro builds, `.ics` feeds, SEO routes, or Node server tests (`src/server.ts`).

## 3. Constraints

- **Hosting & runtime:** Existing Cloudflare Worker (`wrangler.jsonc`, `src/worker.ts`) serving Astro static assets (`dist/`) plus dynamic routes.
- **Dataset access:** `src/generated/tournaments.json` is already bundled into the Worker via static ES import (same as `functions/calendar.ics.ts`), so Cron sends require zero external HTTP fetches to read tournament data.
- **Domain & deliverability:** Sending from `xake.app` (proposal: `egutegia@xake.app`, display name `xake.app`) authenticated with Resend SPF + DKIM + DMARC TXT records on Cloudflare DNS.
- **Cloudflare Workers Free + Resend free tier limits:**
  - Cloudflare Workers Free caps each Cron invocation at **50 external `fetch()` subrequests**. To stay well inside Free tier without staggered crons, the weekly sender uses **Resend's batch API (`POST https://api.resend.com/emails/batch`)**, sending up to **90 personalized emails in 1 single `fetch()` request** (Resend supports up to 100/batch and returns per-email message IDs).
  - Resend's free tier caps at 3,000 emails/month and 100 emails/day. Pairing `MAX_DAILY_SENDS` (default `90`) with an idempotent `digest_sends` table and a Tuesday catch-up cron ensures lists above 90 subscribers roll over cleanly across Mon/Tue until upgraded or switched to another provider.
- **Privacy & crawler hygiene:** `/newsletter` and `/privacy` are indexable as clean URLs, while `?token=...` and `?town=...` variants must not be indexed (`Disallow: /newsletter?` in `robots.txt`, plus `noindex` when a `token` query param is present). `/api/*` routes return `Cache-Control: no-store` and `X-Robots-Tag: noindex, nofollow`.
- **Non-commercial identity (pre-monetization):** While `xake.app` is a free, unincorporated community project, `/privacy` identifies the project as **`xake.app`** with contact email `xakeegutegia@gmail.com` (mirroring `torneosdeajedrez.org` — no personal name disclosed). Before activating paid sponsorships or paid plans, `/privacy` should be updated with the legal entity / controller details required by Spanish LSSI-CE.

## 4. Approaches Considered

| Approach | Summary | Trade-offs |
| --- | --- | --- |
| **A. Cloudflare-native (`D1` + Worker API/Cron + `Resend`)** *(Chosen)* | Subscribers, send logs, and sponsors live in Cloudflare D1; Worker handles `/api/*` and weekly Cron Trigger using `src/lib/filter.ts`; Resend delivers HTML/text email. | Single TypeScript codebase, $0/mo to start, true per-user distance + birth-year filtering, SQL schema ready for future paid tiers. Requires D1 binding + `RESEND_API_KEY` secret and handling Resend's 100/day free cap. |
| **B. Newsletter SaaS (`Brevo` / `Kit`) + proxy** | Worker posts email + coarse tags (`province`, `category`) to SaaS; campaigns authored in SaaS UI. | Built-in visual editor & analytics, but cannot run per-user Haversine distance + birth-year filtering (loses `xake.app`'s main differentiator) and creates lock-in if adding paid tiers. |
| **C. Hybrid (`D1` + GitHub Actions sender)** | Worker + D1 handles signup/prefs; GitHub Actions pulls subscribers and sends digests. | Avoids Worker execution limits at 10k+ scale, but splits runtime/auth across two systems prematurely. (Easy migration path from Approach A later if needed.) |

**Decision:** **Approach A** (picked by user).

## 5. User Experience & Flows

### Entry Points
- **Main page (`/`)**: Add a secondary CTA button in the filter rail / results bar (*"Asteko buletina"* / *"Boletín semanal"*) that links to `/newsletter` carrying the user's current filter query params (from `serializeFilterSearchParams(state, { lang })`).
- **Regional & category hubs (`/bizkaia`, `/araba`, etc.)**: Add a matching *"Asteko buletina"* / *"Boletín semanal"* link next to `.ics`, pre-filled with that hub's default filter params (`hub.filterHref` query string).

### Dedicated Preferences Form (`/newsletter`)
*(User decided: dedicated preference form pre-populated from whatever the user was initially filtering.)*

1. **New signup mode** (no `token` param):
   - Reads initial filter values from URL query params (`parseFilterSearchParams`), falling back to `defaultFilterState()` and active `eu`/`es` language.
   - Form fields:
     - **Email** (required)
     - **Language:** `Euskara (EU)` / `Castellano (ES)`
     - **Origin town** (`TOWNS` grouped by province, default from active filter or Oñati)
     - **Max distance:** Any / `≤ 25 km` / `≤ 45 km` / `≤ 75 km` / `≤ 120 km`
     - **Age / eligibility:** Birth year input OR quick category (`Sub-8`–`Sub-18`, `Open`) + *"Include Open"* checkbox (default ON)
     - **FIDE ELO:** Toggle + optional `Standard` / `Rapid` / `Blitz`
     - **Duration:** All / 1-day / Multi-day
     - **Optional role** *(proposal for future segmentation/monetization)*: *"Familia / Jokalaria / Kluba"* (`family | player | club`, optional, skipped if left unselected)
     - **GDPR consent checkbox** (required): explicit opt-in covering *"weekly personalized tournament digest + occasional clearly labeled chess sponsors or featured tournaments"* from `xake.app`, linking to the concise bilingual `/privacy` page (email used only for the digest, 1-click unsubscribe removes your data immediately).
     - Hidden honeypot field for bot deterrence.
   - **Live matching preview:** Client-side badge powered by `filterTournaments()` showing how many upcoming tournaments in the next 6 weeks match the current form selection (plus top 3 tournament titles), so users see immediate value before submitting.
2. **Manage preferences mode** (`/newsletter?token=<manage_token>`):
   - Fetches current preferences from `GET /api/preferences?token=<manage_token>`.
   - Displays masked/read-only email, pre-populates all saved preference controls, and provides **Save preferences** (`POST /api/preferences`) and **Unsubscribe** (`POST /api/unsubscribe`) buttons.
3. **Confirmation & unsubscribe feedback states:**
   - `/newsletter?confirmed=1` — clear success banner (*"Harpidetza baieztatuta! Astelehenero jasoko duzu buletina."* / *"¡Suscripción confirmada! Recibirás el boletín cada lunes."*).
   - `/newsletter?unsubscribed=1` — clear confirmation banner with a link to re-subscribe anytime.
   - Invalid/expired token — polite fallback message linking back to `/newsletter`.

## 6. Weekly Digest Content & Monetization Design

### Cadence & Lookahead *(proposal)*
- **Schedule:** Cloudflare Cron Trigger running Mondays at `07:00 UTC` (08:00 CET / 09:00 CEST) plus a Tuesday `07:00 UTC` catch-up run.
- **Lookahead window:** Upcoming tournaments with `date_start` between `today` and `today + 42 days` (6 weeks), or currently in progress (`date_start <= today <= date_end`).
- **Zero-match rule:** If a subscriber has **0** matching tournaments in the 6-week window, record `status = 'skipped_empty'` in `digest_sends` for that `week_key` and do not send an email.

### Email Structure (Bilingual HTML + Plain-Text Fallback)
Rendered in the subscriber's saved `lang` (`eu` or `es`) using `COPY` (`src/lib/i18n.ts`) and `src/lib/text.ts`:

1. **Subject line:**
   - EU: `xake.app · Zure datozen txapelketak (${count}) — ${weekLabel}`
   - ES: `xake.app · Tus próximos torneos (${count}) — ${weekLabel}`
2. **Header:** `xake.app` wordmark + compact active-filter summary (e.g., `Oñati ≤ 45 km · 2016 + Open`).
3. **Closing soon callout (optional section):** Shown only if any matched tournament has `reg_deadline` within the next 10 days (`today <= reg_deadline <= today + 10d`).
4. **Tournament list:** Ordered chronologically by `date_start`. Tournaments with `created >= today - 7d` get a subtle `Berria` / `Nuevo` badge. Each item shows:
   - Date range + start time (if known)
   - Title linking to `https://xake.app/t/<slug>`
   - Town + province + approximate km / drive time from the subscriber's saved origin
   - Key tags (`FIDE Standard/Rapid/Blitz`, localized categories, registration deadline)
   - Direct links: `Fitxa / Ficha`, `Oinarriak / Bases` (if present), `Chess-Results` (if present)
5. **Optional Sponsored / Featured Slot (max 1 per email):**
   - Selected from active rows in `sponsors` matching the current date (`start_date <= today <= end_date`), with deterministic targeting rules:
     - `provinces_json` (nullable = all): matches if any province in the subscriber's **matched tournaments for that week** intersects `provinces_json` (avoids false province matches when `maxKm = null` / "Any distance").
     - `audiences_json` (nullable = all): matches against a unified tag set derived for each subscriber: filter-inferred tags (`youth` if `birthYear` or `sub-*` category is set; `open` if `includeOpen` or `open` category; `fide` if `eloOnly`) **plus** explicit `role` (`family`, `player`, `club`) when set.
     - Tie-breaking when multiple active sponsors match: highest `priority` first, then most specific (non-null province/audience constraints), then newest `id`.
   - Visually separated card with mandatory disclosure badge: `Babeslea` / `Patrocinado` (for `sponsor`) or `Nabarmendua` / `Destacado` (for `featured_tournament`).
   - Completely omitted when no active sponsor matches (default state at launch). Managed in v1 via `wrangler d1 execute` (no admin CRUD UI/API needed yet).
6. **Footer:**
   - **Aldatu hobespenak / Cambiar preferencias** (`/newsletter?token=<manage_token>`)
   - **Kendu harpidetza / Darse de baja** (`/api/unsubscribe?token=<manage_token>`)
   - **Pribatutasuna / Privacidad** (`/privacy`)
   - Brief Aloña Mendi Xake attribution + *"Bidali zure klubeko txapelketa"* email link.
7. **Headers:** `List-Unsubscribe: <https://xake.app/api/unsubscribe?token=...>`, `List-Unsubscribe-Post: List-Unsubscribe=One-Click`.

## 7. Data Model (Cloudflare D1 — SQLite)

```sql
CREATE TABLE subscribers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,               -- normalized lowercase trimmed
  status TEXT NOT NULL DEFAULT 'pending',   -- 'pending' | 'active' | 'bounced'
  lang TEXT NOT NULL DEFAULT 'eu',          -- 'eu' | 'es'
  role TEXT,                                -- 'family' | 'player' | 'club' | NULL
  plan TEXT NOT NULL DEFAULT 'free',        -- 'free' | 'pro' | 'club' (reserved for future monetization)
  consent_version TEXT NOT NULL DEFAULT 'v1', -- records which consent text (incl. sponsor notice) was accepted
  filters_json TEXT NOT NULL,               -- validated JSON subset of FilterState
  confirm_token TEXT UNIQUE,                -- 32-byte random hex (cleared after confirm)
  manage_token TEXT NOT NULL UNIQUE,        -- 32-byte random hex for prefs & unsubscribe
  consent_at TEXT NOT NULL,                 -- ISO-8601 UTC timestamp
  confirmed_at TEXT,
  last_confirm_sent_at TEXT,                -- cooldown guard against confirmation spam
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE digest_sends (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  subscriber_id INTEGER NOT NULL REFERENCES subscribers(id) ON DELETE CASCADE,
  week_key TEXT NOT NULL,                   -- ISO week e.g. '2026-W50'
  tournament_count INTEGER NOT NULL DEFAULT 0,
  sponsor_id INTEGER REFERENCES sponsors(id),
  provider_message_id TEXT,
  status TEXT NOT NULL,                     -- 'sent' | 'skipped_empty' | 'failed'
  error TEXT,
  sent_at TEXT NOT NULL,
  UNIQUE(subscriber_id, week_key)
);

CREATE TABLE sponsors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL DEFAULT 'sponsor',     -- 'sponsor' | 'featured_tournament'
  active INTEGER NOT NULL DEFAULT 1,        -- 0 | 1
  priority INTEGER NOT NULL DEFAULT 0,      -- higher wins when multiple sponsors match
  start_date TEXT NOT NULL,                 -- YYYY-MM-DD
  end_date TEXT NOT NULL,                   -- YYYY-MM-DD
  provinces_json TEXT,                      -- JSON string[] (matched against week's matched tournament provinces) or NULL
  audiences_json TEXT,                      -- JSON string[] from {youth,open,fide,family,player,club} or NULL
  title_eu TEXT NOT NULL,
  title_es TEXT NOT NULL,
  body_eu TEXT NOT NULL,
  body_es TEXT NOT NULL,
  cta_label_eu TEXT NOT NULL,
  cta_label_es TEXT NOT NULL,
  cta_url TEXT NOT NULL,
  created_at TEXT NOT NULL
);
```

### Saved Filter Payload (`filters_json`)
Strictly validated allowlist matching `FilterState`:
- `originId`: valid town id from `src/data/towns.json` (default `onati`)
- `maxKm`: `null | 25 | 45 | 75 | 120` (or integer `5..300`)
- `birthYear`: `null | integer 1930..2025`
- `includeOpen`: `boolean`
- `category`: `null | EligibleCategory`
- `eloOnly`: `boolean`
- `eloType`: `null | EloType`
- `duration`: `'all' | 'one-day' | 'multi-day'`

*(Custom GPS coordinates `customLat`/`customLng` are intentionally not stored in v1 — if a user clicked "Use my location", the form snaps/defaults to their nearest town in `TOWNS` for privacy and simplicity.)*

## 8. Backend Endpoints & Worker Architecture

All API endpoints live inside the existing Cloudflare Worker (`src/worker.ts`, delegating to modular files under `src/lib/newsletter/`):

- **`POST /api/subscribe`**
  - Validates email syntax, `consent === true`, honeypot empty, `lang`, `role`, and `filters`.
  - If email is new or `pending`: upserts row (`status = 'pending'`), enforces a 10-minute cooldown via `last_confirm_sent_at`, sends double opt-in confirmation email via `EmailSender`.
  - If email is already `active`: ignores the unauthenticated submitted filters (prevents third-party tampering) and emails the subscriber their existing `/newsletter?token=<manage_token>` link (subject to the same 10-minute cooldown) so they can review/edit preferences themselves.
  - Returns generic `200 { ok: true }` (avoids email enumeration).
- **`GET /api/confirm?token=...`**
  - Looks up `confirm_token`, sets `status = 'active'`, `confirmed_at = now`, clears `confirm_token`, redirects `302` to `/newsletter?confirmed=1`.
- **`GET /api/preferences?token=...`**
  - Returns `{ maskedEmail, lang, role, filters, status }` for a valid `manage_token` (`404` if invalid).
- **`POST /api/preferences`**
  - Body `{ token, lang, role, filters }`: validates and updates subscriber row in D1.
- **`GET /api/unsubscribe?token=...` & `POST /api/unsubscribe`**
  - Hard-deletes the subscriber row (and cascades `digest_sends`) so no personal data is retained after unsubscribe. Supports both browser link clicks (`GET` → redirects `302` to `/newsletter?unsubscribed=1`) and RFC 8058 Gmail/Apple Mail one-click `POST` (`200 OK`).
- **Admin / verification routes (Bearer `ADMIN_SECRET` required):**
  - `GET /api/admin/digest-preview?...` — renders the exact HTML digest for any filter query string without touching D1 or sending mail.
  - `POST /api/admin/send-test` — renders and sends one test email to a specified recipient.
  - `POST /api/admin/run-digest` — manually triggers the scheduled batch (respects `digest_sends` idempotency unless `dryRun: true`).
- **Scheduled handler (`scheduled(event, env, ctx)` in `src/worker.ts`):**
  - First purges expired unconfirmed rows (`status = 'pending'` older than 30 days) for data-minimization hygiene.
  - Computes `weekKey` in `Europe/Madrid`.
  - Queries up to `MAX_DAILY_SENDS` (default `90`) active subscribers who do NOT yet have a `sent` or `skipped_empty` row in `digest_sends` for `weekKey`.
  - Evaluates `filterTournaments()` per subscriber: immediately records `skipped_empty` for 0-match subscribers, and collects all non-empty rendered emails into a batch.
  - Sends the batch in **1 single HTTP request** via `EmailSender.sendBatch()` (`POST https://api.resend.com/emails/batch`, max 100/call), then records each message ID (or error) in `digest_sends`.
- **Pluggable `EmailSender` adapter:**
  - Minimal `fetch`-based Resend client supporting both `sendOne()` (`/emails`, for confirmations & manage links) and `sendBatch()` (`/emails/batch`, for weekly digests), reading `env.RESEND_API_KEY` and `env.MAIL_FROM`. Swapping to SES/Brevo later only touches this one file.

## 9. External Setup Required Before Go-Live

1. Create Cloudflare D1 database (`xake-newsletter`), attach `DB` binding in `wrangler.jsonc` / Cloudflare dashboard, and apply the initial SQL migration.
2. Create a free Resend account, verify `xake.app` domain (SPF + DKIM + DMARC TXT records in Cloudflare DNS).
3. Add Cloudflare Worker secrets: `RESEND_API_KEY`, `ADMIN_SECRET` (and env vars `MAIL_FROM="xake.app <egutegia@xake.app>"`, `MAX_DAILY_SENDS="90"`).

## 10. Calls Made Here vs. Left to the Builder

### Calls proposed in this design (easy to override before building)
- **Cloudflare Free-tier batching:** Weekly sends use Resend's `/emails/batch` endpoint (up to 90 emails in 1 `fetch()` subrequest) so the Worker stays comfortably under Cloudflare Free's 50-subrequest limit without extra Cron Triggers.
- **Weekly schedule:** Monday 08:00 `Europe/Madrid` (+ Tuesday catch-up), 6-week (42-day) lookahead, skip sending if 0 matches.
- **Sender address:** `egutegia@xake.app`.
- **Privacy & cleanup:** Concise bilingual `/privacy` page identifying `xake.app` + `xakeegutegia@gmail.com` (no personal name), consent text covering digest + occasional clearly labeled chess sponsors from day one (`consent_version = 'v1'`), 30-day auto-purge of unconfirmed `pending` rows, and immediate hard-delete on unsubscribe.
- **Sponsor targeting:** Match `provinces_json` against the provinces of tournaments actually matched that week; match `audiences_json` against `{youth, open, fide, family, player, club}`; break ties by `priority`, specificity, and newest `id`; manage rows via `wrangler d1 execute` in v1.
- **Optional role field:** `family | player | club` on the signup form to support future monetization segmentation.
- **Active-email protection:** Submitting an already-active email on `/api/subscribe` ignores the unauthenticated filters and emails their existing `/newsletter?token=<manage_token>` link instead.
- **Nearest-town fallback:** GPS coordinates aren't persisted in D1; signup snaps to the nearest town in `TOWNS`.

### Left to the builder
- Exact Cloudflare D1 migration filenames and local dev/test SQLite mock harness.
- Email HTML table layout and inline CSS styling (responsive, light-background email client safe across Gmail/Apple Mail/Outlook).
- Exact rate-limit / anti-spam implementation (honeypot + optional Cloudflare Turnstile toggle).
- Resend webhook handler for hard bounces (`status = 'bounced'`) — nice-to-have or follow-up.
- Exact copy polish in Euskara and Castellano for confirmation emails, subject lines, and form labels.
