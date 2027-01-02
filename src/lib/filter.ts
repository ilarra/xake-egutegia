import townsData from '../data/towns.json';
import { SITE_CONFIG } from './config';
import type {
  ContestPhase,
  CountryCode,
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

export const MIN_BIRTH_YEAR = 1930;
export const MAX_BIRTH_YEAR = 2025;

const FOUR_DIGIT_YEAR_RE = /^\d{4}$/;

export function parseBirthYearInput(raw: string | null | undefined): number | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!FOUR_DIGIT_YEAR_RE.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isInteger(parsed) && parsed >= MIN_BIRTH_YEAR && parsed <= MAX_BIRTH_YEAR
    ? parsed
    : null;
}

export const EXTENDED_COUNTRY_CODES: readonly CountryCode[] = [
  'ES',
  'FR',
  'PT',
  'AD',
  'MC',
  'CH',
  'IT',
  'LU',
  'BE',
  'GB',
] as const;

const VALID_COUNTRY_CODES = new Set<string>(EXTENDED_COUNTRY_CODES);

export function resolveTournamentCountry(t: Pick<Tournament, 'country' | 'province'>): CountryCode {
  if (t.country) return t.country;
  if (t.province === 'Iparralde') return 'FR';
  return 'ES';
}

export function isExtendedTournament(t: Pick<Tournament, 'scope'>): boolean {
  return t.scope === 'extended';
}

export function formatDriveEstimate(km: number | null, driveMin: number | null): string {
  if (km === null) return '';
  if (km === 0) return '0 km';
  if (driveMin === null) return `~${km} km`;
  if (driveMin < 60) return `~${km} km · ~${driveMin} min`;
  const hours = Math.floor(driveMin / 60);
  const mins = driveMin % 60;
  if (mins === 0) return `~${km} km · ~${hours}h`;
  return `~${km} km · ~${hours}h ${mins}m`;
}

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
    includeExtended: false,
    country: null,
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

export interface MadridNow {
  dateISO: string;
  minutesOfDay: number;
}

export function getMadridNow(now: Date = new Date()): MadridNow {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: SITE_CONFIG.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);

  const byType = new Map<string, string>();
  for (const p of parts) {
    byType.set(p.type, p.value);
  }
  const year = byType.get('year') || '1970';
  const month = byType.get('month') || '01';
  const day = byType.get('day') || '01';
  let hour = Number(byType.get('hour') || '0');
  const minute = Number(byType.get('minute') || '0');
  if (hour === 24) hour = 0;

  return {
    dateISO: `${year}-${month}-${day}`,
    minutesOfDay: Math.max(0, Math.min(23 * 60 + 59, hour * 60 + minute)),
  };
}

export function getMadridTodayISO(now: Date = new Date()): string {
  return getMadridNow(now).dateISO;
}

