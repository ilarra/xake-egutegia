#!/usr/bin/env node
/**
 * Syncs public holidays and school breaks from OpenHolidaysAPI (no API key required)
 * for Euskadi (ES-PV), Nafarroa (ES-NC), and Iparralde (FR-NA-PA / FR-ZA-BO),
 * filling known statutory/calendar gaps when OpenHolidaysAPI returns 0 records.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_FILE = path.join(ROOT, 'src', 'data', 'holidays.json');

const API_BASE = 'https://openholidaysapi.org';
const CURRENT_YEAR = new Date().getUTCFullYear();
const YEARS = [CURRENT_YEAR, CURRENT_YEAR + 1];

const SOURCES = [
  { region: 'euskadi', kind: 'public', endpoint: 'PublicHolidays', country: 'ES', subdivision: 'ES-PV', lang: 'ES' },
  { region: 'euskadi', kind: 'school', endpoint: 'SchoolHolidays', country: 'ES', subdivision: 'ES-PV', lang: 'ES' },
  { region: 'nafarroa', kind: 'public', endpoint: 'PublicHolidays', country: 'ES', subdivision: 'ES-NC', lang: 'ES' },
  { region: 'nafarroa', kind: 'school', endpoint: 'SchoolHolidays', country: 'ES', subdivision: 'ES-NC', lang: 'ES' },
  { region: 'iparralde', kind: 'public', endpoint: 'PublicHolidays', country: 'FR', subdivision: 'FR-NA-PA', lang: 'FR' },
  { region: 'iparralde', kind: 'school', endpoint: 'SchoolHolidays', country: 'FR', subdivision: 'FR-ZA-BO', lang: 'FR' },
];

const FALLBACK_ENTRIES = [
  // 2027 statutory public holidays for Euskadi (ES-PV)
  { region: 'euskadi', kind: 'public', startDate: '2027-01-01', endDate: '2027-01-01', name: 'Año Nuevo' },
  { region: 'euskadi', kind: 'public', startDate: '2027-01-06', endDate: '2027-01-06', name: 'Epifanía del Señor' },
  { region: 'euskadi', kind: 'public', startDate: '2027-03-25', endDate: '2027-03-25', name: 'Jueves Santo' },
  { region: 'euskadi', kind: 'public', startDate: '2027-03-26', endDate: '2027-03-26', name: 'Viernes Santo' },
  { region: 'euskadi', kind: 'public', startDate: '2027-03-29', endDate: '2027-03-29', name: 'Lunes de Pascua' },
  { region: 'euskadi', kind: 'public', startDate: '2027-05-01', endDate: '2027-05-01', name: 'Día del Trabajador' },
  { region: 'euskadi', kind: 'public', startDate: '2027-07-25', endDate: '2027-07-25', name: 'Santiago Apóstol' },
  { region: 'euskadi', kind: 'public', startDate: '2027-08-15', endDate: '2027-08-15', name: 'Asunción de la Virgen' },
  { region: 'euskadi', kind: 'public', startDate: '2027-10-12', endDate: '2027-10-12', name: 'Fiesta Nacional de España' },
  { region: 'euskadi', kind: 'public', startDate: '2027-11-01', endDate: '2027-11-01', name: 'Todos los Santos' },
  { region: 'euskadi', kind: 'public', startDate: '2027-12-06', endDate: '2027-12-06', name: 'Día de la Constitución Española' },
  { region: 'euskadi', kind: 'public', startDate: '2027-12-08', endDate: '2027-12-08', name: 'Inmaculada Concepción' },
  { region: 'euskadi', kind: 'public', startDate: '2027-12-25', endDate: '2027-12-25', name: 'Navidad' },

  // 2027 statutory public holidays for Nafarroa (ES-NC)
  { region: 'nafarroa', kind: 'public', startDate: '2027-01-01', endDate: '2027-01-01', name: 'Año Nuevo' },
  { region: 'nafarroa', kind: 'public', startDate: '2027-01-06', endDate: '2027-01-06', name: 'Epifanía del Señor' },
  { region: 'nafarroa', kind: 'public', startDate: '2027-03-25', endDate: '2027-03-25', name: 'Jueves Santo' },
  { region: 'nafarroa', kind: 'public', startDate: '2027-03-26', endDate: '2027-03-26', name: 'Viernes Santo' },
  { region: 'nafarroa', kind: 'public', startDate: '2027-03-29', endDate: '2027-03-29', name: 'Lunes de Pascua' },
  { region: 'nafarroa', kind: 'public', startDate: '2027-05-01', endDate: '2027-05-01', name: 'Día del Trabajador' },
  { region: 'nafarroa', kind: 'public', startDate: '2027-08-15', endDate: '2027-08-15', name: 'Asunción de la Virgen' },
  { region: 'nafarroa', kind: 'public', startDate: '2027-10-12', endDate: '2027-10-12', name: 'Fiesta Nacional de España' },
  { region: 'nafarroa', kind: 'public', startDate: '2027-11-01', endDate: '2027-11-01', name: 'Todos los Santos' },
  { region: 'nafarroa', kind: 'public', startDate: '2027-12-03', endDate: '2027-12-03', name: 'San Francisco Javier' },
  { region: 'nafarroa', kind: 'public', startDate: '2027-12-06', endDate: '2027-12-06', name: 'Día de la Constitución Española' },
  { region: 'nafarroa', kind: 'public', startDate: '2027-12-08', endDate: '2027-12-08', name: 'Inmaculada Concepción' },
  { region: 'nafarroa', kind: 'public', startDate: '2027-12-25', endDate: '2027-12-25', name: 'Navidad' },

  // Standard 2026-2027 Euskadi & Nafarroa school breaks (when OpenHolidaysAPI returns 0 records for that break)
  { region: 'euskadi', kind: 'school', startDate: '2026-12-23', endDate: '2027-01-06', name: 'Vacaciones de Navidad' },
  { region: 'euskadi', kind: 'school', startDate: '2027-03-25', endDate: '2027-04-04', name: 'Vacaciones de Pascua' },
  { region: 'nafarroa', kind: 'school', startDate: '2026-12-23', endDate: '2027-01-06', name: 'Vacaciones de Navidad' },
  { region: 'nafarroa', kind: 'school', startDate: '2027-03-25', endDate: '2027-04-04', name: 'Vacaciones de Pascua' },
];

function pickLocalizedName(nameArr, preferredLang) {
  if (!Array.isArray(nameArr) || nameArr.length === 0) return 'Holiday';
  const match = nameArr.find((n) => n?.language === preferredLang);
  return (match?.text || nameArr[0]?.text || 'Holiday').trim();
}

function overlaps(aStart, aEnd, bStart, bEnd) {
  return aStart <= bEnd && bStart <= aEnd;
}

async function fetchSourceYear(src, year) {
  const validFrom = `${year}-01-01`;
  const validTo = `${year}-12-31`;
  const params = new URLSearchParams({
    countryIsoCode: src.country,
    subdivisionCode: src.subdivision,
    languageIsoCode: src.lang,
    validFrom,
    validTo,
  });
  const url = `${API_BASE}/${src.endpoint}?${params.toString()}`;
  const res = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'xake-egutegia-sync/1.0' },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${url}`);
  }
  const rows = await res.json();
  if (!Array.isArray(rows)) return [];

  const filtered = src.kind === 'school'
    ? rows.filter((r) => r?.type === 'School')
    : rows;

  return filtered
    .filter((r) => typeof r?.startDate === 'string' && typeof r?.endDate === 'string')
    .map((r) => ({
      id: `${src.region}-${src.kind}-${r.startDate}-${r.id || pickLocalizedName(r.name, src.lang)}`,
      region: src.region,
      kind: src.kind,
      startDate: r.startDate,
      endDate: r.endDate,
      name: pickLocalizedName(r.name, src.lang),
      source: 'openholidaysapi',
    }));
}

async function main() {
  const apiEntries = [];
  const bucketCounts = new Map();

  for (const src of SOURCES) {
    for (const year of YEARS) {
      const bucketKey = `${src.region}|${src.kind}|${year}`;
      try {
        const items = await fetchSourceYear(src, year);
        bucketCounts.set(bucketKey, (bucketCounts.get(bucketKey) || 0) + items.length);
        apiEntries.push(...items);
      } catch (err) {
        console.warn(`[sync-holidays] Warning fetching ${bucketKey}: ${err.message}`);
        bucketCounts.set(bucketKey, bucketCounts.get(bucketKey) || 0);
      }
    }
  }

  // Deduplicate API entries across adjacent year-boundary queries (e.g. Dec-Jan school breaks)
  const dedupedMap = new Map();
  for (const item of apiEntries) {
    const key = `${item.region}|${item.kind}|${item.startDate}|${item.endDate}|${item.name}`;
    if (!dedupedMap.has(key)) {
      dedupedMap.set(key, item);
    }
  }
  const merged = Array.from(dedupedMap.values());

  // Apply fallback entries only when OpenHolidaysAPI has no matching coverage
  for (const fb of FALLBACK_ENTRIES) {
    const year = Number(fb.startDate.slice(0, 4));
    if (!YEARS.includes(year)) continue;

    if (fb.kind === 'public') {
      const apiCountForBucket = bucketCounts.get(`${fb.region}|public|${year}`) || 0;
      const alreadyExists = merged.some(
        (m) => m.region === fb.region && m.kind === 'public' && m.startDate === fb.startDate,
      );
      if (apiCountForBucket === 0 && !alreadyExists) {
        merged.push({
          id: `fallback-${fb.region}-${fb.kind}-${fb.startDate}`,
          ...fb,
          source: 'fallback-official',
        });
      }
    } else if (fb.kind === 'school') {
      const hasOverlappingSchool = merged.some(
        (m) =>
          m.region === fb.region &&
          m.kind === 'school' &&
          overlaps(m.startDate, m.endDate, fb.startDate, fb.endDate),
      );
      if (!hasOverlappingSchool) {
        merged.push({
          id: `fallback-${fb.region}-${fb.kind}-${fb.startDate}`,
          ...fb,
          source: 'fallback-official',
        });
      }
    }
  }

  merged.sort(
    (a, b) =>
      a.startDate.localeCompare(b.startDate) ||
      a.region.localeCompare(b.region) ||
      a.kind.localeCompare(b.kind) ||
      a.name.localeCompare(b.name),
  );

  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify(merged, null, 2) + '\n', 'utf8');

  const apiCount = merged.filter((m) => m.source === 'openholidaysapi').length;
  const fbCount = merged.filter((m) => m.source === 'fallback-official').length;
  console.log(
    `Synced ${merged.length} holiday entries (${apiCount} openholidaysapi, ${fbCount} fallback-official) -> ${path.relative(ROOT, OUT_FILE)}`,
  );
}

main().catch((err) => {
  console.error('[sync-holidays] Failed:', err);
  process.exit(1);
});
