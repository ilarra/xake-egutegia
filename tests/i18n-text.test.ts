import { describe, expect, it } from 'vitest';
import {
  formatMonthHeading,
  formatTournamentSystem,
  localizedCategory,
  localizedEloText,
  localizedFee,
} from '../src/lib/text';

describe('localized formatting helpers (EU / ES)', () => {
  it('formats month headings deterministically without browser Intl fallback to English', () => {
    expect(formatMonthHeading('2026-12', 'eu')).toBe('2026ko abendua');
    expect(formatMonthHeading('2027-01', 'eu')).toBe('2027ko urtarrila');
    expect(formatMonthHeading('2027-05', 'eu')).toBe('2027ko maiatza');

    expect(formatMonthHeading('2026-12', 'es')).toBe('Diciembre 2026');
    expect(formatMonthHeading('2027-01', 'es')).toBe('Enero 2027');
  });

  it('localizes Spanish and Basque chess category labels cleanly', () => {
    expect(localizedCategory('Absoluto', 'eu')).toBe('Absolutua');
    expect(localizedCategory('Benjamín (2017-2018)', 'eu')).toBe('Benjamina (2017-2018)');
    expect(localizedCategory('Alevín (2015-2016)', 'eu')).toBe('Alebina (2015-2016)');
    expect(localizedCategory('Por equipos (4 tableros)', 'eu')).toBe('Taldeka (4 taula)');
    expect(localizedCategory('Juvenil y Cadete (2009-2015)', 'eu')).toBe('Jubenila eta Kadetea (2009-2015)');
    expect(localizedCategory('Gazteak / Juvenil', 'eu')).toBe('Gazteak');

    expect(localizedCategory('Gazteak / Juvenil', 'es')).toBe('Juvenil');
    expect(localizedCategory('Sub-16 (<16 urte)', 'es')).toBe('Sub-16 (<16 años)');
  });

  it('localizes ELO notes and free fee labels in Basque', () => {
    expect(localizedEloText({ elo_rated: true, elo_detail: 'FIDE Standard (normas)' }, 'eu')).toBe(
      'FIDE Standard (arauak)',
    );
    expect(localizedEloText({ elo_rated: false, elo_detail: 'No (Circuito Escolar FNA)' }, 'eu')).toBe(
      'Ez (NXF Eskolarteko Zirkuitua)',
    );
    expect(localizedEloText({ elo_rated: null, elo_detail: 'Por confirmar (posible FIDE Blitz)' }, 'eu')).toBe(
      'Baieztatzeke (baliteke FIDE Blitz)',
    );
    expect(localizedFee('Gratuita', 'eu')).toBe('Doan');
    expect(localizedFee('Gratuita', 'es')).toBe('Gratuita');
  });

  it('avoids duplicate time control prefix in tournament system label', () => {
    expect(formatTournamentSystem('classical', "Clásico, suizo 6 rondas, 60'+30\"", 'es')).toBe(
      "Clásico, suizo 6 rondas, 60'+30\"",
    );
    expect(formatTournamentSystem('classical', "Klasikoa, suitzarra 6 txanda", 'eu')).toBe(
      'Klasikoa, suitzarra 6 txanda',
    );
    expect(formatTournamentSystem('rapid', "Suizo 6 rondas, 10'+5\"", 'es')).toBe(
      "Rápidas, Suizo 6 rondas, 10'+5\"",
    );
  });
});
