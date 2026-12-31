#!/usr/bin/env node
/**
 * Syncs open, individual FIDE-rated tournaments within a 1,000 km straight-line
 * radius of Oñati from FEDA, FFE, and FIDE (13 federations -> 10 country codes),
 * with optional info64.org and torneosdeajedrez.org link enrichment.
 *
 * Usage:
 *   node scripts/sync-extended-fide.mjs [--dry-run] [--save-caches] [--skip-enrichment] [--skip-fide-list]
 */
import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  EXTENDED_RADIUS_KM,
  ONATI_LAT,
  ONATI_LNG,
  haversineKm,
  validateExtendedRecord,
} from './build-dataset.mjs';
import {
  classifyExtendedCandidate,
  extractSectionSignature,
  isValidIsoDate,
  jaccardSimilarity,
  mapTimeControl,
  normalizeText,
  tokenizeTitle,
} from './extended/classify.mjs';
import {
  dedupeAgainstLocal,
  mergeCrossSource,
  sourceUrlPriority,
  toExtendedTournamentRecord,
} from './extended/dedupe.mjs';
import { DEFAULT_NOMINATIM_UA, createGeocoder, isUsableCity } from './extended/geocode.mjs';
import {
  FIDE_FED_TO_COUNTRY,
  parseFedaHtml,
  parseFfeDetailHtml,
  parseFfeListHtml,
  parseFideDetailWithIdentity,
  parseFideListPayload,
  parseInfo64Payload,
  parseTorneosDeAjedrezHtml,
} from './extended/parsers.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const LOCAL_TOURNAMENTS_DIR = path.join(DATA_DIR, 'tournaments');
const EXTENDED_OUT_PATH = path.join(DATA_DIR, 'extended-fide.json');
const GEOCODE_CACHE_PATH = path.join(DATA_DIR, 'geocode-cache.json');
const FIDE_CACHE_PATH = path.join(DATA_DIR, 'fide-event-cache.json');
const FFE_CACHE_PATH = path.join(DATA_DIR, 'ffe-event-cache.json');

const USER_AGENT = DEFAULT_NOMINATIM_UA;
const REQUEST_TIMEOUT_MS = 10_000;
const DETAIL_CONCURRENCY = 4;
const DETAIL_DELAY_MS = 150;
const FIDE_DETAIL_CONCURRENCY = 1;
const FIDE_DETAIL_DELAY_MS = 500;
const FIDE_VERIFY_MAX_ATTEMPTS = 3;
const MAX_FFE_PAGES = 20;
const FFE_CACHE_TTL_DAYS = 14;
const FIDE_MISSING_TC_RETRY_DAYS = 7;
const CACHE_FLUSH_INTERVAL = 25;
const ENRICHMENT_CITY_MIN_JACCARD = 0.45;
const ENRICHMENT_NO_CITY_MIN_JACCARD = 0.65;
const LINK_CHECK_TIMEOUT_MS = 6_000;
const NOMINATIM_MAX_MISS_RATIO = 0.3;

const FEDA_MAP_URL = 'https://feda.org/feda/feda2k16/php/mapa.php';
const FFE_LIST_URL = 'https://www.echecs.asso.fr/ListeTournois.aspx?Action=ANNONCE';
const FFE_DETAIL_BASE = 'https://www.echecs.asso.fr/FicheTournoi.aspx?Ref=';
const FIDE_LIST_BASE = 'https://ratings.fide.com/a_tournaments.php?country=';
const FIDE_DETAIL_BASE = 'https://ratings.fide.com/tournament_information.phtml?event=';
const TORNEOS_DE_AJEDREZ_PAGES = [
  { country: 'ES', url: 'https://torneosdeajedrez.org/torneos/fide/pais-espana/' },
  { country: 'PT', url: 'https://torneosdeajedrez.org/torneos/fide/pais-portugal/' },
  { country: 'IT', url: 'https://torneosdeajedrez.org/torneos/fide/pais-italia/' },
  { country: 'CH', url: 'https://torneosdeajedrez.org/torneos/fide/pais-suiza/' },
];

const ALL_COUNTRY_CODES = ['ES', 'FR', 'PT', 'AD', 'MC', 'CH', 'IT', 'LU', 'BE', 'GB'];

function parseArgs(argv) {
  const args = new Set(argv);
  const known = new Set(['--dry-run', '--save-caches', '--skip-enrichment', '--skip-fide-list']);
  for (const a of args) {
    if (!known.has(a)) {
      throw new Error(
        `Unknown CLI flag: ${a}. Supported: --dry-run, --save-caches, --skip-enrichment, --skip-fide-list`,
      );
    }
  }
  return {
    dryRun: args.has('--dry-run'),
    saveCaches: args.has('--save-caches'),
    skipEnrichment: args.has('--skip-enrichment'),
    skipFideList: args.has('--skip-fide-list'),
  };
}

