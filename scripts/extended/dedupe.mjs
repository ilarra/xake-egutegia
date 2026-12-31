/**
 * Cross-source merging, local-dataset deduplication, URL priority ranking,
 * and canonical extended-record serialization.
 */
import crypto from 'node:crypto';
import { EXTENDED_RADIUS_KM, ONATI_LAT, ONATI_LNG, haversineKm } from '../build-dataset.mjs';
import {
  extractAgeEligibility,
  extractSectionSignature,
  isValidIsoDate,
  jaccardSimilarity,
  normalizeText,
  tokenizeTitle,
} from './classify.mjs';

const VALID_ELO_ORDER = ['fide-standard', 'fide-rapid', 'fide-blitz'];
const VALID_TIME_CONTROLS = new Set(['classical', 'rapid', 'blitz']);
const MAX_SLUG_LENGTH = 100;
const CROSS_SOURCE_MAX_KM = 20;
const CROSS_SOURCE_MIN_JACCARD = 0.7;
const LOCAL_DEDUPE_MAX_DAYS = 1;
const LOCAL_DEDUPE_MAX_KM = 25;
const LOCAL_DEDUPE_MIN_JACCARD = 0.6;

const ELO_TO_TIME_CONTROL = {
  'fide-standard': 'classical',
  'fide-rapid': 'rapid',
  'fide-blitz': 'blitz',
};

const ELO_LABELS = {
  'fide-standard': 'FIDE Standard',
  'fide-rapid': 'FIDE Rapid',
  'fide-blitz': 'FIDE Blitz',
};

function isValidNonDriveHttpUrl(url) {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;
  if (trimmed.toLowerCase().includes('drive.google.com')) return false;
  try {
    const parsed = new URL(trimmed);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

function hostMatches(host, domain) {
  return host === domain || host.endsWith(`.${domain}`);
}

function sanitizeOptionalUrl(url) {
  if (!isValidNonDriveHttpUrl(url)) return null;
  return url.trim();
}

function normalizeFideId(val) {
  if (val === null || val === undefined) return null;
  const s = String(val).trim();
  return /^\d+$/.test(s) ? s : null;
}

function normalizeCountry(val) {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim().toUpperCase();
  return trimmed || null;
}

function isoToUtcDays(val) {
  if (!isValidIsoDate(val)) return null;
  const [y, m, d] = val.split('-').map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86400000);
}

function hasCoords(rec) {
  return (
    rec &&
    typeof rec.lat === 'number' &&
    Number.isFinite(rec.lat) &&
    typeof rec.lng === 'number' &&
    Number.isFinite(rec.lng)
  );
}

export function isWithinExtendedRadius(lat, lng) {
  if (typeof lat !== 'number' || !Number.isFinite(lat) || typeof lng !== 'number' || !Number.isFinite(lng)) {
    return false;
  }
  return haversineKm(ONATI_LAT, ONATI_LNG, lat, lng) <= EXTENDED_RADIUS_KM;
}

function slugify(str, maxLen = 56) {
  const s = normalizeText(str).replace(/\s+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  if (s.length <= maxLen) return s;
  return s.slice(0, maxLen).replace(/-+$/, '');
}

function mergeEloTypes(a, b) {
  const set = new Set();
  for (const list of [a, b]) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (VALID_ELO_ORDER.includes(item)) set.add(item);
    }
  }
  return VALID_ELO_ORDER.filter((t) => set.has(t));
}

function pickBestString(primary, secondary) {
  const p = typeof primary === 'string' && primary.trim() ? primary.trim() : null;
  const s = typeof secondary === 'string' && secondary.trim() ? secondary.trim() : null;
  return p ?? s;
}

function pickLatestPlausibleDateEnd(dateStart, endA, endB) {
  const startDays = isoToUtcDays(dateStart);
  const candidates = [endA, endB].filter((d) => {
    if (!isValidIsoDate(d) || d < dateStart) return false;
    if (startDays === null) return true;
    const endDays = isoToUtcDays(d);
    return endDays !== null && endDays - startDays <= 30;
  });
  if (candidates.length === 0) return dateStart;
  return candidates.sort().pop();
}

