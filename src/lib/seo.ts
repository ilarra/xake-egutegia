import { SITE_CONFIG } from './config';
import { normalizeChessResultsUrl } from './stats';
import type { Tournament } from './types';

export interface LandingHub {
  slug: string;
  labelEu: string;
  labelEs: string;
  title: string;
  description: string;
  headingEu: string;
  headingEs: string;
  introEu: string;
  introEs: string;
  filterHref: string;
  icsHref: string;
  match: (t: Tournament) => boolean;
}

export const LANDING_HUBS: readonly LandingHub[] = [
  {
    slug: 'bizkaia',
    labelEu: 'Bizkaia',
    labelEs: 'Bizkaia / Vizcaya',
    title: 'Bizkaiko xake txapelketak / Torneos de ajedrez en Bizkaia | xake.app',
    description:
      'Bizkaiko xake txapelketen egutegi eguneratua (Bilbao, Barakaldo, Getxo, Erandio, Santurtzi, Durango, Sestao). Calendario actualizado de torneos abiertos y escolares de ajedrez en Bizkaia / Vizcaya.',
    headingEu: 'Bizkaiko xake txapelketak',
    headingEs: 'Torneos de ajedrez en Bizkaia / Vizcaya',
    introEu:
      'Bilbo, Barakaldo, Getxo, Erandio, Santurtzi, Durango, Abadiño, Elorrio eta Bizkaiko gainerako herrietako xake txapelketak (irekiak, eskolarrak eta FIDE ELO puntuagarriak).',
    introEs:
      'Calendario actualizado de torneos de ajedrez en Bizkaia (Bilbao, Barakaldo, Getxo, Erandio, Santurtzi, Durango, Abadiño y clubes locales): abiertos, rápidos, escolares y torneos FIDE.',
    filterHref: '/?town=bilbao&km=45',
    icsHref: '/calendar.ics?town=bilbao&km=45',
    match: (t) => t.province.toLowerCase() === 'bizkaia',
  },
  {
    slug: 'araba',
    labelEu: 'Araba',
    labelEs: 'Araba / Álava',
    title: 'Arabako xake txapelketak / Torneos de ajedrez en Álava | xake.app',
    description:
      'Arabako eta Gasteizko xake txapelketen egutegi eguneratua (FADA/AXF, eskolarrak, irekiak eta FIDE). Calendario de torneos de ajedrez en Álava y Vitoria-Gasteiz.',
    headingEu: 'Arabako xake txapelketak',
    headingEs: 'Torneos de ajedrez en Álava / Araba',
    introEu:
      'Gasteiz, Laudio, Amurrio eta Arabako xake txapelketak: Arabako Federazioaren (FADA/AXF) txapelketak, eskola kirola, Gabonetako eta San Prudentzioko irekiak.',
    introEs:
      'Calendario de torneos de ajedrez en Álava y Vitoria-Gasteiz: torneos abiertos, circuitos escolares, campeonatos oficiales FADA/AXF y rápidos de clubes alaveses.',
    filterHref: '/?town=vitoria-gasteiz&km=45',
    icsHref: '/calendar.ics?town=vitoria-gasteiz&km=45',
    match: (t) => t.province.toLowerCase() === 'araba',
  },
  {
    slug: 'gipuzkoa',
    labelEu: 'Gipuzkoa',
    labelEs: 'Gipuzkoa / Guipúzcoa',
    title: 'Gipuzkoako xake txapelketak / Torneos de ajedrez en Gipuzkoa | xake.app',
    description:
      'Gipuzkoako xake txapelketen egutegi eguneratua (Donostia, Irun, Errenteria, Oñati, Bergara, Tolosa, Azkoitia). Calendario de torneos de ajedrez en Gipuzkoa.',
    headingEu: 'Gipuzkoako xake txapelketak',
    headingEs: 'Torneos de ajedrez en Gipuzkoa',
    introEu:
      'Donostia, Irun, Errenteria, Oñati, Bergara, Tolosa, Azkoitia, Deba, Zumaia eta Gipuzkoako xake txapelketak: Eskolarteko Zirkuitua, irekiak eta FIDE txapelketak.',
    introEs:
      'Calendario de torneos de ajedrez en Gipuzkoa: Circuito Escolar de Gipuzkoa, abiertos internacionales, torneos de Navidad y rápidos de clubes locales.',
    filterHref: '/?town=donostia&km=75',
    icsHref: '/calendar.ics?town=donostia&km=75',
    match: (t) => t.province.toLowerCase() === 'gipuzkoa',
  },
  {
    slug: 'nafarroa',
    labelEu: 'Nafarroa',
    labelEs: 'Nafarroa / Navarra',
    title: 'Nafarroako xake txapelketak / Torneos de ajedrez en Navarra | xake.app',
    description:
      'Nafarroako xake txapelketen egutegi eguneratua (Iruña, Sakana, Barañáin, Berriozar, CIE eskolarrak). Calendario de torneos de ajedrez en Navarra.',
    headingEu: 'Nafarroako xake txapelketak',
    headingEs: 'Torneos de ajedrez en Navarra / Nafarroa',
    introEu:
      'Iruña, Sakana, Berriozar, Oberena, San Juan eta Nafarroako Xake Federazioaren (FNA) egutegiko txapelketa irekiak eta CIE Eskola Zirkuitua.',
    introEs:
      'Calendario de torneos de ajedrez en Navarra (Pamplona, Sakana, Berriozar, Oberena, San Juan): Circuito Escolar CIE de la FNA, abiertos y torneos rápidos.',
    filterHref: '/?town=pamplona&km=75',
    icsHref: '/calendar.ics?town=pamplona&km=75',
    match: (t) => t.province.toLowerCase() === 'nafarroa',
  },
  {
    slug: 'escolar',
    labelEu: 'Eskolarrak / Gazteak',
    labelEs: 'Escolar / Juvenil',
    title: 'Eskolarteko eta gazteen xake txapelketak / Ajedrez escolar Euskadi y Navarra | xake.app',
    description:
      'Sub-8, Sub-10, Sub-12, Sub-14, Sub-16 eta Sub-18 xake txapelketak Euskal Herrian eta Nafarroan. Torneos de ajedrez escolar y juvenil en Gipuzkoa, Bizkaia, Álava y Navarra.',
    headingEu: 'Eskolarteko eta gazteen xake txapelketak',
    headingEs: 'Torneos de ajedrez escolar y juvenil',
    introEu:
      'Benjamin, Alebin, Infantil, Kadete eta Jubenil mailetako txapelketak (Sub-8tik Sub-18ra) Gipuzkoa, Bizkaia, Araba eta Nafarroan.',
    introEs:
      'Torneos escolares y juveniles (Benjamín, Alevín, Infantil, Cadete y Juvenil; Sub-8 a Sub-18) en Gipuzkoa, Bizkaia, Álava y Navarra.',
    filterHref: '/?cat=sub-12',
    icsHref: '/calendar.ics?cat=sub-12',
    match: (t) => t.audience === 'youth' || t.audience === 'both',
  },
  {
    slug: 'fide',
    labelEu: 'FIDE ELO',
    labelEs: 'Torneos FIDE ELO',
    title: 'FIDE ELO xake txapelketak / Torneos de ajedrez valederos para ELO FIDE | xake.app',
    description:
      'FIDE ELO puntuagarriak diren xake txapelketak (Standard, Rapid, Blitz) Euskal Herrian eta Nafarroan. Torneos de ajedrez valederos para ELO FIDE en País Vasco y Navarra.',
    headingEu: 'FIDE ELO puntuagarriko xake txapelketak',
    headingEs: 'Torneos de ajedrez valederos para ELO FIDE',
    introEu:
      'Euskal Herrian eta Nafarroan FIDE ELO (Standard, Rapid eta Blitz) puntuatzen duten txapelketa ireki eta ofizialen egutegia.',
    introEs:
      'Calendario de torneos abiertos y oficiales valederos para ELO FIDE (Standard, Rapid y Blitz) en Bizkaia, Álava, Gipuzkoa y Navarra.',
    filterHref: '/?elo=1',
    icsHref: '/calendar.ics?elo=1',
    match: (t) => t.elo_rated === true,
  },
];

