import { describe, expect, it } from 'vitest';
import { validateExtendedRecord } from '../scripts/build-dataset.mjs';
import {
  classifyExtendedCandidate,
  extractAgeEligibility,
  extractSectionSignature,
  jaccardSimilarity,
  mapTimeControl,
  normalizeText,
  tokenizeTitle,
} from '../scripts/extended/classify.mjs';
import {
  dedupeAgainstLocal,
  mergeCrossSource,
  normalizeCompareUrl,
  sourceUrlPriority,
  toExtendedTournamentRecord,
} from '../scripts/extended/dedupe.mjs';

const TODAY = '2026-12-30';
const MAX_DATE = '2027-12-30';

function makeCandidate(overrides: Record<string, unknown> = {}) {
  return {
    source: 'fide',
    title: 'Open Internacional de Madrid',
    date_start: '2027-04-10',
    date_end: '2027-04-12',
    town: 'Madrid',
    province: 'Madrid',
    country: 'ES',
    lat: 40.4168,
    lng: -3.7038,
    elo_rated: true,
    elo_types: ['fide-standard'],
    time_control: 'classical',
    system: 's',
    fide_event_id: null,
    source_url: 'https://ratings.fide.com/tournament_information.phtml?event=510001',
    bases_url: null,
    chess_results_url: null,
    organizer: null,
    location: null,
    fee: null,
    format: '7 rounds Swiss',
    public_summary: null,
    public_summary_eu: null,
    edad_min: null,
    edad_max: null,
    femenino: false,
    tipo_torneo: null,
    players_count: null,
    ...overrides,
  };
}

describe('normalizeText, tokenizeTitle, jaccardSimilarity', () => {
  it('accent-folds, lowercases, and collapses non-alphanumeric chars', () => {
    expect(normalizeText('  Open Internacional — Benasqué (2027)!  ')).toBe(
      'open internacional benasque 2027',
    );
    expect(normalizeText('Taça de São João')).toBe('taca de sao joao');
    expect(normalizeText('')).toBe('');
  });

  it('drops tiny stop words while preserving section and rating tokens', () => {
    const tokensA = tokenizeTitle('Open Internacional de Benasque A');
    const tokensB = tokenizeTitle('Open Internacional de Benasque B');
    expect(tokensA.has('de')).toBe(false);
    expect(tokensA.has('a')).toBe(true);
    expect(tokensB.has('b')).toBe(true);

    const eloTokens = tokenizeTitle('Open Madrid U-1800 Sub 16 -1600 2200');
    expect(eloTokens.has('u1800')).toBe(true);
    expect(eloTokens.has('sub16')).toBe(true);
    expect(eloTokens.has('1600')).toBe(true);
    expect(eloTokens.has('2200')).toBe(true);

    const french = tokenizeTitle("Open d'Automne de l'Echiquier");
    expect(french.has('automne')).toBe(true);
    expect(french.has('echiquier')).toBe(true);
    expect(french.has('de')).toBe(false);
  });

  it('computes Jaccard similarity and returns 0 for two empty sets', () => {
    expect(jaccardSimilarity(new Set(), new Set())).toBe(0);
    expect(jaccardSimilarity(new Set(['a', 'b']), new Set(['b', 'c']))).toBeCloseTo(1 / 3);
    expect(jaccardSimilarity(new Set(['open', 'madrid']), new Set(['open', 'madrid']))).toBe(1);
  });
});

describe('extractSectionSignature', () => {
  it('returns distinct signatures for distinct rating, group, tier, age, and speed sections', () => {
    expect(extractSectionSignature('Open Internacional Benasque A')).not.toBeNull();
    expect(extractSectionSignature('Open Internacional Benasque A')).not.toBe(
      extractSectionSignature('Open Internacional Benasque B'),
    );

    expect(extractSectionSignature('Open Madrid U1800')).not.toBe(
      extractSectionSignature('Open Madrid U2200'),
    );
    expect(extractSectionSignature('Principal')).not.toBe(extractSectionSignature('U1600'));
    expect(extractSectionSignature('Grupo A')).not.toBe(extractSectionSignature('Grupo B'));
    expect(extractSectionSignature('Open -1600')).not.toBe(extractSectionSignature('Open -2000'));
    expect(extractSectionSignature('Sub-14')).not.toBe(extractSectionSignature('Sub-16'));
    expect(extractSectionSignature('Masters')).not.toBe(extractSectionSignature('Challengers'));
    expect(extractSectionSignature('Blitz')).not.toBe(extractSectionSignature('Rapid'));
  });

  it('returns null when no section token is present and avoids false-positive group signatures', () => {
    expect(extractSectionSignature('Open Internacional Benasque')).toBeNull();
    expect(extractSectionSignature('45th Paris International Open 2027')).toBeNull();
    expect(extractSectionSignature('Open Internacional - 2027')).toBeNull();
    expect(extractSectionSignature('Torneo a ritmo lento')).toBeNull();
    expect(extractSectionSignature('Open A Coruña')).toBeNull();
    expect(extractSectionSignature('Open A Estrada')).toBeNull();
    expect(extractSectionSignature('Open A Guarda')).toBeNull();
    expect(extractSectionSignature("Open d'Automne")).toBeNull();
    expect(extractSectionSignature("Open d'Andorra")).toBeNull();
    expect(extractSectionSignature("Obert d'Estiu")).toBeNull();
    expect(extractSectionSignature('Open C.E. Barcelona')).toBeNull();
    expect(extractSectionSignature('Open A.D. San Juan')).toBeNull();
    expect(extractSectionSignature('Open a 7 rondas')).toBeNull();
    expect(extractSectionSignature('Open a 30 min')).toBeNull();
    expect(extractSectionSignature('Open a 9 rounds')).toBeNull();
    expect(extractSectionSignature('Inter')).toBeNull();
    expect(extractSectionSignature('Open e Blitz')).toBe('speed:blitz');
  });

  it('normalizes equivalent section spellings and spaced rating ranges without extra caps', () => {
    expect(extractSectionSignature('Open Madrid U-1800')).toBe(
      extractSectionSignature('Open Madrid U1800'),
    );
    expect(extractSectionSignature('Open Madrid -1600')).toBe(
      extractSectionSignature('Open Madrid U1600'),
    );
    expect(extractSectionSignature('Sub 16')).toBe(extractSectionSignature('U-16'));
    expect(extractSectionSignature('Open 1600 - 2000')).toBe('elo:1600-2000');
    expect(extractSectionSignature('Open 1600-2000')).toBe('elo:1600-2000');
  });
});

