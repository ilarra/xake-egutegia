/**
 * Text normalization, section signature detection, time-control mapping,
 * open-individual filtering, and age eligibility parsing for extended
 * FIDE-rated tournament feeds.
 */

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const VALID_FIDE_ELO_TYPES = new Set(['fide-standard', 'fide-rapid', 'fide-blitz']);
const YOUTH_BUCKETS = [8, 10, 12, 14, 16, 18];

const STOP_WORDS = new Set([
  'de',
  'del',
  'la',
  'el',
  'los',
  'las',
  'le',
  'les',
  'du',
  'des',
  'en',
  'in',
  'of',
  'the',
  'and',
  'et',
  'y',
  'i',
  'o',
  'da',
  'do',
  'das',
  'dos',
  'di',
  'al',
  'au',
  'aux',
  'un',
  'una',
  'une',
  'for',
  'por',
  'con',
  'per',
  'para',
  'sur',
  'sous',
  'van',
  'von',
]);

const OPEN_KEYWORD_RE = /\b(open|abierto|obert|aberto)\b/;

const RESTRICTED_WOMEN_RE =
  /\b(femenino|femenina|feminino|feminina|feminine|feminin|femminile|women|womens|woman|girls|ladies|dames|femmes|donne|mulheres|senhoras)\b/;

const RESTRICTED_SENIOR_RE =
  /\b(senior|seniors|veteran|veterano|veteranos|veterani|veterans|mayores)\b|(?<!\w)\+\s*(50|55|60|65|70|75)\b|\b(50|55|60|65|70|75)\s*\+/;

const RESTRICTED_SCHOOL_UNI_RE =
  /\b(escolar|escolares|scolaire|scolaires|scolastico|scolastici|school|schools|universitario|universitarios|universitaire|universitaires|university|collegial|estudiantes|estudantes)\b/;

const TEAM_OR_LEAGUE_RE =
  /\b(equipos|por equipos|par equipes|equipes|liga|inter[\s-]?clubs?|division|divisional|provincial|regional|zonal|preferente|primera|segunda|tercera|serie\s+[abc]|squadre|4ncl|taca|team|teams|mannschaft|clubes|nationale\s+[1-4]|nationale\s+(?:i|ii|iii|iv)|campeonato\s+por\s+equipos|campionato\b.*\bsquadre|coupe\s+de\s+france|interregions|interprovincial)\b/;

const CLOSED_OR_INTERNAL_RE =
  /\b(interne|social|cerrad[oa]s?|ferme|invitational|invite|invite\s+only|by\s+invitation|norm|gm\s+norm|im\s+norm|wgm\s+norm|wim\s+norm|round[\s-]robin|all[\s-]play[\s-]all|rondas?\s+\d|rounds?\s+\d|rondes?\s+\d|r\d+-\d+\b|rondes\s*$|turnus\b|phase\s+\d|eliminatoria|qualif\w*|clasificatorio|toutes\s+rondes|liga\s+interna|closed)\b/;

