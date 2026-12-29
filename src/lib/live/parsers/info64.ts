import { normalizePlayerKey } from '../sources';
import type {
  LiveContestSnapshot,
  LivePairingRow,
  LivePlayerRef,
  LiveStandingRow,
} from '../types';
import {
  assignSideColumns,
  decodeHtmlEntities,
  extractTableRows,
  extractTables,
  fetchHttpsHtml,
  hasTableAttr,
  isByeOpponentName,
  isResultFinished,
  mergeLivePlayers,
  normalizeHeader,
  normalizePoints,
  normalizeResult,
  parseOptionalElo,
  parsePositiveInt,
  stripHtmlNoise,
  stripHtmlTags,
} from './html';

const INFO64_ERROR_TITLE_RE = /\b(?:404|500|502|503)\b|not\s+found|server\s+error|service\s+unavailable/i;

function assertValidInfo64Html(html: string): void {
  if (!html || !html.trim()) {
    throw new Error('info64 upstream error: empty response');
  }
  const titleMatch = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  if (titleMatch && INFO64_ERROR_TITLE_RE.test(stripHtmlTags(titleMatch[1]))) {
    throw new Error('info64 upstream error: error page');
  }
}

const RESERVED_INFO64_SEGMENTS = new Set([
  'team',
  'page',
  'pages',
  'news',
  'user',
  'users',
  'about',
  'contact',
  'faq',
  'privacy',
  'terms',
  'login',
  'register',
  'static',
  'assets',
]);

const BOARD_HEADERS = new Set(['bo', 'brd', 'm', 'board', 'mesa', 'mahaia']);
const WHITE_HEADERS = new Set(['white', 'blancas', 'zuriak', 'player 1']);
const BLACK_HEADERS = new Set(['black', 'negras', 'beltzak', 'player 2']);
const RESULT_HEADERS = new Set(['result', 'res', 'resultado', 'emaitza']);
const PTS_HEADERS = new Set(['pts', 'pt', 'puntos', 'puntuak', 'points', 'score']);
const ELO_HEADERS = new Set(['elo', 'fide', 'rtg', 'rating']);
const POS_HEADERS = new Set(['pos', 'rk', 'rank', 'puesto', 'postua', 'no', 'n']);
const NAME_HEADERS = new Set(['name', 'nombre', 'player', 'jugador', 'jokalaria', 'izena']);
const CLUB_HEADERS = new Set(['origin', 'origen', 'club', 'team', 'equipo', 'kluba', 'taldea']);
const TIEBREAK_PRIORITY = ['bh c1', 'bhc1', 'des 1', 'des1', 'tb1', 'tb 1', 'bh', 'buchholz'];

function findRosterPlayers(html: string): LivePlayerRef[] {
  const tables = extractTables(html);
  const candidates = tables.filter(
    (t) =>
      hasTableAttr(t.attrs, 'id', 'ranking-table') ||
      hasTableAttr(t.attrs, 'id', 'players-table') ||
      hasTableAttr(t.attrs, 'id', 'starting-rank-table'),
  );
  const ordered = candidates.length > 0 ? [...candidates, ...tables] : tables;

  for (const table of ordered) {
    const rows = extractTableRows(table.innerHtml);
    if (rows.length < 2) continue;
    const headerIdx = rows.slice(0, 5).findIndex((r) => {
      const headers = r.map(normalizeHeader);
      const hasName = headers.some((h) => NAME_HEADERS.has(h));
      const hasPairings =
        headers.some((h) => WHITE_HEADERS.has(h)) && headers.some((h) => BLACK_HEADERS.has(h));
      return hasName && !hasPairings;
    });
    if (headerIdx === -1) continue;

    const headers = rows[headerIdx].map(normalizeHeader);
    const rankCol = headers.findIndex((h) => POS_HEADERS.has(h));
    const nameCol = headers.findIndex((h) => NAME_HEADERS.has(h));
    const eloCol = headers.findIndex((h) => ELO_HEADERS.has(h));
    const clubCol = headers.findIndex((h) => CLUB_HEADERS.has(h));
    if (nameCol === -1) continue;

    const players: LivePlayerRef[] = [];
    const seen = new Set<string>();
    for (let i = headerIdx + 1; i < rows.length; i++) {
      const row = rows[i];
      const name = (row[nameCol] ?? '').trim();
      const playerKey = normalizePlayerKey(name);
      if (!playerKey || NAME_HEADERS.has(playerKey) || seen.has(playerKey)) continue;
      seen.add(playerKey);
      players.push({
        playerKey,
        name,
        rank: rankCol >= 0 ? parsePositiveInt(row[rankCol]) : null,
        elo: eloCol >= 0 ? parseOptionalElo(row[eloCol]) : null,
        club: clubCol >= 0 ? (row[clubCol] ?? '').trim() || null : null,
      });
    }
    if (players.length > 0) return players;
  }

  return [];
}