export function provinceToHub(province: string): LandingHub | null {
  const norm = province.trim().toLowerCase();
  return LANDING_HUBS.find((h) => h.slug === norm) || null;
}

export function normalizeSiteUrl(site?: URL | string | null): string {
  return (site ? site.toString() : SITE_CONFIG.defaultSiteUrl).replace(/\/$/, '');
}

export function buildWebsiteJsonLd(siteUrl: string): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: SITE_CONFIG.brandName,
    url: `${siteUrl}/`,
    inLanguage: ['eu', 'es'],
    description:
      'Euskal Herriko eta Nafarroako xake txapelketen egutegi irekia (Gipuzkoa, Bizkaia, Araba, Nafarroa).',
    publisher: {
      '@type': 'Organization',
      name: SITE_CONFIG.brandName,
      url: `${siteUrl}/`,
    },
  };
}

export function buildBreadcrumbJsonLd(
  items: Array<{ name: string; path: string }>,
  siteUrl: string,
): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, idx) => ({
      '@type': 'ListItem',
      position: idx + 1,
      name: item.name,
      item: item.path === '/' ? `${siteUrl}/` : `${siteUrl}${item.path}`,
    })),
  };
}

export interface ParsedTournamentOffer {
  price: number;
  isFree: boolean;
  description?: string;
}

