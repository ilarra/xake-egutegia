import https from 'node:https';
import { normalizePlayerKey } from '../sources';
import type { LivePairingRow, LivePlayerRef, LiveStandingRow } from '../types';

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  frac12: '½',
  frac14: '¼',
  frac34: '¾',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  ordm: 'º',
  ordf: 'ª',
  deg: '°',
  middot: '·',
  aacute: 'á',
  Aacute: 'Á',
  eacute: 'é',
  Eacute: 'É',
  iacute: 'í',
  Iacute: 'Í',
  oacute: 'ó',
  Oacute: 'Ó',
  uacute: 'ú',
  Uacute: 'Ú',
  ntilde: 'ñ',
  Ntilde: 'Ñ',
  uuml: 'ü',
  Uuml: 'Ü',
  ccedil: 'ç',
  Ccedil: 'Ç',
  agrave: 'à',
  Agrave: 'À',
  egrave: 'è',
  Egrave: 'È',
  igrave: 'ì',
  Igrave: 'Ì',
  ograve: 'ò',
  Ograve: 'Ò',
  ugrave: 'ù',
  Ugrave: 'Ù',
  acirc: 'â',
  Acirc: 'Â',
  ecirc: 'ê',
  Ecirc: 'Ê',
  icirc: 'î',
  Icirc: 'Î',
  ocirc: 'ô',
  Ocirc: 'Ô',
  ucirc: 'û',
  Ucirc: 'Û',
  auml: 'ä',
  Auml: 'Ä',
  euml: 'ë',
  Euml: 'Ë',
  iuml: 'ï',
  Iuml: 'Ï',
  ouml: 'ö',
  Ouml: 'Ö',
  oslash: 'ø',
  Oslash: 'Ø',
  aring: 'å',
  Aring: 'Å',
  szlig: 'ß',
  aelig: 'æ',
  AElig: 'Æ',
  otilde: 'õ',
  Otilde: 'Õ',
  atilde: 'ã',
  Atilde: 'Ã',
};

const ENTITY_RE = /&(?:#[xX]([0-9a-fA-F]+)|#(\d+)|([a-zA-Z0-9]+));/g;
const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;

export const BROWSER_USER_AGENT =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export const PENDING_RESULTS = new Set(['', '-', '–', '—', '...', '…', 'vs', 'vs.', '?', '*']);

const FINISHED_RESULT_RE =
  /^(?:1\s*-\s*0|0\s*-\s*1|½\s*-\s*½|0\s*-\s*0|1\s*-\s*1|\+-|-\+|--|\+|=|0|1|½|1F|0F|1F\s*-\s*0F|0F\s*-\s*1F|0F\s*-\s*0F|1\s*-\s*0F|0F\s*-\s*1|0\.5\s*-\s*0\.5|0\.5|1\s*-\s*½|½\s*-\s*1|0\s*-\s*½|½\s*-\s*0)$/i;

const BYE_OPPONENT_KEYS = new Set([
  '',
  'bye',
  'bye 1',
  'half point bye',
  'requested bye',
  'descanso',
  'atsedena',
  'libre',
  'exempt',
  'exento',
  'free',
  'sin pareja',
  'sin oponente',
  'pairing exempt',
  'pairing allocated bye',
  'not paired',
  'no emparejado',
  'unpaired',
  'spielfrei',
  'nicht gepaart',
]);

export function decodeHtmlEntities(raw: string): string {
  return raw.replace(ENTITY_RE, (match, hex, dec, named) => {
    if (hex) {
      const code = Number.parseInt(hex, 16);
      if (Number.isInteger(code) && code >= 0 && code <= 0x10ffff) {
        return code === 0xa0 ? ' ' : String.fromCodePoint(code);
      }
      return match;
    }
    if (dec) {
      const code = Number.parseInt(dec, 10);
      if (Number.isInteger(code) && code >= 0 && code <= 0x10ffff) {
        return code === 0xa0 ? ' ' : String.fromCodePoint(code);
      }
      return match;
    }
    if (named && Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, named)) {
      return NAMED_ENTITIES[named];
    }
    return match;
  });
}

export function stripHtmlNoise(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');
}

