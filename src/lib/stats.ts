import { COPY } from './i18n';
import { escapeHtml, localizedCategory } from './text';
import type {
  FieldStats,
  FieldStatsSection,
  Lang,
  ParticipantsUnit,
  PreviousEdition,
  TopFinisher,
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
  isLive?: boolean;
  includeAvg?: boolean;
  linkPrevious?: boolean;
  sectionsStyle?: 'inline' | 'chips';
}

export function normalizeChessResultsUrl(
  rawUrl: string | null | undefined,
): string | null {
  const raw = (rawUrl || '').trim();
  if (!raw || raw.includes('drive.google.com')) return null;
  try {
    const u = new URL(raw);
    const host = u.hostname.toLowerCase();
    if (host === 'chess-results.com' || /^s\d+\.chess-results\.com$/.test(host)) {
      u.protocol = 'https:';
      u.hostname = 'chess-results.com';
      for (const k of Array.from(u.searchParams.keys())) {
        if (k.toLowerCase() === 'snode') {
          u.searchParams.delete(k);
        }
      }
      return u.toString();
    }
    return raw;
  } catch {
    return raw;
  }
}

export function buildLiveTrackingUrl(
  chessResultsUrl: string | null | undefined,
  unit?: ParticipantsUnit,
): string | null {
  const normalized = normalizeChessResultsUrl(chessResultsUrl);
  if (!normalized) return null;
  try {
    const u = new URL(normalized);
    const host = u.hostname.toLowerCase();
    if ((host === 'chess-results.com' || host.endsWith('.chess-results.com')) && /\/tnr\d+\.aspx$/i.test(u.pathname)) {
      u.searchParams.set('art', unit === 'teams' ? '46' : '1');
      return u.toString();
    }
    if (host === 'info64.org' || host.endsWith('.info64.org')) {
      const cleanPath = u.pathname.replace(/\/+$/, '');
      if (cleanPath && !cleanPath.toLowerCase().endsWith('/standings')) {
        u.pathname = `${cleanPath}/standings`;
      }
      return u.toString();
    }
    return u.toString();
  } catch {
    return normalized;
  }
}

export interface LiveTrackingLinks {
  standingsUrl: string | null;
  broadcastUrl: string | null;
  sections: Array<{ label: string; url: string }>;
}

export function getLiveTrackingLinks(
  t: Pick<Tournament, 'chess_results_url' | 'live_url' | 'field_stats'>,
): LiveTrackingLinks {
  const unit = t.field_stats?.participants_unit;
  const standingsUrl = buildLiveTrackingUrl(t.chess_results_url, unit);
  const rawBroadcast = (t.live_url || '').trim();
  const broadcastUrl = rawBroadcast && !rawBroadcast.includes('drive.google.com') ? rawBroadcast : null;
  const sections: Array<{ label: string; url: string }> = [];
  for (const sec of t.field_stats?.sections || []) {
    const url = buildLiveTrackingUrl(sec.chess_results_url, unit);
    if (url) {
      sections.push({ label: sec.label, url });
    }
  }
  return { standingsUrl, broadcastUrl, sections };
}

