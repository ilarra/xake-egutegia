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

  it('summarizes territory shares across all 4 territories and renders overview HTML', () => {
    const shares = buildTerritoryShares(TOURNAMENTS, 'eu');
    expect(shares.map((s) => s.slug)).toEqual(['gipuzkoa', 'bizkaia', 'araba', 'nafarroa']);
    const html = renderOverviewVisualHtml(TOURNAMENTS, {
      lang: 'eu',
      origin: { lat: 43.0342, lng: -2.4136, label: 'Oñati' },
      maxKm: 75,
    });
    expect(html).toContain('Datozen txapelketen mapa');
    expect(html).toContain('Hileko erritmoa');
    expect(html).toContain('Oñati (≤ 75 km)');
  });

  it('renders an ELO range dumbbell SVG when min < max', () => {
    const svg = renderEloRangeSvg(1428, 2440, 1836, 'eu');
    expect(svg).toContain('class="vis-elo-track-svg"');
    expect(svg).toContain('1428');
    expect(svg).toContain('1836');
    expect(svg).toContain('2440');
    expect(renderEloRangeSvg(1800, 1800, 1800, 'eu')).toBe('');
  });
});
