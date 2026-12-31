import { describe, expect, it } from 'vitest';
import tournamentsData from '../src/generated/tournaments.json';
import {
  buildMonthCadence,
  buildTerritoryShares,
  clusterTournamentsByTown,
  kmToSvgRadius,
  projectGeoPoint,
  renderEloRangeSvg,
  renderMonthlyCadenceSvg,
  renderOverviewVisualHtml,
  renderTerritoryMapSvg,
} from '../src/lib/visuals';
import type { Tournament } from '../src/lib/types';

const TOURNAMENTS = tournamentsData as Tournament[];

describe('subtractive research-visuals SVG generators', () => {
  it('projects Basque Country capitals inside the SVG viewBox with true north-south / west-east ordering', () => {
    const bilbao = projectGeoPoint(43.263, -2.935);
    const donostia = projectGeoPoint(43.3224, -1.9839);
    const gasteiz = projectGeoPoint(42.8506, -2.6615);
    const pamplona = projectGeoPoint(42.8157, -1.6522);

    expect(bilbao.x).toBeLessThan(donostia.x);
    expect(donostia.x).toBeLessThan(pamplona.x);
    expect(donostia.y).toBeLessThan(gasteiz.y);
    expect(bilbao.y).toBeLessThan(pamplona.y);
    expect(kmToSvgRadius(45)).toBeGreaterThan(kmToSvgRadius(25));
  });

  it('clusters multiple tournaments in the same town and tracks FIDE status', () => {
    const clusters = clusterTournamentsByTown(TOURNAMENTS);
    expect(clusters.length).toBeGreaterThan(5);
    const totalCount = clusters.reduce((acc, c) => acc + c.tournaments.length, 0);
    expect(totalCount).toBe(TOURNAMENTS.length);
  });

  it('renders an interactive territory SVG map with origin radius ring and bilingual labels', () => {
    const svgEu = renderTerritoryMapSvg(TOURNAMENTS.slice(0, 12), {
      lang: 'eu',
      origin: { lat: 43.0342, lng: -2.4136, label: 'Oñati' },
      maxKm: 45,
    });
    expect(svgEu).toContain('class="vis-map-svg"');
    expect(svgEu).toContain('Kantauri itsasoa');
    expect(svgEu).toContain('vis-map-radius');
    expect(svgEu).toContain('Bilbo');
    expect(svgEu).toContain('Iruña');

    const svgEs = renderTerritoryMapSvg(TOURNAMENTS.slice(0, 12), {
      lang: 'es',
      origin: { lat: 43.0342, lng: -2.4136, label: 'Oñati' },
      maxKm: null,
    });
    expect(svgEs).toContain('Mar Cantábrico');
    expect(svgEs).toContain('Pamplona');
    expect(svgEs).not.toContain('vis-map-radius');
  });

  it('builds monthly cadence buckets and renders direct-labeled bars', () => {
    const buckets = buildMonthCadence(TOURNAMENTS, 'eu');
    expect(buckets.length).toBeGreaterThan(0);
    const svg = renderMonthlyCadenceSvg(TOURNAMENTS, 'es');
    expect(svg).toContain('class="vis-cadence-svg"');
    expect(svg).toContain('data-visual-month=');
  });

  it('summarizes territory shares across all 4 territories and renders accurate FIDE / non-FIDE overview HTML', () => {
    const shares = buildTerritoryShares(TOURNAMENTS, 'eu');
    expect(shares.map((s) => s.slug)).toEqual(['gipuzkoa', 'bizkaia', 'araba', 'nafarroa']);
    const fideCount = TOURNAMENTS.filter((t) => t.elo_rated === true).length;
    const nonFideCount = TOURNAMENTS.length - fideCount;

    const htmlEu = renderOverviewVisualHtml(TOURNAMENTS, {
      lang: 'eu',
      origin: { lat: 43.0342, lng: -2.4136, label: 'Oñati' },
      maxKm: 75,
    });
    expect(htmlEu).toContain('Datozen txapelketen mapa');
    expect(htmlEu).toContain('Hileko erritmoa');
    expect(htmlEu).toContain(`FIDE ELO (${fideCount})`);
    expect(htmlEu).toContain(`FIDE ELO gabe (${nonFideCount})`);
    expect(htmlEu).toContain('Oñati (≤ 75 km)');

    const htmlEs = renderOverviewVisualHtml(TOURNAMENTS, {
      lang: 'es',
      origin: null,
      maxKm: null,
    });
    expect(htmlEs).toContain(`FIDE ELO (${fideCount})`);
    expect(htmlEs).toContain(`Sin ELO FIDE (${nonFideCount})`);
  });

  it('renders an ELO range dumbbell SVG and separates labels on narrow or edge spreads', () => {
    const svg = renderEloRangeSvg(1428, 2440, 1836, 'eu');
    expect(svg).toContain('class="vis-elo-track-svg"');
    expect(svg).toContain('1428');
    expect(svg).toContain('1836');
    expect(svg).toContain('2440');
    expect(svg).toContain('Batez best. 1836');
    expect(renderEloRangeSvg(1800, 1800, 1800, 'eu')).toBe('');

    const narrow = renderEloRangeSvg(1645, 1657, 1651, 'es');
    expect(narrow).toContain('Media 1651');
    const xs = Array.from(narrow.matchAll(/class="vis-elo-end-lbl" x="([^"]+)"/g)).map((m) =>
      Number(m[1]),
    );
    expect(xs).toHaveLength(2);
    expect(xs[1] - xs[0]).toBeGreaterThanOrEqual(35);

    const lowEdge = renderEloRangeSvg(1000, 1020, 1010, 'eu');
    const lowXs = Array.from(lowEdge.matchAll(/class="vis-elo-end-lbl" x="([^"]+)"/g)).map((m) =>
      Number(m[1]),
    );
    expect(lowXs[0]).toBeGreaterThanOrEqual(24);
    expect(lowXs[1] - lowXs[0]).toBeGreaterThanOrEqual(35);
  });

  it('excludes extended pins from Basque overview map while keeping full monthly cadence count', () => {
    const base = TOURNAMENTS[0];
    const localEvent: Tournament = {
      ...base,
      slug: 'local-onati-non-fide',
      title: 'Local Oñati Rapid',
      date_start: '2026-12-12',
      date_end: '2026-12-12',
      town: 'Oñati',
      province: 'Gipuzkoa',
      lat: 43.0342,
      lng: -2.4136,
      scope: undefined,
      country: undefined,
      elo_rated: false,
      elo_types: [],
    };
    const londonExtendedEvent: Tournament = {
      ...base,
      slug: 'extended-london-fide-open',
      title: 'London FIDE Open',
      date_start: '2026-12-26',
      date_end: '2026-12-30',
      town: 'London',
      province: 'England',
      lat: 51.5074,
      lng: -0.1278,
      scope: 'extended',
      country: 'GB',
      elo_rated: true,
      elo_types: ['fide-standard'],
    };
    const onati = { lat: 43.0342, lng: -2.4136, label: 'Oñati' };

    const htmlEu = renderOverviewVisualHtml([localEvent, londonExtendedEvent], {
      lang: 'eu',
      origin: onati,
      maxKm: 1000,
      includeExtended: true,
    });
    expect(htmlEu).toContain('/t/local-onati-non-fide');
    expect(htmlEu).not.toContain('extended-london-fide-open');
    expect(htmlEu).not.toContain('vis-map-radius');
    expect(htmlEu).toContain('<span class="vis-map-scope-note">Euskal Herriko mapa bakarrik</span>');
    expect(htmlEu).toContain('data-visual-month="2026-12" aria-label="Abe: 2 (1 FIDE)"');
    expect(htmlEu).toContain('FIDE ELO (0)');
    expect(htmlEu).toContain('FIDE ELO gabe (1)');

    const htmlEs = renderOverviewVisualHtml([localEvent, londonExtendedEvent], {
      lang: 'es',
      origin: onati,
      maxKm: 1000,
      includeExtended: true,
    });
    expect(htmlEs).toContain('<span class="vis-map-scope-note">Mapa limitado a Euskal Herria</span>');
    expect(htmlEs).toContain('data-visual-month="2026-12" aria-label="Dic: 2 (1 FIDE)"');
    expect(htmlEs).toContain('FIDE ELO (0)');
    expect(htmlEs).toContain('Sin ELO FIDE (1)');

    const htmlLocalRadius = renderOverviewVisualHtml([localEvent, londonExtendedEvent], {
      lang: 'eu',
      origin: onati,
      maxKm: 75,
      includeExtended: true,
    });
    expect(htmlLocalRadius).toContain('vis-map-radius');
    expect(htmlLocalRadius).not.toContain('extended-london-fide-open');

    const gipuzkoaExtended: Tournament = {
      ...base,
      slug: 'extended-donostia-fide-open',
      title: 'Donostia FIDE Open',
      date_start: '2026-12-28',
      date_end: '2026-12-30',
      town: 'Donostia',
      province: 'Gipuzkoa',
      lat: 43.3183,
      lng: -1.9812,
      scope: 'extended',
      country: 'ES',
      elo_rated: true,
      elo_types: ['fide-standard'],
    };
    const htmlWithEsExt = renderOverviewVisualHtml([localEvent, gipuzkoaExtended], {
      lang: 'eu',
      origin: onati,
      maxKm: 1000,
      includeExtended: true,
    });
    expect(htmlWithEsExt).toMatch(/href="\/gipuzkoa">[\s\S]*?<span class="vis-territory-count">1<\/span>/);
    expect(htmlWithEsExt).toContain('data-visual-month="2026-12" aria-label="Abe: 2 (1 FIDE)"');
  });
});
