import { describe, expect, it, vi } from 'vitest';
import tournamentsData from '../src/generated/tournaments.json';
import {
  defaultFilterState,
  enrichTournament,
  estimateContestEndMinutes,
  filterTournaments,
  formatDriveEstimate,
  getContestPhase,
  getMadridNow,
  isExtendedTournament,
  isPlaceholderLocation,
  isUnconfirmedContest,
  parseBirthYearInput,
  parseFilterSearchParams,
  resolveTournamentCountry,
  serializeFilterSearchParams,
} from '../src/lib/filter';
import { onRequestGet } from '../functions/calendar.ics';
import worker from '../src/worker';
import { generateIcs } from '../src/lib/ics';
import { linkifyToHtml, localizedRegistration, localizedSummary } from '../src/lib/text';
import type { Tournament } from '../src/lib/types';

const TOURNAMENTS = tournamentsData as Tournament[];
const FIXED_TODAY = '2026-12-01';

describe('xake-egutegia filtering', () => {
  it('separates upcoming vs past tournaments using Madrid today', () => {
    const upcoming = filterTournaments(TOURNAMENTS, { ...defaultFilterState(), tab: 'upcoming' }, FIXED_TODAY);
    const past = filterTournaments(TOURNAMENTS, { ...defaultFilterState(), tab: 'past' }, FIXED_TODAY);

    expect(upcoming.length).toBeGreaterThan(20);
    expect(past.length).toBeGreaterThanOrEqual(3);
    expect(upcoming.every((t) => t.date_end >= FIXED_TODAY)).toBe(true);
    expect(past.every((t) => t.date_end < FIXED_TODAY)).toBe(true);
  });

  it('filters by distance from a user-selected town (Oñati vs Pamplona)', () => {
    const nearOnati = filterTournaments(
      TOURNAMENTS,
      { ...defaultFilterState(), originId: 'onati', maxKm: 35 },
      FIXED_TODAY,
    );
    const slugsOnati = nearOnati.map((t) => t.slug);
    expect(slugsOnati).toContain('2026-12-12-onatiko-gaztelekuko-xxxii-xake-txapelketa');
    expect(slugsOnati).toContain('2027-01-17-circuito-escolar-de-gipuzkoa-j2-bergara');
    expect(slugsOnati).not.toContain('2027-02-06-ii-torneo-internacional-ciudad-de-pamplona-pepe');

    const nearPamplona = filterTournaments(
      TOURNAMENTS,
      { ...defaultFilterState(), originId: 'pamplona', maxKm: 25 },
      FIXED_TODAY,
    );
    const slugsPamplona = nearPamplona.map((t) => t.slug);
    expect(slugsPamplona).toContain('2027-02-06-ii-torneo-internacional-ciudad-de-pamplona-pepe');
    expect(slugsPamplona).not.toContain('2026-12-12-onatiko-gaztelekuko-xxxii-xake-txapelketa');
  });

  it('filters accurately by birth year with and without Open tournaments', () => {
    const born2016WithOpen = filterTournaments(
      TOURNAMENTS,
      { ...defaultFilterState(), birthYear: 2016, includeOpen: true },
      FIXED_TODAY,
    );
    const born2016YouthOnly = filterTournaments(
      TOURNAMENTS,
      { ...defaultFilterState(), birthYear: 2016, includeOpen: false },
      FIXED_TODAY,
    );

    const slugsYouth = born2016YouthOnly.map((t) => t.slug);
    // Abadiño S-16 (>= 2010) and Bergara Circuito Escolar (2013-2018) match 2016
    expect(slugsYouth).toContain('2026-12-20-abadino-2026-s-16-xake-txapelketa');
    expect(slugsYouth).toContain('2027-01-17-circuito-escolar-de-gipuzkoa-j2-bergara');
    // San Juan Sub-8/10 (2017-2018) does NOT match 2016
    expect(slugsYouth).not.toContain('2027-01-24-cie-san-juan-sub-8-10');
    // Durango Femenino (<= 2014) does NOT match 2016
    expect(slugsYouth).not.toContain('2026-12-12-ii-memorial-miriam-sarmiento');
    // Open-only tournaments excluded when includeOpen=false, included when includeOpen=true
    expect(slugsYouth).not.toContain('2026-12-04-ii-open-internacional-ciudad-de-irun');
    expect(born2016WithOpen.map((t) => t.slug)).toContain('2026-12-04-ii-open-internacional-ciudad-de-irun');
  });

  it('filters by FIDE ELO and duration (1-day vs multi-day)', () => {
    const fide = filterTournaments(
      TOURNAMENTS,
      { ...defaultFilterState(), eloOnly: true, eloType: 'fide-standard' },
      FIXED_TODAY,
    );
    expect(fide.length).toBeGreaterThan(0);
    expect(fide.every((t) => t.elo_rated === true && t.elo_types.includes('fide-standard'))).toBe(true);

    const oneDay = filterTournaments(
      TOURNAMENTS,
      { ...defaultFilterState(), duration: 'one-day' },
      FIXED_TODAY,
    );
    const multiDay = filterTournaments(
      TOURNAMENTS,
      { ...defaultFilterState(), duration: 'multi-day' },
      FIXED_TODAY,
    );
    expect(oneDay.every((t) => !t.is_multi_day)).toBe(true);
    expect(multiDay.every((t) => t.is_multi_day)).toBe(true);
    expect(multiDay.length).toBeGreaterThan(0);
  });

  it('round-trips URL search parameters cleanly', () => {
    const input = {
      ...defaultFilterState(),
      originId: 'bilbao',
      maxKm: 45,
      birthYear: 2016,
      includeOpen: false,
      eloOnly: true,
      eloType: 'fide-rapid' as const,
      duration: 'one-day' as const,
    };
    const qs = serializeFilterSearchParams(input);
    const parsed = parseFilterSearchParams(qs);
    expect(parsed).toEqual(input);
  });

  it('computes is_live accurately before, during, and after an event window', () => {
    const base = TOURNAMENTS[0];
    const multiDay: Tournament = {
      ...base,
      date_start: '2026-12-04',
      date_end: '2026-12-08',
    };
    const singleDay: Tournament = {
      ...base,
      date_start: '2026-12-12',
      date_end: '',
    };

    expect(enrichTournament(multiDay, null, '2026-12-03').is_live).toBe(false);
    expect(enrichTournament(multiDay, null, '2026-12-04').is_live).toBe(true);
    expect(enrichTournament(multiDay, null, '2026-12-06').is_live).toBe(true);
    expect(enrichTournament(multiDay, null, '2026-12-08').is_live).toBe(true);
    expect(enrichTournament(multiDay, null, '2026-12-09').is_live).toBe(false);

    expect(enrichTournament(singleDay, null, '2026-12-11').is_live).toBe(false);
    expect(enrichTournament(singleDay, null, '2026-12-12').is_live).toBe(true);
    expect(enrichTournament(singleDay, null, '2026-12-13').is_live).toBe(false);
  });

  it('computes getMadridNow and time-aware contest phases accurately across schedules', () => {
    const winter = getMadridNow(new Date('2026-12-12T18:37:00Z'));
    expect(winter).toEqual({ dateISO: '2026-12-12', minutesOfDay: 19 * 60 + 37 });
    const summer = getMadridNow(new Date('2026-07-15T10:15:00Z'));
    expect(summer).toEqual({ dateISO: '2026-07-15', minutesOfDay: 12 * 60 + 15 });

    const base = TOURNAMENTS[0];
    const morningExplicit: Tournament = {
      ...base,
      date_start: '2026-12-12',
      date_end: '2026-12-12',
      time_start: '09:00',
      time_end: '13:00',
      time_control: 'rapid',
      format: 'Suizo 6 rondas',
      field_stats: null,
    };
    expect(estimateContestEndMinutes(morningExplicit)).toBe(13 * 60 + 30);
    expect(getContestPhase(morningExplicit, '2026-12-12', 8 * 60 + 40)).toBe('upcoming');
    expect(getContestPhase(morningExplicit, '2026-12-12', 8 * 60 + 50)).toBe('live');
    expect(getContestPhase(morningExplicit, '2026-12-12', 13 * 60 + 20)).toBe('live');
    expect(getContestPhase(morningExplicit, '2026-12-12', 13 * 60 + 31)).toBe('likely_finished');
    expect(getContestPhase(morningExplicit, '2026-12-12', undefined)).toBe('live');

    const lateBlitz: Tournament = {
      ...base,
      date_start: '2026-12-12',
      date_end: '2026-12-12',
      time_start: '16:45',
      time_end: null,
      time_control: 'blitz',
      format: 'Blitz',
      field_stats: null,
    };
    expect(estimateContestEndMinutes(lateBlitz)).toBe(19 * 60 + 45);
    expect(getContestPhase(lateBlitz, '2026-12-12', 19 * 60 + 37)).toBe('live');
    expect(getContestPhase(lateBlitz, '2026-12-12', 19 * 60 + 46)).toBe('likely_finished');

    const afternoonRapid: Tournament = {
      ...base,
      date_start: '2026-12-12',
      date_end: '2026-12-12',
      time_start: '16:00',
      time_end: null,
      time_control: 'rapid',
      format: 'Suizo 7 rondas',
      field_stats: null,
    };
    expect(estimateContestEndMinutes(afternoonRapid)).toBe(19 * 60 + 30);
    expect(getContestPhase(afternoonRapid, '2026-12-12', 18 * 60 + 30)).toBe('live');
    expect(getContestPhase(afternoonRapid, '2026-12-12', 19 * 60 + 37)).toBe('likely_finished');

    const untimedSingleDay: Tournament = {
      ...base,
      date_start: '2026-12-12',
      date_end: '2026-12-12',
      time_start: null,
      time_end: null,
      time_control: 'rapid',
      format: null,
      field_stats: null,
    };
    expect(getContestPhase(untimedSingleDay, '2026-12-12', 8 * 60 + 30)).toBe('upcoming');
    expect(getContestPhase(untimedSingleDay, '2026-12-12', 12 * 60)).toBe('live');
    expect(getContestPhase(untimedSingleDay, '2026-12-12', 19 * 60 + 35)).toBe('likely_finished');

    const multiDay: Tournament = {
      ...base,
      date_start: '2026-12-26',
      date_end: '2026-12-29',
      time_start: null,
      time_end: null,
      time_control: 'classical',
      format: null,
      field_stats: null,
    };
    expect(getContestPhase(multiDay, '2026-12-27', 22 * 60)).toBe('live');
    expect(getContestPhase(multiDay, '2026-12-29', 20 * 60 + 5)).toBe('likely_finished');
    expect(getContestPhase({ ...morningExplicit, has_top_finishers: true }, '2026-12-12', 12 * 60)).toBe(
      'likely_finished',
    );
  });

  it('places finished same-day local contests exclusively in the past tab while keeping extended contests date-based', () => {
    const beraun = TOURNAMENTS.find((t) => t.slug === '2027-01-02-v-open-activo-reyes-2027-beraun-bera')!;
    expect(beraun).toBeTruthy();

    const checkTab = (minutes: number) => ({
      enriched: enrichTournament(beraun, null, '2027-01-02', minutes),
      upcoming: filterTournaments(TOURNAMENTS, { ...defaultFilterState(), tab: 'upcoming' }, '2027-01-02', minutes),
      past: filterTournaments(TOURNAMENTS, { ...defaultFilterState(), tab: 'past' }, '2027-01-02', minutes),
    });

    const morning = checkTab(9 * 60);
    expect(morning.enriched.contest_phase).toBe('upcoming');
    expect(morning.enriched.is_past).toBe(false);
    expect(morning.upcoming.some((t) => t.slug === beraun.slug)).toBe(true);
    expect(morning.past.some((t) => t.slug === beraun.slug)).toBe(false);

    const midday = checkTab(12 * 60);
    expect(midday.enriched.contest_phase).toBe('live');
    expect(midday.enriched.is_past).toBe(false);
    expect(midday.upcoming.some((t) => t.slug === beraun.slug)).toBe(true);
    expect(midday.past.some((t) => t.slug === beraun.slug)).toBe(false);

    const evening = checkTab(17 * 60 + 54);
    expect(evening.enriched.contest_phase).toBe('likely_finished');
    expect(evening.enriched.is_past).toBe(true);
    expect(evening.upcoming.some((t) => t.slug === beraun.slug)).toBe(false);
    expect(evening.past[0]?.slug).toBe(beraun.slug);

    // Exact partition invariant across the full local dataset
    const upSlugs = new Set(evening.upcoming.map((t) => t.slug));
    const pastSlugs = new Set(evening.past.map((t) => t.slug));
    expect(upSlugs.size + pastSlugs.size).toBe(TOURNAMENTS.length);
    for (const slug of upSlugs) {
      expect(pastSlugs.has(slug)).toBe(false);
    }

    // Extended tournaments stay date-based until date_end < todayISO
    const extSameDay: Tournament = {
      ...beraun,
      slug: 'extended-same-day-test',
      scope: 'extended',
      country: 'FR',
    };
    const extEnriched = enrichTournament(extSameDay, null, '2027-01-02', 21 * 60);
    expect(extEnriched.contest_phase).toBe('likely_finished');
    expect(extEnriched.is_past).toBe(false);
    const extUpcoming = filterTournaments(
      [extSameDay],
      { ...defaultFilterState(), tab: 'upcoming', includeExtended: true },
      '2027-01-02',
      21 * 60,
    );
    const extPast = filterTournaments(
      [extSameDay],
      { ...defaultFilterState(), tab: 'past', includeExtended: true },
      '2027-01-02',
      21 * 60,
    );
    expect(extUpcoming.map((t) => t.slug)).toEqual(['extended-same-day-test']);
    expect(extPast).toHaveLength(0);
  });
});

