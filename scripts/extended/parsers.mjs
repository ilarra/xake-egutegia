/**
 * Pure HTML/JSON parsers for extended FIDE tournament sources:
 * FEDA map, FFE calendar & detail pages, FIDE registry API & detail pages,
 * info64.org enrichment, and torneosdeajedrez.org enrichment.
 */
import { isValidIsoDate, mapTimeControl, normalizeText } from './classify.mjs';

export const FIDE_FED_TO_COUNTRY = Object.freeze({
  ESP: 'ES',
  FRA: 'FR',
  POR: 'PT',
  AND: 'AD',
  MCO: 'MC',
  SUI: 'CH',
  ITA: 'IT',
  LUX: 'LU',
  BEL: 'BE',
  ENG: 'GB',
  WAL: 'GB',
  JCI: 'GB',
  GCI: 'GB',
});

const UK_FED_PROVINCE = Object.freeze({
  ENG: 'England',
  WAL: 'Wales',
  JCI: 'Jersey',
  GCI: 'Guernsey',
});

const NAMED_ENTITIES = Object.freeze({
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  eacute: 'é',
  egrave: 'è',
  ecirc: 'ê',
  euml: 'ë',
  Eacute: 'É',
  Egrave: 'È',
  Ecirc: 'Ê',
  Euml: 'Ë',
  agrave: 'à',
  aacute: 'á',
  acirc: 'â',
  auml: 'ä',
  atilde: 'ã',
  Agrave: 'À',
  Aacute: 'Á',
  Acirc: 'Â',
  Auml: 'Ä',
  Atilde: 'Ã',
  ccedil: 'ç',
  Ccedil: 'Ç',
  ntilde: 'ñ',
  Ntilde: 'Ñ',
  oacute: 'ó',
  ograve: 'ò',
  ocirc: 'ô',
  ouml: 'ö',
  otilde: 'õ',
  Oacute: 'Ó',
  Ograve: 'Ò',
  Ocirc: 'Ô',
  Ouml: 'Ö',
  iacute: 'í',
  igrave: 'ì',
  icirc: 'î',
  iuml: 'ï',
  Iacute: 'Í',
  Igrave: 'Ì',
  Icirc: 'Î',
  Iuml: 'Ï',
  uacute: 'ú',
  ugrave: 'ù',
  ucirc: 'û',
  uuml: 'ü',
  Uacute: 'Ú',
  Ugrave: 'Ù',
  Ucirc: 'Û',
  Uuml: 'Ü',
  yacute: 'ý',
  yuml: 'ÿ',
  oelig: 'œ',
  OElig: 'Œ',
  aelig: 'æ',
  AElig: 'Æ',
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
  ndash: '–',
  mdash: '—',
  euro: '€',
  deg: '°',
  ordf: 'ª',
  ordm: 'º',
  laquo: '«',
  raquo: '»',
  hellip: '…',
  copy: '©',
  reg: '®',
  times: '×',
  minus: '−',
  plusmn: '±',
});

const NON_FIDE_FLAG_VALUES = new Set([
  'non',
  'no',
  'aucun',
  'aucune',
  '0',
  'n a',
  'na',
  'sans',
  'faux',
  'false',
  'neant',
]);

const GENERIC_FFE_HEADING_RE =
  /\b(federation francaise des echecs|liste des tournois|fiche tournoi|calendrier des tournois|resultats)\b/;

const NON_FIDE_FLAG_RE = /\b(non\s+homolog\w*|pas\s+pris\s+en\s+compte)\b|^non\b/;

export function decodeHtmlEntities(str) {
  if (typeof str !== 'string') return '';
  return str.replace(/&(?:#(\d+)|#x([0-9a-fA-F]+)|([a-zA-Z]+));/g, (match, dec, hex, name) => {
    if (dec !== undefined) {
      const cp = Number.parseInt(dec, 10);
      return Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : match;
    }
    if (hex !== undefined) {
      const cp = Number.parseInt(hex, 16);
      return Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : match;
    }
    if (name !== undefined && Object.hasOwn(NAMED_ENTITIES, name)) {
      return NAMED_ENTITIES[name];
    }
    return match;
  });
}

function stripTags(html) {
  if (typeof html !== 'string') return '';
  return decodeHtmlEntities(
    html
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/\s+/g, ' ')
    .trim();
}

