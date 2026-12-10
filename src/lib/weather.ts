import type { Lang, Tournament } from './types';

export interface TournamentWeather {
  date: string;
  weatherCode: number;
  tempMin: number;
  tempMax: number;
  precipProb: number | null;
}

export type WeatherMap = Record<string, TournamentWeather>;

interface CacheEntry {
  expiresAt: number;
  dailyByDate: Record<string, TournamentWeather>;
}

const DEFAULT_WINDOW_DAYS = 7;
const DEFAULT_TTL_MS = 3 * 60 * 60 * 1000;
const DEFAULT_TIMEOUT_MS = 4000;
const BATCH_SIZE = 40;

const weatherCache = new Map<string, CacheEntry>();

export function clearWeatherCache(): void {
  weatherCache.clear();
}

function addDaysISO(dateISO: string, days: number): string {
  const ts = Date.parse(`${dateISO}T00:00:00Z`);
  if (Number.isNaN(ts)) return dateISO;
  return new Date(ts + days * 86_400_000).toISOString().slice(0, 10);
}

export function describeWmoCode(code: number, lang: Lang): { icon: string; label: string } {
  if (code === 0) {
    return { icon: '☀️', label: lang === 'es' ? 'Despejado' : 'Oskarbi' };
  }
  if (code === 1 || code === 2) {
    return { icon: '🌤️', label: lang === 'es' ? 'Poco nuboso' : 'Hodei gutxi' };
  }
  if (code === 3) {
    return { icon: '☁️', label: lang === 'es' ? 'Nuboso' : 'Hodeitsu' };
  }
  if (code === 45 || code === 48) {
    return { icon: '🌫️', label: lang === 'es' ? 'Niebla' : 'Lainoa' };
  }
  if (code >= 51 && code <= 57) {
    return { icon: '🌦️', label: lang === 'es' ? 'Llovizna' : 'Zirimiria' };
  }
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) {
    return { icon: '🌧️', label: lang === 'es' ? 'Lluvia' : 'Euria' };
  }
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) {
    return { icon: '❄️', label: lang === 'es' ? 'Nieve' : 'Elurra' };
  }
  if (code >= 95 && code <= 99) {
    return { icon: '⛈️', label: lang === 'es' ? 'Tormenta' : 'Ekaitza' };
  }
  return { icon: '🌤️', label: lang === 'es' ? 'Variable' : 'Aldakorra' };
}

export function formatWeatherCompact(w: TournamentWeather, lang: Lang): string {
  const { icon } = describeWmoCode(w.weatherCode, lang);
  const range = `${Math.round(w.tempMin)}°–${Math.round(w.tempMax)}°`;
  if (w.precipProb !== null && Number.isFinite(w.precipProb) && w.precipProb >= 15) {
    const pct = Math.round(w.precipProb);
    return lang === 'es' ? `${icon} ${range} · ${pct}%` : `${icon} ${range} · %${pct}`;
  }
  return `${icon} ${range}`;
}

export function formatWeatherDetail(w: TournamentWeather, lang: Lang): string {
  const { icon, label } = describeWmoCode(w.weatherCode, lang);
  const range = `${Math.round(w.tempMin)}°–${Math.round(w.tempMax)}°`;
  if (w.precipProb !== null && Number.isFinite(w.precipProb) && w.precipProb >= 15) {
    const pct = Math.round(w.precipProb);
    return lang === 'es'
      ? `${icon} ${label} · ${range} · prob. lluvia ${pct}%`
      : `${icon} ${label} · ${range} · euri-aukera %${pct}`;
  }
  return `${icon} ${label} · ${range}`;
}

export function getForecastTargetDate(
  t: Pick<Tournament, 'date_start' | 'date_end'>,
  todayISO: string,
  windowDays: number = DEFAULT_WINDOW_DAYS,
): string | null {
  const end = t.date_end || t.date_start;
  if (!t.date_start || end < todayISO) return null;
  const maxISO = addDaysISO(todayISO, windowDays);
  if (t.date_start > maxISO) return null;
  return t.date_start < todayISO ? todayISO : t.date_start;
}

function coordKeyFor(lat: number, lng: number): string {
  return `${lat.toFixed(2)},${lng.toFixed(2)}`;
}

