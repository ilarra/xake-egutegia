import { describe, expect, it } from 'vitest';
import {
  formatBasqueYearInessive,
  formatCurrentParticipants,
  formatPreviousEdition,
  formatStatsPlainText,
  hasVisibleStats,
  renderFieldStatsHtml,
} from '../src/lib/stats';
import type { FieldStats, PreviousEdition } from '../src/lib/types';

const SAMPLE_FIELD_STATS: FieldStats = {
  participants_count: 117,
  fide_federated_pct: 35.1,
  fide_elo_pct: 22.8,
  elo_avg: 1688,
  elo_min: 1416,
  elo_max: 2239,
  checked_at: '2026-12-08',
};

const SAMPLE_PREV: PreviousEdition = {
  year: 2025,
  participants_count: 172,
  chess_results_url: 'https://s4.chess-results.com/tnr1319935.aspx?lan=2',
};

describe('participant stats formatting (current + previous year)', () => {
  it('formats Basque year inessive suffixes accurately', () => {
    expect(formatBasqueYearInessive(2025)).toBe('2025ean');
    expect(formatBasqueYearInessive(2026)).toBe('2026an');
    expect(formatBasqueYearInessive(2024)).toBe('2024an');
    expect(formatBasqueYearInessive(2021)).toBe('2021ean');
    expect(formatBasqueYearInessive(2010)).toBe('2010ean');
    expect(formatBasqueYearInessive(2011)).toBe('2011n');
  });

  it('formats player and team counts for upcoming and past contests in EU and ES', () => {
    expect(formatCurrentParticipants(117, undefined, 'eu', false)).toBe('117 izen-emate');
    expect(formatCurrentParticipants(117, undefined, 'es', false)).toBe('117 inscritos');
    expect(formatCurrentParticipants(1, undefined, 'es', false)).toBe('1 inscrito');

    expect(formatCurrentParticipants(74, 'players', 'eu', true)).toBe('74 parte-hartzaile');
    expect(formatCurrentParticipants(74, 'players', 'es', true)).toBe('74 participantes');

    expect(formatCurrentParticipants(15, 'teams', 'eu', false)).toBe('15 talde');
    expect(formatCurrentParticipants(15, 'teams', 'es', false)).toBe('15 equipos');
    expect(formatCurrentParticipants(1, 'teams', 'es', false)).toBe('1 equipo');
  });

  it('formats previous edition compactly when alongside current count, and verbosely when standalone', () => {
    expect(formatPreviousEdition(SAMPLE_PREV, 'eu', true)).toBe('2025ean: 172');
    expect(formatPreviousEdition(SAMPLE_PREV, 'es', true)).toBe('2025: 172');

    expect(formatPreviousEdition(SAMPLE_PREV, 'eu', false)).toBe('2025ean: 172 parte-hartzaile');
    expect(formatPreviousEdition(SAMPLE_PREV, 'es', false)).toBe('2025: 172 participantes');

    const prevTeams: PreviousEdition = {
      year: 2026,
      participants_count: 8,
      participants_unit: 'teams',
      chess_results_url: null,
    };
    expect(formatPreviousEdition(prevTeams, 'eu', false)).toBe('2026an: 8 talde');
    expect(formatPreviousEdition(prevTeams, 'es', false)).toBe('2026: 8 equipos');
  });

  it('renders combined current + previous stats HTML with optional previous-year link', () => {
    const htmlEu = renderFieldStatsHtml(
      { field_stats: SAMPLE_FIELD_STATS, previous_edition: SAMPLE_PREV },
      'eu',
      { isPast: false, includeAvg: true, linkPrevious: true },
    );
    expect(htmlEu).toContain('<strong>117 izen-emate</strong>');
    expect(htmlEu).toContain('<a class="prev-edition-stat prev-edition-link" href="https://s4.chess-results.com/tnr1319935.aspx?lan=2"');
    expect(htmlEu).toContain('2025ean: 172</a>');
    expect(htmlEu).toContain('%35 federatuta');
    expect(htmlEu).toContain('%23 ELO FIDE');
    expect(htmlEu).toContain('ELO 1416–2239 (batez best. 1688)');

    const htmlEsCard = renderFieldStatsHtml(
      { field_stats: SAMPLE_FIELD_STATS, previous_edition: SAMPLE_PREV },
      'es',
      { isPast: false, linkPrevious: false },
    );
    expect(htmlEsCard).toContain('<strong>117 inscritos</strong>');
    expect(htmlEsCard).toContain('<span class="prev-edition-stat">2025: 172</span>');
  });

  it('renders previous-year count even when current field_stats is null or zero', () => {
    const zeroStats: FieldStats = {
      participants_count: 0,
      fide_federated_pct: 0,
      fide_elo_pct: 0,
      elo_avg: null,
      elo_min: null,
      elo_max: null,
      checked_at: '2026-12-08',
    };
    expect(hasVisibleStats({ field_stats: zeroStats, previous_edition: null })).toBe(false);
    expect(hasVisibleStats({ field_stats: null, previous_edition: SAMPLE_PREV })).toBe(true);

    const html = renderFieldStatsHtml({ field_stats: null, previous_edition: SAMPLE_PREV }, 'es');
    expect(html).toBe('<span class="prev-edition-stat">2025: 172 participantes</span>');
  });

  it('formats plain-text summary for newsletter digests', () => {
    expect(
      formatStatsPlainText({ field_stats: SAMPLE_FIELD_STATS, previous_edition: SAMPLE_PREV }, 'eu'),
    ).toBe('117 izen-emate · 2025ean: 172');
    expect(
      formatStatsPlainText({ field_stats: null, previous_edition: SAMPLE_PREV }, 'es'),
    ).toBe('2025: 172 participantes');
  });

  it('renders localized per-section breakdowns inline on cards and as clickable chips on detail pages', () => {
    const multiSectionStats: FieldStats = {
      participants_count: 65,
      sections: [
        { label: 'Benjamín', participants_count: 22, chess_results_url: 'https://s4.chess-results.com/tnr1557357.aspx?lan=2' },
        { label: 'Alevín', participants_count: 28, chess_results_url: 'https://s4.chess-results.com/tnr1557358.aspx?lan=2' },
        { label: 'Infantil', participants_count: 15, chess_results_url: 'https://s4.chess-results.com/tnr1557360.aspx?lan=2' },
      ],
      fide_federated_pct: 0,
      fide_elo_pct: 0,
      elo_avg: null,
      elo_min: null,
      elo_max: null,
      checked_at: '2026-12-08',
    };

    const inlineEu = renderFieldStatsHtml(
      { field_stats: multiSectionStats, previous_edition: null },
      'eu',
      { sectionsStyle: 'inline' },
    );
    expect(inlineEu).toContain('<strong>65 izen-emate</strong>');
    expect(inlineEu).toContain('<span class="field-sections-inline">');
    expect(inlineEu).toContain('Benjamina 22</a> · <a class="field-section-link" href="https://s4.chess-results.com/tnr1557358.aspx?lan=2"');
    expect(inlineEu).toContain('Alebina 28</a>');
    expect(inlineEu).toContain('Infantila 15</a>');

    const chipsEs = renderFieldStatsHtml(
      { field_stats: multiSectionStats, previous_edition: null },
      'es',
      { sectionsStyle: 'chips' },
    );
    expect(chipsEs).toContain('<div class="field-sections-chips">');
    expect(chipsEs).toContain('class="section-stat-chip section-stat-link"');
    expect(chipsEs).toContain('Benjamín <strong>22</strong></a>');
    expect(chipsEs).toContain('Alevín <strong>28</strong></a>');
    expect(chipsEs).toContain('Infantil <strong>15</strong></a>');

    expect(formatStatsPlainText({ field_stats: multiSectionStats, previous_edition: null }, 'eu')).toBe(
      '65 izen-emate (Benjamina 22 · Alebina 28 · Infantila 15)',
    );
  });
});
