import type { LocationPrecision, Tournament } from './types';

export interface TournamentMapData {
  embedUrl: string;
  osmUrl: string;
  directionsUrl: string;
  precision: LocationPrecision;
  zoom: number;
  placeLabel: string;
  lat: number;
  lng: number;
}

const TBD_LOCATION_RE =
  /\((?:[^)]*(?:por confirmar|zehazteke|sin confirmar|pendiente|\btbd\b)[^)]*)\)|\b(?:por confirmar|zehazteke|sin confirmar|pendiente|\btbd\b)\b/gi;

const TOWN_PROVINCE_ALIASES = new Set([
  'navarra',
  'nafarroa',
  'alava',
  'araba',
  'bizkaia',
  'vizcaya',
  'gipuzkoa',
  'guipuzcoa',
  'san',
  'sebastian',
  'mondragon',
]);

function normalizeGeoText(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function tokenizeAlpha(str: string): string[] {
  return normalizeGeoText(str)
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function isEssentiallyTownOnly(location: string, town: string, province: string): boolean {
  const locWords = tokenizeAlpha(location);
  if (locWords.length === 0) return true;
  const allowed = new Set([...tokenizeAlpha(town), ...tokenizeAlpha(province), ...TOWN_PROVINCE_ALIASES]);
  return locWords.every((w) => allowed.has(w));
}

function includesTown(location: string, town: string): boolean {
  const locNorm = normalizeGeoText(location);
  const townNorm = normalizeGeoText(town).trim();
  if (!townNorm) return false;
  if (locNorm.includes(townNorm)) return true;
  const parts = townNorm.split(/[\s/-]+/).filter((p) => p.length >= 4);
  return parts.some((p) => locNorm.includes(p));
}

export function formatPlaceLabel(location: string | null, town: string, province: string): string {
  const locClean = (location || '').replace(/\s+/g, ' ').trim().replace(/,+$/, '');
  const townClean = town.trim();
  const provClean = province.trim();

  if (!locClean || isEssentiallyTownOnly(locClean, townClean, provClean)) {
    return provClean ? `${townClean} (${provClean})` : townClean;
  }

  if (includesTown(locClean, townClean)) {
    return locClean;
  }

  return townClean ? `${locClean}, ${townClean}` : locClean;
}

function buildTownFallbackDirectionsQuery(location: string | null, town: string, province: string): string {
  const townClean = town.trim();
  const provClean = province.trim();
  const strippedLoc = (location || '')
    .replace(TBD_LOCATION_RE, '')
    .replace(/\s+/g, ' ')
    .replace(/[,/\-–]+$/, '')
    .trim();

  if (!strippedLoc || isEssentiallyTownOnly(strippedLoc, townClean, provClean)) {
    return provClean ? `${townClean}, ${provClean}` : townClean;
  }

  const parts = [strippedLoc];
  if (townClean && !includesTown(strippedLoc, townClean)) {
    parts.push(townClean);
  }
  if (provClean && !normalizeGeoText(strippedLoc).includes(normalizeGeoText(provClean))) {
    parts.push(provClean);
  }
  return parts.join(', ');
}

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

export function buildTournamentMapData(
  t: Pick<Tournament, 'lat' | 'lng' | 'location' | 'town' | 'province' | 'location_precision'>,
): TournamentMapData | null {
  const { lat, lng } = t;
  if (
    typeof lat !== 'number' ||
    typeof lng !== 'number' ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    return null;
  }

  const precision: LocationPrecision = t.location_precision === 'venue' ? 'venue' : 'town';
  const zoom = precision === 'venue' ? 16 : 13;
  const dLat = precision === 'venue' ? 0.0032 : 0.018;
  const dLng = precision === 'venue' ? 0.0048 : 0.027;

  const latStr = lat.toFixed(5);
  const lngStr = lng.toFixed(5);
  const minLat = clamp(lat - dLat, -85, 85).toFixed(5);
  const maxLat = clamp(lat + dLat, -85, 85).toFixed(5);
  const minLng = clamp(lng - dLng, -180, 180).toFixed(5);
  const maxLng = clamp(lng + dLng, -180, 180).toFixed(5);

  const embedUrl = `https://www.openstreetmap.org/export/embed.html?bbox=${minLng},${minLat},${maxLng},${maxLat}&layer=mapnik&marker=${latStr},${lngStr}`;
  const osmUrl = `https://www.openstreetmap.org/?mlat=${latStr}&mlon=${lngStr}#map=${zoom}/${latStr}/${lngStr}`;

  const dirQuery =
    precision === 'venue'
      ? `${latStr},${lngStr}`
      : buildTownFallbackDirectionsQuery(t.location, t.town, t.province);
  const directionsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(dirQuery)}`;

  return {
    embedUrl,
    osmUrl,
    directionsUrl,
    precision,
    zoom,
    placeLabel: formatPlaceLabel(t.location, t.town, t.province),
    lat,
    lng,
  };
}
