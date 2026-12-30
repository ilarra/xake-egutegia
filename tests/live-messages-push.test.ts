import { describe, expect, it, vi } from 'vitest';
import type { sendNotification as SendNotificationFn } from 'web-push';
import { buildLivePushPayload } from '../src/lib/live/messages';
import { createWebPushSender, readVapidConfigFromEnv } from '../src/lib/live/push';
import type { LiveContestSnapshot, LivePushPayload } from '../src/lib/live/types';

function makeSnapshot(overrides: Partial<LiveContestSnapshot> = {}): LiveContestSnapshot {
  return {
    provider: 'chess-results',
    sourceUrl: 'https://chess-results.com/tnr123456.aspx?lan=2',
    fetchedAt: '2026-12-29T15:00:00.000Z',
    totalRounds: 5,
    currentRound: 4,
    currentRoundComplete: false,
    isFinal: false,
    pairings: [
      {
        board: 7,
        whiteName: 'Larranaga Urcelay, Julen',
        whiteKey: 'larranaga urcelay julen',
        whitePoints: '1.5',
        whiteElo: 1450,
        blackName: 'Koroteev, Mikhail',
        blackKey: 'koroteev mikhail',
        blackPoints: '1.5',
        blackElo: 1480,
        result: null,
        isBye: false,
      },
      {
        board: 8,
        whiteName: 'Bye Player, One',
        whiteKey: 'bye player one',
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
    previousRound: 3,
    previousResults: [],
    standings: [
      {
        pos: 1,
        playerKey: 'odriozola coscolin dani',
        name: 'Odriozola Coscolin, Dani',
        points: '3.0',
        tiebreak: '10.5',
        elo: 1800,
        club: 'Gros XT',
      },
      {
        pos: 3,
        playerKey: 'larranaga urcelay julen',
        name: 'Larranaga Urcelay, Julen',
        points: '2.5',
        tiebreak: '8.0',
        elo: 1450,
        club: 'Easo',
      },
    ],
    players: [],
    ...overrides,
  };
}

function makeBoards(count: number): LiveContestSnapshot['pairings'] {
  return Array.from({ length: count }, (_, idx) => ({
    board: idx + 1,
    whiteName: `White ${idx + 1}`,
    whiteKey: `white ${idx + 1}`,
    whitePoints: '1.0',
    whiteElo: 1500,
    blackName: `Black ${idx + 1}`,
    blackKey: `black ${idx + 1}`,
    blackPoints: '1.0',
    blackElo: 1500,
    result: null,
    isBye: false,
  }));
}

function makeStandings(count: number): LiveContestSnapshot['standings'] {
  return Array.from({ length: count }, (_, idx) => ({
    pos: idx + 1,
    playerKey: `player ${idx + 1}`,
    name: `Player ${idx + 1}`,
    points: '3.0',
    tiebreak: '9.0',
    elo: 1500,
    club: null,
  }));
}

const SLUG = '2026-12-28-i-donostiako-gazte-sub-18-txapelketa';
const TITLE = 'I Donostiako Gazte Sub-18';

describe('buildLivePushPayload', () => {
  it('formats pinned player playing White in EU', () => {
    const payload = buildLivePushPayload({
      slug: SLUG,
      sectionKey: 'main',
      title: TITLE,
      lang: 'eu',
      eventType: 'round_pairings',
      round: 4,
      snapshot: makeSnapshot(),
      pinnedPlayerKey: 'larranaga urcelay julen',
      pinnedPlayerName: 'Larranaga Urcelay, Julen',
    });

    expect(payload).toEqual({
      title: 'I Donostiako Gazte Sub-18 — R4',
      body: '7. mahaia (Zuriak): Larranaga Urcelay, Julen (1.5) vs Koroteev, Mikhail (1.5)',
      url: `/t/${SLUG}?from=push&push_event=round_pairings#live`,
      tag: `live:${SLUG}:main`,
    });
  });

  it('formats pinned player playing Black in ES', () => {
    const payload = buildLivePushPayload({
      slug: SLUG,
      sectionKey: 'main',
      title: TITLE,
      lang: 'es',
      eventType: 'round_pairings',
      round: 4,
      snapshot: makeSnapshot({
        pairings: [
          {
            board: 7,
            whiteName: 'Koroteev, Mikhail',
            whiteKey: 'koroteev mikhail',
            whitePoints: '1.5',
            whiteElo: 1480,
            blackName: 'Larranaga Urcelay, Julen',
            blackKey: 'larranaga urcelay julen',
            blackPoints: '1.5',
            blackElo: 1450,
            result: null,
            isBye: false,
          },
        ],
      }),
      pinnedPlayerKey: 'Larrañaga Urcelay, Julen',
    });

    expect(payload).toEqual({
      title: 'I Donostiako Gazte Sub-18 — R4',
      body: 'Mesa 7 (Negras): Koroteev, Mikhail (1.5) vs Larranaga Urcelay, Julen (1.5)',
      url: `/t/${SLUG}?from=push&push_event=round_pairings#live`,
      tag: `live:${SLUG}:main`,
    });
  });

  it('formats pinned player bye in EU and ES', () => {
    const euPayload = buildLivePushPayload({
      slug: SLUG,
      sectionKey: 'main',
      title: TITLE,
      lang: 'eu',
      eventType: 'round_pairings',
      round: 4,
      snapshot: makeSnapshot(),
      pinnedPlayerKey: 'bye player one',
    });
    const esPayload = buildLivePushPayload({
      slug: SLUG,
      sectionKey: 'main',
      title: TITLE,
      lang: 'es',
      eventType: 'round_pairings',
      round: 4,
      snapshot: makeSnapshot(),
      pinnedPlayerKey: 'bye player one',
    });

    expect(euPayload.body).toBe('Bye Player, One (1.0) — Atsedena');
    expect(esPayload.body).toBe('Bye Player, One (1.0) — Descanso');
  });

  it('formats pinned player final standings in EU and ES', () => {
    const euPayload = buildLivePushPayload({
      slug: SLUG,
      sectionKey: 'main',
      title: TITLE,
      lang: 'eu',
      eventType: 'final_standings',
      round: 5,
      snapshot: makeSnapshot({ isFinal: true, currentRound: 5 }),
      pinnedPlayerKey: 'larranaga urcelay julen',
    });
    const esPayload = buildLivePushPayload({
      slug: SLUG,
      sectionKey: 'main',
      title: TITLE,
      lang: 'es',
      eventType: 'final_standings',
      round: 5,
      snapshot: makeSnapshot({ isFinal: true, currentRound: 5 }),
      pinnedPlayerKey: 'larranaga urcelay julen',
    });

    expect(euPayload.title).toBe('I Donostiako Gazte Sub-18 — Sailkapen finala');
    expect(euPayload.body).toBe('#3 Larranaga Urcelay, Julen (2.5 pt)');
    expect(esPayload.title).toBe('I Donostiako Gazte Sub-18 — Clasificación final');
    expect(esPayload.body).toBe('#3 Larranaga Urcelay, Julen (2.5 pt)');
  });

  it('appends sectionLabel to title and uses ?section= query param for multi-section events', () => {
    const payload = buildLivePushPayload({
      slug: SLUG,
      sectionKey: 'sub-18',
      sectionLabel: 'Sub-18',
      title: 'Donostiako Gazte',
      lang: 'eu',
      eventType: 'round_pairings',
      round: 4,
      snapshot: makeSnapshot(),
      pinnedPlayerKey: 'larranaga urcelay julen',
    });

    expect(payload.title).toBe('Donostiako Gazte (Sub-18) — R4');
    expect(payload.url).toBe(`/t/${SLUG}?section=sub-18&from=push&push_event=round_pairings#live`);
    expect(payload.tag).toBe(`live:${SLUG}:sub-18`);
  });

  it('falls back to tournament-wide copy when unpinned or pinned player is absent', () => {
    const pairingsSnapshot = makeSnapshot({
      pairings: [
        ...makeBoards(8),
        {
          board: 9,
          whiteName: 'Bye Player',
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
    });
    const standingsSnapshot = makeSnapshot({
      isFinal: true,
      currentRound: 5,
      standings: makeStandings(16),
    });

    expect(
      buildLivePushPayload({
        slug: SLUG,
        sectionKey: 'main',
        title: TITLE,
        lang: 'eu',
        eventType: 'round_pairings',
        round: 4,
        snapshot: pairingsSnapshot,
      }).body,
    ).toBe('4. txandako parekatzeak prest (8 mahai)');

    expect(
      buildLivePushPayload({
        slug: SLUG,
        sectionKey: 'main',
        title: TITLE,
        lang: 'es',
        eventType: 'round_pairings',
        round: 4,
        snapshot: pairingsSnapshot,
        pinnedPlayerKey: 'missing player',
      }).body,
    ).toBe('Emparejamientos de la ronda 4 listos (8 mesas)');

    expect(
      buildLivePushPayload({
        slug: SLUG,
        sectionKey: 'main',
        title: TITLE,
        lang: 'eu',
        eventType: 'final_standings',
        round: 5,
        snapshot: standingsSnapshot,
      }).body,
    ).toBe('Sailkapen finala prest (16 jokalari)');

    expect(
      buildLivePushPayload({
        slug: SLUG,
        sectionKey: 'main',
        title: TITLE,
        lang: 'es',
        eventType: 'final_standings',
        round: 5,
        snapshot: standingsSnapshot,
        pinnedPlayerKey: 'missing player',
      }).body,
    ).toBe('Clasificación final lista (16 jugadores)');
  });
});

describe('readVapidConfigFromEnv', () => {
  it('returns null when either public or private key is missing', () => {
    expect(readVapidConfigFromEnv({})).toBeNull();
    expect(readVapidConfigFromEnv({ VAPID_PUBLIC_KEY: 'pub' })).toBeNull();
    expect(readVapidConfigFromEnv({ VAPID_PRIVATE_KEY: 'priv' })).toBeNull();
    expect(
      readVapidConfigFromEnv({ VAPID_PUBLIC_KEY: '   ', VAPID_PRIVATE_KEY: 'priv' }),
    ).toBeNull();
  });

  it('defaults subject to mailto:xakeegutegia@gmail.com and respects explicit subject', () => {
    const validPub = Buffer.alloc(65, 4).toString('base64url');
    const validPriv = Buffer.alloc(32, 7).toString('base64url');

    expect(
      readVapidConfigFromEnv({
        VAPID_PUBLIC_KEY: ` ${validPub} `,
        VAPID_PRIVATE_KEY: ` ${validPriv} `,
      }),
    ).toEqual({
      publicKey: validPub,
      privateKey: validPriv,
      subject: 'mailto:xakeegutegia@gmail.com',
    });

    expect(
      readVapidConfigFromEnv({
        VAPID_PUBLIC_KEY: validPub,
        VAPID_PRIVATE_KEY: validPriv,
        VAPID_SUBJECT: 'mailto:custom@example.com',
      }),
    ).toEqual({
      publicKey: validPub,
      privateKey: validPriv,
      subject: 'mailto:custom@example.com',
    });

    // Reject malformed keys or invalid subject schemes
    expect(
      readVapidConfigFromEnv({
        VAPID_PUBLIC_KEY: 'too-short',
        VAPID_PRIVATE_KEY: validPriv,
      }),
    ).toBeNull();
    expect(
      readVapidConfigFromEnv({
        VAPID_PUBLIC_KEY: validPub,
        VAPID_PRIVATE_KEY: validPriv,
        VAPID_SUBJECT: 'not-a-valid-subject',
      }),
    ).toBeNull();
  });
});

describe('createWebPushSender', () => {
  const config = {
    publicKey: 'test-public',
    privateKey: 'test-private',
    subject: 'mailto:xakeegutegia@gmail.com',
  };
  const sub = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/test-sub',
    p256dh: 'test-p256dh',
    auth: 'test-auth',
  };
  const payload: LivePushPayload = {
    title: 'Test — R4',
    body: 'Body',
    url: `/t/${SLUG}#live`,
    tag: `live:${SLUG}:main`,
  };

  it('sends serialized payload with TTL 3600, urgency high, and VAPID details', async () => {
    const sendNotificationMock = vi.fn<typeof SendNotificationFn>().mockResolvedValue({
      statusCode: 201,
      body: '',
      headers: {},
    });
    const sender = createWebPushSender(config, sendNotificationMock);

    const result = await sender.send(sub, payload);

    expect(result).toEqual({ ok: true, statusCode: 201 });
    expect(sendNotificationMock).toHaveBeenCalledTimes(1);
    expect(sendNotificationMock).toHaveBeenCalledWith(
      {
        endpoint: sub.endpoint,
        keys: { p256dh: sub.p256dh, auth: sub.auth },
      },
      JSON.stringify(payload),
      {
        TTL: 3600,
        urgency: 'high',
        timeout: 10_000,
        vapidDetails: {
          subject: config.subject,
          publicKey: config.publicKey,
          privateKey: config.privateKey,
        },
      },
    );
  });

  it('classifies HTTP 404 and 410 as gone failures', async () => {
    const send404 = vi.fn<typeof SendNotificationFn>().mockRejectedValue(
      Object.assign(new Error('Not found'), { statusCode: 404 }),
    );
    const send410 = vi.fn<typeof SendNotificationFn>().mockRejectedValue(
      Object.assign(new Error('Gone'), { statusCode: 410 }),
    );

    expect(await createWebPushSender(config, send404).send(sub, payload)).toEqual({
      ok: false,
      statusCode: 404,
      gone: true,
      error: 'Not found',
    });
    expect(await createWebPushSender(config, send410).send(sub, payload)).toEqual({
      ok: false,
      statusCode: 410,
      gone: true,
      error: 'Gone',
    });
  });

  it('classifies HTTP 503 and network errors as transient non-gone failures', async () => {
    const send503 = vi.fn<typeof SendNotificationFn>().mockRejectedValue(
      Object.assign(new Error('Service Unavailable'), { statusCode: 503 }),
    );
    const sendNetErr = vi.fn<typeof SendNotificationFn>().mockRejectedValue(
      new Error('Failed POST https://fcm.googleapis.com/secret-token ECONNRESET'),
    );

    expect(await createWebPushSender(config, send503).send(sub, payload)).toEqual({
      ok: false,
      statusCode: 503,
      gone: false,
      error: 'Service Unavailable',
    });
    expect(await createWebPushSender(config, sendNetErr).send(sub, payload)).toEqual({
      ok: false,
      gone: false,
      error: 'Failed POST [redacted-url] ECONNRESET',
    });
  });
});
