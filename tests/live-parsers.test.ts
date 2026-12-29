import { EventEmitter } from 'node:events';
import https from 'node:https';
import type { ClientRequest, IncomingMessage } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  assignSideColumns,
  decodeHtmlEntities,
  extractTableRows,
  hasTableAttr,
  isResultFinished,
  normalizeResult,
  stripHtmlTags,
} from '../src/lib/live/parsers/html';
import {
  fetchInfo64Html,
  fetchInfo64Snapshot,
  parseInfo64BaseHtml,
  parseInfo64RoundHtml,
  parseInfo64StandingsHtml,
} from '../src/lib/live/parsers/info64';
import {
  assertValidChessResultsHtml,
  fetchChessResultsSnapshot,
  parseChessResultsOverviewHtml,
  parseChessResultsPairingsHtml,
  parseChessResultsRosterHtml,
  parseChessResultsStandingsHtml,
} from '../src/lib/live/parsers/chess-results';
import { fetchLiveContestSnapshot } from '../src/lib/live/parsers';

const INFO64_BASE_HTML = `<!doctype html>
<html>
  <body>
    <ul class="rounds">
      <li><a href="/i-donostiako-gazte/1">1</a></li>
      <li><a href="/i-donostiako-gazte/2">2</a></li>
      <li><a href="/i-donostiako-gazte/3">3</a></li>
      <li><a href="/i-donostiako-gazte/4">4</a></li>
      <li><a href="/i-donostiako-gazte/5">5</a></li>
      <li><a href="/i-donostiako-gazte/standings">Clasificaci&oacute;n</a></li>
    </ul>
    <table id="ranking-table">
      <thead>
        <tr><th>Rank</th><th>Name</th><th>FIDE</th><th>Origin</th></tr>
      </thead>
      <tbody>
        <tr><td>1</td><td>Odriozola Coscolin, Dani</td><td>2150</td><td>Gros XT</td></tr>
        <tr><td>2</td><td>Rodriguez Alvarez, Hugo</td><td>2080</td><td>Easo</td></tr>
        <tr><td>3</td><td>Iturbe, Mikel</td><td>0</td><td>Beraun</td></tr>
      </tbody>
    </table>
  </body>
</html>`;

const INFO64_R3_HTML = `<!doctype html>
<html><body>
  <table id="pairing-table">
    <thead>
      <tr><th>Bo.</th><th>White</th><th>Pts</th><th>Res</th><th>Pts</th><th>Black</th><th>Elo</th></tr>
    </thead>
    <tbody>
      <tr><td>1</td><td>Odriozola Coscolin, Dani</td><td>2.0</td><td>1 - 0</td><td>2.0</td><td>Iturbe, Mikel</td><td>0</td></tr>
      <tr><td>2</td><td>Rodriguez Alvarez, Hugo</td><td>2.5</td><td>&frac12; - &frac12;</td><td>2.5</td><td>Larra&ntilde;aga Urcelay, Julen</td><td>1850</td></tr>
    </tbody>
  </table>
</body></html>`;

const INFO64_R4_HTML = `<!doctype html>
<html><body>
  <table id="pairing-table">
    <thead>
      <tr><th>Bo.</th><th>White</th><th>Pts</th><th>Result</th><th>Black</th><th>Pts</th></tr>
    </thead>
    <tbody>
      <tr><td>1</td><td>Odriozola Coscolin, Dani</td><td>3.0</td><td>-</td><td>Rodriguez Alvarez, Hugo</td><td>3.0</td></tr>
      <tr><td>2</td><td>Iturbe, Mikel</td><td>2.0</td><td>0.5 - 0.5</td><td>Irastorza, Unai</td><td>2.0</td></tr>
      <tr><td>3</td><td>Larra&ntilde;aga Urcelay, Julen</td><td>3.0</td><td>=</td><td>&nbsp;</td><td></td></tr>
    </tbody>
  </table>
</body></html>`;

const INFO64_R5_BYE_ONLY_HTML = `<!doctype html>
<html><body>
  <table id="pairing-table">
    <thead>
      <tr><th>Bo.</th><th>White</th><th>Pts</th><th>Result</th><th>Black</th><th>Pts</th></tr>
    </thead>
    <tbody>
      <tr><td>1</td><td>Larra&ntilde;aga Urcelay, Julen</td><td>3.0</td><td>=</td><td>&nbsp;</td><td></td></tr>
      <tr><td>2</td><td>Etxebarria, Ane</td><td>1.5</td><td>0</td><td></td><td></td></tr>
    </tbody>
  </table>
</body></html>`;

const INFO64_R5_COMPLETE_WITH_FORFEITS_HTML = `<!doctype html>
<html><body>
  <table id="pairing-table">
    <thead>
      <tr><th>Bo.</th><th>White</th><th>Pts</th><th>Result</th><th>Black</th><th>Pts</th></tr>
    </thead>
    <tbody>
      <tr><td>1</td><td>Odriozola Coscolin, Dani</td><td>3.0</td><td>+-</td><td>Rodriguez Alvarez, Hugo</td><td>3.0</td></tr>
      <tr><td>2</td><td>Iturbe, Mikel</td><td>2.5</td><td>1F</td><td>Irastorza, Unai</td><td>2.5</td></tr>
      <tr><td>3</td><td>Larra&ntilde;aga Urcelay, Julen</td><td>3.0</td><td>=</td><td>&nbsp;</td><td></td></tr>
    </tbody>
  </table>
</body></html>`;

