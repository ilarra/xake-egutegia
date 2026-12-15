import { hasBirthYears, normalizeChessResultsUrl } from '../stats';
import type { Tournament } from '../types';
import {
  CURRENT_CONSENT_VERSION,
  addDaysISO,
  normalizeEmail,
  normalizeLang,
} from '../newsletter/validation';
import type {
  AlertPreferencesUpdateInput,
  AlertSubscribeInput,
  AlertTrigger,
  ContestAlertEvent,
  RegistrationSnapshotStatus,
  TournamentSnapshot,
} from './types';

export const CURRENT_SNAPSHOT_VERSION = 2;

export const VALID_ALERT_TRIGGERS: readonly AlertTrigger[] = ['registration', 'roster', 'details'];

const VALID_TRIGGER_SET = new Set<string>(VALID_ALERT_TRIGGERS);
const SLUG_RE = /^[a-z0-9-]+$/;
const HEX_TOKEN_RE = /^[0-9a-f]{32,128}$/i;

export function normalizeAlertTriggers(input: unknown): AlertTrigger[] {
  if (!Array.isArray(input)) return [];
  const chosen = new Set<AlertTrigger>();
  for (const item of input) {
    if (typeof item === 'string' && VALID_TRIGGER_SET.has(item.trim())) {
      chosen.add(item.trim() as AlertTrigger);
    }
  }
  return VALID_ALERT_TRIGGERS.filter((t) => chosen.has(t));
}

export function parseAlertTriggersJson(rawJson: string): AlertTrigger[] {
  try {
    const parsed = normalizeAlertTriggers(JSON.parse(rawJson));
    return parsed.length > 0 ? parsed : [...VALID_ALERT_TRIGGERS];
  } catch {
    return [...VALID_ALERT_TRIGGERS];
  }
}

export function validateAlertSubscribePayload(
  raw: unknown,
): { ok: true; data: AlertSubscribeInput } | { ok: false; error: string; honeypot?: boolean } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'Invalid request body' };
  }
  const obj = raw as Record<string, unknown>;

  if (typeof obj.website === 'string' && obj.website.trim().length > 0) {
    return { ok: false, error: 'Honeypot triggered', honeypot: true };
  }

  const slug = typeof obj.slug === 'string' ? obj.slug.trim() : '';
  if (!slug || slug.length > 140 || !SLUG_RE.test(slug)) {
    return { ok: false, error: 'Invalid tournament slug' };
  }

  const email = normalizeEmail(obj.email);
  if (!email) {
    return { ok: false, error: 'Invalid email address' };
  }

  const triggers = normalizeAlertTriggers(obj.triggers);
  if (triggers.length === 0) {
    return { ok: false, error: 'At least one alert trigger is required' };
  }

  if (obj.consent !== true) {
    return { ok: false, error: 'Explicit consent is required' };
  }

  const rawToken = typeof obj.manageToken === 'string' ? obj.manageToken.trim() : '';
  const manageToken = rawToken && HEX_TOKEN_RE.test(rawToken) ? rawToken : null;

  return {
    ok: true,
    data: {
      email,
      slug,
      lang: normalizeLang(obj.lang),
      triggers,
      consentVersion: CURRENT_CONSENT_VERSION,
      manageToken,
    },
  };
}

export function validateAlertPreferencesPayload(
  raw: unknown,
): { ok: true; data: AlertPreferencesUpdateInput } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'Invalid request body' };
  }
  const obj = raw as Record<string, unknown>;
  const token = typeof obj.token === 'string' ? obj.token.trim() : '';
  if (!token || !HEX_TOKEN_RE.test(token)) {
    return { ok: false, error: 'Invalid token' };
  }

  const triggers = normalizeAlertTriggers(obj.triggers);
  if (triggers.length === 0) {
    return { ok: false, error: 'At least one alert trigger is required' };
  }

  return {
    ok: true,
    data: {
      token,
      lang: normalizeLang(obj.lang),
      triggers,
    },
  };
}

function cleanPublicUrlPresent(val: string | null | undefined): boolean {
  const s = (val || '').trim();
  return Boolean(s && !s.includes('drive.google.com'));
}

const PENDING_REG_RE =
  /\b(cuando\s+abra|pendientes?(?:\s+de)?|por\s+confirmar|pr[oó]ximamente|sin\s+abrir|a[uú]n\s+no|epea\s+ireki\w*|argitaratzeke|zehazteke|baieztatzeke|ireki\s+gabe|laster)\b/i;