describe('xake-egutegia ICS generator', () => {
  it('generates valid VCALENDAR without deadline events by default and adds them when enabled', () => {
    const matched = filterTournaments(TOURNAMENTS, defaultFilterState(), FIXED_TODAY).slice(0, 8);
    const icsDefault = generateIcs(matched, { includeDeadlines: false, lang: 'eu' });
    const icsWithDeadlines = generateIcs(matched, { includeDeadlines: true, lang: 'eu' });

    const unfold = (s: string) => s.replace(/\r\n /g, '');
    const unfoldedDefault = unfold(icsDefault);
    const unfoldedDeadlines = unfold(icsWithDeadlines);

    expect(unfoldedDefault).toContain('BEGIN:VCALENDAR');
    expect(unfoldedDefault).toContain('END:VCALENDAR');
    expect(unfoldedDefault).not.toContain('-reg-deadline@xake-egutegia');

    const hasDeadlineInSlice = matched.some((t) => Boolean(t.reg_deadline));
    if (hasDeadlineInSlice) {
      expect(unfoldedDeadlines).toContain('-reg-deadline@xake-egutegia');
      expect(unfoldedDeadlines).toContain('BEGIN:VALARM');
    }
  });

  it('serves filtered text/calendar responses from Cloudflare Pages Function', async () => {
    // Pin "today" so the expected upcoming tournament is not filtered out as past.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(`${FIXED_TODAY}T09:00:00Z`));
    const req = new Request('https://xake-egutegia.pages.dev/calendar.ics?town=onati&km=45&birthYear=2016&includeOpen=0&deadlines=1&lang=es');
    let res: Response;
    try {
      res = await onRequestGet({ request: req });
    } finally {
      vi.useRealTimers();
    }
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toContain('text/calendar');
    const body = (await res.text()).replace(/\r\n /g, '');
    expect(body).toContain('BEGIN:VCALENDAR');
    expect(body).toContain('X-WR-CALNAME:xake.app · 2016 · <= 45km Oñati');
    expect(body).toContain('2026-12-20-abadino-2026-s-16-xake-txapelketa@xake-egutegia');
    expect(body).not.toContain('2027-02-06-ii-torneo-internacional-ciudad-de-pamplona-pepe@xake-egutegia');
  });

  it('routes /calendar.ics in Cloudflare Worker and delegates other paths to ASSETS', async () => {
    const mockAssets = {
      fetch: async () => new Response('asset-ok', { status: 200 }),
    };

    const icsRes = await worker.fetch(
      new Request('https://xake-egutegia.workers.dev/calendar.ics?town=onati&km=45'),
      { ASSETS: mockAssets },
    );
    expect(icsRes.status).toBe(200);
    expect(icsRes.headers.get('Content-Type')).toContain('text/calendar');

    const assetRes = await worker.fetch(
      new Request('https://xake-egutegia.workers.dev/'),
      { ASSETS: mockAssets },
    );
    expect(await assetRes.text()).toBe('asset-ok');

    const wwwRes = await worker.fetch(
      new Request('https://www.xake.app/t/test?lang=es'),
      { ASSETS: mockAssets },
    );
    expect(wwwRes.status).toBe(301);
    expect(wwwRes.headers.get('Location')).toBe('https://xake.app/t/test?lang=es');
  });

  it('uses validated external source_url for extended events and never emits /t/<slug>', () => {
    const base = TOURNAMENTS[0];
    const extendedEvent: Tournament = {
      ...base,
      slug: '2026-12-26-open-paris-extended',
      title: 'Open de Paris FIDE',
      date_start: '2026-12-26',
      date_end: '2026-12-30',
      reg_deadline: '2026-12-24',
      town: 'Paris',
      province: 'Île-de-France',
      lat: 48.8566,
      lng: 2.3522,
      scope: 'extended',
      country: 'FR',
      fide_event_id: '518035',
      source_url: 'https://example.org/open-paris',
      chess_results_url: null,
    };

    const unfold = (s: string) => s.replace(/\r\n /g, '');
    const enriched = enrichTournament(extendedEvent, null, FIXED_TODAY);

    const icsEu = unfold(generateIcs([enriched], { includeDeadlines: true, lang: 'eu' }));
    expect(icsEu).toContain('URL:https://example.org/open-paris');
    expect(icsEu).toContain('Webgunea: https://example.org/open-paris');
    expect(icsEu).not.toContain('/t/2026-12-26-open-paris-extended');
    const urlLinesEu = icsEu.split('\r\n').filter((line) => line.startsWith('URL:'));
    expect(urlLinesEu).toEqual([
      'URL:https://example.org/open-paris',
      'URL:https://example.org/open-paris',
    ]);

    const icsEs = unfold(generateIcs([enriched], { includeDeadlines: false, lang: 'es' }));
    expect(icsEs).toContain('Web oficial: https://example.org/open-paris');
    expect(icsEs).not.toContain('/t/2026-12-26-open-paris-extended');
  });

  it('omits URL and description link when an extended event has an unsafe or missing source_url', () => {
    const base = TOURNAMENTS[0];
    for (const badUrl of [
      'javascript:alert(1)',
      'https://drive.google.com/file/d/secret/view',
      'ftp://example.org/open',
      null,
    ]) {
      const badExtended: Tournament = {
        ...base,
        slug: '2026-12-27-unsafe-extended',
        title: 'Unsafe Extended Open',
        date_start: '2026-12-27',
        date_end: '2026-12-28',
        reg_deadline: '2026-12-25',
        scope: 'extended',
        country: 'FR',
        source_url: badUrl,
        chess_results_url: null,
      };
      const enriched = enrichTournament(badExtended, null, FIXED_TODAY);
      const ics = generateIcs([enriched], { includeDeadlines: true, lang: 'eu' }).replace(/\r\n /g, '');
      expect(ics).not.toContain('URL:');
      expect(ics).not.toContain('/t/2026-12-27-unsafe-extended');
      expect(ics).not.toContain('Webgunea:');
      expect(ics).not.toContain('Fitxa osoa:');
      if (badUrl) {
        expect(ics).not.toContain(badUrl);
      }
    }
  });

  it('keeps /calendar.ics local-only by default and merges extended events on opt-in', async () => {
    const base = TOURNAMENTS[0];
    const mockExtended: Tournament[] = [
      {
        ...base,
        slug: '2026-12-26-mock-paris-open',
        title: 'Mock Paris FIDE Open',
        date_start: '2026-12-26',
        date_end: '2026-12-30',
        town: 'Paris',
        province: 'Île-de-France',
        lat: 48.8566,
        lng: 2.3522,
        scope: 'extended',
        country: 'FR',
        fide_event_id: '518035',
        elo_rated: true,
        elo_types: ['fide-standard'],
        source_url: 'https://example.org/mock-paris',
        chess_results_url: null,
      },
      {
        ...base,
        slug: '2026-12-28-mock-lisbon-open',
        title: 'Mock Lisbon FIDE Open',
        date_start: '2026-12-28',
        date_end: '2026-12-31',
        town: 'Lisboa',
        province: 'Lisboa',
        lat: 38.7223,
        lng: -9.1393,
        scope: 'extended',
        country: 'PT',
        fide_event_id: '518036',
        elo_rated: true,
        elo_types: ['fide-standard'],
        source_url: 'https://example.org/mock-lisbon',
        chess_results_url: null,
      },
    ];

    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(`${FIXED_TODAY}T09:00:00Z`));
    vi.resetModules();
    vi.doMock('../src/generated/tournaments-extended.json', () => ({ default: mockExtended }));
    try {
      const { onRequestGet: mockedGet } = await import('../functions/calendar.ics');
      const unfold = (s: string) => s.replace(/\r\n /g, '');

      const defaultRes = await mockedGet({
        request: new Request('https://xake.app/calendar.ics'),
      });
      const defaultBody = unfold(await defaultRes.text());
      expect(defaultBody).toContain('2026-12-12-onatiko-gaztelekuko-xxxii-xake-txapelketa@xake-egutegia');
      expect(defaultBody).not.toContain('2026-12-26-mock-paris-open@xake-egutegia');
      expect(defaultBody).not.toContain('2026-12-28-mock-lisbon-open@xake-egutegia');

      const optInRes = await mockedGet({
        request: new Request('https://xake.app/calendar.ics?extended=1&country=FR'),
      });
      const optInBody = unfold(await optInRes.text());
      expect(optInBody).toContain('X-WR-CALNAME:xake.app · FR');
      expect(optInBody).toContain('2026-12-26-mock-paris-open@xake-egutegia');
      expect(optInBody).toContain('URL:https://example.org/mock-paris');
      expect(optInBody).not.toContain('/t/2026-12-26-mock-paris-open');
      expect(optInBody).not.toContain('2026-12-28-mock-lisbon-open@xake-egutegia');

      const countryOnlyRes = await mockedGet({
        request: new Request('https://xake.app/calendar.ics?country=FR'),
      });
      const countryOnlyBody = unfold(await countryOnlyRes.text());
      expect(countryOnlyBody).toContain('X-WR-CALNAME:xake.app · FR');
      expect(countryOnlyBody).toContain('2026-12-26-mock-paris-open@xake-egutegia');
      expect(countryOnlyBody).not.toContain('2026-12-28-mock-lisbon-open@xake-egutegia');
    } finally {
      vi.doUnmock('../src/generated/tournaments-extended.json');
      vi.resetModules();
      vi.useRealTimers();
    }
  });
});

