/**
 * Persistent OpenStreetMap Nominatim geocoding cache with strict rate limiting,
 * negative-miss TTL, placeholder city rejection, and transient-error safety.
 */
import fs from 'node:fs';
import path from 'node:path';
import { normalizeText } from './classify.mjs';

export const DEFAULT_NOMINATIM_UA = 'xake.app tournament sync (mailto:xakeegutegia@gmail.com)';

const UNUSABLE_CITIES = new Set([
  'various',
  'varios',
  'divers',
  'multiple',
  'multiples',
  'clubes',
  'clubs',
  'tbd',
  'tba',
  'online',
  'internet',
  'lichess',
  'chess com',
  'n a',
  'na',
  'unknown',
  'desconocido',
  'inconnu',
  'por confirmar',
  'a determiner',
  'sede por confirmar',
  'varies',
  'all',
  'varias sedes',
  'different locations',
  'various locations',
  'to be confirmed',
  'to be decided',
  'none',
  'ninguno',
]);

export function geocodeCacheKey(country, city) {
  return `${String(country ?? '').trim().toUpperCase()}|${normalizeText(city)}`;
}

export function isUsableCity(city) {
  if (typeof city !== 'string') return false;
  const norm = normalizeText(city);
  if (!norm) return false;
  const alphaCount = norm.match(/[a-z]/g)?.length ?? 0;
  if (alphaCount < 2) return false;
  if (UNUSABLE_CITIES.has(norm)) return false;
  return true;
}

function cleanProvinceForQuery(province, city) {
  if (typeof province !== 'string') return null;
  const cleaned = province.trim().replace(/^\d{2,3}[A-Za-z]?\s*-\s*/, '').trim();
  if (!cleaned) return null;
  if (/^\d+$/.test(cleaned)) return null;
  // Skip short federation/region codes like ENG, WAL, JCI, GCI, FR, ES.
  if (/^[A-Za-z]{2,3}$/.test(cleaned)) return null;
  const normProv = normalizeText(cleaned);
  if (!normProv || normProv === normalizeText(city)) return null;
  return cleaned;
}

function parseCoord(val) {
  if (typeof val === 'number') return Number.isFinite(val) ? val : NaN;
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return NaN;
    const n = Number(trimmed);
    return Number.isFinite(n) ? n : NaN;
  }
  return NaN;
}

function isTransientStatus(status) {
  return status === 0 || status === 403 || status === 408 || status === 429 || status >= 500;
}

