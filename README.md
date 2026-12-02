# Xake Egutegia

Regional chess tournament calendar for Euskal Herria, Nafarroa, and neighboring provinces, powered by Aloña Mendi Xake.

## Features

- **Bilingual UI (Euskara / Castellano)** with editorial light/dark themes.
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

## Deployment (Cloudflare Pages)

- **Build command:** `npm run build`
- **Build output directory:** `dist`
- **Functions directory:** `functions/` (auto-detected by Cloudflare Pages for `/calendar.ics`)
