import { afterEach, describe, expect, it } from 'vitest';
import {
  isLiveTrackingOpen,
  isLiveUiVisible,
  normalizePlayerKey,
  resolveLiveSources,
} from '../src/lib/live/sources';
import {
  claimLivePushSend,
  claimRetryablePushSends,
  countPendingRetriesForEvent,
  deleteLiveWatchAndOrphanSub,
  deletePushSubscriptionById,
  expireWatchesForTarget,
  findLiveWatchByEndpoint,
  findLiveWatchByManageToken,
  getLiveState,
  listActiveWatchesForTarget,
  listActiveWatchedTargets,
  markLiveEventFannedOut,
  markLivePushSendFailed,
  markLivePushSendSent,
  persistLiveSnapshot,
  purgeExpiredLiveData,
  reclaimStuckSendingRows,
  recordLiveFetchError,
  resolveNeedsBaselineWatches,
  updateLiveNextCheckAt,
  updateLiveWatchPin,
  updateWatchLastNotified,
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
    source_url: null,
    bases_url: null,
    chess_results_url: 'https://s4.chess-results.com/tnr123456.aspx?lan=2&SNode=S0',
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
    sourceUrl: 'https://info64.org/donosti-sub18',
    fetchedAt: '2026-12-29T10:00:00.000Z',
    totalRounds: 5,
    currentRound: 4,
    currentRoundComplete: false,
    isFinal: false,
    pairings: [
      {
        board: 1,
        whiteName: 'Larrañaga Urcelay, Julen',
        whiteKey: 'larranaga urcelay julen',
        whitePoints: '3.0',
        whiteElo: 1850,
        blackName: 'Koroteev, Mikhail',
        blackKey: 'koroteev mikhail',
        blackPoints: '3.0',
        blackElo: 1820,
        result: null,
        isBye: false,
      },
    ],
    previousRound: 3,
    previousResults: [],
    standings: [],
    players: [
      { playerKey: 'larranaga urcelay julen', name: 'Larrañaga Urcelay, Julen', rank: 1, elo: 1850, club: 'Gros' },
      { playerKey: 'koroteev mikhail', name: 'Koroteev, Mikhail', rank: 2, elo: 1820, club: 'Easo' },
    ],
    ...overrides,
  };
}

