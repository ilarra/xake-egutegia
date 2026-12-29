import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  computeNextCheckAt,
  fanOutLiveEvent,
  runLiveTrackingCycle,
  runRetryAndRecoveryPass,
  startLiveTrackingHeartbeat,
  type LiveSchedulerDeps,
} from '../src/lib/live/scheduler';
import type { PushSendResult, WebPushSender } from '../src/lib/live/push';
import {
  claimLivePushSend,
  getLiveState,
  listActiveWatchesForTarget,
  persistLiveSnapshot,
  upsertLiveWatch,
  upsertPushSubscription,
} from '../src/lib/live/store';
import type { LiveContestSnapshot, LivePushPayload } from '../src/lib/live/types';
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

function makeSnapshot(overrides: Partial<LiveContestSnapshot> = {}): LiveContestSnapshot {
  return {
    provider: 'info64',
    sourceUrl: 'https://info64.org/i-donostiako-gazte',
    fetchedAt: '2026-12-28T10:00:00.000Z',
    totalRounds: 2,
    currentRound: 1,
    currentRoundComplete: false,
    isFinal: false,
    pairings: [
      {
        board: 1,
        whiteName: 'Odriozola Coscolin, Dani',
        whiteKey: 'odriozola coscolin dani',
        whitePoints: '0.0',
        whiteElo: 2150,
        blackName: 'Rodriguez Alvarez, Hugo',
        blackKey: 'rodriguez alvarez hugo',
        blackPoints: '0.0',
        blackElo: 2080,
        result: null,
        isBye: false,
      },
    ],
    previousRound: null,
    previousResults: [],
    standings: [
      {
        pos: 1,
        playerKey: 'odriozola coscolin dani',
        name: 'Odriozola Coscolin, Dani',
        points: '2.0',
        tiebreak: '3.0',
        elo: 2150,
        club: 'Gros XT',
      },
    ],
    players: [
      {
        playerKey: 'odriozola coscolin dani',
        name: 'Odriozola Coscolin, Dani',
        rank: 1,
        elo: 2150,
        club: 'Gros XT',
      },
    ],
    ...overrides,
  };
}

function makeInfo64Html(opts: {
  totalRounds?: number;
  pairedRounds: Record<number, { complete?: boolean }>;
}): string {
  const total = opts.totalRounds ?? 2;
  const roundLinks = Array.from(
    { length: total },
    (_, i) => `<li><a href="/i-donostiako-gazte/${i + 1}">${i + 1}</a></li>`,
  ).join('\n');
  return `<!doctype html><html><body>
    <ul class="rounds">
      ${roundLinks}
      <li><a href="/i-donostiako-gazte/standings">Standings</a></li>
    </ul>
    <table id="ranking-table">
      <thead><tr><th>Rank</th><th>Name</th><th>FIDE</th><th>Origin</th></tr></thead>
      <tbody>
        <tr><td>1</td><td>Odriozola Coscolin, Dani</td><td>2150</td><td>Gros XT</td></tr>
        <tr><td>2</td><td>Rodriguez Alvarez, Hugo</td><td>2080</td><td>Easo</td></tr>
      </tbody>
    </table>
  </body></html>`;
}

function makeInfo64RoundHtml(round: number, complete: boolean): string {
  const res = complete ? '1 - 0' : '-';
  const pts = (round - 1).toFixed(1);
  return `<!doctype html><html><body>
    <table id="pairing-table">
      <thead><tr><th>Bo.</th><th>White</th><th>Pts</th><th>Result</th><th>Black</th><th>Pts</th></tr></thead>
      <tbody>
        <tr><td>1</td><td>Odriozola Coscolin, Dani</td><td>${pts}</td><td>${res}</td><td>Rodriguez Alvarez, Hugo</td><td>${pts}</td></tr>
      </tbody>
    </table>
  </body></html>`;
}

const INFO64_EMPTY_ROUND_HTML = `<!doctype html><html><body>
  <table id="pairing-table">
    <thead><tr><th>Bo.</th><th>White</th><th>Pts</th><th>Result</th><th>Black</th><th>Pts</th></tr></thead>
    <tbody>
      <tr><td>1</td><td>Odriozola Coscolin, Dani</td><td>0.0</td><td>=</td><td>&nbsp;</td><td></td></tr>
    </tbody>
  </table>
</body></html>`;

const INFO64_STANDINGS_HTML = `<!doctype html><html><body>
  <table id="standings-table">
    <thead><tr><th>Pos</th><th>Name</th><th>Pts</th><th>BH/C1</th><th>FIDE</th><th>Origin</th></tr></thead>
    <tbody>
      <tr><td>1</td><td>Odriozola Coscolin, Dani</td><td>2.0</td><td>3.0</td><td>2150</td><td>Gros XT</td></tr>
      <tr><td>2</td><td>Rodriguez Alvarez, Hugo</td><td>0.0</td><td>3.0</td><td>2080</td><td>Easo</td></tr>
    </tbody>
  </table>
</body></html>`;

function createMockPushSender(
  handler: (
    sub: { endpoint: string; p256dh: string; auth: string },
    payload: LivePushPayload,
  ) => Promise<PushSendResult> | PushSendResult = () => ({ ok: true, statusCode: 201 }),
): {
  sender: WebPushSender;
  calls: Array<{ endpoint: string; payload: LivePushPayload }>;
} {
  const calls: Array<{ endpoint: string; payload: LivePushPayload }> = [];
  return {
    calls,
    sender: {
      async send(sub, payload) {
        calls.push({ endpoint: sub.endpoint, payload });
        return handler(sub, payload);
      },
    },
  };
}

