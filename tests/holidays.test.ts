import { describe, expect, it } from 'vitest';
import { getHolidayBadgeDetail, getHolidayBadgeText, getTournamentHolidayBadge } from '../src/lib/holidays';

describe('regional holidays, puentes & school breaks', () => {
  it('flags Euskadi & Nafarroa Christmas school breaks in EU and ES', () => {
    const badge = getTournamentHolidayBadge({
      date_start: '2026-12-26',
      date_end: '2026-12-26',
      province: 'Gipuzkoa',
    });
    expect(badge).not.toBeNull();
    expect(badge?.kind).toBe('school_break');
    expect(badge?.regions).toEqual(['euskadi', 'nafarroa', 'iparralde']);
    expect(getHolidayBadgeText(badge!, 'eu')).toBe('Gabonak');
    expect(getHolidayBadgeText(badge!, 'es')).toBe('Navidad');
    expect(getHolidayBadgeDetail(badge!, 'eu')).toContain('Eskola-oporrak');
    expect(getHolidayBadgeDetail(badge!, 'es')).toContain('Vacaciones escolares');
  });

  it('badges Iparralde-only school winter break explicitly so Hegoalde families see Zone A', () => {
    const badge = getTournamentHolidayBadge({
      date_start: '2027-02-20',
      date_end: '2027-02-21',
      province: 'Gipuzkoa',
    });
    expect(badge).not.toBeNull();
    expect(badge?.kind).toBe('school_break');
    expect(badge?.regions).toEqual(['iparralde']);
    expect(getHolidayBadgeText(badge!, 'eu')).toBe('Iparralde oporrak');
    expect(getHolidayBadgeText(badge!, 'es')).toBe('Vacaciones Iparralde');
    expect(getHolidayBadgeDetail(badge!, 'eu')).toContain('Neguko oporrak');
  });

  it('detects puente for Constitución / Inmaculada weekend & multi-day open', () => {
    const multi = getTournamentHolidayBadge({
      date_start: '2026-12-04',
      date_end: '2026-12-08',
      province: 'Gipuzkoa',
    });
    expect(multi).not.toBeNull();
    expect(multi?.kind).toBe('puente');
    expect(getHolidayBadgeText(multi!, 'eu')).toBe('Abenduko zubia');
    expect(getHolidayBadgeText(multi!, 'es')).toBe('Puente de diciembre');

    const sat = getTournamentHolidayBadge({
      date_start: '2026-12-05',
      date_end: '2026-12-05',
      province: 'Bizkaia',
    });
    expect(sat).not.toBeNull();
    expect(sat?.kind).toBe('puente');
    expect(getHolidayBadgeText(sat!, 'es')).toBe('Puente de diciembre');
  });

  it('detects adjacent Friday/Monday public holiday puente (1 de Mayo)', () => {
    const badge = getTournamentHolidayBadge({
      date_start: '2026-05-02',
      date_end: '2026-05-03',
      province: 'Araba',
    });
    expect(badge).not.toBeNull();
    expect(badge?.kind).toBe('puente');
    expect(getHolidayBadgeText(badge!, 'eu')).toBe('Maiatzeko zubia');
    expect(getHolidayBadgeText(badge!, 'es')).toBe('Puente de mayo');
  });

  it('tags Nafarroa-only public holiday (Dec 3 San Francisco Javier) with Nafarroa/Navarra', () => {
    const badge = getTournamentHolidayBadge({
      date_start: '2026-12-03',
      date_end: '2026-12-03',
      province: 'Nafarroa',
    });
    expect(badge).not.toBeNull();
    expect(badge?.kind).toBe('public_holiday');
    expect(badge?.regions).toEqual(['nafarroa']);
    expect(getHolidayBadgeText(badge!, 'eu')).toBe('Jaieguna · Frantzisko Xabierkoa (Nafarroa)');
    expect(getHolidayBadgeText(badge!, 'es')).toBe('Festivo · San Francisco Javier (Navarra)');
  });

  it('returns null on a regular non-holiday weekend', () => {
    const badge = getTournamentHolidayBadge({
      date_start: '2026-12-13',
      date_end: '2026-12-13',
      province: 'Gipuzkoa',
    });
    expect(badge).toBeNull();
  });
});
