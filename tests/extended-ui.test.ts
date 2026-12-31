import { describe, expect, it, vi } from 'vitest';
import { defaultFilterState } from '../src/lib/filter';
import {
  applyMaxKmSelectValue,
  buildNewsletterHref,
  createExtendedLoader,
  getAvailableCountries,
  renderExtendedCardLinks,
  resolveMaxKmSelectValue,
  SHOW_SECONDARY_FIDE_LINK,
} from '../src/lib/extended-ui';
import type { Tournament } from '../src/lib/types';

function makeExtendedTournament(overrides: Partial<Tournament> = {}): Tournament {
  return {
    slug: 'fide-open-paris-2027',
    title: 'Open International de Paris 2027',
    date_start: '2027-07-10',
    date_end: '2027-07-17',
    time_start: null,
    time_end: null,
    reg_open: null,
    reg_deadline: null,
    location: null,
    town: 'Paris',
    province: 'Île-de-France',
    lat: 48.8566,
    lng: 2.3522,
    scope: 'extended',
    country: 'FR',
    fide_event_id: '518035',
    audience: 'open',
    categories_raw: [],
    eligible_categories: ['open'],
    min_birth_year: null,
    max_birth_year: null,
    age_data_complete: true,
    time_control: 'classical',
    format: null,
    elo_rated: true,
    elo_types: ['fide-standard'],
    elo_detail: 'FIDE Standard',
    fee: null,
    capacity: null,
    organizer: null,
    public_summary: null,
    public_summary_eu: null,
    registration_info: null,
    registration_info_eu: null,
    source_url: 'https://open-paris.example.org/2027',
    bases_url: null,
    chess_results_url: null,
    poster_path: null,
    field_stats: null,
    previous_edition: null,
    created: '2026-12-30',
    updated: '2026-12-30',
    ...overrides,
  };
}

describe('resolveMaxKmSelectValue', () => {
  it('maps local and extended states to select values', () => {
    expect(resolveMaxKmSelectValue({ includeExtended: false, maxKm: null })).toBe('');
    expect(resolveMaxKmSelectValue({ includeExtended: true, maxKm: null })).toBe('extended-all');
    expect(resolveMaxKmSelectValue({ includeExtended: true, maxKm: 500 })).toBe('500');
    expect(resolveMaxKmSelectValue({ includeExtended: false, maxKm: 75 })).toBe('75');
  });
});

describe('applyMaxKmSelectValue (Option A)', () => {
  it('enables extended scope for extended distances while preserving eloOnly', () => {
    const baseOff = { ...defaultFilterState(), eloOnly: false, country: 'FR' as const };
    const baseOn = { ...defaultFilterState(), eloOnly: true, country: 'FR' as const };

    expect(applyMaxKmSelectValue(baseOff, '500')).toMatchObject({
      includeExtended: true,
      maxKm: 500,
      eloOnly: false,
      country: 'FR',
    });
    expect(applyMaxKmSelectValue(baseOn, '500')).toMatchObject({
      includeExtended: true,
      maxKm: 500,
      eloOnly: true,
      country: 'FR',
    });

    expect(applyMaxKmSelectValue(baseOff, 'extended-all')).toMatchObject({
      includeExtended: true,
      maxKm: null,
      eloOnly: false,
      country: 'FR',
    });
    expect(applyMaxKmSelectValue(baseOn, 'extended-all')).toMatchObject({
      includeExtended: true,
      maxKm: null,
      eloOnly: true,
      country: 'FR',
    });
  });

  it('resets extended scope and country for local options while preserving eloOnly', () => {
    const extOff = {
      ...defaultFilterState(),
      includeExtended: true,
      country: 'GB' as const,
      maxKm: 500,
      eloOnly: false,
    };
    const extOn = {
      ...extOff,
      eloOnly: true,
    };

    expect(applyMaxKmSelectValue(extOff, '')).toMatchObject({
      includeExtended: false,
      country: null,
      maxKm: null,
      eloOnly: false,
    });
    expect(applyMaxKmSelectValue(extOn, '')).toMatchObject({
      includeExtended: false,
      country: null,
      maxKm: null,
      eloOnly: true,
    });

    expect(applyMaxKmSelectValue(extOff, '75')).toMatchObject({
      includeExtended: false,
      country: null,
      maxKm: 75,
      eloOnly: false,
    });
    expect(applyMaxKmSelectValue(extOn, '75')).toMatchObject({
      includeExtended: false,
      country: null,
      maxKm: 75,
      eloOnly: true,
    });
  });
});

