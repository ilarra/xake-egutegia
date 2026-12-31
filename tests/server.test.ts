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
  const sentOneUrls: string[] = [];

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
    fs.writeFileSync(path.join(distDir, 'manifest.webmanifest'), '{"name":"xake.app"}', 'utf8');
    fs.writeFileSync(path.join(distDir, 'sw.js'), "self.addEventListener('fetch', () => {});", 'utf8');
    fs.mkdirSync(path.join(distDir, '.well-known'), { recursive: true });
    fs.writeFileSync(
      path.join(distDir, '.well-known', 'assetlinks.json'),
      JSON.stringify([
        {
          relation: ['delegate_permission/common.handle_all_urls'],
          target: {
            namespace: 'android_app',
            package_name: 'app.xake.twa',
            sha256_cert_fingerprints: [
              '00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF',
            ],
          },
        },
      ]),
      'utf8',
    );
    fs.writeFileSync(
      path.join(distDir, 't', '2026-12-12-onatiko-gaztelekuko-xxxii-xake-txapelketa', 'index.html'),
      '<!doctype html><h1>Oñati</h1>',
      'utf8',
    );
    fs.mkdirSync(path.join(distDir, 'newsletter'), { recursive: true });
    fs.writeFileSync(path.join(distDir, 'newsletter', 'index.html'), '<!doctype html><h1>Newsletter</h1>', 'utf8');
    fs.mkdirSync(path.join(distDir, 'publish'), { recursive: true });
    fs.writeFileSync(path.join(distDir, 'publish', 'index.html'), '<!doctype html><h1>Publish</h1>', 'utf8');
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
          async sendOne(msg) {
            const match = msg.text.match(/https?:\/\/\S+/);
            if (match) sentOneUrls.push(match[0]);
            return { ok: true, id: 'mock_1' };
          },
          async sendBatch(msgs) {
            return { results: msgs.map((_, i) => ({ ok: true, id: `mock_b_${i}` })) };
          },
        },
        subscribeRateLimit: { maxRequests: 2, windowMs: 60_000 },
      },
      live: {
        vapidPublicKey: 'BPx-server-test-vapid-key',
        pushSender: {
          async send() {
            return { ok: true, statusCode: 201 };
          },
        },
        fetchHtml: async () => {
          throw new Error('Upstream unavailable in server test');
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

  it('serves /manifest.webmanifest and /sw.js with proper MIME types and cache headers', async () => {
    const manifest = await sendRawRequest(port, '/manifest.webmanifest');
    expect(manifest.status).toBe(200);
    expect(manifest.headers['content-type']).toBe('application/manifest+json; charset=utf-8');
    expect(manifest.headers['cache-control']).toBe('public, max-age=0, must-revalidate');

    const sw = await sendRawRequest(port, '/sw.js');
    expect(sw.status).toBe(200);
    expect(sw.headers['content-type']).toBe('application/javascript; charset=utf-8');
    expect(sw.headers['cache-control']).toBe('no-cache');

    const assetlinks = await sendRawRequest(port, '/.well-known/assetlinks.json');
    expect(assetlinks.status).toBe(200);
    expect(assetlinks.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(assetlinks.headers['cache-control']).toBe('public, max-age=0, must-revalidate');
    const parsedLinks = JSON.parse(assetlinks.body.toString('utf8'));
    expect(Array.isArray(parsedLinks)).toBe(true);
    expect(parsedLinks[0]?.target?.package_name).toBe('app.xake.twa');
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

  it('does not expose /api/weather publicly (weather stays newsletter-only)', async () => {
    const res = await sendRawRequest(port, '/api/weather');
    expect(res.status).toBe(404);
  });

  it('serves contest alert API routes, sets noindex on /t/*?alert_* URLs, rate-limits subscribe, and runs admin alert batch', async () => {
    const slug = '2026-12-12-onatiko-gaztelekuko-xxxii-xake-txapelketa';
    const noindexPage = await sendRawRequest(port, `/t/${slug}?alert_confirmed=1`);
    expect(noindexPage.status).toBe(200);
    expect(noindexPage.headers['x-robots-tag']).toBe('noindex, nofollow');

    const alertPayload = JSON.stringify({
      email: 'onati-family@example.eus',
      slug,
      lang: 'eu',
      triggers: ['roster', 'details'],
      consent: true,
    });

    const s1 = await sendRawRequest(
      port,
      '/api/contest-alerts/subscribe',
      { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.20' },
      'POST',
      alertPayload,
    );
    expect(s1.status).toBe(200);
    expect(s1.headers['x-robots-tag']).toBe('noindex, nofollow');

    const confirmUrl = sentOneUrls.find((u) => u.includes('/api/contest-alerts/confirm?token='));
    expect(confirmUrl).toBeTruthy();
    const parsedConfirm = new URL(confirmUrl!);
    const confirmRes = await sendRawRequest(port, parsedConfirm.pathname + parsedConfirm.search);
    expect(confirmRes.status).toBe(302);
    expect(confirmRes.headers.location).toContain(`/t/${slug}?alert_confirmed=1&alert_token=`);

    // Rate limit check for /api/contest-alerts/subscribe (2nd and 3rd calls from same IP)
    const s2 = await sendRawRequest(
      port,
      '/api/contest-alerts/subscribe',
      { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.20' },
      'POST',
      alertPayload,
    );
    expect(s2.status).toBe(200);
    const s3 = await sendRawRequest(
      port,
      '/api/contest-alerts/subscribe',
      { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.20' },
      'POST',
      alertPayload,
    );
    expect(s3.status).toBe(429);

    const unauth = await sendRawRequest(port, '/api/admin/run-contest-alerts', {}, 'POST', '{}');
    expect(unauth.status).toBe(401);

    const adminRun = await sendRawRequest(
      port,
      '/api/admin/run-contest-alerts',
      { authorization: 'Bearer test-admin-secret', 'content-type': 'application/json' },
      'POST',
      JSON.stringify({ dryRun: true }),
    );
    expect(adminRun.status).toBe(200);
    const adminJson = JSON.parse(adminRun.body.toString('utf8'));
    expect(adminJson.todayISO).toBe('2026-12-10');
    expect(adminJson.dryRun).toBe(true);
    expect(adminJson.checked).toBe(1);
  });

  it('serves /publish with noindex and exposes auth-gated community queue and publish persistence', async () => {
    const pubPage = await sendRawRequest(port, '/publish');
    expect(pubPage.status).toBe(200);
    expect(pubPage.headers['x-robots-tag']).toBe('noindex, nofollow');

    const unauthQueue = await sendRawRequest(port, '/api/admin/communities/queue');
    expect(unauthQueue.status).toBe(401);

    const authHeaders = {
      authorization: 'Bearer test-admin-secret',
      'content-type': 'application/json',
    };
    const queueRes1 = await sendRawRequest(port, '/api/admin/communities/queue', authHeaders);
    expect(queueRes1.status).toBe(200);
    const queueJson1 = JSON.parse(queueRes1.body.toString('utf8'));
    expect(queueJson1.communities[0].communityId).toBe('onati');
    const sub8 = queueJson1.communities[0].channels.find((c: { channel: { id: string } }) => c.channel.id === 'onati-sub-8');
    expect(sub8).toBeTruthy();

    if (sub8.posts.length > 0) {
      const target = sub8.posts[0];
      const markRes = await sendRawRequest(
        port,
        '/api/admin/communities/publish',
        authHeaders,
        'POST',
        JSON.stringify({
          channelId: 'onati-sub-8',
          postKey: target.postKey,
          postKind: target.postKind,
          slug: target.slug,
          includedSlugs: target.includedSlugs,
          messageText: target.messageText,
          status: 'published',
        }),
      );
      expect(markRes.status).toBe(200);

      const queueRes2 = await sendRawRequest(
        port,
        '/api/admin/communities/queue?channelId=onati-sub-8',
        authHeaders,
      );
      expect(queueRes2.status).toBe(200);
      const queueJson2 = JSON.parse(queueRes2.body.toString('utf8'));
      expect(queueJson2.communities[0].channels[0].posts[0].status).toBe('published');
      expect(queueJson2.communities[0].channels[0].pendingCount).toBe(0);

      if (target.includedSlugs.length > 0) {
        const dupSlug = target.includedSlugs[0];
        const dupRes = await sendRawRequest(
          port,
          '/api/admin/communities/publish',
          authHeaders,
          'POST',
          JSON.stringify({
            channelId: 'onati-sub-8',
            postKey: `contest:${dupSlug}`,
            postKind: 'contest',
            slug: dupSlug,
            includedSlugs: [dupSlug],
            messageText: 'Duplicate spotlight',
            status: 'published',
          }),
        );
        expect(dupRes.status).toBe(409);
      }
    }
  });

  it('serves /api/live/config, rate-limits /api/live/push/subscribe, and auth-gates /api/admin/run-live-tracking', async () => {
    const cfg = await sendRawRequest(port, '/api/live/config');
    expect(cfg.status).toBe(200);
    expect(cfg.headers['cache-control']).toBe('no-store');
    expect(cfg.headers['x-robots-tag']).toBe('noindex, nofollow');
    expect(JSON.parse(cfg.body.toString('utf8'))).toEqual({
      pushEnabled: true,
      vapidPublicKey: 'BPx-server-test-vapid-key',
    });

    const subBody = JSON.stringify({
      endpoint: 'https://push.example.com/server-test-1',
      keys: { p256dh: 'p256dh_srv_test', auth: 'auth_srv_test' },
      slug: '2026-12-12-onatiko-gaztelekuko-xxxii-xake-txapelketa',
      sectionKey: 'main',
      lang: 'eu',
    });
    const r1 = await sendRawRequest(
      port,
      '/api/live/push/subscribe',
      { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.30' },
      'POST',
      subBody,
    );
    expect(r1.status).toBe(200);
    expect(r1.headers['cache-control']).toBe('no-store');
    expect(r1.headers['x-robots-tag']).toBe('noindex, nofollow');

    const r2 = await sendRawRequest(
      port,
      '/api/live/push/subscribe',
      { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.30' },
      'POST',
      subBody,
    );
    expect(r2.status).toBe(200);

    const r3 = await sendRawRequest(
      port,
      '/api/live/push/subscribe',
      { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.30' },
      'POST',
      subBody,
    );
    expect(r3.status).toBe(429);

    const unauth = await sendRawRequest(port, '/api/admin/run-live-tracking', {}, 'POST', '{}');
    expect(unauth.status).toBe(401);

    const authRun = await sendRawRequest(
      port,
      '/api/admin/run-live-tracking',
      { authorization: 'Bearer test-admin-secret', 'content-type': 'application/json' },
      'POST',
      JSON.stringify({ dryRun: true, force: true }),
    );
    expect(authRun.status).toBe(200);
    expect(JSON.parse(authRun.body.toString('utf8'))).toMatchObject({
      checked: 1,
      sent: 0,
    });
  });
});
