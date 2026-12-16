import { COPY } from './i18n';
import type { Lang, TimeControl, Tournament } from './types';

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const TOKEN_RE =
  /([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})|(https?:\/\/[^\s<>"]+)|(\b(?:www\.[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+|[A-Za-z0-9-]+\.(?:eus|com|org|net|es|gle|info|app))(?:\/[^\s<>"]*)?)/g;

const TRAILING_PUNCT_RE = /[.,;:!?)\]]+$/;

function trimBalancedTrailing(raw: string): { core: string; trailing: string } {
  let core = raw;
  let trailing = '';
  while (core.length > 0) {
    const m = core.match(TRAILING_PUNCT_RE);
    if (!m) break;
    const ch = core[core.length - 1];
    // Preserve closing paren only if balanced inside URL
    if (ch === ')') {
      const opens = (core.match(/\(/g) || []).length;
      const closes = (core.match(/\)/g) || []).length;
      if (closes <= opens) break;
    }
    trailing = ch + trailing;
    core = core.slice(0, -1);
  }
  return { core, trailing };
}

/**
 * Safely escapes HTML and turns URLs, bare domains (e.g. www.deba.eus, fnajedrez.com, qrto.org/KDDqim),
 * and email addresses into clickable links.
 */
export function linkifyToHtml(text: string): string {
  if (!text) return '';
  let out = '';
  let lastIndex = 0;

  for (const match of text.matchAll(TOKEN_RE)) {
    const index = match.index ?? 0;
    const [full, email, fullUrl, bareDomain] = match;

    // Avoid re-matching domains immediately after '@' or '/'
    if (bareDomain && index > 0 && /[@/:]/.test(text[index - 1])) {
      continue;
    }

    out += escapeHtml(text.slice(lastIndex, index));

    if (email) {
      const { core, trailing } = trimBalancedTrailing(email);
      const safe = escapeHtml(core);
      out += `<a class="inline-link" href="mailto:${safe}">${safe}</a>${escapeHtml(trailing)}`;
    } else if (fullUrl) {
      const { core, trailing } = trimBalancedTrailing(fullUrl);
      const safe = escapeHtml(core);
      out += `<a class="inline-link" href="${safe}" target="_blank" rel="noopener">${safe}</a>${escapeHtml(trailing)}`;
    } else if (bareDomain) {
      const { core, trailing } = trimBalancedTrailing(bareDomain);
      const safe = escapeHtml(core);
      out += `<a class="inline-link" href="https://${safe}" target="_blank" rel="noopener">${safe}</a>${escapeHtml(trailing)}`;
    } else {
      out += escapeHtml(full);
    }

    lastIndex = index + full.length;
  }

  out += escapeHtml(text.slice(lastIndex));
  return out;
}

export function localizedSummary(t: Pick<Tournament, 'public_summary' | 'public_summary_eu'>, lang: Lang): string | null {
  if (lang === 'eu') return t.public_summary_eu || t.public_summary || null;
  return t.public_summary || t.public_summary_eu || null;
}

export function localizedRegistration(
  t: Pick<Tournament, 'registration_info' | 'registration_info_eu'>,
  lang: Lang,
): string | null {
  if (lang === 'eu') return t.registration_info_eu || t.registration_info || null;
  return t.registration_info || t.registration_info_eu || null;
}

export function localizedTimeControl(tc: TimeControl | null, lang: Lang): string {
  if (!tc) return '';
  if (lang === 'eu') {
    if (tc === 'classical') return 'Klasikoa';
    if (tc === 'rapid') return 'Azkarra';
    return 'Blitz';
  }
  if (tc === 'classical') return 'Clásico';
  if (tc === 'rapid') return 'Rápidas';
  return 'Blitz';
}

const TIME_CONTROL_PREFIXES: Record<TimeControl, RegExp> = {
  classical: /^(?:cl[aá]sic[oa]?|klasikoa?)\b/i,
  rapid: /^(?:r[aá]pid[oa]s?|azkarr?a?)\b/i,
  blitz: /^(?:blitz|tximista?|rel[aá]mpago)\b/i,
};

/**
 * Formats time control + tournament system without duplicating an already-present
 * leading time-control label (e.g. "Clásico, Clásico, suizo 6 rondas...").
 */
export function formatTournamentSystem(
  timeControl: TimeControl | null,
  format: string | null,
  lang: Lang,
): string {
  const tc = localizedTimeControl(timeControl, lang);
  const fmt = (format || '').trim();
  if (!fmt) return tc || '';
  if (!tc) return fmt;
  if (timeControl && TIME_CONTROL_PREFIXES[timeControl].test(fmt)) {
    return fmt;
  }
  return `${tc}, ${fmt}`;
}

export function formatMonthHeading(ym: string, lang: Lang): string {
  const [y, m] = ym.split('-').map(Number);
  if (!Number.isFinite(y) || !Number.isFinite(m) || m < 1 || m > 12) return ym;
  const monthName = COPY[lang].monthsLong[m - 1];
  if (lang === 'eu') {
    return `${y}ko ${monthName}`;
  }
  return `${monthName} ${y}`;
}