describe('mapTimeControl', () => {
  it('maps explicit FEDA/FFE/FIDE labels and numeric cadences per FIDE regulations', () => {
    expect(mapTimeControl('STD')).toEqual({ eloType: 'fide-standard', timeControl: 'classical' });
    expect(mapTimeControl('Standard')).toEqual({ eloType: 'fide-standard', timeControl: 'classical' });
    expect(mapTimeControl('Clásico')).toEqual({ eloType: 'fide-standard', timeControl: 'classical' });
    expect(mapTimeControl('Cadence lente')).toEqual({ eloType: 'fide-standard', timeControl: 'classical' });
    expect(mapTimeControl("90'+30\"")).toEqual({ eloType: 'fide-standard', timeControl: 'classical' });
    expect(mapTimeControl("60' + [30\"]")).toEqual({ eloType: 'fide-standard', timeControl: 'classical' });
    expect(mapTimeControl("15' + [10\"]")).toEqual({ eloType: 'fide-rapid', timeControl: 'rapid' });
    expect(mapTimeControl("3' + [2\"]")).toEqual({ eloType: 'fide-blitz', timeControl: 'blitz' });
    expect(mapTimeControl('90/40 + 30')).toEqual({ eloType: 'fide-standard', timeControl: 'classical' });
    expect(mapTimeControl('60 min')).toEqual({ eloType: 'fide-standard', timeControl: 'classical' });
    expect(mapTimeControl('90 min')).toEqual({ eloType: 'fide-standard', timeControl: 'classical' });
    expect(mapTimeControl('30+30')).toEqual({ eloType: 'fide-standard', timeControl: 'classical' });
    expect(mapTimeControl('Standard 90+30 (blitz tiebreak)')).toEqual({
      eloType: 'fide-standard',
      timeControl: 'classical',
    });
    expect(mapTimeControl('90+30 rapid playoff')).toEqual({
      eloType: 'fide-standard',
      timeControl: 'classical',
    });
    expect(mapTimeControl('1 hour 15 min + 5 sec')).toEqual({
      eloType: 'fide-standard',
      timeControl: 'classical',
    });
    expect(mapTimeControl('40 moves in 90 min, then 15 min + 30 sec')).toEqual({
      eloType: 'fide-standard',
      timeControl: 'classical',
    });

    expect(mapTimeControl('RPD')).toEqual({ eloType: 'fide-rapid', timeControl: 'rapid' });
    expect(mapTimeControl('Rapid')).toEqual({ eloType: 'fide-rapid', timeControl: 'rapid' });
    expect(mapTimeControl('Semi-rapide')).toEqual({ eloType: 'fide-rapid', timeControl: 'rapid' });
    expect(mapTimeControl("15'+5\"")).toEqual({ eloType: 'fide-rapid', timeControl: 'rapid' });
    expect(mapTimeControl('10+5')).toEqual({ eloType: 'fide-rapid', timeControl: 'rapid' });
    expect(mapTimeControl('20+0')).toEqual({ eloType: 'fide-rapid', timeControl: 'rapid' });
    expect(mapTimeControl('25+10')).toEqual({ eloType: 'fide-rapid', timeControl: 'rapid' });
    expect(mapTimeControl('Rapid 10+0')).toEqual({ eloType: 'fide-rapid', timeControl: 'rapid' });

    expect(mapTimeControl('BLZ')).toEqual({ eloType: 'fide-blitz', timeControl: 'blitz' });
    expect(mapTimeControl('Blitz')).toEqual({ eloType: 'fide-blitz', timeControl: 'blitz' });
    expect(mapTimeControl('Relámpago')).toEqual({ eloType: 'fide-blitz', timeControl: 'blitz' });
    expect(mapTimeControl("3'+2\"")).toEqual({ eloType: 'fide-blitz', timeControl: 'blitz' });
    expect(mapTimeControl('5+0')).toEqual({ eloType: 'fide-blitz', timeControl: 'blitz' });
    expect(mapTimeControl('5+3')).toEqual({ eloType: 'fide-blitz', timeControl: 'blitz' });
    expect(mapTimeControl('10+0')).toEqual({ eloType: 'fide-blitz', timeControl: 'blitz' });

    expect(mapTimeControl(null)).toEqual({ eloType: null, timeControl: null });
    expect(mapTimeControl('')).toEqual({ eloType: null, timeControl: null });
    expect(mapTimeControl('TBA')).toEqual({ eloType: null, timeControl: null });
  });
});