let handles: SqliteDbHandle[] = [];

function openTestDb(): SqliteDbHandle {
  const handle = openSqliteDatabase(':memory:');
  handles.push(handle);
  return handle;
}

afterEach(() => {
  vi.useRealTimers();
  for (const h of handles) {
    h.close();
  }
  handles = [];
});

describe('computeNextCheckAt', () => {
  const randHalf = () => 0.5;

  it('jumps to pre-start window on date_start using Europe/Madrid DST (winter CET)', () => {
    const next = computeNextCheckAt({
      tournament: {
        date_start: '2026-12-28',
        date_end: '2026-12-30',
        time_start: '10:00',
        time_control: 'classical',
      },
      now: new Date('2026-12-27T18:00:00.000Z'),
      isNewRound: false,
      consecutiveErrors: 0,
      random: randHalf,
    });
    // 2026-12-28 09:30 CET (UTC+1) = 08:30Z
    expect(next.toISOString()).toBe('2026-12-28T08:30:00.000Z');
  });

  it('defaults null time_start to 09:00 and handles summer CEST (UTC+2)', () => {
    const next = computeNextCheckAt({
      tournament: {
        date_start: '2026-07-10',
        date_end: '2026-07-12',
        time_start: null,
        time_control: 'rapid',
      },
      now: new Date('2026-07-09T20:00:00.000Z'),
      isNewRound: false,
      consecutiveErrors: 0,
      random: randHalf,
    });
    // 2026-07-10 08:30 CEST (UTC+2) = 06:30Z
    expect(next.toISOString()).toBe('2026-07-10T06:30:00.000Z');
  });

  it('clamps pre-start minutes at 00:00 when time_start is early', () => {
    const next = computeNextCheckAt({
      tournament: {
        date_start: '2026-12-28',
        date_end: '2026-12-28',
        time_start: '00:15',
        time_control: 'blitz',
      },
      now: new Date('2026-12-27T20:00:00.000Z'),
      isNewRound: false,
      consecutiveErrors: 0,
      random: randHalf,
    });
    // 2026-12-28 00:00 CET = 2026-12-27T23:00:00.000Z
    expect(next.toISOString()).toBe('2026-12-27T23:00:00.000Z');
  });

  it('jumps overnight quiet hours 22:30-08:30 Europe/Madrid to next 08:30 (winter and summer)', () => {
    const tournament = {
      date_start: '2026-12-28',
      date_end: '2026-12-30',
      time_start: '10:00',
      time_control: 'classical' as const,
    };
    // 2026-12-28 22:30 CET = 21:30Z -> next day 2026-12-29 08:30 CET = 07:30Z
    expect(
      computeNextCheckAt({
        tournament,
        now: new Date('2026-12-28T21:30:00.000Z'),
        isNewRound: false,
        consecutiveErrors: 0,
        random: randHalf,
      }).toISOString(),
    ).toBe('2026-12-29T07:30:00.000Z');

    // 2026-12-29 07:00 CET = 06:00Z -> same day 2026-12-29 08:30 CET = 07:30Z
    expect(
      computeNextCheckAt({
        tournament,
        now: new Date('2026-12-29T06:00:00.000Z'),
        isNewRound: false,
        consecutiveErrors: 0,
        random: randHalf,
      }).toISOString(),
    ).toBe('2026-12-29T07:30:00.000Z');

    // Summer CEST: 2026-07-10 23:00 CEST = 21:00Z -> 2026-07-11 08:30 CEST = 06:30Z
    expect(
      computeNextCheckAt({
        tournament: {
          date_start: '2026-07-10',
          date_end: '2026-07-12',
          time_start: '10:00',
          time_control: 'classical',
        },
        now: new Date('2026-07-10T21:00:00.000Z'),
        isNewRound: false,
        consecutiveErrors: 0,
        random: randHalf,
      }).toISOString(),
    ).toBe('2026-07-11T06:30:00.000Z');
  });

  it('jumps computed delay into next 08:30 if it lands inside quiet hours', () => {
    // 2026-12-28 22:25 CET = 21:25Z + 7.5m = 21:32:30Z (22:32:30 CET -> quiet hours)
    const next = computeNextCheckAt({
      tournament: {
        date_start: '2026-12-28',
        date_end: '2026-12-30',
        time_start: '10:00',
        time_control: 'classical',
      },
      now: new Date('2026-12-28T21:25:00.000Z'),
      isNewRound: false,
      consecutiveErrors: 0,
      random: randHalf,
    });
    expect(next.toISOString()).toBe('2026-12-29T07:30:00.000Z');
  });

  it('applies post-pairing delay by time control + jitter when isNewRound is true', () => {
    const now = new Date('2026-12-28T11:00:00.000Z'); // 12:00 CET
    const base = {
      date_start: '2026-12-28',
      date_end: '2026-12-30',
      time_start: '10:00',
    };

    // blitz: 10m + 2.5m = 12.5m
    expect(
      computeNextCheckAt({
        tournament: { ...base, time_control: 'blitz' },
        now,
        isNewRound: true,
        consecutiveErrors: 0,
        random: randHalf,
      }).getTime() - now.getTime(),
    ).toBe(12.5 * 60_000);

    // rapid: 20m + 2.5m = 22.5m
    expect(
      computeNextCheckAt({
        tournament: { ...base, time_control: 'rapid' },
        now,
        isNewRound: true,
        consecutiveErrors: 0,
        random: randHalf,
      }).getTime() - now.getTime(),
    ).toBe(22.5 * 60_000);

    // classical: 45m + 2.5m = 47.5m
    expect(
      computeNextCheckAt({
        tournament: { ...base, time_control: 'classical' },
        now,
        isNewRound: true,
        consecutiveErrors: 0,
        random: randHalf,
      }).getTime() - now.getTime(),
    ).toBe(47.5 * 60_000);

    // null: 45m + 2.5m = 47.5m
    expect(
      computeNextCheckAt({
        tournament: { ...base, time_control: null },
        now,
        isNewRound: true,
        consecutiveErrors: 0,
        random: randHalf,
      }).getTime() - now.getTime(),
    ).toBe(47.5 * 60_000);
  });

  it('uses steady-state 5-10 min interval when not a new round and no errors', () => {
    const now = new Date('2026-12-28T11:00:00.000Z');
    const next = computeNextCheckAt({
      tournament: {
        date_start: '2026-12-28',
        date_end: '2026-12-30',
        time_start: '10:00',
        time_control: 'classical',
      },
      now,
      isNewRound: false,
      consecutiveErrors: 0,
      random: randHalf,
    });
    expect(next.getTime() - now.getTime()).toBe(7.5 * 60_000);
  });

  it('applies exponential error backoff capped at 60m plus 0-60s jitter', () => {
    const now = new Date('2026-12-28T11:00:00.000Z');
    const tournament = {
      date_start: '2026-12-28',
      date_end: '2026-12-30',
      time_start: '10:00',
      time_control: 'classical' as const,
    };

    expect(
      computeNextCheckAt({
        tournament,
        now,
        isNewRound: false,
        consecutiveErrors: 1,
        random: randHalf,
      }).getTime() - now.getTime(),
    ).toBe(10 * 60_000 + 30_000);

    expect(
      computeNextCheckAt({
        tournament,
        now,
        isNewRound: false,
        consecutiveErrors: 2,
        random: randHalf,
      }).getTime() - now.getTime(),
    ).toBe(20 * 60_000 + 30_000);

    expect(
      computeNextCheckAt({
        tournament,
        now,
        isNewRound: false,
        consecutiveErrors: 5,
        random: randHalf,
      }).getTime() - now.getTime(),
    ).toBe(60 * 60_000 + 30_000);
  });
});

