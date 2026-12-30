import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  UMAMI_EVENTS,
  _resetAnalyticsQueueForTests,
  sanitizeEventProps,
  scrubSensitiveParams,
  trackEvent,
} from '../src/lib/analytics';

afterEach(() => {
  _resetAnalyticsQueueForTests();
  vi.unstubAllGlobals();
});

describe('UMAMI_EVENTS taxonomy', () => {
  it('uses unique lowercase kebab-case event names up to 50 chars', () => {
    const names = Object.values(UMAMI_EVENTS);
    expect(new Set(names).size).toBe(names.length);

    for (const name of names) {
      expect(name.length).toBeGreaterThan(0);
      expect(name.length).toBeLessThanOrEqual(50);
      expect(name).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    }
  });

  it('defines live round tracking event constants', () => {
    expect(UMAMI_EVENTS.LIVE_VIEW_OPEN).toBe('live-view-open');
    expect(UMAMI_EVENTS.LIVE_PUSH_OPEN).toBe('live-push-open');
    expect(UMAMI_EVENTS.LIVE_PUSH_SUBSCRIBE).toBe('live-push-subscribe');
    expect(UMAMI_EVENTS.LIVE_PUSH_UNSUBSCRIBE).toBe('live-push-unsubscribe');
    expect(UMAMI_EVENTS.LIVE_PUSH_BLOCKED).toBe('live-push-blocked');
    expect(UMAMI_EVENTS.LIVE_PIN_TOGGLE).toBe('live-pin-toggle');
    expect(UMAMI_EVENTS.LIVE_TAB_SWITCH).toBe('live-tab-switch');
    expect(UMAMI_EVENTS.LIVE_REFRESH).toBe('live-refresh');
    expect(UMAMI_EVENTS.LIVE_SECTION_SWITCH).toBe('live-section-switch');
  });
});

describe('sanitizeEventProps', () => {
  it('drops empty values, non-finite numbers, and accidental email PII while preserving valid props', () => {
    const longText = 'x'.repeat(150);
    const sanitized = sanitizeEventProps({
      lang: ' eu ',
      count: 12,
      instant: false,
      emptyStr: '   ',
      nil: null,
      undef: undefined,
      nanVal: Number.NaN,
      infVal: Number.POSITIVE_INFINITY,
      leakedEmail: 'player@example.com',
      longText,
    });

    expect(sanitized).toEqual({
      lang: 'eu',
      count: 12,
      instant: false,
      longText: 'x'.repeat(120),
    });
  });

  it('returns undefined when no valid properties remain', () => {
    expect(sanitizeEventProps(undefined)).toBeUndefined();
    expect(sanitizeEventProps({})).toBeUndefined();
    expect(sanitizeEventProps({ empty: '', email: 'user@xake.app', missing: null })).toBeUndefined();
  });

  it('strips accidental email values and sensitive push/player keys while preserving live tracking event props', () => {
    expect(
      sanitizeEventProps({
        slug: '2026-12-28-donostia-sub18',
        section: 'main',
        has_pin: true,
        lang: 'eu',
        email: 'parent@example.com',
        endpoint: 'https://fcm.googleapis.com/secret',
        p256dh: 'secret',
        auth: 'secret',
        manageToken: 'tok-1',
        pinnedPlayerName: 'Minor, Name',
      }),
    ).toEqual({
      slug: '2026-12-28-donostia-sub18',
      section: 'main',
      has_pin: true,
      lang: 'eu',
    });
  });
});

describe('scrubSensitiveParams', () => {
  it('strips token and alert_token while preserving benign params and hashes', () => {
    expect(scrubSensitiveParams('/newsletter?token=secret123&confirmed=1&day=4')).toBe(
      '/newsletter?confirmed=1&day=4',
    );
    expect(scrubSensitiveParams('/t/elorrio-2026?alert_token=sec_abc&alert_confirmed=1#detail-alerts')).toBe(
      '/t/elorrio-2026?alert_confirmed=1#detail-alerts',
    );
    expect(scrubSensitiveParams('/t/foo?manage_token=sec_xyz&section=sub-18#live')).toBe(
      '/t/foo?section=sub-18#live',
    );
    expect(scrubSensitiveParams('https://xake.app/t/foo?alert_token=xyz&town=onati#detail-alerts')).toBe(
      'https://xake.app/t/foo?town=onati#detail-alerts',
    );
    expect(scrubSensitiveParams('/?town=onati&km=45&cat=sub-12')).toBe('/?town=onati&km=45&cat=sub-12');
  });
});