describe('classifyExtendedCandidate', () => {
  const opts = { todayISO: TODAY, maxDateISO: MAX_DATE };

  it('enforces date window and FIDE status', () => {
    expect(classifyExtendedCandidate(makeCandidate({ date_start: 'invalid' }), opts)).toEqual({
      keep: false,
      reason: 'bad_date',
    });
    expect(classifyExtendedCandidate(makeCandidate({ date_start: '2027-02-30' }), opts)).toEqual({
      keep: false,
      reason: 'bad_date',
    });
    expect(
      classifyExtendedCandidate(makeCandidate({ date_start: '2027-04-12', date_end: '2027-04-10' }), opts),
    ).toEqual({ keep: false, reason: 'bad_date' });
    expect(
      classifyExtendedCandidate(makeCandidate({ date_start: '2026-12-20', date_end: '2026-12-29' }), opts),
    ).toEqual({ keep: false, reason: 'past' });
    expect(
      classifyExtendedCandidate(makeCandidate({ date_start: '2026-12-25', date_end: TODAY }), opts),
    ).toEqual({ keep: true });
    expect(
      classifyExtendedCandidate(makeCandidate({ date_start: MAX_DATE, date_end: MAX_DATE }), opts),
    ).toEqual({ keep: true });
    expect(
      classifyExtendedCandidate(makeCandidate({ date_start: '2026-12-29', date_end: '2027-01-02' }), opts),
    ).toEqual({ keep: true });
    expect(
      classifyExtendedCandidate(makeCandidate({ date_start: '2028-01-02', date_end: '2028-01-05' }), opts),
    ).toEqual({ keep: false, reason: 'beyond_window' });
    expect(classifyExtendedCandidate(makeCandidate({ elo_rated: false }), opts)).toEqual({
      keep: false,
      reason: 'not_fide_rated',
    });
    expect(classifyExtendedCandidate(makeCandidate({ elo_types: ['feda'] }), opts)).toEqual({
      keep: false,
      reason: 'not_fide_rated',
    });
    expect(classifyExtendedCandidate(makeCandidate({ elo_types: [] }), opts)).toEqual({
      keep: false,
      reason: 'not_fide_rated',
    });
  });

  it('hard-drops senior, women, and school/university events even with Open in title', () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ title: 'Open Senior +50' }, 'restricted_senior'],
      [{ title: 'Open Veteranos +65' }, 'restricted_senior'],
      [{ title: 'Open Veterano Sevilla' }, 'restricted_senior'],
      [{ title: 'Open Veterani Roma' }, 'restricted_senior'],
      [{ title: 'Open 55+ Bordeaux' }, 'restricted_senior'],
      [{ title: 'Open Internacional Madrid', edad_min: 50 }, 'restricted_senior'],
      [{ title: 'Open Femenino de Madrid' }, 'restricted_women'],
      [{ title: 'Open Femminile Milano' }, 'restricted_women'],
      [{ title: 'Open Feminino Porto' }, 'restricted_women'],
      [{ title: 'London Women Open' }, 'restricted_women'],
      [{ title: 'Open Dames Paris' }, 'restricted_women'],
      [{ title: 'Open Internacional Madrid', femenino: true }, 'restricted_women'],
      [{ title: 'Open Escolar de Zaragoza' }, 'restricted_school_uni'],
      [{ title: 'Open Scolastico Torino' }, 'restricted_school_uni'],
      [{ title: 'Open Estudantes Lisboa' }, 'restricted_school_uni'],
      [{ title: 'Open Universitario Lyon' }, 'restricted_school_uni'],
    ];
    for (const [override, reason] of cases) {
      expect(classifyExtendedCandidate(makeCandidate(override), opts), JSON.stringify(override)).toEqual({
        keep: false,
        reason,
      });
    }
  });

  it('drops team/league, closed/internal/norm-invitational, and FEDA non-Open events', () => {
    const teamTitles = [
      'Primera Provincial Rondas 1-3',
      'Taça de Portugal',
      '4NCL Division 2',
      'Campionato Italiano a Squadre',
      'Nationale 2',
      'Nationale IV',
      'Interclubs Régional',
      'Inter-Clubs Regional',
      'Campeonato por Equipos',
      'Coupe de France',
    ];
    for (const title of teamTitles) {
      expect(classifyExtendedCandidate(makeCandidate({ title }), opts), title).toEqual({
        keep: false,
        reason: 'team_or_league',
      });
    }

    const closedTitles = [
      'Championnat interne',
      'GM Norm Invitational',
      'Torneo Cerrado Maestro',
      'Round-Robin IM Norm',
      'Club Social Chess',
      'Eliminatoria Zonale',
      'Open Phase 2',
      'Open Ronde 3',
      'Tournoi fermé de Lyon',
      'Cerrados Magistrales C.E. Barcelona 2026 - Grupo GM - Memorial Orestes Rodriguez',
      'TAO 2026 AT Round 6-7',
      'Open Jean Laret Rondes 6-8',
      'CK-Turnus-3-Kortrijk-2026-2027-B Rondes',
      'Staefa CM A Round 4',
      'Tournoi du mercredi Grenoble - Printemps 2027 - Principal r1-4',
      'Open Lyon r5-7',
    ];
    for (const title of closedTitles) {
      expect(classifyExtendedCandidate(makeCandidate({ title }), opts), title).toEqual({
        keep: false,
        reason: 'closed_or_internal',
      });
    }
    expect(classifyExtendedCandidate(makeCandidate({ title: 'Open International de Grenoble' }), opts)).toEqual({
      keep: true,
    });

    expect(
      classifyExtendedCandidate(
        makeCandidate({ source: 'feda', tipo_torneo: 'Oficial', title: 'Open Internacional Bilbao' }),
        opts,
      ),
    ).toEqual({ keep: false, reason: 'feda_not_open' });
    expect(
      classifyExtendedCandidate(
        makeCandidate({ source: 'feda', tipo_torneo: 'Open', title: 'Open Internacional Bilbao' }),
        opts,
      ),
    ).toEqual({ keep: true });
  });

  it('filters FIDE system codes and federation championships correctly', () => {
    expect(
      classifyExtendedCandidate(makeCandidate({ title: 'Torneo de Primavera', system: 'r' }), opts),
    ).toEqual({ keep: false, reason: 'non_swiss_system' });
    expect(
      classifyExtendedCandidate(makeCandidate({ title: 'Knockout Cup', system: 'k' }), opts),
    ).toEqual({ keep: false, reason: 'non_swiss_system' });
    expect(
      classifyExtendedCandidate(makeCandidate({ title: 'Open de Primavera', system: 'r' }), opts),
    ).toEqual({ keep: true });
    expect(
      classifyExtendedCandidate(makeCandidate({ title: 'Torneo de Primavera', system: 's' }), opts),
    ).toEqual({ keep: true });

    expect(
      classifyExtendedCandidate(makeCandidate({ title: 'Campeonato de España Absoluto' }), opts),
    ).toEqual({ keep: false, reason: 'closed_championship' });
    expect(
      classifyExtendedCandidate(makeCandidate({ title: 'Championnat de France' }), opts),
    ).toEqual({ keep: false, reason: 'closed_championship' });
    expect(
      classifyExtendedCandidate(makeCandidate({ title: "Championnat d'Aquitaine" }), opts),
    ).toEqual({ keep: false, reason: 'closed_championship' });
    expect(
      classifyExtendedCandidate(makeCandidate({ title: 'Championnat du Gard' }), opts),
    ).toEqual({ keep: false, reason: 'closed_championship' });
    expect(
      classifyExtendedCandidate(makeCandidate({ title: 'Campeonato del Norte' }), opts),
    ).toEqual({ keep: false, reason: 'closed_championship' });
    expect(
      classifyExtendedCandidate(makeCandidate({ title: 'West-Vlaams Blitz kampioenschap 2026-2027' }), opts),
    ).toEqual({ keep: false, reason: 'closed_championship' });
    expect(
      classifyExtendedCandidate(makeCandidate({ title: 'Open Kampioenschap Vlaanderen' }), opts),
    ).toEqual({ keep: true });
    expect(
      classifyExtendedCandidate(makeCandidate({ title: 'Campeonato Open de Asturias' }), opts),
    ).toEqual({ keep: true });
    expect(
      classifyExtendedCandidate(makeCandidate({ title: 'Open Copa de Navidad' }), opts),
    ).toEqual({ keep: true });
  });

  it('keeps unrestricted, Elo-capped, and youth opens', () => {
    for (const title of [
      'Open Internacional U1800',
      'Open Sub-2200 Madrid',
      'Open -1600 Barcelona',
      'Open A Benasque',
      'Open Sub-16 Primavera',
      'Masters London Classic',
      'Challengers Bordeaux',
      'Open +1800 Paris',
    ]) {
      expect(classifyExtendedCandidate(makeCandidate({ title }), opts), title).toEqual({ keep: true });
    }
  });
});

