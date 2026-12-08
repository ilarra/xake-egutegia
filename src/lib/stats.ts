import { COPY } from './i18n';
import { escapeHtml, localizedCategory } from './text';
import type {
  FieldStats,
  FieldStatsSection,
  Lang,
  ParticipantsUnit,
  PreviousEdition,
  Tournament,
} from './types';

export function formatBasqueYearInessive(year: number): string {
  const lastTwo = year % 100;
  const lastOne = year % 10;
  if (lastTwo === 11) return `${year}n`;
  if (lastTwo === 10 || lastOne === 1 || lastOne === 5) return `${year}ean`;
  return `${year}an`;
}

export function formatCurrentParticipants(
  count: number,
  unit: ParticipantsUnit | undefined,
  lang: Lang,
  isPast = false,
): string {
  const c = COPY[lang];
  if (unit === 'teams') {
    return c.teamsRegistered(count);
  }
  return isPast ? c.playersParticipated(count) : c.playersRegistered(count);
}

export function formatSectionLabel(label: string, lang: Lang): string {
  return localizedCategory(label, lang) || label;
}

export function formatSectionsText(sections: FieldStatsSection[] | undefined, lang: Lang): string {
  if (!sections || sections.length < 2) return '';
  return sections
    .map((s) => `${formatSectionLabel(s.label, lang)} ${s.participants_count}`)
    .join(' · ');
}

export function formatPreviousEdition(
  prev: PreviousEdition,
  lang: Lang,
  compact: boolean,
): string {
  const yearLabel = lang === 'eu' ? formatBasqueYearInessive(prev.year) : String(prev.year);
  if (compact) {
    if (prev.participants_unit === 'teams') {
      const unitWord = lang === 'eu' ? 'talde' : prev.participants_count === 1 ? 'equipo' : 'equipos';
      return `${yearLabel}: ${prev.participants_count} ${unitWord}`;
    }
    return `${yearLabel}: ${prev.participants_count}`;
  }
  const countLabel =
    prev.participants_unit === 'teams'
      ? COPY[lang].teamsRegistered(prev.participants_count)
      : COPY[lang].playersParticipated(prev.participants_count);
  return `${yearLabel}: ${countLabel}`;
}

export function hasVisibleStats(
  t: Pick<Tournament, 'field_stats' | 'previous_edition'>,
): boolean {
  const hasCurrent = Boolean(t.field_stats && t.field_stats.participants_count > 0);
  const hasPrev = Boolean(t.previous_edition && t.previous_edition.participants_count > 0);
  return hasCurrent || hasPrev;
}

export interface RenderStatsOptions {
  isPast?: boolean;
  includeAvg?: boolean;
  linkPrevious?: boolean;
  sectionsStyle?: 'inline' | 'chips';
}

function renderSectionsHtml(
  sections: FieldStatsSection[],
  lang: Lang,
  style: 'inline' | 'chips',
): string {
  if (sections.length < 2) return '';
  if (style === 'chips') {
    const chips = sections.map((sec) => {
      const lbl = escapeHtml(formatSectionLabel(sec.label, lang));
      const cnt = escapeHtml(String(sec.participants_count));
      if (sec.chess_results_url) {
        return `<a class="section-stat-chip section-stat-link" href="${escapeHtml(sec.chess_results_url)}" target="_blank" rel="noopener">${lbl} <strong>${cnt}</strong></a>`;
      }
      return `<span class="section-stat-chip">${lbl} <strong>${cnt}</strong></span>`;
    });
    return `<div class="field-sections-chips">${chips.join('')}</div>`;
  }

  const items = sections.map((sec) => {
    const text = escapeHtml(`${formatSectionLabel(sec.label, lang)} ${sec.participants_count}`);
    if (sec.chess_results_url) {
      return `<a class="field-section-link" href="${escapeHtml(sec.chess_results_url)}" target="_blank" rel="noopener">${text}</a>`;
    }
    return `<span>${text}</span>`;
  });
  return `<span class="field-sections-inline">(${items.join(' · ')})</span>`;
}

