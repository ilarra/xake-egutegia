import holidaysData from '../data/holidays.json';
import type { Lang, Tournament } from './types';

export type HolidayRegion = 'euskadi' | 'nafarroa' | 'iparralde';
export type HolidayKind = 'school_break' | 'puente' | 'public_holiday';

export interface HolidayEntry {
  id: string;
  region: HolidayRegion;
  kind: 'public' | 'school';
  startDate: string;
  endDate: string;
  name: string;
  source: string;
}

export interface HolidayBadge {
  kind: HolidayKind;
  regions: HolidayRegion[];
  labelEu: string;
  labelEs: string;
  detailEu: string;
  detailEs: string;
}

const DEFAULT_HOLIDAYS = holidaysData as HolidayEntry[];

const REGION_ORDER: HolidayRegion[] = ['euskadi', 'nafarroa', 'iparralde'];

const REGION_LABEL: Record<HolidayRegion, { eu: string; es: string }> = {
  euskadi: { eu: 'Euskadi', es: 'Euskadi' },
  nafarroa: { eu: 'Nafarroa', es: 'Navarra' },
  iparralde: { eu: 'Iparralde', es: 'Iparralde' },
};

function stripAccents(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function addDaysISO(dateISO: string, days: number): string {
  const ts = Date.parse(`${dateISO}T00:00:00Z`);
  if (Number.isNaN(ts)) return dateISO;
  return new Date(ts + days * 86_400_000).toISOString().slice(0, 10);
}

function dayOfWeekUTC(dateISO: string): number {
  const ts = Date.parse(`${dateISO}T00:00:00Z`);
  return Number.isNaN(ts) ? -1 : new Date(ts).getUTCDay();
}

function rangesOverlap(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  return aStart <= bEnd && bStart <= aEnd;
}

function rangeTouchesWeekend(startISO: string, endISO: string): boolean {
  let cur = startISO;
  for (let i = 0; i < 7 && cur <= endISO; i += 1) {
    const dow = dayOfWeekUTC(cur);
    if (dow === 0 || dow === 6) return true;
    cur = addDaysISO(cur, 1);
  }
  return false;
}

function durationDays(startISO: string, endISO: string): number {
  const s = Date.parse(`${startISO}T00:00:00Z`);
  const e = Date.parse(`${endISO}T00:00:00Z`);
  if (Number.isNaN(s) || Number.isNaN(e) || e < s) return 1;
  return Math.floor((e - s) / 86_400_000) + 1;
}

function regionForProvince(province: string): HolidayRegion | null {
  const norm = stripAccents(province || '');
  if (norm.includes('nafarroa') && !norm.includes('beher')) return 'nafarroa';
  if (norm.includes('navarra')) return 'nafarroa';
  if (
    norm.includes('iparralde') ||
    norm.includes('lapurdi') ||
    norm.includes('zuberoa') ||
    norm.includes('beherea') ||
    norm.includes('behera') ||
    norm.includes('pyrenees-atlantiques')
  ) {
    return 'iparralde';
  }
  if (norm.includes('gipuzkoa') || norm.includes('bizkaia') || norm.includes('araba') || norm.includes('alava')) {
    return 'euskadi';
  }
  return null;
}

function includesIparraldePublic(province: string): boolean {
  const norm = stripAccents(province || '');
  return (
    regionForProvince(province) === 'iparralde' ||
    norm.includes('gipuzkoa') ||
    norm.includes('nafarroa') ||
    norm.includes('navarra')
  );
}

function localizeHolidayName(
  rawName: string,
  context: 'school' | 'puente' | 'public',
): { shortEu: string; shortEs: string } {
  const norm = stripAccents(rawName);
  if (norm.includes('navidad') || norm.includes('noel')) {
    return { shortEu: 'Gabonak', shortEs: 'Navidad' };
  }
  if (norm.includes('pascua') && context === 'school') {
    return { shortEu: 'Aste Santua', shortEs: 'Semana Santa' };
  }
  if (norm.includes('printemps')) {
    return { shortEu: 'Udaberriko oporrak', shortEs: 'Vacaciones de primavera' };
  }
  if (norm.includes('hiver')) {
    return { shortEu: 'Neguko oporrak', shortEs: 'Vacaciones de invierno' };
  }
  if (norm.includes('toussaint') && context === 'school') {
    return { shortEu: 'Udazkeneko oporrak', shortEs: 'Vacaciones de otoño' };
  }
  if (norm.includes('ascension') && context === 'school') {
    return { shortEu: 'Igokundeko zubia', shortEs: 'Puente de la Ascensión' };
  }
  if (norm.includes('constitucion') || norm.includes('inmaculada')) {
    return { shortEu: 'Abenduko zubia', shortEs: 'Puente de diciembre' };
  }
  if (norm.includes('trabajo') || norm.includes('trabajador') || norm.includes('travail')) {
    return context === 'puente'
      ? { shortEu: 'Maiatzeko zubia', shortEs: 'Puente de mayo' }
      : { shortEu: 'Maiatzak 1', shortEs: '1 de Mayo' };
  }
  if (norm.includes('todos los santos') || norm.includes('toussaint')) {
    return { shortEu: 'Santu Guztiak', shortEs: 'Todos los Santos' };
  }
  if (norm.includes('ano nuevo') || norm.includes("jour de l'an")) {
    return { shortEu: 'Urteberri', shortEs: 'Año Nuevo' };
  }
  if (norm.includes('epifania') || norm.includes('reyes')) {
    return { shortEu: 'Erregeak', shortEs: 'Reyes' };
  }
  if (norm.includes('san jose')) {
    return { shortEu: 'San Jose', shortEs: 'San José' };
  }
  if (norm.includes('francisco javier')) {
    return { shortEu: 'Frantzisko Xabierkoa', shortEs: 'San Francisco Javier' };
  }
  if (norm.includes('santiago')) {
    return { shortEu: 'Santiago', shortEs: 'Santiago' };
  }
  if (norm.includes('asuncion') || norm.includes('assomption')) {
    return { shortEu: 'Ama Birjina', shortEs: 'Asunción' };
  }
  if (norm.includes('fiesta nacional')) {
    return { shortEu: 'Urriak 12', shortEs: '12 de Octubre' };
  }
  if (norm.includes('jueves santo') || norm.includes('viernes santo') || norm.includes('lunes de pascua') || norm.includes('lundi de paques')) {
    return { shortEu: 'Aste Santua', shortEs: 'Semana Santa' };
  }
  if (norm.includes('victoire')) {
    return { shortEu: 'Maiatzak 8', shortEs: '8 de Mayo' };
  }
  if (norm.includes('armistice')) {
    return { shortEu: 'Azaroak 11', shortEs: '11 de Noviembre' };
  }
  if (norm.includes('fete nationale')) {
    return { shortEu: 'Uztailak 14', shortEs: '14 de Julio' };
  }
  if (norm.includes('ascension')) {
    return { shortEu: 'Igokundea', shortEs: 'Ascensión' };
  }
  if (norm.includes('pentecote')) {
    return { shortEu: 'Mendekoste', shortEs: 'Pentecostés' };
  }
  return { shortEu: rawName, shortEs: rawName };
}

function uniqueSortedRegions(regions: HolidayRegion[]): HolidayRegion[] {
  const set = new Set(regions);
  return REGION_ORDER.filter((r) => set.has(r));
}

function formatRegionList(regions: HolidayRegion[], lang: Lang): string {
  return regions.map((r) => REGION_LABEL[r][lang]).join(', ');
}

function isBridgePublicDay(entryDate: string, startISO: string, endISO: string, touchesWeekend: boolean): boolean {
  const dow = dayOfWeekUTC(entryDate);
  if (rangesOverlap(entryDate, entryDate, startISO, endISO)) {
    // Direct holiday on Mon or Fri, or part of a multi-day weekend tournament
    return dow === 1 || dow === 5 || (touchesWeekend && durationDays(startISO, endISO) >= 2);
  }
  if (!touchesWeekend) return false;
  if (dow === 5 && entryDate === addDaysISO(startISO, -1)) return true; // Fri before Sat
  if (dow === 1 && entryDate === addDaysISO(endISO, 1)) return true; // Mon after Sun
  if (dow === 4 && entryDate === addDaysISO(startISO, -2)) return true; // Thu before Sat
  if (dow === 2 && (entryDate === addDaysISO(endISO, 2) || entryDate === addDaysISO(endISO, 3))) {
    // Tue after Sun or after Sat-only weekend (e.g. Dec 5 Sat -> Dec 8 Tue)
    return true;
  }
  return false;
}

export function getTournamentHolidayBadge(
  t: Pick<Tournament, 'date_start' | 'date_end' | 'province'>,
  entries: HolidayEntry[] = DEFAULT_HOLIDAYS,
): HolidayBadge | null {
  const start = t.date_start;
  const end = t.date_end || t.date_start;
  if (!start) return null;

  // Priority 1: School breaks
  const schoolHits = entries.filter(
    (e) => e.kind === 'school' && rangesOverlap(start, end, e.startDate, e.endDate),
  );
  if (schoolHits.length > 0) {
    const regions = uniqueSortedRegions(schoolHits.map((h) => h.region));
    const hegoaldeHit =
      schoolHits.find((h) => h.region === 'euskadi') ||
      schoolHits.find((h) => h.region === 'nafarroa');

    if (hegoaldeHit) {
      const loc = localizeHolidayName(hegoaldeHit.name, 'school');
      return {
        kind: 'school_break',
        regions,
        labelEu: loc.shortEu,
        labelEs: loc.shortEs,
        detailEu: `Eskola-oporrak (${formatRegionList(regions, 'eu')})`,
        detailEs: `Vacaciones escolares (${formatRegionList(regions, 'es')})`,
      };
    }

    const ipHit = schoolHits[0];
    const loc = localizeHolidayName(ipHit.name, 'school');
    return {
      kind: 'school_break',
      regions: ['iparralde'],
      labelEu: 'Iparralde oporrak',
      labelEs: 'Vacaciones Iparralde',
      detailEu: `${loc.shortEu} (Iparralde)`,
      detailEs: `${loc.shortEs} (Iparralde)`,
    };
  }

  // Priority 2: Public holidays & puentes
  const allowedPubRegions = new Set<HolidayRegion>(['euskadi', 'nafarroa']);
  if (includesIparraldePublic(t.province)) {
    allowedPubRegions.add('iparralde');
  }
  const pubEntries = entries.filter((e) => e.kind === 'public' && allowedPubRegions.has(e.region));
  const touchesWeekend = rangeTouchesWeekend(start, end);
  const primaryRegion = regionForProvince(t.province);

  interface PubCandidate {
    entry: HolidayEntry;
    direct: boolean;
    puente: boolean;
    score: number;
  }

  const windowStart = addDaysISO(start, -2);
  const windowEnd = addDaysISO(end, 3);
  const nearbyPubs = pubEntries.filter((e) => rangesOverlap(windowStart, windowEnd, e.startDate, e.endDate));

  const candidates: PubCandidate[] = [];
  for (const e of nearbyPubs) {
    const direct = rangesOverlap(start, end, e.startDate, e.endDate);
    const sameRegionNearbyBridge = pubEntries.some(
      (other) =>
        other.region === e.region &&
        other.startDate !== e.startDate &&
        rangesOverlap(windowStart, windowEnd, other.startDate, other.endDate) &&
        isBridgePublicDay(other.startDate, start, end, touchesWeekend),
    );
    const puente = isBridgePublicDay(e.startDate, start, end, touchesWeekend) || (direct && sameRegionNearbyBridge);

    if (!direct && !puente) continue;

    let score = 0;
    if (primaryRegion && e.region === primaryRegion) score += 100;
    if (e.region === 'euskadi') score += 20;
    else if (e.region === 'nafarroa') score += 10;
    if (direct) score += 8;
    if (puente) score += 4;

    candidates.push({ entry: e, direct, puente, score });
  }

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => b.score - a.score || a.entry.startDate.localeCompare(b.entry.startDate));

  // Prefer bridge holiday entry when the best cluster is a puente formed by an adjacent Mon/Tue/Thu/Fri holiday
  const best =
    candidates.find((c) => c.puente && c.entry.region === candidates[0].entry.region && isBridgePublicDay(c.entry.startDate, start, end, touchesWeekend)) ||
    candidates[0];

  const matchingRegions = uniqueSortedRegions(
    candidates
      .filter((c) => c.entry.startDate === best.entry.startDate || (best.puente && c.puente && c.entry.name === best.entry.name))
      .map((c) => c.entry.region),
  );

  // If the chosen holiday is also in euskadi, drop unrelated single-region noise unless primaryRegion is that single region
  const effectiveRegions =
    matchingRegions.includes('euskadi') || !primaryRegion
      ? matchingRegions
      : matchingRegions.includes(primaryRegion)
        ? matchingRegions.filter((r) => r === primaryRegion)
        : matchingRegions;

  const isOnlyNafarroa = effectiveRegions.length === 1 && effectiveRegions[0] === 'nafarroa';
  const isOnlyIparralde = effectiveRegions.length === 1 && effectiveRegions[0] === 'iparralde';

  const loc = localizeHolidayName(best.entry.name, best.puente ? 'puente' : 'public');
  const regionSuffixEu = isOnlyNafarroa ? ' (Nafarroa)' : isOnlyIparralde ? ' (Iparralde)' : '';
  const regionSuffixEs = isOnlyNafarroa ? ' (Navarra)' : isOnlyIparralde ? ' (Iparralde)' : '';

  if (best.puente) {
    const labelEu = loc.shortEu.toLowerCase().includes('zubia')
      ? `${loc.shortEu}${regionSuffixEu}`
      : best.direct
        ? `Zubia · ${loc.shortEu}${regionSuffixEu}`
        : `Zubia${regionSuffixEu}`;
    const labelEs = loc.shortEs.toLowerCase().includes('puente')
      ? `${loc.shortEs}${regionSuffixEs}`
      : best.direct
        ? `Puente · ${loc.shortEs}${regionSuffixEs}`
        : `Puente${regionSuffixEs}`;
    const detailEu = `${loc.shortEu} (${formatRegionList(effectiveRegions, 'eu')})`;
    const detailEs = `${loc.shortEs} (${formatRegionList(effectiveRegions, 'es')})`;
    return {
      kind: 'puente',
      regions: effectiveRegions,
      labelEu,
      labelEs,
      detailEu,
      detailEs,
    };
  }

  return {
    kind: 'public_holiday',
    regions: effectiveRegions,
    labelEu: `Jaieguna · ${loc.shortEu}${regionSuffixEu}`,
    labelEs: `Festivo · ${loc.shortEs}${regionSuffixEs}`,
    detailEu: `${best.entry.name} (${formatRegionList(effectiveRegions, 'eu')})`,
    detailEs: `${best.entry.name} (${formatRegionList(effectiveRegions, 'es')})`,
  };
}

export function getHolidayBadgeText(badge: HolidayBadge, lang: Lang): string {
  return lang === 'es' ? badge.labelEs : badge.labelEu;
}

export function getHolidayBadgeDetail(badge: HolidayBadge, lang: Lang): string {
  return lang === 'es' ? badge.detailEs : badge.detailEu;
}
