import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { onRequestGet as handleCalendarIcs } from '../functions/calendar.ics';
import tournamentsData from './generated/tournaments.json';
import { SITE_CONFIG } from './lib/config';
import { handleContestAlertsApi } from './lib/alerts/handlers';
import { handleCommunitiesApi } from './lib/communities/handlers';
import { handleLiveApi, type LiveApiDeps } from './lib/live/handlers';
import { createWebPushSender, readVapidConfigFromEnv, type WebPushSender } from './lib/live/push';
import { fanOutLiveEvent, startLiveTrackingHeartbeat } from './lib/live/scheduler';
import { handleNewsletterApi, type NewsletterDeps } from './lib/newsletter/handlers';
import { createResendSender } from './lib/newsletter/resend';
import { openSqliteDatabase, type SqliteDbHandle } from './lib/newsletter/sqlite-db';
import type { D1LikeDatabase, EmailSender } from './lib/newsletter/types';
import type { Tournament } from './lib/types';
import { getWeatherForTournaments } from './lib/weather';

export interface NewsletterServerOptions {
  dbPath?: string;
  db?: D1LikeDatabase;
  sender?: EmailSender;
  resendApiKey?: string;
  adminSecret?: string;
  mailFrom?: string;
  mailReplyTo?: string;
  siteUrl?: string;
  maxDailySends?: number;
  subscribeRateLimit?: { maxRequests: number; windowMs: number };
}

export interface LiveServerOptions {
  vapidPublicKey?: string | null;
  pushSender?: WebPushSender | null;
  fetchHtml?: (url: string) => Promise<string>;
  random?: () => number;
  subscribeRateLimit?: { maxRequests: number; windowMs: number };
}

export interface AppServerOptions {
  distDir?: string;
  canonicalHost?: string;
  weatherFetch?: typeof fetch;
  now?: () => Date;
  newsletter?: NewsletterServerOptions;
  live?: LiveServerOptions;
}

const MAX_API_BODY_BYTES = 64 * 1024;
const DEFAULT_SUBSCRIBE_RATE_LIMIT = { maxRequests: 10, windowMs: 10 * 60 * 1000 };
const DEFAULT_LIVE_SUBSCRIBE_RATE_LIMIT = { maxRequests: 20, windowMs: 10 * 60 * 1000 };

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.woff2': 'font/woff2',
};

function firstHeaderValue(value: string | string[] | undefined): string {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw) return '';
  return raw.split(',')[0].trim();
}

function stripPort(hostHeader: string): string {
  const lower = hostHeader.toLowerCase();
  if (lower.startsWith('[')) {
    const end = lower.indexOf(']');
    return end === -1 ? lower : lower.slice(0, end + 1);
  }
  const idx = lower.indexOf(':');
  return idx === -1 ? lower : lower.slice(0, idx);
}

function sendText(res: ServerResponse, status: number, body: string, isHead: boolean): void {
  const buf = Buffer.from(body, 'utf8');
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': String(buf.byteLength),
    'Cache-Control': 'no-store',
  });
  res.end(isHead ? undefined : buf);
}

function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  isHead: boolean,
  cacheControl: string = 'no-store',
): void {
  const buf = Buffer.from(JSON.stringify(body), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(buf.byteLength),
    'Cache-Control': cacheControl,
    'X-Robots-Tag': 'noindex, nofollow',
  });
  res.end(isHead ? undefined : buf);
}

