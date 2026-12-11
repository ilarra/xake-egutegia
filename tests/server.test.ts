import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createAppServer } from '../src/server';
import { clearWeatherCache } from '../src/lib/weather';

interface RawResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

function sendRawRequest(
  port: number,
  reqPath: string,
  headers: Record<string, string> = {},
  method: string = 'GET',
  body?: string,
): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const bodyBuf = body ? Buffer.from(body, 'utf8') : undefined;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: reqPath,
        method,
        headers: bodyBuf
          ? { ...headers, 'content-length': String(bodyBuf.byteLength) }
          : headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            status: res.statusCode || 0,
            headers: res.headers,
            body: Buffer.concat(chunks),
          });
        });
      },
    );
    req.on('error', reject);
    if (bodyBuf) req.write(bodyBuf);
    req.end();
  });
}

describe('xake.app Node production server', () => {
  let tmpRoot: string;
  let distDir: string;
  let server: http.Server;
  let port: number;

  beforeAll(async () => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'xake-app-server-'));
    distDir = path.join(tmpRoot, 'dist');
    fs.mkdirSync(path.join(distDir, 't', '2026-12-12-onatiko-gaztelekuko-xxxii-xake-txapelketa'), {
      recursive: true,
    });
    fs.mkdirSync(path.join(distDir, '_astro'), { recursive: true });

    fs.writeFileSync(path.join(tmpRoot, 'secret.txt'), 'do-not-leak', 'utf8');
    fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><title>xake.app</title>', 'utf8');
    fs.writeFileSync(path.join(distDir, 'favicon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>', 'utf8');
    fs.writeFileSync(path.join(distDir, 'og-default.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    fs.writeFileSync(
      path.join(distDir, 't', '2026-12-12-onatiko-gaztelekuko-xxxii-xake-txapelketa', 'index.html'),
      '<!doctype html><h1>Oñati</h1>',
      'utf8',
    );
    fs.mkdirSync(path.join(distDir, 'newsletter'), { recursive: true });
    fs.writeFileSync(path.join(distDir, 'newsletter', 'index.html'), '<!doctype html><h1>Newsletter</h1>', 'utf8');
    fs.writeFileSync(path.join(distDir, '_astro', 'app.css'), 'body{margin:0}', 'utf8');

    clearWeatherCache();
    const mockWeatherFetch: typeof fetch = async (input) => {
      const url = new URL(String(input));
      const lats = (url.searchParams.get('latitude') || '').split(',').filter(Boolean);
      const makeDaily = (idx: number) => ({
        location_id: idx,
        daily: {
          time: ['2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17'],
          weather_code: [3, 63, 51, 1, 0, 3, 61, 51],
          temperature_2m_min: [3, 8, 9, 7, 5, 6, 7, 6],
          temperature_2m_max: [11, 12, 13, 14, 15, 13, 12, 11],
          precipitation_probability_max: [0, 50, 40, 10, 0, 20, 65, 35],
        },
      });
      const body = lats.length <= 1 ? makeDaily(0) : lats.map((_, idx) => makeDaily(idx));
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    server = createAppServer({
      distDir,
      now: () => new Date('2026-12-10T09:00:00Z'),
      weatherFetch: mockWeatherFetch,
      newsletter: {
        dbPath: path.join(tmpRoot, 'newsletter.sqlite'),
        adminSecret: 'test-admin-secret',
        sender: {
          async sendOne() {
            return { ok: true, id: 'mock_1' };
          },
          async sendBatch(msgs) {
            return { results: msgs.map((_, i) => ({ ok: true, id: `mock_b_${i}` })) };
          },
        },
        subscribeRateLimit: { maxRequests: 2, windowMs: 60_000 },
      },
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    port = (server.address() as AddressInfo).port;
  });

  beforeEach(() => {
    clearWeatherCache();
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it('returns 200 ok on /healthz', async () => {
    const res = await sendRawRequest(port, '/healthz');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/plain');
    expect(res.body.toString('utf8')).toBe('ok\n');
  });

  it('redirects www.xake.app (via X-Forwarded-Host) 301 to https://xake.app', async () => {
    const res = await sendRawRequest(port, '/t/test?lang=es', {
      'x-forwarded-host': 'www.xake.app',
      'x-forwarded-proto': 'https',
    });
    expect(res.status).toBe(301);
    expect(res.headers.location).toBe('https://xake.app/t/test?lang=es');
  });

  it('serves dynamic /calendar.ics using forwarded https://xake.app URLs', async () => {
    const res = await sendRawRequest(port, '/calendar.ics?town=onati&km=45', {
      'x-forwarded-host': 'xake.app',
      'x-forwarded-proto': 'https',
    });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/calendar');
    expect(res.headers['content-disposition']).toContain('xake-app.ics');
    expect(res.headers['x-robots-tag']).toBe('noindex, nofollow');
    const unfolded = res.body.toString('utf8').replace(/\r\n /g, '');
    expect(unfolded).toContain('BEGIN:VCALENDAR');
    expect(unfolded).toContain('URL:https://xake.app/t/');
  });

  it('serves static files, Astro directory routes, and blocks path traversal', async () => {
    const home = await sendRawRequest(port, '/');
    expect(home.status).toBe(200);
    expect(home.headers['content-type']).toContain('text/html');
    expect(home.headers['cache-control']).toBe('public, max-age=0, must-revalidate');

    const favicon = await sendRawRequest(port, '/favicon.svg');
    expect(favicon.status).toBe(200);
    expect(favicon.headers['content-type']).toBe('image/svg+xml');

    const og = await sendRawRequest(port, '/og-default.png');
    expect(og.status).toBe(200);
    expect(og.headers['content-type']).toBe('image/png');

    const detail = await sendRawRequest(port, '/t/2026-12-12-onatiko-gaztelekuko-xxxii-xake-txapelketa');
    expect(detail.status).toBe(200);
    expect(detail.headers['content-type']).toContain('text/html');
    expect(detail.body.toString('utf8')).toContain('Oñati');

    const asset = await sendRawRequest(port, '/_astro/app.css');
    expect(asset.status).toBe(200);
    expect(asset.headers['content-type']).toContain('text/css');
    expect(asset.headers['cache-control']).toBe('public, max-age=31536000, immutable');

    const travRaw = await sendRawRequest(port, '/../secret.txt');
    expect([400, 404]).toContain(travRaw.status);
    expect(travRaw.body.toString('utf8')).not.toContain('do-not-leak');

    const travEncoded = await sendRawRequest(port, '/%2e%2e/secret.txt');
    expect([400, 404]).toContain(travEncoded.status);
    expect(travEncoded.body.toString('utf8')).not.toContain('do-not-leak');
  });

  it('serves newsletter API routes backed by local SQLite, rate-limits /api/subscribe, and marks /newsletter? noindex', async () => {
    const nlWithQuery = await sendRawRequest(port, '/newsletter?town=bilbao');
    expect(nlWithQuery.status).toBe(200);
    expect(nlWithQuery.headers['x-robots-tag']).toBe('noindex, nofollow');

    const payload = JSON.stringify({
      email: 'vps-test@example.eus',
      consent: true,
      lang: 'eu',
      sendDay: 5,
      filters: { originId: 'onati', maxKm: 45 },
    });
    const r1 = await sendRawRequest(
      port,
      '/api/subscribe',
      { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.10' },
      'POST',
      payload,
    );
    expect(r1.status).toBe(200);
    expect(r1.headers['x-robots-tag']).toBe('noindex, nofollow');

    const r2 = await sendRawRequest(
      port,
      '/api/subscribe',
      { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.10' },
      'POST',
      payload,
    );
    expect(r2.status).toBe(200);

    // 3rd request from same IP hits rate limit (maxRequests=2 in test config)
    const r3 = await sendRawRequest(
      port,
      '/api/subscribe',
      { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.10' },
      'POST',
      payload,
    );
    expect(r3.status).toBe(429);

    const preview = await sendRawRequest(
      port,
      '/api/admin/digest-preview?town=onati&km=60&lang=eu',
      { authorization: 'Bearer test-admin-secret' },
    );
    expect(preview.status).toBe(200);
    expect(preview.headers['content-type']).toContain('text/html');
    const previewHtml = preview.body.toString('utf8');
    expect(previewHtml).toContain('xake');
    expect(previewHtml).toContain('Gabonak');
    expect(previewHtml).toContain('9°–13°');
  });

  it('serves /api/weather with 7-day forecasts and slug filtering without needing newsletter DB', async () => {
    const allRes = await sendRawRequest(port, '/api/weather');
    expect(allRes.status).toBe(200);
    expect(allRes.headers['content-type']).toContain('application/json');
    expect(allRes.headers['cache-control']).toBe('public, max-age=1800');
    expect(allRes.headers['x-robots-tag']).toBe('noindex, nofollow');
    const allJson = JSON.parse(allRes.body.toString('utf8'));
    expect(allJson.forecasts['2026-12-12-onatiko-gaztelekuko-xxxii-xake-txapelketa']).toEqual({
      date: '2026-12-12',
      weatherCode: 51,
      tempMin: 9,
      tempMax: 13,
      precipProb: 40,
    });

    const oneRes = await sendRawRequest(
      port,
      '/api/weather?slug=2026-12-12-onatiko-gaztelekuko-xxxii-xake-txapelketa',
    );
    expect(oneRes.status).toBe(200);
    const oneJson = JSON.parse(oneRes.body.toString('utf8'));
    expect(Object.keys(oneJson.forecasts)).toEqual([
      '2026-12-12-onatiko-gaztelekuko-xxxii-xake-txapelketa',
    ]);
  });
});
