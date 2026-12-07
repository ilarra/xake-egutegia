import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { onRequestGet as handleCalendarIcs } from '../functions/calendar.ics';

export interface AppServerOptions {
  distDir?: string;
  canonicalHost?: string;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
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

function cacheControlFor(urlPath: string, ext: string): string {
  if (urlPath.startsWith('/_astro/')) {
    return 'public, max-age=31536000, immutable';
  }
  if (ext === '.html') {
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

export function createAppServer(options: AppServerOptions = {}): http.Server {
  const distDir = path.resolve(options.distDir || resolveDefaultDistDir());
  const canonicalHost = (options.canonicalHost || 'xake.app').toLowerCase();
  const wwwHost = `www.${canonicalHost}`;

  return http.createServer(async (req: IncomingMessage, res: ServerResponse) => {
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

    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': String(match.size),
      'Cache-Control': cacheControl,
    });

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
  const server = createAppServer({ distDir });

  server.listen(port, host, () => {
    console.log(`xake.app listening on http://${host}:${port} (dist: ${distDir})`);
  });

  const shutdown = (signal: string) => {
    console.log(`Received ${signal}, shutting down...`);
    server.close(() => process.exit(0));
    server.closeIdleConnections?.();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}
