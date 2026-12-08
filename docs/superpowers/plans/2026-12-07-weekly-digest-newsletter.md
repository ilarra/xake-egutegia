# xake.app Personalized Weekly Digest Newsletter Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a Cloudflare-native personalized weekly chess tournament digest on `xake.app` (signup/preferences page pre-filled from active filters, double opt-in, magic-link preference management, 1-click hard-delete unsubscribe, bilingual EU/ES weekly HTML+text email via Resend batch API, dormant sponsor/featured slot, and bilingual `/privacy` page).

**Architecture:** All API endpoints (`/api/subscribe`, `/api/confirm`, `/api/preferences`, `/api/unsubscribe`, `/api/admin/*`) and the weekly Cron Trigger (`scheduled()`) run inside the existing `src/worker.ts` Cloudflare Worker backed by Cloudflare D1 (`DB`) and Resend (`POST /emails` + `POST /emails/batch`). Subscriber filtering reuses `src/lib/filter.ts` verbatim against the bundled `src/generated/tournaments.json`, while Astro pre-renders `/newsletter` and `/privacy` as static pages.

**Tech Stack:** Astro 5 (static), TypeScript 5.8, Cloudflare Workers + Cloudflare D1 (SQLite), Resend REST API (`fetch`), Vitest 5.

**Spec:** `docs/superpowers/specs/2026-12-07-weekly-digest-newsletter-design.md`

## Global Constraints

- Reuse `src/lib/filter.ts`, `src/lib/i18n.ts`, `src/lib/text.ts`, and `src/generated/tournaments.json` — zero duplicate filter logic.
- Stay within Cloudflare Workers Free limits (**≤ 50 `fetch()` subrequests per Cron invocation**) by sending weekly digests through Resend's batch API (`POST https://api.resend.com/emails/batch`, max `MAX_DAILY_SENDS = 90` per run).
- Strict GDPR / LSSI-CE hygiene: explicit consent checkbox (`consent_version = 'v1'`) covering both the weekly digest and occasional clearly labeled chess sponsors/featured tournaments; double opt-in; 30-day auto-purge of `pending` rows; immediate hard-delete of subscriber + `digest_sends` on unsubscribe; no personal name disclosed on `/privacy` (project identified as `xake.app` + `xakeegutegia@gmail.com`).
- Never overwrite an already-`active` subscriber's filters from an unauthenticated `POST /api/subscribe` — email their existing `/newsletter?token=<manage_token>` link instead.
- All `/api/*` responses must include `Cache-Control: no-store` and `X-Robots-Tag: noindex, nofollow`.
- Do not break `npm run validate-data`, `npm test`, `npm run check`, `npm run build`, or `src/server.ts`.

## Review Focus

1. **ISO week rollover across year boundary:** Late-December Monday + early-January Tuesday catch-up runs must compute the same ISO `week_key` (`YYYY-Www`) in `Europe/Madrid` so subscribers aren't double-sent or skipped across New Year's — pinned in Task 1.
2. **HTML/XSS safety in rendered emails:** Special characters (`<`, `>`, `&`, `"`) in tournament titles, summaries, venues, or sponsor fields must be escaped in HTML email output without breaking URLs — pinned in Task 2.
3. **Partial or total Resend batch failure:** A failed `/emails/batch` call must record `status = 'failed'` (not `sent`) so the Tuesday catch-up cron retries those subscribers cleanly without re-sending already-succeeded rows — pinned in Task 4.
4. **Anti-spam honeypot & confirmation cooldown:** Filled honeypot returns `200 { ok: true }` with zero DB writes or emails; repeated `POST /api/subscribe` within 10 minutes returns `200 { ok: true }` without sending a second email — pinned in Task 4.
5. **Custom GPS coordinates passed via `/newsletter?lat=...&lng=...`:** Snaps to the nearest town in `src/data/towns.json` instead of persisting raw GPS coordinates or silently falling back to `onati` — pinned in Task 1 and Task 6.

## File Structure

- **Create:**
  - `migrations/0001_newsletter.sql` — D1 tables (`subscribers`, `digest_sends`, `sponsors`) and indexes
  - `src/lib/newsletter/types.ts` — Shared types, `EmailSender` interface, minimal `D1LikeDatabase` types
  - `src/lib/newsletter/validation.ts` — Input validation, email normalization/masking, nearest-town snap, token & ISO week helpers
  - `src/lib/newsletter/sponsors.ts` — Unified subscriber audience tags & deterministic sponsor selection
  - `src/lib/newsletter/digest.ts` — 6-week lookahead filtering + bilingual HTML/text email renderers (digest, confirm, manage link)
  - `src/lib/newsletter/resend.ts` — `fetch`-based Resend adapter (`sendOne` + `sendBatch`)
  - `src/lib/newsletter/store.ts` — D1 repository functions
  - `src/lib/newsletter/handlers.ts` — Worker HTTP route handlers + `runWeeklyDigestBatch`
  - `src/pages/newsletter.astro` — Dedicated bilingual signup & preference-management page
  - `src/pages/privacy.astro` — Concise bilingual `/privacy` page (`xake.app` + `xakeegutegia@gmail.com`)
  - `tests/helpers/mock-d1.ts` — In-memory D1 mock for fast offline Vitest execution
  - `tests/newsletter-validation.test.ts`
  - `tests/newsletter-digest.test.ts`
  - `tests/newsletter-store.test.ts`
  - `tests/newsletter-handlers.test.ts`
