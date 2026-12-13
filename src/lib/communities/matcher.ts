import { SITE_CONFIG } from '../config';
import {
  TOWNS,
  defaultFilterState,
  enrichTournament,
  matchesBirthYear,
  serializeFilterSearchParams,
} from '../filter';
import { addDaysISO } from '../newsletter/validation';
import type {
  DurationFilter,
  EligibleCategory,
  EloType,
  EnrichedTournament,
  FilterState,
  TimeControl,
  Tournament,
} from '../types';
import type {
  ChannelRole,
  CommunityChannel,
  CommunityChannelFilters,
  CommunityChannelInput,
  CommunityLang,
} from './types';

const VALID_CATEGORIES = new Set<EligibleCategory>([
  'sub-8',
  'sub-10',
  'sub-12',
  'sub-14',
  'sub-16',
  'sub-18',
  'open',
]);
const VALID_ELO_TYPES = new Set<EloType>(['fide-standard', 'fide-rapid', 'fide-blitz', 'feda']);
const VALID_DURATIONS = new Set<DurationFilter>(['all', 'one-day', 'multi-day']);
const VALID_TIME_CONTROLS = new Set<TimeControl>(['classical', 'rapid', 'blitz']);
const VALID_AUDIENCES = new Set<'all' | 'youth' | 'open'>(['all', 'youth', 'open']);
const VALID_ROLES = new Set<ChannelRole>(['announcement', 'subgroup']);
const VALID_LANGS = new Set<CommunityLang>(['eu', 'es', 'bilingual']);
const SLUG_ID_RE = /^[a-z0-9][a-z0-9-]{1,63}$/;
const COMMUNITY_ID_RE = /^[a-z0-9][a-z0-9-]{1,48}$/;
export const DEFAULT_LOOKAHEAD_DAYS = 21;

function slugifyId(raw: string, maxLen: number): string {
  const ascii = raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return ascii.slice(0, maxLen).replace(/-+$/g, '');
}

export function defaultChannelFilters(): CommunityChannelFilters {
  return {
    originId: SITE_CONFIG.defaultOriginId,
    maxKm: 45,
    audience: 'all',
    categories: [],
    birthYear: null,
    includeOpen: true,
    strictAgeMatch: false,
    eloOnly: false,
    eloType: null,
    duration: 'all',
    timeControl: null,
  };
}

export function validateChannelFilters(raw: unknown): CommunityChannelFilters {
  const out = defaultChannelFilters();
  if (!raw || typeof raw !== 'object') return out;
  const obj = raw as Record<string, unknown>;

  if (typeof obj.originId === 'string' && TOWNS.some((t) => t.id === obj.originId)) {
    out.originId = obj.originId;
  }

  if (obj.maxKm === null || obj.maxKm === undefined || obj.maxKm === '') {
    out.maxKm = null;
  } else {
    const n = Number(obj.maxKm);
    if (Number.isFinite(n) && n >= 1 && n <= 500) {
      out.maxKm = Math.round(n);
    }
  }

  if (typeof obj.audience === 'string' && VALID_AUDIENCES.has(obj.audience as 'all' | 'youth' | 'open')) {
    out.audience = obj.audience as 'all' | 'youth' | 'open';
  }

  if (Array.isArray(obj.categories)) {
    const seen = new Set<EligibleCategory>();
    for (const item of obj.categories) {
      if (typeof item === 'string' && VALID_CATEGORIES.has(item as EligibleCategory)) {
        seen.add(item as EligibleCategory);
      }
    }
    out.categories = Array.from(seen);
  }

  if (obj.birthYear === null || obj.birthYear === undefined || obj.birthYear === '') {
    out.birthYear = null;
  } else {
    const n = Number(obj.birthYear);
    if (Number.isInteger(n) && n >= 1930 && n <= 2025) {
      out.birthYear = n;
    }
  }

  if (typeof obj.includeOpen === 'boolean') {
    out.includeOpen = obj.includeOpen;
  }

  if (typeof obj.strictAgeMatch === 'boolean') {
    out.strictAgeMatch = obj.strictAgeMatch;
  }

  if (typeof obj.eloOnly === 'boolean') {
    out.eloOnly = obj.eloOnly;
  }

  if (typeof obj.eloType === 'string' && VALID_ELO_TYPES.has(obj.eloType as EloType)) {
    out.eloType = obj.eloType as EloType;
    out.eloOnly = true;
  } else if (obj.eloType === null) {
    out.eloType = null;
  }

  if (typeof obj.duration === 'string' && VALID_DURATIONS.has(obj.duration as DurationFilter)) {
    out.duration = obj.duration as DurationFilter;
  }

  if (typeof obj.timeControl === 'string' && VALID_TIME_CONTROLS.has(obj.timeControl as TimeControl)) {
    out.timeControl = obj.timeControl as TimeControl;
  }

  return out;
}

