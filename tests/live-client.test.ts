import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  findPinnedPlayerView,
  isIosNonStandalone,
  parsePushAttribution,
  pickDefaultLiveTab,
  renderLiveBodyHtml,
  urlBase64ToUint8Array,
} from '../src/lib/live/client';
import type { LiveContestSnapshot } from '../src/lib/live/types';

function makeSnapshot(overrides: Partial<LiveContestSnapshot> = {}): LiveContestSnapshot {
  return {
    provider: 'info64',
    sourceUrl: 'https://info64.org/i-donostiako-gazte-sub-18',
    fetchedAt: '2026-12-29T15:42:00.000Z',
    totalRounds: 5,
    currentRound: 4,
    currentRoundComplete: false,
    isFinal: false,
    pairings: [
      {
        board: 1,
        whiteName: 'Odriozola Coscolin, Dani',
        whiteKey: 'odriozola coscolin dani',
        whitePoints: '3.0',
        whiteElo: 1850,
        blackName: 'Rodriguez Alvarez, Hugo',
        blackKey: 'rodriguez alvarez hugo',
        blackPoints: '3.0',
        blackElo: 1810,
        result: null,
        isBye: false,
      },
      {
        board: 7,
        whiteName: 'Larrañaga Urcelay, Julen',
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
        whiteName: 'Etxebarria, Jon',
        whiteKey: 'etxebarria jon',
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
    previousResults: [
      {
        board: 3,
        whiteName: 'Koroteev, Mikhail',
        whiteKey: 'koroteev mikhail',
        whitePoints: '1.0',
        whiteElo: 1480,
        blackName: 'Larrañaga Urcelay, Julen',
        blackKey: 'larranaga urcelay julen',
        blackPoints: '1.0',
        blackElo: 1450,
        result: '½ - ½',
        isBye: false,
      },
    ],
    standings: [
      {
        pos: 1,
        playerKey: 'odriozola coscolin dani',
        name: 'Odriozola Coscolin, Dani',
        points: '3.0',
        tiebreak: '10.5',
        elo: 1850,
        club: 'Gros XT',
      },
      {
        pos: 3,
        playerKey: 'larranaga urcelay julen',
        name: 'Larrañaga Urcelay, Julen',
        points: '1.5',
        tiebreak: '7.0',
        elo: 1450,
        club: 'Easo',
      },
    ],
    players: [
      {
        playerKey: 'larranaga urcelay julen',
        name: 'Larrañaga Urcelay, Julen',
        rank: 5,
        elo: 1450,
        club: 'Easo',
      },
    ],
    ...overrides,
  };
}

describe('urlBase64ToUint8Array', () => {
  it('converts a known base64url VAPID string accurately', () => {
    // base64url("hello world??") = "aGVsbG8gd29ybGQ_Pw" (no padding, includes '_' instead of '/')
    const bytes = urlBase64ToUint8Array('aGVsbG8gd29ybGQ_Pw');
    expect(Array.from(bytes)).toEqual([
      104, 101, 108, 108, 111, 32, 119, 111, 114, 108, 100, 63, 63,
    ]);

    // Standard VAPID-like URL-safe characters '-' and '_'
    const raw = urlBase64ToUint8Array('BA-__w');
    expect(Array.from(raw)).toEqual([0x04, 0x0f, 0xbf, 0xff]);
  });
});

describe('isIosNonStandalone', () => {
  const iphoneUa =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';
  const ipadUa =
    'Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';
  const androidUa =
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

  it('returns true for iPhone/iPad Safari when not standalone', () => {
    expect(isIosNonStandalone(iphoneUa, false)).toBe(true);
    expect(isIosNonStandalone(ipadUa, false)).toBe(true);
  });

  it('returns false when standalone or on Android Chrome', () => {
    expect(isIosNonStandalone(iphoneUa, true)).toBe(false);
    expect(isIosNonStandalone(ipadUa, true)).toBe(false);
    expect(isIosNonStandalone(androidUa, false)).toBe(false);
    expect(isIosNonStandalone(androidUa, true)).toBe(false);
  });
});

describe('pickDefaultLiveTab', () => {
  it('returns standings when snapshot is null, round 0, or final', () => {
    expect(pickDefaultLiveTab(null)).toBe('standings');
    expect(pickDefaultLiveTab(makeSnapshot({ currentRound: 0, pairings: [] }))).toBe('standings');
    expect(pickDefaultLiveTab(makeSnapshot({ isFinal: true }))).toBe('standings');
  });

  it('returns pairings for an active paired round', () => {
    expect(pickDefaultLiveTab(makeSnapshot({ currentRound: 4, isFinal: false }))).toBe('pairings');
    expect(pickDefaultLiveTab(makeSnapshot({ currentRound: 1, isFinal: false }))).toBe('pairings');
  });
});

describe('findPinnedPlayerView', () => {
  it('matches accented player names with unaccented keys across White pairings and standings', () => {
    const view = findPinnedPlayerView(makeSnapshot(), 'larranaga urcelay julen', 'eu');
    expect(view).not.toBeNull();
    expect(view?.name).toBe('Larrañaga Urcelay, Julen');
    expect(view?.points).toBe('1.5');
    expect(view?.pairingLine).toContain('R4');
    expect(view?.pairingLine).toContain('7');
    expect(view?.pairingLine).toContain('Zuriak');
    expect(view?.pairingLine).toContain('Koroteev, Mikhail');
    expect(view?.rankLine).toContain('#3');
    expect(view?.rankLine).toContain('1.5');
  });

  it('matches player playing Black in pairings with Spanish labels', () => {
    const view = findPinnedPlayerView(makeSnapshot(), 'Koroteev Mikhail', 'es');
    expect(view).not.toBeNull();
    expect(view?.name).toBe('Koroteev, Mikhail');
    expect(view?.points).toBe('1.5');
    expect(view?.pairingLine).toContain('Mesa 7');
    expect(view?.pairingLine).toContain('Negras');
    expect(view?.pairingLine).toContain('Larrañaga Urcelay, Julen');
    expect(view?.rankLine).toBeNull();
  });

  it('handles bye rows cleanly', () => {
    const viewEu = findPinnedPlayerView(makeSnapshot(), 'etxebarria, jon', 'eu');
    expect(viewEu?.name).toBe('Etxebarria, Jon');
    expect(viewEu?.points).toBe('1.0');
    expect(viewEu?.pairingLine).toContain('Atsedena');

    const viewEs = findPinnedPlayerView(makeSnapshot(), 'etxebarria jon', 'es');
    expect(viewEs?.pairingLine).toContain('Descanso');
  });

  it('matches standings-only or roster-only player and returns null when absent', () => {
    const rosterOnly = makeSnapshot({
      currentRound: 0,
      pairings: [],
      standings: [],
    });
    const view = findPinnedPlayerView(rosterOnly, 'larranaga urcelay julen', 'eu');
    expect(view).toEqual({
      name: 'Larrañaga Urcelay, Julen',
      points: null,
      pairingLine: null,
      rankLine: null,
    });

    expect(findPinnedPlayerView(makeSnapshot(), 'nobody here', 'eu')).toBeNull();
  });
});

describe('renderLiveBodyHtml', () => {
  it('escapes HTML tags and quotes from upstream text in pairings, results, and standings', () => {
    const malicious = makeSnapshot({
      pairings: [
        {
          board: 1,
          whiteName: '<script>alert(1)</script> "White"',
          whiteKey: 'script alert 1 script white',
          whitePoints: '1.0"><img src=x onerror=alert(1)>',
          whiteElo: 1500,
          blackName: "O'Connor <svg onload=alert(2)>",
          blackKey: 'o connor svg onload alert 2',
          blackPoints: '2.0',
          blackElo: 1600,
          result: '<b onclick="x">1 - 0</b>',
          isBye: false,
        },
      ],
      previousResults: [
        {
          board: 1,
          whiteName: '<script>alert("r")</script>',
          whiteKey: 'script alert r script',
          whitePoints: '0.0',
          whiteElo: null,
          blackName: 'Safe Player',
          blackKey: 'safe player',
          blackPoints: '0.0',
          blackElo: null,
          result: '0 - 1',
          isBye: false,
        },
      ],
      standings: [
        {
          pos: 1,
          playerKey: 'evil player',
          name: '<script>alert(1)</script>',
          points: '3.0"',
          tiebreak: '9.5<script>',
          elo: 1800,
          club: 'Club "X" <img src=x>',
        },
      ],
    });

    const pairingsHtml = renderLiveBodyHtml(malicious, 'pairings', null, 'eu');
    expect(pairingsHtml).not.toContain('<script>');
    expect(pairingsHtml).not.toContain('<img ');
    expect(pairingsHtml).not.toContain('<svg ');
    expect(pairingsHtml).not.toContain('<b onclick=');
    expect(pairingsHtml).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &quot;White&quot;');
    expect(pairingsHtml).toContain('O&#39;Connor &lt;svg onload=alert(2)&gt;');

    const resultsHtml = renderLiveBodyHtml(malicious, 'results', null, 'es');
    expect(resultsHtml).not.toContain('<script>');
    expect(resultsHtml).toContain('&lt;script&gt;alert(&quot;r&quot;)&lt;/script&gt;');

    const standingsHtml = renderLiveBodyHtml(malicious, 'standings', null, 'eu');
    expect(standingsHtml).not.toContain('<script>');
    expect(standingsHtml).not.toContain('<img ');
    expect(standingsHtml).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(standingsHtml).toContain('Club &quot;X&quot; &lt;img src=x&gt;');
    expect(standingsHtml).toContain('9.5&lt;script&gt;');
    expect(standingsHtml).toContain('3.0&quot;');
  });

  it('highlights pinned player rows with is-pinned using normalized matching', () => {
    const pairingsHtml = renderLiveBodyHtml(
      makeSnapshot(),
      'pairings',
      'larranaga urcelay julen',
      'eu',
    );
    expect(pairingsHtml).toContain('class="is-pinned"');
    expect(pairingsHtml.match(/is-pinned"/g)?.length).toBe(1);

    const standingsHtml = renderLiveBodyHtml(
      makeSnapshot(),
      'standings',
      'larranaga urcelay julen',
      'es',
    );
    expect(standingsHtml).toContain('class="is-pinned"');
    expect(standingsHtml.match(/is-pinned"/g)?.length).toBe(1);
  });

  it('renders localized empty states and bye rows', () => {
    const empty = makeSnapshot({ pairings: [], previousResults: [], standings: [] });
    expect(renderLiveBodyHtml(empty, 'pairings', null, 'eu')).toContain(
      'Oraindik ez dago parekatzerik argitaratuta.',
    );
    expect(renderLiveBodyHtml(empty, 'standings', null, 'es')).toContain(
      'Todavía no hay clasificación disponible.',
    );

    const byeHtml = renderLiveBodyHtml(makeSnapshot(), 'pairings', null, 'eu');
    expect(byeHtml).toContain('Atsedena');
    expect(byeHtml).toContain('is-bye');
  });
});

describe('parsePushAttribution', () => {
  it('extracts round_pairings push attribution and strips from/push_event', () => {
    expect(parsePushAttribution('?from=push&push_event=round_pairings')).toEqual({
      fromPush: true,
      pushEvent: 'round_pairings',
      cleanSearch: '',
    });
  });

  it('preserves section param while stripping multi-section final_standings push params', () => {
    expect(parsePushAttribution('?section=sub-18&from=push&push_event=final_standings')).toEqual({
      fromPush: true,
      pushEvent: 'final_standings',
      cleanSearch: '?section=sub-18',
    });
  });

  it('returns null pushEvent for invalid values and strips them', () => {
    expect(parsePushAttribution('?from=push&push_event=bogus')).toEqual({
      fromPush: true,
      pushEvent: null,
      cleanSearch: '',
    });
  });

  it('keeps non-push from values intact', () => {
    expect(parsePushAttribution('?from=calendar&section=open')).toEqual({
      fromPush: false,
      pushEvent: null,
      cleanSearch: '?from=calendar&section=open',
    });
  });
});

describe('live detail page analytics wiring', () => {
  it('tracks outbound clicks on #live-external-link as live_source', () => {
    const slugPage = fs.readFileSync(
      path.resolve(import.meta.dirname, '..', 'src/pages/t/[slug].astro'),
      'utf8',
    );
    const linkMatch = slugPage.match(/<a[^>]*id="live-external-link"[^>]*>/);
    expect(linkMatch).not.toBeNull();
    expect(linkMatch?.[0]).toContain('data-track-link-type="live_source"');
  });
});
