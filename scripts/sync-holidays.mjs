#!/usr/bin/env node
/**
 * Syncs public holidays and school breaks from OpenHolidaysAPI (no API key required)
 * for Euskadi (ES-PV), Nafarroa (ES-NC), Iparralde (FR-NA-PA / FR-ZA-BO),
 * La Rioja (ES-RI), Cantabria (ES-CB), and Castilla y León (ES-CL),
 * plus statutory Basque provincial patron holidays (San Prudencio / San Ignacio)
 * and official 2027/school-break fallbacks when OpenHolidaysAPI returns 0 records.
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
  { region: 'la-rioja', kind: 'public', endpoint: 'PublicHolidays', country: 'ES', subdivision: 'ES-RI', lang: 'ES' },
  { region: 'la-rioja', kind: 'school', endpoint: 'SchoolHolidays', country: 'ES', subdivision: 'ES-RI', lang: 'ES' },
  { region: 'cantabria', kind: 'public', endpoint: 'PublicHolidays', country: 'ES', subdivision: 'ES-CB', lang: 'ES' },
  { region: 'cantabria', kind: 'school', endpoint: 'SchoolHolidays', country: 'ES', subdivision: 'ES-CB', lang: 'ES' },
  { region: 'castilla-y-leon', kind: 'public', endpoint: 'PublicHolidays', country: 'ES', subdivision: 'ES-CL', lang: 'ES' },
  { region: 'castilla-y-leon', kind: 'school', endpoint: 'SchoolHolidays', country: 'ES', subdivision: 'ES-CL', lang: 'ES' },
];

function provincialEntriesForYears(years) {
  const entries = [];
  for (const year of years) {
    entries.push(
      {
        id: `provincial-araba-public-${year}-04-28`,
        region: 'araba',
        kind: 'public',
        startDate: `${year}-04-28`,
        endDate: `${year}-04-28`,
        name: 'San Prudencio',
        source: 'provincial-official',
      },
      {
        id: `provincial-gipuzkoa-public-${year}-07-31`,
        region: 'gipuzkoa',
        kind: 'public',
        startDate: `${year}-07-31`,
        endDate: `${year}-07-31`,
        name: 'San Ignacio',
        source: 'provincial-official',
      },
      {
        id: `provincial-bizkaia-public-${year}-07-31`,
        region: 'bizkaia',
        kind: 'public',
        startDate: `${year}-07-31`,
        endDate: `${year}-07-31`,
        name: 'San Ignacio',
        source: 'provincial-official',
      },
    );
  }
  return entries;
}

const SPANISH_COMMON_2027 = [
  ['2027-01-01', 'Año Nuevo'],
  ['2027-01-06', 'Epifanía del Señor'],
  ['2027-03-25', 'Jueves Santo'],
  ['2027-03-26', 'Viernes Santo'],
  ['2027-05-01', 'Día del Trabajador'],
  ['2027-08-15', 'Asunción de la Virgen'],
  ['2027-10-12', 'Fiesta Nacional de España'],
  ['2027-11-01', 'Todos los Santos'],
  ['2027-12-06', 'Día de la Constitución Española'],
  ['2027-12-08', 'Inmaculada Concepción'],
  ['2027-12-25', 'Navidad'],
];

const FALLBACK_ENTRIES = [
  // 2027 statutory public holidays for Euskadi (ES-PV)
  ...SPANISH_COMMON_2027.map(([d, name]) => ({ region: 'euskadi', kind: 'public', startDate: d, endDate: d, name })),
  { region: 'euskadi', kind: 'public', startDate: '2027-03-29', endDate: '2027-03-29', name: 'Lunes de Pascua' },
  { region: 'euskadi', kind: 'public', startDate: '2027-07-25', endDate: '2027-07-25', name: 'Santiago Apóstol' },

  // 2027 statutory public holidays for Nafarroa (ES-NC)
  ...SPANISH_COMMON_2027.map(([d, name]) => ({ region: 'nafarroa', kind: 'public', startDate: d, endDate: d, name })),
  { region: 'nafarroa', kind: 'public', startDate: '2027-03-29', endDate: '2027-03-29', name: 'Lunes de Pascua' },
  { region: 'nafarroa', kind: 'public', startDate: '2027-12-03', endDate: '2027-12-03', name: 'San Francisco Javier' },

  // 2027 statutory public holidays for La Rioja (ES-RI)
  ...SPANISH_COMMON_2027.map(([d, name]) => ({ region: 'la-rioja', kind: 'public', startDate: d, endDate: d, name })),
  { region: 'la-rioja', kind: 'public', startDate: '2027-03-29', endDate: '2027-03-29', name: 'Lunes de Pascua' },
  { region: 'la-rioja', kind: 'public', startDate: '2027-06-09', endDate: '2027-06-09', name: 'Día de La Rioja' },

  // 2027 statutory public holidays for Cantabria (ES-CB)
  ...SPANISH_COMMON_2027.map(([d, name]) => ({ region: 'cantabria', kind: 'public', startDate: d, endDate: d, name })),
  { region: 'cantabria', kind: 'public', startDate: '2027-07-28', endDate: '2027-07-28', name: 'Día de las Instituciones de Cantabria' },
  { region: 'cantabria', kind: 'public', startDate: '2027-09-15', endDate: '2027-09-15', name: 'La Bien Aparecida' },

  // 2027 statutory public holidays for Castilla y León (ES-CL)
  ...SPANISH_COMMON_2027.map(([d, name]) => ({ region: 'castilla-y-leon', kind: 'public', startDate: d, endDate: d, name })),
  { region: 'castilla-y-leon', kind: 'public', startDate: '2027-04-23', endDate: '2027-04-23', name: 'Día de Castilla y León' },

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

  // Deduplicate API entries across adjacent year-boundary queries
  const dedupedMap = new Map();
  for (const item of apiEntries) {
    const key = `${item.region}|${item.kind}|${item.startDate}|${item.endDate}|${item.name}`;
    if (!dedupedMap.has(key)) {
      dedupedMap.set(key, item);
    }
  }
  const merged = Array.from(dedupedMap.values());

  // Add statutory provincial patron holidays (Araba / Gipuzkoa / Bizkaia)
  for (const provEntry of provincialEntriesForYears(YEARS)) {
    const exists = merged.some(
      (m) => m.region === provEntry.region && m.kind === provEntry.kind && m.startDate === provEntry.startDate,
    );
    if (!exists) {
      merged.push(provEntry);
    }
  }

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
  const provCount = merged.filter((m) => m.source === 'provincial-official').length;
  const fbCount = merged.filter((m) => m.source === 'fallback-official').length;
  console.log(
    `Synced ${merged.length} holiday entries (${apiCount} openholidaysapi, ${provCount} provincial-official, ${fbCount} fallback-official) -> ${path.relative(ROOT, OUT_FILE)}`,
  );
}

main().catch((err) => {
  console.error('[sync-holidays] Failed:', err);
  process.exit(1);
});
