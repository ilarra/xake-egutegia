import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearWeatherCache,
  describeWmoCode,
  formatWeatherCompact,
  formatWeatherDetail,
  getForecastTargetDate,
  getWeatherForTournaments,
} from '../src/lib/weather';

describe('Open-Meteo weather forecasts & formatting', () => {
  beforeEach(() => {
    clearWeatherCache();
  });

  it('handles 7-day forecast window including ongoing multi-day tournaments', () => {
    expect(
      getForecastTargetDate({ date_start: '2026-12-09', date_end: '2026-12-09' }, '2026-12-10'),
    ).toBeNull();
    expect(
      getForecastTargetDate({ date_start: '2026-12-08', date_end: '2026-12-12' }, '2026-12-10'),
    ).toBe('2026-12-10');
    expect(
      getForecastTargetDate({ date_start: '2026-12-17', date_end: '2026-12-17' }, '2026-12-10'),
    ).toBe('2026-12-17');
    expect(
      getForecastTargetDate({ date_start: '2026-12-18', date_end: '2026-12-18' }, '2026-12-10'),
    ).toBeNull();
  });

  it('formats WMO codes and compact/detail strings in Basque and Spanish', () => {
    expect(describeWmoCode(63, 'eu')).toEqual({ icon: '🌧️', label: 'Euria' });
    expect(describeWmoCode(63, 'es')).toEqual({ icon: '🌧️', label: 'Lluvia' });
    expect(describeWmoCode(0, 'eu')).toEqual({ icon: '☀️', label: 'Oskarbi' });

    const rainy = { date: '2026-12-12', weatherCode: 63, tempMin: 8.6, tempMax: 12.4, precipProb: 62 };
    expect(formatWeatherCompact(rainy, 'eu')).toBe('🌧️ 9°–12° · %62');
    expect(formatWeatherCompact(rainy, 'es')).toBe('🌧️ 9°–12° · 62%');
    expect(formatWeatherDetail(rainy, 'eu')).toBe('🌧️ Euria · 9°–12° · euri-aukera %62');
    expect(formatWeatherDetail(rainy, 'es')).toBe('🌧️ Lluvia · 9°–12° · prob. lluvia 62%');

    const dry = { date: '2026-12-13', weatherCode: 1, tempMin: 5.2, tempMax: 14.8, precipProb: 5 };
    expect(formatWeatherCompact(dry, 'eu')).toBe('🌤️ 5°–15°');
    expect(formatWeatherDetail(dry, 'es')).toBe('🌤️ Poco nuboso · 5°–15°');
  });

  it('normalizes single-location Open-Meteo object responses and caches results', async () => {
    let calls = 0;
    const mockFetch: typeof fetch = async () => {
      calls += 1;
      return new Response(
        JSON.stringify({
          latitude: 43.03,
          longitude: -2.41,
          daily: {
            time: ['2026-12-10', '2026-12-11', '2026-12-12'],
            weather_code: [3, 63, 51],
            temperature_2m_min: [3.0, 8.8, 9.7],
            temperature_2m_max: [11.2, 11.6, 11.3],
            precipitation_probability_max: [0, 48, 45],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const items = [
      { slug: 'onati-1', date_start: '2026-12-12', date_end: '2026-12-12', lat: 43.0342, lng: -2.4136 },
      { slug: 'onati-2', date_start: '2026-12-11', date_end: '2026-12-11', lat: 43.0341, lng: -2.4135 },
      { slug: 'far-future', date_start: '2026-12-26', date_end: '2026-12-26', lat: 43.0342, lng: -2.4136 },
    ];

    const res1 = await getWeatherForTournaments(items, '2026-12-10', {
      fetchFn: mockFetch,
      nowMs: 1_000_000,
    });
    expect(calls).toBe(1);
    expect(res1['onati-1']).toEqual({
      date: '2026-12-12',
      weatherCode: 51,
      tempMin: 9.7,
      tempMax: 11.3,
      precipProb: 45,
    });
    expect(res1['onati-2']?.weatherCode).toBe(63);
    expect(res1['far-future']).toBeUndefined();

    // Second call within TTL hits memory cache with zero additional fetches
    const res2 = await getWeatherForTournaments(items, '2026-12-10', {
      fetchFn: mockFetch,
      nowMs: 1_060_000,
    });
    expect(calls).toBe(1);
    expect(res2).toEqual(res1);
  });

  it('handles multi-location Open-Meteo array responses and deduplicates coordinates', async () => {
    let requestedUrl = '';
    const mockFetch: typeof fetch = async (input) => {
      requestedUrl = String(input);
      return new Response(
        JSON.stringify([
          {
            daily: {
              time: ['2026-12-12'],
              weather_code: [0],
              temperature_2m_min: [4],
              temperature_2m_max: [14],
              precipitation_probability_max: [0],
            },
          },
          {
            location_id: 1,
            daily: {
              time: ['2026-12-12'],
              weather_code: [61],
              temperature_2m_min: [7],
              temperature_2m_max: [12],
              precipitation_probability_max: [70],
            },
          },
        ]),
        { status: 200 },
      );
    };

    const items = [
      { slug: 'onati', date_start: '2026-12-12', date_end: '2026-12-12', lat: 43.034, lng: -2.414 },
      { slug: 'bilbao', date_start: '2026-12-12', date_end: '2026-12-12', lat: 43.263, lng: -2.935 },
    ];
    const res = await getWeatherForTournaments(items, '2026-12-10', { fetchFn: mockFetch });
    expect(requestedUrl).toContain('latitude=43.03%2C43.26');
    expect(res.onati?.weatherCode).toBe(0);
    expect(res.bilbao?.weatherCode).toBe(61);
  });

  it('degrades gracefully to {} on network or HTTP errors', async () => {
    const failFetch: typeof fetch = async () => {
      throw new Error('network down');
    };
    const items = [{ slug: 'onati', date_start: '2026-12-12', date_end: '2026-12-12', lat: 43.03, lng: -2.41 }];
    expect(await getWeatherForTournaments(items, '2026-12-10', { fetchFn: failFetch })).toEqual({});

    clearWeatherCache();
    const badStatusFetch: typeof fetch = async () => new Response('error', { status: 503 });
    expect(await getWeatherForTournaments(items, '2026-12-10', { fetchFn: badStatusFetch })).toEqual({});
  });
});