describe('extractAgeEligibility', () => {
  it('treats unrestricted and Elo-capped opens as adult open with complete age data', () => {
    expect(
      extractAgeEligibility({ title: 'Open Internacional U1800', dateStart: '2027-05-01' }),
    ).toEqual({
      audience: 'open',
      eligible_categories: ['open'],
      categories_raw: [],
      min_birth_year: null,
      max_birth_year: null,
      age_data_complete: true,
    });
    expect(
      extractAgeEligibility({ title: 'Open Sub-2200 Madrid', dateStart: '2027-05-01' }),
    ).toEqual({
      audience: 'open',
      eligible_categories: ['open'],
      categories_raw: [],
      min_birth_year: null,
      max_birth_year: null,
      age_data_complete: true,
    });
  });

  it('parses youth tokens and FEDA edadMin/edadMax', () => {
    expect(
      extractAgeEligibility({ title: 'Open Sub-16 Primavera', dateStart: '2027-04-02' }),
    ).toEqual({
      audience: 'youth',
      eligible_categories: ['sub-16'],
      categories_raw: ['Sub-16'],
      min_birth_year: 2011,
      max_birth_year: null,
      age_data_complete: true,
    });

    expect(
      extractAgeEligibility({
        title: 'Open Juventud Zaragoza',
        edadMin: 12,
        edadMax: 14,
        dateStart: '2027-06-15',
      }),
    ).toEqual({
      audience: 'youth',
      eligible_categories: ['sub-14'],
      categories_raw: ['Sub-14'],
      min_birth_year: 2013,
      max_birth_year: 2015,
      age_data_complete: true,
    });

    expect(
      extractAgeEligibility({ title: 'Torneo U12 Lyon', dateStart: '2027-02-10' }),
    ).toEqual({
      audience: 'youth',
      eligible_categories: ['sub-12'],
      categories_raw: ['U12'],
      min_birth_year: 2015,
      max_birth_year: null,
      age_data_complete: true,
    });
  });
});

