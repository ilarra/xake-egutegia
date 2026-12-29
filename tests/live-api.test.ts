import { afterEach, describe, expect, it, vi } from 'vitest';
import { handleLiveApi, type LiveApiDeps } from '../src/lib/live/handlers';
import type { WebPushSender } from '../src/lib/live/push';
import {
  getLiveState,
  listActiveWatchesForTarget,
  persistLiveSnapshot,
  upsertLiveWatch,
  upsertPushSubscription,
} from '../src/lib/live/store';
import type { LiveContestSnapshot } from '../src/lib/live/types';
import { openSqliteDatabase, type SqliteDbHandle } from '../src/lib/newsletter/sqlite-db';
import type { Tournament } from '../src/lib/types';

function makeTournament(overrides: Partial<Tournament> = {}): Tournament {
  return {
    slug: '2026-12-28-donosti-sub18',
    title: 'I Donostiako Gazte Sub-18',
    date_start: '2026-12-28',
    date_end: '2026-12-30',
    time_start: '10:00',
    time_end: '18:00',
    reg_open: null,
    reg_deadline: null,
    location: 'Donostia',
    town: 'Donostia',
    province: 'Gipuzkoa',
    lat: 43.3183,
    lng: -1.9812,
    audience: 'youth',
    categories_raw: ['Sub-18'],
    eligible_categories: ['sub-18'],
    min_birth_year: 2008,
    max_birth_year: null,
    age_data_complete: true,
    time_control: 'classical',
    format: 'Swiss',
    elo_rated: true,
    elo_types: ['fide-standard'],
    elo_detail: null,
    fee: null,
    capacity: null,
    organizer: null,
    public_summary: null,
    public_summary_eu: null,
    registration_info: null,
    registration_info_eu: null,
    source_url: 'https://info64.org/i-donostiako-gazte',
    bases_url: null,
    chess_results_url: null,
    poster_path: null,
    field_stats: null,
    previous_edition: null,
    created: '2026-12-01',
    updated: '2026-12-01',
    ...overrides,
  };
}

function makeInfo64BaseHtml(roundCount: number): string {
  const links = Array.from(
    { length: roundCount },
    (_, i) => `<a href="/i-donostiako-gazte/${i + 1}">R${i + 1}</a>`,
  ).join(' ');
  return `<html><body><div>${links}</div>
    <table id="ranking-table">
      <thead><tr><th>Rank</th><th>Name</th><th>FIDE</th><th>Origin</th></tr></thead>
      <tbody>
        <tr><td>1</td><td>Odriozola Coscolin, Dani</td><td>2100</td><td>Gros</td></tr>
        <tr><td>2</td><td>Rodriguez Alvarez, Hugo</td><td>2050</td><td>Donostia</td></tr>
      </tbody>
    </table>
  </body></html>`;
}

function makeInfo64RoundHtml(
  rows: Array<{ board: number; w: string; wPts: string; res: string; b: string; bPts: string }>,
): string {
  const trs = rows
    .map(
      (r) =>
        `<tr><td>${r.board}</td><td>${r.w}</td><td>${r.wPts}</td><td>${r.res}</td><td>${r.b}</td><td>${r.bPts}</td></tr>`,
    )
    .join('\n');
  return `<html><body>
    <table id="pairing-table">
      <thead><tr><th>Bd</th><th>White</th><th>Pts</th><th>Res</th><th>Black</th><th>Pts</th></tr></thead>
      <tbody>${trs}</tbody>
    </table>
  </body></html>`;
}

function makeInfo64StandingsHtml(): string {
  return `<html><body>
    <table id="standings-table">
      <thead><tr><th>Pos</th><th>Name</th><th>Pts</th><th>BH/C1</th><th>FIDE</th><th>Origin</th></tr></thead>
      <tbody>
        <tr><td>1</td><td>Odriozola Coscolin, Dani</td><td>3.0</td><td>6.0</td><td>2100</td><td>Gros</td></tr>
        <tr><td>2</td><td>Rodriguez Alvarez, Hugo</td><td>2.0</td><td>5.0</td><td>2050</td><td>Donostia</td></tr>
      </tbody>
    </table>
  </body></html>`;
}