function toIsoDate(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s) return null;

  const isoMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/);
  if (isoMatch) {
    const candidate = `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
    return isValidIsoDate(candidate) ? candidate : null;
  }

  const dmyMatch = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})(?:[T\s].*)?$/);
  if (dmyMatch) {
    const dd = dmyMatch[1].padStart(2, '0');
    const mm = dmyMatch[2].padStart(2, '0');
    const yyyy = dmyMatch[3];
    const candidate = `${yyyy}-${mm}-${dd}`;
    return isValidIsoDate(candidate) ? candidate : null;
  }

  return null;
}

const FRENCH_MONTHS = Object.freeze({
  janvier: '01',
  fevrier: '02',
  mars: '03',
  avril: '04',
  mai: '05',
  juin: '06',
  juillet: '07',
  aout: '08',
  septembre: '09',
  octobre: '10',
  novembre: '11',
  decembre: '12',
});

function extractIsoDatesFromText(text) {
  if (typeof text !== 'string') return [];
  const dates = [];
  for (const m of text.matchAll(
    /(?<!\d)(\d{4}-\d{2}-\d{2})(?!\d)|(?<!\d)(\d{1,2}[./-]\d{1,2}[./-]\d{4})(?!\d)/g,
  )) {
    const iso = toIsoDate(m[1] ?? m[2]);
    if (iso) dates.push(iso);
  }
  if (dates.length > 0) return dates;

  // French prose dates, e.g. "vendredi 01 janvier 2027 - dimanche 03 janvier 2027" or "1er janvier 2027".
  const folded = normalizeText(text);
  for (const m of folded.matchAll(/\b(\d{1,2})(?:er)?\s+([a-z]+)\s+(20\d{2})\b/g)) {
    const mm = Object.hasOwn(FRENCH_MONTHS, m[2]) ? FRENCH_MONTHS[m[2]] : null;
    if (!mm) continue;
    const candidate = `${m[3]}-${mm}-${m[1].padStart(2, '0')}`;
    if (isValidIsoDate(candidate)) dates.push(candidate);
  }
  return dates;
}

function extractAspNetSpanText(html, idSuffix) {
  const re = new RegExp(
    `<(?:span|div|td)\\b[^>]*\\bid=["'][^"']*${idSuffix}["'][^>]*>([\\s\\S]*?)<\\/(?:span|div|td)>`,
    'i',
  );
  const m = html.match(re);
  return m ? stripTags(m[1]) : '';
}

function extractAspNetLinkHref(html, idSuffix) {
  const re = new RegExp(
    `<a\\b[^>]*\\bid=["'][^"']*${idSuffix}["'][^>]*\\bhref\\s*=\\s*(?:"([^"]*)"|'([^']*)')`,
    'i',
  );
  const m = html.match(re);
  return m ? decodeHtmlEntities(m[1] ?? m[2] ?? '').trim() : '';
}

function sanitizeHttpUrl(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  if (trimmed.toLowerCase().includes('drive.google.com')) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!parsed.hostname) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

function hostMatchesDomain(url, domain) {
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
    return host === domain || host.endsWith(`.${domain}`);
  } catch {
    return false;
  }
}

function parseOptionalInt(val) {
  if (val === null || val === undefined) return null;
  const s = String(val).trim();
  if (!s || !/^-?\d+$/.test(s)) return null;
  const n = Number.parseInt(s, 10);
  return Number.isSafeInteger(n) ? n : null;
}