- **Modify:**
  - `wrangler.jsonc` — Add D1 binding (`DB`), Cron Triggers (`0 7 * * 1`, `0 7 * * 2`), and non-secret `vars`
  - `src/worker.ts` — Route `/api/*` and export `scheduled()` handler
  - `public/robots.txt` — Add `Disallow: /newsletter?` and `Disallow: /api/`
  - `src/pages/sitemap.xml.ts` — Include `/newsletter` and `/privacy`
  - `src/lib/i18n.ts` — Add EU/ES copy for newsletter CTA & privacy footer link
  - `src/layouts/BaseLayout.astro` — Add `/newsletter` and `/privacy` links in footer
  - `src/pages/index.astro` — Add filter-synced *"Asteko buletina / Boletín semanal"* CTA linking to `/newsletter?...`
  - `src/pages/[hub].astro` — Add pre-filled *"Asteko buletina / Boletín semanal"* CTA next to `.ics`
  - `src/styles/global.css` — Styles for `/newsletter` form, live match preview, feedback banners, and `/privacy` prose

---

### Task 1: D1 Schema, Types, Validation & Nearest-Town Helpers

**Files:**
- Create: `migrations/0001_newsletter.sql`
- Create: `src/lib/newsletter/types.ts`
- Create: `src/lib/newsletter/validation.ts`
- Test: `tests/newsletter-validation.test.ts`

**Interfaces:**
- Consumes: `TOWNS`, `defaultFilterState`, `haversineKm` from `src/lib/filter.ts`; `SITE_CONFIG` from `src/lib/config.ts`; `DurationFilter`, `EligibleCategory`, `EloType`, `FilterState`, `Lang` from `src/lib/types.ts`.
- Produces:
  - `SavedFilters`, `SubscriberRole`, `SubscriberPlan`, `SubscriberStatus`, `SubscriberRow`, `SponsorRow`, `DigestSendRow`, `EmailMessage`, `EmailSendResult`, `EmailBatchResult`, `EmailSender`, `D1LikeDatabase`, `NewsletterEnv` in `src/lib/newsletter/types.ts`
  - `normalizeEmail(raw: unknown): string | null`
  - `maskEmail(email: string): string`
  - `findNearestTownId(lat: number, lng: number): string`
  - `validateSavedFilters(raw: unknown): SavedFilters`
  - `savedFiltersToFilterState(saved: SavedFilters): FilterState`
  - `validateSubscribePayload(raw: unknown): { ok: true; data: SubscribeInput } | { ok: false; error: string; honeypot?: boolean }`
  - `generateHexToken(bytes?: number): string`
  - `getIsoWeekKey(dateISO: string): string`
  - `addDaysISO(dateISO: string, days: number): string`

- [ ] **Step 1: Create D1 migration `migrations/0001_newsletter.sql`**

Write the exact DDL from Spec Section 7 (`subscribers`, `digest_sends`, `sponsors`) with `CREATE INDEX` on `subscribers(status)`, `digest_sends(week_key, status)`, and `sponsors(active, start_date, end_date)`.

- [ ] **Step 2: Create `src/lib/newsletter/types.ts`**

Define `SubscriberRole = 'family' | 'player' | 'club'`, `SubscriberPlan = 'free' | 'pro' | 'club'`, `SubscriberStatus = 'pending' | 'active' | 'bounced'`, `SponsorKind = 'sponsor' | 'featured_tournament'`, `AudienceTag = 'youth' | 'open' | 'fide' | 'family' | 'player' | 'club'`, `SavedFilters` (the 8 allowlisted fields from Spec Section 7), DB row interfaces (`SubscriberRow`, `SponsorRow`, `DigestSendRow`), `EmailMessage` (`to`, `subject`, `html`, `text`, `headers?`), `EmailSender` (`sendOne`, `sendBatch`), `D1LikePreparedStatement` / `D1LikeDatabase` (`prepare(sql)` supporting `bind(...args).first()`, `.all()`, `.run()`), and `NewsletterEnv` (`ASSETS`, `DB?`, `RESEND_API_KEY?`, `ADMIN_SECRET?`, `MAIL_FROM?`, `MAX_DAILY_SENDS?`, `SITE_URL?`).

- [ ] **Step 3: Write failing tests in `tests/newsletter-validation.test.ts`**

