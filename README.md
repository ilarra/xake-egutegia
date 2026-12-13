# xake.app

Independent regional chess tournament calendar for Euskal Herria, Nafarroa, and neighboring provinces.

## Features

- **Bilingual UI (Euskara / Castellano)** with Club & Clock light and dark themes.
- **Client-side distance filtering** from any regional town (default Oñati) or browser location.
- **Age & eligibility filtering** by exact birth year (with optional *Include Open* toggle) or category pills (`Sub-8`–`Sub-18`, `Open`).
- **FIDE ELO** (Standard / Rapid / Blitz), **1-day vs. Multi-day**, and **Upcoming / Past** filters.
- **Shareable `/t/<slug>` pages** with OpenGraph poster previews for WhatsApp club chats.
- **Live filtered `.ics` subscriptions** via Cloudflare Pages Function (`/calendar.ics?...`) sharing the exact same filter logic as the UI (`src/lib/filter.ts`).
- **Strict public schema validation** (`npm run validate-data`) blocking any private fields or broken links before deploy.

## Development

```bash
npm install
npm run validate-data   # validates data/tournaments/*.json -> src/generated/tournaments.json
npm test                # runs Vitest filter + ICS test suite
npm run dev             # starts Astro dev server
npm run build           # builds static site into dist/
```

## Deployment (Cloudflare Workers with Static Assets)

Configured via `wrangler.jsonc` (`main: "src/worker.ts"`, `assets.directory: "./dist"`):

- **Build command:** `npm run build`
- **Deploy command:** `npx wrangler deploy`
- Static HTML/CSS/JS/posters are served directly from Cloudflare's edge on `https://xake.app` (with `www.xake.app` redirecting 301 to apex); `/calendar.ics` and `/api/*` are served dynamically by `src/worker.ts`.

## Weekly Newsletter Setup (Hetzner VPS / Dokploy + SQLite + Resend)

The personalized weekly digest runs inside `src/server.ts` backed by a local SQLite database (`NEWSLETTER_DB_PATH=/data/newsletter.sqlite`, auto-migrated on startup) and Resend (`POST /emails/batch`). Daily triggers at 07:00 UTC via `.github/workflows/weekly-digest.yml` deliver each subscriber's weekly digest on their chosen weekday (default Wednesday).

1. **Dokploy persistent volume:** Mount a persistent volume at `/data` in the Dokploy app settings so `/data/newsletter.sqlite` survives container redeploys.
2. **Dokploy environment variables:**
   - `RESEND_API_KEY` — Resend sending key (with `xake.app` verified in Resend DNS)
   - `ADMIN_SECRET` — random 64-char hex secret for `/api/admin/*`
   - *(Optional)* `MAIL_FROM="xake.app <egutegia@xake.app>"`, `MAIL_REPLY_TO="xakeegutegia@gmail.com"`, `SITE_URL="https://xake.app"`, `MAX_DAILY_SENDS="90"`
3. **GitHub Actions secret:** Add the same `ADMIN_SECRET` under repo Settings → Secrets → Actions so `.github/workflows/weekly-digest.yml` can invoke `POST https://xake.app/api/admin/run-digest`.

Preview a digest email anytime (requires `ADMIN_SECRET`):

```bash
curl -H "Authorization: Bearer $ADMIN_SECRET" \
  "https://xake.app/api/admin/digest-preview?town=onati&km=45&birthYear=2016&lang=eu"
```