function mergeTwoCandidates(a, b) {
  const prioA = sourceUrlPriority(a.source_url);
  const prioB = sourceUrlPriority(b.source_url);
  const [winner, other] = prioB > prioA ? [b, a] : [a, b];

  const dateStart = pickBestString(winner.date_start, other.date_start);
  const playersA = Number.isInteger(a.players_count) && a.players_count > 0 ? a.players_count : null;
  const playersB = Number.isInteger(b.players_count) && b.players_count > 0 ? b.players_count : null;
  const playersCount =
    playersA !== null && playersB !== null ? Math.max(playersA, playersB) : (playersA ?? playersB);

  const titleA = typeof a.title === 'string' ? a.title.trim() : '';
  const titleB = typeof b.title === 'string' ? b.title.trim() : '';
  const mergedTitle =
    prioA === prioB
      ? titleB.length > titleA.length
        ? titleB
        : titleA
      : (prioB > prioA ? titleB : titleA) || titleA || titleB;

  const eloTypes = mergeEloTypes(a.elo_types, b.elo_types);
  const mergedTimeControl =
    eloTypes.length > 0
      ? ELO_TO_TIME_CONTROL[eloTypes[0]]
      : pickBestString(winner.time_control, other.time_control);

  return {
    ...other,
    ...winner,
    title: mergedTitle,
    date_start: dateStart,
    date_end: pickLatestPlausibleDateEnd(dateStart, a.date_end, b.date_end),
    town: pickBestString(winner.town, other.town),
    province: pickBestString(winner.province, other.province),
    country: normalizeCountry(winner.country) ?? normalizeCountry(other.country),
    lat: hasCoords(winner) ? winner.lat : hasCoords(other) ? other.lat : null,
    lng: hasCoords(winner) ? winner.lng : hasCoords(other) ? other.lng : null,
    fide_event_id: normalizeFideId(winner.fide_event_id) ?? normalizeFideId(other.fide_event_id),
    source_url: sanitizeOptionalUrl(winner.source_url) ?? sanitizeOptionalUrl(other.source_url),
    bases_url: sanitizeOptionalUrl(winner.bases_url) ?? sanitizeOptionalUrl(other.bases_url),
    chess_results_url:
      sanitizeOptionalUrl(winner.chess_results_url) ?? sanitizeOptionalUrl(other.chess_results_url),
    organizer: pickBestString(winner.organizer, other.organizer),
    location: pickBestString(winner.location, other.location),
    fee: pickBestString(winner.fee, other.fee),
    format: pickBestString(winner.format, other.format),
    time_control: mergedTimeControl,
    elo_rated: a.elo_rated === true || b.elo_rated === true,
    elo_types: eloTypes,
    elo_detail: pickBestString(winner.elo_detail, other.elo_detail),
    public_summary: pickBestString(winner.public_summary, other.public_summary),
    public_summary_eu: pickBestString(winner.public_summary_eu, other.public_summary_eu),
    edad_min: winner.edad_min ?? other.edad_min ?? null,
    edad_max: winner.edad_max ?? other.edad_max ?? null,
    players_count: playersCount,
    system: pickBestString(winner.system, other.system),
    capacity: winner.capacity ?? other.capacity ?? null,
  };
}

const GENERIC_PATHS = new Set([
  '',
  '/es',
  '/en',
  '/eu',
  '/fr',
  '/pt',
  '/torneos',
  '/ajedrez',
  '/calendario',
  '/index.html',
  '/index.php',
]);

const LOCAL_DISTINCTIVE_STOPWORDS = new Set([
  'torneo',
  'torneig',
  'open',
  'abierto',
  'obert',
  'aberto',
  'txapelketa',
  'ajedrez',
  'escacs',
  'xake',
  'chess',
  'internacional',
  'international',
  'ciudad',
  'memorial',
  'campeonato',
  'championnat',
  'festival',
  'rapid',
  'rapidas',
  'rapido',
  'blitz',
  '2025',
  '2026',
  '2027',
  '2028',
]);