describe('live sources helpers', () => {
  it('normalizes player keys across accents, commas, hyphens, and whitespace', () => {
    expect(normalizePlayerKey('Larrañaga Urcelay, Julen')).toBe('larranaga urcelay julen');
    expect(normalizePlayerKey('Larrañaga Urcelay, Julen')).toBe(
      normalizePlayerKey('Larranaga Urcelay Julen'),
    );
    expect(normalizePlayerKey('  O’Brien-García,  Iñigo  ')).toBe('o brien garcia inigo');
  });

  it('skips team tournaments, info64 team URLs, and chess-results art=46 URLs', () => {
    expect(
      resolveLiveSources(
        makeTournament({
          field_stats: {
            participants_count: 16,
            participants_unit: 'teams',
            fide_federated_pct: null,
            fide_elo_pct: null,
            elo_avg: null,
            elo_min: null,
            elo_max: null,
            checked_at: '2026-12-29T00:00:00Z',
          },
        }),
      ),
    ).toEqual([]);

    expect(
      resolveLiveSources(
        makeTournament({
          chess_results_url: 'https://info64.org/team/liga-vasca-2026',
          source_url: 'https://info64.org/team/liga-vasca-2026',
        }),
      ),
    ).toEqual([]);

    expect(
      resolveLiveSources(
        makeTournament({
          chess_results_url: 'https://s2.chess-results.com/tnr999999.aspx?lan=2&art=46&SNode=S0',
          source_url: 'https://info64.org/should-not-override-team',
        }),
      ),
    ).toEqual([]);
  });

  it('resolves single-section chess-results (normalized) and info64 source_url fallback with sectionKey main', () => {
    const cr = resolveLiveSources(makeTournament());
    expect(cr).toEqual([
      {
        sectionKey: 'main',
        label: 'Main',
        provider: 'chess-results',
        sourceUrl: 'https://chess-results.com/tnr123456.aspx?lan=2',
      },
    ]);

    const info64Fallback = resolveLiveSources(
      makeTournament({
        chess_results_url: 'https://drive.google.com/file/d/abc/view',
        source_url: 'http://info64.org/donosti-sub18/standings?foo=1#top',
      }),
    );
    expect(info64Fallback).toEqual([
      {
        sectionKey: 'main',
        label: 'Main',
        provider: 'info64',
        sourceUrl: 'https://info64.org/donosti-sub18',
      },
    ]);

    const info64RoundSubpath = resolveLiveSources(
      makeTournament({
        chess_results_url: 'https://info64.org/donosti-sub18/4',
      }),
    );
    expect(info64RoundSubpath[0].sourceUrl).toBe('https://info64.org/donosti-sub18');

    const wwwCr = resolveLiveSources(
      makeTournament({
        chess_results_url: 'http://www.chess-results.com/tnr777.aspx?lan=2',
      }),
    );
    expect(wwwCr[0].sourceUrl).toBe('https://chess-results.com/tnr777.aspx?lan=2');

    // Reject uppercase ART=46 and non-tnr chess-results URLs
    expect(
      resolveLiveSources(makeTournament({ chess_results_url: 'https://chess-results.com/tnr777.aspx?ART=46' })),
    ).toEqual([]);
    expect(
      resolveLiveSources(makeTournament({ chess_results_url: 'https://chess-results.com/default.aspx' })),
    ).toEqual([]);
  });

  it('resolves deterministic unique sectionKeys for multi-section events', () => {
    const sources = resolveLiveSources(
      makeTournament({
        field_stats: {
          participants_count: 80,
          fide_federated_pct: null,
          fide_elo_pct: null,
          elo_avg: null,
          elo_min: null,
          elo_max: null,
          checked_at: '2026-12-29T00:00:00Z',
          sections: [
            {
              label: 'Sub-18',
              participants_count: 20,
              chess_results_url: 'https://s3.chess-results.com/tnr100.aspx?lan=2&SNode=S0',
            },
            {
              label: 'Sub-18',
              participants_count: 20,
              chess_results_url: 'https://info64.org/sub-18-grupo-b',
            },
            {
              label: '!!!',
              participants_count: 20,
              chess_results_url: 'https://info64.org/open-c',
            },
            {
              label: 'Teams',
              participants_count: 20,
              chess_results_url: 'https://info64.org/team/ignored',
            },
          ],
        },
      }),
    );

    expect(sources).toEqual([
      {
        sectionKey: 'sub-18',
        label: 'Sub-18',
        provider: 'chess-results',
        sourceUrl: 'https://chess-results.com/tnr100.aspx?lan=2',
      },
      {
        sectionKey: 'sec-1',
        label: 'Sub-18',
        provider: 'info64',
        sourceUrl: 'https://info64.org/sub-18-grupo-b',
      },
      {
        sectionKey: 'sec-2',
        label: '!!!',
        provider: 'info64',
        sourceUrl: 'https://info64.org/open-c',
      },
    ]);
  });

  it('checks live UI visibility window [date_start - 1d, date_end + 7d]', () => {
    const t = { date_start: '2026-12-28', date_end: '2026-12-30' };
    expect(isLiveUiVisible(t, '2026-12-26')).toBe(false);
    expect(isLiveUiVisible(t, '2026-12-27')).toBe(true);
    expect(isLiveUiVisible(t, '2027-01-06')).toBe(true);
    expect(isLiveUiVisible(t, '2027-01-07')).toBe(false);
  });

  it('checks live tracking open state against final_detected_at and date_end + 1d', () => {
    const t = { date_end: '2026-12-30' };
    expect(isLiveTrackingOpen(t, null, '2026-12-31')).toBe(true);
    expect(isLiveTrackingOpen(t, null, '2027-01-01')).toBe(false);
    expect(isLiveTrackingOpen(t, { final_detected_at: null }, '2026-12-31')).toBe(true);
    expect(
      isLiveTrackingOpen(t, { final_detected_at: '2026-12-30T19:00:00.000Z' }, '2026-12-30'),
    ).toBe(false);
  });
});