export function renderFieldStatsHtml(
  t: Pick<Tournament, 'field_stats' | 'previous_edition'>,
  lang: Lang,
  opts: RenderStatsOptions = {},
): string {
  const fs: FieldStats | null = t.field_stats && t.field_stats.participants_count > 0 ? t.field_stats : null;
  const prev: PreviousEdition | null =
    t.previous_edition && t.previous_edition.participants_count > 0 ? t.previous_edition : null;

  if (!fs && !prev) return '';

  const c = COPY[lang];
  const parts: string[] = [];
  const sectionsStyle = opts.sectionsStyle ?? 'inline';
  const multiSections = fs?.sections && fs.sections.length >= 2 ? fs.sections : null;

  if (fs) {
    const currentLabel = formatCurrentParticipants(fs.participants_count, fs.participants_unit, lang, opts.isPast);
    parts.push(`<strong>${escapeHtml(currentLabel)}</strong>`);
    if (multiSections && sectionsStyle === 'inline') {
      parts.push(renderSectionsHtml(multiSections, lang, 'inline'));
    }
  }

  if (prev) {
    const compact = Boolean(fs) && prev.participants_unit === fs?.participants_unit;
    const prevLabel = formatPreviousEdition(prev, lang, compact);
    if (opts.linkPrevious && prev.chess_results_url) {
      parts.push(
        `<a class="prev-edition-stat prev-edition-link" href="${escapeHtml(prev.chess_results_url)}" target="_blank" rel="noopener">${escapeHtml(prevLabel)}</a>`,
      );
    } else {
      parts.push(`<span class="prev-edition-stat">${escapeHtml(prevLabel)}</span>`);
    }
  }

  if (fs) {
    const fedPct = fs.fide_federated_pct !== null ? Math.round(fs.fide_federated_pct) : null;
    const eloPct = fs.fide_elo_pct !== null ? Math.round(fs.fide_elo_pct) : null;
    if (fedPct !== null) {
      parts.push(
        `<span>${escapeHtml(c.fideFederatedPct(fedPct))}<span class="elo-bar" aria-hidden="true"><span class="elo-bar-fill" style="width:${Math.min(100, fedPct)}%"></span></span></span>`,
      );
    }
    if (eloPct !== null) {
      parts.push(
        `<span>${escapeHtml(c.fideRatedPct(eloPct))}<span class="elo-bar" aria-hidden="true"><span class="elo-bar-fill" style="width:${Math.min(100, eloPct)}%"></span></span></span>`,
      );
    }
    if (fs.elo_min !== null && fs.elo_max !== null) {
      const avg = opts.includeAvg && fs.elo_avg !== null ? ` (${c.eloAvg(fs.elo_avg)})` : '';
      parts.push(`<span>${escapeHtml(c.eloRange(fs.elo_min, fs.elo_max) + avg)}</span>`);
    }
  }

  if (multiSections && sectionsStyle === 'chips') {
    parts.push(renderSectionsHtml(multiSections, lang, 'chips'));
  }

  return parts.join('');
}

export function formatStatsPlainText(
  t: Pick<Tournament, 'field_stats' | 'previous_edition'>,
  lang: Lang,
  isPast = false,
): string {
  const fs = t.field_stats && t.field_stats.participants_count > 0 ? t.field_stats : null;
  const prev = t.previous_edition && t.previous_edition.participants_count > 0 ? t.previous_edition : null;
  if (!fs && !prev) return '';
  const bits: string[] = [];
  if (fs) {
    const cur = formatCurrentParticipants(fs.participants_count, fs.participants_unit, lang, isPast);
    const secText = formatSectionsText(fs.sections, lang);
    bits.push(secText ? `${cur} (${secText})` : cur);
  }
  if (prev) {
    const compact = Boolean(fs) && prev.participants_unit === fs?.participants_unit;
    bits.push(formatPreviousEdition(prev, lang, compact));
  }
  return bits.join(' · ');
}