const OPEN_REG_RE =
  /\b(inscripci[oó]n(?:es)?\s+abiertas?|plazo\s+abierto|izen-ematea\s+(?:zabalik|irekita))\b/i;

const PLACEHOLDER_LOCATION_RE =
  /\b(por\s+confirmar|sin\s+confirmar|pendiente|zehazteke|baieztatzeke|tbd)\b/i;

const REG_STATUS_SET = new Set<RegistrationSnapshotStatus>(['missing', 'pending', 'available', 'open']);

/**
 * Extract sorted, normalized public HTTP(S) registration URLs (excluding drive.google.com)
 * from Spanish and Basque registration instructions.
 */
export function extractRegistrationLinks(
  t: Pick<Tournament, 'registration_info' | 'registration_info_eu'>,
): string[] {
  const urls = new Set<string>();
  const rawFields = [t.registration_info || '', t.registration_info_eu || ''];
  const urlRe = /https?:\/\/[^\s<>()[\]"']+/gi;

  for (const field of rawFields) {
    for (const match of field.matchAll(urlRe)) {
      const cleaned = match[0].replace(/[.,;:!?]+$/, '');
      if (!cleaned || cleaned.includes('drive.google.com')) continue;
      try {
        const parsed = new URL(cleaned);
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
          urls.add(cleaned);
        }
      } catch {
        // Ignore malformed URL-like fragments
      }
    }
  }

  return Array.from(urls).sort();
}

function hasExplicitOpenSignal(t: Pick<Tournament, 'registration_info' | 'registration_info_eu'>): boolean {
  return OPEN_REG_RE.test(t.registration_info || '') || OPEN_REG_RE.test(t.registration_info_eu || '');
}

/**
 * Classify tournament registration text status as missing, pending placeholder,
 * available instructions, or explicitly open / direct-linked.
 */
export function classifyRegistrationStatus(
  t: Pick<Tournament, 'registration_info' | 'registration_info_eu'>,
): RegistrationSnapshotStatus {
  const es = (t.registration_info || '').trim();
  const eu = (t.registration_info_eu || '').trim();
  if (!es && !eu) return 'missing';

  if (hasExplicitOpenSignal(t) || extractRegistrationLinks(t).length > 0) {
    return 'open';
  }
  if ((es && PENDING_REG_RE.test(es)) || (eu && PENDING_REG_RE.test(eu))) {
    return 'pending';
  }
  return 'available';
}

/**
 * Return true when a venue location is empty or still marked as unconfirmed placeholder text.
 */
export function isPlaceholderLocation(location: string | null | undefined): boolean {
  const trimmed = (location || '').trim();
  if (!trimmed) return true;
  return PLACEHOLDER_LOCATION_RE.test(trimmed);
}

export function buildTournamentSnapshot(t: Tournament): TournamentSnapshot {
  const trimmedTime = (t.time_start || '').trim();
  const trimmedLoc = (t.location || '').trim();
  return {
    snapshotVersion: CURRENT_SNAPSHOT_VERSION,
    regOpen: t.reg_open || null,
    regDeadline: t.reg_deadline || null,
    hasRegInfo: Boolean((t.registration_info || '').trim() || (t.registration_info_eu || '').trim()),
    regStatus: classifyRegistrationStatus(t),
    regOpenSignal: hasExplicitOpenSignal(t),
    regUrls: extractRegistrationLinks(t),
    hasBases: cleanPublicUrlPresent(t.bases_url),
    hasChessResults: Boolean(normalizeChessResultsUrl(t.chess_results_url)),
    participantsCount: t.field_stats?.participants_count ?? 0,
    hasBirthYears: hasBirthYears(t),
    hasLiveUrl: cleanPublicUrlPresent(t.live_url),
    ageDataComplete: Boolean(t.age_data_complete),
    eloConfirmed: t.elo_rated !== null && t.elo_rated !== undefined,
    hasTimeStart: Boolean(trimmedTime),
    timeStart: trimmedTime || null,
    hasLocation: Boolean(trimmedLoc),
    locationConfirmed: Boolean(trimmedLoc) && !isPlaceholderLocation(trimmedLoc),
    hasFee: Boolean((t.fee || '').trim()),
  };
}