function getMadridTodayISO(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Madrid',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

function addOneYearISO(isoDate) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const nextYear = y + 1;
  const maxDay = new Date(Date.UTC(nextYear, m, 0)).getUTCDate();
  const clampedDay = Math.min(d, maxDay);
  return `${String(nextYear).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

function addDaysISO(isoDate, deltaDays) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function loadJsonObject(filePath) {
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function atomicWriteFile(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, content, 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function saveSortedJsonCache(filePath, obj) {
  const sorted = {};
  for (const key of Object.keys(obj).sort()) {
    sorted[key] = obj[key];
  }
  atomicWriteFile(filePath, `${JSON.stringify(sorted, null, 2)}\n`);
}

function incrementReason(map, reason) {
  const key = reason || 'unknown';
  map.set(key, (map.get(key) ?? 0) + 1);
}

function recordDrop(sampleList, cand, reason, maxSamples = 25) {
  if (sampleList.length >= maxSamples) return;
  sampleList.push({
    country: cand.country ?? '??',
    source: cand.source ?? '??',
    date_start: cand.date_start ?? '????-??-??',
    town: cand.town ?? '',
    title: cand.title ?? '',
    reason,
  });
}

function isCloudflareChallenge(body) {
  if (typeof body !== 'string' || body.length === 0) return false;
  const snippet = body.slice(0, 8000).toLowerCase();
  return (
    snippet.includes('__cf_chl_') ||
    snippet.includes('cf-browser-verification') ||
    snippet.includes('attention required! | cloudflare') ||
    (snippet.includes('just a moment...') && snippet.includes('cloudflare')) ||
    snippet.includes('enable javascript and cookies to continue')
  );
}

function isBlockedStatus(status) {
  return status === 403 || status === 429 || status >= 500;
}

async function sleep(ms) {
  if (ms > 0) await new Promise((r) => setTimeout(r, ms));
}

async function fetchText(url, opts = {}) {
  const { headers = {}, method = 'GET', body = undefined } = opts;
  const res = await fetch(url, {
    method,
    body,
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
      ...headers,
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    redirect: 'follow',
  });
  const text = await res.text();
  return { ok: res.ok, status: res.status, text, headers: res.headers, url: res.url };
}

function fetchHttps11Text(url, redirectsLeft = 3) {
  return new Promise((resolve, reject) => {
    const req = https.request(
      url,
      {
        method: 'GET',
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'application/json,text/plain,*/*',
          Connection: 'close',
        },
        timeout: REQUEST_TIMEOUT_MS,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        const location = res.headers.location;
        if (status >= 300 && status < 400 && location && redirectsLeft > 0) {
          res.resume();
          const nextUrl = new URL(location, url).href;
          fetchHttps11Text(nextUrl, redirectsLeft - 1).then(resolve, reject);
          return;
        }
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve({ ok: status >= 200 && status < 300, status, text });
        });
        res.on('error', reject);
      },
    );
    req.on('timeout', () => {
      req.destroy(new Error(`HTTPS HTTP/1.1 request timed out after ${REQUEST_TIMEOUT_MS}ms: ${url}`));
    });
    req.on('error', reject);
    req.end();
  });
}

async function mapWithConcurrency(items, concurrency, delayMs, worker) {
  const results = new Array(items.length);
  let nextIdx = 0;

  async function runWorker() {
    while (nextIdx < items.length) {
      const idx = nextIdx;
      nextIdx += 1;
      results[idx] = await worker(items[idx], idx);
      if (delayMs > 0 && nextIdx < items.length) {
        await sleep(delayMs);
      }
    }
  }

  const count = Math.min(Math.max(1, concurrency), items.length);
  const workers = Array.from({ length: count }, () => runWorker());
  await Promise.all(workers);
  return results;
}

function mergeCookies(cookieJar, headers) {
  const setCookies =
    typeof headers?.getSetCookie === 'function' ? headers.getSetCookie() : [];
  for (const raw of setCookies) {
    const first = raw.split(';', 1)[0]?.trim();
    if (!first) continue;
    const eqIdx = first.indexOf('=');
    if (eqIdx <= 0) continue;
    cookieJar.set(first.slice(0, eqIdx).trim(), first.slice(eqIdx + 1).trim());
  }
}

function serializeCookies(cookieJar) {
  return Array.from(cookieJar.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

function ageInDays(isoTimestamp, nowMs) {
  const ms = Date.parse(isoTimestamp ?? '');
  if (!Number.isFinite(ms)) return Number.POSITIVE_INFINITY;
  return (nowMs - ms) / 86_400_000;
}

function prefilterCandidate(cand, todayISO, maxDateISO) {
  const temp = {
    ...cand,
    elo_rated: true,
    elo_types:
      Array.isArray(cand.elo_types) && cand.elo_types.length > 0
        ? cand.elo_types
        : ['fide-standard'],
  };
  return classifyExtendedCandidate(temp, { todayISO, maxDateISO });
}

function extractFideTimeControlInfo(detail) {
  if (!detail) return { eloTypes: [], timeControl: null };
  const mapped = mapTimeControl(detail.timeControlRaw);
  if (!mapped.eloType) return { eloTypes: [], timeControl: null };
  return { eloTypes: [mapped.eloType], timeControl: mapped.timeControl };
}

function isNextPagerTarget(target) {
  return /next|suivant/i.test(target.eventTarget) || /next|suivant/i.test(target.eventArgument);
}

function isPageOneTarget(target) {
  return /^page\$1$/i.test(target.eventArgument) || target.eventArgument === '1';
}

async function fetchFedaCandidates(opts) {
  const { todayISO, maxDateISO, dropReasons, dropSamples } = opts;
  const res = await fetchText(FEDA_MAP_URL);
  if (!res.ok || isBlockedStatus(res.status) || isCloudflareChallenge(res.text)) {
    throw new Error(
      `Primary source FEDA failed/blocked (HTTP ${res.status}, cloudflare=${isCloudflareChallenge(res.text)}): ${FEDA_MAP_URL}`,
    );
  }
  const raw = parseFedaHtml(res.text);
  if (raw.length === 0) {
    throw new Error(`Primary source FEDA returned 0 parsed events (unexpected HTML change?)`);
  }

  const kept = [];
  for (const cand of raw) {
    if (!cand.elo_rated) {
      incrementReason(dropReasons, 'not_fide_rated');
      recordDrop(dropSamples, cand, 'not_fide_rated');
      continue;
    }
    const check = prefilterCandidate(cand, todayISO, maxDateISO);
    if (!check.keep) {
      incrementReason(dropReasons, check.reason);
      recordDrop(dropSamples, cand, check.reason);
      continue;
    }
    kept.push(cand);
  }
  return { rawCount: raw.length, prefiltered: kept };
}

async function fetchFfeCandidates(opts) {
  const { todayISO, maxDateISO, cache, shouldSaveCaches, dropReasons, dropSamples } = opts;
  const cookieJar = new Map();
  const res1 = await fetchText(FFE_LIST_URL);
  if (!res1.ok || isBlockedStatus(res1.status) || isCloudflareChallenge(res1.text) || !res1.text.trim()) {
    throw new Error(
      `Primary source FFE list failed/blocked/empty (HTTP ${res1.status}, len=${res1.text.length}, cloudflare=${isCloudflareChallenge(res1.text)}): ${FFE_LIST_URL}`,
    );
  }
  mergeCookies(cookieJar, res1.headers);

  let parsed = parseFfeListHtml(res1.text);
  const allRefs = [];
  const seenRefs = new Set();
  for (const ref of parsed.refs) {
    if (!seenRefs.has(ref)) {
      seenRefs.add(ref);
      allRefs.push(ref);
    }
  }

  const visitedTargets = new Set();
  let pagesFetched = 1;
  let lastViewState = parsed.formState.__VIEWSTATE ?? '';

  while (pagesFetched < MAX_FFE_PAGES) {
    let chosen = null;
    for (const target of parsed.nextPageTargets) {
      if (isPageOneTarget(target)) continue;
      if (isNextPagerTarget(target)) {
        chosen = target;
        break;
      }
      const key = `${target.eventTarget}|${target.eventArgument}`;
      if (!visitedTargets.has(key)) {
        chosen = target;
        break;
      }
    }
    if (!chosen) break;

    const isNext = isNextPagerTarget(chosen);
    const key = `${chosen.eventTarget}|${chosen.eventArgument}`;
    if (!isNext) visitedTargets.add(key);

    const form = new URLSearchParams();
    for (const [k, v] of Object.entries(parsed.formState)) {
      form.set(k, v);
    }
    form.set('__EVENTTARGET', chosen.eventTarget);
    form.set('__EVENTARGUMENT', chosen.eventArgument);

    const headers = {
      'Content-Type': 'application/x-www-form-urlencoded',
      Referer: FFE_LIST_URL,
    };
    const cookieHeader = serializeCookies(cookieJar);
    if (cookieHeader) headers.Cookie = cookieHeader;

    await sleep(DETAIL_DELAY_MS);
    const resN = await fetchText(FFE_LIST_URL, {
      method: 'POST',
      headers,
      body: form.toString(),
    });
    if (!resN.ok || isBlockedStatus(resN.status) || isCloudflareChallenge(resN.text)) {
      throw new Error(
        `Primary source FFE page ${pagesFetched + 1} failed/blocked (HTTP ${resN.status}, cloudflare=${isCloudflareChallenge(resN.text)})`,
      );
    }
    mergeCookies(cookieJar, resN.headers);
    pagesFetched += 1;

    const nextParsed = parseFfeListHtml(resN.text);
    const beforeCount = seenRefs.size;
    for (const ref of nextParsed.refs) {
      if (!seenRefs.has(ref)) {
        seenRefs.add(ref);
        allRefs.push(ref);
      }
    }
    const newViewState = nextParsed.formState.__VIEWSTATE ?? '';
    const addedCount = seenRefs.size - beforeCount;
    parsed = nextParsed;
    if (isNext && addedCount === 0 && newViewState === lastViewState) {
      break;
    }
    lastViewState = newViewState;
  }

  let cacheHits = 0;
  let fetched = 0;
  let errors = 0;
  let blockedErrors = 0;
  let cachedPastSkipped = 0;
  let dirtyCount = 0;
  const nowMs = Date.now();
  const detailResults = [];

  await mapWithConcurrency(allRefs, DETAIL_CONCURRENCY, DETAIL_DELAY_MS, async (ref) => {
    const cached = Object.hasOwn(cache, ref) ? cache[ref] : null;
    if (cached && typeof cached === 'object') {
      const end = cached.date_end ?? cached.date_start;
      if (isValidIsoDate(end) && end < todayISO) {
        cachedPastSkipped += 1;
        incrementReason(dropReasons, 'past');
        return;
      }
      if (ageInDays(cached.fetched_at, nowMs) < FFE_CACHE_TTL_DAYS) {
        cacheHits += 1;
        detailResults.push(cached);
        return;
      }
    }

    try {
      const res = await fetchText(`${FFE_DETAIL_BASE}${encodeURIComponent(ref)}`);
      if (!res.ok || isBlockedStatus(res.status) || isCloudflareChallenge(res.text)) {
        errors += 1;
        if (isBlockedStatus(res.status) || isCloudflareChallenge(res.text)) blockedErrors += 1;
        if (cached && typeof cached === 'object') detailResults.push(cached);
        return;
      }
      const detail = parseFfeDetailHtml(res.text, ref);
      if (!detail) {
        errors += 1;
        return;
      }
      const entry = { ...detail, fetched_at: new Date().toISOString() };
      cache[ref] = entry;
      fetched += 1;
      dirtyCount += 1;
      detailResults.push(entry);
      if (fetched % 50 === 0) {
        console.log(`[sync-extended]   FFE details progress: fetched=${fetched} hits=${cacheHits} errors=${errors} / ${allRefs.length}`);
      }
      if (shouldSaveCaches && dirtyCount % CACHE_FLUSH_INTERVAL === 0) {
        saveSortedJsonCache(FFE_CACHE_PATH, cache);
      }
    } catch {
      errors += 1;
      if (cached && typeof cached === 'object') detailResults.push(cached);
    }
  });

  if (allRefs.length > 0 && fetched === 0 && blockedErrors > 0) {
    throw new Error(`Primary source FFE details blocked on all new refs (${blockedErrors} blocked)`);
  }

  const kept = [];
  for (const cand of detailResults) {
    const check = classifyExtendedCandidate(cand, { todayISO, maxDateISO });
    if (!check.keep) {
      // Preserve FFE events whose elo_rated is true and that carry a fide_event_id so
      // FIDE detail time control can resolve missing cadence.
      if (check.reason === 'not_fide_rated' && cand.elo_rated === true && cand.fide_event_id) {
        const pre = prefilterCandidate(cand, todayISO, maxDateISO);
        if (pre.keep) {
          kept.push(cand);
          continue;
        }
      }
      incrementReason(dropReasons, check.reason);
      recordDrop(dropSamples, cand, check.reason);
      continue;
    }
    kept.push(cand);
  }

  return {
    pagesFetched,
    rawCount: allRefs.length,
    cacheHits,
    fetched,
    cachedPastSkipped,
    errors,
    prefiltered: kept,
  };
}

async function fetchFideListCandidates(opts) {
  const { todayISO, maxDateISO, dropReasons, dropSamples } = opts;
  const feds = Object.keys(FIDE_FED_TO_COUNTRY);
  const perFedStats = new Map();
  const prefiltered = [];
  let rawTotal = 0;

  for (const fed of feds) {
    const url = `${FIDE_LIST_BASE}${encodeURIComponent(fed)}`;
    const res = await fetchText(url, {
      headers: {
        'X-Requested-With': 'XMLHttpRequest',
        Accept: 'application/json,text/javascript,*/*;q=0.01',
      },
    });
    if (!res.ok || isBlockedStatus(res.status) || isCloudflareChallenge(res.text) || !res.text.trim()) {
      throw new Error(
        `Primary source FIDE failed/blocked/empty for ${fed} (HTTP ${res.status}, len=${res.text.length}, cloudflare=${isCloudflareChallenge(res.text)}): ${url}`,
      );
    }

    let payload;
    try {
      payload = JSON.parse(res.text);
    } catch (err) {
      throw new Error(`Primary source FIDE returned invalid JSON for ${fed}: ${err.message}`);
    }
    if (!Array.isArray(payload) && !Array.isArray(payload?.data) && !Array.isArray(payload?.aaData)) {
      throw new Error(`Primary source FIDE returned unexpected JSON shape for ${fed} (expected array payload)`);
    }

    const rows = parseFideListPayload(payload, fed);
    rawTotal += rows.length;
    let fedKept = 0;

    for (const cand of rows) {
      const check = prefilterCandidate(cand, todayISO, maxDateISO);
      if (!check.keep) {
        incrementReason(dropReasons, check.reason);
        recordDrop(dropSamples, cand, check.reason);
        continue;
      }
      if (!isUsableCity(cand.town)) {
        incrementReason(dropReasons, 'bad_city');
        recordDrop(dropSamples, cand, 'bad_city');
        continue;
      }
      prefiltered.push({ ...cand, _fed: fed });
      fedKept += 1;
    }

    perFedStats.set(fed, { raw: rows.length, prefiltered: fedKept });
    await sleep(DETAIL_DELAY_MS);
  }

  return { rawCount: rawTotal, prefiltered, perFedStats };
}

function fideDetailMatchesExpected(detail, expected, expectedId) {
  if (detail.eventCode && expectedId && detail.eventCode !== expectedId) return false;
  if (!expected) return true;
  if (!detail.startDate || detail.startDate !== expected.date_start) return false;
  if (expected.title) {
    if (!detail.eventName) return false;
    const expectedSig = extractSectionSignature(expected.title);
    const returnedSig = extractSectionSignature(detail.eventName);
    if (expectedSig && returnedSig && expectedSig !== returnedSig) return false;
    const normReturned = normalizeText(detail.eventName);
    const normExpected = normalizeText(expected.title);
    if (normReturned === normExpected) return true;
    if (normReturned.includes(normExpected) || normExpected.includes(normReturned)) {
      return expectedSig === returnedSig;
    }
    const score = jaccardSimilarity(tokenizeTitle(detail.eventName), tokenizeTitle(expected.title));
    return score >= 0.45 && expectedSig === returnedSig;
  }
  return true;
}

async function fetchFideDetailsForIds(expectedById, opts) {
  const { cache, shouldSaveCaches } = opts;
  const uniqueIds = Array.from(expectedById.keys()).filter((id) => /^\d+$/.test(id));
  let cacheHits = 0;
  let fetched = 0;
  let errors = 0;
  let mismatches = 0;
  let blockedErrors = 0;
  let dirtyCount = 0;
  const nowMs = Date.now();

  await mapWithConcurrency(uniqueIds, FIDE_DETAIL_CONCURRENCY, FIDE_DETAIL_DELAY_MS, async (id) => {
    const cached = Object.hasOwn(cache, id) ? cache[id] : null;
    if (cached && typeof cached === 'object' && cached.verified === true) {
      const hasValidTc = typeof cached.timeControlRaw === 'string' && cached.timeControlRaw.trim().length > 0;
      if (hasValidTc || ageInDays(cached.fetched_at, nowMs) < FIDE_MISSING_TC_RETRY_DAYS) {
        cacheHits += 1;
        return;
      }
    }

    const expected = expectedById.get(id);
    for (let attempt = 1; attempt <= FIDE_VERIFY_MAX_ATTEMPTS; attempt += 1) {
      try {
        // Omit Referer: ratings.fide.com served mismatched cached pages when Referer was set.
        const res = await fetchText(`${FIDE_DETAIL_BASE}${encodeURIComponent(id)}`);
        if (!res.ok || isBlockedStatus(res.status) || isCloudflareChallenge(res.text)) {
          if (attempt === FIDE_VERIFY_MAX_ATTEMPTS) {
            errors += 1;
            if (isBlockedStatus(res.status) || isCloudflareChallenge(res.text)) blockedErrors += 1;
          } else {
            await sleep(700 * attempt);
          }
          continue;
        }
        const detail = parseFideDetailWithIdentity(res.text);
        if (!fideDetailMatchesExpected(detail, expected, id)) {
          mismatches += 1;
          if (attempt < FIDE_VERIFY_MAX_ATTEMPTS) {
            await sleep(800 * attempt);
            continue;
          }
          errors += 1;
          return;
        }
        cache[id] = {
          timeControlRaw: detail.timeControlRaw,
          endDate: detail.endDate,
          playersCount: detail.playersCount,
          registeredDate: detail.registeredDate,
          verified: true,
          fetched_at: new Date().toISOString(),
        };
        fetched += 1;
        dirtyCount += 1;
        if (fetched % 50 === 0) {
          console.log(
            `[sync-extended]   FIDE details progress: fetched=${fetched} hits=${cacheHits} mismatches=${mismatches} errors=${errors} / ${uniqueIds.length}`,
          );
        }
        if (shouldSaveCaches && dirtyCount % CACHE_FLUSH_INTERVAL === 0) {
          saveSortedJsonCache(FIDE_CACHE_PATH, cache);
        }
        return;
      } catch {
        if (attempt === FIDE_VERIFY_MAX_ATTEMPTS) {
          errors += 1;
        } else {
          await sleep(700 * attempt);
        }
      }
    }
  });

  if (uniqueIds.length > 0 && fetched === 0 && blockedErrors > 0) {
    throw new Error(`Primary source FIDE details blocked on all new events (${blockedErrors} blocked)`);
  }

  return { totalIds: uniqueIds.length, cacheHits, fetched, mismatches, errors };
}

function normalizeEnrichmentTokens(title) {
  const out = new Set();
  for (const tok of tokenizeTitle(title)) {
    if (tok === 'rapido' || tok === 'rapida' || tok === 'rapidos' || tok === 'rapidas' || tok === 'rapide') {
      out.add('rapid');
    } else if (tok === 'abierto' || tok === 'obert' || tok === 'aberto') {
      out.add('open');
    } else {
      out.add(tok);
    }
  }
  return out;
}

function isInfo64Url(url) {
  if (typeof url !== 'string') return false;
  try {
    const h = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
    return h === 'info64.org' || h.endsWith('.info64.org');
  } catch {
    return false;
  }
}

function info64SlugSectionMismatch(url, title) {
  if (!isInfo64Url(url)) return false;
  try {
    const slug = new URL(url).pathname.replace(/^\/+/, '').replace(/-/g, ' ');
    const slugSig = extractSectionSignature(slug);
    const titleSig = extractSectionSignature(title);
    return Boolean(slugSig && titleSig && slugSig !== titleSig);
  } catch {
    return false;
  }
}

function attachEnrichmentLinks(candidates, entries, countryFilter, statsObj, label) {
  if (!Array.isArray(entries) || entries.length === 0) return;

  const byFideId = new Map();
  const byCountryDateCity = new Map();
  const byCountryDate = new Map();

  for (const cand of candidates) {
    if (countryFilter && cand.country !== countryFilter) continue;
    if (cand.fide_event_id && !byFideId.has(cand.fide_event_id)) {
      byFideId.set(cand.fide_event_id, cand);
    }
    if (!cand.date_start) continue;
    const item = {
      cand,
      tokens: normalizeEnrichmentTokens(cand.title),
      section: extractSectionSignature(cand.title),
      normTown: normalizeText(cand.town),
    };
    const dateKey = `${cand.country}|${cand.date_start}`;
    if (!byCountryDate.has(dateKey)) byCountryDate.set(dateKey, []);
    byCountryDate.get(dateKey).push(item);

    if (item.normTown) {
      const cityKey = `${cand.country}|${cand.date_start}|${item.normTown}`;
      if (!byCountryDateCity.has(cityKey)) byCountryDateCity.set(cityKey, []);
      byCountryDateCity.get(cityKey).push(item);
    }
  }

  for (const ev of entries) {
    if (!ev.dateStart) continue;
    const normCity = normalizeText(ev.city);
    const normLoc = normalizeText(ev.rawLocation || ev.city);
    const evTokens = normalizeEnrichmentTokens(ev.title);
    const evSection = extractSectionSignature(ev.title);
    const countries = countryFilter ? [countryFilter] : ['ES'];

    let bestMatch = null;

    // Pass 1: direct FIDE Event ID match embedded in info64 title.
    if (ev.fideEventId && byFideId.has(ev.fideEventId)) {
      const direct = byFideId.get(ev.fideEventId);
      if (!countryFilter || direct.country === countryFilter) {
        bestMatch = direct;
      }
    }

    // Pass 2: exact (country, date_start, cleanTown) + section signature + Jaccard >= 0.45.
    if (!bestMatch && normCity) {
      let bestScore = 0;
      for (const cc of countries) {
        const bucket = byCountryDateCity.get(`${cc}|${ev.dateStart}|${normCity}`);
        if (!bucket) continue;
        for (const item of bucket) {
          if (evSection !== item.section) continue;
          const score = jaccardSimilarity(evTokens, item.tokens);
          if (score >= ENRICHMENT_CITY_MIN_JACCARD && score > bestScore) {
            bestScore = score;
            bestMatch = item.cand;
          }
        }
      }
    }

    // Pass 3: venue-in-parens fallback on same (country, date_start) + matching section.
    if (!bestMatch) {
      let bestScore = 0;
      for (const cc of countries) {
        const bucket = byCountryDate.get(`${cc}|${ev.dateStart}`);
        if (!bucket) continue;
        for (const item of bucket) {
          if (evSection !== item.section) continue;
          const score = jaccardSimilarity(evTokens, item.tokens);
          const locMentionsTown = Boolean(
            item.normTown && item.normTown.length >= 3 && normLoc && normLoc.includes(item.normTown),
          );
          const passes =
            (locMentionsTown && score >= ENRICHMENT_CITY_MIN_JACCARD) ||
            score >= ENRICHMENT_NO_CITY_MIN_JACCARD;
          if (passes && score > bestScore) {
            bestScore = score;
            bestMatch = item.cand;
          }
        }
      }
    }

    if (!bestMatch) continue;

    let changed = false;
    if (ev.url) {
      const evPrio = sourceUrlPriority(ev.url);
      const curPrio = sourceUrlPriority(bestMatch.source_url);
      const fixesBadInfo64Slug =
        isInfo64Url(ev.url) &&
        info64SlugSectionMismatch(bestMatch.source_url, bestMatch.title) &&
        !info64SlugSectionMismatch(ev.url, bestMatch.title);
      if (evPrio > curPrio || fixesBadInfo64Slug) {
        bestMatch.source_url = ev.url;
        changed = true;
      }
    }
    if (ev.chessResultsUrl) {
      if (!bestMatch.chess_results_url) {
        bestMatch.chess_results_url = ev.chessResultsUrl;
        changed = true;
      }
      if (sourceUrlPriority(ev.chessResultsUrl) > sourceUrlPriority(bestMatch.source_url)) {
        bestMatch.source_url = ev.chessResultsUrl;
        changed = true;
      }
    }
    if (changed) statsObj[label] += 1;
  }
}

function isAggregatorHost(url) {
  if (typeof url !== 'string') return true;
  try {
    const h = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
    return (
      h === 'info64.org' ||
      h.endsWith('.info64.org') ||
      h === 'chess-results.com' ||
      /^s\d+\.chess-results\.com$/.test(h) ||
      h === 'echecs.asso.fr' ||
      h.endsWith('.echecs.asso.fr') ||
      h === 'ratings.fide.com'
    );
  } catch {
    return true;
  }
}

async function dropDeadExternalSourceUrls(candidates) {
  const uniqueUrls = Array.from(
    new Set(
      candidates
        .map((c) => c.source_url)
        .filter((u) => typeof u === 'string' && u.trim() && !isAggregatorHost(u)),
    ),
  );
  const deadUrls = new Set();
  await mapWithConcurrency(uniqueUrls, DETAIL_CONCURRENCY, DETAIL_DELAY_MS, async (url) => {
    try {
      const res = await fetch(url, {
        method: 'GET',
        redirect: 'follow',
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
        },
        signal: AbortSignal.timeout(LINK_CHECK_TIMEOUT_MS),
      });
      res.body?.cancel?.().catch(() => {});
      // Keep 403 (e.g. chessmanager.com) because real browsers usually load them.
      if (res.status === 404 || res.status === 410 || res.status >= 500) {
        deadUrls.add(url);
      }
    } catch {
      deadUrls.add(url);
    }
  });

  if (deadUrls.size === 0) {
    return { checked: uniqueUrls.length, dropped: 0, urls: [] };
  }

  let dropped = 0;
  for (const cand of candidates) {
    if (cand.source_url && deadUrls.has(cand.source_url)) {
      dropped += 1;
      if (cand.chess_results_url) {
        cand.source_url = cand.chess_results_url;
      } else if (cand.source === 'ffe' && cand.source_id) {
        cand.source_url = `${FFE_DETAIL_BASE}${encodeURIComponent(cand.source_id)}`;
      } else if (cand.fide_event_id) {
        cand.source_url = `${FIDE_DETAIL_BASE}${cand.fide_event_id}`;
      } else {
        cand.source_url = null;
      }
    }
  }
  return { checked: uniqueUrls.length, dropped, urls: Array.from(deadUrls).sort() };
}

async function runEnrichment(candidates, todayISO, maxDateISO) {
  const stats = { info64Fetched: 0, info64Matched: 0, torneosFetched: 0, torneosMatched: 0, warnings: [] };

  // info64.org over HTTP/1.1 via node:https (info64 resets HTTP/2).
  // Look back 14 days so ongoing multi-day tournaments resolve their R.1 start date.
  try {
    const info64Start = addDaysISO(todayISO, -14);
    const info64Url = `https://info64.org/events.json?start=${encodeURIComponent(info64Start)}&end=${encodeURIComponent(maxDateISO)}`;
    const res = await fetchHttps11Text(info64Url);
    if (!res.ok) {
      stats.warnings.push(`info64.org returned HTTP ${res.status}`);
    } else {
      const parsed = JSON.parse(res.text);
      const events = parseInfo64Payload(parsed);
      stats.info64Fetched = events.length;
      attachEnrichmentLinks(candidates, events, 'ES', stats, 'info64Matched');
    }
  } catch (err) {
    stats.warnings.push(`info64.org enrichment failed: ${err.message}`);
  }

  // torneosdeajedrez.org best-effort enrichment.
  for (const page of TORNEOS_DE_AJEDREZ_PAGES) {
    try {
      const res = await fetchText(page.url);
      if (!res.ok) {
        stats.warnings.push(`torneosdeajedrez (${page.country}) returned HTTP ${res.status}`);
        continue;
      }
      const events = parseTorneosDeAjedrezHtml(res.text, page.url);
      stats.torneosFetched += events.length;
      attachEnrichmentLinks(candidates, events, page.country, stats, 'torneosMatched');
      await sleep(DETAIL_DELAY_MS);
    } catch (err) {
      stats.warnings.push(`torneosdeajedrez (${page.country}) failed: ${err.message}`);
    }
  }

  return stats;
}