describe('sourceUrlPriority & normalizeCompareUrl', () => {
  it('ranks info64 > deep official > chess-results > FFE > generic homepage/torneos > FIDE > invalid/drive', () => {
    expect(sourceUrlPriority('https://info64.org/open-benasque-2027')).toBe(6);
    expect(sourceUrlPriority('https://openbenasque.com/2027')).toBe(5);
    expect(sourceUrlPriority('https://s2.chess-results.com/tnr999999.aspx')).toBe(4);
    expect(sourceUrlPriority('https://www.echecs.asso.fr/FicheTournoi.aspx?Ref=123')).toBe(3);
    expect(sourceUrlPriority('https://ajedrezdiagonal.es/')).toBe(2);
    expect(sourceUrlPriority('https://www.fadaajedrez.com/es/')).toBe(2);
    expect(sourceUrlPriority('https://ajedrezmadrid.es/torneos/')).toBe(2);
    expect(sourceUrlPriority('https://openchessmenorca.com/?lang=es')).toBe(2);
    expect(sourceUrlPriority('https://torneosdeajedrez.org/torneo/open-benasque')).toBe(2);
    expect(sourceUrlPriority('https://info64.org/')).toBe(2);
    expect(sourceUrlPriority('https://ratings.fide.com/tournament_information.phtml?event=510001')).toBe(1);
    expect(sourceUrlPriority('https://drive.google.com/file/d/abc')).toBe(0);
    expect(sourceUrlPriority(null)).toBe(0);
    expect(sourceUrlPriority('not-a-url')).toBe(0);
  });

  it('normalizes chess-results shard, snode, www, scheme, and trailing slash', () => {
    expect(
      normalizeCompareUrl('http://s3.chess-results.com/tnr12345.aspx?lan=2&snode=S0'),
    ).toBe(normalizeCompareUrl('https://www.chess-results.com/tnr12345.aspx?lan=2'));
    expect(normalizeCompareUrl('https://www.openmadrid.es/')).toBe('openmadrid.es');
  });
});