```ts
import { describe, expect, it } from 'vitest';
import {
  addDaysISO,
  findNearestTownId,
  getIsoWeekKey,
  maskEmail,
  normalizeEmail,
  savedFiltersToFilterState,
  validateSavedFilters,
  validateSubscribePayload,
} from '../src/lib/newsletter/validation';

describe('newsletter validation & helpers', () => {
  it('normalizes and masks emails safely', () => {
    expect(normalizeEmail('  User.Name+Tag@Example.COM ')).toBe('user.name+tag@example.com');
    expect(normalizeEmail('not-an-email')).toBeNull();
    expect(normalizeEmail('a@b')).toBeNull();
    expect(maskEmail('iker.larranaga@gmail.com')).toBe('ik***@gmail.com');
  });

  it('snaps custom GPS coordinates to the nearest town in TOWNS', () => {
    // Bilbao center coords -> bilbao; Vitoria center -> vitoria-gasteiz
    expect(findNearestTownId(43.263, -2.935)).toBe('bilbao');
    expect(findNearestTownId(42.8467, -2.6716)).toBe('vitoria-gasteiz');
  });

  it('validates and clamps SavedFilters while snapping customLat/customLng', () => {
    const f = validateSavedFilters({
      customLat: 43.263,
      customLng: -2.935,
      maxKm: 45,
      birthYear: 2016,
      includeOpen: false,
      eloOnly: true,
      eloType: 'fide-rapid',
      duration: 'one-day',
      extraEvilKey: 'ignored',
    });
    expect(f).toEqual({
      originId: 'bilbao',
      maxKm: 45,
      birthYear: 2016,
      includeOpen: false,
      category: null,
      eloOnly: true,
      eloType: 'fide-rapid',
      duration: 'one-day',
    });
    const state = savedFiltersToFilterState(f);
    expect(state.tab).toBe('upcoming');
    expect(state.originId).toBe('bilbao');
    expect(state.eloOnly).toBe(true);
  });

  it('rejects missing consent and flags filled honeypot', () => {
    const noConsent = validateSubscribePayload({ email: 'a@b.es', consent: false, lang: 'eu' });
    expect(noConsent.ok).toBe(false);

    const bot = validateSubscribePayload({
      email: 'bot@spam.es',
      consent: true,
      lang: 'eu',
      website: 'https://spam.example',
    });
    expect(bot.ok).toBe(false);
    if (!bot.ok) expect(bot.honeypot).toBe(true);
  });

  it('computes consistent ISO week keys across year boundaries', () => {
    // 2026-12-28 (Mon) and 2026-12-29 (Tue) are both 2026-W53
    expect(getIsoWeekKey('2026-12-28')).toBe('2026-W53');
    expect(getIsoWeekKey('2026-12-29')).toBe('2026-W53');
    // 2026-12-31 (Thu) and 2027-01-01 (Fri) belong to 2026-W53; 2027-01-04 (Mon) is 2027-W01
    expect(getIsoWeekKey('2026-12-31')).toBe('2026-W53');
    expect(getIsoWeekKey('2027-01-01')).toBe('2026-W53');
    expect(getIsoWeekKey('2027-01-04')).toBe('2027-W01');
    expect(addDaysISO('2026-12-28', 7)).toBe('2027-01-04');
  });
});
```

- [ ] **Step 4: Run test to verify it fails**

Run: `npx vitest run tests/newsletter-validation.test.ts`
Expected: FAIL with missing module `../src/lib/newsletter/validation`.

- [ ] **Step 5: Implement `src/lib/newsletter/validation.ts`**

Implement all exported functions listed in Interfaces:
- `findNearestTownId` iterates `TOWNS` with `haversineKm` and returns the closest `town.id` (falling back to `SITE_CONFIG.defaultOriginId`).
- `validateSavedFilters` accepts an unknown object, resolves `originId` (valid town id, else `findNearestTownId(customLat, customLng)` when valid coords are provided, else `SITE_CONFIG.defaultOriginId`), clamps `maxKm` to `5..300` or `null`, `birthYear` to integer `1930..2025` or `null`, validates `category`, `eloType` (forcing `eloOnly = true` if `eloType` set), and `duration`.
- `generateHexToken(bytes = 32)` uses Web Crypto `crypto.getRandomValues(new Uint8Array(bytes))`.
- `getIsoWeekKey(dateISO)` implements standard ISO-8601 week numbering (Thursday-based year).

- [ ] **Step 6: Run tests to verify pass**

Run: `npx vitest run tests/newsletter-validation.test.ts`
Expected: PASS (5/5 tests).

- [ ] **Step 7: Commit**

```bash
git add migrations/0001_newsletter.sql src/lib/newsletter/types.ts src/lib/newsletter/validation.ts tests/newsletter-validation.test.ts
git commit -m "feat(newsletter): add D1 schema, types, and filter validation helpers"
```

---

### Task 2: Sponsor Targeting & Weekly Digest Email Renderer (EU/ES HTML + Text)

**Files:**
- Create: `src/lib/newsletter/sponsors.ts`
- Create: `src/lib/newsletter/digest.ts`
- Test: `tests/newsletter-digest.test.ts`