function loadLocalTournaments() {
  const records = [];
  if (!fs.existsSync(LOCAL_TOURNAMENTS_DIR)) return records;
  const files = fs
    .readdirSync(LOCAL_TOURNAMENTS_DIR)
    .filter((f) => f.endsWith('.json'))
    .sort();
  for (const file of files) {
    const full = path.join(LOCAL_TOURNAMENTS_DIR, file);
    const parsed = JSON.parse(fs.readFileSync(full, 'utf8'));
    records.push(parsed);
  }
  return records;
}

function applyFideDetail(cand, detail) {
  if (!detail || typeof detail !== 'object') return;
  const tcInfo = extractFideTimeControlInfo(detail);
  if ((!Array.isArray(cand.elo_types) || cand.elo_types.length === 0) && tcInfo.eloTypes.length > 0) {
    cand.elo_types = tcInfo.eloTypes;
    cand.time_control = tcInfo.timeControl;
    cand.elo_rated = true;
  } else if (cand.source === 'fide' && tcInfo.eloTypes.length > 0) {
    cand.elo_types = tcInfo.eloTypes;
    cand.time_control = tcInfo.timeControl;
  }
  if (!cand.format && typeof detail.timeControlRaw === 'string' && detail.timeControlRaw.trim()) {
    cand.format = detail.timeControlRaw.trim();
  }
  if (
    isValidIsoDate(detail.endDate) &&
    isValidIsoDate(cand.date_start) &&
    detail.endDate >= cand.date_start
  ) {
    cand.date_end = detail.endDate;
  }
  if (Number.isInteger(detail.playersCount) && detail.playersCount > 0) {
    cand.players_count = detail.playersCount;
  }
}