describe('mergeCrossSource', () => {
  it('merges identical fide_event_id picking highest URL priority and richest fields', () => {
    const fide = makeCandidate({
      source: 'fide',
      fide_event_id: '510100',
      title: 'Open Internacional Zaragoza',
      date_start: '2027-07-01',
      source_url: 'https://ratings.fide.com/tournament_information.phtml?event=510100',
      elo_types: ['fide-standard'],
      players_count: 142,
      date_end: '2027-07-05',
    });
    const info64 = makeCandidate({
      source: 'info64',
      fide_event_id: '510100',
      title: 'Open Internacional Zaragoza 2027',
      date_start: '2027-07-01',
      date_end: '2027-07-05',
      source_url: 'https://info64.org/open-zaragoza-2027',
      elo_types: ['fide-standard'],
      organizer: 'Club Ibercaja',
    });
    const official = makeCandidate({
      source: 'feda',
      fide_event_id: '510100',
      title: 'Open Internacional Zaragoza 2027',
      date_start: '2027-07-01',
      source_url: 'https://openzaragoza.es/2027',
      fee: '40€',
      elo_types: ['fide-standard', 'fide-rapid'],
      date_end: '2027-07-06',
    });

    const { records, mergedCount } = mergeCrossSource([fide, info64, official]);
    expect(records).toHaveLength(1);
    expect(mergedCount).toBe(2);
    expect(records[0].source_url).toBe('https://info64.org/open-zaragoza-2027');
    expect(records[0].organizer).toBe('Club Ibercaja');
    expect(records[0].fee).toBe('40€');
    expect(records[0].players_count).toBe(142);
    expect(records[0].date_end).toBe('2027-07-06');
    expect(records[0].elo_types).toEqual(['fide-standard', 'fide-rapid']);
    expect(records[0].time_control).toBe('classical');
  });

  it('normalizes country case and keeps time_control aligned with highest elo_types tier', () => {
    const rapid = makeCandidate({
      source: 'ffe',
      country: 'fr',
      town: 'Bordeaux',
      lat: 44.8378,
      lng: -0.5792,
      title: 'Open International Bordeaux Printemps',
      source_url: 'https://www.echecs.asso.fr/FicheTournoi.aspx?Ref=9901',
      elo_types: ['fide-rapid'],
      time_control: 'rapid',
      fide_event_id: null,
    });
    const standard = makeCandidate({
      source: 'fide',
      country: 'FR',
      town: 'Bordeaux',
      lat: 44.8378,
      lng: -0.5792,
      title: 'Open International Bordeaux Printemps',
      source_url: 'https://ratings.fide.com/tournament_information.phtml?event=519901',
      elo_types: ['fide-standard'],
      time_control: 'classical',
      fide_event_id: '519901',
    });

    const { records, mergedCount } = mergeCrossSource([rapid, standard]);
    expect(records).toHaveLength(1);
    expect(mergedCount).toBe(1);
    expect(records[0].country).toBe('FR');
    expect(records[0].elo_types).toEqual(['fide-standard', 'fide-rapid']);
    expect(records[0].time_control).toBe('classical');
  });

  it('refuses fuzzy merge for distinct fide_event_ids, >20 km distance, or Jaccard < 0.7', () => {
    const diffId1 = makeCandidate({
      title: 'Open Internacional Burgos',
      town: 'Burgos',
      lat: 42.344,
      lng: -3.6969,
      fide_event_id: '510201',
    });
    const diffId2 = makeCandidate({
      title: 'Open Internacional Burgos',
      town: 'Burgos',
      lat: 42.344,
      lng: -3.6969,
      fide_event_id: '510202',
    });
    const far1 = makeCandidate({
      title: 'Open Primavera',
      date_start: '2027-05-01',
      lat: 40.4168,
      lng: -3.7038,
      fide_event_id: null,
    });
    const far2 = makeCandidate({
      title: 'Open Primavera',
      date_start: '2027-05-01',
      lat: 40.75,
      lng: -3.7038, // ~37 km north
      fide_event_id: null,
    });
    const lowJac1 = makeCandidate({
      title: 'Open Internacional Primavera Madrid',
      date_start: '2027-06-01',
      fide_event_id: null,
    });
    const lowJac2 = makeCandidate({
      title: 'Open Nocturno Otono Madrid',
      date_start: '2027-06-01',
      fide_event_id: null,
    });

    const { records, mergedCount } = mergeCrossSource([
      diffId1,
      diffId2,
      far1,
      far2,
      lowJac1,
      lowJac2,
    ]);
    expect(records).toHaveLength(6);
    expect(mergedCount).toBe(0);
  });

  it('fuzzy-merges same date, country, <=20 km, same section, Jaccard >= 0.7', () => {
    const ffe = makeCandidate({
      source: 'ffe',
      country: 'FR',
      town: 'Bordeaux',
      lat: 44.8378,
      lng: -0.5792,
      title: 'Open International Bordeaux Metropole',
      source_url: 'https://www.echecs.asso.fr/FicheTournoi.aspx?Ref=4567',
      fide_event_id: null,
      fee: '35€',
    });
    const fide = makeCandidate({
      source: 'fide',
      country: 'FR',
      town: 'Merignac',
      lat: 44.8386,
      lng: -0.6436,
      title: 'Open International de Bordeaux Metropole',
      source_url: 'https://ratings.fide.com/tournament_information.phtml?event=519999',
      fide_event_id: '519999',
      players_count: 90,
    });

    const { records, mergedCount } = mergeCrossSource([fide, ffe]);
    expect(records).toHaveLength(1);
    expect(mergedCount).toBe(1);
    expect(records[0].source_url).toBe('https://www.echecs.asso.fr/FicheTournoi.aspx?Ref=4567');
    expect(records[0].fide_event_id).toBe('519999');
    expect(records[0].fee).toBe('35€');
    expect(records[0].players_count).toBe(90);
  });

  it('preserves distinct rating and group sections on the same date and city', () => {
    const benasqueA = makeCandidate({
      title: 'Open Internacional Benasque A',
      town: 'Benasque',
      lat: 42.6042,
      lng: 0.5227,
      fide_event_id: null,
    });
    const benasqueB = makeCandidate({
      title: 'Open Internacional Benasque B',
      town: 'Benasque',
      lat: 42.6042,
      lng: 0.5227,
      fide_event_id: null,
    });
    const u1800 = makeCandidate({
      title: 'Open Madrid U1800',
      date_start: '2027-05-10',
      fide_event_id: null,
    });
    const u2200 = makeCandidate({
      title: 'Open Madrid U2200',
      date_start: '2027-05-10',
      fide_event_id: null,
    });
    const principal = makeCandidate({
      title: 'Open Burgos Principal',
      date_start: '2027-06-10',
      town: 'Burgos',
      lat: 42.344,
      lng: -3.6969,
      fide_event_id: null,
    });
    const u1600 = makeCandidate({
      title: 'Open Burgos U1600',
      date_start: '2027-06-10',
      town: 'Burgos',
      lat: 42.344,
      lng: -3.6969,
      fide_event_id: null,
    });

    const { records, mergedCount } = mergeCrossSource([
      benasqueA,
      benasqueB,
      u1800,
      u2200,
      principal,
      u1600,
    ]);
    expect(records).toHaveLength(6);
    expect(mergedCount).toBe(0);
  });
});

