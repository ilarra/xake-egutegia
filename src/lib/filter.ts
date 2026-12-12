import townsData from '../data/towns.json';
import { SITE_CONFIG } from './config';
import type {
  DurationFilter,
  EligibleCategory,
  EloType,
  EnrichedTournament,
  FilterState,
  Town,
  Tournament,
  ViewTab,
} from './types';

export const TOWNS: Town[] = townsData as Town[];

const VALID_CATEGORIES = new Set<EligibleCategory>([
  'sub-8',
  'sub-10',
  'sub-12',
  'sub-14',
  'sub-16',
  'sub-18',
  'open',
]);

const VALID_ELO_TYPES = new Set<EloType>([
  'fide-standard',
  'fide-rapid',
  'fide-blitz',
  'feda',
]);

export function defaultFilterState(): FilterState {
  return {
    tab: 'upcoming',
    originId: SITE_CONFIG.defaultOriginId,
    customLat: null,
    customLng: null,
    customLabel: null,
    maxKm: null,
    audience: 'all',
    birthYear: null,
    includeOpen: true,
    category: null,
    eloOnly: false,
    eloType: null,
    timeControl: null,
    duration: 'all',
    query: '',
  };
}

export function getOriginCoords(state: FilterState): { lat: number; lng: number; label: string } | null {
  if (state.customLat !== null && state.customLng !== null) {
    return {
      lat: state.customLat,
      lng: state.customLng,
      label: state.customLabel || `${state.customLat.toFixed(2)}, ${state.customLng.toFixed(2)}`,
    };
  }
  const town = TOWNS.find((t) => t.id === state.originId) || TOWNS.find((t) => t.id === SITE_CONFIG.defaultOriginId);
  if (!town) return null;
  return { lat: town.lat, lng: town.lng, label: town.name };
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export function estimateRoadDistance(
  originLat: number,
  originLng: number,
  destLat: number,
  destLng: number,
): { km: number; driveMin: number } {
  const straight = haversineKm(originLat, originLng, destLat, destLng);
  if (straight < 1.5) return { km: 0, driveMin: 0 };
  const km = Math.round(straight * SITE_CONFIG.roadDistanceMultiplier);
  const driveMin = Math.max(5, Math.round((km / SITE_CONFIG.averageSpeedKmh) * 60 + 4));
  return { km, driveMin };
}

export function computeDurationDays(dateStart: string, dateEnd: string): number {
  const s = Date.parse(`${dateStart}T00:00:00Z`);
  const e = Date.parse(`${(dateEnd || dateStart)}T00:00:00Z`);
  if (Number.isNaN(s) || Number.isNaN(e) || e < s) return 1;
  return Math.floor((e - s) / 86_400_000) + 1;
}

export function getMadridTodayISO(now: Date = new Date()): string {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: SITE_CONFIG.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return fmt.format(now);
}

export function matchesBirthYear(t: Tournament, birthYear: number, includeOpen: boolean): boolean {
  const isOpen = t.eligible_categories.includes('open') || t.audience === 'open' || t.audience === 'both';

  // Explicit bounds take precedence when present
  if (t.min_birth_year !== null || t.max_birth_year !== null) {
    const geMin = t.min_birth_year === null || birthYear >= t.min_birth_year;
    const leMax = t.max_birth_year === null || birthYear <= t.max_birth_year;
    if (geMin && leMax) return true;
    // If the tournament also has an Open section and includeOpen is ON
    if (includeOpen && isOpen) return true;
    return false;
  }

  // Open-only tournament without explicit age cap
  if (isOpen && t.eligible_categories.every((c) => c === 'open')) {
    return includeOpen;
  }

  // Fallback to normalized Sub-X categories against tournament year
  const subMaxAge: Record<string, number> = {
    'sub-8': 8,
    'sub-10': 10,
    'sub-12': 12,
    'sub-14': 14,
    'sub-16': 16,
    'sub-18': 18,
  };
  const tourneyYear = Number(t.date_start.slice(0, 4)) || new Date().getFullYear();
  const age = tourneyYear - birthYear;
  const subCats = t.eligible_categories.filter((c) => c in subMaxAge);
  if (subCats.length > 0) {
    const maxAllowed = Math.max(...subCats.map((c) => subMaxAge[c]));
    if (age <= maxAllowed && age >= 4) return true;
    if (includeOpen && isOpen) return true;
    return false;
  }

  // Incomplete age data: keep visible with "Check bases" badge rather than silently dropping
  if (!t.age_data_complete) return true;

  return includeOpen && isOpen;
}

export function enrichTournament(
  t: Tournament,
  origin: { lat: number; lng: number } | null,
  todayISO: string,
): EnrichedTournament {
  const dist = origin ? estimateRoadDistance(origin.lat, origin.lng, t.lat, t.lng) : null;
  const durationDays = computeDurationDays(t.date_start, t.date_end);
  const endDate = t.date_end || t.date_start;
  const isPast = endDate < todayISO;
  const isLive = t.date_start <= todayISO && todayISO <= endDate;
  const needsBasesCheck = !t.age_data_complete || t.elo_rated === null;
  return {
    ...t,
    approx_km: dist ? dist.km : null,
    approx_drive_min: dist ? dist.driveMin : null,
    duration_days: durationDays,
    is_multi_day: durationDays > 1,
    is_past: isPast,
    is_live: isLive,
    needs_bases_check: needsBasesCheck,
  };
}

export function filterTournaments(
  tournaments: Tournament[],
  state: FilterState,
  todayISO: string = getMadridTodayISO(),
): EnrichedTournament[] {
  const origin = getOriginCoords(state);
  const q = state.query.trim().toLowerCase();

  const filtered = tournaments
    .map((t) => enrichTournament(t, origin, todayISO))
    .filter((t) => {
      if (state.tab === 'upcoming' && t.is_past) return false;
      if (state.tab === 'past' && !t.is_past) return false;

      if (state.maxKm !== null && t.approx_km !== null && t.approx_km > state.maxKm) {
        return false;
      }

      if (state.audience === 'youth' && t.audience === 'open') return false;
      if (state.audience === 'open' && t.audience === 'youth') return false;

      if (state.duration === 'one-day' && t.is_multi_day) return false;
      if (state.duration === 'multi-day' && !t.is_multi_day) return false;

      if (state.timeControl && t.time_control !== state.timeControl) return false;

      if (state.eloOnly) {
        if (t.elo_rated === false) return false;
        // Keep elo_rated === true; also keep elo_rated === null ONLY when no specific eloType is chosen
        if (state.eloType) {
          if (!t.elo_types.includes(state.eloType)) return false;
        } else if (t.elo_rated === null) {
          // Allow "Check bases" tournaments only if they might be rated? Better: for explicit FIDE toggle, show confirmed rated (true) plus unknown only if user hasn't narrowed eloType? Wait: parents clicking "FIDE ELO" expect FIDE-rated tournaments, so require elo_rated === true when toggled ON.
          return false;
        }
      }

      if (state.category) {
        if (state.category === 'open') {
          if (!t.eligible_categories.includes('open') && t.audience === 'youth') return false;
        } else {
          const hasCat = t.eligible_categories.includes(state.category);
          const openFallback = state.includeOpen && t.eligible_categories.includes('open');
          if (!hasCat && !openFallback && t.age_data_complete) return false;
        }
      }

      if (state.birthYear !== null) {
        if (!matchesBirthYear(t, state.birthYear, state.includeOpen)) return false;
      }

      if (q) {
        const hay = [
          t.title,
          t.town,
          t.province,
          t.organizer || '',
          t.location || '',
          t.public_summary || '',
          t.public_summary_eu || '',
          ...t.categories_raw,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }

      return true;
    });

  filtered.sort((a, b) => {
    const cmp = a.date_start.localeCompare(b.date_start);
    return state.tab === 'past' ? -cmp : cmp;
  });

  return filtered;
}

export function parseFilterSearchParams(params: URLSearchParams): FilterState {
  const state = defaultFilterState();

  const tab = params.get('tab');
  if (tab === 'upcoming' || tab === 'past') state.tab = tab as ViewTab;

  const town = params.get('town');
  if (town && TOWNS.some((t) => t.id === town)) {
    state.originId = town;
  }

  const lat = params.get('lat');
  const lng = params.get('lng');
  if (lat !== null && lng !== null) {
    const pLat = Number(lat);
    const pLng = Number(lng);
    if (Number.isFinite(pLat) && Number.isFinite(pLng) && Math.abs(pLat) <= 90 && Math.abs(pLng) <= 180) {
      state.customLat = pLat;
      state.customLng = pLng;
      state.customLabel = params.get('loc') || null;
    }
  }

  const km = params.get('km');
  if (km !== null && km !== '') {
    const parsed = Number(km);
    if (Number.isFinite(parsed) && parsed > 0 && parsed <= 500) {
      state.maxKm = Math.round(parsed);
    }
  }

  const aud = params.get('audience');
  if (aud === 'youth' || aud === 'open' || aud === 'all') {
    state.audience = aud;
  }

  const by = params.get('birthYear');
  if (by !== null && by !== '') {
    const parsed = Number(by);
    if (Number.isInteger(parsed) && parsed >= 1930 && parsed <= 2025) {
      state.birthYear = parsed;
    }
  }

  const incOpen = params.get('includeOpen');
  if (incOpen === '0' || incOpen === 'false') {
    state.includeOpen = false;
  } else if (incOpen === '1' || incOpen === 'true') {
    state.includeOpen = true;
  }

  const cat = params.get('cat') as EligibleCategory | null;
  if (cat && VALID_CATEGORIES.has(cat)) {
    state.category = cat;
  }

  const elo = params.get('elo');
  if (elo === '1' || elo === 'true' || elo === 'fide') {
    state.eloOnly = true;
  }

  const eloType = params.get('eloType') as EloType | null;
  if (eloType && VALID_ELO_TYPES.has(eloType)) {
    state.eloOnly = true;
    state.eloType = eloType;
  }

  const tc = params.get('tc');
  if (tc === 'classical' || tc === 'rapid' || tc === 'blitz') {
    state.timeControl = tc;
  }

  const dur = params.get('duration');
  if (dur === 'one-day' || dur === 'multi-day' || dur === 'all') {
    state.duration = dur as DurationFilter;
  }

  const q = params.get('q');
  if (q) state.query = q;

  return state;
}

export function serializeFilterSearchParams(
  state: FilterState,
  extra?: { deadlines?: boolean; lang?: string },
): URLSearchParams {
  const params = new URLSearchParams();
  if (state.tab !== 'upcoming') params.set('tab', state.tab);

  if (state.customLat !== null && state.customLng !== null) {
    params.set('lat', state.customLat.toFixed(4));
    params.set('lng', state.customLng.toFixed(4));
    if (state.customLabel) params.set('loc', state.customLabel);
  } else if (state.originId && state.originId !== SITE_CONFIG.defaultOriginId) {
    params.set('town', state.originId);
  }

  if (state.maxKm !== null) params.set('km', String(state.maxKm));
  if (state.audience !== 'all') params.set('audience', state.audience);
  if (state.birthYear !== null) params.set('birthYear', String(state.birthYear));
  if (!state.includeOpen) params.set('includeOpen', '0');
  if (state.category) params.set('cat', state.category);
  if (state.eloOnly) params.set('elo', '1');
  if (state.eloType) params.set('eloType', state.eloType);
  if (state.timeControl) params.set('tc', state.timeControl);
  if (state.duration !== 'all') params.set('duration', state.duration);
  if (state.query.trim()) params.set('q', state.query.trim());

  if (extra?.deadlines) params.set('deadlines', '1');
  if (extra?.lang && extra.lang !== 'eu') params.set('lang', extra.lang);

  return params;
}