const INFO64_STANDINGS_HTML = `<!doctype html>
<html><body>
  <table id="standings-table">
    <thead>
      <tr><th>Pos</th><th>Name</th><th>Pts</th><th>BH/C1</th><th>FIDE</th><th>Origin</th></tr>
    </thead>
    <tbody>
      <tr><td>1</td><td>Odriozola Coscolin, Dani</td><td>3.0</td><td>10.5</td><td>2150</td><td>Gros XT</td></tr>
      <tr><td>2</td><td>Rodriguez Alvarez, Hugo</td><td>3.0</td><td>9.0</td><td>0</td><td>Easo</td></tr>
    </tbody>
  </table>
</body></html>`;

const CR_OVERVIEW_PARTIAL_HTML = `<!doctype html>
<html><body>
  <h2>Emparejamientos / Resultados</h2>
  <h3>Ronda 1</h3>
  <div class="CRs">
    <a href="tnr123456.aspx?lan=2&amp;art=2&amp;rd=1&amp;turdet=YES">Ronda 1</a>
  </div>
</body></html>`;

const CR_ROSTER_5_ROUNDS_HTML = `<!doctype html>
<html><body>
  <table class="CRs1">
    <tr><td class="CR">N&uacute;mero de rondas</td><td class="CR">5</td></tr>
  </table>
  <table class="CRs1">
    <tr><th>No.</th><th>Nombre</th><th>Elo</th><th>Club/Ciudad</th></tr>
    <tr><td>1</td><td>Odriozola Coscolin, Dani</td><td>2150</td><td>Gros XT</td></tr>
    <tr><td>2</td><td>Koroteev, Mikhail</td><td>0</td><td>Donostia</td></tr>
  </table>
</body></html>`;

const CR_ROSTER_NO_ROUND_COUNT_HTML = `<!doctype html>
<html><body>
  <table class="CRs1">
    <tr><th>No.</th><th>Nombre</th><th>Elo</th><th>Club/Ciudad</th></tr>
    <tr><td>1</td><td>Odriozola Coscolin, Dani</td><td>2150</td><td>Gros XT</td></tr>
    <tr><td>2</td><td>Koroteev, Mikhail</td><td>1900</td><td>Donostia</td></tr>
  </table>
</body></html>`;

const CR_PAIRINGS_R1_DONE_HTML = `<!doctype html>
<html><body>
  <table class="CRs1">
    <tr>
      <td class="CR">M.</td>
      <td class="CR">White</td>
      <td class="CR">Elo</td>
      <td class="CR">Pts.</td>
      <td class="CR">Resultado</td>
      <td class="CR">Pts.</td>
      <td class="CR">Elo</td>
      <td class="CR">Black</td>
    </tr>
    <tr>
      <td>1</td>
      <td><a href="tnr123456.aspx?art=9">Odriozola Coscolin, Dani</a></td>
      <td>2150</td>
      <td>0</td>
      <td>&frac12; - &frac12;</td>
      <td>0</td>
      <td>1900</td>
      <td>Koroteev, Mikhail</td>
    </tr>
    <tr>
      <td>2</td>
      <td>Iturbe, Mikel</td>
      <td>0</td>
      <td>0</td>
      <td>+-</td>
      <td>0</td>
      <td>1800</td>
      <td>Etxebarria, Ane</td>
    </tr>
  </table>
</body></html>`;

const CR_PAIRINGS_R5_PENDING_HTML = `<!doctype html>
<html><body>
  <table class="CRs1">
    <tr>
      <td class="CR">Bo.</td>
      <td class="CR">Blancas</td>
      <td class="CR">Pts.</td>
      <td class="CR">Res.</td>
      <td class="CR">Pts.</td>
      <td class="CR">Negras</td>
    </tr>
    <tr>
      <td>1</td>
      <td>Odriozola Coscolin, Dani</td>
      <td>4</td>
      <td>vs</td>
      <td>3,5</td>
      <td>Koroteev, Mikhail</td>
    </tr>
  </table>
</body></html>`;

const CR_PAIRINGS_FORFEIT_DONE_HTML = `<!doctype html>
<html><body>
  <table class="CRs1">
    <tr>
      <td class="CR">M.</td>
      <td class="CR">White</td>
      <td class="CR">Pts.</td>
      <td class="CR">Resultado</td>
      <td class="CR">Pts.</td>
      <td class="CR">Black</td>
    </tr>
    <tr>
      <td>1</td>
      <td>Odriozola Coscolin, Dani</td>
      <td>4</td>
      <td>-+</td>
      <td>4</td>
      <td>Koroteev, Mikhail</td>
    </tr>
    <tr>
      <td>2</td>
      <td>Iturbe, Mikel</td>
      <td>3</td>
      <td>0F</td>
      <td>3</td>
      <td>Etxebarria, Ane</td>
    </tr>
  </table>
</body></html>`;

const CR_STANDINGS_NO_FINAL_HTML = `<!doctype html>
<html><body>
  <h2>Clasificaci&oacute;n despu&eacute;s de la ronda 1</h2>
  <table class="CRs1">
    <tr><td class="CR">Rk.</td><td class="CR">Nombre</td><td class="CR">Elo</td><td class="CR">Pts.</td><td class="CR">Des 1</td><td class="CR">Club/Ciudad</td></tr>
    <tr><td>1</td><td>Odriozola Coscolin, Dani</td><td>2150</td><td>0,5</td><td>1,0</td><td>Gros XT</td></tr>
    <tr><td>2</td><td>Koroteev, Mikhail</td><td>0</td><td>0,5</td><td>0,5</td><td>Donostia</td></tr>
  </table>
</body></html>`;