function parseDailyBlock(raw: unknown): Record<string, TournamentWeather> {
  const result: Record<string, TournamentWeather> = {};
  if (!raw || typeof raw !== 'object') return result;
  const daily = (raw as { daily?: Record<string, unknown> }).daily;
  if (!daily || typeof daily !== 'object') return result;

  const times = Array.isArray(daily.time) ? daily.time : [];
  const codes = Array.isArray(daily.weather_code) ? daily.weather_code : [];
  const tMax = Array.isArray(daily.temperature_2m_max) ? daily.temperature_2m_max : [];
  const tMin = Array.isArray(daily.temperature_2m_min) ? daily.temperature_2m_min : [];
  const precip = Array.isArray(daily.precipitation_probability_max) ? daily.precipitation_probability_max : [];

  for (let i = 0; i < times.length; i += 1) {
    const date = times[i];
    const code = Number(codes[i]);
    const min = Number(tMin[i]);
    const max = Number(tMax[i]);
    if (typeof date !== 'string' || !Number.isFinite(code) || !Number.isFinite(min) || !Number.isFinite(max)) {
      continue;
    }
    const rawPrecip = precip[i];
    const precipNum = rawPrecip === null || rawPrecip === undefined ? NaN : Number(rawPrecip);
    result[date] = {
      date,
      weatherCode: code,
      tempMin: min,
      tempMax: max,
      precipProb: Number.isFinite(precipNum) ? precipNum : null,
    };
  }
  return result;
}

export async function getWeatherForTournaments(
  tournaments: Array<Pick<Tournament, 'slug' | 'date_start' | 'date_end' | 'lat' | 'lng'>>,
  todayISO: string,
  opts?: {
    fetchFn?: typeof fetch;
    windowDays?: number;
    nowMs?: number;
    ttlMs?: number;
    timeoutMs?: number;
  },
): Promise<WeatherMap> {
  const windowDays = opts?.windowDays ?? DEFAULT_WINDOW_DAYS;
  const nowMs = opts?.nowMs ?? Date.now();
  const ttlMs = opts?.ttlMs ?? DEFAULT_TTL_MS;
  const timeoutMs = opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const fetchFn = opts?.fetchFn ?? (typeof fetch === 'function' ? fetch : null);

  const candidates: Array<{ slug: string; targetDate: string; coordKey: string; lat: number; lng: number }> = [];
  const uniqueCoords = new Map<string, { lat: number; lng: number }>();

  for (const t of tournaments) {
    if (!Number.isFinite(t.lat) || !Number.isFinite(t.lng)) continue;
    const targetDate = getForecastTargetDate(t, todayISO, windowDays);
    if (!targetDate) continue;
    const coordKey = coordKeyFor(t.lat, t.lng);
    candidates.push({ slug: t.slug, targetDate, coordKey, lat: t.lat, lng: t.lng });
    if (!uniqueCoords.has(coordKey)) {
      uniqueCoords.set(coordKey, { lat: Number(t.lat.toFixed(2)), lng: Number(t.lng.toFixed(2)) });
    }
  }

  if (candidates.length === 0) {
    return {};
  }

  if (weatherCache.size > 500) {
    for (const [k, entry] of weatherCache.entries()) {
      if (entry.expiresAt <= nowMs) weatherCache.delete(k);
    }
  }

  const uncached: Array<{ coordKey: string; lat: number; lng: number }> = [];
  for (const [coordKey, coords] of uniqueCoords.entries()) {
    const cacheKey = `${todayISO}|${coordKey}`;
    const cached = weatherCache.get(cacheKey);
    if (!cached || cached.expiresAt <= nowMs) {
      uncached.push({ coordKey, ...coords });
    }
  }

  if (uncached.length > 0 && fetchFn) {
    for (let offset = 0; offset < uncached.length; offset += BATCH_SIZE) {
      const chunk = uncached.slice(offset, offset + BATCH_SIZE);
      const lats = chunk.map((c) => c.lat).join(',');
      const lngs = chunk.map((c) => c.lng).join(',');
      const url =
        `https://api.open-meteo.com/v1/forecast` +
        `?latitude=${encodeURIComponent(lats)}` +
        `&longitude=${encodeURIComponent(lngs)}` +
        `&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max` +
        `&timezone=Europe%2FMadrid&forecast_days=${Math.max(10, windowDays + 2)}`;

      try {
        const res = await fetchFn(url, {
          headers: { Accept: 'application/json' },
          signal: typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(timeoutMs) : undefined,
        });
        if (!res.ok) continue;
        const payload = (await res.json()) as unknown;
        const items = Array.isArray(payload)
          ? payload
          : payload && typeof payload === 'object'
            ? [payload]
            : [];

        for (let i = 0; i < items.length; i += 1) {
          const item = items[i] as { location_id?: number } | null;
          const idx = typeof item?.location_id === 'number' && item.location_id >= 0 && item.location_id < chunk.length
            ? item.location_id
            : i;
          const coord = chunk[idx];
          if (!coord) continue;
          const dailyByDate = parseDailyBlock(item);
          if (Object.keys(dailyByDate).length > 0) {
            weatherCache.set(`${todayISO}|${coord.coordKey}`, {
              expiresAt: nowMs + ttlMs,
              dailyByDate,
            });
          }
        }
      } catch {
        // Ignore network/parse/timeout failures and degrade cleanly
      }
    }
  }

  const out: WeatherMap = {};
  for (const cand of candidates) {
    const cached = weatherCache.get(`${todayISO}|${cand.coordKey}`);
    const weather = cached?.dailyByDate[cand.targetDate];
    if (weather) {
      out[cand.slug] = weather;
    }
  }
  return out;
}
