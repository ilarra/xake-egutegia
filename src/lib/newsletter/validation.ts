import { SITE_CONFIG } from '../config';
import { TOWNS, defaultFilterState, haversineKm } from '../filter';
import type { DurationFilter, EligibleCategory, EloType, FilterState, Lang } from '../types';
import type { PreferencesUpdateInput, SavedFilters, SendDay, SubscribeInput, SubscriberRole } from './types';

const EMAIL_RE = /^[^\s@<>,"';\x00-\x1f\x7f]+@[^\s@<>,"';\x00-\x1f\x7f]+\.[^\s@<>,"';\x00-\x1f\x7f]{2,}$/;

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
const VALID_ROLES = new Set<SubscriberRole>(['family', 'player', 'club']);

export const CURRENT_CONSENT_VERSION = 'v1';
export const DEFAULT_SEND_DAY: SendDay = 3;

export const SEND_DAY_LABELS: Record<Lang, Record<SendDay, { name: string; every: string }>> = {
  eu: {
    1: { name: 'Astelehena', every: 'astelehenero' },
    2: { name: 'Asteartea', every: 'asteartero' },
    3: { name: 'Asteazkena', every: 'asteazkenero' },
    4: { name: 'Osteguna', every: 'ostegunero' },
    5: { name: 'Ostirala', every: 'ostiralero' },
    6: { name: 'Larunbata', every: 'larunbatero' },
    7: { name: 'Igandea', every: 'igandero' },
  },
  es: {
    1: { name: 'Lunes', every: 'cada lunes' },
    2: { name: 'Martes', every: 'cada martes' },
    3: { name: 'Miércoles', every: 'cada miércoles' },
    4: { name: 'Jueves', every: 'cada jueves' },
    5: { name: 'Viernes', every: 'cada viernes' },
    6: { name: 'Sábado', every: 'cada sábado' },
    7: { name: 'Domingo', every: 'cada domingo' },
  },
};

export function normalizeSendDay(raw: unknown): SendDay {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 1 && raw <= 7) {
    return raw as SendDay;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (/^[1-7]$/.test(trimmed)) {
      return Number(trimmed) as SendDay;
    }
  }
  return DEFAULT_SEND_DAY;
}

export function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || trimmed.length > 254) return null;
  if (!EMAIL_RE.test(trimmed)) return null;
  return trimmed;
}

export function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!local || !domain) return '***';
  const keep = local.length <= 2 ? 1 : 2;
  return `${local.slice(0, keep)}***@${domain}`;
}

export function findNearestTownId(lat: number, lng: number): string {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || TOWNS.length === 0) {
    return SITE_CONFIG.defaultOriginId;
  }
  let bestId: string = SITE_CONFIG.defaultOriginId;
  let bestDist = Infinity;
  for (const town of TOWNS) {
    const dist = haversineKm(lat, lng, town.lat, town.lng);
    if (dist < bestDist) {
      bestDist = dist;
      bestId = town.id;
    }
  }
  return bestId;
}

export function defaultSavedFilters(): SavedFilters {
  return {
    originId: SITE_CONFIG.defaultOriginId,
    maxKm: null,
    birthYear: null,
    includeOpen: true,
    category: null,
    eloOnly: false,
    eloType: null,
    duration: 'all',
  };
}

export function validateSavedFilters(raw: unknown): SavedFilters {
  const base = defaultSavedFilters();
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Record<string, unknown>;

  if (typeof obj.originId === 'string' && TOWNS.some((t) => t.id === obj.originId)) {
    base.originId = obj.originId;
  } else if (typeof obj.town === 'string' && TOWNS.some((t) => t.id === obj.town)) {
    base.originId = obj.town;
  } else if (
    typeof obj.customLat === 'number' &&
    typeof obj.customLng === 'number' &&
    Number.isFinite(obj.customLat) &&
    Number.isFinite(obj.customLng) &&
    Math.abs(obj.customLat) <= 90 &&
    Math.abs(obj.customLng) <= 180
  ) {
    base.originId = findNearestTownId(obj.customLat, obj.customLng);
  }

  if (obj.maxKm !== null && obj.maxKm !== undefined && obj.maxKm !== '') {
    const n = Number(obj.maxKm);
    if (Number.isFinite(n) && n >= 5 && n <= 300) {
      base.maxKm = Math.round(n);
    }
  }

  if (obj.birthYear !== null && obj.birthYear !== undefined && obj.birthYear !== '') {
    const n = Number(obj.birthYear);
    if (Number.isInteger(n) && n >= 1930 && n <= 2025) {
      base.birthYear = n;
    }
  }

  if (typeof obj.includeOpen === 'boolean') {
    base.includeOpen = obj.includeOpen;
  }

  if (typeof obj.category === 'string' && VALID_CATEGORIES.has(obj.category as EligibleCategory)) {
    base.category = obj.category as EligibleCategory;
  }

  if (typeof obj.eloOnly === 'boolean') {
    base.eloOnly = obj.eloOnly;
  }

  if (typeof obj.eloType === 'string' && VALID_ELO_TYPES.has(obj.eloType as EloType)) {
    base.eloType = obj.eloType as EloType;
    base.eloOnly = true;
  }

  if (typeof obj.duration === 'string' && VALID_DURATIONS.has(obj.duration as DurationFilter)) {
    base.duration = obj.duration as DurationFilter;
  }

  return base;
}