describe('text linkification and localization', () => {
  it('turns URLs, bare domains, and emails into clickable links while escaping HTML', () => {
    const input =
      'Izen-ematea online (https://forms.gle/kBidekkc4gaUcyYX9), Turismo Bulegoan (www.deba.eus), xake.app, fnajedrez.com edo info@fnajedrez.com <script>alert(1)</script>.';
    const html = linkifyToHtml(input);

    expect(html).toContain(
      '(<a class="inline-link" href="https://forms.gle/kBidekkc4gaUcyYX9" target="_blank" rel="noopener">https://forms.gle/kBidekkc4gaUcyYX9</a>)',
    );
    expect(html).toContain(
      '(<a class="inline-link" href="https://www.deba.eus" target="_blank" rel="noopener">www.deba.eus</a>)',
    );
    expect(html).toContain(
      '<a class="inline-link" href="https://xake.app" target="_blank" rel="noopener">xake.app</a>',
    );
    expect(html).toContain(
      '<a class="inline-link" href="https://fnajedrez.com" target="_blank" rel="noopener">fnajedrez.com</a>',
    );
    expect(html).toContain('<a class="inline-link" href="mailto:info@fnajedrez.com">info@fnajedrez.com</a>');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
  });

  it('returns Basque copy in EU mode and Spanish copy in ES mode for all tournaments', () => {
    const deba = TOURNAMENTS.find((t) => t.slug === '2026-12-29-gabonetako-xake-festa-deba-2026');
    expect(deba).toBeTruthy();
    expect(localizedSummary(deba!, 'eu')).toContain('16 urtetik beherakoentzat');
    expect(localizedSummary(deba!, 'es')).toContain('menores de 16 años');
    expect(localizedRegistration(deba!, 'eu')).toContain('Debako Turismo Bulegoan');
    expect(localizedRegistration(deba!, 'es')).toContain('Oficina de Turismo de Deba');
  });
});