const CR_STANDINGS_FINAL_HTML = `<!doctype html>
<html><body>
  <h2>Clasificaci&oacute;n final despu&eacute;s de 5 rondas</h2>
  <table class="CRs1">
    <tr><td class="CR">Rk.</td><td class="CR">Nombre</td><td class="CR">Elo</td><td class="CR">Pts.</td><td class="CR">Des 1</td><td class="CR">Club/Ciudad</td></tr>
    <tr><td>1</td><td>Koroteev, Mikhail</td><td>1900</td><td>5</td><td>15,5</td><td>Donostia</td></tr>
  </table>
</body></html>`;

const CR_STANDINGS_FINAL_EN_HTML = `<!doctype html>
<html><body>
  <h2>Final Ranking after 5 Rounds</h2>
  <table class="CRs1">
    <tr><td class="CR">Rk.</td><td class="CR">Name</td><td class="CR">FIDE</td><td class="CR">Pts.</td><td class="CR">TB1</td><td class="CR">Club</td></tr>
    <tr><td>1</td><td>Koroteev, Mikhail</td><td>1900</td><td>5</td><td>15.5</td><td>Donostia</td></tr>
  </table>
</body></html>`;

afterEach(() => {
  vi.restoreAllMocks();
});

describe('html helpers', () => {
  it('decodes named and numeric entities without double-decoding', () => {
    expect(decodeHtmlEntities('Larra&ntilde;aga &amp; Co &frac12;&nbsp;pt &#233; &#xC1; &amp;lt;')).toBe(
      'Larrañaga & Co ½ pt é Á &lt;',
    );
  });

  it('strips tags, scripts, and normalizes whitespace', () => {
    expect(stripHtmlTags('<td><b>Ana</b><script>alert(1)</script><br/>Gomez&nbsp;</td>')).toBe('Ana Gomez');
  });

  it('extracts both th and td cells from table rows', () => {
    const rows = extractTableRows(
      '<table><tr><th>Rk.</th><td class="CR">White</td><td class="CR">Black</td></tr><tr><td>1</td><td>A</td><td>B</td></tr></table>',
    );
    expect(rows).toEqual([
      ['Rk.', 'White', 'Black'],
      ['1', 'A', 'B'],
    ]);
  });
});