**Interfaces:**
- Consumes: `filterTournaments`, `getOriginCoords` from `src/lib/filter.ts`; `escapeHtml`, `localizedCategories`, `localizedEloText`, `localizedTimeControl` from `src/lib/text.ts`; `SITE_CONFIG` from `src/lib/config.ts`; `SavedFilters`, `SponsorRow`, `SubscriberRole` from `src/lib/newsletter/types.ts`; `addDaysISO`, `savedFiltersToFilterState` from `src/lib/newsletter/validation.ts`.
- Produces:
  - `deriveSubscriberAudiences(filters: SavedFilters, role: SubscriberRole | null): Set<AudienceTag>` in `src/lib/newsletter/sponsors.ts`
  - `selectSponsorForSubscriber(sponsors: SponsorRow[], matchedTournaments: EnrichedTournament[], filters: SavedFilters, role: SubscriberRole | null, todayISO: string): SponsorRow | null` in `src/lib/newsletter/sponsors.ts`
  - `selectDigestTournaments(allTournaments: Tournament[], filters: SavedFilters, todayISO: string, lookaheadDays?: number): { matched: EnrichedTournament[]; closingSoon: EnrichedTournament[]; newSlugs: Set<string> }` in `src/lib/newsletter/digest.ts`
  - `renderDigestEmail(params: { subscriber: Pick<SubscriberRow, 'lang' | 'manage_token' | 'role'>; filters: SavedFilters; matched: EnrichedTournament[]; closingSoon: EnrichedTournament[]; newSlugs: Set<string>; sponsor: SponsorRow | null; todayISO: string; siteUrl: string }): { subject: string; html: string; text: string; headers: Record<string, string> }` in `src/lib/newsletter/digest.ts`
  - `renderConfirmationEmail(params: { lang: Lang; confirmUrl: string; filters: SavedFilters; siteUrl: string }): { subject: string; html: string; text: string }`
  - `renderManageLinkEmail(params: { lang: Lang; manageUrl: string; siteUrl: string }): { subject: string; html: string; text: string }`

- [ ] **Step 1: Write failing tests in `tests/newsletter-digest.test.ts`**

```ts
import { describe, expect, it } from 'vitest';
import tournamentsData from '../src/generated/tournaments.json';
import { renderConfirmationEmail, renderDigestEmail, selectDigestTournaments } from '../src/lib/newsletter/digest';
import { deriveSubscriberAudiences, selectSponsorForSubscriber } from '../src/lib/newsletter/sponsors';
import type { SavedFilters, SponsorRow } from '../src/lib/newsletter/types';
import type { Tournament } from '../src/lib/types';

const BASE_FILTERS: SavedFilters = {
  originId: 'onati',
  maxKm: 60,
  birthYear: 2016,
  includeOpen: true,
  category: null,
  eloOnly: false,
  eloType: null,
  duration: 'all',
};

describe('sponsor selection & weekly digest rendering', () => {
  const tournaments = tournamentsData as Tournament[];

  it('filters to the 6-week lookahead window and identifies closing-soon and new tournaments', () => {
    const res = selectDigestTournaments(tournaments, BASE_FILTERS, '2026-12-07', 42);
    expect(res.matched.length).toBeGreaterThan(0);
    for (const t of res.matched) {
      expect(t.date_start <= '2027-01-18' || t.date_end >= '2026-12-07').toBe(true);
    }
    for (const t of res.closingSoon) {
      expect(t.reg_deadline).toBeTruthy();
      expect(t.reg_deadline! >= '2026-12-07' && t.reg_deadline! <= '2026-12-17').toBe(true);
    }
  });

  it('selects matching sponsor by matched-tournament provinces, unified audience tags, and priority', () => {
    const tags = deriveSubscriberAudiences(BASE_FILTERS, 'family');
    expect(tags.has('youth')).toBe(true);
    expect(tags.has('open')).toBe(true);
    expect(tags.has('family')).toBe(true);

    const sponsors: SponsorRow[] = [
      {
        id: 1,
        kind: 'sponsor',
        active: 1,
        priority: 1,
        start_date: '2026-12-01',
        end_date: '2026-12-31',
        provinces_json: null,
        audiences_json: null,
        title_eu: 'Orokorra',
        title_es: 'General',
        body_eu: 'Testua',
        body_es: 'Texto',
        cta_label_eu: 'Ikusi',
        cta_label_es: 'Ver',
        cta_url: 'https://example.com/gen',
        created_at: '2026-12-01T00:00:00Z',
      },
      {
        id: 2,
        kind: 'featured_tournament',
        active: 1,
        priority: 5,
        start_date: '2026-12-01',
        end_date: '2026-12-31',
        provinces_json: JSON.stringify(['Araba']),
        audiences_json: JSON.stringify(['youth']),
        title_eu: 'Arabako Eskola',
        title_es: 'Escolar Álava',
        body_eu: 'Nabarmendua',
        body_es: 'Destacado',
        cta_label_eu: 'Izena eman',
        cta_label_es: 'Inscribirse',
        cta_url: 'https://example.com/araba',
        created_at: '2026-12-02T00:00:00Z',
      },
    ];
    const { matched } = selectDigestTournaments(tournaments, BASE_FILTERS, '2026-12-07', 42);
    const chosen = selectSponsorForSubscriber(sponsors, matched, BASE_FILTERS, 'family', '2026-12-07');
    expect(chosen?.id).toBe(2);
  });

  it('renders bilingual HTML + text with List-Unsubscribe headers and escapes XSS payloads', () => {
    const evilTournament: Tournament = {
      ...tournaments[0],
      slug: '2026-12-15-xss-test',
      title: 'Torneo <script>alert(1)</script> "Test"',
      date_start: '2026-12-15',
      date_end: '2026-12-15',
      created: '2026-12-06',
    };
    const { matched, closingSoon, newSlugs } = selectDigestTournaments([evilTournament], {
      ...BASE_FILTERS,
      maxKm: null,
      birthYear: null,
    }, '2026-12-07', 42);

    const rendered = renderDigestEmail({
      subscriber: { lang: 'eu', manage_token: 'tok123', role: 'family' },
      filters: { ...BASE_FILTERS, maxKm: null, birthYear: null },
      matched,
      closingSoon,
      newSlugs,
      sponsor: null,
      todayISO: '2026-12-07',
      siteUrl: 'https://xake.app',
    });

    expect(rendered.subject).toContain('xake.app');
    expect(rendered.html).not.toContain('<script>');
    expect(rendered.html).toContain('&lt;script&gt;');
    expect(rendered.html).toContain('Berria');
    expect(rendered.html).toContain('https://xake.app/newsletter?token=tok123');
    expect(rendered.html).toContain('https://xake.app/api/unsubscribe?token=tok123');
    expect(rendered.html).toContain('https://xake.app/privacy');
    expect(rendered.headers['List-Unsubscribe']).toBe('<https://xake.app/api/unsubscribe?token=tok123>');
    expect(rendered.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');

    const conf = renderConfirmationEmail({
      lang: 'es',
      confirmUrl: 'https://xake.app/api/confirm?token=abc',
      filters: BASE_FILTERS,
      siteUrl: 'https://xake.app',
    });
    expect(conf.html).toContain('https://xake.app/api/confirm?token=abc');
    expect(conf.text).toContain('https://xake.app/api/confirm?token=abc');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/newsletter-digest.test.ts`