describe('contest confirmation status', () => {
  it('flags Topo Bilbao 2026 as unconfirmed while ongoing, while confirmed Erandio Open stays confirmed', () => {
    const topo = TOURNAMENTS.find((t) => t.slug === '2026-12-14-v-torneo-topo-bilbao-2026');
    expect(topo).toBeTruthy();
    const enrichedTopo = enrichTournament(topo!, null, '2026-12-15', 14 * 60);
    expect(enrichedTopo.is_today).toBe(true);
    expect(enrichedTopo.contest_phase).toBe('live');
    expect(enrichedTopo.is_unconfirmed).toBe(true);

    const erandio = TOURNAMENTS.find((t) => t.slug === '2026-12-17-xxxiii-open-internacional-ayuntamiento-de-erandi');
    expect(erandio).toBeTruthy();
    const enrichedErandio = enrichTournament(erandio!, null, '2026-12-18', 18 * 60);
    expect(enrichedErandio.is_today).toBe(true);
    expect(enrichedErandio.contest_phase).toBe('live');
    expect(enrichedErandio.is_unconfirmed).toBe(false);
  });

  it('treats contests with active Chess-Results or participant counts as confirmed even if metadata is partial', () => {
    const donostia = TOURNAMENTS.find((t) => t.slug === '2026-12-28-i-donostiako-gazte-sub-18-txapelketa');
    expect(donostia).toBeTruthy();
    const partialWithLiveRoster = {
      ...donostia!,
      elo_rated: null,
      elo_detail: 'Por confirmar',
      time_start: null,
      bases_url: null,
      poster_path: null,
      registration_url: null,
    };
    expect(isUnconfirmedContest(partialWithLiveRoster)).toBe(false);
    expect(
      isUnconfirmedContest({
        ...partialWithLiveRoster,
        chess_results_url: null,
        field_stats: null,
      }),
    ).toBe(true);
  });

  it('flags placeholder locations as unconfirmed until a real venue is confirmed', () => {
    const bergara = TOURNAMENTS.find((t) => t.slug === '2027-01-17-circuito-escolar-de-gipuzkoa-j2-bergara');
    expect(bergara).toBeTruthy();
    // Fixture with a placeholder venue: the live record gets its real venue once announced,
    // so the test must not depend on the current data still being a placeholder.
    const withPlaceholder = {
      ...bergara!,
      location: 'Bergara (sede exacta por confirmar)',
    };
    expect(isPlaceholderLocation(withPlaceholder.location)).toBe(true);
    expect(isUnconfirmedContest(withPlaceholder)).toBe(true);

    expect(
      isUnconfirmedContest({
        ...withPlaceholder,
        location: 'Polideportivo Labegaraieta, Bergara',
      }),
    ).toBe(false);
  });
});