describe('info64 parser', () => {
  it('parses base page round links and starting roster', () => {
    const parsed = parseInfo64BaseHtml(INFO64_BASE_HTML);
    expect(parsed.totalRounds).toBe(5);
    expect(parsed.roundNumbers).toEqual([1, 2, 3, 4, 5]);
    expect(parsed.players).toEqual([
      { playerKey: 'odriozola coscolin dani', name: 'Odriozola Coscolin, Dani', rank: 1, elo: 2150, club: 'Gros XT' },
      { playerKey: 'rodriguez alvarez hugo', name: 'Rodriguez Alvarez, Hugo', rank: 2, elo: 2080, club: 'Easo' },
      { playerKey: 'iturbe mikel', name: 'Iturbe, Mikel', rank: 3, elo: null, club: 'Beraun' },
    ]);
  });

  it('parses paired rows, normalizes 0.5/frac12 results, and detects bye rows', () => {
    const rows = parseInfo64RoundHtml(INFO64_R4_HTML);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({
      board: 1,
      whiteName: 'Odriozola Coscolin, Dani',
      whitePoints: '3.0',
      blackName: 'Rodriguez Alvarez, Hugo',
      blackPoints: '3.0',
      result: null,
      isBye: false,
    });
    expect(rows[1]).toMatchObject({
      board: 2,
      result: '½ - ½',
      isBye: false,
    });
    expect(rows[2]).toMatchObject({
      board: 3,
      whiteName: 'Larrañaga Urcelay, Julen',
      whiteKey: 'larranaga urcelay julen',
      whitePoints: '3.0',
      blackName: null,
      blackKey: null,
      blackPoints: null,
      blackElo: null,
      result: '=',
      isBye: true,
    });
  });

  it('parses standings with tiebreak and converts elo 0 to null', () => {
    const standings = parseInfo64StandingsHtml(INFO64_STANDINGS_HTML);
    expect(standings).toEqual([
      { pos: 1, playerKey: 'odriozola coscolin dani', name: 'Odriozola Coscolin, Dani', points: '3.0', tiebreak: '10.5', elo: 2150, club: 'Gros XT' },
      { pos: 2, playerKey: 'rodriguez alvarez hugo', name: 'Rodriguez Alvarez, Hugo', points: '3.0', tiebreak: '9.0', elo: null, club: 'Easo' },
    ]);
  });

  it('keeps currentRound at 4 when round 5 contains only bye rows', async () => {
    const requested: string[] = [];
    const fetchHtml = async (url: string): Promise<string> => {
      requested.push(url);
      if (url.endsWith('/i-donostiako-gazte')) return INFO64_BASE_HTML;
      if (url.endsWith('/5')) return INFO64_R5_BYE_ONLY_HTML;
      if (url.endsWith('/4')) return INFO64_R4_HTML;
      if (url.endsWith('/3')) return INFO64_R3_HTML;
      if (url.endsWith('/standings')) return INFO64_STANDINGS_HTML;
      throw new Error(`Unexpected URL: ${url}`);
    };

    const result = await fetchInfo64Snapshot({
      sourceUrl: 'https://info64.org/i-donostiako-gazte',
      dateEnd: '2026-12-29',
      todayISO: '2026-12-29',
      cachedRound: 3,
      nowIso: '2026-12-29T16:00:00.000Z',
      fetchHtml,
    });

    expect(result.declaredTotalRounds).toBe(5);
    expect(result.snapshot.currentRound).toBe(4);
    expect(result.snapshot.previousRound).toBe(3);
    expect(result.snapshot.currentRoundComplete).toBe(false);
    expect(result.snapshot.isFinal).toBe(false);
    expect(result.snapshot.pairings).toHaveLength(3);
    expect(result.snapshot.previousResults).toHaveLength(2);
    expect(requested.filter((u) => /\/\d+$/.test(u) && !u.endsWith('/3')).length).toBeLessThanOrEqual(3);
  });

  it('limits routine polling round probes to cachedRound + 2, +1, and cachedRound', async () => {
    const requestedRounds: string[] = [];
    const fetchHtml = async (url: string): Promise<string> => {
      if (url.endsWith('/big-open')) {
        const links = Array.from({ length: 9 }, (_, i) => `<a href="/big-open/${i + 1}">${i + 1}</a>`).join('');
        return `<html><body>${links}</body></html>`;
      }
      if (url.endsWith('/standings')) return INFO64_STANDINGS_HTML;
      const m = url.match(/\/(\d+)$/);
      if (m) {
        requestedRounds.push(m[1]);
        return m[1] === '2' || m[1] === '1' ? INFO64_R3_HTML : INFO64_R5_BYE_ONLY_HTML;
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const result = await fetchInfo64Snapshot({
      sourceUrl: 'https://info64.org/big-open',
      dateEnd: '2026-12-30',
      todayISO: '2026-12-29',
      cachedRound: 2,
      nowIso: '2026-12-29T16:00:00.000Z',
      fetchHtml,
    });

    expect(result.snapshot.currentRound).toBe(2);
    expect(requestedRounds).toEqual(['4', '3', '2', '1']);
  });

  it('gates isFinal on todayISO >= dateEnd and counts forfeit tokens as finished', async () => {
    const fetchHtml = async (url: string): Promise<string> => {
      if (url.endsWith('/i-donostiako-gazte')) return INFO64_BASE_HTML;
      if (url.endsWith('/5')) return INFO64_R5_COMPLETE_WITH_FORFEITS_HTML;
      if (url.endsWith('/4')) return INFO64_R4_HTML;
      if (url.endsWith('/standings')) return INFO64_STANDINGS_HTML;
      throw new Error(`Unexpected URL: ${url}`);
    };

    const beforeEnd = await fetchInfo64Snapshot({
      sourceUrl: 'https://info64.org/i-donostiako-gazte',
      dateEnd: '2026-12-30',
      todayISO: '2026-12-29',
      nowIso: '2026-12-29T16:00:00.000Z',
      fetchHtml,
    });
    expect(beforeEnd.snapshot.currentRound).toBe(5);
    expect(beforeEnd.snapshot.currentRoundComplete).toBe(true);
    expect(beforeEnd.snapshot.isFinal).toBe(false);

    const onEnd = await fetchInfo64Snapshot({
      sourceUrl: 'https://info64.org/i-donostiako-gazte',
      dateEnd: '2026-12-29',
      todayISO: '2026-12-29',
      nowIso: '2026-12-29T16:00:00.000Z',
      fetchHtml,
    });
    expect(onEnd.snapshot.isFinal).toBe(true);
  });

  it('populates players from base roster when no real round is paired yet (currentRound === 0)', async () => {
    const fetchHtml = async (url: string): Promise<string> => {
      if (url.endsWith('/i-donostiako-gazte')) return INFO64_BASE_HTML;
      if (url.endsWith('/standings')) return '<html><body></body></html>';
      return INFO64_R5_BYE_ONLY_HTML;
    };

    const result = await fetchInfo64Snapshot({
      sourceUrl: 'https://info64.org/i-donostiako-gazte',
      dateEnd: '2026-12-30',
      todayISO: '2026-12-29',
      nowIso: '2026-12-29T10:00:00.000Z',
      fetchHtml,
    });
    expect(result.snapshot.currentRound).toBe(0);
    expect(result.snapshot.previousRound).toBeNull();
    expect(result.snapshot.players).toHaveLength(3);
  });

  it('fetchInfo64Html uses node:https with browser User-Agent, follows redirects, caps at 3, and handles timeout', async () => {
    const seenHeaders: Array<Record<string, string | number | string[] | undefined>> = [];
    const seenUrls: string[] = [];

    const mockReq = (statusCode: number, headers: Record<string, string>, body: string, triggerTimeout = false) => {
      const req = new EventEmitter() as ClientRequest & EventEmitter & { destroyed: boolean };
      req.destroyed = false;
      req.destroy = ((err?: Error) => {
        req.destroyed = true;
        if (err) queueMicrotask(() => req.emit('error', err));
        return req;
      }) as ClientRequest['destroy'];
      req.setTimeout = ((_ms: number, cb?: () => void) => {
        if (triggerTimeout && cb) queueMicrotask(cb);
        return req;
      }) as ClientRequest['setTimeout'];
      req.end = (() => {
        if (!triggerTimeout) {
          const res = new EventEmitter() as IncomingMessage & EventEmitter;
          res.statusCode = statusCode;
          res.headers = headers;
          res.resume = (() => res) as IncomingMessage['resume'];
          queueMicrotask(() => {
            req.emit('response', res);
            if (body) res.emit('data', Buffer.from(body, 'utf8'));
            res.emit('end');
          });
        }
        return req;
      }) as ClientRequest['end'];
      return req;
    };

    // 1. Follow 1 redirect and return body
    vi.spyOn(https, 'request').mockImplementation((...args: unknown[]) => {
      const url = String(args[0]);
      const opts = args[1] as { headers?: Record<string, string> };
      const cb = args[2] as (res: IncomingMessage) => void;
      seenUrls.push(url);
      seenHeaders.push(opts?.headers ?? {});
      const isFirst = seenUrls.length === 1;
      const req = mockReq(
        isFirst ? 302 : 200,
        isFirst ? { location: '/final-page' } : {},
        isFirst ? '' : '<html>ok</html>',
      );
      req.on('response', cb);
      return req;
    });

    const html = await fetchInfo64Html('https://info64.org/start', 5000);
    expect(html).toBe('<html>ok</html>');
    expect(seenUrls).toEqual(['https://info64.org/start', 'https://info64.org/final-page']);
    expect(String(seenHeaders[0]['User-Agent'])).toMatch(/Mozilla\/5\.0/);

    // 2. Reject after > 3 redirects
    let redirectCount = 0;
    vi.spyOn(https, 'request').mockImplementation((...args: unknown[]) => {
      const cb = args[2] as (res: IncomingMessage) => void;
      redirectCount++;
      const req = mockReq(302, { location: `https://info64.org/r${redirectCount}` }, '');
      req.on('response', cb);
      return req;
    });
    await expect(fetchInfo64Html('https://info64.org/loop', 5000)).rejects.toThrow(/redirect/i);

    // 3. Reject on timeout
    vi.spyOn(https, 'request').mockImplementation(() => mockReq(200, {}, '', true));
    await expect(fetchInfo64Html('https://info64.org/slow', 25)).rejects.toThrow(/timeout/i);
  });
});

describe('chess-results parser', () => {
  it('rejects error pages containing Record not found, Serverfehler, or Laufzeitfehler', () => {
    expect(() => assertValidChessResultsHtml('<div>Record not found</div>')).toThrow(/Record not found/i);
    expect(() => assertValidChessResultsHtml('<h1>Serverfehler in der Anwendung</h1>')).toThrow(/Serverfehler/i);
    expect(() => assertValidChessResultsHtml('<p>Laufzeitfehler</p>')).toThrow(/Laufzeitfehler/i);
  });

  it('parses overview round links and current round', () => {
    const parsed = parseChessResultsOverviewHtml(CR_OVERVIEW_PARTIAL_HTML);
    expect(parsed.roundNumbers).toEqual([1]);
    expect(parsed.currentRoundFromHtml).toBe(1);
  });

  it('parses art=0 declaredTotalRounds and starting roster', () => {
    const parsed = parseChessResultsRosterHtml(CR_ROSTER_5_ROUNDS_HTML);
    expect(parsed.declaredTotalRounds).toBe(5);
    expect(parsed.players).toEqual([
      { playerKey: 'odriozola coscolin dani', name: 'Odriozola Coscolin, Dani', rank: 1, elo: 2150, club: 'Gros XT' },
      { playerKey: 'koroteev mikhail', name: 'Koroteev, Mikhail', rank: 2, elo: null, club: 'Donostia' },
    ]);
  });

  it('parses table.CRs1 pairings when White/Black headers are <td class="CR">', () => {
    const rows = parseChessResultsPairingsHtml(CR_PAIRINGS_R1_DONE_HTML);
    expect(rows).toEqual([
      {
        board: 1,
        whiteName: 'Odriozola Coscolin, Dani',
        whiteKey: 'odriozola coscolin dani',
        whitePoints: '0',
        whiteElo: 2150,
        blackName: 'Koroteev, Mikhail',
        blackKey: 'koroteev mikhail',
        blackPoints: '0',
        blackElo: 1900,
        result: '½ - ½',
        isBye: false,
      },
      {
        board: 2,
        whiteName: 'Iturbe, Mikel',
        whiteKey: 'iturbe mikel',
        whitePoints: '0',
        whiteElo: null,
        blackName: 'Etxebarria, Ane',
        blackKey: 'etxebarria ane',
        blackPoints: '0',
        blackElo: 1800,
        result: '+-',
        isBye: false,
      },
    ]);
  });

  it('always passes &turdet=YES and &lan=2 and enforces partial rd= finality safeguards', async () => {
    const requestedUrls: string[] = [];
    const makeFetcher = (rosterHtml: string, standingsHtml: string, pairingsHtml: string) => {
      return async (url: string): Promise<string> => {
        requestedUrls.push(url);
        const u = new URL(url);
        expect(u.searchParams.get('turdet')).toBe('YES');
        expect(u.searchParams.get('lan')).toBe('2');
        const art = u.searchParams.get('art');
        if (art === '0') return rosterHtml;
        if (art === '1') return standingsHtml;
        if (art === '2' && !u.searchParams.get('rd')) return CR_OVERVIEW_PARTIAL_HTML;
        if (art === '2' && u.searchParams.get('rd') === '1') return pairingsHtml;
        throw new Error(`Unexpected URL: ${url}`);
      };
    };

    // Partial rd=1 with declaredTotalRounds = 5 => NOT final
    const with5Rounds = await fetchChessResultsSnapshot({
      sourceUrl: 'https://s4.chess-results.com/tnr123456.aspx?SNode=S0',
      dateEnd: '2026-12-29',
      todayISO: '2026-12-29',
      nowIso: '2026-12-29T18:00:00.000Z',
      fetchHtml: makeFetcher(CR_ROSTER_5_ROUNDS_HTML, CR_STANDINGS_NO_FINAL_HTML, CR_PAIRINGS_R1_DONE_HTML),
    });
    expect(with5Rounds.declaredTotalRounds).toBe(5);
    expect(with5Rounds.snapshot.isFinal).toBe(false);
    expect(with5Rounds.snapshot.currentRoundComplete).toBe(true);
    expect(requestedUrls.every((u) => !u.includes('s4.') && !u.includes('SNode'))).toBe(true);

    // Omitted round count + no final marker => NOT final
    const noRoundCount = await fetchChessResultsSnapshot({
      sourceUrl: 'https://chess-results.com/tnr123456.aspx',
      dateEnd: '2026-12-29',
      todayISO: '2026-12-29',
      nowIso: '2026-12-29T18:00:00.000Z',
      fetchHtml: makeFetcher(CR_ROSTER_NO_ROUND_COUNT_HTML, CR_STANDINGS_NO_FINAL_HTML, CR_PAIRINGS_R1_DONE_HTML),
    });
    expect(noRoundCount.declaredTotalRounds).toBeNull();
    expect(noRoundCount.snapshot.isFinal).toBe(false);

    // Explicit "Clasificación final" / "Final Ranking" marker + todayISO >= dateEnd => IS final
    const finalEs = await fetchChessResultsSnapshot({
      sourceUrl: 'https://chess-results.com/tnr123456.aspx',
      dateEnd: '2026-12-29',
      todayISO: '2026-12-29',
      cachedTotalRounds: 5,
      nowIso: '2026-12-29T18:00:00.000Z',
      fetchHtml: makeFetcher(CR_ROSTER_NO_ROUND_COUNT_HTML, CR_STANDINGS_FINAL_HTML, CR_PAIRINGS_R1_DONE_HTML),
    });
    expect(finalEs.snapshot.isFinal).toBe(true);

    const finalEn = parseChessResultsStandingsHtml(CR_STANDINGS_FINAL_EN_HTML);
    expect(finalEn.hasFinalMarker).toBe(true);
    expect(finalEn.standings[0].tiebreak).toBe('15.5');

    // Final marker before dateEnd must still keep isFinal false
    const finalBeforeEnd = await fetchChessResultsSnapshot({
      sourceUrl: 'https://chess-results.com/tnr123456.aspx',
      dateEnd: '2026-12-30',
      todayISO: '2026-12-29',
      cachedTotalRounds: 5,
      nowIso: '2026-12-29T18:00:00.000Z',
      fetchHtml: makeFetcher(CR_ROSTER_NO_ROUND_COUNT_HTML, CR_STANDINGS_FINAL_HTML, CR_PAIRINGS_R1_DONE_HTML),
    });
    expect(finalBeforeEnd.snapshot.isFinal).toBe(false);
  });

  it('distinguishes standalone pending tokens from forfeit tokens accurately', () => {
    const html = `<html><body><table class="CRs1">
      <tr><td class="CR">M.</td><td class="CR">White</td><td class="CR">Pts.</td><td class="CR">Res.</td><td class="CR">Pts.</td><td class="CR">Black</td></tr>
      <tr><td>1</td><td>A, Player</td><td>1</td><td>-</td><td>1</td><td>B, Player</td></tr>
      <tr><td>2</td><td>C, Player</td><td>1</td><td>&mdash;</td><td>1</td><td>D, Player</td></tr>
      <tr><td>3</td><td>E, Player</td><td>1</td><td>...</td><td>1</td><td>F, Player</td></tr>
      <tr><td>4</td><td>G, Player</td><td>1</td><td>- +</td><td>1</td><td>H, Player</td></tr>
      <tr><td>5</td><td>I, Player</td><td>1</td><td>+ -</td><td>1</td><td>J, Player</td></tr>
      <tr><td>6</td><td>K, Player</td><td>1</td><td>+</td><td>1</td><td>L, Player</td></tr>
      <tr><td>7</td><td>M, Player</td><td>1</td><td>1F</td><td>1</td><td>N, Player</td></tr>
      <tr><td>8</td><td>O, Player</td><td>1</td><td>0F</td><td>1</td><td>P, Player</td></tr>
      <tr><td>9</td><td>Q, Player</td><td>1</td><td>=</td><td>1</td><td>R, Player</td></tr>
    </table></body></html>`;
    const rows = parseChessResultsPairingsHtml(html);
    expect(rows.map((r) => r.result)).toEqual([null, null, null, '-+', '+-', '+', '1F', '0F', '=']);
  });

  it('recognizes forfeit tokens as finished, pending vs as incomplete, and gates final round by dateEnd', async () => {
    const overviewR5 = `<html><body><a href="tnr123456.aspx?lan=2&amp;art=2&amp;rd=5">R5</a><a href="tnr123456.aspx?lan=2&amp;art=2&amp;rd=4">R4</a></body></html>`;
    const makeFetcher = (r5Html: string) => async (url: string): Promise<string> => {
      const u = new URL(url);
      if (u.searchParams.get('art') === '1') return CR_STANDINGS_NO_FINAL_HTML;
      if (!u.searchParams.get('rd')) return overviewR5;
      if (u.searchParams.get('rd') === '5') return r5Html;
      if (u.searchParams.get('rd') === '4') return CR_PAIRINGS_R1_DONE_HTML;
      throw new Error(`Unexpected URL: ${url}`);
    };

    const pending = await fetchChessResultsSnapshot({
      sourceUrl: 'https://chess-results.com/tnr123456.aspx',
      dateEnd: '2026-12-29',
      todayISO: '2026-12-29',
      cachedTotalRounds: 5,
      nowIso: '2026-12-29T18:00:00.000Z',
      fetchHtml: makeFetcher(CR_PAIRINGS_R5_PENDING_HTML),
    });
    expect(pending.snapshot.currentRoundComplete).toBe(false);
    expect(pending.snapshot.isFinal).toBe(false);

    const beforeDateEnd = await fetchChessResultsSnapshot({
      sourceUrl: 'https://chess-results.com/tnr123456.aspx',
      dateEnd: '2026-12-30',
      todayISO: '2026-12-29',
      cachedTotalRounds: 5,
      nowIso: '2026-12-29T18:00:00.000Z',
      fetchHtml: makeFetcher(CR_PAIRINGS_FORFEIT_DONE_HTML),
    });
    expect(beforeDateEnd.snapshot.currentRoundComplete).toBe(true);
    expect(beforeDateEnd.snapshot.isFinal).toBe(false);

    const onDateEnd = await fetchChessResultsSnapshot({
      sourceUrl: 'https://chess-results.com/tnr123456.aspx',
      dateEnd: '2026-12-29',
      todayISO: '2026-12-29',
      cachedTotalRounds: 5,
      nowIso: '2026-12-29T18:00:00.000Z',
      fetchHtml: makeFetcher(CR_PAIRINGS_FORFEIT_DONE_HTML),
    });
    expect(onDateEnd.snapshot.isFinal).toBe(true);
  });

  it('populates players from art=0 when cold cache has currentRound === 0', async () => {
    const fetchHtml = async (url: string): Promise<string> => {
      const u = new URL(url);
      if (u.searchParams.get('art') === '0') return CR_ROSTER_5_ROUNDS_HTML;
      if (u.searchParams.get('art') === '1') return '<html><body></body></html>';
      return '<html><body><p>No pairings yet</p></body></html>';
    };

    const result = await fetchLiveContestSnapshot({
      source: {
        sectionKey: 'main',
        label: 'Main',
        provider: 'chess-results',
        sourceUrl: 'https://chess-results.com/tnr123456.aspx',
      },
      dateEnd: '2026-12-30',
      todayISO: '2026-12-29',
      nowIso: '2026-12-29T08:00:00.000Z',
      fetchHtml,
    });
    expect(result.snapshot.currentRound).toBe(0);
    expect(result.declaredTotalRounds).toBe(5);
    expect(result.snapshot.players).toHaveLength(2);
  });

  it('handles nested tables, comments/scripts, data-id attrs, result outside White..Black, and strict finished allowlist', () => {
    const nested = `<!-- </table> --><script>var x = "<table>";</script>
      <table class="CRs1">
        <tr><th>Bo.</th><th>White</th><th>Pts.</th><th>Black</th><th>Pts.</th><th>Result</th></tr>
        <tr><td>1</td><td><span>A</span><table><tr><td>flag</td></tr></table></td><td>1</td><td>B</td><td>1</td><td>1/2 - 1/2</td></tr>
      </table>`;
    expect(extractTableRows(nested)).toEqual([
      ['Bo.', 'White', 'Pts.', 'Black', 'Pts.', 'Result'],
      ['1', 'A', '1', 'B', '1', '1/2 - 1/2'],
    ]);
    expect(hasTableAttr(' data-id="pairing-table" class="CRs1"', 'id', 'pairing-table')).toBe(false);
    expect(hasTableAttr(' id="pairing-table"', 'id', 'pairing-table')).toBe(true);
    expect(assignSideColumns([2, 4], 1, 3, 5)).toEqual({ whiteSide: 2, blackSide: 4 });
    expect(normalizeResult('1/2 - 1/2')).toBe('½ - ½');
    expect(normalizeResult('1 : 0')).toBe('1 - 0');
    expect(normalizeResult('– –')).toBeNull();
    expect(isResultFinished('?')).toBe(false);
    expect(isResultFinished('aplazado')).toBe(false);
    expect(isResultFinished('postponed')).toBe(false);
    expect(isResultFinished('1F - 0F')).toBe(true);
    expect(isResultFinished('0 - 1')).toBe(true);
  });

  it('rejects disallowed hosts (SSRF) directly and via redirect, decodes Windows-1252, and blocks truncated responses', async () => {
    await expect(fetchInfo64Html('https://127.0.0.1/secret', 1000)).rejects.toThrow(/Disallowed upstream host/i);
    await expect(fetchInfo64Html('https://evil.example.com/page', 1000)).rejects.toThrow(/Disallowed upstream host/i);

    const makeReq = (statusCode: number, headers: Record<string, string>, rawBody: Buffer, complete = true) => {
      const req = new EventEmitter() as ClientRequest & EventEmitter & { destroyed: boolean };
      req.destroyed = false;
      req.destroy = ((err?: Error) => {
        req.destroyed = true;
        if (err) queueMicrotask(() => req.emit('error', err));
        return req;
      }) as ClientRequest['destroy'];
      req.setTimeout = (() => req) as ClientRequest['setTimeout'];
      req.end = (() => {
        const res = new EventEmitter() as IncomingMessage & EventEmitter & { complete: boolean };
        res.statusCode = statusCode;
        res.headers = headers;
        res.complete = complete;
        res.resume = (() => res) as IncomingMessage['resume'];
        queueMicrotask(() => {
          req.emit('response', res);
          if (complete) {
            res.emit('data', rawBody);
            res.emit('end');
          } else {
            res.emit('close');
          }
        });
        return req;
      }) as ClientRequest['end'];
      return req;
    };

    // Redirect to non-allowlisted host is blocked
    vi.spyOn(https, 'request').mockImplementation((...args: unknown[]) => {
      const req = makeReq(302, { location: 'https://169.254.169.254/latest/meta-data/' }, Buffer.alloc(0));
      req.on('response', args[2] as (res: IncomingMessage) => void);
      return req;
    });
    await expect(fetchInfo64Html('https://info64.org/start', 1000)).rejects.toThrow(/Disallowed upstream host/i);

    // Windows-1252 / ISO-8859-1 byte 0xF1 -> 'ñ'
    vi.spyOn(https, 'request').mockImplementation((...args: unknown[]) => {
      const latin1Buf = Buffer.from([0x4c, 0x61, 0x72, 0x72, 0x61, 0xf1, 0x61, 0x67, 0x61]); // Larrañaga
      const req = makeReq(200, { 'content-type': 'text/html; charset=ISO-8859-1' }, latin1Buf);
      req.on('response', args[2] as (res: IncomingMessage) => void);
      return req;
    });
    expect(await fetchInfo64Html('https://info64.org/latin1', 1000)).toBe('Larrañaga');

    // Truncated response rejected
    vi.spyOn(https, 'request').mockImplementation((...args: unknown[]) => {
      const req = makeReq(200, {}, Buffer.from('partial'), false);
      req.on('response', args[2] as (res: IncomingMessage) => void);
      return req;
    });
    await expect(fetchInfo64Html('https://info64.org/cut', 1000)).rejects.toThrow(/Truncated/i);
  });

  it('scopes overview round select, handles Nº de rondas, extra bye strings, White-column byes, and HTTP 200 error guards', async () => {
    const noisyOverview = `<html><body>
      <select name="lan"><option selected value="2">Español</option></select>
      <h2>Copa Ciudad de Ronda 3</h2>
      <a href="tnr999999.aspx?lan=2&amp;art=2&amp;rd=9">Other</a>
      <a href="tnr123456.aspx?lan=2&amp;art=2&amp;rd=2">R2</a>
      <select name="rd_sel"><option value="1">1</option><option selected value="2">2</option></select>
    </body></html>`;
    expect(parseChessResultsOverviewHtml(noisyOverview, 'tnr123456')).toEqual({
      roundNumbers: [2],
      currentRoundFromHtml: 2,
    });

    const rosterNoSym = `<html><body><table><tr><td>Nº de rondas</td><td>7</td></tr></table><p>Runden 15 min</p></body></html>`;
    expect(parseChessResultsRosterHtml(rosterNoSym).declaredTotalRounds).toBe(7);

    const whiteByeHtml = `<html><body><table class="CRs1">
      <tr><td class="CR">M.</td><td class="CR">White</td><td class="CR">Pts.</td><td class="CR">Res.</td><td class="CR">Pts.</td><td class="CR">Black</td></tr>
      <tr><td>1</td><td>No emparejado</td><td>0</td><td>=</td><td>2.0</td><td>Larrañaga, Julen</td></tr>
      <tr><td>2</td><td>Etxebarria, Ane</td><td>1.0</td><td>=</td><td>0</td><td>Exento</td></tr>
    </table></body></html>`;
    const parsedByes = parseChessResultsPairingsHtml(whiteByeHtml);
    expect(parsedByes).toHaveLength(2);
    expect(parsedByes[0]).toMatchObject({ isBye: true, whiteName: 'Larrañaga, Julen', whitePoints: '2.0', blackName: null });
    expect(parsedByes[1]).toMatchObject({ isBye: true, whiteName: 'Etxebarria, Ane', blackName: null });

    expect(() => assertValidChessResultsHtml("<html><body>Server Error in '/' Application</body></html>")).toThrow(/Server Error/i);
    expect(() => assertValidChessResultsHtml('   ')).toThrow(/empty/i);

    await expect(
      fetchInfo64Snapshot({
        sourceUrl: 'https://info64.org/ev',
        dateEnd: '2026-12-30',
        todayISO: '2026-12-29',
        cachedRound: 2,
        nowIso: '2026-12-29T12:00:00Z',
        fetchHtml: async () => '<html><head><title>502 Bad Gateway</title></head></html>',
      }),
    ).rejects.toThrow(/error page/i);

    // Case-insensitive query params & scoped info64 relative hrefs
    const seenUrls: string[] = [];
    await expect(
      fetchChessResultsSnapshot({
        sourceUrl: 'https://www.chess-results.com/tnr123456.aspx?ART=1&RD=3&Turdet=NO',
        dateEnd: '2026-12-30',
        todayISO: '2026-12-29',
        cachedRound: 2,
        nowIso: '2026-12-29T12:00:00Z',
        fetchHtml: async (url) => {
          seenUrls.push(url);
          return '<html><body></body></html>';
        },
      }),
    ).rejects.toThrow(/empty tournament page/i);
    expect(seenUrls[0]).toBe('https://chess-results.com/tnr123456.aspx?art=2&turdet=YES&lan=2');

    const scopedInfo64 = parseInfo64BaseHtml(
      '<html><body><a href="/other/1">1</a><a href="/other/2">2</a><a href="/other/3">3</a><a href="1">R1</a><a href="2">R2</a></body></html>',
      'https://info64.org/my-event',
    );
    expect(scopedInfo64.roundNumbers).toEqual([1, 2]);
    expect(scopedInfo64.totalRounds).toBe(2);
  });
});