export function parseInfo64BaseHtml(
  html: string,
  baseUrl?: string,
): {
  totalRounds: number | null;
  roundNumbers: number[];
  players: LivePlayerRef[];
} {
  const cleanHtml = stripHtmlNoise(html);
  const resolvedBase = baseUrl || 'https://info64.org';
  let expectedSlug: string | null = null;
  if (baseUrl) {
    try {
      const u = new URL(baseUrl);
      const seg = u.pathname.replace(/\/+$/, '').replace(/\/(?:standings|\d+)$/i, '').split('/').filter(Boolean)[0];
      if (seg && !RESERVED_INFO64_SEGMENTS.has(seg.toLowerCase())) {
        expectedSlug = seg.toLowerCase();
      }
    } catch {
      expectedSlug = null;
    }
  }

  const bySlug = new Map<string, Set<number>>();
  const slugOrder: string[] = [];
  const hrefRe = /<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = hrefRe.exec(cleanHtml)) !== null) {
    const rawHref = decodeHtmlEntities(match[1] ?? match[2] ?? match[3] ?? '').trim();
    if (!rawHref || rawHref.startsWith('#')) continue;
    let u: URL;
    try {
      u = new URL(rawHref, resolvedBase.endsWith('/') ? resolvedBase : `${resolvedBase}/`);
    } catch {
      continue;
    }
    const host = u.hostname.toLowerCase();
    if (host !== 'info64.org' && host !== 'www.info64.org' && !host.endsWith('.info64.org')) {
      continue;
    }
    const pathMatch = u.pathname.match(/^\/([^/]+)\/(\d+)\/?$/);
    if (!pathMatch) continue;
    const slug = pathMatch[1].toLowerCase();
    if (RESERVED_INFO64_SEGMENTS.has(slug)) continue;
    if (expectedSlug && slug !== expectedSlug) continue;
    const roundNum = Number.parseInt(pathMatch[2], 10);
    if (!Number.isInteger(roundNum) || roundNum < 1 || roundNum > 99) continue;
    let set = bySlug.get(slug);
    if (!set) {
      set = new Set<number>();
      bySlug.set(slug, set);
      slugOrder.push(slug);
    }
    set.add(roundNum);
  }

  let bestRounds: number[] = [];
  for (const slug of slugOrder) {
    const set = bySlug.get(slug)!;
    if (set.size > bestRounds.length) {
      bestRounds = Array.from(set).sort((a, b) => a - b);
    }
  }

  return {
    totalRounds: bestRounds.length > 0 ? bestRounds[bestRounds.length - 1] : null,
    roundNumbers: bestRounds,
    players: findRosterPlayers(html),
  };
}