describe('trackEvent', () => {
  it('calls window.umami.track with sanitized props when available', () => {
    const track = vi.fn();
    vi.stubGlobal('window', { umami: { track } });

    trackEvent(UMAMI_EVENTS.ALERT_SUBSCRIBE, {
      slug: 'onati-open',
      lang: 'eu',
      triggers: 'registration,bases',
      trigger_count: 2,
      instant: true,
      email: 'should-be-stripped@example.com',
      empty: '',
    });

    expect(track).toHaveBeenCalledTimes(1);
    expect(track).toHaveBeenCalledWith('alert-subscribe', {
      slug: 'onati-open',
      lang: 'eu',
      triggers: 'registration,bases',
      trigger_count: 2,
      instant: true,
    });
  });

  it('no-ops cleanly when window or umami is missing or throws', () => {
    expect(() => trackEvent(UMAMI_EVENTS.LANG_SWITCH, { from: 'eu', to: 'es' })).not.toThrow();

    vi.stubGlobal('window', {});
    expect(() => trackEvent(UMAMI_EVENTS.LANG_SWITCH, { from: 'eu', to: 'es' })).not.toThrow();

    vi.stubGlobal('window', {
      umami: {
        track: () => {
          throw new Error('boom');
        },
      },
    });
    expect(() => trackEvent(UMAMI_EVENTS.LANG_SWITCH, { from: 'eu', to: 'es' })).not.toThrow();
  });

  it('buffers page-load events while Umami script is loading and flushes on load', () => {
    const scriptListeners = new Map<string, Array<() => void>>();
    const windowListeners = new Map<string, Array<() => void>>();

    const mockScriptEl = {
      addEventListener: (event: string, fn: () => void) => {
        const list = scriptListeners.get(event) || [];
        list.push(fn);
        scriptListeners.set(event, list);
      },
    };

    const mockWindow: {
      umami?: { track: ReturnType<typeof vi.fn> };
      addEventListener: (event: string, fn: () => void) => void;
    } = {
      addEventListener: (event: string, fn: () => void) => {
        const list = windowListeners.get(event) || [];
        list.push(fn);
        windowListeners.set(event, list);
      },
    };

    vi.stubGlobal('window', mockWindow);
    vi.stubGlobal('document', {
      querySelector: (selector: string) => (selector === 'script[data-website-id]' ? mockScriptEl : null),
    });

    trackEvent(UMAMI_EVENTS.NEWSLETTER_CONFIRMED, { lang: 'eu', send_day: 4 });
    trackEvent(UMAMI_EVENTS.ALERT_CONFIRMED, { slug: 'onati-open', lang: 'es' });

    expect(scriptListeners.get('load')?.length).toBe(1);

    const track = vi.fn();
    mockWindow.umami = { track };

    for (const fn of scriptListeners.get('load') || []) {
      fn();
    }

    expect(track).toHaveBeenCalledTimes(2);
    expect(track).toHaveBeenNthCalledWith(1, 'newsletter-confirmed', { lang: 'eu', send_day: 4 });
    expect(track).toHaveBeenNthCalledWith(2, 'alert-confirmed', { slug: 'onati-open', lang: 'es' });

    // Flushing again does not replay already delivered events
    for (const fn of windowListeners.get('load') || []) {
      fn();
    }
    expect(track).toHaveBeenCalledTimes(2);
  });

  it('drops queued events if the Umami script fails to load (e.g. blocked)', () => {
    const scriptListeners = new Map<string, Array<() => void>>();
    const mockScriptEl = {
      addEventListener: (event: string, fn: () => void) => {
        const list = scriptListeners.get(event) || [];
        list.push(fn);
        scriptListeners.set(event, list);
      },
    };

    const windowListeners = new Map<string, Array<() => void>>();
    const mockWindow: {
      umami?: { track: ReturnType<typeof vi.fn> };
      addEventListener: (event: string, fn: () => void) => void;
    } = {
      addEventListener: (event: string, fn: () => void) => {
        const list = windowListeners.get(event) || [];
        list.push(fn);
        windowListeners.set(event, list);
      },
    };

    vi.stubGlobal('window', mockWindow);
    vi.stubGlobal('document', {
      querySelector: (selector: string) => (selector === 'script[data-website-id]' ? mockScriptEl : null),
    });

    trackEvent(UMAMI_EVENTS.NEWSLETTER_CONFIRMED, { lang: 'eu', send_day: 4 });
    for (const fn of scriptListeners.get('error') || []) {
      fn();
    }

    const track = vi.fn();
    mockWindow.umami = { track };
    for (const fn of windowListeners.get('load') || []) {
      fn();
    }

    expect(track).not.toHaveBeenCalled();
  });
});