export function validateChannelInput(
  raw: unknown,
): { ok: true; data: CommunityChannelInput } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'Invalid request body' };
  }
  const obj = raw as Record<string, unknown>;

  const communityName = typeof obj.communityName === 'string' ? obj.communityName.trim() : '';
  if (!communityName || communityName.length > 80) {
    return { ok: false, error: 'communityName is required (max 80 chars)' };
  }

  const name = typeof obj.name === 'string' ? obj.name.trim() : '';
  if (!name || name.length > 80) {
    return { ok: false, error: 'name is required (max 80 chars)' };
  }

  const rawCommunityId = typeof obj.communityId === 'string' ? obj.communityId.trim().toLowerCase() : '';
  const communityId = rawCommunityId || slugifyId(communityName, 48);
  if (!COMMUNITY_ID_RE.test(communityId)) {
    return { ok: false, error: 'Invalid communityId (use lowercase letters, numbers, hyphens)' };
  }

  const rawId = typeof obj.id === 'string' ? obj.id.trim().toLowerCase() : '';
  const id = rawId || slugifyId(`${communityId}-${name}`, 64);
  if (!SLUG_ID_RE.test(id)) {
    return { ok: false, error: 'Invalid channel id (use lowercase letters, numbers, hyphens)' };
  }

  const description = typeof obj.description === 'string' ? obj.description.trim().slice(0, 200) : '';
  const role: ChannelRole =
    typeof obj.role === 'string' && VALID_ROLES.has(obj.role as ChannelRole)
      ? (obj.role as ChannelRole)
      : 'subgroup';
  const lang: CommunityLang =
    typeof obj.lang === 'string' && VALID_LANGS.has(obj.lang as CommunityLang)
      ? (obj.lang as CommunityLang)
      : 'eu';

  const rawLookahead = Number(obj.lookaheadDays);
  const lookaheadDays =
    Number.isFinite(rawLookahead) && rawLookahead >= 1 && rawLookahead <= 180
      ? Math.round(rawLookahead)
      : DEFAULT_LOOKAHEAD_DAYS;

  const rawClosing = Number(obj.closingSoonDays);
  const closingSoonDays =
    Number.isFinite(rawClosing) && rawClosing >= 1 && rawClosing <= 30 ? Math.round(rawClosing) : 5;

  const enabled = typeof obj.enabled === 'boolean' ? obj.enabled : true;

  const rawSort = Number(obj.sortOrder);
  const sortOrder =
    Number.isFinite(rawSort) && rawSort >= 0 && rawSort <= 9999 ? Math.round(rawSort) : 100;

  const rawExt = typeof obj.externalTarget === 'string' ? obj.externalTarget.trim() : '';
  const externalTarget = rawExt ? rawExt.slice(0, 120) : null;

  return {
    ok: true,
    data: {
      id,
      communityId,
      communityName,
      name,
      description,
      role,
      lang,
      filters: validateChannelFilters(obj.filters),
      lookaheadDays,
      closingSoonDays,
      enabled,
      sortOrder,
      externalTarget,
    },
  };
}

export function getOriginTown(originId: string) {
  return (
    TOWNS.find((t) => t.id === originId) ||
    TOWNS.find((t) => t.id === SITE_CONFIG.defaultOriginId) ||
    TOWNS[0]
  );
}

