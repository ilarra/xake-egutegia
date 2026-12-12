import { describe, expect, it } from 'vitest';
import tournamentsData from '../src/generated/tournaments.json';
import {
  renderConfirmationEmail,
  renderDigestEmail,
  renderManageLinkEmail,
  selectDigestTournaments,
} from '../src/lib/newsletter/digest';
import { deriveSubscriberAudiences, selectSponsorForSubscriber } from '../src/lib/newsletter/sponsors';
import type { SavedFilters, SponsorRow } from '../src/lib/newsletter/types';
import type { Tournament } from '../src/lib/types';

const BASE_FILTERS: SavedFilters = {
  originId: 'onati',
  maxKm: 60,
  birthYear: 2016,
  includeOpen: true,
  category: null,
  eloOnly: false,
  eloType: null,
  duration: 'all',
};

describe('sponsor selection & weekly digest rendering', () => {
  const tournaments = tournamentsData as Tournament[];

  it('filters to the 6-week lookahead window and identifies closing-soon and new tournaments', () => {
    const res = selectDigestTournaments(tournaments, BASE_FILTERS, '2026-12-07', 42);
    expect(res.matched.length).toBeGreaterThan(0);
    for (const t of res.matched) {
      expect(t.date_start <= '2027-01-18' || t.date_end >= '2026-12-07').toBe(true);
    }
    for (const t of res.closingSoon) {
      expect(t.reg_deadline).toBeTruthy();
      expect(t.reg_deadline! >= '2026-12-07' && t.reg_deadline! <= '2026-12-17').toBe(true);
    }
  });

  it('selects matching sponsor by matched-tournament provinces, unified audience tags, and priority', () => {
    const tags = deriveSubscriberAudiences(BASE_FILTERS, 'family');
    expect(tags.has('youth')).toBe(true);
    expect(tags.has('open')).toBe(true);
    expect(tags.has('family')).toBe(true);
    expect(tags.has('fide')).toBe(false);

    const sponsors: SponsorRow[] = [
      {
        id: 1,
        kind: 'sponsor',
        active: 1,
        priority: 1,
        start_date: '2026-12-01',
        end_date: '2026-12-31',
        provinces_json: null,
        audiences_json: null,
        title_eu: 'Orokorra',
        title_es: 'General',
        body_eu: 'Testua',
        body_es: 'Texto',
        cta_label_eu: 'Ikusi',
        cta_label_es: 'Ver',
        cta_url: 'https://example.com/gen',
        created_at: '2026-12-01T00:00:00Z',
      },
      {
        id: 2,
        kind: 'featured_tournament',
        active: 1,
        priority: 5,
        start_date: '2026-12-01',
        end_date: '2026-12-31',
        provinces_json: JSON.stringify(['Araba']),
        audiences_json: JSON.stringify(['youth']),
        title_eu: 'Arabako Eskola',
        title_es: 'Escolar Álava',
        body_eu: 'Nabarmendua',
        body_es: 'Destacado',
        cta_label_eu: 'Izena eman',
        cta_label_es: 'Inscribirse',
        cta_url: 'https://example.com/araba',
        created_at: '2026-12-02T00:00:00Z',
      },
      {
        id: 3,
        kind: 'sponsor',
        active: 1,
        priority: 10,
        start_date: '2027-01-01',
        end_date: '2027-01-31',
        provinces_json: null,
        audiences_json: null,
        title_eu: 'Etorkizunekoa',
        title_es: 'Futuro',
        body_eu: 'Ez aktibo',
        body_es: 'No activo',
        cta_label_eu: 'Ikusi',
        cta_label_es: 'Ver',
        cta_url: 'https://example.com/future',
        created_at: '2026-12-03T00:00:00Z',
      },
    ];
    const { matched } = selectDigestTournaments(tournaments, BASE_FILTERS, '2026-12-07', 42);
    const chosen = selectSponsorForSubscriber(sponsors, matched, BASE_FILTERS, 'family', '2026-12-07');
    expect(chosen?.id).toBe(2);

    // Malformed JSON in provinces_json must fail closed, not broadcast globally
    const malformed: SponsorRow = {
      ...sponsors[0],
      id: 99,
      priority: 100,
      provinces_json: '{bad json',
    };
    expect(selectSponsorForSubscriber([malformed], matched, BASE_FILTERS, 'family', '2026-12-07')).toBeNull();
  });

  it('renders bilingual HTML + text with List-Unsubscribe headers, sponsor label, and escapes XSS payloads', () => {
    const evilTournament: Tournament = {
      ...tournaments[0],
      slug: '2026-12-15-xss-test',
      title: 'Torneo <script>alert(1)</script> "Test"',
      date_start: '2026-12-15',
      date_end: '2026-12-15',
      reg_deadline: '2026-12-12',
      created: '2026-12-06',
    };
    const wideFilters: SavedFilters = { ...BASE_FILTERS, maxKm: null, birthYear: null };
    const { matched, closingSoon, newSlugs } = selectDigestTournaments([evilTournament], wideFilters, '2026-12-07', 42);

    const sponsor: SponsorRow = {
      id: 9,
      kind: 'sponsor',
      active: 1,
      priority: 1,
      start_date: '2026-12-01',
      end_date: '2026-12-31',
      provinces_json: null,
      audiences_json: null,
      title_eu: 'Xake <img src=x onerror=alert(1)> Eskola',
      title_es: 'Escuela Ajedrez',
      body_eu: 'Klaseak online',
      body_es: 'Clases online',
      cta_label_eu: 'Ikusi gehiago',
      cta_label_es: 'Ver más',
      cta_url: 'https://example.com/school',
      created_at: '2026-12-01T00:00:00Z',
    };

    const rendered = renderDigestEmail({
      subscriber: { lang: 'eu', manage_token: 'tok123', role: 'family' },
      filters: wideFilters,
      matched,
      closingSoon,
      newSlugs,
      sponsor,
      todayISO: '2026-12-07',
      siteUrl: 'https://xake.app',
    });

    expect(rendered.subject).toContain('xake.app');
    expect(rendered.html).not.toContain('<script>');
    expect(rendered.html).not.toContain('<img src=x');
    expect(rendered.html).toContain('&lt;script&gt;');
    expect(rendered.html).toContain('Berria');
    expect(rendered.html).toContain('Babeslea');
    expect(rendered.html).toContain('https://xake.app/newsletter?token=tok123');
    expect(rendered.html).toContain('https://xake.app/api/unsubscribe?token=tok123');
    expect(rendered.html).toContain('https://xake.app/privacy');
    expect(rendered.headers['List-Unsubscribe']).toBe('<https://xake.app/api/unsubscribe?token=tok123>');
    expect(rendered.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');

    const conf = renderConfirmationEmail({
      lang: 'es',
      confirmUrl: 'https://xake.app/api/confirm?token=abc',
      filters: BASE_FILTERS,
      siteUrl: 'https://xake.app',
    });
    expect(conf.html).toContain('https://xake.app/api/confirm?token=abc');
    expect(conf.text).toContain('https://xake.app/api/confirm?token=abc');
    expect(conf.html).toContain('cada miércoles');

    const confEuFri = renderConfirmationEmail({
      lang: 'eu',
      confirmUrl: 'https://xake.app/api/confirm?token=abc',
      filters: BASE_FILTERS,
      sendDay: 5,
      siteUrl: 'https://xake.app',
    });
    expect(confEuFri.html).toContain('ostiralero');
    expect(confEuFri.text).toContain('ostiralero');

    const confEsFri = renderConfirmationEmail({
      lang: 'es',
      confirmUrl: 'https://xake.app/api/confirm?token=abc',
      filters: BASE_FILTERS,
      sendDay: 5,
      siteUrl: 'https://xake.app',
    });
    expect(confEsFri.html).toContain('cada viernes');

    const manage = renderManageLinkEmail({
      lang: 'eu',
      manageUrl: 'https://xake.app/newsletter?token=tok123',
      siteUrl: 'https://xake.app',
    });
    expect(manage.html).toContain('https://xake.app/newsletter?token=tok123');
  });

  it('includes regional holiday pills, weather summaries, and driving indicators in EU and ES digest emails', () => {
    const xmasTournament: Tournament = {
      ...tournaments[0],
      slug: '2026-12-26-xmas-test',
      title: 'Torneo de Navidad',
      town: 'Oñati',
      province: 'Gipuzkoa',
      lat: 43.0342,
      lng: -2.4136,
      date_start: '2026-12-26',
      date_end: '2026-12-26',
      reg_deadline: null,
      bases_url: 'https://example.com/bases.pdf',
      chess_results_url: 'https://chess-results.com/tnr123.aspx',
      created: '2026-12-01',
    };
    const awayTournament: Tournament = {
      ...tournaments[0],
      slug: '2026-12-27-bergara-test',
      title: 'Torneo de Bergara',
      town: 'Bergara',
      province: 'Gipuzkoa',
      lat: 43.1175,
      lng: -2.4133,
      date_start: '2026-12-27',
      date_end: '2026-12-27',
      reg_deadline: null,
      bases_url: null,
      chess_results_url: null,
      created: '2026-12-01',
    };
    const wideFilters: SavedFilters = { ...BASE_FILTERS, maxKm: null, birthYear: null };
    const { matched, closingSoon, newSlugs } = selectDigestTournaments(
      [xmasTournament, awayTournament],
      wideFilters,
      '2026-12-20',
      42,
    );
    const weatherBySlug = {
      '2026-12-26-xmas-test': {
        date: '2026-12-26',
        weatherCode: 63,
        tempMin: 6.2,
        tempMax: 11.4,
        precipProb: 55,
      },
    };

    const euMail = renderDigestEmail({
      subscriber: { lang: 'eu', manage_token: 'tok-eu', role: 'family' },
      filters: wideFilters,
      matched,
      closingSoon,
      newSlugs,
      sponsor: null,
      weatherBySlug,
      todayISO: '2026-12-20',
      siteUrl: 'https://xake.app',
    });
    expect(euMail.html).toContain('Gabonak Gipuzkoan');
    expect(euMail.html).toContain('🌧️ 6°–11° · %55');
    expect(euMail.html).toContain('🚗 0 km');
    expect(euMail.html).toMatch(/🚗 ~\d+ km · ~\d+ min/);
    expect(euMail.html).toContain('Ikusi fitxa osoa →');
    expect(euMail.html).not.toContain('https://example.com/bases.pdf');
    expect(euMail.html).not.toContain('https://chess-results.com/tnr123.aspx');
    expect(euMail.text).toContain('Gabonak Gipuzkoan');
    expect(euMail.text).toContain('🌧️ 6°–11° · %55');

    const esMail = renderDigestEmail({
      subscriber: { lang: 'es', manage_token: 'tok-es', role: 'family' },
      filters: wideFilters,
      matched,
      closingSoon,
      newSlugs,
      sponsor: null,
      weatherBySlug,
      todayISO: '2026-12-20',
      siteUrl: 'https://xake.app',
    });
    expect(esMail.html).toContain('Navidad en Gipuzkoa');
    expect(esMail.html).toContain('🌧️ 6°–11° · 55%');
    expect(esMail.html).toContain('🚗 0 km');
    expect(esMail.html).toMatch(/🚗 ~\d+ km · ~\d+ min/);
    expect(esMail.html).toContain('Ver ficha completa →');
    expect(esMail.html).not.toContain('https://example.com/bases.pdf');
    expect(esMail.text).toContain('Navidad en Gipuzkoa');
    expect(esMail.text).toContain('🌧️ 6°–11° · 55%');
  });
});
