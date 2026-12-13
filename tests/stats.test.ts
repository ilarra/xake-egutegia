import { describe, expect, it } from 'vitest';
import {
  buildLiveTrackingUrl,
  formatBasqueYearInessive,
  formatCurrentParticipants,
  formatPreviousEdition,
  formatStatsPlainText,
  getLiveTrackingLinks,
  getTopFinisherGroups,
  hasBirthYears,
  hasTopFinishers,
  hasVisibleStats,
  normalizeChessResultsUrl,
  renderBirthYearsCardHtml,
  renderBirthYearsDetailHtml,
  renderFieldStatsHtml,
  renderTopFinishersHtml,
  summarizeBirthYears,
} from '../src/lib/stats';
import type { FieldStats, PreviousEdition, TopFinisher } from '../src/lib/types';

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
    expect(htmlEu).toContain('<a class="prev-edition-stat prev-edition-link" href="https://chess-results.com/tnr1319935.aspx?lan=2"');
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
    expect(inlineEu).toContain('Benjamina 22</a> · <a class="field-section-link" href="https://chess-results.com/tnr1557358.aspx?lan=2"');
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

describe('top 5 final standings rendering', () => {
  const singleTop: TopFinisher[] = [
    { rank: 1, name: 'Suarez Garcia, Carlos', title: 'IM', elo: 2467, club: 'Sestao', points: '8.5' },
    { rank: 2, name: 'Tejedor Fuente, Enrique', title: 'IM', elo: 2434, club: 'Solvay', points: '7.5' },
    { rank: 3, name: 'Becerra, Juan David', title: 'FM', elo: 2254, club: 'Deporte <Mental>', points: '7.5' },
    { rank: 4, name: 'Perez, Amaia', elo: 2010, club: 'Gros X.T.', points: '7' },
    { rank: 5, name: 'Arana, Iker', club: 'Oñati', points: '6.5' },
  ];

  const singleStats: FieldStats = {
    ...SAMPLE_FIELD_STATS,
    top_finishers: singleTop,
  };

  it('detects and groups single-section and multi-section top finishers', () => {
    expect(hasTopFinishers({ field_stats: SAMPLE_FIELD_STATS, chess_results_url: null })).toBe(false);
    expect(hasTopFinishers({ field_stats: singleStats, chess_results_url: 'https://s4.chess-results.com/tnr1356330.aspx?lan=2' })).toBe(true);

    const groups = getTopFinisherGroups({
      field_stats: singleStats,
      chess_results_url: 'https://s4.chess-results.com/tnr1356330.aspx?lan=2',
    });
    expect(groups).toHaveLength(1);
    expect(groups[0].label).toBeNull();
    expect(groups[0].finishers).toHaveLength(5);
  });

  it('renders single-section detail standings in EU/ES with titles, ratings, clubs, escaping, and link', () => {
    const htmlEu = renderTopFinishersHtml(
      { field_stats: singleStats, chess_results_url: 'https://s4.chess-results.com/tnr1356330.aspx?lan=2' },
      'eu',
      { variant: 'detail' },
    );
    expect(htmlEu).toContain('Sailkapena (Top 5)');
    expect(htmlEu).toContain('Sailkapen osoa →');
    expect(htmlEu).toContain('<span class="standings-rank rank-1">1</span>');
    expect(htmlEu).toContain('<span class="standings-title">IM</span>');
    expect(htmlEu).toContain('Suarez Garcia, Carlos');
    expect(htmlEu).toContain('Sestao · 2467');
    expect(htmlEu).toContain('Deporte &lt;Mental&gt; · 2254');
    expect(htmlEu).toContain('8.5 pt');

    const htmlEs = renderTopFinishersHtml(
      { field_stats: singleStats, chess_results_url: 'https://s4.chess-results.com/tnr1356330.aspx?lan=2' },
      'es',
      { variant: 'detail' },
    );
    expect(htmlEs).toContain('Clasificación (Top 5)');
    expect(htmlEs).toContain('Clasificación completa →');
  });

  it('renders single-section card standings directly without collapsible details', () => {
    const html = renderTopFinishersHtml(
      { field_stats: singleStats, chess_results_url: null },
      'eu',
      { variant: 'card' },
    );
    expect(html).toContain('class="card-standings"');
    expect(html).not.toContain('<details');
    expect(html).toContain('Suarez Garcia, Carlos');
    expect(html).toContain('Arana, Iker');
  });

  it('renders multi-section detail grid and collapsible card preview with localized section names', () => {
    const multiStandingsStats: FieldStats = {
      participants_count: 35,
      fide_federated_pct: 20,
      fide_elo_pct: 15,
      elo_avg: 1550,
      elo_min: 1456,
      elo_max: 1700,
      checked_at: '2026-12-12',
      sections: [
        {
          label: 'Sub-12 A',
          participants_count: 20,
          chess_results_url: 'https://s4.chess-results.com/tnr1533944.aspx?lan=2',
          top_finishers: [
            { rank: 1, name: 'MATA BALDO, Erik', elo: 1546, club: 'Bidasoa Xake', points: '5' },
          ],
        },
        {
          label: 'Debutantes',
          participants_count: 15,
          chess_results_url: 'https://s4.chess-results.com/tnr1533946.aspx?lan=2',
          top_finishers: [
            { rank: 1, name: 'PRIETO IGLESIAS, Iker', club: 'Gambito Riojano', points: '6' },
          ],
        },
      ],
    };

    const detailEu = renderTopFinishersHtml(
      { field_stats: multiStandingsStats, chess_results_url: 'https://s4.chess-results.com/tnr1533944.aspx?lan=2' },
      'eu',
      { variant: 'detail', bilingualHubAttrs: true },
    );
    expect(detailEu).toContain('class="standings-grid"');
    expect(detailEu).toContain('Hasiberriak</a>');
    expect(detailEu).toContain('data-hub-es="Debutantes"');
    expect(detailEu).toContain('MATA BALDO, Erik');

    const cardEs = renderTopFinishersHtml(
      { field_stats: multiStandingsStats, chess_results_url: null },
      'es',
      { variant: 'card', bilingualHubAttrs: true },
    );
    expect(cardEs).toContain('<details class="card-standings card-standings-details">');
    expect(cardEs).toContain('Top 5 (2 categorías)');
    expect(cardEs).toContain('data-hub-eu="Top 5 (2 maila)"');
    expect(cardEs).toContain('Sub-12 A: MATA BALDO, Erik · Debutantes: PRIETO IGLESIAS, Iker');
  });

  it('handles team standings cleanly without optional player metadata', () => {
    const teamStats: FieldStats = {
      participants_count: 20,
      participants_unit: 'teams',
      fide_federated_pct: null,
      fide_elo_pct: null,
      elo_avg: null,
      elo_min: null,
      elo_max: null,
      checked_at: '2026-12-12',
      top_finishers: [
        { rank: 1, name: 'San Viator', elo: 2064, points: '46.5' },
        { rank: 2, name: 'Martintxo A', elo: 2078, points: '44' },
      ],
    };
    const html = renderTopFinishersHtml({ field_stats: teamStats, chess_results_url: null }, 'eu', { variant: 'detail' });
    expect(html).toContain('San Viator');
    expect(html).toContain('46.5 pt');
    expect(html).not.toContain('standings-title');
  });
});

