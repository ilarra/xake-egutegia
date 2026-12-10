import { describe, expect, it } from 'vitest';
import { getHolidayBadgeDetail, getHolidayBadgeText, getTournamentHolidayBadge } from '../src/lib/holidays';

describe('location-scoped regional & provincial holidays, puentes & school breaks', () => {
  it('scoping school breaks to the event province avoids cross-border leakage', () => {
    // 2026-12-26 is Christmas school break in Gipuzkoa
    const gipuzkoaXmas = getTournamentHolidayBadge({
      date_start: '2026-12-26',
      date_end: '2026-12-26',
      province: 'Gipuzkoa',
    });
    expect(gipuzkoaXmas).not.toBeNull();
    expect(gipuzkoaXmas?.kind).toBe('school_break');
    expect(getHolidayBadgeText(gipuzkoaXmas!, 'eu')).toBe('Gabonak Gipuzkoan');
    expect(getHolidayBadgeText(gipuzkoaXmas!, 'es')).toBe('Navidad en Gipuzkoa');
    expect(getHolidayBadgeDetail(gipuzkoaXmas!, 'eu')).toContain('Eskola-oporrak Gipuzkoan');

    // 2027-05-09 in Araba MUST NOT show Iparralde's Pont de l'Ascension break
    expect(
      getTournamentHolidayBadge({
        date_start: '2027-05-09',
        date_end: '2027-05-09',
        province: 'Araba',
      }),
    ).toBeNull();

    // 2027-05-09 in Iparralde DOES show Iparralde's Ascension school break
    const iparraldeMay = getTournamentHolidayBadge({
      date_start: '2027-05-09',
      date_end: '2027-05-09',
      province: 'Iparralde',
    });
    expect(iparraldeMay).not.toBeNull();
    expect(iparraldeMay?.kind).toBe('school_break');
    expect(getHolidayBadgeText(iparraldeMay!, 'eu')).toContain('Iparraldean');
    expect(getHolidayBadgeText(iparraldeMay!, 'es')).toContain('en Iparralde');
  });

  it('matches Iparralde-only school break only for Iparralde events', () => {
    expect(
      getTournamentHolidayBadge({
        date_start: '2027-02-20',
        date_end: '2027-02-21',
        province: 'Gipuzkoa',
      }),
    ).toBeNull();

    const iparraldeWinter = getTournamentHolidayBadge({
      date_start: '2027-02-20',
      date_end: '2027-02-21',
      province: 'Iparralde',
    });
    expect(iparraldeWinter).not.toBeNull();
    expect(iparraldeWinter?.kind).toBe('school_break');
    expect(getHolidayBadgeText(iparraldeWinter!, 'eu')).toBe('Neguko oporrak Iparraldean');
    expect(getHolidayBadgeText(iparraldeWinter!, 'es')).toBe('Vacaciones de invierno en Iparralde');
  });

  it('flags provincial patron holidays strictly for their own province (San Prudencio / San Ignacio)', () => {
    const arabaPatron = getTournamentHolidayBadge({
      date_start: '2027-04-28',
      date_end: '2027-04-28',
      province: 'Araba',
    });
    expect(arabaPatron).not.toBeNull();
    expect(arabaPatron?.kind).toBe('public_holiday');
    expect(getHolidayBadgeText(arabaPatron!, 'eu')).toBe('Jaieguna Araban · San Prudentzio');
    expect(getHolidayBadgeText(arabaPatron!, 'es')).toBe('Festivo en Álava · San Prudencio');

    expect(
      getTournamentHolidayBadge({
        date_start: '2027-04-28',
        date_end: '2027-04-28',
        province: 'Gipuzkoa',
      }),
    ).toBeNull();

    const gipuzkoaPatron = getTournamentHolidayBadge({
      date_start: '2027-07-31',
      date_end: '2027-07-31',
      province: 'Gipuzkoa',
    });
    expect(gipuzkoaPatron).not.toBeNull();
    expect(getHolidayBadgeText(gipuzkoaPatron!, 'eu')).toBe('Jaieguna Gipuzkoan · San Inazio');
  });

  it('scopes Nafarroa-only public holiday (Dec 3 San Francisco Javier) to Nafarroa', () => {
    const nafarroaDay = getTournamentHolidayBadge({
      date_start: '2026-12-03',
      date_end: '2026-12-03',
      province: 'Nafarroa',
    });
    expect(nafarroaDay).not.toBeNull();
    expect(nafarroaDay?.kind).toBe('public_holiday');
    expect(getHolidayBadgeText(nafarroaDay!, 'eu')).toBe('Jaieguna Nafarroan · Frantzisko Xabierkoa');
    expect(getHolidayBadgeText(nafarroaDay!, 'es')).toBe('Festivo en Navarra · San Francisco Javier');

    expect(
      getTournamentHolidayBadge({
        date_start: '2026-12-03',
        date_end: '2026-12-03',
        province: 'Gipuzkoa',
      }),
    ).toBeNull();
  });

  it('labels puentes in relation to event location', () => {
    const decPuente = getTournamentHolidayBadge({
      date_start: '2026-12-05',
      date_end: '2026-12-05',
      province: 'Bizkaia',
    });
    expect(decPuente).not.toBeNull();
    expect(decPuente?.kind).toBe('puente');
    expect(getHolidayBadgeText(decPuente!, 'eu')).toBe('Abenduko zubia Bizkaian');
    expect(getHolidayBadgeText(decPuente!, 'es')).toBe('Puente de diciembre en Bizkaia');

    const mayPuente = getTournamentHolidayBadge({
      date_start: '2026-05-02',
      date_end: '2026-05-03',
      province: 'Araba',
    });
    expect(mayPuente).not.toBeNull();
    expect(mayPuente?.kind).toBe('puente');
    expect(getHolidayBadgeText(mayPuente!, 'eu')).toBe('Maiatzeko zubia Araban');
    expect(getHolidayBadgeText(mayPuente!, 'es')).toBe('Puente de mayo en Álava');
  });

  it('returns null on regular weekends or unknown provinces', () => {
    expect(
      getTournamentHolidayBadge({
        date_start: '2026-12-13',
        date_end: '2026-12-13',
        province: 'Gipuzkoa',
      }),
    ).toBeNull();
    expect(
      getTournamentHolidayBadge({
        date_start: '2026-12-26',
        date_end: '2026-12-26',
        province: 'Unknown',
      }),
    ).toBeNull();
  });
});