export function savedFiltersToFilterState(saved: SavedFilters): FilterState {
  return {
    ...defaultFilterState(),
    tab: 'upcoming',
    originId: saved.originId,
    maxKm: saved.maxKm,
    birthYear: saved.birthYear,
    includeOpen: saved.includeOpen,
    category: saved.category,
    eloOnly: saved.eloOnly,
    eloType: saved.eloType,
    duration: saved.duration,
  };
}

export function normalizeLang(raw: unknown): Lang {
  return raw === 'es' ? 'es' : 'eu';
}

export function normalizeRole(raw: unknown): SubscriberRole | null {
  if (typeof raw === 'string' && VALID_ROLES.has(raw as SubscriberRole)) {
    return raw as SubscriberRole;
  }
  return null;
}

export function validateSubscribePayload(
  raw: unknown,
): { ok: true; data: SubscribeInput } | { ok: false; error: string; honeypot?: boolean } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'Invalid request body' };
  }
  const obj = raw as Record<string, unknown>;

  if (typeof obj.website === 'string' && obj.website.trim().length > 0) {
    return { ok: false, error: 'Honeypot triggered', honeypot: true };
  }

  const email = normalizeEmail(obj.email);
  if (!email) {
    return { ok: false, error: 'Invalid email address' };
  }

  if (obj.consent !== true) {
    return { ok: false, error: 'Explicit consent is required' };
  }

  return {
    ok: true,
    data: {
      email,
      lang: normalizeLang(obj.lang),
      role: normalizeRole(obj.role),
      sendDay: normalizeSendDay(obj.sendDay),
      filters: validateSavedFilters(obj.filters),
      consentVersion: CURRENT_CONSENT_VERSION,
    },
  };
}

export function validatePreferencesPayload(
  raw: unknown,
): { ok: true; data: PreferencesUpdateInput } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'Invalid request body' };
  }
  const obj = raw as Record<string, unknown>;
  const token = typeof obj.token === 'string' ? obj.token.trim() : '';
  if (!token || !/^[0-9a-f]{32,128}$/i.test(token)) {
    return { ok: false, error: 'Invalid token' };
  }

  return {
    ok: true,
    data: {
      token,
      lang: normalizeLang(obj.lang),
      role: normalizeRole(obj.role),
      sendDay: normalizeSendDay(obj.sendDay),
      filters: validateSavedFilters(obj.filters),
    },
  };
}

export function generateHexToken(bytes: number = 32): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function addDaysISO(dateISO: string, days: number): string {
  const [y, m, d] = dateISO.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export function getIsoWeekday(dateISO: string): SendDay {
  const [y, m, d] = dateISO.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (dt.getUTCDay() || 7) as SendDay;
}

export function getIsoWeekStartISO(dateISO: string): string {
  return addDaysISO(dateISO, -(getIsoWeekday(dateISO) - 1));
}

export function getIsoWeekKey(dateISO: string): string {
  const [y, m, d] = dateISO.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dayNum = dt.getUTCDay() || 7; // Mon=1 .. Sun=7
  dt.setUTCDate(dt.getUTCDate() + 4 - dayNum); // Nearest Thursday determines ISO week-year
  const isoYear = dt.getUTCFullYear();
  const yearStart = new Date(Date.UTC(isoYear, 0, 1));
  const weekNo = Math.ceil(((dt.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${isoYear}-W${String(weekNo).padStart(2, '0')}`;
}
