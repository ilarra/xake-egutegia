import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(import.meta.dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function readPngSize(filePath: string): { width: number; height: number } {
  const buf = fs.readFileSync(filePath);
  expect(buf.subarray(0, 8).equals(PNG_SIGNATURE), `${filePath} must be a valid PNG`).toBe(true);
  expect(buf.subarray(12, 16).toString('ascii'), `${filePath} must contain IHDR chunk`).toBe('IHDR');
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

interface ManifestIcon {
  src: string;
  sizes: string;
  type: string;
  purpose?: string;
}

interface WebManifest {
  id?: string;
  name?: string;
  short_name?: string;
  start_url?: string;
  scope?: string;
  display?: string;
  theme_color?: string;
  background_color?: string;
  icons?: ManifestIcon[];
}

describe('PWA assets and wiring', () => {
  it('ships a valid Web App Manifest with separate any and maskable PNG icons', () => {
    const raw = fs.readFileSync(path.join(PUBLIC_DIR, 'manifest.webmanifest'), 'utf8');
    const manifest = JSON.parse(raw) as WebManifest;

    expect(manifest.id).toBe('/');
    expect(manifest.start_url).toBe('/');
    expect(manifest.scope).toBe('/');
    expect(manifest.display).toBe('standalone');
    expect(manifest.name?.trim().length).toBeGreaterThan(0);
    expect(manifest.short_name?.trim().length).toBeGreaterThan(0);
    expect(manifest.theme_color).toBeTruthy();
    expect(manifest.background_color).toBeTruthy();

    const icons = manifest.icons || [];
    expect(icons.length).toBeGreaterThanOrEqual(4);

    for (const icon of icons) {
      expect(icon.type).toBe('image/png');
      expect(icon.purpose).not.toBe('any maskable');
      const [w, h] = icon.sizes.split('x').map(Number);
      const iconPath = path.join(PUBLIC_DIR, icon.src.replace(/^\/+/, ''));
      expect(fs.existsSync(iconPath), `missing icon file: ${iconPath}`).toBe(true);
      expect(readPngSize(iconPath)).toEqual({ width: w, height: h });
    }

    for (const purpose of ['any', 'maskable', 'monochrome']) {
      for (const size of ['192x192', '512x512']) {
        expect(
          icons.some((i) => i.purpose === purpose && i.sizes === size && i.type === 'image/png'),
          `missing ${size} ${purpose} PNG icon`,
        ).toBe(true);
      }
    }

    const appleIconPath = path.join(PUBLIC_DIR, 'apple-touch-icon.png');
    expect(fs.existsSync(appleIconPath)).toBe(true);
    expect(readPngSize(appleIconPath)).toEqual({ width: 180, height: 180 });
  });

  it('ships a syntactically valid service worker that bypasses dynamic and private routes', () => {
    const swPath = path.join(PUBLIC_DIR, 'sw.js');
    const code = fs.readFileSync(swPath, 'utf8');

    expect(() => new vm.Script(code, { filename: 'sw.js' })).not.toThrow();

    expect(code).toContain('xake-v2');
    for (const listener of ["'install'", "'activate'", "'fetch'", "'push'", "'notificationclick'"]) {
      expect(code).toContain(`addEventListener(${listener}`);
    }

    for (const bypassToken of ['/api/', '/calendar.ics', '/publish', '/sw.js', '/.well-known/', "'token'", "'alert_token'", "'push_event'"]) {
      expect(code).toContain(bypassToken);
    }
    expect(code).toContain("url.searchParams.get('from') === 'push'");
    expect(code).toMatch(
      /if\s*\([^)]*url\.pathname === '\/manifest\.webmanifest'[^)]*url\.pathname === '\/tournaments\.json'[^)]*url\.pathname === '\/tournaments-extended\.json'[^)]*\)/,
    );
  });

  it('shows notifications on push and guards notificationclick against cross-origin URLs', async () => {
    const swPath = path.join(PUBLIC_DIR, 'sw.js');
    const code = fs.readFileSync(swPath, 'utf8');

    const listeners = new Map<string, (event: unknown) => void>();
    const showNotificationCalls: Array<{ title: string; options: Record<string, unknown> }> = [];
    const openedWindows: string[] = [];
    const navigatedWindows: string[] = [];
    const focusedWindows: string[] = [];
    let mockClients: Array<{ url: string; navigate: (u: string) => Promise<unknown>; focus: () => Promise<void> }> = [];

    const selfMock = {
      location: { origin: 'https://xake.app' },
      addEventListener(type: string, handler: (event: unknown) => void) {
        listeners.set(type, handler);
      },
      registration: {
        async showNotification(title: string, options: Record<string, unknown>) {
          showNotificationCalls.push({ title, options });
        },
      },
      clients: {
        async matchAll() {
          return mockClients;
        },
        async openWindow(url: string) {
          openedWindows.push(url);
        },
      },
      skipWaiting() {},
    };

    const context = vm.createContext({ self: selfMock, URL, Response, Promise });
    vm.runInContext(code, context, { filename: 'sw.js' });

    const pushHandler = listeners.get('push');
    const clickHandler = listeners.get('notificationclick');
    expect(pushHandler).toBeTypeOf('function');
    expect(clickHandler).toBeTypeOf('function');

    const pushPending: Promise<unknown>[] = [];
    pushHandler!({
      data: {
        json: () => ({
          title: 'I Donostiako Gazte Sub-18 — R4',
          body: '7. mahaia (Zuriak)',
          url: '/t/2026-12-28-donosti-sub18#live',
          tag: 'live:2026-12-28-donosti-sub18:main',
        }),
      },
      waitUntil(p: Promise<unknown>) {
        pushPending.push(p);
      },
    });
    await Promise.all(pushPending);
    expect(showNotificationCalls).toEqual([
      {
        title: 'I Donostiako Gazte Sub-18 — R4',
        options: {
          body: '7. mahaia (Zuriak)',
          icon: '/icons/icon-192.png',
          badge: '/icons/icon-192.png',
          tag: 'live:2026-12-28-donosti-sub18:main',
          renotify: true,
          data: { url: '/t/2026-12-28-donosti-sub18#live' },
        },
      },
    ]);

    // Reject cross-origin and protocol-relative URLs, falling back to '/'
    for (const unsafeUrl of ['https://evil.example/phish', '//evil.example/phish', 'javascript:alert(1)']) {
      openedWindows.length = 0;
      let closed = false;
      const pending: Promise<unknown>[] = [];
      clickHandler!({
        notification: {
          close() {
            closed = true;
          },
          data: { url: unsafeUrl },
        },
        waitUntil(p: Promise<unknown>) {
          pending.push(p);
        },
      });
      await Promise.all(pending);
      expect(closed).toBe(true);
      expect(openedWindows).toEqual(['https://xake.app/']);
    }

    // Reuse existing same-origin window client for safe relative path
    mockClients = [
      {
        url: 'https://xake.app/',
        async navigate(u: string) {
          navigatedWindows.push(u);
          return this;
        },
        async focus() {
          focusedWindows.push('focused');
        },
      },
    ];
    openedWindows.length = 0;
    const reusePending: Promise<unknown>[] = [];
    clickHandler!({
      notification: {
        close() {},
        data: { url: '/t/2026-12-28-donosti-sub18?section=open&from=push&push_event=round_pairings#live' },
      },
      waitUntil(p: Promise<unknown>) {
        reusePending.push(p);
      },
    });
    await Promise.all(reusePending);
    expect(navigatedWindows).toEqual([
      'https://xake.app/t/2026-12-28-donosti-sub18?section=open&from=push&push_event=round_pairings#live',
    ]);
    expect(focusedWindows).toEqual(['focused']);
    expect(openedWindows).toEqual([]);
  });

  it('links manifest, icons, and service worker registration from BaseLayout.astro', () => {
    const layout = fs.readFileSync(path.join(ROOT, 'src/layouts/BaseLayout.astro'), 'utf8');

    expect(layout).toContain('/manifest.webmanifest');
    expect(layout).toContain('/apple-touch-icon.png');
    expect(layout).toContain('/icons/icon-192.png');
    expect(layout).toContain("navigator.serviceWorker.register('/sw.js'");
    expect(layout).toContain("u.searchParams.delete('manage_token')");
    expect(layout).toContain("u.searchParams.delete('push_event')");
    expect(layout).toContain("u.searchParams.get('from') === 'push'");
  });

  it('ships a valid Digital Asset Links file for the Android TWA', () => {
    const assetlinksPath = path.join(PUBLIC_DIR, '.well-known', 'assetlinks.json');
    expect(fs.existsSync(assetlinksPath), 'missing public/.well-known/assetlinks.json').toBe(true);

    const parsed = JSON.parse(fs.readFileSync(assetlinksPath, 'utf8')) as Array<{
      relation?: string[];
      target?: {
        namespace?: string;
        package_name?: string;
        sha256_cert_fingerprints?: string[];
      };
    }>;

    expect(Array.isArray(parsed)).toBe(true);
    const match = parsed.find(
      (entry) =>
        entry.relation?.includes('delegate_permission/common.handle_all_urls') &&
        entry.target?.namespace === 'android_app' &&
        entry.target?.package_name === 'app.xake.twa',
    );
    expect(match, 'assetlinks.json must associate app.xake.twa').toBeDefined();

    const fingerprints = match?.target?.sha256_cert_fingerprints || [];
    expect(fingerprints.length).toBeGreaterThanOrEqual(1);
    for (const fp of fingerprints) {
      expect(fp).toMatch(/^[0-9A-F]{2}(:[0-9A-F]{2}){31}$/);
    }
  });
});