const PURE_FREE_RE = /\b(gratuit[oa]|doan|doakoa|gratis|sin cuota)\b/i;
const CHARITY_FOOD_RE = /\balimentos\b/i;

export function parseTournamentOffer(t: Pick<Tournament, 'fee' | 'registration_info' | 'registration_info_eu'>): ParsedTournamentOffer | null {
  const rawFee = (t.fee || '').trim();
  if (rawFee) {
    const prices: number[] = [];
    const euroRegex = /(?:^|[^\d+])(?:(\d+(?:[.,]\d{1,2})?)\s*€|€\s*(\d+(?:[.,]\d{1,2})?))/g;
    for (const m of rawFee.matchAll(euroRegex)) {
      const rawNum = m[1] ?? m[2];
      if (!rawNum) continue;
      const val = Number.parseFloat(rawNum.replace(',', '.'));
      if (Number.isFinite(val) && val >= 0) {
        prices.push(val);
      }
    }

    if (prices.length > 0) {
      const minPrice = Math.min(...prices);
      const isSimpleSingle = /^\d+(?:[.,]\d{1,2})?\s*€$/.test(rawFee);
      return {
        price: minPrice,
        isFree: minPrice === 0,
        ...(isSimpleSingle ? {} : { description: rawFee }),
      };
    }

    if (PURE_FREE_RE.test(rawFee) || CHARITY_FOOD_RE.test(rawFee)) {
      const isSimpleFree = /^(gratuit[oa]|doan|doakoa|gratis)$/i.test(rawFee);
      return {
        price: 0,
        isFree: true,
        ...(isSimpleFree ? {} : { description: rawFee }),
      };
    }

    return null;
  }

  const regText = `${t.registration_info || ''} ${t.registration_info_eu || ''}`.trim();
  if (regText && /\b(sin cuota|inscripci[oó]n gratuita|izen-emate doakoa|doako izen-ematea)\b/i.test(regText)) {
    return { price: 0, isFree: true };
  }

  return null;
}

