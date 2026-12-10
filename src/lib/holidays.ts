import holidaysData from '../data/holidays.json';
import type { Lang, Tournament } from './types';

export type HolidayRegion =
  | 'araba'
  | 'bizkaia'
  | 'gipuzkoa'
  | 'euskadi'
  | 'nafarroa'
  | 'iparralde'
  | 'la-rioja'
  | 'cantabria'
  | 'castilla-y-leon';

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

interface LocationInfo {
  regions: HolidayRegion[];
  inEu: string;
  inEs: string;
}

const DEFAULT_HOLIDAYS = holidaysData as HolidayEntry[];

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

function resolveEventLocation(province: string): LocationInfo | null {
  const norm = stripAccents(province || '').trim();
  if (!norm) return null;

  if (norm.includes('araba') || norm.includes('alava')) {
    return { regions: ['araba', 'euskadi'], inEu: 'Araban', inEs: 'en Álava' };
  }
  if (norm.includes('gipuzkoa') || norm.includes('guipuzcoa')) {
    return { regions: ['gipuzkoa', 'euskadi'], inEu: 'Gipuzkoan', inEs: 'en Gipuzkoa' };
  }
  if (norm.includes('bizkaia') || norm.includes('vizcaya')) {
    return { regions: ['bizkaia', 'euskadi'], inEu: 'Bizkaian', inEs: 'en Bizkaia' };
  }
  if (norm.includes('nafarroa beherea') || norm.includes('nafarroa behera')) {
    return { regions: ['iparralde'], inEu: 'Iparraldean', inEs: 'en Iparralde' };
  }
  if (norm.includes('nafarroa') || norm.includes('navarra')) {
    return { regions: ['nafarroa'], inEu: 'Nafarroan', inEs: 'en Navarra' };
  }
  if (
    norm.includes('iparralde') ||
    norm.includes('lapurdi') ||
    norm.includes('zuberoa') ||
    norm.includes('pyrenees-atlantiques') ||
    norm.includes('france') ||
    norm.includes('francia')
  ) {
    return { regions: ['iparralde'], inEu: 'Iparraldean', inEs: 'en Iparralde' };
  }
  if (norm.includes('rioja')) {
    return { regions: ['la-rioja'], inEu: 'Errioxan', inEs: 'en La Rioja' };
  }
  if (norm.includes('cantabria')) {
    return { regions: ['cantabria'], inEu: 'Kantabrian', inEs: 'en Cantabria' };
  }
  if (norm.includes('burgos') || norm.includes('castilla y leon')) {
    return { regions: ['castilla-y-leon'], inEu: 'Burgosen', inEs: 'en Burgos' };
  }
  return null;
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
  if (norm.includes('san prudencio')) {
    return { shortEu: 'San Prudentzio', shortEs: 'San Prudencio' };
  }
  if (norm.includes('san ignacio')) {
    return { shortEu: 'San Inazio', shortEs: 'San Ignacio' };
  }
  if (norm.includes('la rioja')) {
    return { shortEu: 'Errioxako eguna', shortEs: 'Día de La Rioja' };
  }
  if (norm.includes('instituciones')) {
    return { shortEu: 'Kantabriako eguna', shortEs: 'Día de Cantabria' };
  }
  if (norm.includes('bien aparecida')) {
    return { shortEu: 'La Bien Aparecida', shortEs: 'La Bien Aparecida' };
  }
  if (norm.includes('castilla y leon')) {
    return { shortEu: 'Gaztela eta Leongo eguna', shortEs: 'Día de Castilla y León' };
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

function isBridgePublicDay(entryDate: string, startISO: string, endISO: string, touchesWeekend: boolean): boolean {
  const dow = dayOfWeekUTC(entryDate);
  if (rangesOverlap(entryDate, entryDate, startISO, endISO)) {
    return dow === 1 || dow === 5 || (touchesWeekend && durationDays(startISO, endISO) >= 2);
  }
  if (!touchesWeekend) return false;
  if (dow === 5 && entryDate === addDaysISO(startISO, -1)) return true; // Fri before Sat
  if (dow === 1 && entryDate === addDaysISO(endISO, 1)) return true; // Mon after Sun
  if (dow === 4 && entryDate === addDaysISO(startISO, -2)) return true; // Thu before Sat
  if (dow === 2 && (entryDate === addDaysISO(endISO, 2) || entryDate === addDaysISO(endISO, 3))) {
    return true; // Tue after Sat/Sun weekend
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

  const loc = resolveEventLocation(t.province);
  if (!loc) return null;
  const regionSet = new Set<HolidayRegion>(loc.regions);
  const localEntries = entries.filter((e) => regionSet.has(e.region));

  // Priority 1: School breaks at the event's location
  const schoolHits = localEntries.filter(
    (e) => e.kind === 'school' && rangesOverlap(start, end, e.startDate, e.endDate),
  );
  if (schoolHits.length > 0) {
    const primary = schoolHits[0];
    const name = localizeHolidayName(primary.name, 'school');
    const regions = Array.from(new Set(schoolHits.map((h) => h.region)));
    return {
      kind: 'school_break',
      regions,
      labelEu: `${name.shortEu} ${loc.inEu}`,
      labelEs: `${name.shortEs} ${loc.inEs}`,
      detailEu: `Eskola-oporrak ${loc.inEu} (${name.shortEu})`,
      detailEs: `Vacaciones escolares ${loc.inEs} (${name.shortEs})`,
    };
  }

  // Priority 2: Direct public holidays & puentes at the event's location
  const pubEntries = localEntries.filter((e) => e.kind === 'public');
  const touchesWeekend = rangeTouchesWeekend(start, end);
  const windowStart = addDaysISO(start, -2);
  const windowEnd = addDaysISO(end, 3);
  const nearbyPubs = pubEntries.filter((e) => rangesOverlap(windowStart, windowEnd, e.startDate, e.endDate));

  interface PubCandidate {
    entry: HolidayEntry;
    direct: boolean;
    puente: boolean;
    priority: number;
  }

  const candidates: PubCandidate[] = [];
  for (const e of nearbyPubs) {
    const direct = rangesOverlap(start, end, e.startDate, e.endDate);
    const sameLocationBridge = pubEntries.some(
      (other) =>
        other.startDate !== e.startDate &&
        rangesOverlap(windowStart, windowEnd, other.startDate, other.endDate) &&
        isBridgePublicDay(other.startDate, start, end, touchesWeekend),
    );
    const puente = isBridgePublicDay(e.startDate, start, end, touchesWeekend) || (direct && sameLocationBridge);
    if (!direct && !puente) continue;

    // Prefer province-specific patron holidays when direct, otherwise direct > puente
    const isProvincial = e.region === 'araba' || e.region === 'gipuzkoa' || e.region === 'bizkaia';
    const priority = (direct ? 10 : 0) + (isProvincial ? 5 : 0) + (puente ? 2 : 0);
    candidates.push({ entry: e, direct, puente, priority });
  }

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => b.priority - a.priority || a.entry.startDate.localeCompare(b.entry.startDate));
  const best =
    candidates.find((c) => c.puente && isBridgePublicDay(c.entry.startDate, start, end, touchesWeekend)) ||
    candidates[0];
  const regions = Array.from(new Set(candidates.map((c) => c.entry.region)));
  const name = localizeHolidayName(best.entry.name, best.puente ? 'puente' : 'public');

  if (best.puente) {
    const puenteTitleEu = name.shortEu.toLowerCase().includes('zubia') ? name.shortEu : 'Zubia';
    const puenteTitleEs = name.shortEs.toLowerCase().includes('puente') ? name.shortEs : 'Puente';
    return {
      kind: 'puente',
      regions,
      labelEu: `${puenteTitleEu} ${loc.inEu}`,
      labelEs: `${puenteTitleEs} ${loc.inEs}`,
      detailEu: `Jaiegun-zubia ${loc.inEu} (${name.shortEu})`,
      detailEs: `Puente festivo ${loc.inEs} (${name.shortEs})`,
    };
  }

  return {
    kind: 'public_holiday',
    regions,
    labelEu: `Jaieguna ${loc.inEu} · ${name.shortEu}`,
    labelEs: `Festivo ${loc.inEs} · ${name.shortEs}`,
    detailEu: `Jaieguna ${loc.inEu}: ${best.entry.name}`,
    detailEs: `Festivo ${loc.inEs}: ${best.entry.name}`,
  };
}

export function getHolidayBadgeText(badge: HolidayBadge, lang: Lang): string {
  return lang === 'es' ? badge.labelEs : badge.labelEu;
}

export function getHolidayBadgeDetail(badge: HolidayBadge, lang: Lang): string {
  return lang === 'es' ? badge.detailEs : badge.detailEu;
}