describe('dedupeAgainstLocal', () => {
  it('drops extended matches by normalized URL or fuzzy date/distance/title, keeping distinct events', () => {
    const locals = [
      {
        slug: 'donostia-open-2027',
        title: 'Donostia Open Internacional',
        date_start: '2027-05-20',
        lat: 43.3183,
        lng: -1.9812,
        source_url: 'https://info64.org/',
        chess_results_url: 'https://s1.chess-results.com/tnr888888.aspx?lan=2&snode=S0',
        bases_url: 'https://info64.org/donostia-open-2027',
      },
      {
        slug: 'bilbao-master-2027',
        title: 'Open Internacional Villa de Bilbao',
        date_start: '2027-08-10',
        lat: 43.263,
        lng: -2.935,
        source_url: 'https://clubbilbao.example/',
        chess_results_url: null,
        bases_url: null,
      },
    ];

    const byUrl = makeCandidate({
      title: 'Completely Different Title',
      date_start: '2027-05-25',
      lat: 40.4168,
      lng: -3.7038,
      chess_results_url: 'https://chess-results.com/tnr888888.aspx?lan=2',
      source_url: 'https://ratings.fide.com/tournament_information.phtml?event=1',
    });
    const byInfo64 = makeCandidate({
      title: 'San Sebastian Classic',
      date_start: '2027-05-25',
      lat: 40.4168,
      lng: -3.7038,
      source_url: 'https://info64.org/donostia-open-2027/',
    });
    const byFuzzy = makeCandidate({
      title: 'Open Internacional de Bilbao Villa',
      date_start: '2027-08-11',
      lat: 43.29,
      lng: -2.99,
      source_url: 'https://ratings.fide.com/tournament_information.phtml?event=2',
    });
    const distinctHomepage = makeCandidate({
      title: 'Open de Valladolid',
      date_start: '2027-09-12',
      lat: 41.6523,
      lng: -4.7245,
      source_url: 'https://info64.org/',
    });
    const distinctSameTown = makeCandidate({
      title: 'Bilbao Blitz Navidad',
      date_start: '2027-12-20',
      lat: 43.263,
      lng: -2.935,
      source_url: 'https://ratings.fide.com/tournament_information.phtml?event=3',
    });
    const twoDaysOff = makeCandidate({
      title: 'Open Internacional Villa de Bilbao',
      date_start: '2027-08-12',
      lat: 43.263,
      lng: -2.935,
      source_url: 'https://ratings.fide.com/tournament_information.phtml?event=4',
    });
    const tooFar = makeCandidate({
      title: 'Open Internacional Villa de Bilbao',
      date_start: '2027-08-10',
      lat: 43.55,
      lng: -2.935, // ~32 km north
      source_url: 'https://ratings.fide.com/tournament_information.phtml?event=5',
    });
    const lowOverlap = makeCandidate({
      title: 'Bilbao Summer Classic Festival',
      date_start: '2027-08-10',
      lat: 43.263,
      lng: -2.935,
      source_url: 'https://ratings.fide.com/tournament_information.phtml?event=6',
    });

    const { records, droppedCount } = dedupeAgainstLocal(
      [byUrl, byInfo64, byFuzzy, distinctHomepage, distinctSameTown, twoDaysOff, tooFar, lowOverlap],
      locals,
    );
    expect(droppedCount).toBe(3);
    expect(records.map((r: { title: string }) => r.title)).toEqual([
      'Open de Valladolid',
      'Bilbao Blitz Navidad',
      'Open Internacional Villa de Bilbao',
      'Open Internacional Villa de Bilbao',
      'Bilbao Summer Classic Festival',
    ]);
  });

  it('dedupes same-day same-town Spanish/Basque title variants without collapsing distinct sections', () => {
    const locals = [
      {
        slug: '2026-12-28-i-donostiako-gazte-sub-18-txapelketa',
        title: 'I Donostiako Gazte Sub-18 Txapelketa',
        date_start: '2026-12-28',
        lat: 43.3183,
        lng: -1.9812,
      },
      {
        slug: '2027-02-06-ii-torneo-internacional-ciudad-de-pamplona-pepe',
        title: 'II Torneo Internacional Ciudad de Pamplona Pepe Leuza',
        date_start: '2027-02-06',
        lat: 42.8157,
        lng: -1.6522,
      },
    ];
    const dupPamplona = makeCandidate({
      title: 'II Torneo Memorial Pepe Leuza',
      date_start: '2027-02-06',
      lat: 42.8157,
      lng: -1.6522,
      source_url: 'https://ratings.fide.com/tournament_information.phtml?event=485108',
    });
    const distinctSection = makeCandidate({
      title: 'II Torneo Memorial Pepe Leuza U1800',
      date_start: '2027-02-06',
      lat: 42.8157,
      lng: -1.6522,
      source_url: 'https://ratings.fide.com/tournament_information.phtml?event=485109',
    });
    const { records, droppedCount } = dedupeAgainstLocal([dupPamplona, distinctSection], locals);
    expect(droppedCount).toBe(1);
    expect(records.map((r: { title: string }) => r.title)).toEqual([
      'II Torneo Memorial Pepe Leuza U1800',
    ]);
  });
});

