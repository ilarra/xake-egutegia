import { normalizePlayerKey } from '../sources';
import { normalizeChessResultsUrl } from '../../stats';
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

const ERROR_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /Record not found/i, label: 'Record not found' },
  { re: /Serverfehler/i, label: 'Serverfehler' },
  { re: /Laufzeitfehler/i, label: 'Laufzeitfehler' },
  { re: /Server Error in ['"]\/['"] Application/i, label: 'Server Error' },
  { re: /\bRuntime Error\b/i, label: 'Runtime Error' },
];

const BOARD_HEADERS = new Set(['m', 'brd', 'bo', 'board', 'mesa', 'brett', 'tisch']);
const WHITE_HEADERS = new Set(['white', 'blancas', 'zuriak', 'weiss', 'weiß']);
const BLACK_HEADERS = new Set(['black', 'negras', 'beltzak', 'schwarz']);
const RESULT_HEADERS = new Set(['resultado', 'res', 'result', 'ergebnis', 'emaitza']);
const PTS_HEADERS = new Set(['pts', 'pt', 'pkt', 'puntos', 'puntuak', 'points', 'score']);
const PRIMARY_ELO_HEADERS = new Set(['elo', 'fide', 'rtg', 'rtgi', 'rating', 'elo fide']);
const POS_PRIORITY_HEADERS = new Set(['rk', 'pos', 'rank', 'puesto', 'postua', 'platz']);
const POS_FALLBACK_HEADERS = new Set(['no', 'nr', 'sno', 'n']);
const NAME_HEADERS = new Set(['nombre', 'name', 'jugador', 'player', 'jokalaria', 'izena', 'nom']);
const CLUB_HEADERS = new Set([
  'club ciudad',
  'club city',
  'club',
  'ciudad',
  'ort',
  'verein',
  'origen',
  'origin',
  'team',
  'equipo',
  'kluba',
  'taldea',
]);
const ROUND_COUNT_LABELS = new Set([
  'numero de rondas',
  'nº de rondas',
  'n de rondas',
  'n o de rondas',
  'no of rounds',
  'number of rounds',
  'anzahl der runden',
  'ronden',
  'runden',
  'rounds',
  'rondas',
  'txandak',
  'txanda kopurua',
  'nombre de rondes',
]);
const TIEBREAK_PRIORITY = ['des 1', 'des1', 'tb1', 'tb 1', 'bh c1', 'bhc1', 'bh', 'buchholz'];
const FINAL_MARKER_RE =
  /clasificaci[oó]n\s+final|final\s+ranking|azken\s+sailkapena|endstand|classement\s+final/i;

function normalizeChessResultsSourceUrl(sourceUrl: string): string {
  const normalized = normalizeChessResultsUrl(sourceUrl) ?? sourceUrl;
  try {
    const u = new URL(normalized);
    u.protocol = 'https:';
    const host = u.hostname.toLowerCase();
    if (host === 'www.chess-results.com' || /^s\d+\.chess-results\.com$/.test(host)) {
      u.hostname = 'chess-results.com';
    }
    return u.toString();
  } catch {
    return normalized;
  }
}

function extractTnrId(sourceUrl: string): string | null {
  const m = sourceUrl.match(/\/(tnr\d+)\.aspx/i);
  return m ? m[1].toLowerCase() : null;
}

function buildChessResultsArtUrl(sourceUrl: string, art: 0 | 1 | 2, round?: number | null): string {
  const u = new URL(normalizeChessResultsSourceUrl(sourceUrl));
  for (const key of Array.from(u.searchParams.keys())) {
    const lower = key.toLowerCase();
    if (lower === 'art' || lower === 'rd' || lower === 'turdet') {
      u.searchParams.delete(key);
    }
  }
  u.searchParams.set('art', String(art));
  if (round != null && round >= 1) {
    u.searchParams.set('rd', String(round));
  }
  u.searchParams.set('turdet', 'YES');
  const hasLan = Array.from(u.searchParams.keys()).some((k) => k.toLowerCase() === 'lan');
  if (!hasLan) {
    u.searchParams.set('lan', '2');
  }
  return u.toString();
}

export function assertValidChessResultsHtml(html: string): void {
  if (!html || !html.trim()) {
    throw new Error('chess-results upstream error: empty response');
  }
  for (const pattern of ERROR_PATTERNS) {
    if (pattern.re.test(html)) {
      throw new Error(`chess-results upstream error: ${pattern.label}`);
    }
  }
}

export function parseChessResultsOverviewHtml(
  html: string,
  expectedTnr?: string | null,
): {
  roundNumbers: number[];
  currentRoundFromHtml: number | null;
} {
  assertValidChessResultsHtml(html);

  const cleanHtml = stripHtmlNoise(html);
  const tnrLower = expectedTnr ? expectedTnr.toLowerCase() : null;
  const rounds = new Set<number>();
  const hrefRe = /<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = hrefRe.exec(cleanHtml)) !== null) {
    const href = decodeHtmlEntities(match[1] ?? match[2] ?? match[3] ?? '');
    const tnrMatch = href.match(/(?:^|\/)(tnr\d+)\.aspx/i);
    if (tnrLower && tnrMatch && tnrMatch[1].toLowerCase() !== tnrLower) {
      continue;
    }
    const artMatch = href.match(/[?&]art=(\d+)/i);
    if (artMatch && artMatch[1] !== '2') continue;
    const rdMatch = href.match(/[?&]rd=(\d{1,2})(?:&|$|#)/i);
    if (rdMatch) {
      const n = Number.parseInt(rdMatch[1], 10);
      if (Number.isInteger(n) && n >= 1 && n <= 99) {
        rounds.add(n);
      }
    }
  }

  let currentRoundFromHtml: number | null = null;
  const selectRe = /<select\b([^>]*)>([\s\S]*?)<\/select>/gi;
  let selMatch: RegExpExecArray | null;
  while ((selMatch = selectRe.exec(cleanHtml)) !== null) {
    const attrs = selMatch[1] ?? '';
    if (!/(?:^|[\s/])(?:name|id)\s*=\s*["']?[^"']*(?:^|[^a-z])(?:rd|round|ronda|runde)(?:$|[^a-z])[^"']*/i.test(attrs)) {
      continue;
    }
    const selectedMatch =
      selMatch[2].match(/<option\b[^>]*\bselected\b[^>]*\bvalue\s*=\s*["']?(\d{1,2})["']?/i) ??
      selMatch[2].match(/<option\b[^>]*\bvalue\s*=\s*["']?(\d{1,2})["']?[^>]*\bselected\b/i);
    if (selectedMatch) {
      const n = Number.parseInt(selectedMatch[1], 10);
      if (Number.isInteger(n) && n >= 1 && n <= 99) {
        currentRoundFromHtml = n;
        break;
      }
    }
  }

  if (currentRoundFromHtml === null) {
    const headingRe = /<(h[1-4]|p|b)\b[^>]*>([\s\S]*?)<\/\1>/gi;
    let hMatch: RegExpExecArray | null;
    while ((hMatch = headingRe.exec(cleanHtml)) !== null) {
      const text = stripHtmlTags(hMatch[2]);
      if (/ciudad\s+de\s+ronda/i.test(text)) continue;
      const m =
        text.match(/(?:^|\b(?:emparejamientos|pairings|results|resultados)\b[^0-9]{0,20})(?:\bronda\b|\bround\b|\bronde\b|\btxanda\b|\brd\.?)\s*(\d{1,2})\b/i) ??
        text.match(/^\s*(?:\bronda\b|\bround\b|\bronde\b|\btxanda\b|\brd\.?)\s*(\d{1,2})\b/i) ??
        text.match(/\b(\d{1,2})\.\s*runde\b/i);
      if (m) {
        const n = Number.parseInt(m[1], 10);
        if (Number.isInteger(n) && n >= 1 && n <= 99) {
          currentRoundFromHtml = n;
          break;
        }
      }
    }
  }

  return {
    roundNumbers: Array.from(rounds).sort((a, b) => a - b),
    currentRoundFromHtml,
  };
}

export function parseChessResultsRosterHtml(html: string): {
  declaredTotalRounds: number | null;
  players: LivePlayerRef[];
} {
  assertValidChessResultsHtml(html);

  const tables = extractTables(html);
  let declaredTotalRounds: number | null = null;

  for (const table of tables) {
    const rows = extractTableRows(table.innerHtml);
    for (const row of rows) {
      if (row.length < 2) continue;
      const label = normalizeHeader(row[0]);
      if (ROUND_COUNT_LABELS.has(label)) {
        const val = parsePositiveInt(row[1]);
        if (val !== null && val <= 99) {
          declaredTotalRounds = val;
          break;
        }
      }
    }
    if (declaredTotalRounds !== null) break;
  }

  if (declaredTotalRounds === null) {
    const text = stripHtmlTags(html);
    const m = text.match(
      /(?:\bn[uúº°]?(?:mero)?\s+(?:de\s+)?rondas|\bnumber\s+of\s+rounds|\banzahl\s+der\s+runden|\bronden|\brunden|\bnombre\s+de\s+rondes)\s*:?\s*(\d{1,2})\b/i,
    );
    if (m) {
      const val = Number.parseInt(m[1], 10);
      if (Number.isInteger(val) && val >= 1 && val <= 99) {
        declaredTotalRounds = val;
      }
    }
  }

  const preferred = tables.filter((t) => hasTableAttr(t.attrs, 'class', 'CRs1'));
  const ordered = preferred.length > 0 ? [...preferred, ...tables] : tables;
  const players: LivePlayerRef[] = [];

  for (const table of ordered) {
    const rows = extractTableRows(table.innerHtml);
    if (rows.length < 2) continue;
    const headerIdx = rows.slice(0, 5).findIndex((r) => {
      const headers = r.map(normalizeHeader);
      return (
        headers.some((h) => NAME_HEADERS.has(h)) &&
        headers.some((h) => POS_PRIORITY_HEADERS.has(h) || POS_FALLBACK_HEADERS.has(h))
      );
    });
    if (headerIdx === -1) continue;

    const headers = rows[headerIdx].map(normalizeHeader);
    let rankCol = headers.findIndex((h) => POS_FALLBACK_HEADERS.has(h));
    if (rankCol === -1) rankCol = headers.findIndex((h) => POS_PRIORITY_HEADERS.has(h));
    const nameCol = headers.findIndex((h) => NAME_HEADERS.has(h));
    const eloCol = headers.findIndex((h) => PRIMARY_ELO_HEADERS.has(h));
    const clubCol = headers.findIndex((h) => CLUB_HEADERS.has(h));
    if (nameCol === -1) continue;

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
    if (players.length > 0) break;
  }

  return { declaredTotalRounds, players };
}

export function parseChessResultsPairingsHtml(html: string): LivePairingRow[] {
  assertValidChessResultsHtml(html);

  const tables = extractTables(html);
  const preferred = tables.filter((t) => hasTableAttr(t.attrs, 'class', 'CRs1'));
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
      .map((h, i) => (PRIMARY_ELO_HEADERS.has(h) ? i : -1))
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

export function parseChessResultsStandingsHtml(html: string): {
  standings: LiveStandingRow[];
  hasFinalMarker: boolean;
} {
  assertValidChessResultsHtml(html);

  const cleanStandingsHtml = stripHtmlNoise(html);
  let hasFinalMarker = false;
  const headingRe = /<h[1-4]\b[^>]*>([\s\S]*?)<\/h[1-4]>/gi;
  let hMatch: RegExpExecArray | null;
  while ((hMatch = headingRe.exec(cleanStandingsHtml)) !== null) {
    if (FINAL_MARKER_RE.test(stripHtmlTags(hMatch[1]))) {
      hasFinalMarker = true;
      break;
    }
  }

  const tables = extractTables(html);
  const preferred = tables.filter((t) => hasTableAttr(t.attrs, 'class', 'CRs1'));
  const ordered = preferred.length > 0 ? [...preferred, ...tables] : tables;

  for (const table of ordered) {
    const rows = extractTableRows(table.innerHtml);
    if (rows.length < 2) continue;
    const headerIdx = rows.slice(0, 5).findIndex((r) => {
      const headers = r.map(normalizeHeader);
      return (
        headers.some((h) => NAME_HEADERS.has(h)) &&
        headers.some((h) => POS_PRIORITY_HEADERS.has(h) || POS_FALLBACK_HEADERS.has(h)) &&
        headers.some((h) => PTS_HEADERS.has(h))
      );
    });
    if (headerIdx === -1) continue;

    const headers = rows[headerIdx].map(normalizeHeader);
    let posCol = headers.findIndex((h) => POS_PRIORITY_HEADERS.has(h));
    if (posCol === -1) posCol = headers.findIndex((h) => POS_FALLBACK_HEADERS.has(h));
    const nameCol = headers.findIndex((h) => NAME_HEADERS.has(h));
    const ptsCol = headers.findIndex((h) => PTS_HEADERS.has(h));
    const eloCol = headers.findIndex((h) => PRIMARY_ELO_HEADERS.has(h));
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
          (h.startsWith('des 1') || h.startsWith('tb1') || h.startsWith('bh')),
      );
    }

    const standings: LiveStandingRow[] = [];
    for (let i = headerIdx + 1; i < rows.length; i++) {
      const row = rows[i];
      const pos = posCol >= 0 ? parsePositiveInt(row[posCol]) : null;
      const name = (row[nameCol] ?? '').trim();
      const playerKey = normalizePlayerKey(name);
      if (pos === null || !playerKey || NAME_HEADERS.has(playerKey)) continue;
      const points = normalizePoints(row[ptsCol]);
      const tiebreak = tbCol >= 0 ? (row[tbCol] ?? '').trim().replace(/(\d),(\d)/g, '$1.$2') || null : null;
      const elo = eloCol >= 0 ? parseOptionalElo(row[eloCol]) : null;
      const club = clubCol >= 0 ? (row[clubCol] ?? '').trim() || null : null;

      standings.push({ pos, playerKey, name, points, tiebreak, elo, club });
    }
    return { standings, hasFinalMarker };
  }

  return { standings: [], hasFinalMarker };
}

export async function fetchChessResultsSnapshot(input: {
  sourceUrl: string;
  dateEnd: string;
  todayISO: string;
  cachedTotalRounds?: number | null;
  cachedRound?: number;
  nowIso: string;
  fetchHtml?: (url: string) => Promise<string>;
}): Promise<{ snapshot: LiveContestSnapshot; declaredTotalRounds: number | null }> {
  const fetcher = input.fetchHtml ?? ((url: string) => fetchHttpsHtml(url, 10_000, 3));
  const canonicalUrl = buildChessResultsArtUrl(input.sourceUrl, 2, null);

  const normalizedSourceUrl = normalizeChessResultsSourceUrl(input.sourceUrl);
  const expectedTnr = extractTnrId(normalizedSourceUrl);
  const overviewHtml = await fetcher(canonicalUrl);
  const overview = parseChessResultsOverviewHtml(overviewHtml, expectedTnr);

  let declaredTotalRounds: number | null =
    input.cachedTotalRounds != null && input.cachedTotalRounds > 0 ? input.cachedTotalRounds : null;
  let rosterPlayers: LivePlayerRef[] = [];
  let fetchedRoster = false;

  if (declaredTotalRounds === null) {
    const rosterHtml = await fetcher(buildChessResultsArtUrl(input.sourceUrl, 0, null));
    const roster = parseChessResultsRosterHtml(rosterHtml);
    declaredTotalRounds = roster.declaredTotalRounds;
    rosterPlayers = roster.players;
    fetchedRoster = true;
  }

  const candidateSet = new Set(overview.roundNumbers);
  if (overview.currentRoundFromHtml !== null && overview.currentRoundFromHtml >= 1) {
    candidateSet.add(overview.currentRoundFromHtml);
  }
  const candidates = Array.from(candidateSet).sort((a, b) => b - a);

  const roundCache = new Map<number, LivePairingRow[]>();
  let currentRound = 0;
  let currentPairings: LivePairingRow[] = [];

  if (candidates.length > 0) {
    for (const roundNum of candidates) {
      const roundHtml = await fetcher(buildChessResultsArtUrl(input.sourceUrl, 2, roundNum));
      const parsed = parseChessResultsPairingsHtml(roundHtml);
      roundCache.set(roundNum, parsed);
      if (parsed.some((r) => !r.isBye)) {
        currentRound = roundNum;
        currentPairings = parsed;
        break;
      }
    }
  } else {
    const fallbackPairings = parseChessResultsPairingsHtml(overviewHtml);
    if (fallbackPairings.some((r) => !r.isBye)) {
      currentRound = overview.currentRoundFromHtml ?? 1;
      currentPairings = fallbackPairings;
    }
  }

  if (currentRound === 0 && !fetchedRoster) {
    const rosterHtml = await fetcher(buildChessResultsArtUrl(input.sourceUrl, 0, null));
    const roster = parseChessResultsRosterHtml(rosterHtml);
    if (declaredTotalRounds === null) declaredTotalRounds = roster.declaredTotalRounds;
    rosterPlayers = roster.players;
  }

  const previousRound = currentRound >= 2 ? currentRound - 1 : null;
  let previousResults: LivePairingRow[] = [];
  if (
    previousRound !== null &&
    (candidateSet.size === 0 || candidateSet.has(previousRound))
  ) {
    const cachedPrev = roundCache.get(previousRound);
    if (cachedPrev) {
      previousResults = cachedPrev;
    } else {
      const prevHtml = await fetcher(buildChessResultsArtUrl(input.sourceUrl, 2, previousRound));
      previousResults = parseChessResultsPairingsHtml(prevHtml);
    }
  }

  const standingsHtml = await fetcher(
    buildChessResultsArtUrl(input.sourceUrl, 1, currentRound >= 1 ? currentRound : null),
  );
  const standingsParsed = parseChessResultsStandingsHtml(standingsHtml);

  const cachedRound = input.cachedRound && input.cachedRound >= 1 ? Math.floor(input.cachedRound) : 0;
  if (
    cachedRound >= 1 &&
    currentRound === 0 &&
    rosterPlayers.length === 0 &&
    standingsParsed.standings.length === 0
  ) {
    throw new Error('chess-results upstream error: empty tournament page while cached round exists');
  }

  const realPairings = currentPairings.filter((r) => !r.isBye);
  const currentRoundComplete =
    currentRound > 0 && realPairings.length > 0 && realPairings.every((r) => isResultFinished(r.result));
  const reachedDeclaredTotal =
    declaredTotalRounds !== null && currentRound === declaredTotalRounds && currentRoundComplete;
  const isFinal =
    input.todayISO >= input.dateEnd &&
    (reachedDeclaredTotal || (standingsParsed.hasFinalMarker && standingsParsed.standings.length > 0));

  const players = mergeLivePlayers(rosterPlayers, currentPairings, previousResults, standingsParsed.standings);

  return {
    snapshot: {
      provider: 'chess-results',
      sourceUrl: normalizedSourceUrl,
      fetchedAt: input.nowIso,
      totalRounds: declaredTotalRounds,
      currentRound,
      currentRoundComplete,
      isFinal,
      pairings: currentPairings,
      previousRound,
      previousResults,
      standings: standingsParsed.standings,
      players,
    },
    declaredTotalRounds,
  };
}