async function readRequestBody(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.byteLength;
      if (total > maxBytes) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function cacheControlFor(urlPath: string, ext: string): string {
  if (urlPath.startsWith('/_astro/')) {
    return 'public, max-age=31536000, immutable';
  }
  if (urlPath === '/sw.js') {
    return 'no-cache';
  }
  if (ext === '.html' || ext === '.webmanifest' || urlPath.startsWith('/.well-known/')) {
    return 'public, max-age=0, must-revalidate';
  }
  return 'public, max-age=3600';
}

async function resolveStaticFile(
  distDir: string,
  decodedPathname: string,
): Promise<{ filePath: string; size: number } | null> {
  if (decodedPathname.includes('\0')) return null;

  const segments = decodedPathname.split('/');
  if (segments.includes('..')) return null;

  const rel = decodedPathname.replace(/^\/+/, '');
  const base = path.resolve(distDir, rel);
  if (base !== distDir && !base.startsWith(distDir + path.sep)) {
    return null;
  }

  const candidates = decodedPathname.endsWith('/')
    ? [path.join(base, 'index.html')]
    : [base, path.join(base, 'index.html')];

  for (const candidate of candidates) {
    if (candidate !== distDir && !candidate.startsWith(distDir + path.sep)) {
      continue;
    }
    try {
      const stat = await fsp.stat(candidate);
      if (stat.isFile()) {
        return { filePath: candidate, size: stat.size };
      }
    } catch {
      // Try next candidate
    }
  }
  return null;
}

export function resolveDefaultDistDir(): string {
  if (process.env.DIST_DIR) {
    return path.resolve(process.env.DIST_DIR);
  }
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(currentDir, '../dist');
}

function createIpRateLimiter(maxRequests: number, windowMs: number) {
  const hits = new Map<string, number[]>();
  return function allow(ip: string, nowMs: number = Date.now()): boolean {
    const cutoff = nowMs - windowMs;
    const prev = (hits.get(ip) || []).filter((ts) => ts > cutoff);
    if (prev.length >= maxRequests) {
      hits.set(ip, prev);
      return false;
    }
    prev.push(nowMs);
    hits.set(ip, prev);
    if (hits.size > 5000) {
      for (const [k, list] of hits.entries()) {
        const fresh = list.filter((ts) => ts > cutoff);
        if (fresh.length === 0) hits.delete(k);
        else hits.set(k, fresh);
      }
    }
    return true;
  };
}

export function createAppServer(options: AppServerOptions = {}): http.Server {
  const distDir = path.resolve(options.distDir || resolveDefaultDistDir());
  const canonicalHost = (options.canonicalHost || 'xake.app').toLowerCase();
  const wwwHost = `www.${canonicalHost}`;

  const nlOpts = options.newsletter || {};
  const liveOpts = options.live || {};
  let sqliteHandle: SqliteDbHandle | null = null;
  let resolvedDb: D1LikeDatabase | null = nlOpts.db || null;
  let dbInitFailed = false;

  const rateCfg = nlOpts.subscribeRateLimit || DEFAULT_SUBSCRIBE_RATE_LIMIT;
  const allowSubscribeIp = createIpRateLimiter(rateCfg.maxRequests, rateCfg.windowMs);
  const liveRateCfg = liveOpts.subscribeRateLimit || DEFAULT_LIVE_SUBSCRIBE_RATE_LIMIT;
  const allowLiveSubscribeIp = createIpRateLimiter(liveRateCfg.maxRequests, liveRateCfg.windowMs);

  const envVapid =
    liveOpts.vapidPublicKey === undefined && liveOpts.pushSender === undefined
      ? readVapidConfigFromEnv()
      : null;
  const resolvedVapidPublicKey =
    liveOpts.vapidPublicKey !== undefined ? liveOpts.vapidPublicKey : (envVapid?.publicKey ?? null);
  const resolvedPushSender =
    liveOpts.pushSender !== undefined
      ? liveOpts.pushSender
      : envVapid
        ? createWebPushSender(envVapid)
        : null;

  function ensureDb(): D1LikeDatabase | null {
    if (!resolvedDb && !dbInitFailed) {
      const dbPath = nlOpts.dbPath || process.env.NEWSLETTER_DB_PATH || '/data/newsletter.sqlite';
      try {
        sqliteHandle = openSqliteDatabase(dbPath);
        resolvedDb = sqliteHandle.db;
      } catch (err) {
        dbInitFailed = true;
        console.error(`Failed to open newsletter SQLite DB at ${dbPath}:`, err);
        return null;
      }
    }
    return resolvedDb;
  }

  function getNewsletterDeps(): NewsletterDeps | null {
    const db = ensureDb();
    if (!db) return null;

    const resendApiKey = nlOpts.resendApiKey ?? process.env.RESEND_API_KEY ?? '';
    const mailFrom = nlOpts.mailFrom ?? process.env.MAIL_FROM ?? 'xake.app <egutegia@xake.app>';
    const mailReplyTo =
      (nlOpts.mailReplyTo ?? process.env.MAIL_REPLY_TO ?? SITE_CONFIG.submissionEmail).trim() || undefined;
    const siteUrl = (nlOpts.siteUrl ?? process.env.SITE_URL ?? SITE_CONFIG.defaultSiteUrl).replace(/\/$/, '');
    const adminSecret = nlOpts.adminSecret ?? process.env.ADMIN_SECRET;
    const rawMax = nlOpts.maxDailySends ?? Number(process.env.MAX_DAILY_SENDS || 90);
    const maxDailySends = Number.isFinite(rawMax) && rawMax > 0 ? rawMax : 90;

    return {
      db,
      sender: nlOpts.sender || createResendSender(resendApiKey, mailFrom, fetch, mailReplyTo),
      tournaments: tournamentsData as Tournament[],
      siteUrl,
      adminSecret,
      maxDailySends,
      now: options.now,
      getWeather: (ts, todayISO) => getWeatherForTournaments(ts, todayISO, { fetchFn: options.weatherFetch }),
    };
  }

  function getLiveApiDeps(): LiveApiDeps | null {
    const db = ensureDb();
    if (!db) return null;
    const adminSecret = nlOpts.adminSecret ?? process.env.ADMIN_SECRET;
    return {
      db,
      tournaments: tournamentsData as Tournament[],
      vapidPublicKey: resolvedVapidPublicKey,
      pushSender: resolvedPushSender,
      now: options.now,
      random: liveOpts.random,
      adminSecret,
      fetchHtml: liveOpts.fetchHtml,
      scheduleFanOut: (slug, sectionKey) => {
        void fanOutLiveEvent(
          {
            db,
            tournaments: tournamentsData as Tournament[],
            pushSender: resolvedPushSender,
            now: options.now,
            random: liveOpts.random,
            fetchHtml: liveOpts.fetchHtml,
          },
          slug,
          sectionKey,
        ).catch((err) => {
          console.error('Live push fan-out failed:', err);
        });
      },
    };
  }

  const server = http.createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const method = (req.method || 'GET').toUpperCase();
    const isHead = method === 'HEAD';

    const fwdProto = firstHeaderValue(req.headers['x-forwarded-proto']).toLowerCase();
    const proto = fwdProto === 'https' ? 'https' : 'http';
    const rawHost =
      firstHeaderValue(req.headers['x-forwarded-host']) ||
      firstHeaderValue(req.headers.host) ||
      canonicalHost;
    const hostname = stripPort(rawHost);

    const rawUrl = req.url || '/';
    const rawPathOnly = rawUrl.split('?')[0];

    let url: URL;
    try {
      url = new URL(rawUrl, `${proto}://${rawHost}`);
    } catch {
      sendText(res, 400, 'Bad Request\n', isHead);
      return;
    }

    if (url.pathname === '/healthz') {
      if (method !== 'GET' && !isHead) {
        res.setHeader('Allow', 'GET, HEAD');
        sendText(res, 405, 'Method Not Allowed\n', false);
        return;
      }
      sendText(res, 200, 'ok\n', isHead);
      return;
    }

    if (hostname === wwwHost) {
      const target = new URL(url.pathname + url.search, `https://${canonicalHost}`);
      res.writeHead(301, {
        Location: target.toString(),
        'Content-Length': '0',
      });
      res.end();
      return;
    }

    if (url.pathname === '/calendar.ics') {
      if (method !== 'GET' && !isHead) {
        res.setHeader('Allow', 'GET, HEAD');
        sendText(res, 405, 'Method Not Allowed\n', false);
        return;
      }
      try {
        const webReq = new Request(`${proto}://${rawHost}${url.pathname}${url.search}`, { method });
        const webRes = await handleCalendarIcs({ request: webReq });
        const headers: Record<string, string> = {};
        webRes.headers.forEach((value, key) => {
          headers[key] = value;
        });
        const bodyBuf = Buffer.from(await webRes.arrayBuffer());
        headers['content-length'] = String(bodyBuf.byteLength);
        res.writeHead(webRes.status, headers);
        res.end(isHead ? undefined : bodyBuf);
      } catch (err) {
        console.error('Failed to generate calendar.ics:', err);
        sendText(res, 500, 'Internal Server Error\n', isHead);
      }
      return;
    }

    if (url.pathname.startsWith('/api/')) {
      const isLiveRoute =
        url.pathname.startsWith('/api/live/') || url.pathname === '/api/admin/run-live-tracking';
      const clientIp =
        firstHeaderValue(req.headers['cf-connecting-ip']) ||
        firstHeaderValue(req.headers['x-forwarded-for']) ||
        req.socket.remoteAddress ||
        'unknown';

      if (
        (url.pathname === '/api/subscribe' || url.pathname === '/api/contest-alerts/subscribe') &&
        method === 'POST'
      ) {
        if (!allowSubscribeIp(clientIp)) {
          sendJson(res, 429, { error: 'Too many requests, please try again later' }, isHead);
          return;
        }
      }

      if (url.pathname === '/api/live/push/subscribe' && method === 'POST') {
        if (!allowLiveSubscribeIp(clientIp)) {
          sendJson(res, 429, { error: 'Too many requests, please try again later' }, isHead);
          return;
        }
      }

      const liveDeps = isLiveRoute ? getLiveApiDeps() : null;
      const deps = isLiveRoute ? null : getNewsletterDeps();
      if ((isLiveRoute && !liveDeps) || (!isLiveRoute && !deps)) {
        sendJson(
          res,
          503,
          { error: isLiveRoute ? 'Live tracking database unavailable' : 'Newsletter database unavailable' },
          isHead,
        );
        return;
      }

      try {
        let bodyBuf: Buffer | undefined;
        if (method !== 'GET' && method !== 'HEAD') {
          try {
            bodyBuf = await readRequestBody(req, MAX_API_BODY_BYTES);
          } catch (err) {
            if (err instanceof Error && err.message === 'PAYLOAD_TOO_LARGE') {
              sendJson(res, 413, { error: 'Payload too large' }, isHead);
              return;
            }
            throw err;
          }
        }

        const reqHeaders = new Headers();
        for (const [k, v] of Object.entries(req.headers)) {
          if (typeof v === 'string') reqHeaders.set(k, v);
          else if (Array.isArray(v)) reqHeaders.set(k, v.join(', '));
        }

        const webReq = new Request(`${proto}://${rawHost}${url.pathname}${url.search}`, {
          method,
          headers: reqHeaders,
          body: bodyBuf && bodyBuf.byteLength > 0 ? new Uint8Array(bodyBuf) : undefined,
        });

        const webRes = isLiveRoute
          ? await handleLiveApi(webReq, liveDeps!)
          : (await handleNewsletterApi(webReq, deps!)) ||
            (await handleContestAlertsApi(webReq, deps!)) ||
            (await handleCommunitiesApi(webReq, deps!));
        if (!webRes) {
          sendJson(res, 404, { error: 'Not Found' }, isHead);
          return;
        }

        const outHeaders: Record<string, string> = {};
        webRes.headers.forEach((value, key) => {
          outHeaders[key] = value;
        });
        const outBuf = Buffer.from(await webRes.arrayBuffer());
        outHeaders['content-length'] = String(outBuf.byteLength);
        res.writeHead(webRes.status, outHeaders);
        res.end(isHead ? undefined : outBuf);
      } catch (err) {
        console.error('Newsletter API error:', err);
        sendJson(res, 500, { error: 'Internal Server Error' }, isHead);
      }
      return;
    }

    if (method !== 'GET' && !isHead) {
      res.setHeader('Allow', 'GET, HEAD');
      sendText(res, 405, 'Method Not Allowed\n', false);
      return;
    }

    let decodedRawPath: string;
    let decodedNormPath: string;
    try {
      decodedRawPath = decodeURIComponent(rawPathOnly);
      decodedNormPath = decodeURIComponent(url.pathname);
    } catch {
      sendText(res, 400, 'Bad Request\n', isHead);
      return;
    }

    if (decodedRawPath.split('/').includes('..')) {
      sendText(res, 404, 'Not Found\n', isHead);
      return;
    }

    const match = await resolveStaticFile(distDir, decodedNormPath);
    if (!match) {
      sendText(res, 404, 'Not Found\n', isHead);
      return;
    }

    const ext = path.extname(match.filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const cacheControl = cacheControlFor(url.pathname, ext);
    const respHeaders: Record<string, string> = {
      'Content-Type': contentType,
      'Content-Length': String(match.size),
      'Cache-Control': cacheControl,
    };

    const isPrivateQueryPage =
      url.pathname === '/publish' ||
      url.pathname === '/publish/' ||
      ((url.pathname === '/newsletter' || url.pathname === '/newsletter/') && Boolean(url.search)) ||
      (url.pathname.startsWith('/t/') &&
        (url.searchParams.has('alert_token') ||
          url.searchParams.has('alert_confirmed') ||
          url.searchParams.has('alert_unsubscribed') ||
          url.searchParams.has('alert_expired') ||
          url.searchParams.has('alert_error')));
    if (isPrivateQueryPage) {
      respHeaders['X-Robots-Tag'] = 'noindex, nofollow';
    }

    res.writeHead(200, respHeaders);

    if (isHead) {
      res.end();
      return;
    }

    const stream = fs.createReadStream(match.filePath);
    stream.on('error', (err) => {
      console.error('Static read error:', err);
      if (!res.headersSent) {
        sendText(res, 500, 'Internal Server Error\n', false);
      } else {
        res.destroy(err);
      }
    });
    stream.pipe(res);
  });

  server.on('close', () => {
    if (sqliteHandle) {
      try {
        sqliteHandle.close();
      } catch {
        // ignore close errors during shutdown
      }
      sqliteHandle = null;
    }
  });

  return server;
}