describe('extended FIDE scope filtering, URLs, and formatting', () => {
  const base = TOURNAMENTS[0];
  const makeLocalNonFide = (): Tournament => ({
    ...base,
    slug: 'local-non-fide-test',
    title: 'Local Rapid Friendly',
    date_start: '2026-12-20',
    date_end: '2026-12-20',
    town: 'Oñati',
    province: 'Gipuzkoa',
    lat: 43.0342,
    lng: -2.4136,
    scope: undefined,
    country: undefined,
    elo_rated: false,
    elo_types: [],
    audience: 'open',
    eligible_categories: ['open'],
    min_birth_year: null,
    max_birth_year: null,
    age_data_complete: true,
  });

  const makeLocalFide = (): Tournament => ({
    ...base,
    slug: 'local-fide-test',
    title: 'Local FIDE Open',
    date_start: '2026-12-21',
    date_end: '2026-12-24',
    town: 'Donostia',
    province: 'Gipuzkoa',
    lat: 43.3183,
    lng: -1.9812,
    scope: undefined,
    country: undefined,
    elo_rated: true,
    elo_types: ['fide-standard'],
    audience: 'open',
    eligible_categories: ['open'],
    min_birth_year: null,
    max_birth_year: null,
    age_data_complete: true,
  });

  const makeLocalIparralde = (): Tournament => ({
    ...base,
    slug: 'local-iparralde-test',
    title: 'Tournoi Rapide Bayonne',
    date_start: '2026-12-22',
    date_end: '2026-12-22',
    town: 'Bayonne',
    province: 'Iparralde',
    lat: 43.4929,
    lng: -1.4748,
    scope: undefined,
    country: undefined,
    elo_rated: false,
    elo_types: [],
    audience: 'open',
    eligible_categories: ['open'],
    min_birth_year: null,
    max_birth_year: null,
    age_data_complete: true,
  });

  const makeExtendedOpen = (overrides: Partial<Tournament> = {}): Tournament => ({
    ...base,
    slug: 'extended-fr-open-test',
    title: 'Open FIDE Bordeaux',
    date_start: '2026-12-26',
    date_end: '2026-12-30',
    town: 'Bordeaux',
    province: 'Gironde',
    lat: 44.8378,
    lng: -0.5792,
    scope: 'extended',
    country: 'FR',
    fide_event_id: '518035',
    elo_rated: true,
    elo_types: ['fide-standard'],
    audience: 'open',
    eligible_categories: ['open'],
    min_birth_year: null,
    max_birth_year: null,
    age_data_complete: true,
    location: null,
    bases_url: null,
    poster_path: null,
    time_start: null,
    registration_url: null,
    chess_results_url: null,
    live_url: null,
    field_stats: null,
    ...overrides,
  });

  const londonExtended = () =>
    makeExtendedOpen({
      slug: 'extended-gb-london-test',
      title: 'London FIDE Open',
      town: 'London',
      province: 'England',
      lat: 51.5074,
      lng: -0.1278,
      country: 'GB',
      fide_event_id: '999001',
    });

  it('excludes extended tournaments by default and keeps eloOnly independent (Option A)', () => {
    const mixed = [makeLocalNonFide(), makeLocalFide(), makeExtendedOpen()];

    const defaultRes = filterTournaments(mixed, defaultFilterState(), FIXED_TODAY);
    expect(defaultRes.map((t) => t.slug)).toEqual(['local-non-fide-test', 'local-fide-test']);

    const extendedAnyElo = filterTournaments(
      mixed,
      { ...defaultFilterState(), includeExtended: true, eloOnly: false },
      FIXED_TODAY,
    );
    expect(extendedAnyElo.map((t) => t.slug)).toEqual([
      'local-non-fide-test',
      'local-fide-test',
      'extended-fr-open-test',
    ]);

    const extendedFideOnly = filterTournaments(
      mixed,
      { ...defaultFilterState(), includeExtended: true, eloOnly: true },
      FIXED_TODAY,
    );
    expect(extendedFideOnly.map((t) => t.slug)).toEqual([
      'local-fide-test',
      'extended-fr-open-test',
    ]);
  });

  it('resolves country codes including local Iparralde and filters by country', () => {
    const localEs = makeLocalFide();
    const localFr = makeLocalIparralde();
    const extFr = makeExtendedOpen();
    const extGb = londonExtended();

    expect(resolveTournamentCountry(localEs)).toBe('ES');
    expect(resolveTournamentCountry(localFr)).toBe('FR');
    expect(resolveTournamentCountry(extFr)).toBe('FR');
    expect(resolveTournamentCountry(extGb)).toBe('GB');

    expect(isExtendedTournament(localEs)).toBe(false);
    expect(isExtendedTournament(extFr)).toBe(true);

    const french = filterTournaments(
      [localEs, localFr, extFr, extGb],
      { ...defaultFilterState(), includeExtended: true, country: 'FR' },
      FIXED_TODAY,
    );
    expect(french.map((t) => t.slug)).toEqual(['local-iparralde-test', 'extended-fr-open-test']);
  });

  it('isolates extended adult opens from youth-only birth year searches', () => {
    const extOpen = makeExtendedOpen();
    const youthOnly = filterTournaments(
      [extOpen],
      { ...defaultFilterState(), includeExtended: true, birthYear: 2016, includeOpen: false },
      FIXED_TODAY,
    );
    expect(youthOnly).toHaveLength(0);

    const withOpen = filterTournaments(
      [extOpen],
      { ...defaultFilterState(), includeExtended: true, birthYear: 2016, includeOpen: true },
      FIXED_TODAY,
    );
    expect(withOpen.map((t) => t.slug)).toEqual(['extended-fr-open-test']);
  });

  it('exempts extended tournaments from isUnconfirmedContest', () => {
    const sparseExtended = makeExtendedOpen({
      location: null,
      bases_url: null,
      poster_path: null,
      time_start: null,
      registration_url: null,
      chess_results_url: null,
      live_url: null,
      field_stats: null,
    });
    expect(isUnconfirmedContest(sparseExtended)).toBe(false);
    expect(isUnconfirmedContest({ ...sparseExtended, scope: undefined })).toBe(true);
  });

  it('parses and serializes extended URL params, km cap 1500, and auto-enables includeExtended', () => {
    expect(parseFilterSearchParams(new URLSearchParams('km=1000')).maxKm).toBe(1000);
    expect(parseFilterSearchParams(new URLSearchParams('km=1500')).maxKm).toBe(1500);
    expect(parseFilterSearchParams(new URLSearchParams('km=1501')).maxKm).toBeNull();

    const km120 = parseFilterSearchParams(new URLSearchParams('km=120'));
    expect(km120.maxKm).toBe(120);
    expect(km120.includeExtended).toBe(false);

    const km250 = parseFilterSearchParams(new URLSearchParams('km=250'));
    expect(km250.maxKm).toBe(250);
    expect(km250.includeExtended).toBe(true);

    expect(parseFilterSearchParams(new URLSearchParams('extended=1')).includeExtended).toBe(true);
    expect(parseFilterSearchParams(new URLSearchParams('extended=true')).includeExtended).toBe(true);

    const countryFr = parseFilterSearchParams(new URLSearchParams('country=fr'));
    expect(countryFr.country).toBe('FR');
    expect(countryFr.includeExtended).toBe(true);

    const invalidCountry = parseFilterSearchParams(new URLSearchParams('country=zz'));
    expect(invalidCountry.country).toBeNull();
    expect(invalidCountry.includeExtended).toBe(false);

    const defaultQs = serializeFilterSearchParams(defaultFilterState());
    expect(defaultQs.has('extended')).toBe(false);
    expect(defaultQs.has('country')).toBe(false);

    const extendedState = {
      ...defaultFilterState(),
      includeExtended: true,
      country: 'FR' as const,
      maxKm: 1000,
    };
    const qs = serializeFilterSearchParams(extendedState);
    expect(qs.get('extended')).toBe('1');
    expect(qs.get('country')).toBe('FR');
    expect(qs.get('km')).toBe('1000');
    expect(parseFilterSearchParams(qs)).toEqual(extendedState);
  });

  it('handles London straight-line vs estimated road distance boundary', () => {
    const london = londonExtended();
    const extendedAll = filterTournaments(
      [london],
      { ...defaultFilterState(), originId: 'onati', includeExtended: true, maxKm: null },
      FIXED_TODAY,
    );
    expect(extendedAll.map((t) => t.slug)).toEqual(['extended-gb-london-test']);

    const capped1000 = filterTournaments(
      [london],
      { ...defaultFilterState(), originId: 'onati', includeExtended: true, maxKm: 1000 },
      FIXED_TODAY,
    );
    expect(capped1000).toHaveLength(0);
  });

  it('parses valid 4-digit birth years and rejects partial, non-digit, or out-of-range input', () => {
    expect(parseBirthYearInput('')).toBeNull();
    expect(parseBirthYearInput('2')).toBeNull();
    expect(parseBirthYearInput('20')).toBeNull();
    expect(parseBirthYearInput('201')).toBeNull();
    expect(parseBirthYearInput(null)).toBeNull();
    expect(parseBirthYearInput(undefined)).toBeNull();
    expect(parseBirthYearInput('1929')).toBeNull();
    expect(parseBirthYearInput('2026')).toBeNull();
    expect(parseBirthYearInput('2e3')).toBeNull();
    expect(parseBirthYearInput('2016.5')).toBeNull();
    expect(parseBirthYearInput('abcd')).toBeNull();
    expect(parseBirthYearInput('1930')).toBe(1930);
    expect(parseBirthYearInput('2016')).toBe(2016);
    expect(parseBirthYearInput(' 2016 ')).toBe(2016);
    expect(parseBirthYearInput('2025')).toBe(2025);
  });

  it('formats drive estimates cleanly across null, zero, minutes, and hours', () => {
    expect(formatDriveEstimate(0, 0)).toBe('0 km');
    expect(formatDriveEstimate(45, 42)).toBe('~45 km · ~42 min');
    expect(formatDriveEstimate(460, 385)).toBe('~460 km · ~6h 25m');
    expect(formatDriveEstimate(504, 420)).toBe('~504 km · ~7h');
    expect(formatDriveEstimate(120, null)).toBe('~120 km');
    expect(formatDriveEstimate(null, null)).toBe('');
  });
});