function renderSectionsHtml(
  sections: FieldStatsSection[],
  lang: Lang,
  style: 'inline' | 'chips',
  opts: { isLive?: boolean; unit?: ParticipantsUnit } = {},
): string {
  if (sections.length < 2) return '';
  if (style === 'chips') {
    const chips = sections.map((sec) => {
      const lbl = escapeHtml(formatSectionLabel(sec.label, lang));
      const cnt = escapeHtml(String(sec.participants_count));
      const href = opts.isLive
        ? buildLiveTrackingUrl(sec.chess_results_url, opts.unit)
        : normalizeChessResultsUrl(sec.chess_results_url);
      if (href) {
        return `<a class="section-stat-chip section-stat-link" href="${escapeHtml(href)}" target="_blank" rel="noopener">${lbl} <strong>${cnt}</strong></a>`;
      }
      return `<span class="section-stat-chip">${lbl} <strong>${cnt}</strong></span>`;
    });
    return `<div class="field-sections-chips">${chips.join('')}</div>`;
  }

  const items = sections.map((sec) => {
    const text = escapeHtml(`${formatSectionLabel(sec.label, lang)} ${sec.participants_count}`);
    const href = opts.isLive
      ? buildLiveTrackingUrl(sec.chess_results_url, opts.unit)
      : normalizeChessResultsUrl(sec.chess_results_url);
    if (href) {
      return `<a class="field-section-link" href="${escapeHtml(href)}" target="_blank" rel="noopener">${text}</a>`;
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
      parts.push(renderSectionsHtml(multiSections, lang, 'inline', { isLive: opts.isLive, unit: fs.participants_unit }));
    }
  }

  if (prev) {
    const compact = Boolean(fs) && prev.participants_unit === fs?.participants_unit;
    const prevLabel = formatPreviousEdition(prev, lang, compact);
    const prevUrl = normalizeChessResultsUrl(prev.chess_results_url);
    if (opts.linkPrevious && prevUrl) {
      parts.push(
        `<a class="prev-edition-stat prev-edition-link" href="${escapeHtml(prevUrl)}" target="_blank" rel="noopener">${escapeHtml(prevLabel)}</a>`,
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
    parts.push(renderSectionsHtml(multiSections, lang, 'chips', { isLive: opts.isLive, unit: fs?.participants_unit }));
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

export interface TopFinisherGroup {
  label: string | null;
  chess_results_url: string | null;
  finishers: TopFinisher[];
}

export function getTopFinisherGroups(
  t: Pick<Tournament, 'field_stats' | 'chess_results_url'>,
): TopFinisherGroup[] {
  const fs = t.field_stats;
  if (!fs) return [];
  if (fs.sections && fs.sections.length >= 2) {
    return fs.sections
      .filter((sec) => Array.isArray(sec.top_finishers) && sec.top_finishers.length > 0)
      .map((sec) => ({
        label: sec.label,
        chess_results_url: normalizeChessResultsUrl(sec.chess_results_url ?? t.chess_results_url),
        finishers: (sec.top_finishers || []).slice(0, 5),
      }));
  }
  if (Array.isArray(fs.top_finishers) && fs.top_finishers.length > 0) {
    return [
      {
        label: null,
        chess_results_url: normalizeChessResultsUrl(t.chess_results_url),
        finishers: fs.top_finishers.slice(0, 5),
      },
    ];
  }
  return [];
}

export function hasTopFinishers(
  t: Pick<Tournament, 'field_stats' | 'chess_results_url'>,
): boolean {
  return getTopFinisherGroups(t).length > 0;
}

export interface RenderTopFinishersOptions {
  variant: 'detail' | 'card';
  bilingualHubAttrs?: boolean;
}

function hubTextAttrs(euVal: string, esVal: string, enabled?: boolean): string {
  if (!enabled) return '';
  return ` data-hub-eu="${escapeHtml(euVal)}" data-hub-es="${escapeHtml(esVal)}"`;
}

function renderFinishersListHtml(finishers: TopFinisher[], lang: Lang, compact: boolean): string {
  const c = COPY[lang];
  const rows = finishers.slice(0, 5).map((f) => {
    const rankClass = f.rank >= 1 && f.rank <= 3 ? `rank-${f.rank}` : 'rank-other';
    const titleHtml = f.title ? `<span class="standings-title">${escapeHtml(f.title)}</span>` : '';
    const metaBits: string[] = [];
    if (f.club) metaBits.push(f.club);
    if (f.elo && f.elo > 0) metaBits.push(String(f.elo));
    const metaHtml =
      metaBits.length > 0 ? `<span class="standings-meta">${escapeHtml(metaBits.join(' · '))}</span>` : '';
    return `<li class="standings-row"><span class="standings-rank ${rankClass}">${escapeHtml(String(f.rank))}</span><span class="standings-player">${titleHtml}<span class="standings-name">${escapeHtml(f.name)}</span>${metaHtml}</span><span class="standings-pts">${escapeHtml(c.topFinishersPts(f.points))}</span></li>`;
  });
  return `<ol class="standings-list${compact ? ' standings-list-compact' : ''}">${rows.join('')}</ol>`;
}

function renderSectionHeadingHtml(
  group: TopFinisherGroup,
  lang: Lang,
  bilingualHubAttrs?: boolean,
): string {
  if (!group.label) return '';
  const lbl = formatSectionLabel(group.label, lang);
  const attrs = hubTextAttrs(
    formatSectionLabel(group.label, 'eu'),
    formatSectionLabel(group.label, 'es'),
    bilingualHubAttrs,
  );
  if (group.chess_results_url) {
    return `<h4 class="standings-group-title"><a class="standings-group-link" href="${escapeHtml(group.chess_results_url)}" target="_blank" rel="noopener"${attrs}>${escapeHtml(lbl)}</a></h4>`;
  }
  return `<h4 class="standings-group-title"><span${attrs}>${escapeHtml(lbl)}</span></h4>`;
}

export function renderTopFinishersHtml(
  t: Pick<Tournament, 'field_stats' | 'chess_results_url'>,
  lang: Lang,
  opts: RenderTopFinishersOptions,
): string {
  const groups = getTopFinisherGroups(t);
  if (groups.length === 0) return '';

  const c = COPY[lang];
  const isMulti = groups.length >= 2 || groups[0].label !== null;

  if (opts.variant === 'detail') {
    const singleUrl = !isMulti ? groups[0].chess_results_url : null;
    const fullLinkHtml = singleUrl
      ? `<a class="fixture-link" href="${escapeHtml(singleUrl)}" target="_blank" rel="noopener">${escapeHtml(c.topFinishersFullLink)}</a>`
      : '';
    const bodyHtml = isMulti
      ? `<div class="standings-grid">${groups
          .map(
            (g) =>
              `<div class="standings-group">${renderSectionHeadingHtml(g, lang, opts.bilingualHubAttrs)}${renderFinishersListHtml(g.finishers, lang, false)}</div>`,
          )
          .join('')}</div>`
      : renderFinishersListHtml(groups[0].finishers, lang, false);

    return `<section class="standings-block" aria-label="${escapeHtml(c.topFinishersHeading)}"><div class="standings-head"><h3 class="standings-heading">${escapeHtml(c.topFinishersHeading)}</h3>${fullLinkHtml}</div>${bodyHtml}</section>`;
  }

  // Card variant (compact)
  if (!isMulti) {
    return `<div class="card-standings"><div class="card-standings-label">${escapeHtml(c.topFinishersCardLabel)}</div>${renderFinishersListHtml(groups[0].finishers, lang, true)}</div>`;
  }

  const countLabelEu = COPY.eu.topFinishersSectionsCount(groups.length);
  const countLabelEs = COPY.es.topFinishersSectionsCount(groups.length);
  const countLabel = c.topFinishersSectionsCount(groups.length);
  const teaserParts = groups
    .slice(0, 3)
    .map((g) => {
      const winner = g.finishers[0];
      if (!winner || !g.label) return '';
      return `${formatSectionLabel(g.label, lang)}: ${winner.name}`;
    })
    .filter(Boolean);
  const teaserEu = groups
    .slice(0, 3)
    .map((g) => (g.finishers[0] && g.label ? `${formatSectionLabel(g.label, 'eu')}: ${g.finishers[0].name}` : ''))
    .filter(Boolean)
    .join(' · ');
  const teaserEs = groups
    .slice(0, 3)
    .map((g) => (g.finishers[0] && g.label ? `${formatSectionLabel(g.label, 'es')}: ${g.finishers[0].name}` : ''))
    .filter(Boolean)
    .join(' · ');

  const summaryAttrs = hubTextAttrs(countLabelEu, countLabelEs, opts.bilingualHubAttrs);
  const teaserAttrs = hubTextAttrs(teaserEu, teaserEs, opts.bilingualHubAttrs);
  const teaserHtml =
    teaserParts.length > 0
      ? `<span class="standings-summary-winners"${teaserAttrs}>${escapeHtml(teaserParts.join(' · '))}</span>`
      : '';

  const gridHtml = `<div class="standings-grid standings-grid-compact">${groups
    .map(
      (g) =>
        `<div class="standings-group">${renderSectionHeadingHtml(g, lang, opts.bilingualHubAttrs)}${renderFinishersListHtml(g.finishers, lang, true)}</div>`,
    )
    .join('')}</div>`;

  return `<details class="card-standings card-standings-details"><summary class="card-standings-summary"><span class="card-standings-summary-title"${summaryAttrs}>${escapeHtml(countLabel)}</span>${teaserHtml}</summary>${gridHtml}</details>`;
}

export interface BirthYearBucket {
  label: string;
  minYear: number;
  maxYear: number;
  count: number;
  exactYear: number | null;
}

export function hasBirthYears(t: Pick<Tournament, 'field_stats'>): boolean {
  const by = t.field_stats?.birth_years;
  return Boolean(by && Object.values(by).some((v) => typeof v === 'number' && v > 0));
}

export function summarizeBirthYears(
  birthYears: Record<string, number>,
  refYear: number,
): {
  knownTotal: number;
  entries: Array<[number, number]>;
  buckets: BirthYearBucket[];
  maxBucketCount: number;
} {
  const entries = Object.entries(birthYears)
    .map(([yr, cnt]) => [Number(yr), cnt] as [number, number])
    .filter(([yr, cnt]) => Number.isInteger(yr) && yr >= 1900 && yr <= 2030 && Number.isInteger(cnt) && cnt > 0)
    .sort((a, b) => a[0] - b[0]);

  const knownTotal = entries.reduce((acc, [, cnt]) => acc + cnt, 0);
  if (entries.length === 0) {
    return { knownTotal: 0, entries: [], buckets: [], maxBucketCount: 0 };
  }

  let buckets: BirthYearBucket[];
  if (entries.length <= 10) {
    buckets = entries.map(([yr, cnt]) => ({
      label: String(yr),
      minYear: yr,
      maxYear: yr,
      count: cnt,
      exactYear: yr,
    }));
  } else {
    const youthCutoff = refYear - 17;
    const youngMinYear = youthCutoff;
    const adultMax = youthCutoff - 1;
    const bands: Array<{ label: string; minYear: number; maxYear: number; count: number }> = [
      { label: '≤1979', minYear: 1900, maxYear: 1979, count: 0 },
      { label: '1980–89', minYear: 1980, maxYear: 1989, count: 0 },
      { label: '1990–99', minYear: 1990, maxYear: 1999, count: 0 },
      ...(adultMax >= 2000
        ? [{ label: `2000–${adultMax}`, minYear: 2000, maxYear: adultMax, count: 0 }]
        : []),
    ];
    const youthBuckets: BirthYearBucket[] = [];
    for (const [yr, cnt] of entries) {
      if (yr >= youngMinYear) {
        youthBuckets.push({ label: String(yr), minYear: yr, maxYear: yr, count: cnt, exactYear: yr });
      } else {
        const band = bands.find((b) => yr >= b.minYear && yr <= b.maxYear);
        if (band) band.count += cnt;
      }
    }
    buckets = [
      ...bands
        .filter((b) => b.count > 0)
        .map((b) => ({
          label: b.label,
          minYear: b.minYear,
          maxYear: b.maxYear,
          count: b.count,
          exactYear: null,
        })),
      ...youthBuckets,
    ];
  }

  const maxBucketCount = buckets.reduce((mx, b) => Math.max(mx, b.count), 0);
  return { knownTotal, entries, buckets, maxBucketCount };
}

export function renderBirthYearsDetailHtml(
  t: Pick<Tournament, 'field_stats' | 'date_start'>,
  lang: Lang,
): string {
  const fs = t.field_stats;
  if (!fs?.birth_years) return '';
  const refYear = Number((t.date_start || '').slice(0, 4)) || new Date().getFullYear();
  const { knownTotal, buckets, maxBucketCount } = summarizeBirthYears(fs.birth_years, refYear);
  if (buckets.length === 0 || maxBucketCount === 0) return '';

  const c = COPY[lang];
  const rowsHtml = buckets
    .map((b) => {
      const pct = Math.max(4, Math.round((b.count / maxBucketCount) * 100));
      const peakClass = buckets.length > 1 && b.count === maxBucketCount ? ' is-peak' : '';
      return `<div class="birth-year-row${peakClass}"><span class="birth-year-label">${escapeHtml(b.label)}</span><span class="birth-year-bar-track" aria-hidden="true"><span class="birth-year-bar-fill" style="width:${pct}%"></span></span><span class="birth-year-count">${b.count}</span></div>`;
    })
    .join('');

  const covHtml =
    fs.participants_count > 0 && knownTotal < fs.participants_count
      ? `<div class="detail-subnote">${escapeHtml(c.birthYearsCoverage(knownTotal, fs.participants_count))}</div>`
      : '';

  return `<div class="birth-years-panel"><div class="birth-years-bars">${rowsHtml}</div>${covHtml}</div>`;
}

export function renderBirthYearsCardHtml(
  t: Pick<Tournament, 'field_stats' | 'date_start'>,
  lang: Lang,
  opts: { highlightYear?: number | null; bilingualHubAttrs?: boolean } = {},
): string {
  const fs = t.field_stats;
  if (!fs?.birth_years) return '';
  const refYear = Number((t.date_start || '').slice(0, 4)) || new Date().getFullYear();
  const { entries } = summarizeBirthYears(fs.birth_years, refYear);
  if (entries.length === 0) return '';

  const c = COPY[lang];
  const byMap = new Map<number, number>(entries);
  const hl = typeof opts.highlightYear === 'number' && Number.isInteger(opts.highlightYear) ? opts.highlightYear : null;
  const chips: string[] = [];

  if (hl !== null) {
    const exact = byMap.get(hl) || 0;
    const nearby = (byMap.get(hl - 1) || 0) + exact + (byMap.get(hl + 1) || 0);
    const matchClass = exact > 0 ? 'has-peers' : nearby > 0 ? 'has-nearby' : 'is-empty';
    const cohortExtra = nearby > exact ? ` <span class="birth-year-cohort">(${hl - 1}–${hl + 1}: ${nearby})</span>` : '';
    chips.push(
      `<span class="birth-year-match ${matchClass}"><strong>${hl}: ${exact}</strong>${cohortExtra}</span>`,
    );

    const surrounding =
      entries.length <= 8
        ? entries
        : entries.filter(([yr]) => yr >= refYear - 17 || Math.abs(yr - hl) <= 2).slice(0, 6);
    for (const [yr, cnt] of surrounding) {
      chips.push(
        `<span class="birth-year-chip${yr === hl ? ' is-match' : ''}">${yr} <strong>${cnt}</strong></span>`,
      );
    }
    return `<div class="birth-years-inline">${chips.join('')}</div>`;
  }

  const prefixAttrs = hubTextAttrs(COPY.eu.birthYearsCardPrefix, COPY.es.birthYearsCardPrefix, opts.bilingualHubAttrs);
  chips.push(`<span class="birth-years-prefix"${prefixAttrs}>${escapeHtml(c.birthYearsCardPrefix)}</span>`);

  if (entries.length <= 6) {
    for (const [yr, cnt] of entries) {
      chips.push(`<span class="birth-year-chip">${yr} <strong>${cnt}</strong></span>`);
    }
  } else {
    const youthCutoff = refYear - 17;
    const adultEntries = entries.filter(([yr]) => yr < youthCutoff);
    const youthEntries = entries.filter(([yr]) => yr >= youthCutoff);
    if (adultEntries.length > 0) {
      const adultSum = adultEntries.reduce((acc, [, cnt]) => acc + cnt, 0);
      const adultMax = adultEntries[adultEntries.length - 1][0];
      chips.push(`<span class="birth-year-chip">${escapeHtml(c.birthYearsAdults(adultMax))} <strong>${adultSum}</strong></span>`);
    }
    if (youthEntries.length > 0) {
      if (youthEntries.length <= 5) {
        for (const [yr, cnt] of youthEntries) {
          chips.push(`<span class="birth-year-chip">${yr} <strong>${cnt}</strong></span>`);
        }
      } else {
        const youthTotal = youthEntries.reduce((acc, [, cnt]) => acc + cnt, 0);
        chips.push(`<span class="birth-year-chip">${escapeHtml(c.birthYearsYouthTotal(youthTotal))}</span>`);
        const topYouth = [...youthEntries]
          .sort((a, b) => b[1] - a[1] || a[0] - b[0])
          .slice(0, 5)
          .sort((a, b) => a[0] - b[0]);
        for (const [yr, cnt] of topYouth) {
          chips.push(`<span class="birth-year-chip">${yr} <strong>${cnt}</strong></span>`);
        }
      }
    }
  }

  return `<div class="birth-years-inline">${chips.join('')}</div>`;
}