async function main() {
  const { dryRun, saveCaches, skipEnrichment, skipFideList } = parseArgs(process.argv.slice(2));
  const shouldSaveCaches = !dryRun || saveCaches;
  const todayISO = getMadridTodayISO();
  const maxDateISO = addOneYearISO(todayISO);

  console.log(
    `[sync-extended] today=${todayISO} windowEnd=${maxDateISO} dryRun=${dryRun} saveCaches=${shouldSaveCaches} skipEnrichment=${skipEnrichment} skipFideList=${skipFideList}`,
  );

  const fideCache = loadJsonObject(FIDE_CACHE_PATH);
  const ffeCache = loadJsonObject(FFE_CACHE_PATH);
  const geocoder = createGeocoder({ cachePath: GEOCODE_CACHE_PATH, userAgent: USER_AGENT });

  const dropReasons = new Map();
  const dropSamples = [];

  // 1. FEDA (Spain)
  const feda = await fetchFedaCandidates({ todayISO, maxDateISO, dropReasons, dropSamples });
  console.log(`[sync-extended] FEDA: raw=${feda.rawCount} prefiltered=${feda.prefiltered.length}`);

  // 2. FFE (France)
  const ffe = await fetchFfeCandidates({
    todayISO,
    maxDateISO,
    cache: ffeCache,
    shouldSaveCaches,
    dropReasons,
    dropSamples,
  });
  if (shouldSaveCaches) saveSortedJsonCache(FFE_CACHE_PATH, ffeCache);
  console.log(
    `[sync-extended] FFE: pages=${ffe.pagesFetched} refs=${ffe.rawCount} cacheHits=${ffe.cacheHits} fetched=${ffe.fetched} cachedPastSkipped=${ffe.cachedPastSkipped} errors=${ffe.errors} prefiltered=${ffe.prefiltered.length}`,
  );

  // 3. FIDE list (13 federations -> 10 country codes), pre-filtered before geocoding & detail fetches
  let fideList;
  if (skipFideList) {
    fideList = { rawCount: 0, prefiltered: [], perFedStats: new Map() };
    console.log('[sync-extended] FIDE list: skipped (--skip-fide-list)');
  } else {
    fideList = await fetchFideListCandidates({ todayISO, maxDateISO, dropReasons, dropSamples });
    const fedSummary = Array.from(fideList.perFedStats.entries())
      .map(([fed, st]) => `${fed}:${st.prefiltered}/${st.raw}`)
      .join(' ');
    console.log(
      `[sync-extended] FIDE list: raw=${fideList.rawCount} prefiltered=${fideList.prefiltered.length} (${fedSummary})`,
    );
  }

  // 4. Geocode unique (country, city) pairs across all pre-filtered candidates BEFORE fetching
  // FIDE details so events > 1,000 km away never trigger unnecessary FIDE detail requests.
  const preGeoCandidates = [...feda.prefiltered, ...ffe.prefiltered, ...fideList.prefiltered];
  const uniqueCityKeys = new Map();
  for (const cand of preGeoCandidates) {
    if (!isUsableCity(cand.town)) continue;
    const key = `${cand.country}|${normalizeText(cand.town)}`;
    if (!uniqueCityKeys.has(key)) {
      uniqueCityKeys.set(key, {
        country: cand.country,
        city: cand.town,
        province: cand.province ?? null,
        fed: cand._fed ?? null,
      });
    }
  }

  const coordsByCityKey = new Map();
  const missCities = [];
  let geocodeAttemptedUnique = 0;
  let lastSavedTotal = 0;

  for (const [key, info] of uniqueCityKeys.entries()) {
    geocodeAttemptedUnique += 1;
    const coords = await geocoder.resolve(info.country, info.city, info.province);
    if (coords) {
      coordsByCityKey.set(key, coords);
    } else {
      missCities.push({ country: info.country, fed: info.fed, city: info.city });
    }
    const st = geocoder.stats();
    const totalMutations = st.fetched + st.misses;
    if (geocodeAttemptedUnique % 50 === 0) {
      console.log(
        `[sync-extended]   Geocode progress: ${geocodeAttemptedUnique}/${uniqueCityKeys.size} (hits=${st.hits} fetched=${st.fetched} misses=${st.misses})`,
      );
    }
    if (shouldSaveCaches && totalMutations - lastSavedTotal >= CACHE_FLUSH_INTERVAL) {
      geocoder.save();
      lastSavedTotal = totalMutations;
    }
  }
  if (shouldSaveCaches) geocoder.save();

  const geoStats = geocoder.stats();
  const validCityAttempts = geoStats.hits + geoStats.fetched + geoStats.misses;
  const missRatio = validCityAttempts > 0 ? geoStats.misses / validCityAttempts : 0;

  if (geocodeAttemptedUnique >= 10 && missRatio > NOMINATIM_MAX_MISS_RATIO) {
    console.error(
      `[sync-extended] ABORT: Nominatim miss rate ${(missRatio * 100).toFixed(1)}% (${geoStats.misses}/${validCityAttempts}) exceeds ${(NOMINATIM_MAX_MISS_RATIO * 100).toFixed(0)}% threshold.`,
    );
    console.error('Sample misses:', missCities.slice(0, 15));
    process.exit(1);
  }

  const inRangeCandidates = [];
  let radiusDropped = 0;
  let geocodeDropped = 0;
  for (const cand of preGeoCandidates) {
    if (!isUsableCity(cand.town)) {
      geocodeDropped += 1;
      incrementReason(dropReasons, 'geocode_bad_city');
      recordDrop(dropSamples, cand, 'geocode_bad_city');
      continue;
    }
    const key = `${cand.country}|${normalizeText(cand.town)}`;
    const coords = coordsByCityKey.get(key);
    if (!coords) {
      geocodeDropped += 1;
      incrementReason(dropReasons, 'geocode_miss');
      recordDrop(dropSamples, cand, 'geocode_miss');
      continue;
    }
    const distKm = haversineKm(ONATI_LAT, ONATI_LNG, coords.lat, coords.lng);
    if (distKm > EXTENDED_RADIUS_KM) {
      radiusDropped += 1;
      incrementReason(dropReasons, 'beyond_1000km');
      continue;
    }
    inRangeCandidates.push({ ...cand, lat: coords.lat, lng: coords.lng });
  }
  console.log(
    `[sync-extended] Geocode+Radius: uniqueCities=${uniqueCityKeys.size} hits=${geoStats.hits} fetched=${geoStats.fetched} misses=${geoStats.misses} (${(missRatio * 100).toFixed(1)}%) | geocodeDropped=${geocodeDropped} radiusDropped=${radiusDropped} inRange=${inRangeCandidates.length}`,
  );

  // Collect FIDE IDs needing verified detail metadata ONLY for in-range candidates
  const fideExpectedById = new Map();
  for (const cand of inRangeCandidates) {
    if (!cand.fide_event_id) continue;
    if (cand.source === 'fide' || !Array.isArray(cand.elo_types) || cand.elo_types.length === 0) {
      if (!fideExpectedById.has(cand.fide_event_id)) {
        fideExpectedById.set(cand.fide_event_id, {
          title: cand.title,
          date_start: cand.date_start,
        });
      }
    }
  }

  const fideDetailStats = await fetchFideDetailsForIds(fideExpectedById, {
    cache: fideCache,
    shouldSaveCaches,
  });
  if (shouldSaveCaches) saveSortedJsonCache(FIDE_CACHE_PATH, fideCache);
  console.log(
    `[sync-extended] FIDE details: unique=${fideDetailStats.totalIds} cacheHits=${fideDetailStats.cacheHits} fetched=${fideDetailStats.fetched} mismatches=${fideDetailStats.mismatches} errors=${fideDetailStats.errors}`,
  );

  // Apply verified FIDE detail metadata to in-range candidates
  for (const cand of inRangeCandidates) {
    if (
      cand.fide_event_id &&
      Object.hasOwn(fideCache, cand.fide_event_id) &&
      fideCache[cand.fide_event_id]?.verified === true
    ) {
      applyFideDetail(cand, fideCache[cand.fide_event_id]);
    }
  }

  // Final classification pass (real elo_types + real date_end)
  const withinRadius = [];
  for (const cand of inRangeCandidates) {
    const check = classifyExtendedCandidate(cand, { todayISO, maxDateISO });
    if (!check.keep) {
      incrementReason(dropReasons, check.reason);
      recordDrop(dropSamples, cand, check.reason);
      continue;
    }
    withinRadius.push(cand);
  }

  // 5. Optional enrichment pass
  let enrichmentStats = {
    info64Fetched: 0,
    info64Matched: 0,
    torneosFetched: 0,
    torneosMatched: 0,
    warnings: [],
  };
  if (!skipEnrichment) {
    enrichmentStats = await runEnrichment(withinRadius, todayISO, maxDateISO);
  }

  // 5b. Polite health check for non-aggregator official URLs (drop 404/410/5xx/network dead links)
  const linkCheckStats = await dropDeadExternalSourceUrls(withinRadius);
  if (linkCheckStats.dropped > 0) {
    console.log(
      `[sync-extended] Link check: checked=${linkCheckStats.checked} droppedDead=${linkCheckStats.dropped} (${linkCheckStats.urls.join(', ')})`,
    );
  }

  // 6. FEDA FIDE fallback URL when web is missing and fide_event_id is present
  for (const cand of withinRadius) {
    if (cand.source === 'feda' && !cand.source_url && cand.fide_event_id) {
      cand.source_url = `${FIDE_DETAIL_BASE}${cand.fide_event_id}`;
    }
  }

  // 7. Cross-source merge, local dedupe, canonicalize & strict validation
  const { records: merged, mergedCount } = mergeCrossSource(withinRadius);
  const localRecords = loadLocalTournaments();
  const { records: deduped, droppedCount: localDropped } = dedupeAgainstLocal(merged, localRecords);

  const canonical = deduped.map((cand) => toExtendedTournamentRecord(cand, todayISO));
  canonical.sort((a, b) => a.date_start.localeCompare(b.date_start) || a.slug.localeCompare(b.slug));

  const localSlugs = new Set(localRecords.map((r) => r.slug));
  const seenSlugs = new Set();
  const validationErrors = [];
  for (let i = 0; i < canonical.length; i += 1) {
    const rec = canonical[i];
    const label = `extended[${i}:${rec.slug}]`;
    const errs = validateExtendedRecord(rec, label);
    if (errs.length > 0) validationErrors.push(...errs);
    if (seenSlugs.has(rec.slug)) {
      validationErrors.push(`[${label}] Duplicate extended slug: ${rec.slug}`);
    }
    if (localSlugs.has(rec.slug)) {
      validationErrors.push(`[${label}] Extended slug collides with local slug: ${rec.slug}`);
    }
    seenSlugs.add(rec.slug);
  }

  if (validationErrors.length > 0) {
    console.error(`[sync-extended] Validation failed (${validationErrors.length} errors); refusing to write output:`);
    for (const err of validationErrors.slice(0, 40)) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  // 8. Write dataset (skipped in --dry-run)
  if (!dryRun) {
    atomicWriteFile(EXTENDED_OUT_PATH, `${JSON.stringify(canonical, null, 2)}\n`);
  }

  // 9. Structured summary output
  const byCountry = new Map(ALL_COUNTRY_CODES.map((cc) => [cc, 0]));
  for (const rec of canonical) {
    byCountry.set(rec.country, (byCountry.get(rec.country) ?? 0) + 1);
  }
  const byElo = new Map();
  for (const rec of canonical) {
    for (const et of rec.elo_types) {
      byElo.set(et, (byElo.get(et) ?? 0) + 1);
    }
  }
  const channelIslandMisses = missCities.filter((m) => m.fed === 'JCI' || m.fed === 'GCI');

  console.log('\n=== Extended FIDE Sync Summary ===');
  console.log(`Mode: ${dryRun ? 'DRY RUN (dataset not written)' : 'WRITE'} | Caches saved: ${shouldSaveCaches}`);
  console.log(`Date window: ${todayISO} .. ${maxDateISO}`);
  console.log(`Sources:`);
  console.log(`  FEDA: raw=${feda.rawCount}, prefiltered=${feda.prefiltered.length}`);
  console.log(
    `  FFE:  pages=${ffe.pagesFetched}, refs=${ffe.rawCount}, cacheHits=${ffe.cacheHits}, fetched=${ffe.fetched}, pastSkipped=${ffe.cachedPastSkipped}, errors=${ffe.errors}, prefiltered=${ffe.prefiltered.length}`,
  );
  console.log(`  FIDE: raw=${fideList.rawCount}, prefiltered=${fideList.prefiltered.length}, detailUnique=${fideDetailStats.totalIds}, cacheHits=${fideDetailStats.cacheHits}, fetched=${fideDetailStats.fetched}, mismatches=${fideDetailStats.mismatches}, errors=${fideDetailStats.errors}`);
  console.log(
    `Enrichment: info64=${enrichmentStats.info64Matched}/${enrichmentStats.info64Fetched} matched, torneosdeajedrez=${enrichmentStats.torneosMatched}/${enrichmentStats.torneosFetched} matched, linkCheck=${linkCheckStats.dropped}/${linkCheckStats.checked} dead dropped`,
  );
  for (const w of enrichmentStats.warnings) {
    console.log(`  WARNING: ${w}`);
  }
  console.log(
    `Geocode: uniqueCities=${uniqueCityKeys.size}, hits=${geoStats.hits}, fetched=${geoStats.fetched}, misses=${geoStats.misses}, skippedBadCity=${geoStats.skippedBadCity}, missRate=${(missRatio * 100).toFixed(1)}%`,
  );
  if (channelIslandMisses.length > 0) {
    console.log(`  JCI/GCI misses (countrycodes=gb): ${channelIslandMisses.map((m) => `${m.fed}:${m.city}`).join(', ')}`);
  }
  console.log(`Pipeline: preGeo=${preGeoCandidates.length} -> geocodeDropped=${geocodeDropped}, radiusDropped=${radiusDropped} -> inRange=${inRangeCandidates.length} -> afterFinalClassify=${withinRadius.length} -> crossSourceMerged=${mergedCount} -> localDeduped=${localDropped} (vs ${localRecords.length} local) -> finalKept=${canonical.length}`);

  console.log('\nKept by country:');
  for (const [cc, count] of byCountry.entries()) {
    console.log(`  ${cc}: ${count}`);
  }

  console.log('\nKept by FIDE time control:');
  for (const [et, count] of Array.from(byElo.entries()).sort()) {
    console.log(`  ${et}: ${count}`);
  }

  console.log('\nFiltered-out counts by reason:');
  for (const [reason, count] of Array.from(dropReasons.entries()).sort((a, b) => b[1] - a[1])) {
    console.log(`  ${reason}: ${count}`);
  }

  if (missCities.length > 0) {
    console.log(`\nSample geocode misses (${Math.min(15, missCities.length)} of ${missCities.length}):`);
    for (const m of missCities.slice(0, 15)) {
      console.log(`  [${m.country}${m.fed ? `/${m.fed}` : ''}] ${m.city}`);
    }
  }

  if (dryRun) {
    const keptSamples = [];
    const seenCountrySample = new Map();
    for (const rec of canonical) {
      const c = seenCountrySample.get(rec.country) ?? 0;
      if (c < 3 && keptSamples.length < 30) {
        keptSamples.push(rec);
        seenCountrySample.set(rec.country, c + 1);
      }
    }
    console.log(`\nSample kept titles (${keptSamples.length} across countries):`);
    for (const rec of keptSamples) {
      const dist = haversineKm(ONATI_LAT, ONATI_LNG, rec.lat, rec.lng).toFixed(0);
      console.log(
        `  [${rec.country} ${dist}km] ${rec.date_start}..${rec.date_end} | ${rec.town} | ${rec.elo_types.join(',')} | ${rec.title} | ${rec.source_url}`,
      );
    }

    console.log(`\nSample dropped titles (${Math.min(25, dropSamples.length)}):`);
    for (const s of dropSamples.slice(0, 25)) {
      console.log(`  [${s.reason}] [${s.country}/${s.source}] ${s.date_start} | ${s.town} | ${s.title}`);
    }
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((err) => {
    console.error(`[sync-extended] FATAL: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