export function localizedCategory(raw: string, lang: Lang): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';

  if (lang === 'es') {
    return trimmed
      .replace(/^Gazteak\s*\/\s*Juvenil$/i, 'Juvenil')
      .replace(/^Gazte\b/i, 'Juvenil')
      .replace(/\burte\b/gi, 'años');
  }

  let out = trimmed;
  const exactEu: Array<[RegExp, string]> = [
    [/^Absoluto$/i, 'Absolutua'],
    [/^Femenino$/i, 'Emakumezkoak'],
    [/^Inclusivo$/i, 'Inklusiboa'],
    [/^Veteranos$/i, 'Beteranoak'],
    [/^Debutantes$/i, 'Hasiberriak'],
    [/^Gazteak\s*\/\s*Juvenil$/i, 'Gazteak'],
    [/^Por equipos$/i, 'Taldeka'],
    [/^Por equipos\s*\((\d+)\s*tableros\)$/i, 'Taldeka ($1 taula)'],
    [/^Equipos\s*\(Circuito de la Amistad FVA\)$/i, 'Taldeka (EXF Adiskidetasun Zirkuitua)'],
    [/^Circuito Escolar FNA$/i, 'NXF Eskolarteko Zirkuitua'],
    [/^Federados Álava$/i, 'Arabako federatuak'],
    [/^Categoría única\s*\(todas las edades\)$/i, 'Maila bakarra (adin guztiak)'],
    [/^Por confirmar\s*\(habitual escolar \+ abierto\)$/i, 'Baieztatzeke (ohi bezala eskolarra + irekia)'],
    [/^ELO Clásico\s*<\s*(\d+)$/i, 'ELO Klasikoa < $1'],
    [/^Grupo\s+([A-Z])$/i, '$1 taldea'],
  ];
  for (const [re, rep] of exactEu) {
    if (re.test(out)) return out.replace(re, rep);
  }

  out = out
    .replace(/\bJuvenil y Cadete\b/gi, 'Jubenila eta Kadetea')
    .replace(/\bInfantil y Cadete\b/gi, 'Infantila eta Kadetea')
    .replace(/\bPrebenjam[ií]n\b/gi, 'Aurrebenjamina')
    .replace(/\bBenjam[ií]n\b/gi, 'Benjamina')
    .replace(/\bAlev[ií]n\b/gi, 'Alebina')
    .replace(/\bInfantil\b/gi, 'Infantila')
    .replace(/\bCadete\b/gi, 'Kadetea')
    .replace(/\bJuvenil\b/gi, 'Jubenila')
    .replace(/\bFemenino\b/gi, 'Emakumezkoak')
    .replace(/\bEscolar\b/gi, 'Eskolarra')
    .replace(/\bEspecial\b/gi, 'Berezia')
    .replace(/\bnacid[oa]s\b/gi, 'jaioak')
    .replace(/\btableros\b/gi, 'taula');
  return out;
}

export function localizedCategories(categories: string[], lang: Lang): string[] {
  return categories.map((c) => localizedCategory(c, lang)).filter(Boolean);
}

export function localizedFee(fee: string | null, lang: Lang): string | null {
  if (!fee) return null;
  if (lang === 'eu') {
    if (/^gratuit[oa]$/i.test(fee.trim())) return 'Doan';
  }
  return fee;
}

export function localizedEloText(
  t: Pick<Tournament, 'elo_rated' | 'elo_detail'>,
  lang: Lang,
): string {
  if (t.elo_rated === true) {
    const det = t.elo_detail || 'FIDE';
    if (lang === 'eu') {
      return det.replace(/\(normas\)/i, '(arauak)');
    }
    return det;
  }
  if (t.elo_rated === false) {
    if (lang === 'eu') {
      if (!t.elo_detail || /^no$/i.test(t.elo_detail.trim())) return 'Ez';
      return t.elo_detail
        .replace(/^No\b/i, 'Ez')
        .replace(/Circuito Escolar FGA/i, 'GXF Eskolarteko Zirkuitua')
        .replace(/Circuito Escolar FNA/i, 'NXF Eskolarteko Zirkuitua')
        .replace(/excepci[oó]n ilegal,\s*sin FIDE/i, 'FIDErik gabe')
        .replace(/l[ií]mite\s*<(\d+)\s*cl[aá]sico/i, '<$1 klasiko muga')
        .replace(/solo ranking inicial por ELO FIDE/i, 'hasierako rankingerako soilik FIDE ELO');
    }
    return t.elo_detail || 'No';
  }
  if (lang === 'eu') {
    if (!t.elo_detail || /^por confirmar$/i.test(t.elo_detail.trim())) return 'Baieztatzeke';
    return t.elo_detail
      .replace(/^Por confirmar\b/i, 'Baieztatzeke')
      .replace(/\bposible\b/i, 'baliteke');
  }
  return t.elo_detail || 'Por confirmar';
}