function isGenericHomepageUrl(url) {
  if (!isValidNonDriveHttpUrl(url)) return true;
  try {
    const parsed = new URL(url.trim());
    const pathname = parsed.pathname.toLowerCase().replace(/\/+$/, '');
    const params = new URLSearchParams(parsed.search);
    for (const key of Array.from(params.keys())) {
      const lower = key.toLowerCase();
      if (lower === 'snode' || lower === 'lang') params.delete(key);
    }
    return GENERIC_PATHS.has(pathname) && params.toString() === '';
  } catch {
    return true;
  }
}

function collectCompareUrls(rec) {
  const urls = new Set();
  for (const field of ['source_url', 'chess_results_url', 'bases_url', 'registration_url', 'info64', 'info64_url']) {
    const raw = rec?.[field];
    if (typeof raw !== 'string' || isGenericHomepageUrl(raw)) continue;
    const norm = normalizeCompareUrl(raw);
    if (norm) urls.add(norm);
  }
  return urls;
}

export function sourceUrlPriority(url) {
  if (!isValidNonDriveHttpUrl(url)) return 0;
  let host;
  try {
    host = new URL(url.trim()).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return 0;
  }
  if (host === 'ratings.fide.com') return 1;
  if (hostMatches(host, 'info64.org')) return isGenericHomepageUrl(url) ? 2 : 6;
  if (hostMatches(host, 'torneosdeajedrez.org')) return 2;
  if (host === 'chess-results.com' || /^s\d+\.chess-results\.com$/.test(host)) return 4;
  if (hostMatches(host, 'echecs.asso.fr')) return 3;
  return isGenericHomepageUrl(url) ? 2 : 5;
}

export function normalizeCompareUrl(url) {
  if (typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;

  let host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  if (host === 'chess-results.com' || /^s\d+\.chess-results\.com$/.test(host)) {
    host = 'chess-results.com';
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (key.toLowerCase() === 'snode') parsed.searchParams.delete(key);
    }
  }
  parsed.searchParams.sort();
  const pathname = parsed.pathname.replace(/\/+$/, '');
  const search = parsed.searchParams.toString();
  return `${host}${pathname}${search ? `?${search}` : ''}`;
}

export function mergeCrossSource(candidates) {
  if (!Array.isArray(candidates) || candidates.length === 0) {
    return { records: [], mergedCount: 0 };
  }

  // Pass 1: exact non-empty fide_event_id merge.
  const byFideId = new Map();
  const pass1 = [];
  for (const cand of candidates) {
    const fideId = normalizeFideId(cand?.fide_event_id);
    if (fideId) {
      if (byFideId.has(fideId)) {
        const idx = byFideId.get(fideId);
        pass1[idx] = mergeTwoCandidates(pass1[idx], cand);
      } else {
        byFideId.set(fideId, pass1.length);
        pass1.push({ ...cand, fide_event_id: fideId });
      }
    } else {
      pass1.push({ ...cand, fide_event_id: null });
    }
  }

  // Pass 2: fuzzy cross-source merge preserving distinct rating/group sections.
  const merged = [];
  const meta = [];

  for (const cand of pass1) {
    const candTokens = tokenizeTitle(cand.title);
    const candSection = extractSectionSignature(cand.title);
    const candFideId = normalizeFideId(cand.fide_event_id);

    let matchIdx = -1;
    for (let i = 0; i < merged.length; i += 1) {
      const existing = merged[i];
      const existingMeta = meta[i];

      // Never fuzzy-merge two events that carry different official FIDE Event IDs.
      if (candFideId && existingMeta.fideId && candFideId !== existingMeta.fideId) continue;
      if (cand.date_start !== existing.date_start) continue;
      if (normalizeCountry(cand.country) !== normalizeCountry(existing.country)) continue;
      if (candSection !== existingMeta.section) continue;
      if (!hasCoords(cand) || !hasCoords(existing)) continue;
      if (haversineKm(cand.lat, cand.lng, existing.lat, existing.lng) > CROSS_SOURCE_MAX_KM) continue;
      if (jaccardSimilarity(candTokens, existingMeta.tokens) < CROSS_SOURCE_MIN_JACCARD) continue;

      matchIdx = i;
      break;
    }

    if (matchIdx >= 0) {
      const combined = mergeTwoCandidates(merged[matchIdx], cand);
      merged[matchIdx] = combined;
      meta[matchIdx] = {
        fideId: normalizeFideId(combined.fide_event_id),
        section: extractSectionSignature(combined.title),
        tokens: tokenizeTitle(combined.title),
      };
    } else {
      merged.push(cand);
      meta.push({
        fideId: candFideId,
        section: candSection,
        tokens: candTokens,
      });
    }
  }

  return { records: merged, mergedCount: candidates.length - merged.length };
}