export function parseTimeToMinutes(hhmm: string | null | undefined): number | null {
  if (!hhmm) return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (!Number.isInteger(hh) || !Number.isInteger(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    return null;
  }
  return hh * 60 + mm;
}

export function estimateContestEndMinutes(
  t: Pick<Tournament, 'date_start' | 'date_end' | 'time_start' | 'time_end' | 'time_control' | 'format'>,
): number {
  const explicitEnd = parseTimeToMinutes(t.time_end);
  if (explicitEnd !== null) {
    return Math.min(23 * 60 + 59, explicitEnd + 30);
  }

  const startMin = parseTimeToMinutes(t.time_start);
  if (startMin !== null) {
    const isBlitz = t.time_control === 'blitz' || /\bblitz\b/i.test(t.format || '');
    let durationMin: number;
    if (isBlitz) {
      durationMin = 180;
    } else if (t.time_control === 'rapid') {
      durationMin = startMin >= 14 * 60 ? 210 : 240;
    } else {
      durationMin = 240;
    }
    return Math.min(23 * 60 + 59, startMin + durationMin);
  }

  const endDate = t.date_end || t.date_start;
  if (endDate > t.date_start || t.time_control === 'classical') {
    return 20 * 60;
  }
  return 19 * 60 + 30;
}

export function getContestPhase(
  t: Pick<Tournament, 'date_start' | 'date_end' | 'time_start' | 'time_end' | 'time_control' | 'format'> & {
    has_top_finishers?: boolean;
    field_stats?: Tournament['field_stats'];
  },
  todayISO: string,
  nowMinutes?: number,
): ContestPhase {
  const endDate = t.date_end || t.date_start;
  if (endDate < todayISO) return 'past';
  if (t.date_start > todayISO) return 'upcoming';

  // Date-only callers remain backward-compatible and treat active-date events as live.
  if (nowMinutes === undefined) return 'live';

  const hasResults = Boolean(
    t.has_top_finishers ||
      (t.field_stats?.top_finishers && t.field_stats.top_finishers.length > 0) ||
      t.field_stats?.sections?.some((s) => s.top_finishers && s.top_finishers.length > 0),
  );
  if (todayISO === endDate && hasResults) {
    return 'likely_finished';
  }

  if (todayISO === t.date_start) {
    const startMin = parseTimeToMinutes(t.time_start);
    const liveStartMin = startMin !== null ? Math.max(0, startMin - 15) : 9 * 60;
    if (nowMinutes < liveStartMin) {
      return 'upcoming';
    }
  }

  if (todayISO < endDate) {
    return 'live';
  }

  const cutoffMin = estimateContestEndMinutes(t);
  return nowMinutes > cutoffMin ? 'likely_finished' : 'live';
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
  nowMinutes?: number,
): EnrichedTournament {
  const dist = origin ? estimateRoadDistance(origin.lat, origin.lng, t.lat, t.lng) : null;
  const durationDays = computeDurationDays(t.date_start, t.date_end);
  const endDate = t.date_end || t.date_start;
  const contestPhase = getContestPhase(t, todayISO, nowMinutes);
  const isPast =
    contestPhase === 'past' || (!isExtendedTournament(t) && contestPhase === 'likely_finished');
  const isLive = contestPhase === 'live';
  const isToday = t.date_start <= todayISO && todayISO <= endDate;
  const needsBasesCheck = !t.age_data_complete || t.elo_rated === null;
  const isUnconfirmed = isUnconfirmedContest(t);
  return {
    ...t,
    approx_km: dist ? dist.km : null,
    approx_drive_min: dist ? dist.driveMin : null,
    duration_days: durationDays,
    is_multi_day: durationDays > 1,
    is_past: isPast,
    is_live: isLive,
    contest_phase: contestPhase,
    is_today: isToday,
    needs_bases_check: needsBasesCheck,
    is_unconfirmed: isUnconfirmed,
  };
}

const PLACEHOLDER_LOCATION_RE =
  /\b(por\s+confirmar|sin\s+confirmar|pendiente|zehazteke|baieztatzeke|tbd)\b/i;

const PENDING_REG_RE =
  /\b(cuando\s+abra|pendientes?(?:\s+de)?|por\s+confirmar|pr[oó]ximamente|sin\s+abrir|a[uú]n\s+no|epea\s+ireki\w*|argitaratzeke|zehazteke|baieztatzeke|ireki\s+gabe|laster)\b/i;

const OPEN_REG_RE =
  /\b(inscripci[oó]n(?:es)?\s+abiertas?|plazo\s+abierto|izen-ematea\s+(?:zabalik|irekita))\b/i;

const REG_PUBLIC_URL_RE = /https?:\/\/[^\s<>()[\]"']+/gi;

/**
 * Return true when a venue location is empty or marked as an unconfirmed placeholder.
 */
export function isPlaceholderLocation(location: string | null | undefined): boolean {
  const trimmed = (location || '').trim();
  if (!trimmed) return true;
  return PLACEHOLDER_LOCATION_RE.test(trimmed);
}

/**
 * Return true when registration text still indicates a future/pending placeholder
 * without an explicit open signal or public direct registration link.
 */
export function hasPendingRegistrationText(
  regInfo: string | null | undefined,
  regInfoEu: string | null | undefined,
): boolean {
  const es = (regInfo || '').trim();
  const eu = (regInfoEu || '').trim();
  if (!es && !eu) return false;

  if ((es && OPEN_REG_RE.test(es)) || (eu && OPEN_REG_RE.test(eu))) {
    return false;
  }

  for (const field of [es, eu]) {
    if (!field) continue;
    for (const match of field.matchAll(REG_PUBLIC_URL_RE)) {
      if (!match[0].includes('drive.google.com')) {
        return false;
      }
    }
  }

  return (Boolean(es) && PENDING_REG_RE.test(es)) || (Boolean(eu) && PENDING_REG_RE.test(eu));
}

/**
 * Identify tournaments whose date overlaps today/future but key operational details remain
 * unconfirmed, unless live tracking / roster / participant data proves it is running.
 */
export function isUnconfirmedContest(
  t: Pick<
    Tournament,
    | 'scope'
    | 'age_data_complete'
    | 'elo_rated'
    | 'location'
    | 'registration_info'
    | 'registration_info_eu'
    | 'registration_url'
    | 'bases_url'
    | 'poster_path'
    | 'time_start'
    | 'chess_results_url'
    | 'live_url'
    | 'field_stats'
  >,
): boolean {
  if (t.scope === 'extended') return false;

  const hasLiveEvidence = Boolean(
    (t.chess_results_url || '').trim() ||
      (t.live_url || '').trim() ||
      (t.field_stats?.participants_count ?? 0) > 0,
  );
  if (hasLiveEvidence) return false;

  const regUrlRaw = (t.registration_url || '').trim();
  const hasRegUrl = Boolean(regUrlRaw && !regUrlRaw.includes('drive.google.com'));
  const needsBasesCheck = !t.age_data_complete || t.elo_rated === null;
  const locUnconfirmed = isPlaceholderLocation(t.location);
  const regPending = hasRegUrl
    ? false
    : hasPendingRegistrationText(t.registration_info, t.registration_info_eu);
  const noArtifactsOrTime =
    !t.bases_url && !t.poster_path && !(t.time_start || '').trim() && !hasRegUrl;

  return needsBasesCheck || locUnconfirmed || regPending || noArtifactsOrTime;
}

export function filterTournaments(
  tournaments: Tournament[],
  state: FilterState,
  todayISO?: string,
  nowMinutes?: number,
): EnrichedTournament[] {
  const origin = getOriginCoords(state);
  const q = state.query.trim().toLowerCase();
  let resolvedToday = todayISO;
  let resolvedNowMinutes = nowMinutes;
  if (resolvedToday === undefined) {
    const mNow = getMadridNow();
    resolvedToday = mNow.dateISO;
    if (resolvedNowMinutes === undefined) {
      resolvedNowMinutes = mNow.minutesOfDay;
    }
  }

  const filtered = tournaments
    .map((t) => enrichTournament(t, origin, resolvedToday, resolvedNowMinutes))
    .filter((t) => {
      if (!state.includeExtended && isExtendedTournament(t)) return false;

      if (state.country !== null && resolveTournamentCountry(t) !== state.country) {
        return false;
      }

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
    if (Number.isFinite(parsed) && parsed > 0 && parsed <= 1500) {
      state.maxKm = Math.round(parsed);
    }
  }

  const ext = params.get('extended');
  if (ext === '1' || ext === 'true') {
    state.includeExtended = true;
  }

  const country = params.get('country')?.trim().toUpperCase();
  if (country && VALID_COUNTRY_CODES.has(country)) {
    state.country = country as CountryCode;
  }

  if ((state.maxKm !== null && state.maxKm > 120) || state.country !== null) {
    state.includeExtended = true;
  }

  const aud = params.get('audience');
  if (aud === 'youth' || aud === 'open' || aud === 'all') {
    state.audience = aud;
  }

  state.birthYear = parseBirthYearInput(params.get('birthYear'));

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
  if (state.includeExtended) params.set('extended', '1');
  if (state.country !== null) params.set('country', state.country);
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