describe('buildNewsletterHref', () => {
  it('strips extended and country, omits km > 120, and preserves local params + lang', () => {
    const extendedState = {
      ...defaultFilterState(),
      originId: 'donostia',
      maxKm: 500,
      includeExtended: true,
      country: 'FR' as const,
      birthYear: 2016,
      eloOnly: true,
    };
    const href = buildNewsletterHref(extendedState, 'es');
    const url = new URL(href, 'https://xake.app');
    expect(url.pathname).toBe('/newsletter');
    expect(url.searchParams.has('extended')).toBe(false);
    expect(url.searchParams.has('country')).toBe(false);
    expect(url.searchParams.has('km')).toBe(false);
    expect(url.searchParams.get('town')).toBe('donostia');
    expect(url.searchParams.get('birthYear')).toBe('2016');
    expect(url.searchParams.get('elo')).toBe('1');
    expect(url.searchParams.get('lang')).toBe('es');
  });

  it('keeps km <= 120 for local distances', () => {
    const localState = {
      ...defaultFilterState(),
      originId: 'bilbao',
      maxKm: 75,
      includeExtended: false,
      country: null,
    };
    const href = buildNewsletterHref(localState, 'eu');
    const url = new URL(href, 'https://xake.app');
    expect(url.searchParams.get('km')).toBe('75');
    expect(url.searchParams.get('town')).toBe('bilbao');
    expect(url.searchParams.has('extended')).toBe(false);
    expect(url.searchParams.has('country')).toBe(false);
  });
});

describe('getAvailableCountries', () => {
  it('returns distinct present countries in canonical order', () => {
    const extended = [
      makeExtendedTournament({ slug: 'a', country: 'GB' }),
      makeExtendedTournament({ slug: 'b', country: 'FR' }),
      makeExtendedTournament({ slug: 'c', country: 'GB' }),
      makeExtendedTournament({ slug: 'd', country: 'ES' }),
      makeExtendedTournament({ slug: 'e', country: 'PT' }),
      makeExtendedTournament({ slug: 'f', country: 'IT' }),
      makeExtendedTournament({ slug: 'g', country: 'AD' }),
      makeExtendedTournament({ slug: 'h', country: 'MC' }),
      makeExtendedTournament({ slug: 'i', country: 'CH' }),
      makeExtendedTournament({ slug: 'j', country: 'LU' }),
      makeExtendedTournament({ slug: 'k', country: 'BE' }),
    ];
    expect(getAvailableCountries(extended)).toEqual([
      'ES',
      'FR',
      'PT',
      'AD',
      'MC',
      'CH',
      'IT',
      'LU',
      'BE',
      'GB',
    ]);
    expect(getAvailableCountries([extended[0], extended[1], extended[2]])).toEqual(['FR', 'GB']);
  });
});