export function dedupeAgainstLocal(extendedRecords, localRecords) {
  if (!Array.isArray(extendedRecords) || extendedRecords.length === 0) {
    return { records: [], droppedCount: 0 };
  }
  const locals = Array.isArray(localRecords) ? localRecords : [];
  const localUrlSet = new Set();
  const localMeta = [];

  for (const loc of locals) {
    for (const url of collectCompareUrls(loc)) {
      localUrlSet.add(url);
    }
    localMeta.push({
      startDays: isoToUtcDays(loc?.date_start),
      lat: loc?.lat,
      lng: loc?.lng,
      tokens: tokenizeTitle(loc?.title),
      section: extractSectionSignature(loc?.title),
    });
  }

  function countDistinctiveOverlap(a, b) {
    let overlap = 0;
    for (const tok of a) {
      if (tok.length >= 4 && !LOCAL_DISTINCTIVE_STOPWORDS.has(tok) && b.has(tok)) {
        overlap += 1;
      }
    }
    return overlap;
  }

  const kept = [];
  let droppedCount = 0;

  for (const ext of extendedRecords) {
    const extUrls = collectCompareUrls(ext);
    let matched = false;
    for (const url of extUrls) {
      if (localUrlSet.has(url)) {
        matched = true;
        break;
      }
    }

    if (!matched) {
      const extDays = isoToUtcDays(ext?.date_start);
      const extTokens = tokenizeTitle(ext?.title);
      const extSection = extractSectionSignature(ext?.title);
      if (extDays !== null && hasCoords(ext)) {
        for (const loc of localMeta) {
          if (loc.startDays === null) continue;
          const dayDiff = Math.abs(extDays - loc.startDays);
          if (dayDiff > LOCAL_DEDUPE_MAX_DAYS) continue;
          if (typeof loc.lat !== 'number' || typeof loc.lng !== 'number') continue;
          const distKm = haversineKm(ext.lat, ext.lng, loc.lat, loc.lng);
          if (distKm > LOCAL_DEDUPE_MAX_KM) continue;
          if (jaccardSimilarity(extTokens, loc.tokens) >= LOCAL_DEDUPE_MIN_JACCARD) {
            matched = true;
            break;
          }
          if (
            dayDiff === 0 &&
            distKm <= 10 &&
            extSection === loc.section &&
            countDistinctiveOverlap(extTokens, loc.tokens) >= 2
          ) {
            matched = true;
            break;
          }
        }
      }
    }

    if (matched) {
      droppedCount += 1;
    } else {
      kept.push(ext);
    }
  }

  return { records: kept, droppedCount };
}

