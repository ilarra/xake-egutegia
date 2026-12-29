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

    for (const purpose of ['any', 'maskable']) {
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

    for (const listener of ["'install'", "'activate'", "'fetch'"]) {
      expect(code).toContain(`addEventListener(${listener}`);
    }

    for (const bypassToken of ['/api/', '/calendar.ics', '/publish', '/sw.js', "'token'", "'alert_token'"]) {
      expect(code).toContain(bypassToken);
    }
  });

  it('links manifest, icons, and service worker registration from BaseLayout.astro', () => {
    const layout = fs.readFileSync(path.join(ROOT, 'src/layouts/BaseLayout.astro'), 'utf8');

    expect(layout).toContain('/manifest.webmanifest');
    expect(layout).toContain('/apple-touch-icon.png');
    expect(layout).toContain('/icons/icon-192.png');
    expect(layout).toContain("navigator.serviceWorker.register('/sw.js'");
  });
});
