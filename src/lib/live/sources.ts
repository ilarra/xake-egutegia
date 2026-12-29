import { addDaysISO } from '../newsletter/validation';
import { normalizeChessResultsUrl } from '../stats';
import type { Tournament } from '../types';
import type { LiveContestStateRow, LiveProvider, LiveSource } from './types';

export function normalizePlayerKey(name: string): string {
  return name
    .trim()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function slugifySectionLabel(label: string): string {
  return label
    .trim()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
}

function isTeamLiveUrl(rawUrl: string | null | undefined): boolean {
  const normalized = normalizeChessResultsUrl(rawUrl);
  if (!normalized) return false;
  try {
    const u = new URL(normalized);
    const host = u.hostname.toLowerCase();
    if (host === 'info64.org' || host === 'www.info64.org' || host.endsWith('.info64.org')) {
      return /^\/team(\/|$)/i.test(u.pathname);
    }
    if (host === 'chess-results.com' || host.endsWith('.chess-results.com')) {
      for (const [k, v] of u.searchParams.entries()) {
        if (k.toLowerCase() === 'art' && v.trim() === '46') {
          return true;
        }
      }
    }
    return false;
  } catch {
    return false;
  }
}

function classifyLiveUrl(
  rawUrl: string | null | undefined,
): { provider: LiveProvider; sourceUrl: string } | null {
  const normalized = normalizeChessResultsUrl(rawUrl);
  if (!normalized) return null;
  try {
    const u = new URL(normalized);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    const host = u.hostname.toLowerCase();
    if (
      (host === 'chess-results.com' || host.endsWith('.chess-results.com')) &&
      /\/tnr\d+\.aspx$/i.test(u.pathname)
    ) {
      for (const [k, v] of u.searchParams.entries()) {
        if (k.toLowerCase() === 'art' && v.trim() === '46') {
          return null;
        }
      }
      u.protocol = 'https:';
      if (host === 'www.chess-results.com' || /^s\d+\.chess-results\.com$/.test(host)) {
        u.hostname = 'chess-results.com';
      }
      return { provider: 'chess-results', sourceUrl: u.toString() };
    }
    if (host === 'info64.org' || host === 'www.info64.org' || host.endsWith('.info64.org')) {
      if (/^\/team(\/|$)/i.test(u.pathname)) return null;
      let cleanPath = u.pathname.replace(/\/+$/, '');
      cleanPath = cleanPath.replace(/\/(?:standings|\d+)$/i, '');
      if (!cleanPath || cleanPath === '/') return null;
      u.protocol = 'https:';
      u.pathname = cleanPath;
      u.search = '';
      u.hash = '';
      return { provider: 'info64', sourceUrl: u.toString() };
    }
    return null;
  } catch {
    return null;
  }
}

export function resolveLiveSources(t: Tournament): LiveSource[] {
  if (t.field_stats?.participants_unit === 'teams') {
    return [];
  }

  const sections = t.field_stats?.sections;
  if (sections && sections.length >= 2) {
    const usedKeys = new Set<string>();
    const sources: LiveSource[] = [];
    for (let i = 0; i < sections.length; i++) {
      const sec = sections[i];
      const match = classifyLiveUrl(sec.chess_results_url);
      if (!match) continue;
      let sectionKey = slugifySectionLabel(sec.label) || `sec-${i}`;
      if (usedKeys.has(sectionKey)) {
        sectionKey = `sec-${i}`;
        let suffix = 2;
        while (usedKeys.has(sectionKey)) {
          sectionKey = `sec-${i}-${suffix++}`;
        }
      }
      usedKeys.add(sectionKey);
      sources.push({
        sectionKey,
        label: sec.label,
        provider: match.provider,
        sourceUrl: match.sourceUrl,
      });
    }
    return sources;
  }

  if (isTeamLiveUrl(t.chess_results_url)) {
    return [];
  }

  const primary = classifyLiveUrl(t.chess_results_url);
  if (primary) {
    return [{ sectionKey: 'main', label: 'Main', provider: primary.provider, sourceUrl: primary.sourceUrl }];
  }

  const fallback = classifyLiveUrl(t.source_url);
  if (fallback && fallback.provider === 'info64') {
    return [{ sectionKey: 'main', label: 'Main', provider: fallback.provider, sourceUrl: fallback.sourceUrl }];
  }

  return [];
}

export function isLiveUiVisible(
  t: Pick<Tournament, 'date_start' | 'date_end'>,
  todayISO: string,
): boolean {
  return todayISO >= addDaysISO(t.date_start, -1) && todayISO <= addDaysISO(t.date_end, 7);
}

export function isLiveTrackingOpen(
  t: Pick<Tournament, 'date_end'>,
  state: Pick<LiveContestStateRow, 'final_detected_at'> | null,
  todayISO: string,
): boolean {
  if (state?.final_detected_at) {
    return false;
  }
  return todayISO <= addDaysISO(t.date_end, 1);
}