describe('birth year breakdowns', () => {
  const baseStats = (overrides: Partial<FieldStats>): FieldStats => ({
    participants_count: 0,
    fide_federated_pct: null,
    fide_elo_pct: null,
    elo_avg: null,
    elo_min: null,
    elo_max: null,
    checked_at: '2026-12-12T10:00:00Z',
    ...overrides,
  });

  const youthStats = baseStats({
    participants_count: 20,
    birth_years: { '2014': 2, '2015': 5, '2016': 8, '2017': 3 },
  });

  it('detects available birth years and keeps exact buckets for <= 10 years', () => {
    expect(hasBirthYears({ field_stats: null })).toBe(false);
    expect(hasBirthYears({ field_stats: baseStats({ participants_count: 10, birth_years: {} }) })).toBe(false);
    expect(hasBirthYears({ field_stats: youthStats })).toBe(true);

    const summary = summarizeBirthYears(youthStats.birth_years!, 2026);
    expect(summary.knownTotal).toBe(18);
    expect(summary.maxBucketCount).toBe(8);
    expect(summary.buckets.map((b) => [b.label, b.count])).toEqual([
      ['2014', 2],
      ['2015', 5],
      ['2016', 8],
      ['2017', 3],
    ]);
  });

  it('groups adult cohorts into decades while keeping exact youth years when > 10 years', () => {
    const openYears: Record<string, number> = {
      '1965': 2,
      '1978': 3,
      '1984': 4,
      '1995': 5,
      '2003': 2,
      '2008': 1,
      '2010': 3,
      '2012': 4,
      '2014': 2,
      '2016': 6,
      '2017': 1,
    };
    const summary = summarizeBirthYears(openYears, 2026);
    expect(summary.knownTotal).toBe(33);
    expect(summary.buckets.map((b) => [b.label, b.count])).toEqual([
      ['≤1979', 5],
      ['1980–89', 4],
      ['1990–99', 5],
      ['2000–2008', 3],
      ['2010', 3],
      ['2012', 4],
      ['2014', 2],
      ['2016', 6],
      ['2017', 1],
    ]);
  });

  it('renders detail histogram and partial coverage note only when incomplete', () => {
    const partialEu = renderBirthYearsDetailHtml(
      { field_stats: youthStats, date_start: '2026-12-20' },
      'eu',
    );
    expect(partialEu).toContain('birth-years-panel');
    expect(partialEu).toContain('18/20');

    const fullEs = renderBirthYearsDetailHtml(
      { field_stats: { ...youthStats, participants_count: 18 }, date_start: '2026-12-20' },
      'es',
    );
    expect(fullEs).toContain('birth-years-panel');
    expect(fullEs).not.toContain('detail-subnote');
  });

  it('renders compact card chips, hub bilingual attributes, and cohort highlighting', () => {
    const plainEu = renderBirthYearsCardHtml(
      { field_stats: youthStats, date_start: '2026-12-20' },
      'eu',
      { bilingualHubAttrs: true },
    );
    expect(plainEu).toContain('data-hub-eu="Jaiotze-urteak:"');
    expect(plainEu).toContain('data-hub-es="Nacidos:"');
    expect(plainEu).toContain('2016 <strong>8</strong>');

    const matchPeers = renderBirthYearsCardHtml(
      { field_stats: youthStats, date_start: '2026-12-20' },
      'es',
      { highlightYear: 2016 },
    );
    expect(matchPeers).toContain('birth-year-match has-peers');
    expect(matchPeers).toContain('<strong>2016: 8</strong>');
    expect(matchPeers).toContain('2015–2017: 16');
    expect(matchPeers).toContain('birth-year-chip is-match');

    const matchNearby = renderBirthYearsCardHtml(
      { field_stats: youthStats, date_start: '2026-12-20' },
      'es',
      { highlightYear: 2018 },
    );
    expect(matchNearby).toContain('birth-year-match has-nearby');
    expect(matchNearby).toContain('<strong>2018: 0</strong>');

    const matchEmpty = renderBirthYearsCardHtml(
      { field_stats: youthStats, date_start: '2026-12-20' },
      'es',
      { highlightYear: 2010 },
    );
    expect(matchEmpty).toContain('birth-year-match is-empty');

    const mixedStats = baseStats({
      participants_count: 50,
      birth_years: {
        '1975': 2,
        '1985': 3,
        '2011': 4,
        '2012': 6,
        '2013': 7,
        '2014': 5,
        '2015': 8,
        '2016': 9,
      },
    });
    const collapsedEu = renderBirthYearsCardHtml(
      { field_stats: mixedStats, date_start: '2026-12-20' },
      'eu',
    );
    expect(collapsedEu).toContain('&lt;18: 39');
    expect(collapsedEu).toContain('≤1985 <strong>5</strong>');
    expect(collapsedEu).toContain('2016 <strong>9</strong>');
    expect(collapsedEu).not.toContain('2011 <strong>4</strong>');
  });
});