export function stripHtmlTags(raw: string): string {
  const withoutNoise = stripHtmlNoise(raw)
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');
  return decodeHtmlEntities(withoutNoise)
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripInnerNestedTables(html: string): string {
  let cleaned = stripHtmlNoise(html);
  const innermostTableRe = /<table\b[^>]*>(?:(?!<table\b)[\s\S])*?<\/table>/gi;
  let prev: string;
  let guard = 0;
  do {
    prev = cleaned;
    cleaned = cleaned.replace(innermostTableRe, ' ');
    guard += 1;
  } while (cleaned !== prev && guard < 20);
  return cleaned;
}

export function extractTableRows(tableHtml: string): string[][] {
  let working = stripHtmlNoise(tableHtml).trim();
  // If caller passed a complete <table>...</table> wrapper, strip the outermost wrapper first
  // so only truly nested inner tables inside rows/cells are removed.
  const outerMatch = working.match(/^<table\b[^>]*>([\s\S]*)<\/table>$/i);
  if (outerMatch && !/<table\b/i.test(outerMatch[1].replace(/<table\b[^>]*>(?:(?!<table\b)[\s\S])*?<\/table>/gi, ''))) {
    working = outerMatch[1];
  }
  const flatHtml = stripInnerNestedTables(working);
  const rows: string[][] = [];
  const rowRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  let rowMatch: RegExpExecArray | null;
  while ((rowMatch = rowRe.exec(flatHtml)) !== null) {
    const cells: string[] = [];
    const cellRe = /<(?:th|td)\b[^>]*>([\s\S]*?)<\/(?:th|td)>/gi;
    let cellMatch: RegExpExecArray | null;
    while ((cellMatch = cellRe.exec(rowMatch[1])) !== null) {
      cells.push(stripHtmlTags(cellMatch[1]));
    }
    if (cells.length > 0) {
      rows.push(cells);
    }
  }
  return rows;
}

export interface ExtractedTable {
  attrs: string;
  innerHtml: string;
}

export function extractTables(html: string): ExtractedTable[] {
  const cleanHtml = stripHtmlNoise(html);
  const tables: ExtractedTable[] = [];
  const tagRe = /<table\b([^>]*)>|<\/table>/gi;
  const stack: Array<{ attrs: string; innerStart: number }> = [];
  let match: RegExpExecArray | null;
  while ((match = tagRe.exec(cleanHtml)) !== null) {
    if (match[0].startsWith('</')) {
      const open = stack.pop();
      if (open) {
        tables.push({
          attrs: open.attrs,
          innerHtml: cleanHtml.slice(open.innerStart, match.index),
        });
      }
    } else {
      stack.push({
        attrs: match[1] ?? '',
        innerStart: match.index + match[0].length,
      });
    }
  }
  return tables;
}

export function hasTableAttr(attrs: string, name: 'id' | 'class', value: string): boolean {
  const re = new RegExp(`(?:^|[\\s/])${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const m = attrs.match(re);
  if (!m) return false;
  const raw = m[1] ?? m[2] ?? m[3] ?? '';
  if (name === 'id') {
    return raw.trim().toLowerCase() === value.toLowerCase();
  }
  return raw
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .includes(value.toLowerCase());
}

export function normalizeHeader(raw: string): string {
  return normalizePlayerKey(raw);
}

export function parsePositiveInt(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/\.$/, '');
  if (!/^\d+$/.test(cleaned)) return null;
  const n = Number.parseInt(cleaned, 10);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export function parseOptionalElo(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw.trim();
  if (!/^\d+$/.test(cleaned)) return null;
  const n = Number.parseInt(cleaned, 10);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export function normalizePoints(raw: string | null | undefined): string {
  if (!raw) return '';
  let text = decodeHtmlEntities(raw).replace(/\u00a0/g, ' ').trim();
  if (!text) return '';
  text = text.replace(/(\d),(\d)/g, '$1.$2');
  text = text.replace(/(\d)\s*½/g, '$1.5').replace(/^½$/, '0.5');
  return text.replace(/\s+/g, '');
}

export function normalizeResult(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = decodeHtmlEntities(raw)
    .replace(/\u00a0/g, ' ')
    .replace(/[\u2013\u2014\u2212]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
  if (!trimmed || PENDING_RESULTS.has(trimmed.toLowerCase())) {
    return null;
  }
  if (/^-\s*-\s*$/.test(trimmed)) return null;
  if (/^\+\s*-\s*$/.test(trimmed)) return '+-';
  if (/^-\s*\+\s*$/.test(trimmed)) return '-+';

  const normalized = trimmed
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/\b1\s*\/\s*2\b/g, '½')
    .replace(/\b0\.5\b/g, '½');
  const pairMatch = normalized.match(
    /^(\d+(?:\.\d+)?|½|1f|0f|\+|-)\s*[-:]\s*(\d+(?:\.\d+)?|½|1f|0f|\+|-)$/i,
  );
  if (pairMatch) {
    return `${pairMatch[1]} - ${pairMatch[2]}`;
  }
  return normalized;
}

export function isResultFinished(result: string | null | undefined): boolean {
  if (!result) return false;
  const normalized = normalizeResult(result);
  if (!normalized) return false;
  return FINISHED_RESULT_RE.test(normalized);
}

export function isByeOpponentName(raw: string | null | undefined): boolean {
  if (!raw) return true;
  const key = normalizePlayerKey(raw);
  return BYE_OPPONENT_KEYS.has(key);
}

export function assignSideColumns(
  candidates: number[],
  whiteCol: number,
  blackCol: number,
  resultCol: number | null,
): { whiteSide: number | null; blackSide: number | null } {
  const minPlayer = Math.min(whiteCol, blackCol);
  const maxPlayer = Math.max(whiteCol, blackCol);
  const resultBetween =
    resultCol !== null && resultCol > minPlayer && resultCol < maxPlayer;

  if (!resultBetween && candidates.length === 2) {
    const [first, second] = [...candidates].sort((a, b) => a - b);
    return whiteCol <= blackCol
      ? { whiteSide: first, blackSide: second }
      : { whiteSide: second, blackSide: first };
  }

  const split = resultBetween ? resultCol : maxPlayer;

  const whiteGroup =
    whiteCol <= blackCol
      ? candidates.filter((c) => c < split)
      : candidates.filter((c) => c > split);
  const blackGroup =
    whiteCol <= blackCol
      ? candidates.filter((c) => c > split)
      : candidates.filter((c) => c < split);

  const pickClosest = (cols: number[], target: number): number | null => {
    if (cols.length === 0) return null;
    let best = cols[0];
    let bestDist = Math.abs(best - target);
    for (let i = 1; i < cols.length; i++) {
      const dist = Math.abs(cols[i] - target);
      if (dist < bestDist) {
        best = cols[i];
        bestDist = dist;
      }
    }
    return best;
  };

  return {
    whiteSide: pickClosest(whiteGroup, whiteCol),
    blackSide: pickClosest(blackGroup, blackCol),
  };
}

export function mergeLivePlayers(
  roster: LivePlayerRef[],
  pairings: LivePairingRow[],
  previousResults: LivePairingRow[],
  standings: LiveStandingRow[],
): LivePlayerRef[] {
  const byKey = new Map<string, LivePlayerRef>();

  const upsert = (entry: LivePlayerRef) => {
    if (!entry.playerKey || !entry.name) return;
    const existing = byKey.get(entry.playerKey);
    if (!existing) {
      byKey.set(entry.playerKey, {
        playerKey: entry.playerKey,
        name: entry.name,
        rank: entry.rank ?? null,
        elo: entry.elo ?? null,
        club: entry.club ?? null,
      });
      return;
    }
    if (existing.rank == null && entry.rank != null) existing.rank = entry.rank;
    if (existing.elo == null && entry.elo != null) existing.elo = entry.elo;
    if (!existing.club && entry.club) existing.club = entry.club;
  };

  for (const p of roster) upsert(p);
  for (const s of standings) {
    upsert({
      playerKey: s.playerKey,
      name: s.name,
      elo: s.elo,
      club: s.club,
    });
  }
  for (const row of [...pairings, ...previousResults]) {
    upsert({
      playerKey: row.whiteKey,
      name: row.whiteName,
      elo: row.whiteElo,
    });
    if (!row.isBye && row.blackKey && row.blackName) {
      upsert({
        playerKey: row.blackKey,
        name: row.blackName,
        elo: row.blackElo,
      });
    }
  }

  return Array.from(byKey.values());
}

function isAllowedUpstreamHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === 'info64.org' ||
    host.endsWith('.info64.org') ||
    host === 'chess-results.com' ||
    host.endsWith('.chess-results.com')
  );
}

function detectCharset(contentType: string | string[] | undefined, rawBytes: Buffer): string {
  const ct = Array.isArray(contentType) ? contentType[0] : contentType;
  const ctMatch = ct?.match(/charset\s*=\s*["']?([a-zA-Z0-9_-]+)/i);
  if (ctMatch) return ctMatch[1].toLowerCase();
  const headAscii = rawBytes.subarray(0, 2048).toString('ascii');
  const metaMatch = headAscii.match(/<meta[^>]+charset\s*=\s*["']?([a-zA-Z0-9_-]+)/i);
  return metaMatch ? metaMatch[1].toLowerCase() : 'utf-8';
}

function decodeHtmlBuffer(rawBytes: Buffer, contentType: string | string[] | undefined): string {
  const charset = detectCharset(contentType, rawBytes);
  if (charset === 'iso-8859-1' || charset === 'latin1' || charset === 'windows-1252' || charset === 'cp1252') {
    try {
      return new TextDecoder('windows-1252').decode(rawBytes);
    } catch {
      return rawBytes.toString('latin1');
    }
  }
  return rawBytes.toString('utf8');
}

export function fetchHttpsHtml(
  url: string,
  timeoutMs = 10_000,
  redirectsLeft = 3,
  deadlineMs: number = Date.now() + timeoutMs,
): Promise<string> {
  return new Promise((resolve, reject) => {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      reject(new Error(`Invalid URL: ${url}`));
      return;
    }
    if (parsed.protocol !== 'https:') {
      reject(new Error(`Only https:// URLs are supported: ${url}`));
      return;
    }
    if (!isAllowedUpstreamHost(parsed.hostname)) {
      reject(new Error(`Disallowed upstream host: ${parsed.hostname}`));
      return;
    }

    const remainingMs = deadlineMs - Date.now();
    if (remainingMs <= 0) {
      reject(new Error(`Request timeout after ${timeoutMs}ms fetching ${url}`));
      return;
    }

    let settled = false;
    let deadlineTimer: ReturnType<typeof setTimeout> | null = null;
    const clearDeadline = () => {
      if (deadlineTimer !== null) {
        clearTimeout(deadlineTimer);
        deadlineTimer = null;
      }
    };
    const finishResolve = (value: string) => {
      if (settled) return;
      settled = true;
      clearDeadline();
      resolve(value);
    };
    const finishReject = (err: Error) => {
      if (settled) return;
      settled = true;
      clearDeadline();
      reject(err);
    };

    const req = https.request(
      url,
      {
        method: 'GET',
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'es-ES,es;q=0.9,eu;q=0.8,en;q=0.7',
          Connection: 'close',
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        const location = res.headers.location;
        if (status >= 300 && status < 400 && location) {
          res.resume();
          if (redirectsLeft <= 0) {
            finishReject(new Error(`Too many redirects fetching ${url}`));
            return;
          }
          let nextUrl: string;
          try {
            nextUrl = new URL(Array.isArray(location) ? location[0] : location, url).toString();
          } catch {
            finishReject(new Error(`Invalid redirect location from ${url}`));
            return;
          }
          fetchHttpsHtml(nextUrl, timeoutMs, redirectsLeft - 1, deadlineMs).then(
            finishResolve,
            finishReject,
          );
          return;
        }
        if (status < 200 || status >= 300) {
          res.resume();
          finishReject(new Error(`HTTP ${status} fetching ${url}`));
          return;
        }

        const chunks: Buffer[] = [];
        let totalBytes = 0;
        res.on('data', (chunk: Buffer | string) => {
          const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
          totalBytes += buf.byteLength;
          if (totalBytes > MAX_RESPONSE_BYTES) {
            res.destroy();
            finishReject(new Error(`Response exceeded ${MAX_RESPONSE_BYTES} bytes fetching ${url}`));
            return;
          }
          chunks.push(buf);
        });
        res.on('end', () => {
          finishResolve(decodeHtmlBuffer(Buffer.concat(chunks), res.headers['content-type']));
        });
        res.on('close', () => {
          if (!res.complete) {
            finishReject(new Error(`Truncated response fetching ${url}`));
          }
        });
        res.on('error', (err) => {
          finishReject(err instanceof Error ? err : new Error(String(err)));
        });
      },
    );

    deadlineTimer = setTimeout(() => {
      req.destroy(new Error(`Request timeout after ${timeoutMs}ms fetching ${url}`));
    }, remainingMs);
    deadlineTimer.unref?.();

    req.setTimeout(remainingMs, () => {
      req.destroy(new Error(`Request timeout after ${timeoutMs}ms fetching ${url}`));
    });
    req.on('error', (err) => {
      finishReject(err instanceof Error ? err : new Error(String(err)));
    });
    req.end();
  });
}
