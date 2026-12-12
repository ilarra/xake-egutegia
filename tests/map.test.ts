import { describe, expect, it } from 'vitest';
import { buildTournamentMapData, formatPlaceLabel } from '../src/lib/map';

describe('formatPlaceLabel', () => {
  it('avoids repeating the town name when location equals or already includes the town', () => {
    expect(formatPlaceLabel('Elgoibar', 'Elgoibar', 'Gipuzkoa')).toBe('Elgoibar (Gipuzkoa)');
    expect(formatPlaceLabel('Arrasate-Mondragón', 'Arrasate', 'Gipuzkoa')).toBe('Arrasate (Gipuzkoa)');
    expect(formatPlaceLabel('Donostia / San Sebastián', 'Donostia', 'Gipuzkoa')).toBe('Donostia (Gipuzkoa)');
    expect(formatPlaceLabel('Berriozar, Navarra', 'Berriozar', 'Nafarroa')).toBe('Berriozar (Nafarroa)');
    expect(formatPlaceLabel('Oñatiko Gaztelekua, Oñati', 'Oñati', 'Gipuzkoa')).toBe('Oñatiko Gaztelekua, Oñati');
  });

  it('appends the town when the venue label omits it, and handles null location', () => {
    expect(formatPlaceLabel('Frontón Municipal', 'Azkoitia', 'Gipuzkoa')).toBe('Frontón Municipal, Azkoitia');
    expect(formatPlaceLabel(null, 'Oñati', 'Gipuzkoa')).toBe('Oñati (Gipuzkoa)');
  });
});

describe('buildTournamentMapData', () => {
  it('builds a tight zoom-16 OpenStreetMap embed and coordinate directions for venue precision', () => {
    const map = buildTournamentMapData({
      lat: 43.03396,
      lng: -2.41516,
      location: 'Oñatiko Gaztelekua, Oñati',
      town: 'Oñati',
      province: 'Gipuzkoa',
      location_precision: 'venue',
    });

    expect(map).not.toBeNull();
    expect(map!.precision).toBe('venue');
    expect(map!.zoom).toBe(16);
    expect(map!.placeLabel).toBe('Oñatiko Gaztelekua, Oñati');
    expect(map!.embedUrl).toContain('https://www.openstreetmap.org/export/embed.html?bbox=');
    expect(map!.embedUrl).toContain('marker=43.03396,-2.41516');
    expect(map!.embedUrl).toContain('layer=mapnik');
    expect(map!.osmUrl).toBe('https://www.openstreetmap.org/?mlat=43.03396&mlon=-2.41516#map=16/43.03396/-2.41516');
    expect(map!.directionsUrl).toBe(
      `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent('43.03396,-2.41516')}`,
    );

    const bboxMatch = map!.embedUrl.match(/bbox=([^&]+)/);
    const [minLng, minLat, maxLng, maxLat] = bboxMatch![1].split(',').map(Number);
    expect(maxLat - minLat).toBeCloseTo(0.0064, 4);
    expect(maxLng - minLng).toBeCloseTo(0.0096, 4);
  });

  it('uses wider zoom-13 town framing and strips TBD parentheticals for town precision or omitted field', () => {
    const tbdMap = buildTournamentMapData({
      lat: 43.263,
      lng: -2.935,
      location: 'Bilbao (local por confirmar según inscritos)',
      town: 'Bilbao',
      province: 'Bizkaia',
    });

    expect(tbdMap).not.toBeNull();
    expect(tbdMap!.precision).toBe('town');
    expect(tbdMap!.zoom).toBe(13);
    expect(tbdMap!.osmUrl).toBe('https://www.openstreetmap.org/?mlat=43.26300&mlon=-2.93500#map=13/43.26300/-2.93500');
    expect(tbdMap!.directionsUrl).toBe(
      `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent('Bilbao, Bizkaia')}`,
    );

    const bboxMatch = tbdMap!.embedUrl.match(/bbox=([^&]+)/);
    const [minLng, minLat, maxLng, maxLat] = bboxMatch![1].split(',').map(Number);
    expect(maxLat - minLat).toBeCloseTo(0.036, 3);
    expect(maxLng - minLng).toBeCloseTo(0.054, 3);

    const namedFallback = buildTournamentMapData({
      lat: 43.17816,
      lng: -2.3115,
      location: 'Kultur Etxea, Kale Nagusia z/g, Azkoitia',
      town: 'Azkoitia',
      province: 'Gipuzkoa',
      location_precision: 'town',
    });
    expect(namedFallback!.directionsUrl).toBe(
      `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
        'Kultur Etxea, Kale Nagusia z/g, Azkoitia, Gipuzkoa',
      )}`,
    );
  });

  it('returns null for invalid or out-of-range coordinates', () => {
    expect(
      buildTournamentMapData({
        lat: Number.NaN,
        lng: -2.4,
        location: null,
        town: 'Oñati',
        province: 'Gipuzkoa',
      }),
    ).toBeNull();
    expect(
      buildTournamentMapData({
        lat: 95,
        lng: -2.4,
        location: null,
        town: 'Oñati',
        province: 'Gipuzkoa',
      }),
    ).toBeNull();
  });
});