const CHAMPIONSHIP_RE =
  /\b(?:campeonato\s+(?:de\s+la\s|de\s|del\s|da\s|do\s|nacional\b|autonomico\b)|championnat\s+(?:d['’]|de\s|du\s|des\s|region\w*\b|departement\w*\b)|campionato\s|kampioenschap\b|national\s+championship\b|championship\b)/;

const NON_SECTION_AFTER_A_RE =
  /^(?:partir|ritmo|rondas?|rondes?|rounds?|turnos?|la|el|lo|los|las|su|un|una|favore?|beneficio|todos|tots|todas|totes|cualquier|qualsevol|squadre|equipos|equipes|coruna|estrada|guarda|pobra|toxa|\d+\s*(?:\+|min|mn|m|'|rondas?|rounds?|rondes?|jugadas?|moves?))\b/;

const PREPOSITION_BEFORE_LETTER = new Set([
  'de',
  'del',
  'la',
  'el',
  'le',
  'en',
  'in',
  'y',
  'o',
  'e',
  'da',
  'do',
  'di',
  'of',
  'to',
  'at',
]);

const TIER_PATTERNS = [
  ['tier:principal', /\bprincipal\b/],
  ['tier:premier', /\bpremiere?\b/],
  ['tier:absoluto', /\babsolut[eo]?\b/],
  ['tier:elite', /\belite\b/],
  ['tier:magistral', /\bmagistral\b/],
  ['tier:masters', /\bmasters?\b/],
  ['tier:challengers', /\bchallengers?\b/],
  ['tier:major', /\bmajor\b/],
  ['tier:minor', /\bminor\b/],
  ['tier:intermediate', /\binter(?:mediate|medio)\b/],
  ['tier:amateur', /\bamateurs?\b/],
  ['tier:accession', /\baccession\b/],
  ['tier:reserve', /\breserv[ae]\b/],
  ['tier:promotion', /\bpromoci(?:on|o)|promotion\b/],
  ['tier:consolation', /\bconsolidacion|consolation\b/],
  ['tier:iniciacion', /\biniciacion|novices?\b/],
];

function foldText(str) {
  if (typeof str !== 'string') return '';
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function isValidIsoDate(val) {
  if (typeof val !== 'string' || !ISO_DATE_RE.test(val)) return false;
  const [y, m, d] = val.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function isLikelyYear(num) {
  return num >= 2020 && num <= 2035;
}

function mapAgeToCategory(age) {
  for (const bucket of YOUTH_BUCKETS) {
    if (age <= bucket) return `sub-${bucket}`;
  }
  return 'sub-18';
}

function parseYouthBound(val) {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  if (!Number.isFinite(num) || num <= 0 || num > 20) return null;
  return Math.trunc(num);
}

export function normalizeText(str) {
  return foldText(str)
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function tokenizeTitle(str) {
  if (typeof str !== 'string') return new Set();
  const prepared = foldText(str)
    .replace(/\b(?:d|l)['’]/g, ' ')
    .replace(/\b(sub|u|s)[\s-]+(\d+)\b/g, '$1$2');
  const norm = prepared.replace(/[^a-z0-9]+/g, ' ').trim();
  if (!norm) return new Set();
  const tokens = new Set();
  for (const part of norm.split(/\s+/)) {
    if (!part || STOP_WORDS.has(part)) continue;
    tokens.add(part);
  }
  return tokens;
}

export function jaccardSimilarity(a, b) {
  const setA = a instanceof Set ? a : new Set(a ?? []);
  const setB = b instanceof Set ? b : new Set(b ?? []);
  if (setA.size === 0 && setB.size === 0) return 0;
  const [small, large] = setA.size <= setB.size ? [setA, setB] : [setB, setA];
  let intersection = 0;
  for (const item of small) {
    if (large.has(item)) intersection += 1;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export function extractSectionSignature(title) {
  if (typeof title !== 'string' || !title.trim()) return null;
  const folded = foldText(title);
  const parts = new Set();

  // Rating bands like 1600-2000 or 1600 - 2000 (avoid year ranges).
  // Blank matched spans so the bare-cap pass below cannot also emit elo:u2000.
  const foldedWithoutRanges = folded.replace(
    /(?<!\d)(\d{3,4})\s*[-–—]\s*(\d{3,4})(?!\d)/g,
    (full, loStr, hiStr) => {
      const lo = Number(loStr);
      const hi = Number(hiStr);
      if (lo >= 800 && hi <= 2900 && lo < hi && !(isLikelyYear(lo) && isLikelyYear(hi))) {
        parts.add(`elo:${lo}-${hi}`);
        return ' '.repeat(full.length);
      }
      return full;
    },
  );

  // Elo caps: U1800, U-2200, Sub-2200, S-1800, Under 1800, Moins de 1800, Menos de 1800, Belo 1800.
  for (const m of folded.matchAll(
    /(?<![a-z0-9])(?:u|sub|s|under|moins\s+de|menos\s+de|belo)[\s-]*(\d{3,4})(?!\d)/g,
  )) {
    const rating = Number(m[1]);
    if (rating >= 800 && rating <= 3000) {
      parts.add(`elo:u${rating}`);
    }
  }

  // Bare rating caps: -1600, <1600, <=2000 (ignore bare -2027 years and matched ranges).
  for (const m of foldedWithoutRanges.matchAll(/(?<!\d)(<=?|<|-\s*)(\d{3,4})(?!\d)/g)) {
    const op = m[1];
    const rating = Number(m[2]);
    if (rating < 800 || rating > 3000) continue;
    if (op.startsWith('-') && isLikelyYear(rating)) continue;
    parts.add(`elo:u${rating}`);
  }

  // Elo floors: +1800, Over 1800, Plus 1800, O1800.
  for (const m of folded.matchAll(/(?<![a-z0-9])(?:\+|over\s+|plus\s+|o)(\d{3,4})(?!\d)/g)) {
    const rating = Number(m[1]);
    if (rating >= 800 && rating <= 3000 && !isLikelyYear(rating)) {
      parts.add(`elo:o${rating}`);
    }
  }

  // Youth age sections (strictly <= 20 so U1800 is never captured here).
  for (const m of folded.matchAll(/(?<![a-z0-9])(?:sub|u|s|under)[\s-]*(\d{1,2})(?!\d)/g)) {
    const age = Number(m[1]);
    if (age >= 6 && age <= 20) {
      parts.add(`age:u${age}`);
    }
  }

  // Explicit group/section labels: Grupo A, Group B, Section C, Tranche B, etc.
  for (const m of folded.matchAll(
    /\b(?:grupo|group|groupe|grup|seccion|section|sezione|seccio|division|div|cat|categoria|classe|clase|bracket|pool|mesa|nivel|level|tramo|tranche)\s+([a-f])\b(?![.'’])/g,
  )) {
    parts.add(`group:${m[1]}`);
  }

  // Group letter after open/abierto/obert/aberto/masters/challengers.
  // Reject contractions (d', l'), dotted initials (C.E., A.D.), Galician "A <city>",
  // spaced counts ("a 7 rondas"), and PT/IT conjunction "e <word>".
  for (const m of folded.matchAll(
    /\b(?:open|abierto|obert|aberto|masters?|challengers?)\s+([a-f])\b(?![.'’])/g,
  )) {
    const letter = m[1];
    const rest = folded.slice((m.index ?? 0) + m[0].length).trim();
    if (letter === 'a' && rest && NON_SECTION_AFTER_A_RE.test(rest)) continue;
    if (letter === 'e' && /^[a-z0-9]/.test(rest) && !/^20\d{2}\b/.test(rest)) continue;
    parts.add(`group:${letter}`);
  }

  // Trailing standalone section letter (e.g. "Open Internacional Benasque A" or "Benasque B (2027)").
  const trailingMatch = folded.match(
    /(?:^|[\s\-–—(\[,/:])([a-f])(?![.'’])(?:\s*(?:[-–—(\[,/:]\s*(?:20\d{2}|fide|open|rapid|blitz|sub|u\d)|20\d{2}|[)\]])*\s*$)/,
  );
  if (trailingMatch && trailingMatch.index !== undefined) {
    const before = folded.slice(0, trailingMatch.index).trim();
    const prevWord = before.split(/\s+/).pop() ?? '';
    if (before && !PREPOSITION_BEFORE_LETTER.has(prevWord)) {
      parts.add(`group:${trailingMatch[1]}`);
    }
  }

  // Named tiers.
  for (const [sig, re] of TIER_PATTERNS) {
    if (re.test(folded)) parts.add(sig);
  }

  // Speed sections.
  if (/\b(blz|blitz|relampago|eclair|lampo)\b/.test(folded)) {
    parts.add('speed:blitz');
  }
  if (/\b(rpd|rapid|rapide|rapidas|rapido|rapidos|activo|semi[\s-]*rapide?|semirapido)\b/.test(folded)) {
    parts.add('speed:rapid');
  }

  if (parts.size === 0) return null;
  return Array.from(parts).sort().join('|');
}

function timeControlResult(kind) {
  if (kind === 'standard') return { eloType: 'fide-standard', timeControl: 'classical' };
  if (kind === 'rapid') return { eloType: 'fide-rapid', timeControl: 'rapid' };
  if (kind === 'blitz') return { eloType: 'fide-blitz', timeControl: 'blitz' };
  return { eloType: null, timeControl: null };
}

function classifyTotalMinutes(totalMin) {
  if (!Number.isFinite(totalMin) || totalMin <= 0) return null;
  if (totalMin >= 60) return 'standard';
  if (totalMin > 10) return 'rapid';
  return 'blitz';
}

export function mapTimeControl(raw) {
  if (typeof raw !== 'string') return timeControlResult(null);
  const folded = foldText(raw)
    .replace(/[’′]/g, "'")
    .replace(/[”″]/g, '"')
    .trim();
  if (!folded) return timeControlResult(null);

  // Strip tiebreak/playoff notes so e.g. "Standard 90+30 (blitz tiebreak)" keeps standard.
  const withoutTiebreak = folded
    .replace(
      /\([^)]*(?:tie[\s-]?break|play[\s-]?off|desempate|departage|spareggio|armageddon)[^)]*\)/g,
      ' ',
    )
    .replace(
      /\b(?:rapid|rapide|blitz|armageddon)\s+(?:tie[\s-]?break\w*|play[\s-]?off\w*|desempate\w*|departage\w*|spareggio\w*)\b/g,
      ' ',
    )
    .replace(/\s+/g, ' ')
    .trim();
  const target = withoutTiebreak || folded;

  // Explicit standard keywords always win.
  if (/\b(std|standard|estandar|classical|clasico|clasica|lent|lente|long|longue|tradicional)\b/.test(target)) {
    return timeControlResult('standard');
  }

  // Detect numeric controls before rapid/blitz keywords so e.g. "90+30" or multi-phase prose
  // classifies as standard even if rapid/blitz appears in a trailing note.
  let numericKind = null;

  // Multi-phase slash controls such as "90/40 + 30" or "40/90 + 30".
  const slashMatch = target.match(/\b(\d+)\s*(?:min|mn|m|')?\s*\/\s*(\d+)\s*(?:min|mn|m|')?/);
  if (slashMatch) {
    const a = Number(slashMatch[1]);
    const b = Number(slashMatch[2]);
    if (a >= 60 || b >= 60) {
      numericKind = 'standard';
    }
  }

  // Multi-phase prose controls such as "40 moves in 90 min, then 15 min + 30 sec".
  if (numericKind === null) {
    const proseMatch = target.match(
      /\b\d+\s*(?:moves?|jugadas?|coups?|mosse|lances)\s+(?:in|en|pour)\s+(\d+)\s*(hours?|hrs?|heures?|horas?|h(?![a-z])|minutes?|minutos?|mins?|mn|m|')/,
    );
    if (proseMatch) {
      const val = Number(proseMatch[1]);
      const unit = proseMatch[2];
      const baseMin = unit.startsWith('h') ? val * 60 : val;
      if (baseMin >= 60) {
        numericKind = 'standard';
      }
    }
  }

  // Hour-based base time such as "1 hour 15 min + 5 sec", "1h30 + 30s", or "1h + 30".
  if (numericKind === null) {
    const hourMatch = target.match(
      /\b(\d+)\s*(?:hours?|hrs?|heures?|horas?|h(?![a-z]))\s*(?:(\d{1,2})\s*(?:minutes?|minutos?|mins?|mn|m|')?)?\s*(?:\+\s*(\d+)\s*(?:"|s|sec|seg|segundos?|seconds?)?)?/,
    );
    if (hourMatch) {
      const baseMin = Number(hourMatch[1]) * 60 + Number(hourMatch[2] ?? 0);
      const incSec = Number(hourMatch[3] ?? 0);
      numericKind = classifyTotalMinutes(baseMin + incSec);
    }
  }

  // Standard "base+inc" notation such as "90'+30\"", "60' + [30\"]", "15+10", "3+2", "30+30".
  if (numericKind === null) {
    const plusMatch = target.match(
      /\b(\d+)\s*(?:'|min|mn|m|minutos?|minutes?)?\s*\+\s*\[?\s*(\d+)\s*(?:"|s|sec|seg|segundos?|seconds?)?\s*\]?/,
    );
    if (plusMatch) {
      const baseMin = Number(plusMatch[1]);
      const incSec = Number(plusMatch[2]);
      // FIDE 60-move total time: baseMin + 60 * (incSec / 60) === baseMin + incSec.
      numericKind = classifyTotalMinutes(baseMin + incSec);
    }
  }

  // Single duration with explicit minute unit such as "60 min" or "90'".
  if (numericKind === null) {
    const minMatch = target.match(/\b(\d+)\s*(?:'|min|mn|m|minutos?|minutes?)\b/);
    if (minMatch) {
      numericKind = classifyTotalMinutes(Number(minMatch[1]));
    }
  }

  if (numericKind === 'standard') {
    return timeControlResult('standard');
  }
  if (/\b(blz|blitz|relampago|eclair|lampo)\b/.test(target)) {
    return timeControlResult('blitz');
  }
  if (/\b(rpd|rapid|rapide|rapidas|rapido|rapidos|activo|semi[\s-]*rapide?|semirapido|semirapidas|quick)\b/.test(target)) {
    return timeControlResult('rapid');
  }

  return timeControlResult(numericKind);
}

export function classifyExtendedCandidate(candidate, opts = {}) {
  const { todayISO, maxDateISO } = opts;

  if (!candidate || typeof candidate !== 'object') {
    return { keep: false, reason: 'bad_date' };
  }

  const dateStart = candidate.date_start;
  const dateEnd = candidate.date_end ?? candidate.date_start;
  if (!isValidIsoDate(dateStart) || !isValidIsoDate(dateEnd) || dateEnd < dateStart) {
    return { keep: false, reason: 'bad_date' };
  }
  if (todayISO && dateEnd < todayISO) {
    return { keep: false, reason: 'past' };
  }
  if (maxDateISO && dateStart > maxDateISO) {
    return { keep: false, reason: 'beyond_window' };
  }

  const hasValidFideTypes =
    candidate.elo_rated === true &&
    Array.isArray(candidate.elo_types) &&
    candidate.elo_types.length > 0 &&
    candidate.elo_types.every((t) => VALID_FIDE_ELO_TYPES.has(t));
  if (!hasValidFideTypes) {
    return { keep: false, reason: 'not_fide_rated' };
  }

  if (
    candidate.source === 'feda' &&
    candidate.tipo_torneo !== null &&
    candidate.tipo_torneo !== undefined &&
    String(candidate.tipo_torneo).trim() !== '' &&
    !/^open$/i.test(String(candidate.tipo_torneo).trim())
  ) {
    return { keep: false, reason: 'feda_not_open' };
  }

  const folded = foldText(candidate.title);

  // Hard drops apply even when the title contains "Open".
  if (candidate.femenino === true || RESTRICTED_WOMEN_RE.test(folded)) {
    return { keep: false, reason: 'restricted_women' };
  }

  const edadMinNum =
    candidate.edad_min !== null && candidate.edad_min !== undefined && candidate.edad_min !== ''
      ? Number(candidate.edad_min)
      : NaN;
  if ((Number.isFinite(edadMinNum) && edadMinNum >= 50) || RESTRICTED_SENIOR_RE.test(folded)) {
    return { keep: false, reason: 'restricted_senior' };
  }

  if (RESTRICTED_SCHOOL_UNI_RE.test(folded)) {
    return { keep: false, reason: 'restricted_school_uni' };
  }

  if (TEAM_OR_LEAGUE_RE.test(folded)) {
    return { keep: false, reason: 'team_or_league' };
  }

  if (CLOSED_OR_INTERNAL_RE.test(folded)) {
    return { keep: false, reason: 'closed_or_internal' };
  }

  const system = typeof candidate.system === 'string' ? candidate.system.trim().toLowerCase() : '';
  if ((system === 'r' || system === 'k') && !OPEN_KEYWORD_RE.test(folded)) {
    return { keep: false, reason: 'non_swiss_system' };
  }

  if (CHAMPIONSHIP_RE.test(folded) && !OPEN_KEYWORD_RE.test(folded)) {
    return { keep: false, reason: 'closed_championship' };
  }

  return { keep: true };
}

/**
 * @param {{ title?: string, edadMin?: number | null, edadMax?: number | null, dateStart?: string }} [input]
 */
export function extractAgeEligibility({ title = '', edadMin = null, edadMax = null, dateStart = '' } = {}) {
  const tourneyYear = isValidIsoDate(dateStart) ? Number(dateStart.slice(0, 4)) : null;

  const parsedMin = parseYouthBound(edadMin);
  const parsedMax = parseYouthBound(edadMax);

  const tokenAges = [];
  const categoriesRaw = [];
  if (typeof title === 'string') {
    for (const m of title.matchAll(/(?<![A-Za-z0-9])((?:sub|Sub|SUB|u|U|s|S)[\s-]*(\d{1,2}))(?![0-9])/g)) {
      const age = Number(m[2]);
      if (age >= 6 && age <= 20) {
        tokenAges.push(age);
        const label = m[1].trim();
        if (!categoriesRaw.includes(label)) categoriesRaw.push(label);
      }
    }
  }

  const effectiveMaxAge = parsedMax ?? (tokenAges.length > 0 ? Math.max(...tokenAges) : null);
  const effectiveMinAge = parsedMin;

  if (effectiveMaxAge === null && effectiveMinAge === null) {
    return {
      audience: 'open',
      eligible_categories: ['open'],
      categories_raw: [],
      min_birth_year: null,
      max_birth_year: null,
      age_data_complete: true,
    };
  }

  const minBirthYear = tourneyYear !== null && effectiveMaxAge !== null ? tourneyYear - effectiveMaxAge : null;
  const maxBirthYear = tourneyYear !== null && effectiveMinAge !== null ? tourneyYear - effectiveMinAge : null;

  if (effectiveMaxAge === null) {
    return {
      audience: 'open',
      eligible_categories: ['open'],
      categories_raw: categoriesRaw,
      min_birth_year: null,
      max_birth_year: maxBirthYear,
      age_data_complete: true,
    };
  }

  const catSet = new Set();
  if (parsedMax !== null) {
    catSet.add(mapAgeToCategory(parsedMax));
    if (categoriesRaw.length === 0) {
      categoriesRaw.push(`Sub-${parsedMax}`);
    }
  } else {
    for (const age of tokenAges) {
      catSet.add(mapAgeToCategory(age));
    }
  }

  const order = new Map([...YOUTH_BUCKETS.map((b, i) => [`sub-${b}`, i])]);
  const eligibleCategories = Array.from(catSet).sort((a, b) => (order.get(a) ?? 99) - (order.get(b) ?? 99));

  return {
    audience: 'youth',
    eligible_categories: eligibleCategories,
    categories_raw: categoriesRaw,
    min_birth_year: minBirthYear,
    max_birth_year: maxBirthYear,
    age_data_complete: true,
  };
}