describe('renderExtendedCardLinks', () => {
  it('renders official primary link and omits secondary FIDE link while temporarily disabled', () => {
    expect(SHOW_SECONDARY_FIDE_LINK).toBe(false);
    const links = renderExtendedCardLinks(makeExtendedTournament(), 'eu');
    expect(links).toHaveLength(1);
    expect(links[0]).toContain('href="https://open-paris.example.org/2027"');
    expect(links[0]).toContain('target="_blank"');
    expect(links[0]).toContain('rel="noopener"');
    expect(links[0]).toContain('data-track-link-type="extended_fide"');
    expect(links[0]).toContain('Web ofiziala →');
    expect(links[0]).not.toContain('/t/');
    expect(links.join('')).not.toContain('data-track-link-type="extended_fide_info"');
  });

  it('uses host-aware primary labels and appends secondary Chess-Results link without duplication', () => {
    const info64Links = renderExtendedCardLinks(
      makeExtendedTournament({
        source_url: 'https://info64.org/open-alcorcon-2027',
        chess_results_url: 'https://chess-results.com/tnr123456.aspx',
        fide_event_id: '503457',
      }),
      'eu',
    );
    expect(info64Links).toHaveLength(2);
    expect(info64Links[0]).toContain('info64 →');
    expect(info64Links[1]).toContain('Chess-Results →');
    expect(info64Links[1]).toContain('data-track-link-type="extended_chess_results"');
    expect(info64Links.join('')).not.toContain('data-track-link-type="extended_fide_info"');

    const crPrimary = renderExtendedCardLinks(
      makeExtendedTournament({
        source_url: 'https://s2.chess-results.com/tnr123456.aspx',
        chess_results_url: 'https://chess-results.com/tnr123456.aspx',
        fide_event_id: null,
      }),
      'es',
    );
    expect(crPrimary).toHaveLength(1);
    expect(crPrimary[0]).toContain('Chess-Results →');
    expect(crPrimary[0]).not.toContain('extended_chess_results');

    const ffePrimary = renderExtendedCardLinks(
      makeExtendedTournament({
        source_url: 'https://www.echecs.asso.fr/FicheTournoi.aspx?Ref=73239',
        fide_event_id: null,
      }),
      'eu',
    );
    expect(ffePrimary).toHaveLength(1);
    expect(ffePrimary[0]).toContain('FFE →');
  });

  it('omits duplicate secondary FIDE link when source_url already points to ratings.fide.com', () => {
    const links = renderExtendedCardLinks(
      makeExtendedTournament({
        source_url: 'https://ratings.fide.com/tournament_information.phtml?event=518035',
      }),
      'es',
    );
    expect(links).toHaveLength(1);
    expect(links[0]).toContain('FIDE →');
    expect(links[0]).toContain('data-track-link-type="extended_fide"');
    expect(links[0]).not.toContain('data-track-link-type="extended_fide_info"');
  });

  it('rejects unsafe or malformed URLs and never emits /t/ links', () => {
    const cases: Array<string | null> = [
      'javascript:alert(1)',
      'https://drive.google.com/file/d/abc/view',
      'not-a-url',
      null,
    ];
    for (const source_url of cases) {
      const links = renderExtendedCardLinks(
        makeExtendedTournament({ source_url, fide_event_id: null }),
        'eu',
      );
      expect(links).toEqual([]);
      const joined = links.join('');
      expect(joined).not.toContain('/t/');
      expect(joined).not.toContain('javascript:');
      expect(joined).not.toContain('drive.google.com');
    }
  });

  it('omits secondary FIDE link when fide_event_id is non-numeric', () => {
    const links = renderExtendedCardLinks(
      makeExtendedTournament({ fide_event_id: '518035&x=1' }),
      'eu',
    );
    expect(links).toHaveLength(1);
    expect(links[0]).not.toContain('extended_fide_info');
  });

  it('escapes HTML in href and data-track-* attributes', () => {
    const links = renderExtendedCardLinks(
      makeExtendedTournament({
        slug: 'slug" onclick="evil()',
        town: 'Pau<script>',
        province: 'Pyrénées" & Co',
        source_url: 'https://example.org/open?a=1&b=2',
      }),
      'eu',
    );
    expect(links[0]).toContain('href="https://example.org/open?a=1&amp;b=2"');
    expect(links[0]).toContain('data-track-slug="slug&quot; onclick=&quot;evil()"');
    expect(links[0]).toContain('data-track-town="Pau&lt;script&gt;"');
    expect(links[0]).toContain('data-track-province="Pyrénées&quot; &amp; Co"');
  });
});

describe('createExtendedLoader', () => {
  it('never fetches until load() is called, deduplicates concurrent calls, and caches result', async () => {
    const sample = [makeExtendedTournament()];
    let resolveFetch!: (res: Response) => void;
    const fetchFn = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    ) as unknown as typeof fetch;

    const loader = createExtendedLoader(fetchFn);
    expect(fetchFn).not.toHaveBeenCalled();
    expect(loader.getCached()).toBeNull();
    expect(loader.isLoading()).toBe(false);
    expect(loader.hasError()).toBe(false);

    // Concurrent calls share a single fetch
    const p1 = loader.load();
    const p2 = loader.load();
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(fetchFn).toHaveBeenCalledWith('/tournaments-extended.json');
    expect(loader.isLoading()).toBe(true);

    // Simulate stale-toggle guard: user switched back to local before fetch resolves
    let viewExtended = false;
    let renderedExtended = false;
    p1.then(() => {
      if (viewExtended) renderedExtended = true;
    });

    resolveFetch(
      new Response(JSON.stringify(sample), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toEqual(sample);
    expect(r2).toEqual(sample);
    expect(loader.getCached()).toEqual(sample);
    expect(loader.isLoading()).toBe(false);
    expect(loader.hasError()).toBe(false);
    expect(renderedExtended).toBe(false);

    // Subsequent call uses cache without re-fetching
    const r3 = await loader.load();
    expect(r3).toEqual(sample);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('handles HTTP and non-array errors, leaves cache null, and allows retry to succeed', async () => {
    const sample = [makeExtendedTournament()];
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(new Response('oops', { status: 500 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ not: 'an array' }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(sample), { status: 200 })) as unknown as typeof fetch;

    const loader = createExtendedLoader(fetchFn);

    await expect(loader.load()).rejects.toThrow();
    expect(loader.hasError()).toBe(true);
    expect(loader.getCached()).toBeNull();
    expect(loader.isLoading()).toBe(false);

    await expect(loader.load()).rejects.toThrow();
    expect(loader.hasError()).toBe(true);
    expect(loader.getCached()).toBeNull();
    expect(loader.isLoading()).toBe(false);

    const data = await loader.load();
    expect(data).toEqual(sample);
    expect(loader.hasError()).toBe(false);
    expect(loader.getCached()).toEqual(sample);
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });
});