function parsePositiveInt(val) {
  if (val === null || val === undefined) return null;
  const cleaned = String(val).replace(/[\s,.\u00a0]/g, '');
  if (!/^\d+$/.test(cleaned)) return null;
  const n = Number.parseInt(cleaned, 10);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function parseBoolFlag(val) {
  if (val === true || val === 1) return true;
  if (val === false || val === 0 || val === null || val === undefined) return false;
  const norm = normalizeText(String(val));
  return norm === '1' || norm === 'true' || norm === 'si' || norm === 'yes';
}

function parseRounds(val) {
  if (val === null || val === undefined) return null;
  const s = stripTags(String(val));
  if (!s) return null;
  const m = s.match(/^(\d+)\b/);
  if (m) {
    const n = Number.parseInt(m[1], 10);
    if (Number.isSafeInteger(n) && n > 0) return n;
  }
  return s;
}

function extractLabelValuePairs(html) {
  const pairs = [];
  if (typeof html !== 'string') return pairs;

  for (const rowMatch of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [];
    for (const cellMatch of rowMatch[1].matchAll(/<(?:td|th)\b[^>]*>([\s\S]*?)<\/(?:td|th)>/gi)) {
      cells.push(cellMatch[1]);
    }
    if (cells.length === 2) {
      const label = normalizeText(stripTags(cells[0]));
      if (label) {
        pairs.push({ label, valueRaw: cells[1], valueText: stripTags(cells[1]) });
      }
    } else if (cells.length >= 4 && cells.length % 2 === 0) {
      for (let i = 0; i < cells.length; i += 2) {
        const label = normalizeText(stripTags(cells[i]));
        if (label) {
          pairs.push({ label, valueRaw: cells[i + 1], valueText: stripTags(cells[i + 1]) });
        }
      }
    } else if (cells.length === 1) {
      const text = stripTags(cells[0]);
      const colonIdx = text.indexOf(':');
      if (colonIdx > 1 && colonIdx <= 45) {
        const label = normalizeText(text.slice(0, colonIdx));
        const valueText = text.slice(colonIdx + 1).trim();
        if (label && valueText) {
          pairs.push({ label, valueRaw: cells[0], valueText });
        }
      }
    }
  }

  // Inline "Label : Value" lines for paragraph/div/list layouts.
  const blockText = decodeHtmlEntities(
    html
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '\n')
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '\n')
      .replace(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi, '\n')
      .replace(/<\/?(?:p|div|li|br|h[1-6]|dt|dd)\b[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  );
  for (const line of blockText.split(/\r?\n/)) {
    const trimmed = line.replace(/\s+/g, ' ').trim();
    if (!trimmed) continue;
    const colonIdx = trimmed.indexOf(':');
    if (colonIdx <= 1 || colonIdx > 45) continue;
    const label = normalizeText(trimmed.slice(0, colonIdx));
    const valueText = trimmed.slice(colonIdx + 1).trim();
    if (label) {
      pairs.push({ label, valueRaw: valueText, valueText });
    }
  }

  return pairs;
}

function findPair(pairs, matchers) {
  for (const pair of pairs) {
    for (const matcher of matchers) {
      if (matcher(pair.label)) return pair;
    }
  }
  return null;
}

function parseAttributes(tagStr) {
  const attrs = {};
  for (const m of tagStr.matchAll(/([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g)) {
    attrs[m[1].toLowerCase()] = decodeHtmlEntities(m[2] ?? m[3] ?? m[4] ?? '');
  }
  return attrs;
}

function extractFirstHref(rawHtml) {
  if (typeof rawHtml !== 'string') return null;
  const anchorMatch = rawHtml.match(/<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i);
  if (anchorMatch) {
    return decodeHtmlEntities(anchorMatch[1] ?? anchorMatch[2] ?? anchorMatch[3] ?? '');
  }
  const text = stripTags(rawHtml);
  const urlMatch = text.match(/https?:\/\/[^\s"'<>]+/i);
  return urlMatch ? urlMatch[0] : null;
}

function cleanOrganizer(raw) {
  if (typeof raw !== 'string') return null;
  const cleaned = raw
    .replace(/\b(?:e-?mail|courriel|mail|t[eé]l\.?|tel\.?|phone)\s*:?\s*/gi, ' ')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, ' ')
    .replace(/(?<!\w)(?:\+?\d[\d\s().\-–]{6,}\d)(?!\w)/g, ' ')
    .replace(/\(\s*[,;/\-–—]*\s*\)/g, ' ')
    .replace(/\[\s*[,;/\-–—]*\s*\]/g, ' ')
    .replace(/(?:\s*[-–—]\s*){2,}/g, ' ')
    .replace(/\s+([,.;])/g, '$1')
    .replace(/\s+/g, ' ')
    .replace(/^[\s,;/\-–—]+|[\s,;/\-–—]+$/g, '')
    .trim();
  return cleaned || null;
}

function cleanFedaTown(town, province) {
  if (!town) return '';
  if (!province) return town;
  const m = town.match(/^(.*?)\s*\(([^()]+)\)\s*$/);
  if (!m) return town;
  const baseTown = m[1].trim();
  const suffixNorm = normalizeText(m[2]);
  if (!baseTown || !suffixNorm) return town;
  const provinceParts = province
    .split('/')
    .map((p) => normalizeText(p))
    .filter(Boolean);
  if (provinceParts.includes(suffixNorm) || suffixNorm === normalizeText(province)) {
    return baseTown;
  }
  return town;
}

function extractTrailingBalancedParens(str) {
  const trimmed = str.trim();
  if (!trimmed.endsWith(')')) return null;
  let depth = 0;
  for (let i = trimmed.length - 1; i >= 0; i -= 1) {
    if (trimmed[i] === ')') depth += 1;
    else if (trimmed[i] === '(') {
      depth -= 1;
      if (depth === 0) {
        const inner = trimmed.slice(i + 1, -1).trim();
        const before = trimmed.slice(0, i).trim();
        return before && inner ? { before, inner } : null;
      }
    }
  }
  return null;
}

export function parseFedaHtml(html) {
  if (typeof html !== 'string') return [];
  const match = html.match(/<script\b[^>]*\bid=["']map-torneos-data["'][^>]*>([\s\S]*?)<\/script>/i);
  if (!match) return [];

  let data;
  try {
    data = JSON.parse(match[1].trim());
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];

  const results = [];
  for (const row of data) {
    if (!row || typeof row !== 'object') continue;
    const title = stripTags(String(row.nombre ?? ''));
    const dateStart = toIsoDate(String(row.fechai_raw ?? row.fechai ?? row.fecha_inicio ?? ''));
    if (!title || !dateStart) continue;

    const rawEnd = toIsoDate(String(row.fechaf ?? row.fecha_fin ?? ''));
    const dateEnd = rawEnd ?? dateStart;

    const idTorneoRaw = String(row.idtorneo ?? '').trim();
    const fideEventId = /^\d+$/.test(idTorneoRaw) ? idTorneoRaw : null;

    const tipoRaw = stripTags(String(row.tipo ?? ''));
    const ritmoRaw = stripTags(String(row.ritmo ?? '')) || null;
    const mappedByTipo = mapTimeControl(tipoRaw);
    const mapped = mappedByTipo.eloType ? mappedByTipo : mapTimeControl(ritmoRaw);

    const rawWeb =
      typeof row.web === 'string' ? decodeHtmlEntities(row.web).trim() : '';
    const web = sanitizeHttpUrl(rawWeb);

    const rawTown = stripTags(String(row.ciudad ?? ''));
    const province = stripTags(String(row.provincia ?? '')) || null;
    const town = cleanFedaTown(rawTown, province);
    const tipoTorneo = stripTags(String(row.tipo_torneo ?? '')) || null;
    const prizes = stripTags(String(row.premios ?? '')) || null;
    const rounds = parseRounds(row.ronda);
    const sourceId = String(row.id ?? row.idtorneo ?? '').trim();

    results.push({
      source: 'feda',
      source_id: sourceId,
      country: 'ES',
      fide_event_id: fideEventId,
      title,
      town,
      province,
      date_start: dateStart,
      date_end: dateEnd,
      tipo_torneo: tipoTorneo,
      edad_min: parseOptionalInt(row.edad_min),
      edad_max: parseOptionalInt(row.edad_max),
      femenino: parseBoolFlag(row.femenino),
      prizes,
      rounds,
      format: ritmoRaw,
      source_url: web,
      elo_rated: Boolean(fideEventId),
      elo_types: mapped.eloType ? [mapped.eloType] : [],
      time_control: mapped.timeControl,
    });
  }
  return results;
}

export function parseFfeListHtml(html) {
  const refs = [];
  const seenRefs = new Set();
  const formState = {};
  const nextPageTargets = [];
  const seenTargets = new Set();

  const targetIndexByKey = new Map();

  if (typeof html !== 'string') {
    return { refs, formState, nextPageTargets };
  }

  for (const m of html.matchAll(/FicheTournoi\.aspx\?(?:[^"'<>\s]*?(?:&amp;|&))?Ref=(\d+)/gi)) {
    const id = m[1];
    if (!seenRefs.has(id)) {
      seenRefs.add(id);
      refs.push(id);
    }
  }

  for (const m of html.matchAll(/<input\b([^>]*?)>/gi)) {
    const attrs = parseAttributes(m[1]);
    if ((attrs.type ?? '').toLowerCase() !== 'hidden') continue;
    if (!attrs.name) continue;
    formState[attrs.name] = attrs.value ?? '';
  }

  const decodedForPostback = html
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&quot;/gi, '"');
  for (const m of decodedForPostback.matchAll(
    /__doPostBack\(\s*(['"])([^'"]+)\1\s*,\s*(['"])([^'"]*)\3\s*\)/gi,
  )) {
    const eventTarget = m[2].trim();
    const eventArgument = m[4].trim();
    if (!eventTarget) continue;

    const isPagerTarget = /pager/i.test(eventTarget);
    const isGridPageArg = /^Page\$.+/i.test(eventArgument);
    const isNumericListPage =
      /(?:grid|gv|dg|list|tournoi)/i.test(eventTarget) && /^\d+$/.test(eventArgument);
    if (!isPagerTarget && !isGridPageArg && !isNumericListPage) continue;

    const exactKey = `${eventTarget}|${eventArgument}`;
    if (seenTargets.has(exactKey)) continue;
    seenTargets.add(exactKey);

    const isHeader = /PagerHeader/i.test(eventTarget);
    const slotTarget = eventTarget.replace(/Pager(?:Header|Footer)/gi, 'PAGER_SLOT').toLowerCase();
    const pageKey = `${slotTarget}|${eventArgument.toLowerCase()}`;

    const entry = { eventTarget, eventArgument };
    if (targetIndexByKey.has(pageKey)) {
      const existingIdx = targetIndexByKey.get(pageKey);
      const existing = nextPageTargets[existingIdx];
      if (isHeader && /PagerFooter/i.test(existing.eventTarget)) {
        nextPageTargets[existingIdx] = entry;
      }
      continue;
    }

    // Prefer PagerHeader over an equivalent PagerFooter entry if both appear.
    targetIndexByKey.set(pageKey, nextPageTargets.length);
    nextPageTargets.push(entry);
  }

  return { refs, formState, nextPageTargets };
}

export function parseFfeDetailHtml(html, ref) {
  if (typeof html !== 'string' || !html.trim()) return null;
  const refStr = String(ref ?? '').trim();
  const pairs = extractLabelValuePairs(html);

  const titlePair = findPair(pairs, [
    (l) => l === 'nom du tournoi' || l === 'titre' || l === 'tournoi' || l === 'nom',
  ]);
  let title = extractAspNetSpanText(html, 'LabelNom') || titlePair?.valueText || '';
  if (!title) {
    for (const tag of ['h1', 'h2']) {
      for (const m of html.matchAll(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'gi'))) {
        const candidate = stripTags(m[1]);
        if (candidate && !GENERIC_FFE_HEADING_RE.test(normalizeText(candidate))) {
          title = candidate;
          break;
        }
      }
      if (title) break;
    }
  }
  if (!title) {
    const titleTag = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
    if (titleTag) {
      title = stripTags(titleTag[1])
        .replace(/\s*[-|–]\s*(?:FFE|F[eé]d[eé]ration\s+Fran[cç]aise.*)$/i, '')
        .trim();
    }
  }
  if (!title) return null;

  // Dates
  let dateStart = null;
  let dateEnd = null;
  const startPair = findPair(pairs, [
    (l) => l === 'date de debut' || l === 'debut',
  ]);
  const endPair = findPair(pairs, [
    (l) => l === 'date de fin' || l === 'fin',
  ]);
  if (startPair) {
    dateStart = extractIsoDatesFromText(startPair.valueText)[0] ?? null;
  }
  if (endPair) {
    dateEnd = extractIsoDatesFromText(endPair.valueText)[0] ?? null;
  }
  if (!dateStart) {
    const labelDates = extractAspNetSpanText(html, 'LabelDates');
    if (labelDates) {
      const found = extractIsoDatesFromText(labelDates);
      if (found.length > 0) {
        dateStart = found[0];
        dateEnd = found.length > 1 ? found[found.length - 1] : found[0];
      }
    }
  }
  if (!dateStart) {
    const datesPair = findPair(pairs, [
      (l) => l === 'dates' || l === 'date' || l.includes('dates'),
    ]);
    if (datesPair) {
      const found = extractIsoDatesFromText(datesPair.valueText);
      if (found.length > 0) {
        dateStart = found[0];
        dateEnd = found.length > 1 ? found[found.length - 1] : found[0];
      }
    }
  }
  if (!dateStart) return null;
  if (!dateEnd) dateEnd = dateStart;

  // Town & département
  let town = '';
  let provinceFromTown = null;
  const labelLieu = extractAspNetSpanText(html, 'LabelLieu');
  const townPair = findPair(pairs, [
    (l) => l === 'ville' || l === 'localite' || l === 'commune',
  ]);
  const rawTownText = townPair?.valueText || '';
  if (rawTownText) {
    const parenMatch = rawTownText.match(/^(.+?)\s*\((\d{2,3}[A-Za-z]?)\)\s*$/);
    const postalMatch = rawTownText.match(/^(\d{5})\s+(.+)$/);
    if (parenMatch) {
      town = parenMatch[1].trim();
      provinceFromTown = parenMatch[2].trim();
    } else if (postalMatch) {
      provinceFromTown = postalMatch[1].slice(0, 2);
      town = postalMatch[2].trim();
    } else {
      town = rawTownText.trim();
    }
  } else if (labelLieu) {
    const dashMatch = labelLieu.match(/^(\d{2,3}[A-Za-z]?)\s*-\s*(.+)$/);
    if (dashMatch) {
      provinceFromTown = dashMatch[1].trim();
      town = dashMatch[2].trim();
    } else {
      town = labelLieu.trim();
    }
  }
  const deptPair = findPair(pairs, [
    (l) => l === 'departement' || l === 'dpt' || l.includes('departement'),
  ]);
  const province = deptPair?.valueText || provinceFromTown || 'FR';

  // FIDE Elo homologation flag
  const fidePair = findPair(pairs, [
    (l) =>
      l.includes('prise en compte elo fide') ||
      l.includes('prise en compte fide') ||
      l === 'elo fide' ||
      l.includes('homologation fide') ||
      l.includes('homologue fide'),
  ]);
  const fideFlagRaw = fidePair?.valueText ?? '';
  const fideFlagNorm = normalizeText(fideFlagRaw);
  const eloRated = Boolean(
    fideFlagNorm &&
      !NON_FIDE_FLAG_VALUES.has(fideFlagNorm) &&
      !NON_FIDE_FLAG_RE.test(fideFlagNorm),
  );

  // Time control / cadence
  const formatPair = findPair(pairs, [
    (l) => l === 'cadence' || l === 'rythme' || l === 'controle de temps' || l.includes('cadence'),
  ]);
  const format = formatPair?.valueText || null;
  const mappedByFormat = mapTimeControl(format);
  const mapped = mappedByFormat.eloType ? mappedByFormat : mapTimeControl(fideFlagRaw);

  // Rounds, venue, fees, organizer
  const roundsPair = findPair(pairs, [
    (l) => l === 'nombre de rondes' || l === 'rondes' || l === 'nb rondes',
  ]);
  const rounds = parseRounds(roundsPair?.valueText);

  const locationPair = findPair(pairs, [
    (l) => l === 'adresse' || l === 'salle' || l === 'lieu',
  ]);
  const location = locationPair?.valueText || null;

  const seniorFeePair = findPair(pairs, [
    (l) => l === 'senior' || l === 'tarif senior' || l === 'inscription senior',
  ]);
  const youthFeePair = findPair(pairs, [
    (l) =>
      l === 'jeunes' ||
      l === 'jeune' ||
      l === 'tarif jeunes' ||
      l === 'tarif jeune' ||
      l === 'inscription jeunes' ||
      l === 'inscription jeune',
  ]);
  let fee = null;
  if (seniorFeePair?.valueText || youthFeePair?.valueText) {
    const feeParts = [];
    if (seniorFeePair?.valueText) feeParts.push(`Senior: ${seniorFeePair.valueText}`);
    if (youthFeePair?.valueText) feeParts.push(`Jeunes: ${youthFeePair.valueText}`);
    fee = feeParts.join(' / ');
  } else {
    const feePair = findPair(pairs, [
      (l) =>
        l === 'inscription' ||
        l === 'droits d inscription' ||
        l === 'tarif' ||
        l === 'tarifs',
    ]);
    fee = feePair?.valueText || null;
  }

  const organizerPair = findPair(pairs, [
    (l) => l === 'organisateur' || l === 'club' || l === 'contact',
  ]);
  const organizer = cleanOrganizer(organizerPair?.valueText);

  // Embedded FIDE event link
  const decodedHtmlForFide = html.replace(/&amp;/gi, '&');
  const fideLinkMatch = decodedHtmlForFide.match(
    /ratings\.fide\.com\/tournament_information\.phtml\?[^"'<>\s]*?\bevent=(\d+)/i,
  );
  const fideEventId = fideLinkMatch ? fideLinkMatch[1] : null;

  // External official website only from explicit site row (excluding FFE & Drive links).
  let externalUrl = null;
  const sitePair = findPair(pairs, [
    (l) => l === 'site web' || l === 'site internet' || l === 'site' || l === 'web' || l === 'url',
  ]);
  if (sitePair) {
    const candidateUrl = sanitizeHttpUrl(extractFirstHref(sitePair.valueRaw));
    if (candidateUrl && !hostMatchesDomain(candidateUrl, 'echecs.asso.fr')) {
      externalUrl = candidateUrl;
    }
  }

  const sourceUrl =
    externalUrl ?? `https://www.echecs.asso.fr/FicheTournoi.aspx?Ref=${encodeURIComponent(refStr)}`;

  const pdfHref = extractAspNetLinkHref(html, 'LinkPdf');
  let basesUrl = null;
  if (pdfHref) {
    try {
      basesUrl = sanitizeHttpUrl(new URL(pdfHref, 'https://www.echecs.asso.fr/').href);
    } catch {
      basesUrl = null;
    }
  }

  return {
    source: 'ffe',
    source_id: refStr,
    country: 'FR',
    fide_event_id: fideEventId,
    title,
    town,
    province,
    date_start: dateStart,
    date_end: dateEnd,
    elo_rated: eloRated,
    elo_types: eloRated && mapped.eloType ? [mapped.eloType] : [],
    time_control: mapped.timeControl,
    format,
    rounds,
    location,
    fee,
    organizer,
    source_url: sourceUrl,
    ...(basesUrl ? { bases_url: basesUrl } : {}),
  };
}

export function parseFideListPayload(rows, fed) {
  const fedKey = String(fed ?? '').trim().toUpperCase();
  if (!Object.hasOwn(FIDE_FED_TO_COUNTRY, fedKey)) return [];

  let list = null;
  if (Array.isArray(rows)) {
    list = rows;
  } else if (rows && typeof rows === 'object') {
    if (Array.isArray(rows.data)) list = rows.data;
    else if (Array.isArray(rows.aaData)) list = rows.aaData;
  }
  if (!list) return [];

  const country = FIDE_FED_TO_COUNTRY[fedKey];
  const results = [];

  for (const row of list) {
    if (!Array.isArray(row) || row.length < 5) continue;
    const rawId = stripTags(String(row[0] ?? ''));
    const idMatch = rawId.match(/^\d+$/);
    if (!idMatch) continue;
    const eventId = idMatch[0];

    const title = stripTags(String(row[1] ?? ''));
    if (!title) continue;

    const town = stripTags(String(row[2] ?? ''));
    const systemRaw = stripTags(String(row[3] ?? '')).toLowerCase();
    const system = systemRaw || null;

    const dateStart = toIsoDate(stripTags(String(row[4] ?? '')));
    if (!dateStart) continue;

    const rawEnd = toIsoDate(stripTags(String(row[5] ?? '')));
    const dateEnd = rawEnd ?? dateStart;

    const province = UK_FED_PROVINCE[fedKey] ?? (town || fedKey);

    results.push({
      source: 'fide',
      source_id: eventId,
      fide_event_id: eventId,
      country,
      title,
      town,
      province,
      system,
      date_start: dateStart,
      date_end: dateEnd,
      source_url: `https://ratings.fide.com/tournament_information.phtml?event=${eventId}`,
      elo_rated: true,
      elo_types: [],
      time_control: null,
    });
  }

  return results;
}

export function parseFideDetailHtml(html) {
  const empty = {
    timeControlRaw: null,
    endDate: null,
    playersCount: null,
    registeredDate: null,
  };
  if (typeof html !== 'string' || !html.trim()) return empty;

  const pairs = extractLabelValuePairs(html);
  const tcPair = findPair(pairs, [(l) => l === 'time control' || l.startsWith('time control')]);
  const endPair = findPair(pairs, [(l) => l === 'end date' || l.startsWith('end date')]);
  const playersPair = findPair(pairs, [
    (l) =>
      l === 'number of players' ||
      l === 'no of players' ||
      l === 'players count' ||
      l === 'players',
  ]);
  const regPair = findPair(pairs, [
    (l) =>
      l === 'date registered' ||
      l === 'registration date' ||
      l === 'registered date' ||
      l === 'registered',
  ]);

  return {
    timeControlRaw: tcPair?.valueText || null,
    endDate: endPair ? toIsoDate(endPair.valueText) : null,
    playersCount: playersPair ? parsePositiveInt(playersPair.valueText) : null,
    registeredDate: regPair ? toIsoDate(regPair.valueText) : null,
  };
}

export function parseFideDetailWithIdentity(html) {
  const base = parseFideDetailHtml(html);
  if (typeof html !== 'string' || !html.trim()) {
    return { ...base, eventCode: null, eventName: null, startDate: null, city: null };
  }
  const pairs = extractLabelValuePairs(html);
  const codePair = findPair(pairs, [(l) => l === 'event code' || l.startsWith('event code')]);
  const namePair = findPair(pairs, [(l) => l === 'tournament name' || l.startsWith('tournament name')]);
  const startPair = findPair(pairs, [(l) => l === 'start date' || l.startsWith('start date')]);
  const cityPair = findPair(pairs, [(l) => l === 'city' || l.startsWith('city')]);
  const rawCode = codePair?.valueText?.trim() ?? '';
  const eventCode = /^\d+$/.test(rawCode) ? rawCode : null;
  return {
    ...base,
    eventCode,
    eventName: namePair?.valueText || null,
    startDate: startPair ? toIsoDate(startPair.valueText) : null,
    city: cityPair?.valueText || null,
  };
}

export function parseInfo64Payload(events) {
  let list = null;
  if (Array.isArray(events)) {
    list = events;
  } else if (events && typeof events === 'object') {
    if (Array.isArray(events.events)) list = events.events;
    else if (Array.isArray(events.data)) list = events.data;
  }
  if (!list) return [];

  const byUrl = new Map();
  for (const ev of list) {
    if (!ev || typeof ev !== 'object') continue;
    let title = stripTags(String(ev.title ?? ev.name ?? ''));
    let city = stripTags(String(ev.city ?? ev.town ?? ev.place ?? ev.location ?? ''));
    const dateStart = toIsoDate(String(ev.start ?? ev.date_start ?? ev.startDate ?? ev.dateStart ?? ''));
    if (!title || !dateStart) continue;

    // Strip leading round prefix emitted by info64.org/events.json (e.g. "R.1 - Torneo (City)").
    title = title.replace(/^(?:R\.?\s*\d+|Ronda\s+\d+|Round\s+\d+)\s*[-–—:]\s*/i, '').trim();

    let rawLocation = city || null;
    if (!city) {
      const balanced = extractTrailingBalancedParens(title);
      if (balanced && balanced.inner.length >= 2 && balanced.inner.length <= 100) {
        rawLocation = balanced.inner;
        city = balanced.inner.replace(/\s*\([^()]*\)\s*$/, '').trim();
        title = balanced.before;
      }
    }

    let fideEventId = null;
    const fideMatch = title.match(/\s*\((\d{6})\)\s*/);
    if (fideMatch) {
      fideEventId = fideMatch[1];
      title = title.replace(/\s*\(\d{6}\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
    }
    if (!title) continue;

    let rawUrl = typeof ev.url === 'string' ? ev.url.trim() : null;
    if (rawUrl && rawUrl.startsWith('/')) {
      rawUrl = `https://info64.org${rawUrl}`;
    }
    let url = sanitizeHttpUrl(rawUrl);
    if (!url && typeof ev.slug === 'string' && ev.slug.trim()) {
      const slug = ev.slug.trim().replace(/^\/+/, '');
      url = sanitizeHttpUrl(`https://info64.org/${slug}`);
    }
    if (!url && ev.id !== undefined && ev.id !== null && String(ev.id).trim()) {
      url = sanitizeHttpUrl(`https://info64.org/${encodeURIComponent(String(ev.id).trim())}`);
    }
    if (!url) continue;

    const existing = byUrl.get(url);
    if (!existing) {
      byUrl.set(url, { title, city, rawLocation, fideEventId, dateStart, url });
    } else if (dateStart < existing.dateStart) {
      existing.dateStart = dateStart;
      if (!existing.city && city) existing.city = city;
      if (!existing.rawLocation && rawLocation) existing.rawLocation = rawLocation;
      if (!existing.fideEventId && fideEventId) existing.fideEventId = fideEventId;
    }
  }
  return Array.from(byUrl.values());
}

function collectJsonLdEvents(node, out) {
  if (!node) return;
  if (Array.isArray(node)) {
    for (const item of node) collectJsonLdEvents(item, out);
    return;
  }
  if (typeof node !== 'object') return;
  if (Array.isArray(node['@graph'])) {
    collectJsonLdEvents(node['@graph'], out);
  }
  const type = node['@type'];
  const types = Array.isArray(type) ? type : typeof type === 'string' ? [type] : [];
  if (types.some((t) => typeof t === 'string' && /Event$/i.test(t))) {
    out.push(node);
  }
}

function extractCityFromJsonLdLocation(location) {
  if (typeof location === 'string') return stripTags(location);
  if (!location || typeof location !== 'object') return '';
  if (location.address && typeof location.address === 'object') {
    if (typeof location.address.addressLocality === 'string' && location.address.addressLocality.trim()) {
      return stripTags(location.address.addressLocality);
    }
  }
  if (typeof location.name === 'string') return stripTags(location.name);
  return '';
}

function extractChessResultsUrlFromJsonLd(ev) {
  const candidates = [];
  if (typeof ev.url === 'string') candidates.push(ev.url);
  if (typeof ev.sameAs === 'string') candidates.push(ev.sameAs);
  else if (Array.isArray(ev.sameAs)) candidates.push(...ev.sameAs);
  if (ev.offers && typeof ev.offers === 'object' && typeof ev.offers.url === 'string') {
    candidates.push(ev.offers.url);
  }
  for (const raw of candidates) {
    const clean = sanitizeHttpUrl(raw);
    if (!clean) continue;
    try {
      const host = new URL(clean).hostname.toLowerCase().replace(/^www\./, '');
      if (host === 'chess-results.com' || /^s\d+\.chess-results\.com$/.test(host)) {
        return clean;
      }
    } catch {
      // ignore invalid URL
    }
  }
  return null;
}

export function parseTorneosDeAjedrezHtml(
  html,
  baseUrl = 'https://torneosdeajedrez.org/torneos/fide/pais-espana/',
) {
  if (typeof html !== 'string' || !html.trim()) return [];
  const results = [];

  // Parse structured monthly landing lists (class="aterrizaje-mes") used on pais-*.
  for (const secMatch of html.matchAll(/<section\b[^>]*class=["'][^"']*aterrizaje-mes[^"']*["'][^>]*>([\s\S]*?)<\/section>/gi)) {
    for (const liMatch of secMatch[1].matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)) {
      const itemHtml = liMatch[1];
      const anchorMatch = itemHtml.match(
        /<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a>/i,
      );
      const timeMatch = itemHtml.match(/<time\b[^>]*\bdatetime\s*=\s*["']([^"']+)["']/i);
      if (!anchorMatch || !timeMatch) continue;
      const title = stripTags(anchorMatch[3]);
      const dateStart = toIsoDate(timeMatch[1]);
      if (!title || !dateStart) continue;

      const rawHref = decodeHtmlEntities(anchorMatch[1] ?? anchorMatch[2] ?? '').trim();
      let url = null;
      try {
        url = sanitizeHttpUrl(new URL(rawHref, baseUrl).href);
      } catch {
        url = null;
      }
      const crMatch = rawHref.match(/-cr-(\d+)\/?$/i);
      const chessResultsUrl = crMatch ? `https://chess-results.com/tnr${crMatch[1]}.aspx` : null;

      // Extract city from the "· <time>...</time> · City, Province, Country · ..." text.
      const textAfterTime = stripTags(itemHtml.slice((timeMatch.index ?? 0) + timeMatch[0].length));
      const segments = textAfterTime
        .split('·')
        .map((s) => s.trim())
        .filter(Boolean);
      const locationSegment = segments.length >= 2 ? segments[1] : '';
      const city = locationSegment.split(',')[0]?.trim() ?? '';

      results.push({ title, city, dateStart, url, chessResultsUrl });
    }
  }
  if (results.length > 0) return results;

  for (const m of html.matchAll(
    /<script\b[^>]*\btype=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
  )) {
    let parsed;
    try {
      parsed = JSON.parse(m[1].trim());
    } catch {
      continue;
    }
    const events = [];
    collectJsonLdEvents(parsed, events);
    for (const ev of events) {
      const title = stripTags(String(ev.name ?? ''));
      const dateStart = toIsoDate(String(ev.startDate ?? ''));
      if (!title || !dateStart) continue;
      const city = extractCityFromJsonLdLocation(ev.location);
      const url = sanitizeHttpUrl(typeof ev.url === 'string' ? ev.url : null);
      const chessResultsUrl = extractChessResultsUrlFromJsonLd(ev);
      results.push({ title, city, dateStart, url, chessResultsUrl });
    }
  }

  if (results.length > 0) return results;

  // Fallback for simple HTML cards/rows when JSON-LD is absent.
  for (const m of html.matchAll(/<(article|tr)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
    const block = m[2];
    const text = stripTags(block);
    const dateStart = extractIsoDatesFromText(text)[0] ?? null;
    if (!dateStart) continue;

    const anchorMatch = block.match(/<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a>/i);
    if (!anchorMatch) continue;
    const title = stripTags(anchorMatch[3]);
    if (!title) continue;

    let url = sanitizeHttpUrl(decodeHtmlEntities(anchorMatch[1] ?? anchorMatch[2] ?? ''));
    let chessResultsUrl = null;
    for (const a of block.matchAll(/<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
      const candidate = sanitizeHttpUrl(decodeHtmlEntities(a[1] ?? a[2] ?? ''));
      if (!candidate) continue;
      try {
        const host = new URL(candidate).hostname.toLowerCase().replace(/^www\./, '');
        if (host === 'chess-results.com' || /^s\d+\.chess-results\.com$/.test(host)) {
          chessResultsUrl = candidate;
          break;
        }
      } catch {
        // ignore invalid URL
      }
    }
    if (!url && chessResultsUrl) url = chessResultsUrl;

    results.push({ title, city: '', dateStart, url, chessResultsUrl });
  }

  return results;
}