describe('live SQLite store', () => {
  let handle: SqliteDbHandle | null = null;

  afterEach(() => {
    handle?.close();
    handle = null;
  });

  function openDb() {
    handle = openSqliteDatabase(':memory:');
    return handle.db;
  }

  it('persists snapshots monotonically, leaves last_fanned_out_event_key untouched, rejects bye-only rounds, and refuses premature final_standings', async () => {
    const db = openDb();

    // Bye-only round 1 must not advance highest_paired_round or latest_event_key
    const byeRes = await persistLiveSnapshot(db, {
      slug: 'ev-1',
      sectionKey: 'main',
      provider: 'info64',
      sourceUrl: 'https://info64.org/ev-1',
      dateEnd: '2026-12-30',
      todayISO: '2026-12-28',
      nowIso: '2026-12-28T09:00:00.000Z',
      snapshot: makeSnapshot({
        currentRound: 1,
        pairings: [
          {
            board: 1,
            whiteName: 'Solo, Player',
            whiteKey: 'solo player',
            whitePoints: '0.0',
            whiteElo: null,
            blackName: null,
            blackKey: null,
            blackPoints: null,
            blackElo: null,
            result: '=',
            isBye: true,
          },
        ],
      }),
    });
    expect(byeRes.isNewRound).toBe(false);
    expect(byeRes.isNewFinal).toBe(false);
    expect(byeRes.advancedEventKey).toBeNull();
    expect(byeRes.state.highest_paired_round).toBe(0);
    expect(byeRes.state.latest_event_key).toBeNull();

    // Round 4 advances latest_event_key while leaving last_fanned_out_event_key null
    const r4 = await persistLiveSnapshot(db, {
      slug: 'ev-1',
      sectionKey: 'main',
      provider: 'info64',
      sourceUrl: 'https://info64.org/ev-1',
      dateEnd: '2026-12-30',
      todayISO: '2026-12-29',
      nowIso: '2026-12-29T10:00:00.000Z',
      nextCheckAt: '2026-12-29T10:45:00.000Z',
      declaredTotalRounds: 5,
      snapshot: makeSnapshot({ currentRound: 4 }),
    });
    expect(r4.isNewRound).toBe(true);
    expect(r4.isNewFinal).toBe(false);
    expect(r4.advancedEventKey).toBe('round_pairings:4');
    expect(r4.state.highest_paired_round).toBe(4);
    expect(r4.state.latest_event_key).toBe('round_pairings:4');
    expect(r4.state.last_fanned_out_event_key).toBeNull();
    expect(r4.state.round_detected_at).toBe('2026-12-29T10:00:00.000Z');
    expect(r4.state.declared_total_rounds).toBe(5);
    expect(r4.state.next_check_at).toBe('2026-12-29T10:45:00.000Z');

    await markLiveEventFannedOut(db, 'ev-1', 'main', 'round_pairings:4', '2026-12-29T10:01:00.000Z');

    // Regressing snapshot (round 3) must not regress highest_paired_round or latest_event_key
    const r3 = await persistLiveSnapshot(db, {
      slug: 'ev-1',
      sectionKey: 'main',
      provider: 'info64',
      sourceUrl: 'https://info64.org/ev-1',
      dateEnd: '2026-12-30',
      todayISO: '2026-12-29',
      nowIso: '2026-12-29T10:05:00.000Z',
      snapshot: makeSnapshot({ currentRound: 3 }),
    });
    expect(r3.isNewRound).toBe(false);
    expect(r3.advancedEventKey).toBeNull();
    expect(r3.state.highest_paired_round).toBe(4);
    expect(r3.state.latest_event_key).toBe('round_pairings:4');
    expect(r3.state.last_fanned_out_event_key).toBe('round_pairings:4');

    // Round 5 bye-only must not advance from 4
    const r5Bye = await persistLiveSnapshot(db, {
      slug: 'ev-1',
      sectionKey: 'main',
      provider: 'info64',
      sourceUrl: 'https://info64.org/ev-1',
      dateEnd: '2026-12-30',
      todayISO: '2026-12-29',
      nowIso: '2026-12-29T10:10:00.000Z',
      snapshot: makeSnapshot({
        currentRound: 5,
        pairings: [
          {
            board: 1,
            whiteName: 'Bye, Player',
            whiteKey: 'bye player',
            whitePoints: '1.0',
            whiteElo: null,
            blackName: null,
            blackKey: null,
            blackPoints: null,
            blackElo: null,
            result: '=',
            isBye: true,
          },
        ],
      }),
    });
    expect(r5Bye.isNewRound).toBe(false);
    expect(r5Bye.state.highest_paired_round).toBe(4);
    expect(r5Bye.state.latest_event_key).toBe('round_pairings:4');

    // final_standings before dateEnd must be refused
    const earlyFinal = await persistLiveSnapshot(db, {
      slug: 'ev-1',
      sectionKey: 'main',
      provider: 'info64',
      sourceUrl: 'https://info64.org/ev-1',
      dateEnd: '2026-12-30',
      todayISO: '2026-12-29',
      nowIso: '2026-12-29T12:00:00.000Z',
      snapshot: makeSnapshot({ currentRound: 5, isFinal: true, currentRoundComplete: true }),
    });
    expect(earlyFinal.isNewFinal).toBe(false);
    expect(earlyFinal.state.final_detected_at).toBeNull();
    expect(earlyFinal.state.latest_event_key).toBe('round_pairings:5');
    expect(earlyFinal.state.last_fanned_out_event_key).toBe('round_pairings:4');
    expect(JSON.parse(earlyFinal.state.snapshot_json!).isFinal).toBe(false);

    // final_standings on dateEnd succeeds and preserves last_fanned_out_event_key
    const finalOk = await persistLiveSnapshot(db, {
      slug: 'ev-1',
      sectionKey: 'main',
      provider: 'info64',
      sourceUrl: 'https://info64.org/ev-1',
      dateEnd: '2026-12-30',
      todayISO: '2026-12-30',
      nowIso: '2026-12-30T18:00:00.000Z',
      snapshot: makeSnapshot({ currentRound: 5, isFinal: true, currentRoundComplete: true }),
    });
    expect(finalOk.isNewFinal).toBe(true);
    expect(finalOk.advancedEventKey).toBe('final_standings:5');
    expect(finalOk.state.final_detected_at).toBe('2026-12-30T18:00:00.000Z');
    expect(finalOk.state.latest_event_key).toBe('final_standings:5');
    expect(finalOk.state.last_fanned_out_event_key).toBe('round_pairings:4');

    // Post-final round update must not overwrite latest_event_key, round_detected_at, or next_check_at when omitted
    const postFinalRound = await persistLiveSnapshot(db, {
      slug: 'ev-1',
      sectionKey: 'main',
      provider: 'info64',
      sourceUrl: 'https://info64.org/ev-1',
      dateEnd: '2026-12-30',
      todayISO: '2026-12-30',
      nowIso: '2026-12-30T19:00:00.000Z',
      declaredTotalRounds: null,
      snapshot: makeSnapshot({ currentRound: 6, isFinal: false }),
    });
    expect(postFinalRound.state.latest_event_key).toBe('final_standings:5');
    expect(postFinalRound.state.declared_total_rounds).toBe(5);
    expect(postFinalRound.state.next_check_at).toBe('2026-12-29T10:45:00.000Z');
    expect(postFinalRound.state.round_detected_at).toBe('2026-12-29T12:00:00.000Z');

    // Monotonic markLiveEventFannedOut / updateWatchLastNotified never regress
    await markLiveEventFannedOut(db, 'ev-1', 'main', 'final_standings:5', '2026-12-30T18:05:00.000Z');
    await markLiveEventFannedOut(db, 'ev-1', 'main', 'round_pairings:4', '2026-12-30T18:06:00.000Z');
    expect((await getLiveState(db, 'ev-1', 'main'))?.last_fanned_out_event_key).toBe('final_standings:5');

    // Concurrent older + newer persistLiveSnapshot calls preserve newer event key and snapshot
    await Promise.all([
      persistLiveSnapshot(db, {
        slug: 'ev-race',
        sectionKey: 'main',
        provider: 'info64',
        sourceUrl: 'https://info64.org/ev-race',
        dateEnd: '2026-12-30',
        todayISO: '2026-12-29',
        nowIso: '2026-12-29T11:00:00.000Z',
        snapshot: makeSnapshot({ currentRound: 4 }),
      }),
      persistLiveSnapshot(db, {
        slug: 'ev-race',
        sectionKey: 'main',
        provider: 'info64',
        sourceUrl: 'https://info64.org/ev-race',
        dateEnd: '2026-12-30',
        todayISO: '2026-12-29',
        nowIso: '2026-12-29T11:00:01.000Z',
        snapshot: makeSnapshot({ currentRound: 3 }),
      }),
    ]);
    const raceState = await getLiveState(db, 'ev-race', 'main');
    expect(raceState?.highest_paired_round).toBe(4);
    expect(raceState?.latest_event_key).toBe('round_pairings:4');
    expect(JSON.parse(raceState!.snapshot_json!).currentRound).toBe(4);
  });

  it('increments consecutive_errors without overwriting existing snapshot_json', async () => {
    const db = openDb();
    await persistLiveSnapshot(db, {
      slug: 'ev-err',
      sectionKey: 'main',
      provider: 'chess-results',
      sourceUrl: 'https://chess-results.com/tnr1.aspx?lan=2',
      dateEnd: '2026-12-30',
      todayISO: '2026-12-29',
      nowIso: '2026-12-29T10:00:00.000Z',
      snapshot: makeSnapshot({ provider: 'chess-results', currentRound: 2 }),
    });
    const before = await getLiveState(db, 'ev-err', 'main');

    const err1 = await recordLiveFetchError(db, {
      slug: 'ev-err',
      sectionKey: 'main',
      provider: 'chess-results',
      sourceUrl: 'https://chess-results.com/tnr1.aspx?lan=2',
      error: 'Serverfehler',
      nowIso: '2026-12-29T10:10:00.000Z',
      nextCheckAt: '2026-12-29T10:20:00.000Z',
    });
    expect(err1.consecutive_errors).toBe(1);
    expect(err1.last_error).toBe('Serverfehler');
    expect(err1.snapshot_json).toBe(before?.snapshot_json);

    const err2 = await recordLiveFetchError(db, {
      slug: 'ev-err',
      sectionKey: 'main',
      provider: 'chess-results',
      sourceUrl: 'https://chess-results.com/tnr1.aspx?lan=2',
      error: 'Timeout',
      nowIso: '2026-12-29T10:20:00.000Z',
      nextCheckAt: '2026-12-29T10:40:00.000Z',
    });
    expect(err2.consecutive_errors).toBe(2);
    expect(err2.last_error).toBe('Timeout');
    expect(err2.snapshot_json).toBe(before?.snapshot_json);

    await updateLiveNextCheckAt(db, 'ev-err', 'main', '2026-12-29T11:00:00.000Z', '2026-12-29T10:21:00.000Z');
    expect((await getLiveState(db, 'ev-err', 'main'))?.next_check_at).toBe('2026-12-29T11:00:00.000Z');
  });

  it('supports subscription/watch CRUD, baseline resolution, push send claims, stuck row recovery, and orphan deletion', async () => {
    const db = openDb();
    const sub = await upsertPushSubscription(db, {
      endpoint: 'https://push.example.com/sub-1',
      p256dh: 'p256dh-1',
      auth: 'auth-1',
      lang: 'eu',
      userAgent: 'TestBrowser',
      nowIso: '2026-12-28T08:00:00.000Z',
    });

    const w1 = await upsertLiveWatch(db, {
      subscriptionId: sub.id,
      slug: 'ev-1',
      sectionKey: 'main',
      pinnedPlayerKey: null,
      pinnedPlayerName: null,
      manageToken: 'tok-1',
      needsBaseline: true,
      lastNotifiedEventKey: null,
      nowIso: '2026-12-28T08:00:00.000Z',
    });

    expect(await listActiveWatchedTargets(db)).toEqual([{ slug: 'ev-1', sectionKey: 'main' }]);
    expect((await findLiveWatchByManageToken(db, 'tok-1'))?.id).toBe(w1.id);
    expect((await findLiveWatchByEndpoint(db, sub.endpoint, 'ev-1', 'main'))?.lang).toBe('eu');

    expect(
      await updateLiveWatchPin(db, 'tok-1', {
        pinnedPlayerKey: 'larranaga urcelay julen',
        pinnedPlayerName: 'Larrañaga Urcelay, Julen',
        lang: 'es',
        nowIso: '2026-12-28T08:05:00.000Z',
      }),
    ).toBe(true);
    expect((await findLiveWatchByEndpoint(db, sub.endpoint, 'ev-1', 'main'))?.lang).toBe('es');
    expect((await listActiveWatchesForTarget(db, 'ev-1', 'main'))[0].pinned_player_name).toBe(
      'Larrañaga Urcelay, Julen',
    );

    // Pre-R1 baseline resolution keeps last_notified_event_key null so Round 1 still notifies
    expect(
      await resolveNeedsBaselineWatches(db, {
        slug: 'ev-1',
        sectionKey: 'main',
        dateStart: '2026-12-28',
        todayISO: '2026-12-28',
        currentRound: 1,
        latestEventKey: 'round_pairings:1',
        nowIso: '2026-12-28T09:00:00.000Z',
      }),
    ).toBe(1);
    const afterPreR1 = await findLiveWatchByManageToken(db, 'tok-1');
    expect(afterPreR1?.needs_baseline).toBe(0);
    expect(afterPreR1?.last_notified_event_key).toBeNull();

    // Mid-tournament baseline resolution seeds last_notified_event_key
    const sub2 = await upsertPushSubscription(db, {
      endpoint: 'https://push.example.com/sub-2',
      p256dh: 'p256dh-2',
      auth: 'auth-2',
      lang: 'eu',
      userAgent: null,
      nowIso: '2026-12-29T09:00:00.000Z',
    });
    await upsertLiveWatch(db, {
      subscriptionId: sub2.id,
      slug: 'ev-1',
      sectionKey: 'main',
      pinnedPlayerKey: null,
      pinnedPlayerName: null,
      manageToken: 'tok-2',
      needsBaseline: true,
      lastNotifiedEventKey: null,
      nowIso: '2026-12-29T09:00:00.000Z',
    });
    await resolveNeedsBaselineWatches(db, {
      slug: 'ev-1',
      sectionKey: 'main',
      dateStart: '2026-12-28',
      todayISO: '2026-12-29',
      currentRound: 2,
      latestEventKey: 'round_pairings:2',
      nowIso: '2026-12-29T09:05:00.000Z',
    });
    const afterMid = await findLiveWatchByManageToken(db, 'tok-2');
    expect(afterMid?.needs_baseline).toBe(0);
    expect(afterMid?.last_notified_event_key).toBe('round_pairings:2');

    // Claiming push send is idempotent via INSERT OR IGNORE
    expect(await claimLivePushSend(db, w1.id, 'round_pairings:1', '2026-12-28T09:00:00.000Z')).toBe(true);
    expect(await claimLivePushSend(db, w1.id, 'round_pairings:1', '2026-12-28T09:00:05.000Z')).toBe(false);
    expect(await countPendingRetriesForEvent(db, 'ev-1', 'main', 'round_pairings:1')).toBe(1);

    // Stuck sending row reclaimed after staleBeforeIso
    expect(
      await reclaimStuckSendingRows(db, '2026-12-28T09:05:00.000Z', 3, '2026-12-28T09:10:00.000Z'),
    ).toBe(1);
    const retried = await claimRetryablePushSends(db, '2026-12-28T09:10:00.000Z', 3);
    expect(retried).toHaveLength(1);
    expect(retried[0].attempts).toBe(2);
    expect(retried[0].status).toBe('sending');

    await markLivePushSendFailed(
      db,
      w1.id,
      'round_pairings:1',
      '503',
      '2026-12-28T09:20:00.000Z',
      '2026-12-28T09:10:01.000Z',
    );
    expect(await countPendingRetriesForEvent(db, 'ev-1', 'main', 'round_pairings:1')).toBe(1);
    await markLivePushSendSent(db, w1.id, 'round_pairings:1', '2026-12-28T09:21:00.000Z');
    await updateWatchLastNotified(db, w1.id, 'final_standings:5', '2026-12-28T09:21:00.000Z');
    await updateWatchLastNotified(db, w1.id, 'round_pairings:4', '2026-12-28T09:22:00.000Z');
    expect((await findLiveWatchByManageToken(db, 'tok-1'))?.last_notified_event_key).toBe('final_standings:5');
    expect(await countPendingRetriesForEvent(db, 'ev-1', 'main', 'round_pairings:1')).toBe(0);

    // Re-subscribing during an outage preserves existing manage_token and seeded baseline
    const reSub = await upsertLiveWatch(db, {
      subscriptionId: sub2.id,
      slug: 'ev-1',
      sectionKey: 'main',
      pinnedPlayerKey: null,
      pinnedPlayerName: null,
      manageToken: 'tok-should-not-replace',
      needsBaseline: true,
      lastNotifiedEventKey: null,
      nowIso: '2026-12-29T09:10:00.000Z',
    });
    expect(reSub.manage_token).toBe('tok-2');
    expect(reSub.last_notified_event_key).toBe('round_pairings:2');

    // claimRetryablePushSends skips future, null, and expired watches
    expect(await claimLivePushSend(db, reSub.id, 'round_pairings:3', '2026-12-29T09:10:00.000Z')).toBe(true);
    await markLivePushSendFailed(db, reSub.id, 'round_pairings:3', '503', '2026-12-29T10:00:00.000Z', '2026-12-29T09:10:00.000Z');
    expect(await claimRetryablePushSends(db, '2026-12-29T09:15:00.000Z', 3)).toHaveLength(0);

    await expireWatchesForTarget(db, 'ev-1', 'main', '2026-12-30T20:00:00.000Z');
    expect(await claimRetryablePushSends(db, '2026-12-30T20:01:00.000Z', 3)).toHaveLength(0);
    expect(await listActiveWatchedTargets(db)).toEqual([]);

    // reclaimStuckSendingRows marks maxAttempts rows terminally failed (next_retry_at NULL)
    const wTemp = await upsertLiveWatch(db, {
      subscriptionId: sub.id,
      slug: 'ev-stuck',
      sectionKey: 'main',
      pinnedPlayerKey: null,
      pinnedPlayerName: null,
      manageToken: 'tok-stuck',
      needsBaseline: false,
      lastNotifiedEventKey: null,
      nowIso: '2026-12-30T20:00:00.000Z',
    });
    await claimLivePushSend(db, wTemp.id, 'round_pairings:1', '2026-12-30T20:00:00.000Z');
    await db
      .prepare("UPDATE live_push_sends SET attempts = 3 WHERE watch_id = ? AND event_key = 'round_pairings:1'")
      .bind(wTemp.id)
      .run();
    expect(await reclaimStuckSendingRows(db, '2026-12-30T20:05:00.000Z', 3, '2026-12-30T20:06:00.000Z')).toBe(0);
    const stuckRow = await db
      .prepare("SELECT next_retry_at FROM live_push_sends WHERE watch_id = ? AND event_key = 'round_pairings:1'")
      .bind(wTemp.id)
      .first<{ next_retry_at: string | null }>();
    expect(stuckRow?.next_retry_at).toBeNull();

    // deleteLiveWatchAndOrphanSub keeps shared subscription while another watch remains
    await deleteLiveWatchAndOrphanSub(db, wTemp.id, sub.id);
    expect(await db.prepare('SELECT id FROM push_subscriptions WHERE id = ?').bind(sub.id).first()).toEqual({ id: sub.id });

    await deleteLiveWatchAndOrphanSub(db, w1.id, sub.id);
    const subCheck = await db.prepare('SELECT id FROM push_subscriptions WHERE id = ?').bind(sub.id).first();
    expect(subCheck).toBeNull();

    expect(
      await updateLiveWatchPin(db, 'missing-token', {
        pinnedPlayerKey: null,
        pinnedPlayerName: null,
        nowIso: '2026-12-30T20:10:00.000Z',
      }),
    ).toBe(false);

    await deletePushSubscriptionById(db, sub2.id);
    const w2Check = await findLiveWatchByManageToken(db, 'tok-2');
    expect(w2Check).toBeNull();
  });

  it('purges expired watches (including minor names), cascaded send logs, orphan subscriptions, and snapshots strictly past date_end + 7d', async () => {
    const db = openDb();
    const expiredT = makeTournament({ slug: 'ev-expired', date_start: '2026-12-10', date_end: '2026-12-12' });
    const boundaryT = makeTournament({ slug: 'ev-boundary', date_start: '2026-12-11', date_end: '2026-12-13' });
    const activeT = makeTournament({ slug: 'ev-active', date_start: '2026-12-20', date_end: '2026-12-21' });
    // todayISO = 2026-12-20 -> expiredT ended 8d ago (PURGE), boundaryT ended 7d ago (KEEP)

    for (const t of [expiredT, boundaryT, activeT]) {
      await persistLiveSnapshot(db, {
        slug: t.slug,
        sectionKey: 'main',
        provider: 'info64',
        sourceUrl: `https://info64.org/${t.slug}`,
        dateEnd: t.date_end,
        todayISO: t.date_end,
        nowIso: `${t.date_end}T18:00:00.000Z`,
        snapshot: makeSnapshot(),
      });
    }

    const orphanSub = await upsertPushSubscription(db, {
      endpoint: 'https://push.example.com/orphan',
      p256dh: 'p1',
      auth: 'a1',
      lang: 'eu',
      userAgent: null,
      nowIso: '2026-12-10T09:00:00.000Z',
    });
    const sharedSub = await upsertPushSubscription(db, {
      endpoint: 'https://push.example.com/shared',
      p256dh: 'p2',
      auth: 'a2',
      lang: 'es',
      userAgent: null,
      nowIso: '2026-12-10T09:00:00.000Z',
    });

    const wExpired = await upsertLiveWatch(db, {
      subscriptionId: orphanSub.id,
      slug: expiredT.slug,
      sectionKey: 'main',
      pinnedPlayerKey: 'txiki jokalari',
      pinnedPlayerName: 'Txiki, Jokalari',
      manageToken: 'tok-exp-1',
      needsBaseline: false,
      lastNotifiedEventKey: null,
      nowIso: '2026-12-10T09:00:00.000Z',
    });
    const wExpiredShared = await upsertLiveWatch(db, {
      subscriptionId: sharedSub.id,
      slug: expiredT.slug,
      sectionKey: 'main',
      pinnedPlayerKey: 'beste bat',
      pinnedPlayerName: 'Beste, Bat',
      manageToken: 'tok-exp-2',
      needsBaseline: false,
      lastNotifiedEventKey: null,
      nowIso: '2026-12-10T09:00:00.000Z',
    });
    await upsertLiveWatch(db, {
      subscriptionId: sharedSub.id,
      slug: boundaryT.slug,
      sectionKey: 'main',
      pinnedPlayerKey: 'muga jokalari',
      pinnedPlayerName: 'Muga, Jokalari',
      manageToken: 'tok-bnd',
      needsBaseline: false,
      lastNotifiedEventKey: null,
      nowIso: '2026-12-11T09:00:00.000Z',
    });
    await upsertLiveWatch(db, {
      subscriptionId: sharedSub.id,
      slug: activeT.slug,
      sectionKey: 'main',
      pinnedPlayerKey: null,
      pinnedPlayerName: null,
      manageToken: 'tok-act',
      needsBaseline: false,
      lastNotifiedEventKey: null,
      nowIso: '2026-12-20T09:00:00.000Z',
    });

    await claimLivePushSend(db, wExpired.id, 'final_standings:5', '2026-12-12T18:00:00.000Z');
    await claimLivePushSend(db, wExpiredShared.id, 'final_standings:5', '2026-12-12T18:00:00.000Z');
    await expireWatchesForTarget(db, expiredT.slug, 'main', '2026-12-12T19:00:00.000Z');
    await expireWatchesForTarget(db, boundaryT.slug, 'main', '2026-12-13T19:00:00.000Z');

    // Brand-new orphan subscription within 10m grace window must survive purge
    const freshOrphanSub = await upsertPushSubscription(db, {
      endpoint: 'https://push.example.com/fresh-orphan',
      p256dh: 'pf',
      auth: 'af',
      lang: 'eu',
      userAgent: null,
      nowIso: '2026-12-20T09:58:00.000Z',
    });

    const result = await purgeExpiredLiveData(
      db,
      [expiredT, boundaryT, activeT],
      '2026-12-20',
      '2026-12-20T10:00:00.000Z',
    );
    expect(result).toEqual({
      deletedWatches: 2,
      deletedSubscriptions: 1,
      clearedStates: 1,
    });
    expect(
      await db.prepare('SELECT id FROM push_subscriptions WHERE id = ?').bind(freshOrphanSub.id).first(),
    ).toEqual({ id: freshOrphanSub.id });

    // Expired watches, send logs, orphan sub, and expired state row are gone
    expect(await findLiveWatchByManageToken(db, 'tok-exp-1')).toBeNull();
    expect(await findLiveWatchByManageToken(db, 'tok-exp-2')).toBeNull();
    expect(
      await db.prepare('SELECT COUNT(*) AS c FROM live_push_sends WHERE watch_id IN (?, ?)').bind(wExpired.id, wExpiredShared.id).first<{ c: number }>(),
    ).toEqual({ c: 0 });
    expect(
      await db.prepare('SELECT id FROM push_subscriptions WHERE id = ?').bind(orphanSub.id).first(),
    ).toBeNull();
    expect(await getLiveState(db, expiredT.slug, 'main')).toBeNull();

    // Shared sub, boundary (date_end + 7d), and active tournament data are preserved
    expect(
      await db.prepare('SELECT id FROM push_subscriptions WHERE id = ?').bind(sharedSub.id).first(),
    ).toEqual({ id: sharedSub.id });
    expect((await findLiveWatchByManageToken(db, 'tok-bnd'))?.pinned_player_name).toBe('Muga, Jokalari');
    expect((await getLiveState(db, boundaryT.slug, 'main'))?.snapshot_json).not.toBeNull();
    expect((await getLiveState(db, activeT.slug, 'main'))?.snapshot_json).not.toBeNull();
  });
});
