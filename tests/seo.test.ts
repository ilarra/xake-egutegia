import { describe, expect, it } from 'vitest';
import tournamentsData from '../src/generated/tournaments.json';
import {
  LANDING_HUBS,
  buildBreadcrumbJsonLd,
  buildCollectionJsonLd,
  buildTournamentDescription,
  buildTournamentJsonLd,
  buildWebsiteJsonLd,
  parseTournamentOffer,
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
    expect(ld.organizer.url).toBeTruthy();
    expect(ld.performer).toEqual({ '@type': 'PerformingGroup', name: sample.organizer });
  });

  it('populates organizer.url, performer, and non-empty description on every tournament in the dataset', () => {
    for (const t of tournaments) {
      const ld = buildTournamentJsonLd(t, 'https://xake.app') as Record<string, any>;
      expect(typeof ld.description, `missing description on ${t.slug}`).toBe('string');
      expect(ld.description.trim().length, `empty description on ${t.slug}`).toBeGreaterThan(0);
      if (t.organizer) {
        expect(ld.organizer?.url, `missing organizer.url on ${t.slug}`).toMatch(/^https?:\/\//);
        expect(ld.performer, `missing performer on ${t.slug}`).toEqual({
          '@type': 'PerformingGroup',
          name: t.organizer,
        });
      }
      if (ld.offers) {
        expect(ld.offers['@type']).toBe('Offer');
        expect(ld.offers.url).toMatch(/^https?:\/\//);
        expect(typeof ld.offers.price).toBe('number');
        expect(ld.offers.priceCurrency).toBe('EUR');
        expect(ld.offers.availability).toBe('https://schema.org/InStock');
      }
    }
  });

  it('parses free, paid, tiered, and unknown tournament fees accurately into schema.org offers', () => {
    expect(parseTournamentOffer({ fee: 'Gratuito', registration_info: null, registration_info_eu: null })).toEqual({
      price: 0,
      isFree: true,
    });
    expect(parseTournamentOffer({ fee: '6 €', registration_info: null, registration_info_eu: null })).toEqual({
      price: 6,
      isFree: false,
    });
    expect(
      parseTournamentOffer({
        fee: '5 € (Oñatiarrak doan / gratis Oñati)',
        registration_info: null,
        registration_info_eu: null,
      }),
    ).toEqual({
      price: 5,
      isFree: false,
      description: '5 € (Oñatiarrak doan / gratis Oñati)',
    });
    expect(
      parseTournamentOffer({
        fee: '15 € (12 € Sub-18 / +55; >2300 gratis; +3 € el día 17)',
        registration_info: null,
        registration_info_eu: null,
      }),
    ).toEqual({
      price: 12,
      isFree: false,
      description: '15 € (12 € Sub-18 / +55; >2300 gratis; +3 € el día 17)',
    });
    expect(
      parseTournamentOffer({
        fee: '27 € senior / 22 € Sub-18–Sub-12 (2010–2016) / 17 € Sub-10–Sub-8 (≥2017)',
        registration_info: null,
        registration_info_eu: null,
      }),
    ).toEqual({
      price: 17,
      isFree: false,
      description: '27 € senior / 22 € Sub-18–Sub-12 (2010–2016) / 17 € Sub-10–Sub-8 (≥2017)',
    });
    expect(
      parseTournamentOffer({
        fee: '4 kg de alimentos no perecederos (Banco de Alimentos / Cruz Roja)',
        registration_info: null,
        registration_info_eu: null,
      }),
    ).toEqual({
      price: 0,
      isFree: true,
      description: '4 kg de alimentos no perecederos (Banco de Alimentos / Cruz Roja)',
    });
    expect(
      parseTournamentOffer({
        fee: null,
        registration_info: 'Inscripción online. Sin cuota ni requisito de ID FIDE.',
        registration_info_eu: null,
      }),
    ).toEqual({
      price: 0,
      isFree: true,
    });
    expect(parseTournamentOffer({
      fee: null,
      registration_info: 'Consultar bases oficiales.',
      registration_info_eu: null,
    })).toBeNull();
  });

  it('returns explicit summary or synthesizes a clean fallback description without duplication', () => {
    const base = tournaments.find(
      (t) => t.slug === '2026-12-12-xxxv-torneo-santo-tomas-santamasetako-txapelketa',
    )!;
    expect(base).toBeTruthy();

    const fallback = buildTournamentDescription({
      ...base,
      public_summary: '   ',
      public_summary_eu: '\n',
    });
    expect(fallback).toBe(
      'XXXV Torneo Santo Tomás - Santamasetako Txapelketa — Arrasate (Gipuzkoa), 2026-12-12. Rápidas por equipos (Circuito de la Amistad / CVR). Organiza: Arrasate-San Andrés Xake Elkartea.',
    );
    expect(
      (buildTournamentJsonLd({ ...base, public_summary: null, public_summary_eu: null }, 'https://xake.app') as Record<string, any>).description,
    ).toBe(fallback);

    expect(
      buildTournamentDescription({
        ...base,
        public_summary: 'Resumen oficial.',
        public_summary_eu: 'Laburpen ofiziala.',
      }),
    ).toBe('Resumen oficial.');

    expect(
      buildTournamentDescription({
        ...base,
        public_summary: '   ',
        public_summary_eu: 'Laburpen ofiziala.',
      }),
    ).toBe('Laburpen ofiziala.');

    const withExtras = buildTournamentDescription({
      ...base,
      date_end: '2026-12-13',
      format: 'Suizo 6 rondas.',
      categories_raw: ['Sub-12', 'Open'],
      elo_rated: true,
      elo_detail: 'FIDE Rapid',
      public_summary: null,
      public_summary_eu: null,
    });
    expect(withExtras).toBe(
      'XXXV Torneo Santo Tomás - Santamasetako Txapelketa — Arrasate (Gipuzkoa), 2026-12-12 – 2026-12-13. Suizo 6 rondas. Sub-12, Open. ELO: FIDE Rapid. Organiza: Arrasate-San Andrés Xake Elkartea.',
    );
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