Expected: FAIL with missing modules.

- [ ] **Step 3: Implement `src/lib/newsletter/sponsors.ts`**

Implement `deriveSubscriberAudiences` and `selectSponsorForSubscriber` matching Spec Section 6 (date bounds `start_date <= todayISO <= end_date`, `active === 1`, `provinces_json` intersecting matched tournament provinces, `audiences_json` intersecting derived tags, sorting by `priority` desc, constraint specificity desc, `id` desc).

- [ ] **Step 4: Implement `src/lib/newsletter/digest.ts`**

Implement `selectDigestTournaments` (reusing `filterTournaments`, restricting to `date_start <= addDaysISO(todayISO, lookaheadDays)` with default `lookaheadDays = 42`, `closingSoon` where `todayISO <= reg_deadline <= addDaysISO(todayISO, 10)`, `newSlugs` where `created >= addDaysISO(todayISO, -7)`), `renderDigestEmail` (table-based inline-styled light email matching `xake.app`'s `#0B3B2A` forest green & warm cream palette, optional labeled sponsor card `Babeslea`/`Patrocinado` or `Nabarmendua`/`Destacado`, plain-text fallback, and RFC 8058 `List-Unsubscribe` headers), `renderConfirmationEmail`, and `renderManageLinkEmail`. Escape all dynamic strings with `escapeHtml`.

- [ ] **Step 5: Run tests to verify pass**

Run: `npx vitest run tests/newsletter-digest.test.ts`
Expected: PASS (3/3 tests).

- [ ] **Step 6: Commit**

```bash
git add src/lib/newsletter/sponsors.ts src/lib/newsletter/digest.ts tests/newsletter-digest.test.ts
git commit -m "feat(newsletter): add sponsor targeting and bilingual digest email renderers"
```

---

### Task 3: Resend Batch Email Adapter & D1 Store Layer

**Files:**
- Create: `src/lib/newsletter/resend.ts`
- Create: `src/lib/newsletter/store.ts`
- Create: `tests/helpers/mock-d1.ts`
- Test: `tests/newsletter-store.test.ts`

**Interfaces:**
- Consumes: `D1LikeDatabase`, `DigestSendRow`, `EmailBatchResult`, `EmailMessage`, `EmailSender`, `SavedFilters`, `SponsorRow`, `SubscriberRole`, `SubscriberRow` from `src/lib/newsletter/types.ts`.
- Produces:
  - `createResendSender(apiKey: string, from: string, fetchImpl?: typeof fetch): EmailSender` in `src/lib/newsletter/resend.ts`
  - D1 repository functions in `src/lib/newsletter/store.ts`:
    - `findSubscriberByEmail(db, email)`
    - `findSubscriberByConfirmToken(db, token)`
    - `findSubscriberByManageToken(db, token)`
    - `upsertPendingSubscriber(db, input)`
    - `touchConfirmSentAt(db, id, nowIso)`
    - `activateSubscriber(db, id, nowIso)`
    - `updateSubscriberPreferences(db, manageToken, input, nowIso)`
    - `deleteSubscriberByManageToken(db, manageToken)`
    - `purgeExpiredPending(db, cutoffIso)`
    - `listActiveSponsors(db, todayISO)`
    - `listUnsentSubscribersForWeek(db, weekKey, limit)`
    - `recordDigestSend(db, record)`

- [ ] **Step 1: Write `tests/helpers/mock-d1.ts` and failing tests in `tests/newsletter-store.test.ts`**

Build a minimal in-memory `createMockD1()` implementing the exact prepared statements used by `store.ts` (`subscribers`, `digest_sends`, `sponsors`, including `ON DELETE CASCADE` and `UNIQUE(subscriber_id, week_key)`), and write tests in `tests/newsletter-store.test.ts` asserting:
- Resend `sendOne` posts to `https://api.resend.com/emails` with `Authorization: Bearer ...` and returns `{ ok: true, id }`.
- Resend `sendBatch` posts an array to `https://api.resend.com/emails/batch` in 1 single `fetch` call and maps returned `data: [{ id }, ...]` by index, or returns `{ ok: false, error }` for every item on HTTP error.
- Store round-trips: `upsertPendingSubscriber` → `activateSubscriber` → `listUnsentSubscribersForWeek` → `recordDigestSend(sent)` excludes subscriber on second query, whereas `recordDigestSend(failed)` keeps subscriber eligible for retry; `deleteSubscriberByManageToken` removes subscriber and cascades `digest_sends`; `purgeExpiredPending` deletes only `pending` rows older than cutoff and never touches `active` rows.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/newsletter-store.test.ts`
Expected: FAIL with missing modules.

- [ ] **Step 3: Implement `src/lib/newsletter/resend.ts` and `src/lib/newsletter/store.ts`**

- `resend.ts`: thin `fetch` wrapper; `sendBatch` short-circuits on empty array without calling `fetch`.
- `store.ts`: parameterized SQL queries only (`?` bindings, zero string interpolation). `listUnsentSubscribersForWeek` selects active subscribers with `NOT EXISTS (SELECT 1 FROM digest_sends ds WHERE ds.subscriber_id = s.id AND ds.week_key = ? AND ds.status IN ('sent', 'skipped_empty'))` ordered by `s.id ASC LIMIT ?`. `recordDigestSend` uses `INSERT INTO digest_sends ... ON CONFLICT(subscriber_id, week_key) DO UPDATE SET ...` so a retry after `failed` updates cleanly.

- [ ] **Step 4: Run tests to verify pass**

Run: `npx vitest run tests/newsletter-store.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/newsletter/resend.ts src/lib/newsletter/store.ts tests/helpers/mock-d1.ts tests/newsletter-store.test.ts
git commit -m "feat(newsletter): add Resend batch adapter and D1 store layer"
```

---

### Task 4: Worker API Handlers & Scheduled Batch Runner

**Files:**
- Create: `src/lib/newsletter/handlers.ts`
- Test: `tests/newsletter-handlers.test.ts`

**Interfaces:**
- Consumes: `validation.ts`, `sponsors.ts`, `digest.ts`, `store.ts`, `types.ts`, `getMadridTodayISO` from `src/lib/filter.ts`.
- Produces:
  - `handleNewsletterApi(request: Request, deps: NewsletterDeps): Promise<Response | null>` (dispatches `/api/subscribe`, `/api/confirm`, `/api/preferences`, `/api/unsubscribe`, `/api/admin/digest-preview`, `/api/admin/send-test`, `/api/admin/run-digest`; returns `null` for non-matching paths)
  - `runWeeklyDigestBatch(deps: NewsletterDeps, options?: { dryRun?: boolean; now?: Date }): Promise<DigestRunSummary>`

- [ ] **Step 1: Write failing tests in `tests/newsletter-handlers.test.ts`**

Cover all core flows and Review Focus items:
1. `POST /api/subscribe` (new email) → `200 { ok: true }` with `Cache-Control: no-store` and `X-Robots-Tag: noindex, nofollow`; creates `pending` row; sends confirmation email.
2. Honeypot filled → `200 { ok: true }`, zero DB rows created, zero emails sent.
3. Repeated `POST /api/subscribe` within 10 minutes → `200 { ok: true }`, cooldown blocks second email.
4. `GET /api/confirm?token=...` → `302` to `/newsletter?confirmed=1`; subscriber becomes `active` and `confirm_token` is cleared.
5. `POST /api/subscribe` for an already-`active` email with different filters → does **not** overwrite `filters_json` in D1; sends manage-link email pointing to `/newsletter?token=<manage_token>`.
6. `GET /api/preferences?token=...` & `POST /api/preferences` → returns masked email + saved filters, updates preferences cleanly, returns `404` on invalid token.
7. `GET /api/unsubscribe?token=...` (`302` to `/newsletter?unsubscribed=1`) and `POST /api/unsubscribe?token=...` (`200`) → hard-deletes subscriber row and cascades `digest_sends`.
8. `runWeeklyDigestBatch`:
   - Purges `pending` rows older than 30 days.
   - Records `skipped_empty` for a subscriber whose filter matches 0 tournaments (does not send email).
   - Sends remaining matched subscribers in **1 single `sendBatch` call** and records `sent`.
   - Running a second time in the same ISO week sends **0** emails (idempotency).
   - When `sendBatch` fails (e.g. Resend 500), records `status = 'failed'`, and a subsequent retry run re-selects and sends to those failed subscribers.
9. Admin routes reject missing/wrong `Authorization: Bearer <ADMIN_SECRET>` with `401` and render HTML preview with valid bearer token.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/newsletter-handlers.test.ts`
Expected: FAIL with missing module `../src/lib/newsletter/handlers`.

- [ ] **Step 3: Implement `src/lib/newsletter/handlers.ts`**

Implement `handleNewsletterApi` and `runWeeklyDigestBatch` using dependency injection (`NewsletterDeps`: `{ db, sender, tournaments, siteUrl, adminSecret, maxDailySends, now? }`) so tests run deterministically with `createMockD1()` and a stub `EmailSender`. Attach `Cache-Control: no-store` and `X-Robots-Tag: noindex, nofollow` to every API response.

- [ ] **Step 4: Run tests to verify pass**

Run: `npx vitest run tests/newsletter-handlers.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/newsletter/handlers.ts tests/newsletter-handlers.test.ts
git commit -m "feat(newsletter): implement API route handlers and weekly batch runner"
```

---

### Task 5: Wire Cloudflare Worker, Cron Triggers & Crawler Hygiene

**Files:**
- Modify: `src/worker.ts`
- Modify: `wrangler.jsonc`
- Modify: `public/robots.txt`
- Modify: `src/pages/sitemap.xml.ts`

**Interfaces:**
- Consumes: `handleNewsletterApi`, `runWeeklyDigestBatch` from `src/lib/newsletter/handlers.ts`; `createResendSender` from `src/lib/newsletter/resend.ts`; `tournamentsData` from `src/generated/tournaments.json`.
- Produces: Full Cloudflare Worker exporting `fetch()` and `scheduled()`.

- [ ] **Step 1: Update `src/worker.ts`**

- Keep `www.xake.app` → `https://xake.app` 301 redirect and `/calendar.ics` handler unchanged.
- For `url.pathname.startsWith('/api/')`: if `!env.DB` return `503` JSON (`{ error: 'Newsletter database not configured' }`) with `no-store` / `noindex`; otherwise instantiate `createResendSender(env.RESEND_API_KEY || '', env.MAIL_FROM || 'xake.app <egutegia@xake.app>')` and delegate to `handleNewsletterApi(request, deps)`.
- Add `async scheduled(_controller, env, ctx)` calling `ctx.waitUntil(runWeeklyDigestBatch(deps))` (guarded when `env.DB` and `env.RESEND_API_KEY` are configured).

- [ ] **Step 2: Update `wrangler.jsonc`**

Add `triggers.crons: ["0 7 * * 1", "0 7 * * 2"]` and `vars: { "MAIL_FROM": "xake.app <egutegia@xake.app>", "MAX_DAILY_SENDS": "90" }` to `wrangler.jsonc`. Do **not** commit a placeholder `d1_databases` `database_id` (which would fail Cloudflare Workers Builds before the D1 database exists); instead document adding the `d1_databases` binding in `README.md` (Task 7) right after running `wrangler d1 create xake-newsletter`.

- [ ] **Step 3: Update `public/robots.txt` and `src/pages/sitemap.xml.ts`**

- In `public/robots.txt`: add `Disallow: /newsletter?` and `Disallow: /api/`.
- In `src/pages/sitemap.xml.ts`: include `${siteUrl}/newsletter` (`priority: 0.6`, `monthly`) and `${siteUrl}/privacy` (`priority: 0.3`, `yearly`).

- [ ] **Step 4: Run tests and typecheck**

Run: `npm test && npm run check`
Expected: All Vitest suites PASS, `astro check` 0 errors.

- [ ] **Step 5: Commit**

```bash
git add src/worker.ts wrangler.jsonc public/robots.txt src/pages/sitemap.xml.ts
git commit -m "feat(newsletter): wire Worker API/cron routes and crawler rules"
```

---

### Task 6: Bilingual `/newsletter` Preferences Form & `/privacy` Page

**Files:**
- Create: `src/pages/newsletter.astro`
- Create: `src/pages/privacy.astro`
- Modify: `src/styles/global.css`

**Interfaces:**
- Consumes: `BaseLayout.astro`; `TOWNS`, `filterTournaments`, `parseFilterSearchParams` from `src/lib/filter.ts`; `findNearestTownId`, `savedFiltersToFilterState` from `src/lib/newsletter/validation.ts`; `tournamentsData` from `src/generated/tournaments.json`; `SITE_CONFIG` from `src/lib/config.ts`.
- Produces: Static routes `/newsletter` and `/privacy`.

- [ ] **Step 1: Create `src/pages/privacy.astro`**

Concise bilingual (`EU` / `ES` synced with global `xake:langchange` via `data-hub-eu` / `data-hub-es`) privacy notice identifying **`xake.app`** + `xakeegutegia@gmail.com` (no personal name), stating:
- Data collected: email, language, filter preferences, optional role, consent timestamp.
- Purpose & legal basis: explicit consent for the personalized weekly chess tournament digest and occasional clearly labeled chess sponsors or featured tournaments.
- Processors: Cloudflare (hosting & D1 database) and Resend (email delivery).
- Retention & rights: unconfirmed signups auto-deleted after 30 days; 1-click unsubscribe deletes subscriber data immediately; inquiries/deletion requests via `xakeegutegia@gmail.com`.

- [ ] **Step 2: Create `src/pages/newsletter.astro`**

Build the dedicated bilingual preferences form matching `xake.app`'s editorial Club & Clock aesthetic:
- Status banners for `?confirmed=1`, `?unsubscribed=1`, and invalid token states.
- Client-side script checks `URLSearchParams`:
  - If `?token=...` is present: injects `<meta name="robots" content="noindex, nofollow">` dynamically, fetches `GET /api/preferences?token=...`, populates controls, switches primary button to *Save preferences* (`POST /api/preferences`), and shows *Unsubscribe* button (`POST /api/unsubscribe`).
  - Otherwise: parses initial filters via `parseFilterSearchParams(params)`, snaps `customLat`/`customLng` via `findNearestTownId()`, populates origin town, max km, birth year, category, include Open, FIDE ELO + type, duration, and language (`EU`/`ES`).
- Includes optional role selector (`Familia / Jokalaria / Kluba`), required GDPR consent checkbox linking to `/privacy`, hidden honeypot input (`name="website"`, `tabindex="-1"`, `autocomplete="off"`), and a **live 6-week preview box** computed client-side via `filterTournaments()` showing the exact matching count + top 3 upcoming tournament titles as the user adjusts controls.
- Submits JSON to `POST /api/subscribe` and renders clear EU/ES confirmation instructions (*"Begiratu zure posta elektronikoa harpidetza baieztatzeko..."* / *"Revisa tu correo para confirmar la suscripción..."*).

- [ ] **Step 3: Add clean styles in `src/styles/global.css`**

Add `.newsletter-shell`, `.newsletter-card`, `.newsletter-grid`, `.newsletter-preview`, `.newsletter-banner` (`is-success`, `is-error`), `.honeypot-field`, and `.privacy-prose` using existing CSS variables (`--surface`, `--border`, `--ink`, `--ink-muted`, `--amber`, `--radius-lg`).

- [ ] **Step 4: Build & typecheck**

Run: `npm run check && npm run build`
Expected: `astro check` 0 errors; `dist/newsletter/index.html` and `dist/privacy/index.html` generated cleanly.

- [ ] **Step 5: Commit**

```bash
git add src/pages/newsletter.astro src/pages/privacy.astro src/styles/global.css
git commit -m "feat(newsletter): add bilingual /newsletter preferences form and /privacy page"
```

---

### Task 7: Site Entry Points, Footer Links, README & Final Verification

**Files:**
- Modify: `src/lib/i18n.ts`
- Modify: `src/layouts/BaseLayout.astro`
- Modify: `src/pages/index.astro`
- Modify: `src/pages/[hub].astro`
- Modify: `README.md`

**Interfaces:**
- Consumes: `serializeFilterSearchParams` in `src/pages/index.astro`; `hub.filterHref` in `src/pages/[hub].astro`.

- [ ] **Step 1: Add EU/ES newsletter & privacy labels to `src/lib/i18n.ts`**

Add `newsletterBtn` (`Asteko buletina` / `Boletín semanal`) and `privacyLink` (`Pribatutasuna` / `Privacidad`) to `COPY.eu` and `COPY.es`.

- [ ] **Step 2: Add entry points across `BaseLayout.astro`, `index.astro`, and `[hub].astro`**

- `BaseLayout.astro`: add `/newsletter` and `/privacy` links in footer.
- `index.astro`: add a clean `<a id="newsletter-cta-link" class="mast-btn mast-btn-outline" href="/newsletter" data-i18n="newsletterBtn">Asteko buletina</a>` alongside `.ics`, and update its `href` inside `syncControlsFromState()` / `syncUrl()` to `/newsletter?${serializeFilterSearchParams(state, { lang })}` so clicking it always carries the user's exact active filters!
- `[hub].astro`: add a `<a class="btn btn-sm" href={hub.filterHref.replace('/?', '/newsletter?')} data-i18n="newsletterBtn">Asteko buletina</a>` next to `.ics`.

- [ ] **Step 3: Document Cloudflare D1 + Resend provisioning commands in `README.md`**

Add a concise **Weekly Newsletter Setup** section listing `wrangler d1 create xake-newsletter`, `wrangler d1 migrations apply xake-newsletter --remote`, `wrangler secret put RESEND_API_KEY`, `wrangler secret put ADMIN_SECRET`, and Resend DNS records for `xake.app`.

- [ ] **Step 4: Full verification pass**

Run: `npm run validate-data && npm test && npm run check && npm run build && npm run build:server`
Expected:
- All 55 tournaments validated
- All Vitest test suites PASS (existing + all 4 new newsletter test suites)
- `astro check`: 0 errors, 0 warnings
- `astro build`: `dist/newsletter/index.html`, `dist/privacy/index.html`, `dist/sitemap.xml` (including `/newsletter` and `/privacy`), `dist/robots.txt` (disallowing `/newsletter?` and `/api/`) built cleanly
- `build:server`: `dist-server/server.mjs` compiles cleanly

- [ ] **Step 5: Commit**

```bash
git add src/lib/i18n.ts src/layouts/BaseLayout.astro src/pages/index.astro "src/pages/[hub].astro" README.md
git commit -m "feat(newsletter): wire site-wide entry points and setup docs"
```