function isEntrypoint(): boolean {
  const entryArg = process.argv[1];
  if (!entryArg) return false;
  try {
    return fs.realpathSync(fileURLToPath(import.meta.url)) === fs.realpathSync(entryArg);
  } catch {
    return false;
  }
}

if (isEntrypoint()) {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '0.0.0.0';
  const distDir = resolveDefaultDistDir();
  const dbPath = process.env.NEWSLETTER_DB_PATH || '/data/newsletter.sqlite';

  let entrypointDb: SqliteDbHandle | null = null;
  try {
    entrypointDb = openSqliteDatabase(dbPath);
  } catch (err) {
    console.error(`Failed to open SQLite DB for live tracking heartbeat at ${dbPath}:`, err);
  }

  const envVapid = readVapidConfigFromEnv();
  const pushSender = envVapid ? createWebPushSender(envVapid) : null;
  const server = createAppServer({
    distDir,
    newsletter: entrypointDb ? { db: entrypointDb.db } : undefined,
    live: {
      vapidPublicKey: envVapid?.publicKey ?? null,
      pushSender,
    },
  });

  let heartbeat = entrypointDb
    ? startLiveTrackingHeartbeat({
        db: entrypointDb.db,
        tournaments: tournamentsData as Tournament[],
        pushSender,
      })
    : null;

  server.on('close', () => {
    heartbeat?.stop();
    heartbeat = null;
    if (entrypointDb) {
      try {
        entrypointDb.close();
      } catch {
        // ignore close errors during shutdown
      }
      entrypointDb = null;
    }
  });

  server.listen(port, host, () => {
    console.log(`xake.app listening on http://${host}:${port} (dist: ${distDir})`);
  });

  const shutdown = (signal: string) => {
    console.log(`Received ${signal}, shutting down...`);
    heartbeat?.stop();
    heartbeat = null;
    server.close(() => process.exit(0));
    server.closeIdleConnections?.();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}