export function parseInfo64RoundHtml(html: string): LivePairingRow[] {
  const tables = extractTables(html);
  const preferred = tables.filter(
    (t) => hasTableAttr(t.attrs, 'id', 'pairing-table') || hasTableAttr(t.attrs, 'id', 'pairings-table'),
  );
  const ordered = preferred.length > 0 ? [...preferred, ...tables] : tables;

  for (const table of ordered) {
    const rows = extractTableRows(table.innerHtml);
    if (rows.length < 2) continue;
    const headerIdx = rows.slice(0, 5).findIndex((r) => {
      const headers = r.map(normalizeHeader);
      return headers.some((h) => WHITE_HEADERS.has(h)) && headers.some((h) => BLACK_HEADERS.has(h));
    });
    if (headerIdx === -1) continue;

    const headers = rows[headerIdx].map(normalizeHeader);
    const boardCol = headers.findIndex((h) => BOARD_HEADERS.has(h));
    const whiteCol = headers.findIndex((h) => WHITE_HEADERS.has(h));
    const blackCol = headers.findIndex((h) => BLACK_HEADERS.has(h));
    const resultColRaw = headers.findIndex((h) => RESULT_HEADERS.has(h));
    const resultCol = resultColRaw >= 0 ? resultColRaw : null;

    const ptsCols = headers
      .map((h, i) => (PTS_HEADERS.has(h) ? i : -1))
      .filter((i) => i >= 0);
    const eloCols = headers
      .map((h, i) => (ELO_HEADERS.has(h) ? i : -1))
      .filter((i) => i >= 0);

    const ptsSides = assignSideColumns(ptsCols, whiteCol, blackCol, resultCol);
    const eloSides = assignSideColumns(eloCols, whiteCol, blackCol, resultCol);

    const pairings: LivePairingRow[] = [];
    for (let i = headerIdx + 1; i < rows.length; i++) {
      const row = rows[i];
      const rawWhite = (row[whiteCol] ?? '').trim();
      const rawWhiteKey = normalizePlayerKey(rawWhite);
      if (WHITE_HEADERS.has(rawWhiteKey)) continue;

      const rawBlack = (row[blackCol] ?? '').trim();
      const whiteIsBye = isByeOpponentName(rawWhite);
      const blackIsBye = isByeOpponentName(rawBlack);
      if (whiteIsBye && blackIsBye) continue;

      const isBye = whiteIsBye || blackIsBye;
      const whiteName = whiteIsBye ? rawBlack : rawWhite;
      const whiteKey = normalizePlayerKey(whiteName);
      if (!whiteKey) continue;

      const board = (boardCol >= 0 ? parsePositiveInt(row[boardCol]) : null) ?? pairings.length + 1;
      const rawWhitePts = ptsSides.whiteSide !== null ? normalizePoints(row[ptsSides.whiteSide]) : '';
      const rawBlackPts = ptsSides.blackSide !== null ? normalizePoints(row[ptsSides.blackSide]) : '';
      const rawWhiteElo = eloSides.whiteSide !== null ? parseOptionalElo(row[eloSides.whiteSide]) : null;
      const rawBlackElo = eloSides.blackSide !== null ? parseOptionalElo(row[eloSides.blackSide]) : null;
      const whitePoints = whiteIsBye ? rawBlackPts : rawWhitePts;
      const whiteElo = whiteIsBye ? rawBlackElo : rawWhiteElo;
      const blackPoints = isBye ? null : (ptsSides.blackSide !== null ? rawBlackPts : null);
      const blackElo = isBye ? null : rawBlackElo;
      const result = resultCol !== null ? normalizeResult(row[resultCol]) : null;

      pairings.push({
        board,
        whiteName,
        whiteKey,
        whitePoints,
        whiteElo,
        blackName: isBye ? null : rawBlack,
        blackKey: isBye ? null : normalizePlayerKey(rawBlack),
        blackPoints: isBye ? null : blackPoints,
        blackElo: isBye ? null : blackElo,
        result,
        isBye,
      });
    }
    return pairings;
  }

  return [];
}

export function parseInfo64StandingsHtml(html: string): LiveStandingRow[] {
  const tables = extractTables(html);
  const preferred = tables.filter(
    (t) => hasTableAttr(t.attrs, 'id', 'standings-table') || hasTableAttr(t.attrs, 'id', 'ranking-table'),
  );
  const ordered = preferred.length > 0 ? [...preferred, ...tables] : tables;

  for (const table of ordered) {
    const rows = extractTableRows(table.innerHtml);
    if (rows.length < 2) continue;
    const headerIdx = rows.slice(0, 5).findIndex((r) => {
      const headers = r.map(normalizeHeader);
      return headers.some((h) => NAME_HEADERS.has(h)) && headers.some((h) => PTS_HEADERS.has(h));
    });
    if (headerIdx === -1) continue;

    const headers = rows[headerIdx].map(normalizeHeader);
    const posCol = headers.findIndex((h) => POS_HEADERS.has(h));
    const nameCol = headers.findIndex((h) => NAME_HEADERS.has(h));
    const ptsCol = headers.findIndex((h) => PTS_HEADERS.has(h));
    const eloCol = headers.findIndex((h) => ELO_HEADERS.has(h));
    const clubCol = headers.findIndex((h) => CLUB_HEADERS.has(h));

    let tbCol = -1;
    for (const candidate of TIEBREAK_PRIORITY) {
      const idx = headers.findIndex((h) => h === candidate);
      if (idx >= 0) {
        tbCol = idx;
        break;
      }
    }
    if (tbCol === -1) {
      tbCol = headers.findIndex(
        (h, i) =>
          i > ptsCol &&
          (h.startsWith('bh') || h.startsWith('des') || h.startsWith('tb') || h.includes('buchholz')),
      );
    }

    const standings: LiveStandingRow[] = [];
    for (let i = headerIdx + 1; i < rows.length; i++) {
      const row = rows[i];
      const name = (row[nameCol] ?? '').trim();
      const playerKey = normalizePlayerKey(name);
      if (!playerKey || NAME_HEADERS.has(playerKey)) continue;
      const pos = posCol >= 0 ? parsePositiveInt(row[posCol]) : standings.length + 1;
      if (pos === null) continue;
      const points = normalizePoints(row[ptsCol]);
      const tiebreak = tbCol >= 0 ? (row[tbCol] ?? '').trim() || null : null;
      const elo = eloCol >= 0 ? parseOptionalElo(row[eloCol]) : null;
      const club = clubCol >= 0 ? (row[clubCol] ?? '').trim() || null : null;

      standings.push({ pos, playerKey, name, points, tiebreak, elo, club });
    }
    return standings;
  }

  return [];
}

