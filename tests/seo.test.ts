import { describe, expect, it } from 'vitest';
import tournamentsData from '../src/generated/tournaments.json';
import {
  LANDING_HUBS,
  buildBreadcrumbJsonLd,
  buildCollectionJsonLd,
  buildTournamentJsonLd,
  buildWebsiteJsonLd,
  provinceToHub,
} from '../src/lib/seo';
import type { Tournament } from '../src/lib/types';

describe('SEO helpers and structured data', () => {
  const tournaments = tournamentsData as Tournament[];

  it('exposes provincial and category hubs matching real inventory', () => {
    const slugs = LANDING_HUBS.map((h) => h.slug);
    expect(slugs).toEqual(['bizkaia', 'araba', 'gipuzkoa', 'nafarroa', 'escolar', 'fide']);

    for (const hub of LANDING_HUBS) {
      const matched = tournaments.filter(hub.match);
      expect(matched.length).toBeGreaterThan(0);
    }
  });

  it('maps tournament provinces to canonical hubs', () => {
    expect(provinceToHub('Bizkaia')?.slug).toBe('bizkaia');
    expect(provinceToHub('Araba')?.slug).toBe('araba');
    expect(provinceToHub('Gipuzkoa')?.slug).toBe('gipuzkoa');
    expect(provinceToHub('Nafarroa')?.slug).toBe('nafarroa');
    expect(provinceToHub('Unknown')).toBeNull();
  });

  it('builds valid schema.org SportsEvent JSON-LD for a tournament', () => {
    const sample = tournaments[0];
    const ld = buildTournamentJsonLd(sample, 'https://xake.app') as Record<string, any>;
    expect(ld['@type']).toBe('SportsEvent');
    expect(ld.sport).toBe('Chess');
    expect(ld.url).toBe(`https://xake.app/t/${sample.slug}`);
    expect(ld.location['@type']).toBe('Place');
    expect(ld.location.address.addressLocality).toBe(sample.town);
    expect(ld.location.geo.latitude).toBe(sample.lat);
  });

  it('builds WebSite, CollectionPage, and BreadcrumbList JSON-LD', () => {
    const siteLd = buildWebsiteJsonLd('https://xake.app');
    expect(siteLd['@type']).toBe('WebSite');

    const colLd = buildCollectionJsonLd({
      name: 'Bizkaia',
      description: 'Desc',
      path: '/bizkaia',
      tournaments: tournaments.slice(0, 5),
      siteUrl: 'https://xake.app',
    }) as Record<string, any>;
    expect(colLd['@type']).toBe('CollectionPage');
    expect(colLd.url).toBe('https://xake.app/bizkaia');
    expect(colLd.mainEntity.itemListElement.length).toBe(5);

    const bcLd = buildBreadcrumbJsonLd(
      [
        { name: 'xake.app', path: '/' },
        { name: 'Bizkaia', path: '/bizkaia' },
      ],
      'https://xake.app',
    ) as Record<string, any>;
    expect(bcLd['@type']).toBe('BreadcrumbList');
    expect(bcLd.itemListElement[1].item).toBe('https://xake.app/bizkaia');
  });
});
