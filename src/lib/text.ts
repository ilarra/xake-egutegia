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

export function localizedEloText(
  t: Pick<Tournament, 'elo_rated' | 'elo_detail'>,
  lang: Lang,
): string {
  if (t.elo_rated === true) {
    return t.elo_detail || 'FIDE';
  }
  if (t.elo_rated === false) {
    if (lang === 'eu') {
      if (!t.elo_detail || /^no$/i.test(t.elo_detail.trim())) return 'Ez';
      return t.elo_detail.replace(/^No\b/i, 'Ez');
    }
    return t.elo_detail || 'No';
  }
  if (lang === 'eu') {
    if (!t.elo_detail || /^por confirmar$/i.test(t.elo_detail.trim())) return 'Baieztatzeke';
    return t.elo_detail;
  }
  return t.elo_detail || 'Por confirmar';
}
