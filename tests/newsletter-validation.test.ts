import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SEND_DAY,
  addDaysISO,
  findNearestTownId,
  generateHexToken,
  getIsoWeekKey,
  getIsoWeekStartISO,
  getIsoWeekday,
  maskEmail,
  normalizeEmail,
  normalizeSendDay,
  savedFiltersToFilterState,
  validatePreferencesPayload,
  validateSavedFilters,
  validateSubscribePayload,
} from '../src/lib/newsletter/validation';

describe('newsletter validation & helpers', () => {
  it('normalizes and masks emails safely', () => {
    expect(normalizeEmail('  User.Name+Tag@Example.COM ')).toBe('user.name+tag@example.com');
    expect(normalizeEmail('not-an-email')).toBeNull();
    expect(normalizeEmail('a@b')).toBeNull();
    expect(normalizeEmail('')).toBeNull();
    expect(normalizeEmail(123)).toBeNull();
    expect(maskEmail('iker.larranaga@gmail.com')).toBe('ik***@gmail.com');
    expect(maskEmail('ab@xake.app')).toBe('a***@xake.app');
  });

  it('snaps custom GPS coordinates to the nearest town in TOWNS', () => {
    expect(findNearestTownId(43.263, -2.935)).toBe('bilbao');
    expect(findNearestTownId(42.8467, -2.6716)).toBe('vitoria-gasteiz');
    expect(findNearestTownId(43.0342, -2.4136)).toBe('onati');
  });

  it('validates and clamps SavedFilters while snapping customLat/customLng', () => {
    const f = validateSavedFilters({
      customLat: 43.263,
      customLng: -2.935,
      maxKm: 45,
      birthYear: 2016,
      includeOpen: false,
      eloOnly: false,
      eloType: 'fide-rapid',
      duration: 'one-day',
      extraEvilKey: 'ignored',
    });
    expect(f).toEqual({
      originId: 'bilbao',
      maxKm: 45,
      birthYear: 2016,
      includeOpen: false,
      category: null,
      eloOnly: true,
      eloType: 'fide-rapid',
      duration: 'one-day',
    });

    const state = savedFiltersToFilterState(f);
    expect(state.tab).toBe('upcoming');
    expect(state.originId).toBe('bilbao');
    expect(state.eloOnly).toBe(true);
    expect(state.eloType).toBe('fide-rapid');
    expect(state.customLat).toBeNull();
  });

  it('rejects missing consent, invalid email, and flags filled honeypot', () => {
    const noConsent = validateSubscribePayload({ email: 'a@b.es', consent: false, lang: 'eu' });
    expect(noConsent.ok).toBe(false);
    if (!noConsent.ok) expect(noConsent.honeypot).toBeFalsy();

    const badEmail = validateSubscribePayload({ email: 'bad', consent: true, lang: 'eu' });
    expect(badEmail.ok).toBe(false);

    const bot = validateSubscribePayload({
      email: 'bot@spam.es',
      consent: true,
      lang: 'eu',
      website: 'https://spam.example',
    });
    expect(bot.ok).toBe(false);
    if (!bot.ok) expect(bot.honeypot).toBe(true);

    const valid = validateSubscribePayload({
      email: 'Familia@Example.eus',
      consent: true,
      lang: 'es',
      role: 'family',
      filters: { originId: 'vitoria-gasteiz', maxKm: 75 },
    });
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.data.email).toBe('familia@example.eus');
      expect(valid.data.lang).toBe('es');
      expect(valid.data.role).toBe('family');
      expect(valid.data.sendDay).toBe(DEFAULT_SEND_DAY);
      expect(valid.data.filters.originId).toBe('vitoria-gasteiz');
      expect(valid.data.consentVersion).toBe('v1');
    }

    const customDay = validateSubscribePayload({
      email: 'Familia2@Example.eus',
      consent: true,
      lang: 'eu',
      sendDay: '5',
      filters: { originId: 'onati' },
    });
    expect(customDay.ok).toBe(true);
    if (customDay.ok) {
      expect(customDay.data.sendDay).toBe(5);
    }

    const prefsDefault = validatePreferencesPayload({
      token: 'a'.repeat(32),
      lang: 'es',
      role: 'club',
      filters: { originId: 'onati' },
    });
    expect(prefsDefault.ok).toBe(true);
    if (prefsDefault.ok) {
      expect(prefsDefault.data.sendDay).toBe(3);
    }

    const prefsCustom = validatePreferencesPayload({
      token: 'a'.repeat(32),
      lang: 'eu',
      role: null,
      sendDay: 6,
      filters: { originId: 'onati' },
    });
    expect(prefsCustom.ok).toBe(true);
    if (prefsCustom.ok) {
      expect(prefsCustom.data.sendDay).toBe(6);
    }
  });

  it('normalizes delivery weekday defaulting to Wednesday (3) and computes ISO weekday/week-start', () => {
    expect(DEFAULT_SEND_DAY).toBe(3);
    expect(normalizeSendDay(undefined)).toBe(3);
    expect(normalizeSendDay(null)).toBe(3);
    expect(normalizeSendDay(0)).toBe(3);
    expect(normalizeSendDay(8)).toBe(3);
    expect(normalizeSendDay(3.5)).toBe(3);
    expect(normalizeSendDay('abc')).toBe(3);
    expect(normalizeSendDay(1)).toBe(1);
    expect(normalizeSendDay(' 5 ')).toBe(5);
    expect(normalizeSendDay('7')).toBe(7);

    expect(getIsoWeekday('2026-12-07')).toBe(1);
    expect(getIsoWeekday('2026-12-09')).toBe(3);
    expect(getIsoWeekday('2026-12-13')).toBe(7);
    expect(getIsoWeekStartISO('2026-12-09')).toBe('2026-12-07');
    expect(getIsoWeekStartISO('2026-12-13')).toBe('2026-12-07');
    expect(getIsoWeekStartISO('2027-01-01')).toBe('2026-12-28');
  });

  it('computes consistent ISO week keys across year boundaries and generates hex tokens', () => {
    expect(getIsoWeekKey('2026-12-28')).toBe('2026-W53');
    expect(getIsoWeekKey('2026-12-29')).toBe('2026-W53');
    expect(getIsoWeekKey('2026-12-31')).toBe('2026-W53');
    expect(getIsoWeekKey('2027-01-01')).toBe('2026-W53');
    expect(getIsoWeekKey('2027-01-04')).toBe('2027-W01');
    expect(addDaysISO('2026-12-28', 7)).toBe('2027-01-04');

    const tok = generateHexToken(32);
    expect(tok).toMatch(/^[0-9a-f]{64}$/);
  });
});
