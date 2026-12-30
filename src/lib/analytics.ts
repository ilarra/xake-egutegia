export const UMAMI_EVENTS = {
  NEWSLETTER_CTA_CLICK: 'newsletter-cta-click',
  NEWSLETTER_SUBSCRIBE: 'newsletter-subscribe',
  NEWSLETTER_CONFIRMED: 'newsletter-confirmed',
  NEWSLETTER_PREFS_SAVE: 'newsletter-prefs-save',
  NEWSLETTER_UNSUBSCRIBE: 'newsletter-unsubscribe',
  ALERT_SUBSCRIBE: 'alert-subscribe',
  ALERT_CONFIRMED: 'alert-confirmed',
  ALERT_PREFS_SAVE: 'alert-prefs-save',
  ALERT_UNSUBSCRIBE: 'alert-unsubscribe',
  LIVE_VIEW_OPEN: 'live-view-open',
  LIVE_PUSH_OPEN: 'live-push-open',
  LIVE_PUSH_SUBSCRIBE: 'live-push-subscribe',
  LIVE_PUSH_UNSUBSCRIBE: 'live-push-unsubscribe',
  LIVE_PUSH_BLOCKED: 'live-push-blocked',
  LIVE_PIN_TOGGLE: 'live-pin-toggle',
  LIVE_TAB_SWITCH: 'live-tab-switch',
  LIVE_REFRESH: 'live-refresh',
  LIVE_SECTION_SWITCH: 'live-section-switch',
  ICS_MODAL_OPEN: 'ics-modal-open',
  ICS_SUBSCRIBE: 'ics-subscribe',
  WHATSAPP_SHARE: 'whatsapp-share',
  SHARE_LINK_COPY: 'share-link-copy',
  SUBMIT_MODAL_OPEN: 'submit-modal-open',
  CLUB_SUBMIT_INTENT: 'club-submit-intent',
  OUTBOUND_TOURNAMENT_LINK: 'outbound-tournament-link',
  POSTER_VIEW: 'poster-view',
  FILTER_APPLY: 'filter-apply',
  LANG_SWITCH: 'lang-switch',
} as const;

export type UmamiEventName = (typeof UMAMI_EVENTS)[keyof typeof UMAMI_EVENTS];
export type UmamiEventValue = string | number | boolean;
export type UmamiEventProps = Record<string, UmamiEventValue | null | undefined>;

interface QueuedUmamiEvent {
  name: UmamiEventName;
  data?: Record<string, UmamiEventValue>;
}

declare global {
  interface Window {
    umami?: {
      track: (eventName: string, eventData?: Record<string, UmamiEventValue>) => unknown;
    };
  }
}

const EMAIL_PATTERN = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const BLOCKED_PROP_KEYS = new Set([
  'endpoint',
  'p256dh',
  'auth',
  'managetoken',
  'manage_token',
  'token',
  'alert_token',
  'playername',
  'player_name',
  'pinnedplayername',
  'pinned_player_name',
  'pinnedplayerkey',
  'pinned_player_key',
]);
const MAX_STRING_LEN = 120;
const MAX_QUEUED_EVENTS = 20;

let pendingEvents: QueuedUmamiEvent[] = [];
let flushListenersAttached = false;

/**
 * Strip empty values and accidental PII (e.g. email addresses) before sending
 * custom event properties to Umami.
 */
export function sanitizeEventProps(props?: UmamiEventProps): Record<string, UmamiEventValue> | undefined {
  if (!props || typeof props !== 'object') return undefined;

  const clean: Record<string, UmamiEventValue> = {};
  let hasKeys = false;

  for (const [key, rawVal] of Object.entries(props)) {
    if (BLOCKED_PROP_KEYS.has(key.toLowerCase())) continue;
    if (rawVal === null || rawVal === undefined) continue;

    if (typeof rawVal === 'string') {
      const trimmed = rawVal.trim();
      if (!trimmed || EMAIL_PATTERN.test(trimmed)) continue;
      clean[key] = trimmed.length > MAX_STRING_LEN ? trimmed.slice(0, MAX_STRING_LEN) : trimmed;
      hasKeys = true;
      continue;
    }

    if (typeof rawVal === 'number') {
      if (!Number.isFinite(rawVal)) continue;
      clean[key] = rawVal;
      hasKeys = true;
      continue;
    }

    if (typeof rawVal === 'boolean') {
      clean[key] = rawVal;
      hasKeys = true;
    }
  }

  return hasKeys ? clean : undefined;
}

/**
 * Remove secret manage/confirm tokens from URLs before analytics ingestion.
 */
export function scrubSensitiveParams(raw: string, baseOrigin = 'https://xake.app'): string {
  if (typeof raw !== 'string' || !raw.includes('token=')) return raw;
  const isAbsolute = /^https?:\/\//i.test(raw);
  try {
    const u = new URL(raw, baseOrigin);
    u.searchParams.delete('token');
    u.searchParams.delete('alert_token');
    u.searchParams.delete('manage_token');
    return isAbsolute ? u.toString() : `${u.pathname}${u.search}${u.hash}`;
  } catch {
    return raw.replace(/([?&])(alert_token|manage_token|token)=[^&#]*/g, '$1').replace(/[?&]+$/, '');
  }
}

function dispatchToUmami(name: UmamiEventName, data?: Record<string, UmamiEventValue>): void {
  const tracker = typeof window !== 'undefined' ? window.umami?.track : undefined;
  if (typeof tracker !== 'function') return;
  try {
    if (data) {
      tracker.call(window.umami, name, data);
    } else {
      tracker.call(window.umami, name);
    }
  } catch {
    // Never break UI flows if analytics throws
  }
}

function flushPendingEvents(): void {
  if (typeof window === 'undefined' || typeof window.umami?.track !== 'function') return;
  if (pendingEvents.length === 0) return;

  const toFlush = pendingEvents;
  pendingEvents = [];
  flushListenersAttached = false;
  for (const item of toFlush) {
    dispatchToUmami(item.name, item.data);
  }
}

function clearPendingEvents(): void {
  pendingEvents = [];
  flushListenersAttached = false;
}

function attachBootFlushListeners(scriptEl: Element): void {
  if (flushListenersAttached) return;
  flushListenersAttached = true;

  const onLoad = () => flushPendingEvents();
  const onError = () => clearPendingEvents();

  if (typeof scriptEl.addEventListener === 'function') {
    scriptEl.addEventListener('load', onLoad, { once: true });
    scriptEl.addEventListener('error', onError, { once: true });
  }
  if (typeof window.addEventListener === 'function') {
    window.addEventListener('load', onLoad, { once: true });
  }
}

/**
 * Send a custom Umami event if available, or buffer briefly while the deferred
 * Umami script finishes booting.
 */
export function trackEvent(name: UmamiEventName, props?: UmamiEventProps): void {
  if (typeof window === 'undefined') return;
  const clean = sanitizeEventProps(props);

  if (typeof window.umami?.track === 'function') {
    dispatchToUmami(name, clean);
    return;
  }

  if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return;
  const scriptEl = document.querySelector('script[data-website-id]');
  if (!scriptEl) return;

  if (pendingEvents.length < MAX_QUEUED_EVENTS) {
    pendingEvents.push(clean ? { name, data: clean } : { name });
  }
  attachBootFlushListeners(scriptEl);
}

/**
 * Reset buffered analytics state (for deterministic unit tests).
 */
export function _resetAnalyticsQueueForTests(): void {
  clearPendingEvents();
}