function loadCache(cachePath) {
  if (!cachePath) return {};
  try {
    const raw = fs.readFileSync(cachePath, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * @param {{
 *   cachePath?: string,
 *   fetchFn?: (url: string, init?: RequestInit) => Promise<{ ok: boolean, status: number, json: () => Promise<any> }>,
 *   minDelayMs?: number,
 *   missTtlDays?: number,
 *   now?: () => number,
 *   userAgent?: string,
 * }} [opts]
 */
export function createGeocoder({
  cachePath,
  fetchFn = globalThis.fetch,
  minDelayMs = 1100,
  missTtlDays = 14,
  now = () => Date.now(),
  userAgent = DEFAULT_NOMINATIM_UA,
} = {}) {
  const cache = loadCache(cachePath);
  const missTtlMs = missTtlDays * 86_400_000;

  let hits = 0;
  let fetched = 0;
  let misses = 0;
  let skippedBadCity = 0;
  let lastRequestAt = null;
  let requestChain = Promise.resolve();
  const inFlight = new Map();

  function lookupCache(key) {
    const cached = Object.hasOwn(cache, key) ? cache[key] : null;
    if (!cached || typeof cached !== 'object') return { state: 'missing' };
    if (
      Number.isFinite(cached.lat) &&
      Number.isFinite(cached.lng) &&
      Math.abs(cached.lat) <= 90 &&
      Math.abs(cached.lng) <= 180
    ) {
      return { state: 'hit', coords: { lat: cached.lat, lng: cached.lng } };
    }
    if (cached.miss === true) {
      const checkedMs = Date.parse(cached.checked_at ?? '');
      if (Number.isFinite(checkedMs) && now() - checkedMs < missTtlMs) {
        return { state: 'miss' };
      }
    }
    return { state: 'missing' };
  }

  async function performLookup(key, cc, city, province) {
    const recheck = lookupCache(key);
    if (recheck.state === 'hit') {
      hits += 1;
      return recheck.coords;
    }
    if (recheck.state === 'miss') {
      misses += 1;
      return null;
    }

    if (lastRequestAt !== null && minDelayMs > 0) {
      const elapsed = now() - lastRequestAt;
      if (elapsed < minDelayMs) {
        const waitMs = elapsed < 0 ? minDelayMs : minDelayMs - elapsed;
        await new Promise((r) => setTimeout(r, waitMs));
      }
    }

    const cleanedProvince = cleanProvinceForQuery(province, city);
    const query = cleanedProvince ? `${city.trim()}, ${cleanedProvince}` : city.trim();
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=${cc.toLowerCase()}&q=${encodeURIComponent(query)}`;

    lastRequestAt = now();

    const fetchOpts = {
      headers: {
        'User-Agent': userAgent,
        Accept: 'application/json',
      },
    };
    if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
      fetchOpts.signal = AbortSignal.timeout(10_000);
    }

    let res;
    try {
      res = await fetchFn(url, fetchOpts);
    } catch {
      // Transient network failure: do not poison cache with a 14-day miss.
      misses += 1;
      return null;
    }

    if (!res || !res.ok) {
      const status = res?.status ?? 0;
      if (isTransientStatus(status)) {
        // Transient rate-limit/auth/timeout/server error: do not poison cache.
        misses += 1;
        return null;
      }
      cache[key] = { miss: true, checked_at: new Date(now()).toISOString() };
      misses += 1;
      return null;
    }

    let data;
    try {
      data = await res.json();
    } catch {
      misses += 1;
      return null;
    }

    const first = Array.isArray(data) ? data[0] : null;
    const lat = parseCoord(first?.lat);
    const lng = parseCoord(first?.lon);

    if (
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      Math.abs(lat) <= 90 &&
      Math.abs(lng) <= 180
    ) {
      const entry = { lat, lng, checked_at: new Date(now()).toISOString() };
      if (typeof first?.display_name === 'string' && first.display_name.trim()) {
        entry.display_name = first.display_name.trim();
      }
      cache[key] = entry;
      fetched += 1;
      return { lat, lng };
    }

    cache[key] = { miss: true, checked_at: new Date(now()).toISOString() };
    misses += 1;
    return null;
  }

  /**
   * @param {string} country
   * @param {string} city
   * @param {string | null} [province]
   */
  async function resolve(country, city, province = null) {
    const cc = String(country ?? '').trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(cc) || !isUsableCity(city)) {
      skippedBadCity += 1;
      return null;
    }

    const key = geocodeCacheKey(cc, city);
    const cached = lookupCache(key);
    if (cached.state === 'hit') {
      hits += 1;
      return cached.coords;
    }
    if (cached.state === 'miss') {
      misses += 1;
      return null;
    }

    if (inFlight.has(key)) {
      return inFlight.get(key).then((v) => (v ? { ...v } : null));
    }

    const task = requestChain.then(() => performLookup(key, cc, city, province));
    requestChain = task.then(
      () => undefined,
      () => undefined,
    );
    inFlight.set(key, task);
    task.finally(() => {
      inFlight.delete(key);
    });

    return task.then((v) => (v ? { ...v } : null));
  }

  function save() {
    if (!cachePath) return;
    const sorted = {};
    for (const key of Object.keys(cache).sort()) {
      sorted[key] = cache[key];
    }
    const dir = path.dirname(cachePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmpPath = `${cachePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, `${JSON.stringify(sorted, null, 2)}\n`, 'utf8');
    fs.renameSync(tmpPath, cachePath);
  }

  function stats() {
    return { hits, fetched, misses, skippedBadCity };
  }

  return { resolve, save, stats };
}