describe('live tracking links', () => {
  it('normalizes shard-pinned Chess-Results URLs to canonical chess-results.com', () => {
    expect(normalizeChessResultsUrl('https://s4.chess-results.com/tnr1557358.aspx?lan=2')).toBe(
      'https://chess-results.com/tnr1557358.aspx?lan=2',
    );
    expect(normalizeChessResultsUrl('http://S2.chess-results.com/tnr1557358.aspx?lan=2&SNode=S0&art=1')).toBe(
      'https://chess-results.com/tnr1557358.aspx?lan=2&art=1',
    );
    expect(normalizeChessResultsUrl('https://info64.org/torneo-ejemplo')).toBe(
      'https://info64.org/torneo-ejemplo',
    );
    expect(normalizeChessResultsUrl('https://drive.google.com/file/d/abc')).toBeNull();
    expect(normalizeChessResultsUrl(null)).toBeNull();
  });

  it('converts Chess-Results and Info64 URLs to canonical standings deep links', () => {
    expect(buildLiveTrackingUrl('https://s2.chess-results.com/tnr123456.aspx?lan=2')).toBe(
      'https://chess-results.com/tnr123456.aspx?lan=2&art=1',
    );
    expect(buildLiveTrackingUrl('https://s2.chess-results.com/tnr123456.aspx?lan=2&art=0')).toBe(
      'https://chess-results.com/tnr123456.aspx?lan=2&art=1',
    );
    expect(buildLiveTrackingUrl('https://s2.chess-results.com/tnr123456.aspx?lan=2&art=0', 'teams')).toBe(
      'https://chess-results.com/tnr123456.aspx?lan=2&art=46',
    );
    expect(buildLiveTrackingUrl('https://info64.org/torneo-ejemplo')).toBe(
      'https://info64.org/torneo-ejemplo/standings',
    );
    expect(buildLiveTrackingUrl('https://info64.org/torneo-ejemplo/standings')).toBe(
      'https://info64.org/torneo-ejemplo/standings',
    );
    expect(buildLiveTrackingUrl('https://info64.org/team/torneo-ejemplo')).toBe(
      'https://info64.org/team/torneo-ejemplo/standings',
    );
    expect(buildLiveTrackingUrl('https://example.com/torneo')).toBe('https://example.com/torneo');
    expect(buildLiveTrackingUrl('https://drive.google.com/file/d/abc')).toBeNull();
    expect(buildLiveTrackingUrl(null)).toBeNull();
  });

  it('collects standings, broadcast, and live section links and rewrites field_stats links when live', () => {
    const multiSectionStats: FieldStats = {
      participants_count: 60,
      fide_federated_pct: null,
      fide_elo_pct: null,
      elo_avg: null,
      elo_min: null,
      elo_max: null,
      checked_at: '2026-12-12T10:00:00Z',
      sections: [
        { label: 'Sub-10', participants_count: 30, chess_results_url: 'https://s1.chess-results.com/tnr111.aspx?lan=2&art=0' },
        { label: 'Sub-14', participants_count: 30, chess_results_url: 'https://s1.chess-results.com/tnr222.aspx?lan=2&art=0' },
      ],
    };

    const links = getLiveTrackingLinks({
      chess_results_url: 'https://s1.chess-results.com/tnr111.aspx?lan=2',
      live_url: 'https://www.chess.com/es/events/open-ejemplo',
      field_stats: multiSectionStats,
    });
    expect(links.standingsUrl).toBe('https://chess-results.com/tnr111.aspx?lan=2&art=1');
    expect(links.broadcastUrl).toBe('https://www.chess.com/es/events/open-ejemplo');
    expect(links.sections).toEqual([
      { label: 'Sub-10', url: 'https://chess-results.com/tnr111.aspx?lan=2&art=1' },
      { label: 'Sub-14', url: 'https://chess-results.com/tnr222.aspx?lan=2&art=1' },
    ]);

    const liveHtml = renderFieldStatsHtml(
      { field_stats: multiSectionStats, previous_edition: null },
      'es',
      { sectionsStyle: 'chips', isLive: true },
    );
    expect(liveHtml).toContain('art=1');
    expect(liveHtml).not.toContain('art=0');

    const preEventHtml = renderFieldStatsHtml(
      { field_stats: multiSectionStats, previous_edition: null },
      'es',
      { sectionsStyle: 'inline', isLive: false },
    );
    expect(preEventHtml).toContain('art=0');
  });
});