export function parseTournamentSnapshot(rawJson: string): TournamentSnapshot | null {
  try {
    const obj = JSON.parse(rawJson) as Partial<TournamentSnapshot> | null;
    if (!obj || typeof obj !== 'object') return null;

    const regStatus =
      typeof obj.regStatus === 'string' && REG_STATUS_SET.has(obj.regStatus as RegistrationSnapshotStatus)
        ? (obj.regStatus as RegistrationSnapshotStatus)
        : undefined;
    const regUrls = Array.isArray(obj.regUrls)
      ? obj.regUrls.filter((u): u is string => typeof u === 'string' && u.length > 0).sort()
      : undefined;
    const hasTimeStartField = 'timeStart' in obj;
    const timeStart = hasTimeStartField
      ? typeof obj.timeStart === 'string' && obj.timeStart.trim()
        ? obj.timeStart.trim()
        : null
      : undefined;

    return {
      snapshotVersion: typeof obj.snapshotVersion === 'number' ? obj.snapshotVersion : 1,
      regOpen: typeof obj.regOpen === 'string' ? obj.regOpen : null,
      regDeadline: typeof obj.regDeadline === 'string' ? obj.regDeadline : null,
      hasRegInfo: Boolean(obj.hasRegInfo),
      regStatus,
      regOpenSignal: typeof obj.regOpenSignal === 'boolean' ? obj.regOpenSignal : undefined,
      regUrls,
      hasBases: Boolean(obj.hasBases),
      hasChessResults: Boolean(obj.hasChessResults),
      participantsCount: typeof obj.participantsCount === 'number' ? obj.participantsCount : 0,
      hasBirthYears: Boolean(obj.hasBirthYears),
      hasLiveUrl: Boolean(obj.hasLiveUrl),
      ageDataComplete: Boolean(obj.ageDataComplete),
      eloConfirmed: Boolean(obj.eloConfirmed),
      hasTimeStart: Boolean(obj.hasTimeStart),
      timeStart,
      hasLocation: Boolean(obj.hasLocation),
      locationConfirmed: typeof obj.locationConfirmed === 'boolean' ? obj.locationConfirmed : undefined,
      hasFee: Boolean(obj.hasFee),
    };
  } catch {
    return null;
  }
}

/**
 * Upgrade a v1 stored watch snapshot with missing v2 baseline fields from the current
 * tournament state without overwriting existing v1 baseline history or firing alerts.
 */
export function upgradeLegacySnapshot(
  baseline: TournamentSnapshot,
  current: TournamentSnapshot,
): TournamentSnapshot | null {
  if ((baseline.snapshotVersion ?? 1) >= CURRENT_SNAPSHOT_VERSION) {
    return null;
  }
  return {
    ...baseline,
    snapshotVersion: CURRENT_SNAPSHOT_VERSION,
    regStatus: baseline.regStatus ?? current.regStatus,
    regOpenSignal: baseline.regOpenSignal ?? current.regOpenSignal,
    regUrls: baseline.regUrls ?? current.regUrls,
    timeStart: baseline.timeStart !== undefined ? baseline.timeStart : current.timeStart,
    locationConfirmed: baseline.locationConfirmed ?? current.locationConfirmed,
  };
}