describe('toExtendedTournamentRecord', () => {
  it('produces valid canonical records passing validateExtendedRecord with unique safe slugs', () => {
    const rec1 = toExtendedTournamentRecord(
      makeCandidate({
        title: 'XXXV Open Internacional de Año Nuevo — Benasqué (A)!',
        fide_event_id: '518035',
        players_count: 210,
        source_url: 'https://openbenasque.com/2027',
        date_start: '2027-07-02',
        date_end: '2027-07-11',
        town: 'Benasque',
        province: 'Huesca',
        country: 'ES',
        lat: 42.6042,
        lng: 0.5227,
      }),
      TODAY,
    );
    const rec2 = toExtendedTournamentRecord(
      makeCandidate({
        title: 'XXXV Open Internacional de Año Nuevo — Benasqué (A)!',
        fide_event_id: '518036',
        source_url: 'https://ratings.fide.com/tournament_information.phtml?event=518036',
        date_start: '2027-07-02',
        date_end: '2027-07-11',
        town: 'Benasque',
        province: 'Huesca',
        country: 'ES',
        lat: 42.6042,
        lng: 0.5227,
      }),
      TODAY,
    );

    expect(validateExtendedRecord(rec1, 'rec1')).toEqual([]);
    expect(validateExtendedRecord(rec2, 'rec2')).toEqual([]);
    expect(rec1.slug).toMatch(/^[a-z0-9-]+$/);
    expect(rec1.slug.length).toBeLessThanOrEqual(100);
    expect(rec1.slug).not.toBe(rec2.slug);
    expect(rec1.scope).toBe('extended');
    expect(rec1.poster_path).toBeNull();
    expect(rec1.previous_edition).toBeNull();
    expect(rec1.field_stats).toEqual({
      participants_count: 210,
      participants_unit: 'players',
      checked_at: TODAY,
    });
    expect(rec1.created).toBe(TODAY);
    expect(rec1.updated).toBe(TODAY);
  });

  it('sanitizes drive.google.com URLs, non-numeric fide_event_id, and empty source_id slugs', () => {
    const driveFallback = toExtendedTournamentRecord(
      makeCandidate({
        source: 'feda',
        source_id: '!!!',
        fide_event_id: '518099',
        source_url: 'https://drive.google.com/file/d/secret123',
        bases_url: 'https://drive.google.com/file/d/bases123',
        chess_results_url: 'https://drive.google.com/file/d/cr123',
      }),
      TODAY,
    );
    expect(validateExtendedRecord(driveFallback, 'driveFallback')).toEqual([]);
    expect(driveFallback.source_url).toBe(
      'https://ratings.fide.com/tournament_information.phtml?event=518099',
    );
    expect(driveFallback.bases_url).toBeNull();
    expect(driveFallback.chess_results_url).toBeNull();

    const nonNumeric = toExtendedTournamentRecord(
      makeCandidate({
        source: 'ffe',
        source_id: '---',
        fide_event_id: 'abc-123',
        source_url: 'https://www.echecs.asso.fr/FicheTournoi.aspx?Ref=42',
      }),
      TODAY,
    );
    expect(validateExtendedRecord(nonNumeric, 'nonNumeric')).toEqual([]);
    expect(nonNumeric.fide_event_id).toBeNull();
    expect(nonNumeric.slug).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    expect(nonNumeric.slug.endsWith('-')).toBe(false);
    expect(nonNumeric.slug.endsWith('-ffe')).toBe(false);
  });
});