export function matchChannelTournaments(
  tournaments: Tournament[],
  channel: CommunityChannel,
  todayISO: string,
  nowMinutes?: number,
): EnrichedTournament[] {
  const filters = channel.filters;
  const origin = getOriginTown(filters.originId);
  const horizonISO = addDaysISO(todayISO, channel.lookaheadDays);

  const matched = tournaments
    .map((t) => enrichTournament(t, origin ? { lat: origin.lat, lng: origin.lng } : null, todayISO, nowMinutes))
    .filter((t) => {
      if (t.is_past || t.contest_phase === 'likely_finished') return false;
      if (t.date_start > horizonISO) return false;

      if (filters.maxKm !== null && t.approx_km !== null && t.approx_km > filters.maxKm) {
        return false;
      }

      if (filters.audience === 'youth' && t.audience === 'open') return false;
      if (filters.audience === 'open' && t.audience === 'youth') return false;

      if (filters.duration === 'one-day' && t.is_multi_day) return false;
      if (filters.duration === 'multi-day' && !t.is_multi_day) return false;

      if (filters.timeControl && t.time_control !== filters.timeControl) return false;

      if (filters.eloOnly) {
        if (t.elo_rated === false) return false;
        if (filters.eloType) {
          if (!t.elo_types.includes(filters.eloType)) return false;
        } else if (t.elo_rated === null) {
          return false;
        }
      }

      if (filters.categories.length > 0) {
        const hasCat = filters.categories.some((c) => t.eligible_categories.includes(c));
        const wantsOpen = filters.categories.includes('open');
        const openMatch = wantsOpen && (t.eligible_categories.includes('open') || t.audience !== 'youth');
        const openFallback = filters.includeOpen && t.eligible_categories.includes('open');
        const ambiguousFallback = !filters.strictAgeMatch && !t.age_data_complete && t.audience !== 'open';
        if (!hasCat && !openMatch && !openFallback && !ambiguousFallback) {
          return false;
        }
      }

      if (filters.birthYear !== null) {
        if (
          filters.strictAgeMatch &&
          !t.age_data_complete &&
          t.min_birth_year === null &&
          t.max_birth_year === null &&
          t.eligible_categories.length === 0
        ) {
          return false;
        }
        if (!matchesBirthYear(t, filters.birthYear, filters.includeOpen)) return false;
      }

      return true;
    });

  matched.sort((a, b) => {
    const dateCmp = a.date_start.localeCompare(b.date_start);
    if (dateCmp !== 0) return dateCmp;
    const distCmp = (a.approx_km ?? 9999) - (b.approx_km ?? 9999);
    if (distCmp !== 0) return distCmp;
    return a.title.localeCompare(b.title);
  });

  return matched;
}

export function formatChannelFilterSummary(channel: CommunityChannel): string {
  const f = channel.filters;
  const origin = getOriginTown(f.originId);
  const parts: string[] = [];

  if (origin) {
    parts.push(f.maxKm !== null ? `${origin.name} ≤ ${f.maxKm} km` : origin.name);
  }

  if (f.categories.length > 0) {
    const catStr = f.categories.map((c) => c.toUpperCase()).join(' / ');
    parts.push(f.strictAgeMatch ? `${catStr} (zehatza)` : catStr);
  } else if (f.audience !== 'all') {
    parts.push(f.audience === 'youth' ? 'Eskolarrak' : 'Open');
  }

  if (f.birthYear !== null) {
    parts.push(f.includeOpen ? `${f.birthYear} + Open` : String(f.birthYear));
  }

  if (f.eloOnly) {
    parts.push(f.eloType ? f.eloType.toUpperCase() : 'FIDE ELO');
  }

  if (f.timeControl) {
    parts.push(f.timeControl.toUpperCase());
  }

  if (f.duration !== 'all') {
    parts.push(f.duration === 'one-day' ? 'Egun 1' : 'Egun anitz');
  }

  return parts.join(' · ');
}

export function buildChannelCalendarUrl(channel: CommunityChannel, siteUrl: string): string {
  const f = channel.filters;
  const state: FilterState = {
    ...defaultFilterState(),
    tab: 'upcoming',
    originId: f.originId,
    maxKm: f.maxKm,
    audience: f.categories.length === 1 ? 'all' : f.audience,
    birthYear: f.birthYear,
    includeOpen: f.includeOpen,
    category: f.categories.length === 1 ? f.categories[0] : null,
    eloOnly: f.eloOnly,
    eloType: f.eloType,
    timeControl: f.timeControl,
    duration: f.duration,
  };
  const params = serializeFilterSearchParams(state, {
    lang: channel.lang === 'es' ? 'es' : undefined,
  });
  const base = siteUrl.replace(/\/$/, '');
  const qs = params.toString();
  return qs ? `${base}/?${qs}` : `${base}/`;
}