export function detectContestAlertEvents(params: {
  baseline: TournamentSnapshot;
  current: TournamentSnapshot;
  tournament: Pick<Tournament, 'date_start'>;
  triggers: AlertTrigger[];
  todayISO: string;
  watchCreatedDateISO: string;
}): ContestAlertEvent[] {
  const { baseline, current, tournament, triggers, todayISO, watchCreatedDateISO } = params;

  // Hard stop at contest start: never alert on or after date_start.
  if (!tournament.date_start || tournament.date_start <= todayISO) {
    return [];
  }

  const triggerSet = new Set<AlertTrigger>(triggers);
  const events: ContestAlertEvent[] = [];

  if (triggerSet.has('registration')) {
    let firedRegOpenReached = false;
    if (
      current.regOpen &&
      current.regOpen >= watchCreatedDateISO &&
      current.regOpen <= todayISO &&
      addDaysISO(current.regOpen, 2) >= todayISO
    ) {
      firedRegOpenReached = true;
      events.push({
        trigger: 'registration',
        kind: 'reg_open_reached',
        eventKey: `reg_open_reached:${current.regOpen}`,
      });
    }

    const regOpenedViaText =
      baseline.regStatus !== undefined &&
      ((baseline.regStatus === 'pending' &&
        (current.regStatus === 'available' || current.regStatus === 'open')) ||
        (baseline.regOpenSignal === false && current.regOpenSignal === true));
    const addedRegUrls =
      baseline.regUrls !== undefined && current.regUrls
        ? current.regUrls.filter((u) => !baseline.regUrls!.includes(u))
        : [];
    const regInfoFirstPublished =
      !baseline.hasRegInfo && current.hasRegInfo && current.regStatus !== 'pending';

    if (regOpenedViaText) {
      if (!firedRegOpenReached) {
        events.push({
          trigger: 'registration',
          kind: 'reg_opened',
          eventKey: 'reg_opened',
        });
      }
    } else if (addedRegUrls.length > 0 && baseline.hasRegInfo) {
      if (!firedRegOpenReached) {
        events.push({
          trigger: 'registration',
          kind: 'reg_link_published',
          eventKey: `reg_link_published:${addedRegUrls[0]}`,
        });
      }
    } else if (regInfoFirstPublished) {
      events.push({
        trigger: 'registration',
        kind: 'reg_info_published',
        eventKey: 'reg_info_published',
      });
    }

    if (!baseline.hasBases && current.hasBases) {
      events.push({
        trigger: 'registration',
        kind: 'bases_published',
        eventKey: 'bases_published',
      });
    }
    if (!baseline.regDeadline && current.regDeadline && current.regDeadline >= todayISO) {
      events.push({
        trigger: 'registration',
        kind: 'reg_deadline_published',
        eventKey: `reg_deadline_published:${current.regDeadline}`,
      });
    }
    if (
      current.regDeadline &&
      current.regDeadline >= todayISO &&
      current.regDeadline <= addDaysISO(todayISO, 2) &&
      watchCreatedDateISO < current.regDeadline
    ) {
      events.push({
        trigger: 'registration',
        kind: 'reg_closing_soon',
        eventKey: `reg_closing_soon:${current.regDeadline}`,
      });
    }
  }

  if (triggerSet.has('roster')) {
    if (baseline.participantsCount === 0 && current.participantsCount > 0) {
      events.push({
        trigger: 'roster',
        kind: 'roster_published',
        eventKey: 'roster_published',
      });
    } else if (!baseline.hasChessResults && current.hasChessResults && current.participantsCount === 0) {
      events.push({
        trigger: 'roster',
        kind: 'chess_results_linked',
        eventKey: 'chess_results_linked',
      });
    }
  }

  if (triggerSet.has('details')) {
    if (!baseline.ageDataComplete && current.ageDataComplete) {
      events.push({
        trigger: 'details',
        kind: 'details_confirmed',
        eventKey: 'details_confirmed:age',
      });
    }
    if (!baseline.eloConfirmed && current.eloConfirmed) {
      events.push({
        trigger: 'details',
        kind: 'details_confirmed',
        eventKey: 'details_confirmed:elo',
      });
    }
    if (!baseline.hasTimeStart && current.hasTimeStart) {
      events.push({
        trigger: 'details',
        kind: 'schedule_or_venue_added',
        eventKey: 'schedule_or_venue_added:time',
      });
    } else if (
      baseline.timeStart !== undefined &&
      baseline.timeStart !== null &&
      current.timeStart !== null &&
      current.timeStart !== undefined &&
      baseline.timeStart !== current.timeStart
    ) {
      events.push({
        trigger: 'details',
        kind: 'schedule_or_venue_added',
        eventKey: `schedule_or_venue_added:time:${current.timeStart}`,
      });
    }
    const currentLocConfirmed = current.locationConfirmed ?? current.hasLocation;
    if (
      (!baseline.hasLocation && currentLocConfirmed) ||
      (baseline.locationConfirmed === false && currentLocConfirmed)
    ) {
      events.push({
        trigger: 'details',
        kind: 'schedule_or_venue_added',
        eventKey: 'schedule_or_venue_added:location',
      });
    }
    if (!baseline.hasFee && current.hasFee) {
      events.push({
        trigger: 'details',
        kind: 'schedule_or_venue_added',
        eventKey: 'schedule_or_venue_added:fee',
      });
    }
    if (!baseline.hasLiveUrl && current.hasLiveUrl) {
      events.push({
        trigger: 'details',
        kind: 'live_url_published',
        eventKey: 'live_url_published',
      });
    }
  }

  return events;
}