describe('runLiveTrackingCycle & fanOutLiveEvent', () => {
  it('never fetches unwatched tournaments', async () => {
    const { db } = openTestDb();
    const fetchHtml = vi.fn(async () => makeInfo64Html({ pairedRounds: {} }));
    const mockPush = createMockPushSender();
    const summary = await runLiveTrackingCycle({
      db,
      tournaments: [makeTournament()],
      pushSender: mockPush.sender,
      now: () => new Date('2026-12-28T10:00:00.000Z'),
      random: () => 0.5,
      fetchHtml,
    });
    expect(fetchHtml).not.toHaveBeenCalled();
    expect(summary).toEqual({
      checked: 0,
      updated: 0,
      events: 0,
      sent: 0,
      failed: 0,
      pruned: 0,
      expired: 0,
    });
  });

  it('resolves needs_baseline on outage recovery: notifies pre-R1 watch on R1, silences mid-tournament watch on R2', async () => {
    // Case A: pre-R1 subscriber on date_start receives Round 1 push
    {
      const { db } = openTestDb();
      const t = makeTournament();
      const nowIso = '2026-12-28T09:00:00.000Z';
      const sub = await upsertPushSubscription(db, {
        endpoint: 'https://push.example/pre-r1',
        p256dh: 'p256dh-1',
        auth: 'auth-1',
        lang: 'eu',
        userAgent: 'test',
        nowIso,
      });
      await upsertLiveWatch(db, {
        subscriptionId: sub.id,
        slug: t.slug,
        sectionKey: 'main',
        pinnedPlayerKey: null,
        pinnedPlayerName: null,
        manageToken: 'tok-pre-r1',
        needsBaseline: true,
        lastNotifiedEventKey: null,
        nowIso,
      });
      const mockPush = createMockPushSender();
      const fetchHtml = vi.fn(async (url: string) => {
        if (url.endsWith('/standings')) return INFO64_STANDINGS_HTML;
        if (url.endsWith('/1')) return makeInfo64RoundHtml(1, false);
        if (url.endsWith('/2')) return INFO64_EMPTY_ROUND_HTML;
        return makeInfo64Html({ totalRounds: 2, pairedRounds: { 1: { complete: false } } });
      });

      const summary = await runLiveTrackingCycle({
        db,
        tournaments: [t],
        pushSender: mockPush.sender,
        now: () => new Date('2026-12-28T10:00:00.000Z'),
        random: () => 0.5,
        fetchHtml,
      });

      expect(summary.checked).toBe(1);
      expect(summary.updated).toBe(1);
      expect(summary.events).toBe(1);
      expect(summary.sent).toBe(1);
      expect(mockPush.calls).toHaveLength(1);
      expect(mockPush.calls[0].endpoint).toBe('https://push.example/pre-r1');
      expect(mockPush.calls[0].payload.title).toContain('R1');
      const watches = await listActiveWatchesForTarget(db, t.slug, 'main');
      expect(watches[0].needs_baseline).toBe(0);
      expect(watches[0].last_notified_event_key).toBe('round_pairings:1');
    }

    // Case B: mid-tournament subscriber when R2 is already out gets seeded silently with no push
    {
      const { db } = openTestDb();
      const t = makeTournament();
      const nowIso = '2026-12-28T12:00:00.000Z';
      const sub = await upsertPushSubscription(db, {
        endpoint: 'https://push.example/mid-r2',
        p256dh: 'p256dh-2',
        auth: 'auth-2',
        lang: 'es',
        userAgent: 'test',
        nowIso,
      });
      await upsertLiveWatch(db, {
        subscriptionId: sub.id,
        slug: t.slug,
        sectionKey: 'main',
        pinnedPlayerKey: null,
        pinnedPlayerName: null,
        manageToken: 'tok-mid-r2',
        needsBaseline: true,
        lastNotifiedEventKey: null,
        nowIso,
      });
      const mockPush = createMockPushSender();
      const fetchHtml = vi.fn(async (url: string) => {
        if (url.endsWith('/standings')) return INFO64_STANDINGS_HTML;
        if (url.endsWith('/1')) return makeInfo64RoundHtml(1, true);
        if (url.endsWith('/2')) return makeInfo64RoundHtml(2, false);
        return makeInfo64Html({ totalRounds: 2, pairedRounds: { 1: { complete: true }, 2: {} } });
      });

      const summary = await runLiveTrackingCycle({
        db,
        tournaments: [t],
        pushSender: mockPush.sender,
        now: () => new Date('2026-12-28T12:30:00.000Z'),
        random: () => 0.5,
        fetchHtml,
      });

      expect(summary.updated).toBe(1);
      expect(summary.events).toBe(1);
      expect(summary.sent).toBe(0);
      expect(mockPush.calls).toHaveLength(0);
      const watches = await listActiveWatchesForTarget(db, t.slug, 'main');
      expect(watches[0].needs_baseline).toBe(0);
      expect(watches[0].last_notified_event_key).toBe('round_pairings:2');
      const state = await getLiveState(db, t.slug, 'main');
      expect(state?.last_fanned_out_event_key).toBe('round_pairings:2');
    }
  });

  it('prunes push_subscriptions (cascading watches & send logs) on HTTP 410', async () => {
    const { db } = openTestDb();
    const t = makeTournament();
    const nowIso = '2026-12-28T10:00:00.000Z';
    const sub = await upsertPushSubscription(db, {
      endpoint: 'https://push.example/gone-410',
      p256dh: 'k1',
      auth: 'a1',
      lang: 'eu',
      userAgent: null,
      nowIso,
    });
    const watch = await upsertLiveWatch(db, {
      subscriptionId: sub.id,
      slug: t.slug,
      sectionKey: 'main',
      pinnedPlayerKey: null,
      pinnedPlayerName: null,
      manageToken: 'tok-410',
      needsBaseline: false,
      lastNotifiedEventKey: null,
      nowIso,
    });
    await persistLiveSnapshot(db, {
      slug: t.slug,
      sectionKey: 'main',
      provider: 'info64',
      sourceUrl: 'https://info64.org/i-donostiako-gazte',
      snapshot: makeSnapshot(),
      dateEnd: t.date_end,
      nowIso,
      todayISO: '2026-12-28',
    });

    const mockPush = createMockPushSender(() => ({
      ok: false,
      statusCode: 410,
      gone: true,
      error: 'Gone',
    }));

    const res = await fanOutLiveEvent(
      {
        db,
        tournaments: [t],
        pushSender: mockPush.sender,
        now: () => new Date(nowIso),
      },
      t.slug,
      'main',
    );

    expect(res).toEqual({ sent: 0, failed: 0, pruned: 1 });
    expect(
      await db.prepare('SELECT id FROM push_subscriptions WHERE id = ?').bind(sub.id).first(),
    ).toBeNull();
    expect(
      await db.prepare('SELECT id FROM live_contest_watches WHERE id = ?').bind(watch.id).first(),
    ).toBeNull();
    expect(
      await db.prepare('SELECT id FROM live_push_sends WHERE watch_id = ?').bind(watch.id).first(),
    ).toBeNull();
  });

  it('retries HTTP 503 on 2m/10m backoff and defers final_standings expiry until retries succeed', async () => {
    const { db } = openTestDb();
    const t = makeTournament({ date_start: '2026-12-28', date_end: '2026-12-28' });
    const t0 = new Date('2026-12-28T16:00:00.000Z');
    const sub = await upsertPushSubscription(db, {
      endpoint: 'https://push.example/flaky-503',
      p256dh: 'k1',
      auth: 'a1',
      lang: 'eu',
      userAgent: null,
      nowIso: t0.toISOString(),
    });
    const watch = await upsertLiveWatch(db, {
      subscriptionId: sub.id,
      slug: t.slug,
      sectionKey: 'main',
      pinnedPlayerKey: null,
      pinnedPlayerName: null,
      manageToken: 'tok-503',
      needsBaseline: false,
      lastNotifiedEventKey: 'round_pairings:1',
      nowIso: t0.toISOString(),
    });

    let currentNow = t0;
    let attemptCount = 0;
    const mockPush = createMockPushSender(() => {
      attemptCount++;
      if (attemptCount <= 2) {
        return { ok: false, statusCode: 503, gone: false, error: 'Service unavailable' };
      }
      return { ok: true, statusCode: 201 };
    });

    const fetchHtml = vi.fn(async (url: string) => {
      if (url.endsWith('/standings')) return INFO64_STANDINGS_HTML;
      if (url.endsWith('/1')) return makeInfo64RoundHtml(1, true);
      if (url.endsWith('/2')) return makeInfo64RoundHtml(2, true);
      return makeInfo64Html({ totalRounds: 2, pairedRounds: { 1: { complete: true }, 2: { complete: true } } });
    });

    const deps: LiveSchedulerDeps = {
      db,
      tournaments: [t],
      pushSender: mockPush.sender,
      now: () => currentNow,
      random: () => 0.5,
      fetchHtml,
    };

    // Attempt 1 fails with 503 -> next_retry_at = t0 + 2 min, watch stays active
    const s1 = await runLiveTrackingCycle(deps);
    expect(s1.events).toBe(1);
    expect(s1.failed).toBe(1);
    expect(s1.expired).toBe(0);
    let sendRow = await db
      .prepare('SELECT status, attempts, next_retry_at FROM live_push_sends WHERE watch_id = ?')
      .bind(watch.id)
      .first<{ status: string; attempts: number; next_retry_at: string | null }>();
    expect(sendRow).toEqual({
      status: 'failed',
      attempts: 1,
      next_retry_at: new Date(t0.getTime() + 2 * 60_000).toISOString(),
    });
    expect((await listActiveWatchesForTarget(db, t.slug, 'main')).length).toBe(1);

    // At t0 + 1 min: too early to retry
    currentNow = new Date(t0.getTime() + 60_000);
    const sEarly = await runLiveTrackingCycle(deps);
    expect(sEarly.sent).toBe(0);
    expect(sEarly.failed).toBe(0);
    expect(sEarly.expired).toBe(0);
    expect(attemptCount).toBe(1);

    // At t0 + 2 min: Attempt 2 fails with 503 -> next_retry_at = t0 + 12 min, watch stays active
    currentNow = new Date(t0.getTime() + 2 * 60_000);
    const s2 = await runLiveTrackingCycle(deps);
    expect(s2.failed).toBe(1);
    expect(s2.expired).toBe(0);
    expect(attemptCount).toBe(2);
    sendRow = await db
      .prepare('SELECT status, attempts, next_retry_at FROM live_push_sends WHERE watch_id = ?')
      .bind(watch.id)
      .first<{ status: string; attempts: number; next_retry_at: string | null }>();
    expect(sendRow).toEqual({
      status: 'failed',
      attempts: 2,
      next_retry_at: new Date(currentNow.getTime() + 10 * 60_000).toISOString(),
    });
    expect((await listActiveWatchesForTarget(db, t.slug, 'main')).length).toBe(1);

    // At t0 + 12 min: Attempt 3 succeeds -> sent, and NOW watch expires!
    currentNow = new Date(t0.getTime() + 12 * 60_000);
    const s3 = await runLiveTrackingCycle(deps);
    expect(s3.sent).toBe(1);
    expect(s3.expired).toBe(1);
    expect(attemptCount).toBe(3);
    sendRow = await db
      .prepare('SELECT status, attempts, next_retry_at FROM live_push_sends WHERE watch_id = ?')
      .bind(watch.id)
      .first<{ status: string; attempts: number; next_retry_at: string | null }>();
    expect(sendRow).toEqual({ status: 'sent', attempts: 3, next_retry_at: null });
    expect((await listActiveWatchesForTarget(db, t.slug, 'main')).length).toBe(0);
  });

  it('gives up terminal retry on attempt 3 and sets next_retry_at to null', async () => {
    const { db } = openTestDb();
    const t = makeTournament({ date_start: '2026-12-28', date_end: '2026-12-28' });
    const t0 = new Date('2026-12-28T16:00:00.000Z');
    const sub = await upsertPushSubscription(db, {
      endpoint: 'https://push.example/always-503',
      p256dh: 'k1',
      auth: 'a1',
      lang: 'es',
      userAgent: null,
      nowIso: t0.toISOString(),
    });
    const watch = await upsertLiveWatch(db, {
      subscriptionId: sub.id,
      slug: t.slug,
      sectionKey: 'main',
      pinnedPlayerKey: null,
      pinnedPlayerName: null,
      manageToken: 'tok-always-503',
      needsBaseline: false,
      lastNotifiedEventKey: null,
      nowIso: t0.toISOString(),
    });
    await persistLiveSnapshot(db, {
      slug: t.slug,
      sectionKey: 'main',
      provider: 'info64',
      sourceUrl: 'https://info64.org/i-donostiako-gazte',
      snapshot: makeSnapshot(),
      dateEnd: t.date_end,
      nowIso: t0.toISOString(),
      todayISO: '2026-12-28',
    });

    let now = t0;
    const mockPush = createMockPushSender(() => ({
      ok: false,
      statusCode: 503,
      gone: false,
      error: 'Down',
    }));
    const deps: LiveSchedulerDeps = {
      db,
      tournaments: [t],
      pushSender: mockPush.sender,
      now: () => now,
    };

    await fanOutLiveEvent(deps, t.slug, 'main');
    now = new Date(t0.getTime() + 2 * 60_000);
    await runRetryAndRecoveryPass(deps);
    now = new Date(t0.getTime() + 12 * 60_000);
    const r3 = await runRetryAndRecoveryPass(deps);
    expect(r3).toEqual({ sent: 0, failed: 1, pruned: 0 });
    const row = await db
      .prepare('SELECT status, attempts, next_retry_at FROM live_push_sends WHERE watch_id = ?')
      .bind(watch.id)
      .first<{ status: string; attempts: number; next_retry_at: string | null }>();
    expect(row).toEqual({ status: 'failed', attempts: 3, next_retry_at: null });
  });

  it('reclaims stuck sending rows older than 5 minutes and retries independent of upstream next_check_at', async () => {
    const { db } = openTestDb();
    const t = makeTournament();
    const t0 = new Date('2026-12-28T11:00:00.000Z');
    const sub = await upsertPushSubscription(db, {
      endpoint: 'https://push.example/stuck',
      p256dh: 'k1',
      auth: 'a1',
      lang: 'eu',
      userAgent: null,
      nowIso: t0.toISOString(),
    });
    const watch = await upsertLiveWatch(db, {
      subscriptionId: sub.id,
      slug: t.slug,
      sectionKey: 'main',
      pinnedPlayerKey: null,
      pinnedPlayerName: null,
      manageToken: 'tok-stuck',
      needsBaseline: false,
      lastNotifiedEventKey: null,
      nowIso: t0.toISOString(),
    });
    await persistLiveSnapshot(db, {
      slug: t.slug,
      sectionKey: 'main',
      provider: 'info64',
      sourceUrl: 'https://info64.org/i-donostiako-gazte',
      snapshot: makeSnapshot({ currentRound: 1 }),
      dateEnd: t.date_end,
      nowIso: t0.toISOString(),
      todayISO: '2026-12-28',
      nextCheckAt: '2026-12-28T18:00:00.000Z',
    });
    await claimLivePushSend(db, watch.id, 'round_pairings:1', t0.toISOString());

    const mockPush = createMockPushSender();
    const fetchHtml = vi.fn(async () => makeInfo64Html({ pairedRounds: {} }));
    const now = new Date(t0.getTime() + 6 * 60_000);
    const summary = await runLiveTrackingCycle({
      db,
      tournaments: [t],
      pushSender: mockPush.sender,
      now: () => now,
      fetchHtml,
    });

    expect(fetchHtml).not.toHaveBeenCalled();
    expect(summary.sent).toBe(1);
    expect(mockPush.calls).toHaveLength(1);
    expect(mockPush.calls[0].payload.title).toContain('R1');
    const row = await db
      .prepare('SELECT status, attempts FROM live_push_sends WHERE watch_id = ?')
      .bind(watch.id)
      .first<{ status: string; attempts: number }>();
    expect(row).toEqual({ status: 'sent', attempts: 2 });
  });

  it('expires final_standings watches after final_detected_at + 60 min even with pending retries', async () => {
    const { db } = openTestDb();
    const t = makeTournament({ date_start: '2026-12-28', date_end: '2026-12-28' });
    const t0 = new Date('2026-12-28T16:00:00.000Z');
    const sub = await upsertPushSubscription(db, {
      endpoint: 'https://push.example/timeout',
      p256dh: 'k1',
      auth: 'a1',
      lang: 'eu',
      userAgent: null,
      nowIso: t0.toISOString(),
    });
    const watch = await upsertLiveWatch(db, {
      subscriptionId: sub.id,
      slug: t.slug,
      sectionKey: 'main',
      pinnedPlayerKey: null,
      pinnedPlayerName: null,
      manageToken: 'tok-timeout',
      needsBaseline: false,
      lastNotifiedEventKey: null,
      nowIso: t0.toISOString(),
    });
    await persistLiveSnapshot(db, {
      slug: t.slug,
      sectionKey: 'main',
      provider: 'info64',
      sourceUrl: 'https://info64.org/i-donostiako-gazte',
      snapshot: makeSnapshot({ currentRound: 2, currentRoundComplete: true, isFinal: true }),
      dateEnd: t.date_end,
      nowIso: t0.toISOString(),
      todayISO: '2026-12-28',
    });

    const mockPush = createMockPushSender(() => ({
      ok: false,
      statusCode: 503,
      gone: false,
      error: 'Still down',
    }));
    const deps: LiveSchedulerDeps = {
      db,
      tournaments: [t],
      pushSender: mockPush.sender,
      now: () => t0,
    };
    await fanOutLiveEvent(deps, t.slug, 'main');
    // Force a future next_retry_at to simulate a pending retry still unresolved at +60 min
    await db
      .prepare('UPDATE live_push_sends SET next_retry_at = ? WHERE watch_id = ?')
      .bind('2026-12-28T18:00:00.000Z', watch.id)
      .run();

    // At +59 min: still active
    const before = await runLiveTrackingCycle({
      ...deps,
      now: () => new Date(t0.getTime() + 59 * 60_000),
    });
    expect(before.expired).toBe(0);
    expect((await listActiveWatchesForTarget(db, t.slug, 'main')).length).toBe(1);

    // At +60 min: expires
    const after = await runLiveTrackingCycle({
      ...deps,
      now: () => new Date(t0.getTime() + 60 * 60_000),
    });
    expect(after.expired).toBe(1);
    expect((await listActiveWatchesForTarget(db, t.slug, 'main')).length).toBe(0);
  });

  it('expires watches after date_end + 1 day without polling upstream', async () => {
    const { db } = openTestDb();
    const t = makeTournament({ date_start: '2026-12-28', date_end: '2026-12-29' });
    const sub = await upsertPushSubscription(db, {
      endpoint: 'https://push.example/old',
      p256dh: 'k1',
      auth: 'a1',
      lang: 'eu',
      userAgent: null,
      nowIso: '2026-12-28T10:00:00.000Z',
    });
    await upsertLiveWatch(db, {
      subscriptionId: sub.id,
      slug: t.slug,
      sectionKey: 'main',
      pinnedPlayerKey: null,
      pinnedPlayerName: null,
      manageToken: 'tok-old',
      needsBaseline: false,
      lastNotifiedEventKey: null,
      nowIso: '2026-12-28T10:00:00.000Z',
    });
    const fetchHtml = vi.fn(async () => '');
    const summary = await runLiveTrackingCycle({
      db,
      tournaments: [t],
      pushSender: createMockPushSender().sender,
      now: () => new Date('2026-12-31T10:00:00.000Z'), // Madrid 2026-12-31 > 2026-12-30
      fetchHtml,
    });
    expect(fetchHtml).not.toHaveBeenCalled();
    expect(summary.expired).toBe(1);
    expect((await listActiveWatchesForTarget(db, t.slug, 'main')).length).toBe(0);
  });

  it('runs purgeExpiredLiveData at most once per 24h per DB and deletes expired minor names, orphan subs, and snapshots past date_end + 7d', async () => {
    const { db } = openTestDb();
    const t = makeTournament({ date_start: '2026-12-01', date_end: '2026-12-02' });
    const oldIso = '2026-12-02T12:00:00.000Z';
    const sub = await upsertPushSubscription(db, {
      endpoint: 'https://push.example/expired-sub',
      p256dh: 'k1',
      auth: 'a1',
      lang: 'eu',
      userAgent: null,
      nowIso: oldIso,
    });
    await upsertLiveWatch(db, {
      subscriptionId: sub.id,
      slug: t.slug,
      sectionKey: 'main',
      pinnedPlayerKey: 'minor player',
      pinnedPlayerName: 'Minor Player',
      manageToken: 'tok-expired',
      needsBaseline: false,
      lastNotifiedEventKey: null,
      nowIso: oldIso,
    });
    await persistLiveSnapshot(db, {
      slug: t.slug,
      sectionKey: 'main',
      provider: 'info64',
      sourceUrl: 'https://info64.org/i-donostiako-gazte',
      snapshot: makeSnapshot(),
      dateEnd: t.date_end,
      nowIso: oldIso,
      todayISO: '2026-12-02',
    });

    // First cycle on 2026-12-10 (> 2026-12-09 = date_end + 7d) runs purge immediately
    const s1 = await runLiveTrackingCycle({
      db,
      tournaments: [t],
      pushSender: createMockPushSender().sender,
      now: () => new Date('2026-12-10T10:00:00.000Z'),
    });
    expect(s1.pruned).toBe(1);
    expect(await db.prepare('SELECT id FROM live_contest_watches').first()).toBeNull();
    expect(await db.prepare('SELECT id FROM push_subscriptions').first()).toBeNull();
    expect(await db.prepare('SELECT slug FROM live_contest_states').first()).toBeNull();

    // Insert another expired watch/snapshot 1 hour later -> should NOT be purged yet (< 24h)
    const sub2 = await upsertPushSubscription(db, {
      endpoint: 'https://push.example/expired-sub-2',
      p256dh: 'k2',
      auth: 'a2',
      lang: 'eu',
      userAgent: null,
      nowIso: oldIso,
    });
    await upsertLiveWatch(db, {
      subscriptionId: sub2.id,
      slug: t.slug,
      sectionKey: 'main',
      pinnedPlayerKey: 'minor two',
      pinnedPlayerName: 'Minor Two',
      manageToken: 'tok-expired-2',
      needsBaseline: false,
      lastNotifiedEventKey: null,
      nowIso: oldIso,
    });
    await db
      .prepare("UPDATE live_contest_watches SET status = 'expired' WHERE manage_token = 'tok-expired-2'")
      .run();

    await runLiveTrackingCycle({
      db,
      tournaments: [t],
      pushSender: createMockPushSender().sender,
      now: () => new Date('2026-12-10T11:00:00.000Z'),
    });
    expect(
      await db
        .prepare("SELECT id FROM live_contest_watches WHERE manage_token = 'tok-expired-2'")
        .first(),
    ).not.toBeNull();

    // After 24h from the first purge (2026-12-11T10:00Z): purges again
    const s3 = await runLiveTrackingCycle({
      db,
      tournaments: [t],
      pushSender: createMockPushSender().sender,
      now: () => new Date('2026-12-11T10:00:00.000Z'),
    });
    expect(s3.pruned).toBe(1);
    expect(await db.prepare('SELECT id FROM live_contest_watches').first()).toBeNull();
    expect(await db.prepare('SELECT id FROM push_subscriptions').first()).toBeNull();
  });

  it('does not send or mutate send logs when dryRun is true', async () => {
    const { db } = openTestDb();
    const t = makeTournament();
    const nowIso = '2026-12-28T10:00:00.000Z';
    const sub = await upsertPushSubscription(db, {
      endpoint: 'https://push.example/dry',
      p256dh: 'k1',
      auth: 'a1',
      lang: 'eu',
      userAgent: null,
      nowIso,
    });
    await upsertLiveWatch(db, {
      subscriptionId: sub.id,
      slug: t.slug,
      sectionKey: 'main',
      pinnedPlayerKey: null,
      pinnedPlayerName: null,
      manageToken: 'tok-dry',
      needsBaseline: true,
      lastNotifiedEventKey: null,
      nowIso,
    });
    await persistLiveSnapshot(db, {
      slug: t.slug,
      sectionKey: 'main',
      provider: 'info64',
      sourceUrl: 'https://info64.org/i-donostiako-gazte',
      snapshot: makeSnapshot(),
      dateEnd: t.date_end,
      nowIso,
      todayISO: '2026-12-28',
    });

    const mockPush = createMockPushSender();
    const res = await fanOutLiveEvent(
      { db, tournaments: [t], pushSender: mockPush.sender, now: () => new Date(nowIso) },
      t.slug,
      'main',
      true,
    );
    expect(res).toEqual({ sent: 0, failed: 0, pruned: 0 });
    expect(mockPush.calls).toHaveLength(0);
    expect(await db.prepare('SELECT id FROM live_push_sends').first()).toBeNull();
    const watches = await listActiveWatchesForTarget(db, t.slug, 'main');
    expect(watches[0].needs_baseline).toBe(1);
    const state = await getLiveState(db, t.slug, 'main');
    expect(state?.last_fanned_out_event_key).toBeNull();
  });

  it('guards startLiveTrackingHeartbeat against overlapping ticks and clears interval on stop()', async () => {
    vi.useFakeTimers();
    const { db } = openTestDb();
    const t = makeTournament();
    const nowIso = '2026-12-28T10:00:00.000Z';
    const sub = await upsertPushSubscription(db, {
      endpoint: 'https://push.example/hb',
      p256dh: 'k1',
      auth: 'a1',
      lang: 'eu',
      userAgent: null,
      nowIso,
    });
    await upsertLiveWatch(db, {
      subscriptionId: sub.id,
      slug: t.slug,
      sectionKey: 'main',
      pinnedPlayerKey: null,
      pinnedPlayerName: null,
      manageToken: 'tok-hb',
      needsBaseline: false,
      lastNotifiedEventKey: null,
      nowIso,
    });

    let resolveFirstFetch!: (html: string) => void;
    let firstCall = true;
    const fetchHtml = vi.fn((url: string) => {
      if (firstCall) {
        firstCall = false;
        return new Promise<string>((resolve) => {
          resolveFirstFetch = resolve;
        });
      }
      if (url.endsWith('/standings')) return Promise.resolve(INFO64_STANDINGS_HTML);
      return Promise.resolve(INFO64_EMPTY_ROUND_HTML);
    });

    const handle = startLiveTrackingHeartbeat(
      {
        db,
        tournaments: [t],
        pushSender: createMockPushSender().sender,
        now: () => new Date(nowIso),
        fetchHtml,
      },
      1_000,
    );

    await vi.advanceTimersByTimeAsync(1_000);
    expect(fetchHtml).toHaveBeenCalledTimes(1);

    // Next ticks fire while first tick is still pending -> must NOT overlap
    await vi.advanceTimersByTimeAsync(2_000);
    expect(fetchHtml).toHaveBeenCalledTimes(1);

    // Finish first tick cleanly, then stop heartbeat before subsequent ticks
    resolveFirstFetch(makeInfo64Html({ totalRounds: 2, pairedRounds: {} }));
    await vi.advanceTimersByTimeAsync(50);
    const callsAfterFirstTick = fetchHtml.mock.calls.length;
    expect(callsAfterFirstTick).toBeGreaterThanOrEqual(2);
    handle.stop();

    await vi.advanceTimersByTimeAsync(5_000);
    expect(fetchHtml).toHaveBeenCalledTimes(callsAfterFirstTick);
  });

  it('records upstream fetch errors with exponential backoff and preserves cached snapshot_json', async () => {
    const { db } = openTestDb();
    const t = makeTournament();
    const now = new Date('2026-12-28T10:00:00.000Z');
    const sub = await upsertPushSubscription(db, {
      endpoint: 'https://push.example/err',
      p256dh: 'k1',
      auth: 'a1',
      lang: 'eu',
      userAgent: null,
      nowIso: now.toISOString(),
    });
    await upsertLiveWatch(db, {
      subscriptionId: sub.id,
      slug: t.slug,
      sectionKey: 'main',
      pinnedPlayerKey: null,
      pinnedPlayerName: null,
      manageToken: 'tok-err',
      needsBaseline: false,
      lastNotifiedEventKey: null,
      nowIso: now.toISOString(),
    });
    await persistLiveSnapshot(db, {
      slug: t.slug,
      sectionKey: 'main',
      provider: 'info64',
      sourceUrl: 'https://info64.org/i-donostiako-gazte',
      snapshot: makeSnapshot(),
      dateEnd: t.date_end,
      nowIso: now.toISOString(),
      todayISO: '2026-12-28',
      nextCheckAt: now.toISOString(),
    });

    const summary = await runLiveTrackingCycle({
      db,
      tournaments: [t],
      pushSender: createMockPushSender().sender,
      now: () => now,
      random: () => 0.5,
      fetchHtml: vi.fn(async () => {
        throw new Error('HTTP 502 from https://info64.org/secret-path');
      }),
    });

    expect(summary.checked).toBe(1);
    expect(summary.updated).toBe(0);
    const state = await getLiveState(db, t.slug, 'main');
    expect(state?.consecutive_errors).toBe(1);
    expect(state?.last_error).toBe('HTTP 502 from [redacted-url]');
    expect(state?.snapshot_json).not.toBeNull();
    expect(state?.next_check_at).toBe(new Date(now.getTime() + 10 * 60_000 + 30_000).toISOString());
  });
});