export function buildTournamentDescription(t: Tournament): string {
  const explicit = (t.public_summary || '').trim() || (t.public_summary_eu || '').trim();
  if (explicit) return explicit;

  const dateDisplay =
    t.date_end && t.date_end !== t.date_start ? `${t.date_start} – ${t.date_end}` : t.date_start;
  const place = t.province ? `${t.town} (${t.province})` : t.town;
  const parts: string[] = [`${t.title} — ${place}, ${dateDisplay}`];

  const format = (t.format || '').trim().replace(/\.+$/, '');
  if (format) {
    parts.push(format);
  }

  const cats = t.categories_raw
    .map((c) => c.trim())
    .filter(Boolean)
    .join(', ')
    .replace(/\.+$/, '');
  if (cats && !format.toLowerCase().includes(cats.toLowerCase())) {
    parts.push(cats);
  }

  if (t.elo_rated === true) {
    parts.push(`ELO: ${(t.elo_detail || 'FIDE').trim().replace(/\.+$/, '')}`);
  }

  const organizer = (t.organizer || '').trim().replace(/\.+$/, '');
  if (organizer) {
    parts.push(`Organiza: ${organizer}`);
  }

  return `${parts.join('. ')}.`;
}

export function buildTournamentJsonLd(t: Tournament, siteUrl: string): Record<string, unknown> {
  const startDate = t.time_start ? `${t.date_start}T${t.time_start}:00` : t.date_start;
  const endDate = t.time_end ? `${t.date_end}T${t.time_end}:00` : t.date_end;
  const eventUrl = `${siteUrl}/t/${t.slug}`;
  const primaryInfoUrl =
    t.source_url || t.bases_url || normalizeChessResultsUrl(t.chess_results_url) || eventUrl;
  const imageUrl = t.poster_path
    ? t.poster_path.startsWith('http')
      ? t.poster_path
      : `${siteUrl}${t.poster_path.startsWith('/') ? '' : '/'}${t.poster_path}`
    : `${siteUrl}/og-default.png`;

  const event: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'SportsEvent',
    sport: 'Chess',
    name: t.title,
    url: eventUrl,
    startDate,
    endDate,
    eventStatus: 'https://schema.org/EventScheduled',
    eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
    image: [imageUrl],
    location: {
      '@type': 'Place',
      name: t.location || t.town,
      address: {
        '@type': 'PostalAddress',
        addressLocality: t.town,
        addressRegion: t.province,
        addressCountry: 'ES',
      },
      geo: {
        '@type': 'GeoCoordinates',
        latitude: t.lat,
        longitude: t.lng,
      },
    },
  };

  event.description = buildTournamentDescription(t);
  if (t.organizer) {
    event.organizer = {
      '@type': 'Organization',
      name: t.organizer,
      url: primaryInfoUrl,
    };
    event.performer = {
      '@type': 'PerformingGroup',
      name: t.organizer,
    };
  }
  if (typeof t.capacity === 'number' && t.capacity > 0) {
    event.maximumAttendeeCapacity = t.capacity;
  }

  const parsedOffer = parseTournamentOffer(t);
  if (parsedOffer) {
    if (parsedOffer.isFree) {
      event.isAccessibleForFree = true;
    }
    const validFrom = t.reg_open || t.created || undefined;
    event.offers = {
      '@type': 'Offer',
      url: primaryInfoUrl,
      price: parsedOffer.price,
      priceCurrency: 'EUR',
      availability: 'https://schema.org/InStock',
      ...(validFrom ? { validFrom } : {}),
      ...(parsedOffer.description ? { description: parsedOffer.description } : {}),
    };
  }

  return event;
}

export function buildCollectionJsonLd(params: {
  name: string;
  description: string;
  path: string;
  tournaments: Tournament[];
  siteUrl: string;
}): Record<string, unknown> {
  const pageUrl = params.path === '/' ? `${params.siteUrl}/` : `${params.siteUrl}${params.path}`;
  return {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: params.name,
    description: params.description,
    url: pageUrl,
    mainEntity: {
      '@type': 'ItemList',
      numberOfItems: params.tournaments.length,
      itemListElement: params.tournaments.slice(0, 50).map((t, idx) => ({
        '@type': 'ListItem',
        position: idx + 1,
        url: `${params.siteUrl}/t/${t.slug}`,
        name: t.title,
      })),
    },
  };
}