export function toExtendedTournamentRecord(candidate, todayISO) {
  const title = typeof candidate.title === 'string' ? candidate.title.trim() : '';
  const dateStart = candidate.date_start;
  const dateEnd = isValidIsoDate(candidate.date_end) && candidate.date_end >= dateStart
    ? candidate.date_end
    : dateStart;
  const country = typeof candidate.country === 'string' ? candidate.country.trim().toUpperCase() : '';
  const town = typeof candidate.town === 'string' ? candidate.town.trim() : '';
  const province =
    typeof candidate.province === 'string' && candidate.province.trim()
      ? candidate.province.trim()
      : country;
  const fideEventId = normalizeFideId(candidate.fide_event_id);

  const safeSourceUrl =
    sanitizeOptionalUrl(candidate.source_url) ??
    (fideEventId ? `https://ratings.fide.com/tournament_information.phtml?event=${fideEventId}` : null);

  let idSuffix;
  if (fideEventId) {
    idSuffix = `fide-${fideEventId}`;
  } else {
    const cleanSource = candidate.source ? slugify(candidate.source, 12) : '';
    const cleanSourceId = candidate.source_id ? slugify(String(candidate.source_id), 20) : '';
    if (cleanSource && cleanSourceId) {
      idSuffix = `${cleanSource}-${cleanSourceId}`;
    } else {
      const hash = crypto
        .createHash('sha1')
        .update(`${dateStart}|${country}|${town}|${title}|${safeSourceUrl ?? ''}`)
        .digest('hex')
        .slice(0, 8);
      idSuffix = hash;
    }
  }

  const prefix = `${dateStart}-${country.toLowerCase()}-`;
  const suffix = `-${idSuffix}`;
  const availableTitleLen = Math.max(8, MAX_SLUG_LENGTH - prefix.length - suffix.length);
  const titleSlug = slugify(title, availableTitleLen) || 'open';
  const slug = `${prefix}${titleSlug}${suffix}`.replace(/-+/g, '-').replace(/^-|-$/g, '');

  const eloTypes = mergeEloTypes(candidate.elo_types, []);
  const timeControl = VALID_TIME_CONTROLS.has(candidate.time_control)
    ? candidate.time_control
    : (ELO_TO_TIME_CONTROL[eloTypes[0]] ?? null);
  const eloDetail =
    typeof candidate.elo_detail === 'string' && candidate.elo_detail.trim()
      ? candidate.elo_detail.trim()
      : eloTypes.map((t) => ELO_LABELS[t]).join(', ') || null;

  const eligibility = extractAgeEligibility({
    title,
    edadMin: candidate.edad_min ?? null,
    edadMax: candidate.edad_max ?? null,
    dateStart,
  });

  const playersCount =
    typeof candidate.players_count === 'number' &&
    Number.isInteger(candidate.players_count) &&
    candidate.players_count > 0
      ? candidate.players_count
      : null;

  const capacity =
    typeof candidate.capacity === 'number' && Number.isInteger(candidate.capacity) && candidate.capacity > 0
      ? candidate.capacity
      : null;

  return {
    slug,
    title,
    date_start: dateStart,
    date_end: dateEnd,
    time_start: null,
    time_end: null,
    reg_open: null,
    reg_deadline: null,
    location: pickBestString(candidate.location, null),
    town,
    province,
    lat: candidate.lat,
    lng: candidate.lng,
    scope: 'extended',
    country,
    fide_event_id: fideEventId,
    audience: eligibility.audience,
    categories_raw: eligibility.categories_raw,
    eligible_categories: eligibility.eligible_categories,
    min_birth_year: eligibility.min_birth_year,
    max_birth_year: eligibility.max_birth_year,
    age_data_complete: true,
    time_control: timeControl,
    format: pickBestString(candidate.format, null),
    elo_rated: true,
    elo_types: eloTypes,
    elo_detail: eloDetail,
    fee: pickBestString(candidate.fee, null),
    capacity,
    organizer: pickBestString(candidate.organizer, null),
    public_summary: pickBestString(candidate.public_summary, null),
    public_summary_eu: pickBestString(candidate.public_summary_eu, null),
    registration_info: null,
    registration_info_eu: null,
    source_url: safeSourceUrl,
    bases_url: sanitizeOptionalUrl(candidate.bases_url),
    chess_results_url: sanitizeOptionalUrl(candidate.chess_results_url),
    poster_path: null,
    field_stats: playersCount
      ? {
          participants_count: playersCount,
          participants_unit: 'players',
          checked_at: todayISO,
        }
      : null,
    previous_edition: null,
    created: todayISO,
    updated: todayISO,
  };
}