function makeSnapshot(overrides: Partial<LiveContestSnapshot> = {}): LiveContestSnapshot {
  return {
    provider: 'info64',
    sourceUrl: 'https://info64.org/i-donostiako-gazte',
    fetchedAt: '2026-12-29T12:00:00.000Z',
    totalRounds: 4,
    currentRound: 3,
    currentRoundComplete: false,
    isFinal: false,
    pairings: [
      {
        board: 1,
        whiteName: 'Odriozola Coscolin, Dani',
        whiteKey: 'odriozola coscolin dani',
        whitePoints: '2.0',
        whiteElo: 2100,
        blackName: 'Rodriguez Alvarez, Hugo',
        blackKey: 'rodriguez alvarez hugo',
        blackPoints: '2.0',
        blackElo: 2050,
        result: null,
        isBye: false,
      },
    ],
    previousRound: 2,
    previousResults: [],
    standings: [],
    players: [
      { playerKey: 'odriozola coscolin dani', name: 'Odriozola Coscolin, Dani', elo: 2100 },
      { playerKey: 'rodriguez alvarez hugo', name: 'Rodriguez Alvarez, Hugo', elo: 2050 },
    ],
    ...overrides,
  };
}

function makePushSender(): WebPushSender {
  return {
    send: vi.fn(async () => ({ ok: true, statusCode: 201 })),
  };
}