export function fetchInfo64Html(url: string, timeoutMs = 10_000): Promise<string> {
  return fetchHttpsHtml(url, timeoutMs, 3);
}

export async function fetchInfo64Snapshot(input: {
  sourceUrl: string;
  dateEnd: string;
  todayISO: string;
  cachedRound?: number;
  nowIso: string;
  fetchHtml?: (url: string) => Promise<string>;
}): Promise<{ snapshot: LiveContestSnapshot; declaredTotalRounds: number | null }> {
  let baseUrl = input.sourceUrl.trim();
  try {
    const u = new URL(baseUrl);
    u.protocol = 'https:';
    u.search = '';
    u.hash = '';
    u.pathname = u.pathname.replace(/\/+$/, '').replace(/\/(?:standings|\d+)$/i, '');
    baseUrl = u.toString().replace(/\/+$/, '');
  } catch {
    baseUrl = baseUrl.replace(/[?#].*$/, '').replace(/\/+$/, '').replace(/\/(?:standings|\d+)$/i, '');
  }
  const fetcher = input.fetchHtml ?? ((url: string) => fetchInfo64Html(url));

  const baseHtml = await fetcher(baseUrl);
  assertValidInfo64Html(baseHtml);
  const base = parseInfo64BaseHtml(baseHtml, baseUrl);
  const availableSet = new Set(base.roundNumbers);

  const cachedRound = input.cachedRound && input.cachedRound >= 1 ? Math.floor(input.cachedRound) : 0;
  const candidateRounds =
    cachedRound >= 1
      ? [cachedRound + 2, cachedRound + 1, cachedRound].filter((r) => availableSet.has(r))
      : [...base.roundNumbers].reverse();

  const roundCache = new Map<number, LivePairingRow[]>();
  let currentRound = 0;
  let currentPairings: LivePairingRow[] = [];

  for (const roundNum of candidateRounds) {
    const html = await fetcher(`${baseUrl}/${roundNum}`);
    assertValidInfo64Html(html);
    const parsed = parseInfo64RoundHtml(html);
    roundCache.set(roundNum, parsed);
    if (parsed.some((r) => !r.isBye)) {
      currentRound = roundNum;
      currentPairings = parsed;
      break;
    }
  }

  const previousRound = currentRound >= 2 ? currentRound - 1 : null;
  let previousResults: LivePairingRow[] = [];
  if (previousRound !== null && availableSet.has(previousRound)) {
    const cachedPrev = roundCache.get(previousRound);
    if (cachedPrev) {
      previousResults = cachedPrev;
    } else {
      const prevHtml = await fetcher(`${baseUrl}/${previousRound}`);
      assertValidInfo64Html(prevHtml);
      previousResults = parseInfo64RoundHtml(prevHtml);
    }
  }

  const standingsHtml = await fetcher(`${baseUrl}/standings`);
  assertValidInfo64Html(standingsHtml);
  const standings = parseInfo64StandingsHtml(standingsHtml);

  if (cachedRound >= 1 && currentRound === 0 && base.players.length === 0 && standings.length === 0) {
    throw new Error('info64 upstream error: empty tournament page while cached round exists');
  }

  const realPairings = currentPairings.filter((r) => !r.isBye);
  const currentRoundComplete =
    currentRound > 0 && realPairings.length > 0 && realPairings.every((r) => isResultFinished(r.result));
  const isFinal = Boolean(
    base.totalRounds !== null &&
      currentRound === base.totalRounds &&
      currentRoundComplete &&
      input.todayISO >= input.dateEnd,
  );

  const players = mergeLivePlayers(base.players, currentPairings, previousResults, standings);

  return {
    snapshot: {
      provider: 'info64',
      sourceUrl: baseUrl,
      fetchedAt: input.nowIso,
      totalRounds: base.totalRounds,
      currentRound,
      currentRoundComplete,
      isFinal,
      pairings: currentPairings,
      previousRound,
      previousResults,
      standings,
      players,
    },
    declaredTotalRounds: base.totalRounds,
  };
}
