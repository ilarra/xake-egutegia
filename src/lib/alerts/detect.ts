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
  TournamentSnapshot,
} from './types';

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

export function buildTournamentSnapshot(t: Tournament): TournamentSnapshot {
  return {
    regOpen: t.reg_open || null,
    regDeadline: t.reg_deadline || null,
    hasRegInfo: Boolean((t.registration_info || '').trim() || (t.registration_info_eu || '').trim()),
    hasBases: cleanPublicUrlPresent(t.bases_url),
    hasChessResults: Boolean(normalizeChessResultsUrl(t.chess_results_url)),
    participantsCount: t.field_stats?.participants_count ?? 0,
    hasBirthYears: hasBirthYears(t),
    hasLiveUrl: cleanPublicUrlPresent(t.live_url),
    ageDataComplete: Boolean(t.age_data_complete),
    eloConfirmed: t.elo_rated !== null && t.elo_rated !== undefined,
    hasTimeStart: Boolean((t.time_start || '').trim()),
    hasLocation: Boolean((t.location || '').trim()),
    hasFee: Boolean((t.fee || '').trim()),
  };
}

export function parseTournamentSnapshot(rawJson: string): TournamentSnapshot | null {
  try {
    const obj = JSON.parse(rawJson) as Partial<TournamentSnapshot> | null;
    if (!obj || typeof obj !== 'object') return null;
    return {
      regOpen: typeof obj.regOpen === 'string' ? obj.regOpen : null,
      regDeadline: typeof obj.regDeadline === 'string' ? obj.regDeadline : null,
      hasRegInfo: Boolean(obj.hasRegInfo),
      hasBases: Boolean(obj.hasBases),
      hasChessResults: Boolean(obj.hasChessResults),
      participantsCount: typeof obj.participantsCount === 'number' ? obj.participantsCount : 0,
      hasBirthYears: Boolean(obj.hasBirthYears),
      hasLiveUrl: Boolean(obj.hasLiveUrl),
      ageDataComplete: Boolean(obj.ageDataComplete),
      eloConfirmed: Boolean(obj.eloConfirmed),
      hasTimeStart: Boolean(obj.hasTimeStart),
      hasLocation: Boolean(obj.hasLocation),
      hasFee: Boolean(obj.hasFee),
    };
  } catch {
    return null;
  }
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
    if (
      current.regOpen &&
      current.regOpen >= watchCreatedDateISO &&
      current.regOpen <= todayISO &&
      addDaysISO(current.regOpen, 2) >= todayISO
    ) {
      events.push({
        trigger: 'registration',
        kind: 'reg_open_reached',
        eventKey: `reg_open_reached:${current.regOpen}`,
      });
    }
    if (!baseline.hasRegInfo && current.hasRegInfo) {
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
    }
    if (!baseline.hasLocation && current.hasLocation) {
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