describe('handleLiveApi', () => {
  const handles: SqliteDbHandle[] = [];

  afterEach(() => {
    while (handles.length > 0) {
      handles.pop()!.close();
    }
  });

  function setup(overrides: Partial<LiveApiDeps> = {}) {
    const handle = openSqliteDatabase(':memory:');
    handles.push(handle);
    const deps: LiveApiDeps = {
      db: handle.db,
      tournaments: [makeTournament()],
      vapidPublicKey: 'BPx-test-public-key',
      pushSender: makePushSender(),
      now: () => new Date('2026-12-29T12:00:00.000Z'),
      random: () => 0.5,
      adminSecret: 'secret-token',
      scheduleFanOut: vi.fn(),
      ...overrides,
    };
    return deps;
  }

  it('returns null for unrelated paths', async () => {
    const deps = setup();
    const res = await handleLiveApi(new Request('https://xake.app/api/other'), deps);
    expect(res).toBeNull();
  });

  it('returns push config with no-store and noindex headers on GET /api/live/config', async () => {
    const deps = setup();
    const res = await handleLiveApi(new Request('https://xake.app/api/live/config'), deps);
    expect(res).not.toBeNull();
    expect(res!.status).toBe(200);
    expect(res!.headers.get('cache-control')).toBe('no-store');
    expect(res!.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(await res!.json()).toEqual({
      pushEnabled: true,
      vapidPublicKey: 'BPx-test-public-key',
    });

    const disabledDeps = setup({ vapidPublicKey: null, pushSender: null });
    const res2 = await handleLiveApi(new Request('https://xake.app/api/live/config'), disabledDeps);
    expect(await res2!.json()).toEqual({
      pushEnabled: false,
      vapidPublicKey: null,
    });
  });

  it('coalesces concurrent uncached GET fetches into a single upstream fetch per (slug, sectionKey)', async () => {
    let baseCalls = 0;
    let releaseBase!: () => void;
    const baseGate = new Promise<void>((resolve) => {
      releaseBase = resolve;
    });

    const fetchHtml = vi.fn(async (url: string) => {
      if (url === 'https://info64.org/i-donostiako-gazte') {
        baseCalls += 1;
        await baseGate;
        return makeInfo64BaseHtml(4);
      }
      if (url.endsWith('/3')) {
        return makeInfo64RoundHtml([
          { board: 1, w: 'Odriozola Coscolin, Dani', wPts: '2.0', res: '-', b: 'Rodriguez Alvarez, Hugo', bPts: '2.0' },
        ]);
      }
      if (url.endsWith('/2')) {
        return makeInfo64RoundHtml([
          { board: 1, w: 'Odriozola Coscolin, Dani', wPts: '1.0', res: '1 - 0', b: 'Rodriguez Alvarez, Hugo', bPts: '1.0' },
        ]);
      }
      if (url.endsWith('/standings')) {
        return makeInfo64StandingsHtml();
      }
      return makeInfo64RoundHtml([]);
    });

    const deps = setup({ fetchHtml });
    const p1 = handleLiveApi(
      new Request('https://xake.app/api/live/tournaments/2026-12-28-donosti-sub18?refresh=1'),
      deps,
    );
    const p2 = handleLiveApi(
      new Request('https://xake.app/api/live/tournaments/2026-12-28-donosti-sub18?refresh=1'),
      deps,
    );
    // Yield so both requests enter the handler before releasing the upstream gate.
    await new Promise((r) => setTimeout(r, 15));
    releaseBase();

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(baseCalls).toBe(1);
    expect(r1!.status).toBe(200);
    expect(r2!.status).toBe(200);
    expect(r1!.headers.get('cache-control')).toBe('no-store');
    expect(r1!.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    const j1 = await r1!.json();
    const j2 = await r2!.json();
    expect(j1.eligible).toBe(true);
    expect(j1.trackingOpen).toBe(true);
    expect(j1.sectionKey).toBe('main');
    expect(j1.provider).toBe('info64');
    expect(j1.snapshot.currentRound).toBe(3);
    expect(j2.snapshot.currentRound).toBe(3);
    expect(j1.stale).toBe(false);
    expect(j1.error).toBeNull();
  });

  it('enforces the 2-min refresh cooldown and triggers scheduleFanOut when ?refresh=1 advances from R3 to R4 with active watches', async () => {
    let nowMs = Date.parse('2026-12-29T12:00:00.000Z');
    const fetchHtml = vi.fn(async (url: string) => {
      if (url === 'https://info64.org/i-donostiako-gazte') {
        return makeInfo64BaseHtml(4);
      }
      if (url.endsWith('/4')) {
        return makeInfo64RoundHtml([
          { board: 1, w: 'Odriozola Coscolin, Dani', wPts: '3.0', res: '-', b: 'Rodriguez Alvarez, Hugo', bPts: '2.0' },
        ]);
      }
      if (url.endsWith('/3')) {
        return makeInfo64RoundHtml([
          { board: 1, w: 'Odriozola Coscolin, Dani', wPts: '2.0', res: '1 - 0', b: 'Rodriguez Alvarez, Hugo', bPts: '2.0' },
        ]);
      }
      if (url.endsWith('/standings')) {
        return makeInfo64StandingsHtml();
      }
      return makeInfo64RoundHtml([]);
    });

    const scheduleFanOut = vi.fn();
    const deps = setup({ now: () => new Date(nowMs), fetchHtml, scheduleFanOut });

    await persistLiveSnapshot(deps.db, {
      slug: '2026-12-28-donosti-sub18',
      sectionKey: 'main',
      provider: 'info64',
      sourceUrl: 'https://info64.org/i-donostiako-gazte',
      snapshot: makeSnapshot({ currentRound: 3 }),
      declaredTotalRounds: 4,
      dateEnd: '2026-12-30',
      nowIso: '2026-12-29T11:59:00.000Z',
      todayISO: '2026-12-29',
      nextCheckAt: '2026-12-29T12:08:00.000Z',
    });

    const sub = await upsertPushSubscription(deps.db, {
      endpoint: 'https://push.example.com/existing',
      p256dh: 'p256dh_existing_key',
      auth: 'auth_existing_key',
      lang: 'eu',
      userAgent: 'TestBrowser',
      nowIso: '2026-12-29T11:59:00.000Z',
    });
    await upsertLiveWatch(deps.db, {
      subscriptionId: sub.id,
      slug: '2026-12-28-donosti-sub18',
      sectionKey: 'main',
      pinnedPlayerKey: null,
      pinnedPlayerName: null,
      manageToken: 'a'.repeat(64),
      needsBaseline: false,
      lastNotifiedEventKey: 'round_pairings:3',
      nowIso: '2026-12-29T11:59:00.000Z',
    });

    // Only 60s elapsed -> cooldown prevents upstream fetch
    const cooledRes = await handleLiveApi(
      new Request('https://xake.app/api/live/tournaments/2026-12-28-donosti-sub18?refresh=1'),
      deps,
    );
    const cooledJson = await cooledRes!.json();
    expect(cooledJson.snapshot.currentRound).toBe(3);
    expect(fetchHtml).not.toHaveBeenCalled();
    expect(scheduleFanOut).not.toHaveBeenCalled();

    // Advance past 2-minute cooldown -> fetches R4, updates latest_event_key, calls scheduleFanOut
    nowMs = Date.parse('2026-12-29T12:01:05.000Z');
    const freshRes = await handleLiveApi(
      new Request('https://xake.app/api/live/tournaments/2026-12-28-donosti-sub18?refresh=1'),
      deps,
    );
    const freshJson = await freshRes!.json();
    expect(freshJson.snapshot.currentRound).toBe(4);
    expect(fetchHtml).toHaveBeenCalled();
    expect(scheduleFanOut).toHaveBeenCalledTimes(1);
    expect(scheduleFanOut).toHaveBeenCalledWith('2026-12-28-donosti-sub18', 'main');

    const state = await getLiveState(deps.db, '2026-12-28-donosti-sub18', 'main');
    expect(state?.latest_event_key).toBe('round_pairings:4');
    expect(state?.last_fanned_out_event_key).toBeNull();
  });

  it('validates subscribe payloads, rejects closed contests with 409, and seeds baseline without stale push', async () => {
    const scheduleFanOut = vi.fn();
    const deps = setup({
      tournaments: [
        makeTournament(),
        makeTournament({
          slug: '2026-12-20-ended',
          date_start: '2026-12-18',
          date_end: '2026-12-20',
        }),
        makeTournament({
          slug: '2026-12-29-finalized',
          date_start: '2026-12-28',
          date_end: '2026-12-29',
        }),
      ],
      scheduleFanOut,
    });

    // Reject non-HTTPS endpoint
    const badEndpoint = await handleLiveApi(
      new Request('https://xake.app/api/live/push/subscribe', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          endpoint: 'http://insecure.example.com/sub',
          keys: { p256dh: 'p256dh_key', auth: 'auth_key' },
          slug: '2026-12-28-donosti-sub18',
          sectionKey: 'main',
          lang: 'eu',
        }),
      }),
      deps,
    );
    expect(badEndpoint!.status).toBe(400);

    // Reject empty keys
    const badKeys = await handleLiveApi(
      new Request('https://xake.app/api/live/push/subscribe', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          endpoint: 'https://push.example.com/sub/1',
          keys: { p256dh: '', auth: 'auth_key' },
          slug: '2026-12-28-donosti-sub18',
          sectionKey: 'main',
          lang: 'eu',
        }),
      }),
      deps,
    );
    expect(badKeys!.status).toBe(400);

    // Reject past date_end + 1d with 409
    const pastClosed = await handleLiveApi(
      new Request('https://xake.app/api/live/push/subscribe', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          endpoint: 'https://push.example.com/sub/1',
          keys: { p256dh: 'p256dh_key', auth: 'auth_key' },
          slug: '2026-12-20-ended',
          sectionKey: 'main',
          lang: 'eu',
        }),
      }),
      deps,
    );
    expect(pastClosed!.status).toBe(409);

    // Reject final_detected_at !== null with 409
    await persistLiveSnapshot(deps.db, {
      slug: '2026-12-29-finalized',
      sectionKey: 'main',
      provider: 'info64',
      sourceUrl: 'https://info64.org/i-donostiako-gazte',
      snapshot: makeSnapshot({ isFinal: true, currentRound: 4 }),
      declaredTotalRounds: 4,
      dateEnd: '2026-12-29',
      nowIso: '2026-12-29T11:00:00.000Z',
      todayISO: '2026-12-29',
    });
    const finalClosed = await handleLiveApi(
      new Request('https://xake.app/api/live/push/subscribe', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          endpoint: 'https://push.example.com/sub/1',
          keys: { p256dh: 'p256dh_key', auth: 'auth_key' },
          slug: '2026-12-29-finalized',
          sectionKey: 'main',
          lang: 'eu',
        }),
      }),
      deps,
    );
    expect(finalClosed!.status).toBe(409);

    // Open contest with cached R3 -> seeds last_notified_event_key = 'round_pairings:3', needs_baseline = 0, no fanOut
    await persistLiveSnapshot(deps.db, {
      slug: '2026-12-28-donosti-sub18',
      sectionKey: 'main',
      provider: 'info64',
      sourceUrl: 'https://info64.org/i-donostiako-gazte',
      snapshot: makeSnapshot({ currentRound: 3 }),
      declaredTotalRounds: 4,
      dateEnd: '2026-12-30',
      nowIso: '2026-12-29T11:55:00.000Z',
      todayISO: '2026-12-29',
    });

    const okRes = await handleLiveApi(
      new Request('https://xake.app/api/live/push/subscribe', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'user-agent': 'UnitTestAgent/1.0',
        },
        body: JSON.stringify({
          endpoint: 'https://push.example.com/sub/new',
          keys: { p256dh: 'p256dh_new_key', auth: 'auth_new_key' },
          slug: '2026-12-28-donosti-sub18',
          sectionKey: 'main',
          lang: 'es',
          pinnedPlayerName: 'Larrañaga Urcelay, Julen',
        }),
      }),
      deps,
    );
    expect(okRes!.status).toBe(200);
    const okJson = await okRes!.json();
    expect(okJson).toMatchObject({
      ok: true,
      active: true,
      pinnedPlayerKey: 'larranaga urcelay julen',
      pinnedPlayerName: 'Larrañaga Urcelay, Julen',
    });
    expect(typeof okJson.manageToken).toBe('string');
    expect(okJson.manageToken.length).toBeGreaterThanOrEqual(32);
    expect(scheduleFanOut).not.toHaveBeenCalled();

    const watches = await listActiveWatchesForTarget(deps.db, '2026-12-28-donosti-sub18', 'main');
    expect(watches).toHaveLength(1);
    expect(watches[0].needs_baseline).toBe(0);
    expect(watches[0].last_notified_event_key).toBe('round_pairings:3');

    const storedSub = await deps.db
      .prepare('SELECT user_agent FROM push_subscriptions WHERE endpoint = ?')
      .bind('https://push.example.com/sub/new')
      .first<{ user_agent: string | null }>();
    expect(storedSub?.user_agent).toBe('UnitTestAgent/1.0');
  });

  it('saves watch with needs_baseline = 1 when initial uncached upstream fetch fails, and rejects with 409 if cold fetch discovers final standings', async () => {
    const failingDeps = setup({
      fetchHtml: vi.fn(async () => {
        throw new Error('Upstream 503');
      }),
    });
    const resFail = await handleLiveApi(
      new Request('https://xake.app/api/live/push/subscribe', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          endpoint: 'https://push.example.com/sub/outage',
          keys: { p256dh: 'p256dh_outage', auth: 'auth_outage' },
          slug: '2026-12-28-donosti-sub18',
          sectionKey: 'main',
          lang: 'eu',
        }),
      }),
      failingDeps,
    );
    expect(resFail!.status).toBe(200);
    const watches = await listActiveWatchesForTarget(failingDeps.db, '2026-12-28-donosti-sub18', 'main');
    expect(watches).toHaveLength(1);
    expect(watches[0].needs_baseline).toBe(1);
    expect(watches[0].last_notified_event_key).toBeNull();

    // Cold fetch discovers tournament is already final -> reject subscribe with 409!
    const finalDeps = setup({
      now: () => new Date('2026-12-30T19:00:00.000Z'),
      fetchHtml: vi.fn(async (url: string) => {
        if (url === 'https://info64.org/i-donostiako-gazte') return makeInfo64BaseHtml(2);
        if (url.endsWith('/2')) {
          return makeInfo64RoundHtml([
            { board: 1, w: 'Odriozola Coscolin, Dani', wPts: '1.0', res: '1 - 0', b: 'Rodriguez Alvarez, Hugo', bPts: '1.0' },
          ]);
        }
        if (url.endsWith('/standings')) return makeInfo64StandingsHtml();
        return makeInfo64RoundHtml([]);
      }),
    });
    const resFinal = await handleLiveApi(
      new Request('https://xake.app/api/live/push/subscribe', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          endpoint: 'https://push.example.com/sub/late',
          keys: { p256dh: 'p256dh_late', auth: 'auth_late' },
          slug: '2026-12-28-donosti-sub18',
          sectionKey: 'main',
          lang: 'eu',
        }),
      }),
      finalDeps,
    );
    expect(resFinal!.status).toBe(409);
    const lateWatches = await listActiveWatchesForTarget(finalDeps.db, '2026-12-28-donosti-sub18', 'main');
    expect(lateWatches).toHaveLength(0);
  });

  it('triggers scheduleFanOut after seeding new watch when uncached subscribe fetch advances latest_event_key for pre-existing watchers', async () => {
    const scheduleFanOut = vi.fn();
    const deps = setup({
      scheduleFanOut,
      fetchHtml: vi.fn(async (url: string) => {
        if (url === 'https://info64.org/i-donostiako-gazte') return makeInfo64BaseHtml(4);
        if (url.endsWith('/3')) {
          return makeInfo64RoundHtml([
            { board: 1, w: 'Odriozola Coscolin, Dani', wPts: '2.0', res: '-', b: 'Rodriguez Alvarez, Hugo', bPts: '2.0' },
          ]);
        }
        if (url.endsWith('/standings')) return makeInfo64StandingsHtml();
        return makeInfo64RoundHtml([]);
      }),
    });

    // Pre-existing watcher created during outage (needs_baseline = 1, no snapshot yet)
    const oldSub = await upsertPushSubscription(deps.db, {
      endpoint: 'https://push.example.com/sub/old',
      p256dh: 'p256dh_old',
      auth: 'auth_old',
      lang: 'eu',
      userAgent: 'OldAgent',
      nowIso: '2026-12-29T11:00:00.000Z',
    });
    await upsertLiveWatch(deps.db, {
      subscriptionId: oldSub.id,
      slug: '2026-12-28-donosti-sub18',
      sectionKey: 'main',
      pinnedPlayerKey: null,
      pinnedPlayerName: null,
      manageToken: 'b'.repeat(64),
      needsBaseline: true,
      lastNotifiedEventKey: null,
      nowIso: '2026-12-29T11:00:00.000Z',
    });

    const subRes = await handleLiveApi(
      new Request('https://xake.app/api/live/push/subscribe', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          endpoint: 'https://push.example.com/sub/second',
          keys: { p256dh: 'p256dh_second', auth: 'auth_second' },
          slug: '2026-12-28-donosti-sub18',
          sectionKey: 'main',
          lang: 'eu',
        }),
      }),
      deps,
    );
    expect(subRes!.status).toBe(200);
    expect(scheduleFanOut).toHaveBeenCalledTimes(1);
    expect(scheduleFanOut).toHaveBeenCalledWith('2026-12-28-donosti-sub18', 'main');

    // Verify new watch was already seeded to round_pairings:3 so it won't receive a stale push
    const watches = await listActiveWatchesForTarget(deps.db, '2026-12-28-donosti-sub18', 'main');
    const second = watches.find((w) => w.endpoint === 'https://push.example.com/sub/second');
    expect(second?.needs_baseline).toBe(0);
    expect(second?.last_notified_event_key).toBe('round_pairings:3');
  });

  it('enforces manageToken and exact endpoint match on update, status, and unsubscribe without leaking other watches', async () => {
    const deps = setup({
      fetchHtml: vi.fn(async (url: string) => {
        if (url === 'https://info64.org/i-donostiako-gazte') return makeInfo64BaseHtml(4);
        if (url.endsWith('/3')) {
          return makeInfo64RoundHtml([
            { board: 1, w: 'Odriozola Coscolin, Dani', wPts: '2.0', res: '-', b: 'Rodriguez Alvarez, Hugo', bPts: '2.0' },
          ]);
        }
        if (url.endsWith('/standings')) return makeInfo64StandingsHtml();
        return makeInfo64RoundHtml([]);
      }),
    });

    const subA = await (
      await handleLiveApi(
        new Request('https://xake.app/api/live/push/subscribe', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            endpoint: 'https://push.example.com/sub/a',
            keys: { p256dh: 'p256dh_a', auth: 'auth_a' },
            slug: '2026-12-28-donosti-sub18',
            sectionKey: 'main',
            lang: 'eu',
          }),
        }),
        deps,
      )
    )!.json();

    const subB = await (
      await handleLiveApi(
        new Request('https://xake.app/api/live/push/subscribe', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            endpoint: 'https://push.example.com/sub/b',
            keys: { p256dh: 'p256dh_b', auth: 'auth_b' },
            slug: '2026-12-28-donosti-sub18',
            sectionKey: 'main',
            lang: 'es',
            pinnedPlayerName: 'Player B',
          }),
        }),
        deps,
      )
    )!.json();

    // Update with invalid manageToken fails
    const badUpdate = await handleLiveApi(
      new Request('https://xake.app/api/live/push/update', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ manageToken: 'wrong-token', pinnedPlayerName: 'Hack' }),
      }),
      deps,
    );
    expect(badUpdate!.status).toBe(404);

    // Update A with valid manageToken succeeds
    const goodUpdate = await handleLiveApi(
      new Request('https://xake.app/api/live/push/update', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          manageToken: subA.manageToken,
          lang: 'es',
          pinnedPlayerName: 'Odriozola Coscolin, Dani',
        }),
      }),
      deps,
    );
    expect(goodUpdate!.status).toBe(200);
    expect(await goodUpdate!.json()).toEqual({
      ok: true,
      pinnedPlayerKey: 'odriozola coscolin dani',
      pinnedPlayerName: 'Odriozola Coscolin, Dani',
    });

    // Status for A returns only A's data (no keys, no endpoint, no B)
    const statusA = await handleLiveApi(
      new Request('https://xake.app/api/live/push/status', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          endpoint: 'https://push.example.com/sub/a',
          slug: '2026-12-28-donosti-sub18',
          sectionKey: 'main',
        }),
      }),
      deps,
    );
    expect(statusA!.status).toBe(200);
    const statusAJson = await statusA!.json();
    expect(statusAJson).toEqual({
      active: true,
      manageToken: subA.manageToken,
      pinnedPlayerKey: 'odriozola coscolin dani',
      pinnedPlayerName: 'Odriozola Coscolin, Dani',
      lang: 'es',
    });
    expect(statusAJson).not.toHaveProperty('endpoint');
    expect(statusAJson).not.toHaveProperty('p256dh');
    expect(statusAJson).not.toHaveProperty('auth');

    // Status for unknown endpoint returns inactive without leaking A or B
    const statusUnknown = await handleLiveApi(
      new Request('https://xake.app/api/live/push/status', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          endpoint: 'https://push.example.com/sub/unknown',
          slug: '2026-12-28-donosti-sub18',
          sectionKey: 'main',
        }),
      }),
      deps,
    );
    expect(await statusUnknown!.json()).toEqual({
      active: false,
      manageToken: null,
      pinnedPlayerKey: null,
      pinnedPlayerName: null,
      lang: null,
    });

    // Unsubscribe with wrong token leaves A and B intact
    const badUnsub = await handleLiveApi(
      new Request('https://xake.app/api/live/push/unsubscribe', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ manageToken: 'c'.repeat(64) }),
      }),
      deps,
    );
    expect(badUnsub!.status).toBe(404);
    expect(await listActiveWatchesForTarget(deps.db, '2026-12-28-donosti-sub18', 'main')).toHaveLength(2);

    // Unsubscribe A by manageToken removes only A and its orphaned subscription
    const unsubA = await handleLiveApi(
      new Request('https://xake.app/api/live/push/unsubscribe', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ manageToken: subA.manageToken }),
      }),
      deps,
    );
    expect(unsubA!.status).toBe(200);

    // Unsubscribe B by exact endpoint match removes B
    const unsubB = await handleLiveApi(
      new Request('https://xake.app/api/live/push/unsubscribe', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          endpoint: 'https://push.example.com/sub/b',
          slug: '2026-12-28-donosti-sub18',
          sectionKey: 'main',
        }),
      }),
      deps,
    );
    expect(unsubB!.status).toBe(200);
    expect(await listActiveWatchesForTarget(deps.db, '2026-12-28-donosti-sub18', 'main')).toHaveLength(0);
    expect(subB.manageToken).toBeTruthy();

    const subCount = await deps.db
      .prepare('SELECT COUNT(*) AS count FROM push_subscriptions')
      .first<{ count: number }>();
    expect(subCount?.count).toBe(0);
  });

  it('requires Bearer ADMIN_SECRET on POST /api/admin/run-live-tracking and runs a cycle when authorized', async () => {
    const deps = setup({
      fetchHtml: vi.fn(async (url: string) => {
        if (url === 'https://info64.org/i-donostiako-gazte') return makeInfo64BaseHtml(4);
        if (url.endsWith('/3')) {
          return makeInfo64RoundHtml([
            { board: 1, w: 'Odriozola Coscolin, Dani', wPts: '2.0', res: '-', b: 'Rodriguez Alvarez, Hugo', bPts: '2.0' },
          ]);
        }
        if (url.endsWith('/standings')) return makeInfo64StandingsHtml();
        return makeInfo64RoundHtml([]);
      }),
    });

    const unauth = await handleLiveApi(
      new Request('https://xake.app/api/admin/run-live-tracking', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      }),
      deps,
    );
    expect(unauth!.status).toBe(401);

    const sub = await upsertPushSubscription(deps.db, {
      endpoint: 'https://push.example.com/sub/admin',
      p256dh: 'p256dh_admin',
      auth: 'auth_admin',
      lang: 'eu',
      userAgent: 'AdminTest',
      nowIso: '2026-12-29T11:00:00.000Z',
    });
    await upsertLiveWatch(deps.db, {
      subscriptionId: sub.id,
      slug: '2026-12-28-donosti-sub18',
      sectionKey: 'main',
      pinnedPlayerKey: null,
      pinnedPlayerName: null,
      manageToken: 'd'.repeat(64),
      needsBaseline: false,
      lastNotifiedEventKey: null,
      nowIso: '2026-12-29T11:00:00.000Z',
    });

    const ok = await handleLiveApi(
      new Request('https://xake.app/api/admin/run-live-tracking', {
        method: 'POST',
        headers: {
          authorization: 'Bearer secret-token',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ slug: '2026-12-28-donosti-sub18', force: true, dryRun: true }),
      }),
      deps,
    );
    expect(ok!.status).toBe(200);
    expect(await ok!.json()).toEqual({
      checked: 1,
      updated: 1,
      events: 1,
      sent: 0,
      failed: 0,
      pruned: 0,
      expired: 0,
    });
  });
});
