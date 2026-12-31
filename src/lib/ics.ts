import { SITE_CONFIG } from './config';
import { normalizeChessResultsUrl } from './stats';
import { localizedRegistration, localizedSummary } from './text';
import type { EnrichedTournament, Lang } from './types';

function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function foldLine(line: string): string {
  const bytesLimit = 75;
  if (line.length <= bytesLimit) return line;
  const parts: string[] = [];
  let remaining = line;
  while (remaining.length > bytesLimit) {
    parts.push(remaining.slice(0, bytesLimit));
    remaining = ' ' + remaining.slice(bytesLimit);
  }
  parts.push(remaining);
  return parts.join('\r\n');
}

function compactDate(isoDate: string): string {
  return isoDate.replace(/-/g, '');
}

function addOneDay(isoDate: string): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

function compactDateTime(isoDate: string, timeHHMM: string): string {
  const [hh, mm] = timeHHMM.split(':');
  return `${compactDate(isoDate)}T${hh.padStart(2, '0')}${mm.padStart(2, '0')}00`;
}

function formatUtcStamp(date: Date = new Date()): string {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function sanitizeExternalUrl(rawUrl: string | null | undefined): string | null {
  const raw = (rawUrl || '').trim();
  if (!raw || raw.toLowerCase().includes('drive.google.com')) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!parsed.hostname) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export interface GenerateIcsOptions {
  siteUrl?: string;
  includeDeadlines?: boolean;
  lang?: Lang;
  calendarName?: string;
  now?: Date;
}

export function generateIcs(
  tournaments: EnrichedTournament[],
  options: GenerateIcsOptions = {},
): string {
  const siteUrl = (options.siteUrl || SITE_CONFIG.defaultSiteUrl).replace(/\/$/, '');
  const includeDeadlines = Boolean(options.includeDeadlines);
  const lang: Lang = options.lang === 'es' ? 'es' : 'eu';
  const calName = options.calendarName || SITE_CONFIG.brandName;
  const dtStamp = formatUtcStamp(options.now || new Date());

  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//xake.app//Xake Egutegia//EU',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeIcsText(calName)}`,
    `X-WR-TIMEZONE:${SITE_CONFIG.timezone}`,
    'REFRESH-INTERVAL;VALUE=DURATION:PT12H',
    'X-PUBLISHED-TTL:PT12H',
  ];

  for (const t of tournaments) {
    const isExtended = t.scope === 'extended';
    const eventUrl = isExtended ? sanitizeExternalUrl(t.source_url) : `${siteUrl}/t/${t.slug}`;
    const linkLabel = isExtended
      ? lang === 'eu'
        ? 'Webgunea'
        : 'Web oficial'
      : lang === 'eu'
        ? 'Fitxa osoa'
        : 'Ficha completa';
    const locClean = (t.location || '').trim();
    const locHasTown = locClean.toLowerCase().includes(t.town.toLowerCase());
    const locationParts = [locClean || null, locHasTown ? null : t.town, t.province].filter(Boolean);
    const location = locationParts.join(', ');

    const descLines: string[] = [];
    if (t.categories_raw.length > 0) {
      descLines.push(
        `${lang === 'eu' ? 'Mailak' : 'Categorías'}: ${t.categories_raw.join(', ')}`,
      );
    }
    if (t.elo_rated === true) {
      descLines.push(`ELO: ${t.elo_detail || t.elo_types.join(', ') || 'FIDE'}`);
    } else if (t.elo_rated === false) {
      descLines.push(`ELO: ${lang === 'eu' ? 'Ez' : 'No'}`);
    }
    if (t.reg_deadline) {
      descLines.push(
        `${lang === 'eu' ? 'Izen-emate muga' : 'Cierre inscripción'}: ${t.reg_deadline}`,
      );
    }
    if (t.fee) {
      descLines.push(`${lang === 'eu' ? 'Kuota' : 'Cuota'}: ${t.fee}`);
    }
    const summaryText = localizedSummary(t, lang);
    const regText = localizedRegistration(t, lang);
    if (summaryText) {
      descLines.push('', summaryText);
    }
    if (regText) {
      descLines.push('', regText);
    }
    if (eventUrl) {
      descLines.push('', `${linkLabel}: ${eventUrl}`);
    }
    const canonicalChessResults = normalizeChessResultsUrl(t.chess_results_url);
    if (canonicalChessResults) {
      descLines.push(`Chess-Results: ${canonicalChessResults}`);
    }

    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${t.slug}@xake-egutegia`);
    lines.push(`DTSTAMP:${dtStamp}`);

    if (!t.is_multi_day && t.time_start) {
      const startDt = compactDateTime(t.date_start, t.time_start);
      const endTime = t.time_end || '14:00';
      const endDt = compactDateTime(t.date_end || t.date_start, endTime);
      lines.push(`DTSTART;TZID=${SITE_CONFIG.timezone}:${startDt}`);
      lines.push(`DTEND;TZID=${SITE_CONFIG.timezone}:${endDt}`);
    } else {
      lines.push(`DTSTART;VALUE=DATE:${compactDate(t.date_start)}`);
      lines.push(`DTEND;VALUE=DATE:${compactDate(addOneDay(t.date_end || t.date_start))}`);
    }

    lines.push(`SUMMARY:${escapeIcsText(t.title)}`);
    if (location) {
      lines.push(`LOCATION:${escapeIcsText(location)}`);
    }
    if (eventUrl) {
      lines.push(`URL:${eventUrl}`);
    }
    lines.push(`DESCRIPTION:${escapeIcsText(descLines.join('\n'))}`);
    lines.push('END:VEVENT');

    if (includeDeadlines && t.reg_deadline && /^\d{4}-\d{2}-\d{2}$/.test(t.reg_deadline)) {
      const prefix = lang === 'eu' ? '[Izen-ematea itxiera]' : '[Cierre inscripción]';
      const deadlineDescParts = [`${t.title} (${t.date_start}, ${t.town})`];
      if (regText) deadlineDescParts.push(regText);
      if (eventUrl) deadlineDescParts.push(eventUrl);
      lines.push('BEGIN:VEVENT');
      lines.push(`UID:${t.slug}-reg-deadline@xake-egutegia`);
      lines.push(`DTSTAMP:${dtStamp}`);
      lines.push(`DTSTART;TZID=${SITE_CONFIG.timezone}:${compactDateTime(t.reg_deadline, '19:00')}`);
      lines.push(`DTEND;TZID=${SITE_CONFIG.timezone}:${compactDateTime(t.reg_deadline, '19:30')}`);
      lines.push(`SUMMARY:${escapeIcsText(`${prefix} ${t.title}`)}`);
      if (eventUrl) {
        lines.push(`URL:${eventUrl}`);
      }
      lines.push(`DESCRIPTION:${escapeIcsText(deadlineDescParts.join('\n'))}`);
      lines.push('BEGIN:VALARM');
      lines.push('ACTION:DISPLAY');
      lines.push('TRIGGER:-P1D');
      lines.push(`DESCRIPTION:${escapeIcsText(`${prefix} ${t.title}`)}`);
      lines.push('END:VALARM');
      lines.push('END:VEVENT');
    }
  }

  lines.push('END:VCALENDAR');
  return lines.map(foldLine).join('\r\n') + '\r\n';
}
