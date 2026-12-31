#!/usr/bin/env node
/**
 * Strictly validates all canonical public tournament JSON files under data/tournaments/,
 * rejects any private/disallowed fields, and emits src/generated/tournaments.json
 * and public/tournaments.json for Astro and Cloudflare Pages Functions.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data', 'tournaments');
const EXTENDED_DATA_PATH = path.join(ROOT, 'data', 'extended-fide.json');
const GENERATED_DIR = path.join(ROOT, 'src', 'generated');
const PUBLIC_DIR = path.join(ROOT, 'public');

export const ONATI_LAT = 43.0342;
export const ONATI_LNG = -2.4136;
export const EXTENDED_RADIUS_KM = 1000;

const LOCAL_LAT_MIN = 35;
const LOCAL_LAT_MAX = 50;
const LOCAL_LNG_MIN = -10;
const LOCAL_LNG_MAX = 5;

const EXTENDED_LAT_MIN = 34;
const EXTENDED_LAT_MAX = 53;
const EXTENDED_LNG_MIN = -10.5;
const EXTENDED_LNG_MAX = 11;

const ALLOWED_KEYS = new Set([
  'slug',
  'title',
  'date_start',
  'date_end',
  'time_start',
  'time_end',
  'reg_open',
  'reg_deadline',
  'location',
  'town',
  'province',
  'lat',
  'lng',
  'audience',
  'categories_raw',
  'eligible_categories',
  'min_birth_year',
  'max_birth_year',
  'age_data_complete',
  'time_control',
  'format',
  'elo_rated',
  'elo_types',
  'elo_detail',
  'fee',
  'capacity',
  'organizer',
  'public_summary',
  'public_summary_eu',
  'registration_info',
  'registration_info_eu',
  'source_url',
  'bases_url',
  'chess_results_url',
  'poster_path',
  'field_stats',
  'previous_edition',
  'created',
  'updated',
]);

const OPTIONAL_KEYS = new Set([
  'live_url',
  'location_precision',
  'registration_url',
  'scope',
  'country',
  'fide_event_id',
]);
const VALID_LOCATION_PRECISIONS = new Set(['venue', 'town']);
const VALID_SCOPES = new Set(['local', 'extended']);
const VALID_EXTENDED_COUNTRIES = new Set(['ES', 'FR', 'PT', 'AD', 'MC', 'CH', 'IT', 'LU', 'BE', 'GB']);

const FORBIDDEN_PRIVATE_KEYS = new Set([
  'status',
  'drive_url',
  'distance_km',
  'drive_min',
  'calendar_event_id',
  'reg_calendar_event_id',
  'notes',
]);

const VALID_AUDIENCES = new Set(['youth', 'open', 'both']);
const VALID_CATEGORIES = new Set(['sub-8', 'sub-10', 'sub-12', 'sub-14', 'sub-16', 'sub-18', 'open']);
const VALID_TIME_CONTROLS = new Set(['classical', 'rapid', 'blitz']);
const VALID_ELO_TYPES = new Set(['fide-standard', 'fide-rapid', 'fide-blitz', 'feda']);
const VALID_EXTENDED_ELO_TYPES = new Set(['fide-standard', 'fide-rapid', 'fide-blitz']);
const VALID_PARTICIPANTS_UNITS = new Set(['players', 'teams']);
const ALLOWED_FIELD_STATS_KEYS = new Set([
  'participants_count',
  'participants_unit',
  'sections',
  'top_finishers',
  'birth_years',
  'fide_federated_pct',
  'fide_elo_pct',
  'elo_avg',
  'elo_min',
  'elo_max',
  'checked_at',
]);
const ALLOWED_FIELD_STATS_SECTION_KEYS = new Set([
  'label',
  'participants_count',
  'chess_results_url',
  'top_finishers',
]);
const ALLOWED_TOP_FINISHER_KEYS = new Set(['rank', 'name', 'title', 'elo', 'club', 'points']);
const ALLOWED_PREVIOUS_EDITION_KEYS = new Set([
  'year',
  'participants_count',
  'participants_unit',
  'chess_results_url',
]);

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const HHMM_RE = /^\d{2}:\d{2}$/;

function assert(cond, msg, errors) {
  if (!cond) errors.push(msg);
}

function isNullableString(v) {
  return v === null || typeof v === 'string';
}

function isValidHttpUrl(val) {
  if (typeof val !== 'string') return false;
  const trimmed = val.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;
  try {
    const u = new URL(trimmed);
    return (u.protocol === 'http:' || u.protocol === 'https:') && Boolean(u.hostname);
  } catch {
    return false;
  }
}

function isNullableInt(v) {
  return v === null || (typeof v === 'number' && Number.isInteger(v));
}

function normalizeChessResultsUrl(val) {
  if (typeof val !== 'string') return val;
  const raw = val.trim();
  if (!raw) return raw;
  try {
    const u = new URL(raw);
    const host = u.hostname.toLowerCase();
    if (host === 'chess-results.com' || /^s\d+\.chess-results\.com$/.test(host)) {
      u.protocol = 'https:';
      u.hostname = 'chess-results.com';
      for (const k of Array.from(u.searchParams.keys())) {
        if (k.toLowerCase() === 'snode') {
          u.searchParams.delete(k);
        }
      }
      return u.toString();
    }
    return raw;
  } catch {
    return raw;
  }
}

function validateTopFinishers(list, contextPath, errors) {
  assert(
    Array.isArray(list) && list.length >= 1 && list.length <= 5,
    `${contextPath} must be array with 1..5 items`,
    errors,
  );
  if (!Array.isArray(list)) return;
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i];
    const itemCtx = `${contextPath}[${i}]`;
    assert(item && typeof item === 'object' && !Array.isArray(item), `${itemCtx} must be object`, errors);
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    for (const k of Object.keys(item)) {
      assert(ALLOWED_TOP_FINISHER_KEYS.has(k), `${itemCtx} disallowed key: "${k}"`, errors);
    }
    assert(
      typeof item.rank === 'number' && Number.isInteger(item.rank) && item.rank >= 1 && item.rank <= 50,
      `${itemCtx}.rank must be integer 1..50`,
      errors,
    );
    assert(typeof item.name === 'string' && item.name.trim().length > 0, `${itemCtx}.name must be non-empty string`, errors);
    assert(typeof item.points === 'string' && item.points.trim().length > 0, `${itemCtx}.points must be non-empty string`, errors);
    if (item.title !== undefined) {
      assert(isNullableString(item.title), `${itemCtx}.title must be string|null`, errors);
    }
    if (item.elo !== undefined) {
      assert(
        item.elo === null || (typeof item.elo === 'number' && Number.isInteger(item.elo) && item.elo > 0),
        `${itemCtx}.elo must be positive int|null`,
        errors,
      );
    }
    if (item.club !== undefined) {
      assert(isNullableString(item.club), `${itemCtx}.club must be string|null`, errors);
    }
  }
}

export function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function normalizeRecordUrls(parsed) {
  for (const urlField of ['source_url', 'bases_url', 'chess_results_url']) {
    if (typeof parsed[urlField] === 'string') {
      parsed[urlField] = normalizeChessResultsUrl(parsed[urlField]);
    }
  }
  if (parsed.field_stats && Array.isArray(parsed.field_stats.sections)) {
    for (const sec of parsed.field_stats.sections) {
      if (sec && typeof sec.chess_results_url === 'string') {
        sec.chess_results_url = normalizeChessResultsUrl(sec.chess_results_url);
      }
    }
  }
  if (parsed.previous_edition && typeof parsed.previous_edition.chess_results_url === 'string') {
    parsed.previous_edition.chess_results_url = normalizeChessResultsUrl(parsed.previous_edition.chess_results_url);
  }
}

function containsDriveUrl(val) {
  return val.toLowerCase().includes('drive.google.com');
}

export function validateRecord(rec, filename, opts = {}) {
  const { publicDir = PUBLIC_DIR, isExtended = false } = opts;
  const errors = [];
  const prefix = `[${filename}]`;

  if (!rec || typeof rec !== 'object' || Array.isArray(rec)) {
    return [`${prefix} Root value must be a JSON object`];
  }

  for (const key of Object.keys(rec)) {
    if (FORBIDDEN_PRIVATE_KEYS.has(key)) {
      errors.push(`${prefix} Forbidden private key detected: "${key}"`);
    } else if (!ALLOWED_KEYS.has(key) && !OPTIONAL_KEYS.has(key)) {
      errors.push(`${prefix} Unknown key not in strict allowlist: "${key}"`);
    }
  }

  for (const reqKey of ALLOWED_KEYS) {
    if (!(reqKey in rec)) {
      errors.push(`${prefix} Missing required key: "${reqKey}"`);
    }
  }

  if (isExtended) {
    assert(typeof rec.slug === 'string' && rec.slug.trim().length > 0, `${prefix} slug must be non-empty string`, errors);
  } else {
    const expectedSlug = filename.replace(/\.json$/, '');
    assert(rec.slug === expectedSlug, `${prefix} slug "${rec.slug}" must match filename "${expectedSlug}"`, errors);
    if (rec.scope !== undefined) {
      assert(rec.scope === 'local', `${prefix} local record scope must be "local" when present (got "${rec.scope}")`, errors);
    }
    if (rec.country !== undefined) {
      assert(
        typeof rec.country === 'string' && VALID_EXTENDED_COUNTRIES.has(rec.country),
        `${prefix} invalid country "${rec.country}"`,
        errors,
      );
    }
  }
  if (rec.fide_event_id !== undefined) {
    assert(
      rec.fide_event_id === null || (typeof rec.fide_event_id === 'string' && /^\d+$/.test(rec.fide_event_id)),
      `${prefix} fide_event_id must be numeric string|null`,
      errors,
    );
  }
  assert(typeof rec.title === 'string' && rec.title.trim().length > 0, `${prefix} title must be non-empty string`, errors);
  assert(typeof rec.date_start === 'string' && ISO_DATE_RE.test(rec.date_start), `${prefix} invalid date_start`, errors);
  assert(typeof rec.date_end === 'string' && ISO_DATE_RE.test(rec.date_end), `${prefix} invalid date_end`, errors);
  assert(rec.time_start === null || (typeof rec.time_start === 'string' && HHMM_RE.test(rec.time_start)), `${prefix} invalid time_start`, errors);
  assert(rec.time_end === null || (typeof rec.time_end === 'string' && HHMM_RE.test(rec.time_end)), `${prefix} invalid time_end`, errors);
  assert(rec.reg_open === null || (typeof rec.reg_open === 'string' && ISO_DATE_RE.test(rec.reg_open)), `${prefix} invalid reg_open`, errors);
  assert(rec.reg_deadline === null || (typeof rec.reg_deadline === 'string' && ISO_DATE_RE.test(rec.reg_deadline)), `${prefix} invalid reg_deadline`, errors);
  assert(isNullableString(rec.location), `${prefix} location must be string|null`, errors);
  assert(typeof rec.town === 'string' && rec.town.trim().length > 0, `${prefix} town must be non-empty string`, errors);
  assert(typeof rec.province === 'string' && rec.province.trim().length > 0, `${prefix} province must be non-empty string`, errors);
  const latMin = isExtended ? EXTENDED_LAT_MIN : LOCAL_LAT_MIN;
  const latMax = isExtended ? EXTENDED_LAT_MAX : LOCAL_LAT_MAX;
  const lngMin = isExtended ? EXTENDED_LNG_MIN : LOCAL_LNG_MIN;
  const lngMax = isExtended ? EXTENDED_LNG_MAX : LOCAL_LNG_MAX;
  assert(
    typeof rec.lat === 'number' && Number.isFinite(rec.lat) && rec.lat >= latMin && rec.lat <= latMax,
    `${prefix} invalid lat`,
    errors,
  );
  assert(
    typeof rec.lng === 'number' && Number.isFinite(rec.lng) && rec.lng >= lngMin && rec.lng <= lngMax,
    `${prefix} invalid lng`,
    errors,
  );
  if (rec.location_precision !== undefined) {
    assert(
      VALID_LOCATION_PRECISIONS.has(rec.location_precision),
      `${prefix} invalid location_precision "${rec.location_precision}"`,
      errors,
    );
  }
  assert(VALID_AUDIENCES.has(rec.audience), `${prefix} invalid audience "${rec.audience}"`, errors);

  assert(Array.isArray(rec.categories_raw) && rec.categories_raw.every((x) => typeof x === 'string'), `${prefix} categories_raw must be string[]`, errors);
  assert(
    Array.isArray(rec.eligible_categories) && rec.eligible_categories.every((x) => VALID_CATEGORIES.has(x)),
    `${prefix} eligible_categories contains invalid value`,
    errors,
  );
  assert(isNullableInt(rec.min_birth_year), `${prefix} min_birth_year must be integer|null`, errors);
  assert(isNullableInt(rec.max_birth_year), `${prefix} max_birth_year must be integer|null`, errors);
  assert(typeof rec.age_data_complete === 'boolean', `${prefix} age_data_complete must be boolean`, errors);
  assert(rec.time_control === null || VALID_TIME_CONTROLS.has(rec.time_control), `${prefix} invalid time_control`, errors);
  assert(isNullableString(rec.format), `${prefix} format must be string|null`, errors);
  if (!isExtended) {
    assert(rec.elo_rated === null || typeof rec.elo_rated === 'boolean', `${prefix} elo_rated must be boolean|null`, errors);
    assert(
      Array.isArray(rec.elo_types) && rec.elo_types.every((x) => VALID_ELO_TYPES.has(x)),
      `${prefix} elo_types contains invalid value`,
      errors,
    );
  }
  assert(isNullableString(rec.elo_detail), `${prefix} elo_detail must be string|null`, errors);
  assert(isNullableString(rec.fee), `${prefix} fee must be string|null`, errors);
  assert(isNullableInt(rec.capacity), `${prefix} capacity must be integer|null`, errors);
  assert(isNullableString(rec.organizer), `${prefix} organizer must be string|null`, errors);
  assert(isNullableString(rec.public_summary), `${prefix} public_summary must be string|null`, errors);
  assert(isNullableString(rec.public_summary_eu), `${prefix} public_summary_eu must be string|null`, errors);
  assert(isNullableString(rec.registration_info), `${prefix} registration_info must be string|null`, errors);
  assert(isNullableString(rec.registration_info_eu), `${prefix} registration_info_eu must be string|null`, errors);

  const urlFields = isExtended ? ['bases_url', 'chess_results_url'] : ['source_url', 'bases_url', 'chess_results_url'];
  for (const urlField of urlFields) {
    const val = rec[urlField];
    assert(isNullableString(val), `${prefix} ${urlField} must be string|null`, errors);
    if (typeof val === 'string') {
      assert(!containsDriveUrl(val), `${prefix} ${urlField} must never expose private Google Drive links`, errors);
    }
  }
  if (rec.live_url !== undefined) {
    assert(isNullableString(rec.live_url), `${prefix} live_url must be string|null`, errors);
    if (typeof rec.live_url === 'string') {
      assert(!containsDriveUrl(rec.live_url), `${prefix} live_url must never expose private Google Drive links`, errors);
    }
  }
  if (rec.registration_url !== undefined) {
    assert(isNullableString(rec.registration_url), `${prefix} registration_url must be string|null`, errors);
    if (typeof rec.registration_url === 'string') {
      assert(!containsDriveUrl(rec.registration_url), `${prefix} registration_url must never expose private Google Drive links`, errors);
      assert(isValidHttpUrl(rec.registration_url), `${prefix} registration_url must be a valid http:// or https:// URL`, errors);
    }
  }

  assert(isNullableString(rec.poster_path), `${prefix} poster_path must be string|null`, errors);
  if (typeof rec.poster_path === 'string') {
    assert(rec.poster_path.startsWith('/posters/'), `${prefix} poster_path must start with /posters/`, errors);
    const fullPoster = path.join(publicDir, rec.poster_path.replace(/^\//, ''));
    assert(fs.existsSync(fullPoster), `${prefix} referenced poster file does not exist: ${rec.poster_path}`, errors);
  }

  if (rec.field_stats !== null) {
    assert(typeof rec.field_stats === 'object' && !Array.isArray(rec.field_stats), `${prefix} field_stats must be object|null`, errors);
    if (rec.field_stats && typeof rec.field_stats === 'object') {
      for (const k of Object.keys(rec.field_stats)) {
        assert(ALLOWED_FIELD_STATS_KEYS.has(k), `${prefix} disallowed key in field_stats: "${k}"`, errors);
      }
      assert(
        typeof rec.field_stats.participants_count === 'number' &&
          Number.isInteger(rec.field_stats.participants_count) &&
          rec.field_stats.participants_count >= 0,
        `${prefix} field_stats.participants_count must be non-negative int`,
        errors,
      );
      if (rec.field_stats.participants_unit !== undefined) {
        assert(
          VALID_PARTICIPANTS_UNITS.has(rec.field_stats.participants_unit),
          `${prefix} field_stats.participants_unit must be "players" or "teams"`,
          errors,
        );
      }
      if (rec.field_stats.sections !== undefined) {
        assert(Array.isArray(rec.field_stats.sections), `${prefix} field_stats.sections must be array`, errors);
        if (Array.isArray(rec.field_stats.sections)) {
          for (const sec of rec.field_stats.sections) {
            assert(sec && typeof sec === 'object' && !Array.isArray(sec), `${prefix} field_stats.sections entry must be object`, errors);
            if (!sec || typeof sec !== 'object' || Array.isArray(sec)) continue;
            for (const sk of Object.keys(sec)) {
              assert(ALLOWED_FIELD_STATS_SECTION_KEYS.has(sk), `${prefix} disallowed key in field_stats.sections: "${sk}"`, errors);
            }
            assert(typeof sec.label === 'string' && sec.label.trim().length > 0, `${prefix} section label must be non-empty string`, errors);
            assert(
              typeof sec.participants_count === 'number' &&
                Number.isInteger(sec.participants_count) &&
                sec.participants_count >= 0,
              `${prefix} section participants_count must be non-negative int`,
              errors,
            );
            assert(isNullableString(sec.chess_results_url), `${prefix} section chess_results_url must be string|null`, errors);
            if (typeof sec.chess_results_url === 'string') {
              assert(
                !containsDriveUrl(sec.chess_results_url),
                `${prefix} section chess_results_url must never expose private Google Drive links`,
                errors,
              );
            }
            if (sec.top_finishers !== undefined) {
              validateTopFinishers(sec.top_finishers, `${prefix} field_stats.sections[].top_finishers`, errors);
            }
          }
        }
      }
      if (rec.field_stats.top_finishers !== undefined) {
        validateTopFinishers(rec.field_stats.top_finishers, `${prefix} field_stats.top_finishers`, errors);
      }
      if (rec.field_stats.birth_years !== undefined) {
        const by = rec.field_stats.birth_years;
        assert(
          by && typeof by === 'object' && !Array.isArray(by) && Object.keys(by).length > 0,
          `${prefix} field_stats.birth_years must be a non-empty object`,
          errors,
        );
        if (by && typeof by === 'object' && !Array.isArray(by)) {
          let sum = 0;
          for (const [yr, cnt] of Object.entries(by)) {
            assert(/^(19\d{2}|20[0-2]\d)$/.test(yr), `${prefix} invalid year key "${yr}" in field_stats.birth_years`, errors);
            assert(
              typeof cnt === 'number' && Number.isInteger(cnt) && cnt >= 1,
              `${prefix} field_stats.birth_years["${yr}"] must be positive int`,
              errors,
            );
            if (typeof cnt === 'number' && Number.isInteger(cnt)) sum += cnt;
          }
          assert(
            sum <= rec.field_stats.participants_count,
            `${prefix} field_stats.birth_years sum (${sum}) exceeds participants_count (${rec.field_stats.participants_count})`,
            errors,
          );
        }
      }
    }
  }

  if (rec.previous_edition !== null) {
    assert(
      typeof rec.previous_edition === 'object' && !Array.isArray(rec.previous_edition),
      `${prefix} previous_edition must be object|null`,
      errors,
    );
    if (rec.previous_edition && typeof rec.previous_edition === 'object') {
      for (const k of Object.keys(rec.previous_edition)) {
        assert(ALLOWED_PREVIOUS_EDITION_KEYS.has(k), `${prefix} disallowed key in previous_edition: "${k}"`, errors);
      }
      assert(
        typeof rec.previous_edition.year === 'number' &&
          Number.isInteger(rec.previous_edition.year) &&
          rec.previous_edition.year >= 2000 &&
          rec.previous_edition.year <= 2100,
        `${prefix} previous_edition.year must be valid year int`,
        errors,
      );
      assert(
        typeof rec.previous_edition.participants_count === 'number' &&
          Number.isInteger(rec.previous_edition.participants_count) &&
          rec.previous_edition.participants_count > 0,
        `${prefix} previous_edition.participants_count must be positive int`,
        errors,
      );
      if (rec.previous_edition.participants_unit !== undefined) {
        assert(
          VALID_PARTICIPANTS_UNITS.has(rec.previous_edition.participants_unit),
          `${prefix} previous_edition.participants_unit must be "players" or "teams"`,
          errors,
        );
      }
      const prevUrl = rec.previous_edition.chess_results_url;
      assert(isNullableString(prevUrl), `${prefix} previous_edition.chess_results_url must be string|null`, errors);
      if (typeof prevUrl === 'string') {
        assert(
          !containsDriveUrl(prevUrl),
          `${prefix} previous_edition.chess_results_url must never expose private Google Drive links`,
          errors,
        );
      }
    }
  }

  assert(typeof rec.created === 'string' && ISO_DATE_RE.test(rec.created), `${prefix} invalid created date`, errors);
  assert(typeof rec.updated === 'string' && ISO_DATE_RE.test(rec.updated), `${prefix} invalid updated date`, errors);

  return errors;
}

export function validateExtendedRecord(rec, contextLabel, opts = {}) {
  const errors = validateRecord(rec, contextLabel, { ...opts, isExtended: true });
  const prefix = `[${contextLabel}]`;

  if (!rec || typeof rec !== 'object' || Array.isArray(rec)) {
    return errors;
  }

  assert(rec.scope === 'extended', `${prefix} scope must be "extended"`, errors);
  assert(
    typeof rec.country === 'string' && VALID_EXTENDED_COUNTRIES.has(rec.country),
    `${prefix} country must be one of ${Array.from(VALID_EXTENDED_COUNTRIES).join(', ')}`,
    errors,
  );
  assert(rec.elo_rated === true, `${prefix} elo_rated must be true for extended records`, errors);
  assert(
    Array.isArray(rec.elo_types) &&
      rec.elo_types.length > 0 &&
      rec.elo_types.every((x) => VALID_EXTENDED_ELO_TYPES.has(x)),
    `${prefix} elo_types must be a non-empty subset of ${Array.from(VALID_EXTENDED_ELO_TYPES).join(', ')}`,
    errors,
  );

  const sourceUrl = typeof rec.source_url === 'string' ? rec.source_url.trim() : '';
  if (!sourceUrl) {
    errors.push(`${prefix} source_url must be a non-empty http(s) URL`);
  } else {
    assert(!containsDriveUrl(sourceUrl), `${prefix} source_url must never expose private Google Drive links`, errors);
    assert(isValidHttpUrl(sourceUrl), `${prefix} source_url must be a valid http:// or https:// URL`, errors);
  }

  if (
    typeof rec.date_start === 'string' &&
    ISO_DATE_RE.test(rec.date_start) &&
    typeof rec.date_end === 'string' &&
    ISO_DATE_RE.test(rec.date_end)
  ) {
    assert(rec.date_end >= rec.date_start, `${prefix} date_end (${rec.date_end}) must not precede date_start (${rec.date_start})`, errors);
  }

  if (typeof rec.lat === 'number' && Number.isFinite(rec.lat) && typeof rec.lng === 'number' && Number.isFinite(rec.lng)) {
    const distKm = haversineKm(ONATI_LAT, ONATI_LNG, rec.lat, rec.lng);
    assert(
      distKm <= EXTENDED_RADIUS_KM,
      `${prefix} coordinates exceed ${EXTENDED_RADIUS_KM} km straight-line radius from Oñati (${distKm.toFixed(1)} km)`,
      errors,
    );
  }

  return errors;
}

export function buildDatasets(opts = {}) {
  const {
    dataDir = DATA_DIR,
    extendedPath = EXTENDED_DATA_PATH,
    generatedDir = GENERATED_DIR,
    publicDir = PUBLIC_DIR,
    quiet = false,
  } = opts;

  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(generatedDir, { recursive: true });
  fs.mkdirSync(publicDir, { recursive: true });

  const files = fs
    .readdirSync(dataDir)
    .filter((f) => f.endsWith('.json'))
    .sort();

  const allErrors = [];
  const records = [];
  const localSlugs = new Set();

  for (const file of files) {
    const fullPath = path.join(dataDir, file);
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(fullPath, 'utf-8'));
    } catch (err) {
      allErrors.push(`[${file}] Invalid JSON: ${err.message}`);
      continue;
    }
    const errs = validateRecord(parsed, file, { publicDir });
    if (errs.length > 0) {
      allErrors.push(...errs);
    } else {
      normalizeRecordUrls(parsed);
      localSlugs.add(parsed.slug);
      records.push(parsed);
    }
  }

  const extendedRecords = [];
  const seenExtendedSlugs = new Set();
  if (fs.existsSync(extendedPath)) {
    const extLabel = path.basename(extendedPath);
    let parsedExtended;
    try {
      parsedExtended = JSON.parse(fs.readFileSync(extendedPath, 'utf-8'));
    } catch (err) {
      allErrors.push(`[${extLabel}] Invalid JSON: ${err.message}`);
      parsedExtended = null;
    }
    if (parsedExtended !== null) {
      if (!Array.isArray(parsedExtended)) {
        allErrors.push(`[${extLabel}] Root value must be a JSON array`);
      } else {
        for (let i = 0; i < parsedExtended.length; i += 1) {
          const item = parsedExtended[i];
          const itemLabel = `${extLabel}[${i}]`;
          const errs = validateExtendedRecord(item, itemLabel, { publicDir });
          if (errs.length > 0) {
            allErrors.push(...errs);
            continue;
          }
          if (seenExtendedSlugs.has(item.slug)) {
            allErrors.push(`[${itemLabel}] Duplicate extended slug: "${item.slug}"`);
            continue;
          }
          if (localSlugs.has(item.slug)) {
            allErrors.push(`[${itemLabel}] Extended slug collides with local tournament slug: "${item.slug}"`);
            continue;
          }
          seenExtendedSlugs.add(item.slug);
          normalizeRecordUrls(item);
          extendedRecords.push(item);
        }
      }
    }
  }

  if (allErrors.length > 0) {
    const err = new Error(
      `Schema validation failed (${allErrors.length} error(s)):\n${allErrors.map((e) => `  - ${e}`).join('\n')}`,
    );
    throw err;
  }

  records.sort((a, b) => a.date_start.localeCompare(b.date_start) || a.slug.localeCompare(b.slug));
  extendedRecords.sort((a, b) => a.date_start.localeCompare(b.date_start) || a.slug.localeCompare(b.slug));

  const payload = JSON.stringify(records, null, 2) + '\n';
  fs.writeFileSync(path.join(generatedDir, 'tournaments.json'), payload, 'utf-8');
  fs.writeFileSync(path.join(publicDir, 'tournaments.json'), payload, 'utf-8');

  const extendedPayload = JSON.stringify(extendedRecords);
  fs.writeFileSync(path.join(generatedDir, 'tournaments-extended.json'), extendedPayload, 'utf-8');
  fs.writeFileSync(path.join(publicDir, 'tournaments-extended.json'), extendedPayload, 'utf-8');

  if (!quiet) {
    console.log(
      `Validated ${records.length} tournament file(s) -> src/generated/tournaments.json; ${extendedRecords.length} extended record(s) -> public/tournaments-extended.json`,
    );
  }

  return { localCount: records.length, extendedCount: extendedRecords.length };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    buildDatasets();
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
