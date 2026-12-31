import {
  EXTENDED_COUNTRY_CODES,
  resolveTournamentCountry,
  serializeFilterSearchParams,
} from './filter';
import { COPY } from './i18n';
import { escapeHtml } from './text';
import type { CountryCode, FilterState, Lang, Tournament } from './types';

const FIDE_EVENT_ID_RE = /^\d+$/;

export function sanitizeSafeHttpUrl(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  if (host === 'drive.google.com' || host.endsWith('.drive.google.com')) {
    return null;
  }
  return parsed.href;
}

export function resolveMaxKmSelectValue(
  state: Pick<FilterState, 'includeExtended' | 'maxKm'>,
): string {
  if (state.includeExtended) {
    return state.maxKm !== null ? String(state.maxKm) : 'extended-all';
  }
  return state.maxKm !== null ? String(state.maxKm) : '';
}

export function applyMaxKmSelectValue(state: FilterState, rawValue: string): FilterState {
  if (rawValue === 'extended-all') {
    return {
      ...state,
      includeExtended: true,
      maxKm: null,
    };
  }

  if (rawValue === '') {
    return {
      ...state,
      includeExtended: false,
      country: null,
      maxKm: null,
    };
  }

  const parsed = Number(rawValue);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return {
      ...state,
      includeExtended: false,
      country: null,
      maxKm: null,
    };
  }

  const rounded = Math.round(parsed);
  if (rounded > 120) {
    return {
      ...state,
      includeExtended: true,
      maxKm: rounded,
    };
  }

  return {
    ...state,
    includeExtended: false,
    country: null,
    maxKm: rounded,
  };
}

export function buildNewsletterHref(state: FilterState, lang: Lang): string {
  const localOnlyState: FilterState = {
    ...state,
    includeExtended: false,
    country: null,
    maxKm: state.maxKm !== null && state.maxKm <= 120 ? state.maxKm : null,
  };
  const params = serializeFilterSearchParams(localOnlyState, { lang });
  const qs = params.toString();
  return qs ? `/newsletter?${qs}` : '/newsletter';
}

export function getAvailableCountries(extended: readonly Tournament[]): CountryCode[] {
  const present = new Set<CountryCode>();
  for (const t of extended) {
    present.add(resolveTournamentCountry(t));
  }
  return EXTENDED_COUNTRY_CODES.filter((cc) => present.has(cc));
}

export function renderExtendedCardLinks(
  t: Pick<Tournament, 'slug' | 'town' | 'province' | 'country' | 'source_url' | 'fide_event_id'>,
  lang: Lang,
): string[] {
  const c = COPY[lang];
  const links: string[] = [];
  const safeSourceUrl = sanitizeSafeHttpUrl(t.source_url);
  const trackAttrs = `data-track-slug="${escapeHtml(t.slug)}" data-track-town="${escapeHtml(t.town)}" data-track-province="${escapeHtml(t.province)}"`;

  if (safeSourceUrl) {
    links.push(
      `<a class="fixture-link" href="${escapeHtml(safeSourceUrl)}" target="_blank" rel="noopener" data-track-link-type="extended_fide" ${trackAttrs}>${escapeHtml(c.linkOfficialSite)}</a>`,
    );
  }

  const fideId = typeof t.fide_event_id === 'string' ? t.fide_event_id.trim() : '';
  if (FIDE_EVENT_ID_RE.test(fideId)) {
    let sourceIsRatingsFide = false;
    if (safeSourceUrl) {
      try {
        const fideHost = new URL(safeSourceUrl).hostname.toLowerCase();
        sourceIsRatingsFide = fideHost === 'ratings.fide.com' || fideHost === 'www.ratings.fide.com';
      } catch {
        sourceIsRatingsFide = false;
      }
    }
    if (!sourceIsRatingsFide) {
      const fideUrl = `https://ratings.fide.com/tournament_information.phtml?event=${encodeURIComponent(fideId)}`;
      links.push(
        `<a class="fixture-link" href="${escapeHtml(fideUrl)}" target="_blank" rel="noopener" data-track-link-type="extended_fide_info" ${trackAttrs}>${escapeHtml(c.linkFideInfo)}</a>`,
      );
    }
  }

  return links;
}

export function createExtendedLoader(
  fetchFn?: typeof fetch,
): {
  load: () => Promise<Tournament[]>;
  getCached: () => Tournament[] | null;
  isLoading: () => boolean;
  hasError: () => boolean;
} {
  const doFetch: typeof fetch = fetchFn ?? ((input, init) => globalThis.fetch(input, init));
  let cached: Tournament[] | null = null;
  let inflight: Promise<Tournament[]> | null = null;
  let loading = false;
  let error = false;

  return {
    load(): Promise<Tournament[]> {
      if (cached !== null) return Promise.resolve(cached);
      if (inflight !== null) return inflight;

      loading = true;
      error = false;
      let fetchPromise: Promise<Response>;
      try {
        fetchPromise = doFetch('/tournaments-extended.json');
      } catch (err) {
        loading = false;
        error = true;
        return Promise.reject(err);
      }

      inflight = fetchPromise
        .then(async (res) => {
          if (!res.ok) {
            throw new Error(`Failed to fetch extended tournaments: HTTP ${res.status}`);
          }
          const data: unknown = await res.json();
          if (!Array.isArray(data)) {
            throw new Error('Extended tournaments payload is not an array');
          }
          cached = data as Tournament[];
          error = false;
          return cached;
        })
        .catch((err) => {
          error = true;
          throw err;
        })
        .finally(() => {
          loading = false;
          inflight = null;
        });

      return inflight;
    },
    getCached: () => cached,
    isLoading: () => loading,
    hasError: () => error,
  };
}
