import { getMadridTodayISO } from '../filter';
import { isAdminAuthorized, jsonResponse, readJsonBody } from '../newsletter/handlers';
import type { D1LikeDatabase } from '../newsletter/types';
import type { Lang, Tournament } from '../types';
import { fetchLiveContestSnapshot } from './parsers';
import type { WebPushSender } from './push';
import { computeNextCheckAt, runLiveTrackingCycle } from './scheduler';
import { isLiveTrackingOpen, normalizePlayerKey, resolveLiveSources } from './sources';
import {
  deleteLiveWatchAndOrphanSub,
  findLiveWatchByEndpoint,
  findLiveWatchByManageToken,
  getLiveState,
  listActiveWatchesForTarget,
  persistLiveSnapshot,
  recordLiveFetchError,
  updateLiveNextCheckAt,
  updateLiveWatchPin,
  upsertLiveWatch,
  upsertPushSubscription,
} from './store';
import type { LiveContestSnapshot, LiveContestStateRow, LiveSource } from './types';
import { generateHexToken, normalizeLang } from '../newsletter/validation';

const REFRESH_COOLDOWN_MS = 2 * 60_000;
const MAX_ENDPOINT_LENGTH = 2048;
const MAX_KEY_LENGTH = 512;
const MAX_PINNED_NAME_LENGTH = 160;
const MAX_USER_AGENT_LENGTH = 512;
const BASE64URL_KEY_RE = /^[A-Za-z0-9\-_=]+$/;

export interface LiveApiDeps {
  db: D1LikeDatabase;
  tournaments: Tournament[];
  vapidPublicKey: string | null;
  pushSender: WebPushSender | null;
  now?: () => Date;
  random?: () => number;
  adminSecret?: string;
  fetchHtml?: (url: string) => Promise<string>;
  scheduleFanOut?: (slug: string, sectionKey: string) => void;
}

type CoalescedFetchOutcome =
  | {
      ok: true;
      state: LiveContestStateRow;
      snapshot: LiveContestSnapshot;
      advancedEventKey: string | null;
    }
  | {
      ok: false;
      state: LiveContestStateRow | null;
      error: string;
    };

const inFlightByDb = new WeakMap<object, Map<string, Promise<CoalescedFetchOutcome>>>();

function getInFlightMap(db: D1LikeDatabase): Map<string, Promise<CoalescedFetchOutcome>> {
  let map = inFlightByDb.get(db);
  if (!map) {
    map = new Map<string, Promise<CoalescedFetchOutcome>>();
    inFlightByDb.set(db, map);
  }
  return map;
}

function parseSnapshot(raw: string | null): LiveContestSnapshot | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as LiveContestSnapshot;
  } catch {
    return null;
  }
}

function sanitizeErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  const redacted = raw.replace(/https?:\/\/\S+/gi, '[redacted-url]').trim();
  return redacted.length > 200 ? redacted.slice(0, 200) : redacted;
}

function isBlockedPushHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (host.includes(':')) {
    if (host === '::' || host === '::1') return true;
    if (host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd')) return true;
    if (host.startsWith('::ffff:')) return true;
  }
  return false;
}

function validateHttpsEndpoint(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_ENDPOINT_LENGTH) return null;
  if (/[\s\x00-\x1f\x7f]/.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' || !parsed.hostname) return null;
    if (parsed.username || parsed.password) return null;
    if (parsed.port && parsed.port !== '443') return null;
    if (isBlockedPushHost(parsed.hostname)) return null;
    return trimmed;
  } catch {
    return null;
  }
}

function validatePushKey(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_KEY_LENGTH) return null;
  if (!BASE64URL_KEY_RE.test(trimmed)) return null;
  return trimmed;
}

function parseOptionalPin(
  raw: Record<string, unknown>,
):
  | { ok: true; pinnedPlayerKey: string | null; pinnedPlayerName: string | null }
  | { ok: false; error: string } {
  const hasKey = raw.pinnedPlayerKey !== undefined && raw.pinnedPlayerKey !== null;
  const hasName = raw.pinnedPlayerName !== undefined && raw.pinnedPlayerName !== null;

  if (hasKey && typeof raw.pinnedPlayerKey !== 'string') {
    return { ok: false, error: 'Invalid pinnedPlayerKey' };
  }
  if (hasName && typeof raw.pinnedPlayerName !== 'string') {
    return { ok: false, error: 'Invalid pinnedPlayerName' };
  }

  const rawName = hasName ? (raw.pinnedPlayerName as string).trim() : '';
  const rawKey = hasKey ? (raw.pinnedPlayerKey as string).trim() : '';

  if (!rawName && !rawKey) {
    return { ok: true, pinnedPlayerKey: null, pinnedPlayerName: null };
  }
  if (rawName.length > MAX_PINNED_NAME_LENGTH || rawKey.length > MAX_PINNED_NAME_LENGTH) {
    return { ok: false, error: 'Pinned player name is too long' };
  }

  const normalizedKey = normalizePlayerKey(rawKey || rawName);
  if (!normalizedKey) {
    return { ok: true, pinnedPlayerKey: null, pinnedPlayerName: null };
  }
  return {
    ok: true,
    pinnedPlayerKey: normalizedKey,
    pinnedPlayerName: rawName || null,
  };
}

function fetchAndPersistCoalesced(
  deps: LiveApiDeps,
  tournament: Tournament,
  source: LiveSource,
): Promise<CoalescedFetchOutcome> {
  const inFlight = getInFlightMap(deps.db);
  const key = `${tournament.slug}\0${source.sectionKey}`;
  const existingPromise = inFlight.get(key);
  if (existingPromise) {
    return existingPromise;
  }

  const task = (async (): Promise<CoalescedFetchOutcome> => {
    const currentState = await getLiveState(deps.db, tournament.slug, source.sectionKey);
    const nowDate = (deps.now ?? (() => new Date()))();
    const nowIso = nowDate.toISOString();
    const todayISO = getMadridTodayISO(nowDate);

    let fetched: { snapshot: LiveContestSnapshot; declaredTotalRounds: number | null };
    try {
      fetched = await fetchLiveContestSnapshot({
        source,
        dateEnd: tournament.date_end,
        todayISO,
        cachedTotalRounds: currentState?.declared_total_rounds ?? null,
        cachedRound: currentState?.highest_paired_round ?? 0,
        nowIso,
        fetchHtml: deps.fetchHtml,
      });
    } catch (err) {
      const message = sanitizeErrorMessage(err);
      const consecutiveErrors = (currentState?.consecutive_errors ?? 0) + 1;
      const nextCheckAt = computeNextCheckAt({
        tournament,
        now: nowDate,
        isNewRound: false,
        consecutiveErrors,
        random: deps.random,
      }).toISOString();
      const errorState = await recordLiveFetchError(deps.db, {
        slug: tournament.slug,
        sectionKey: source.sectionKey,
        provider: source.provider,
        sourceUrl: source.sourceUrl,
        error: message,
        nowIso,
        nextCheckAt,
      }).catch(() => currentState);
      return { ok: false, state: errorState, error: message };
    }

    const hasRealPairings =
      fetched.snapshot.currentRound > 0 && fetched.snapshot.pairings.some((r) => !r.isBye);
    const isNewRoundCandidate =
      hasRealPairings && fetched.snapshot.currentRound > (currentState?.highest_paired_round ?? 0);
    const shouldSetNextCheck =
      !currentState?.next_check_at ||
      isNewRoundCandidate ||
      (currentState?.consecutive_errors ?? 0) > 0;
    const nextCheckAt = shouldSetNextCheck
      ? computeNextCheckAt({
          tournament,
          now: nowDate,
          isNewRound: isNewRoundCandidate,
          consecutiveErrors: 0,
          random: deps.random,
        }).toISOString()
      : undefined;

    const persisted = await persistLiveSnapshot(deps.db, {
      slug: tournament.slug,
      sectionKey: source.sectionKey,
      provider: source.provider,
      sourceUrl: source.sourceUrl,
      snapshot: fetched.snapshot,
      declaredTotalRounds: fetched.declaredTotalRounds,
      dateEnd: tournament.date_end,
      nowIso,
      todayISO,
      nextCheckAt,
    });

    if (
      shouldSetNextCheck &&
      persisted.isNewRound !== isNewRoundCandidate &&
      !persisted.state.final_detected_at
    ) {
      const adjustedNextCheckAt = computeNextCheckAt({
        tournament,
        now: nowDate,
        isNewRound: persisted.isNewRound,
        consecutiveErrors: 0,
        random: deps.random,
      }).toISOString();
      await updateLiveNextCheckAt(
        deps.db,
        tournament.slug,
        source.sectionKey,
        adjustedNextCheckAt,
        nowIso,
      );
      persisted.state.next_check_at = adjustedNextCheckAt;
    }

    const storedSnapshot = parseSnapshot(persisted.state.snapshot_json) ?? fetched.snapshot;
    return {
      ok: true,
      state: persisted.state,
      snapshot: storedSnapshot,
      advancedEventKey: persisted.advancedEventKey,
    };
  })().finally(() => {
    inFlight.delete(key);
  });

  inFlight.set(key, task);
  return task;
}

function handleLiveConfig(request: Request, deps: LiveApiDeps): Response {
  if (request.method !== 'GET') {
    return jsonResponse({ error: 'Method Not Allowed' }, 405);
  }
  const pushEnabled = Boolean(deps.vapidPublicKey && deps.pushSender);
  return jsonResponse({
    pushEnabled,
    vapidPublicKey: pushEnabled ? deps.vapidPublicKey : null,
  });
}

async function handleLiveTournamentGet(
  request: Request,
  rawSlug: string,
  url: URL,
  deps: LiveApiDeps,
): Promise<Response> {
  if (request.method !== 'GET') {
    return jsonResponse({ error: 'Method Not Allowed' }, 405);
  }
  let slug: string;
  try {
    slug = decodeURIComponent(rawSlug).trim();
  } catch {
    return jsonResponse({ error: 'Invalid slug' }, 400);
  }
  if (!slug) {
    return jsonResponse({ error: 'Missing slug' }, 400);
  }

  const tournament = deps.tournaments.find((t) => t.slug === slug);
  if (!tournament) {
    return jsonResponse({ error: 'Tournament not found' }, 404);
  }

  const sources = resolveLiveSources(tournament);
  if (sources.length === 0) {
    return jsonResponse({
      eligible: false,
      trackingOpen: false,
      sections: [],
      sectionKey: null,
      sourceUrl: null,
      provider: null,
      snapshot: null,
      lastCheckedAt: null,
      stale: false,
      error: null,
    });
  }

  const sectionParam = url.searchParams.get('section')?.trim() || '';
  const source = sectionParam
    ? sources.find((s) => s.sectionKey === sectionParam)
    : sources[0];
  if (!source) {
    return jsonResponse({ error: 'Section not found' }, 404);
  }

  const nowDate = (deps.now ?? (() => new Date()))();
  const todayISO = getMadridTodayISO(nowDate);
  let state = await getLiveState(deps.db, slug, source.sectionKey);
  let snapshot = parseSnapshot(state?.snapshot_json ?? null);
  let fetchError: string | null = null;

  const wantsRefresh = url.searchParams.get('refresh') === '1';
  const lastCheckedMs = state?.last_checked_at ? Date.parse(state.last_checked_at) : NaN;
  const cooldownExpired =
    !Number.isFinite(lastCheckedMs) || nowDate.getTime() - lastCheckedMs >= REFRESH_COOLDOWN_MS;
  const inOutageCooldown = Boolean(snapshot === null && state?.last_error && !cooldownExpired);
  const shouldFetch = (snapshot === null && !inOutageCooldown) || (wantsRefresh && cooldownExpired);

  if (shouldFetch) {
    const outcome = await fetchAndPersistCoalesced(deps, tournament, source);
    state = outcome.state;
    if (outcome.ok) {
      snapshot = outcome.snapshot;
      if (
        outcome.advancedEventKey &&
        deps.scheduleFanOut &&
        outcome.state.latest_event_key &&
        outcome.state.latest_event_key !== outcome.state.last_fanned_out_event_key
      ) {
        const watches = await listActiveWatchesForTarget(deps.db, slug, source.sectionKey);
        if (watches.length > 0) {
          deps.scheduleFanOut(slug, source.sectionKey);
        }
      }
    } else {
      fetchError = outcome.error;
      snapshot = parseSnapshot(state?.snapshot_json ?? null);
    }
  }

  const sections = sources.map(({ sectionKey, label, provider, sourceUrl }) => ({
    sectionKey,
    label,
    provider,
    sourceUrl,
  }));
  const error = fetchError ?? state?.last_error ?? null;
  const stale = fetchError !== null || (snapshot !== null && Boolean(state?.last_error));

  return jsonResponse({
    eligible: true,
    trackingOpen: isLiveTrackingOpen(tournament, state, todayISO),
    sections,
    sectionKey: source.sectionKey,
    sourceUrl: source.sourceUrl,
    provider: source.provider,
    snapshot,
    lastCheckedAt: state?.last_checked_at ?? null,
    stale,
    error,
  });
}

async function handleLiveSubscribe(request: Request, deps: LiveApiDeps): Promise<Response> {
  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Method Not Allowed' }, 405);
  }
  if (!deps.vapidPublicKey || !deps.pushSender) {
    return jsonResponse({ error: 'Push notifications are not enabled' }, 503);
  }

  const rawBody = await readJsonBody(request);
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return jsonResponse({ error: 'Invalid request body' }, 400);
  }
  const raw = rawBody as Record<string, unknown>;

  const endpoint = validateHttpsEndpoint(raw.endpoint);
  if (!endpoint) {
    return jsonResponse({ error: 'Invalid push endpoint' }, 400);
  }

  const keysObj =
    raw.keys && typeof raw.keys === 'object' && !Array.isArray(raw.keys)
      ? (raw.keys as Record<string, unknown>)
      : null;
  const p256dh = validatePushKey(keysObj?.p256dh);
  const auth = validatePushKey(keysObj?.auth);
  if (!p256dh || !auth) {
    return jsonResponse({ error: 'Invalid push subscription keys' }, 400);
  }

  const slug = typeof raw.slug === 'string' ? raw.slug.trim() : '';
  if (!slug) {
    return jsonResponse({ error: 'Missing slug' }, 400);
  }

  const pin = parseOptionalPin(raw);
  if (!pin.ok) {
    return jsonResponse({ error: pin.error }, 400);
  }

  const tournament = deps.tournaments.find((t) => t.slug === slug);
  if (!tournament) {
    return jsonResponse({ error: 'Tournament not found' }, 404);
  }

  const sources = resolveLiveSources(tournament);
  if (sources.length === 0) {
    return jsonResponse({ error: 'Tournament is not eligible for live tracking' }, 400);
  }

  const rawSectionKey = typeof raw.sectionKey === 'string' ? raw.sectionKey.trim() : '';
  let source: LiveSource | undefined;
  if (rawSectionKey) {
    source = sources.find((s) => s.sectionKey === rawSectionKey);
    if (!source) {
      return jsonResponse({ error: 'Section not found' }, 404);
    }
  } else if (sources.length === 1) {
    source = sources[0];
  } else {
    return jsonResponse({ error: 'Section is required' }, 400);
  }

  const nowDate = (deps.now ?? (() => new Date()))();
  const nowIso = nowDate.toISOString();
  const todayISO = getMadridTodayISO(nowDate);
  let state = await getLiveState(deps.db, slug, source.sectionKey);

  if (!isLiveTrackingOpen(tournament, state, todayISO)) {
    return jsonResponse({ error: 'Tracking ended' }, 409);
  }

  let fetchOutcome: CoalescedFetchOutcome | null = null;
  let needsBaseline = false;
  let lastNotifiedEventKey: string | null = null;

  if (!parseSnapshot(state?.snapshot_json ?? null)) {
    const lastCheckedMs = state?.last_checked_at ? Date.parse(state.last_checked_at) : NaN;
    const inOutageCooldown =
      Boolean(state?.last_error) &&
      Number.isFinite(lastCheckedMs) &&
      nowDate.getTime() - lastCheckedMs < REFRESH_COOLDOWN_MS;
    if (inOutageCooldown) {
      needsBaseline = true;
      lastNotifiedEventKey = null;
    } else {
      fetchOutcome = await fetchAndPersistCoalesced(deps, tournament, source);
      if (fetchOutcome.ok) {
        state = fetchOutcome.state;
        if (!isLiveTrackingOpen(tournament, state, todayISO)) {
          return jsonResponse({ error: 'Tracking ended' }, 409);
        }
        needsBaseline = false;
        lastNotifiedEventKey = state.latest_event_key;
      } else {
        state = fetchOutcome.state ?? state;
        needsBaseline = true;
        lastNotifiedEventKey = null;
      }
    }
  } else {
    needsBaseline = false;
    lastNotifiedEventKey = state!.latest_event_key;
  }

  const lang = normalizeLang(raw.lang);
  const rawUa = request.headers.get('user-agent');
  const userAgent = rawUa ? rawUa.slice(0, MAX_USER_AGENT_LENGTH) : null;

  const sub = await upsertPushSubscription(deps.db, {
    endpoint,
    p256dh,
    auth,
    lang,
    userAgent,
    nowIso,
  });

  const watch = await upsertLiveWatch(deps.db, {
    subscriptionId: sub.id,
    slug,
    sectionKey: source.sectionKey,
    pinnedPlayerKey: pin.pinnedPlayerKey,
    pinnedPlayerName: pin.pinnedPlayerName,
    manageToken: generateHexToken(32),
    needsBaseline,
    lastNotifiedEventKey,
    nowIso,
  });

  // Only fan out after seeding the new watch so it never receives a stale push for the round it just joined.
  if (
    fetchOutcome?.ok &&
    fetchOutcome.advancedEventKey !== null &&
    deps.scheduleFanOut &&
    state?.latest_event_key &&
    state.latest_event_key !== state.last_fanned_out_event_key
  ) {
    const watches = await listActiveWatchesForTarget(deps.db, slug, source.sectionKey);
    if (watches.some((w) => w.id !== watch.id)) {
      deps.scheduleFanOut(slug, source.sectionKey);
    }
  }

  return jsonResponse({
    ok: true,
    manageToken: watch.manage_token,
    active: watch.status === 'active',
    pinnedPlayerKey: watch.pinned_player_key,
    pinnedPlayerName: watch.pinned_player_name,
  });
}

async function handleLiveUpdate(request: Request, deps: LiveApiDeps): Promise<Response> {
  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Method Not Allowed' }, 405);
  }
  const rawBody = await readJsonBody(request);
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return jsonResponse({ error: 'Invalid request body' }, 400);
  }
  const raw = rawBody as Record<string, unknown>;
  const manageToken = typeof raw.manageToken === 'string' ? raw.manageToken.trim() : '';
  if (!manageToken) {
    return jsonResponse({ error: 'Missing manageToken' }, 400);
  }

  const existing = await findLiveWatchByManageToken(deps.db, manageToken);
  if (!existing) {
    return jsonResponse({ error: 'Watch not found' }, 404);
  }
  if (existing.status !== 'active') {
    return jsonResponse({ error: 'Tracking ended' }, 409);
  }

  let lang: Lang | undefined;
  if (raw.lang !== undefined && raw.lang !== null) {
    if (raw.lang !== 'eu' && raw.lang !== 'es') {
      return jsonResponse({ error: 'Invalid lang' }, 400);
    }
    lang = raw.lang;
  }

  let pinnedPlayerKey = existing.pinned_player_key;
  let pinnedPlayerName = existing.pinned_player_name;
  if ('pinnedPlayerKey' in raw || 'pinnedPlayerName' in raw) {
    const pin = parseOptionalPin(raw);
    if (!pin.ok) {
      return jsonResponse({ error: pin.error }, 400);
    }
    pinnedPlayerKey = pin.pinnedPlayerKey;
    pinnedPlayerName = pin.pinnedPlayerName;
  }

  const nowIso = (deps.now ?? (() => new Date()))().toISOString();
  const updated = await updateLiveWatchPin(deps.db, manageToken, {
    pinnedPlayerKey,
    pinnedPlayerName,
    lang,
    nowIso,
  });
  if (!updated) {
    return jsonResponse({ error: 'Watch not found' }, 404);
  }

  return jsonResponse({
    ok: true,
    pinnedPlayerKey,
    pinnedPlayerName,
  });
}

async function handleLiveUnsubscribe(request: Request, deps: LiveApiDeps): Promise<Response> {
  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Method Not Allowed' }, 405);
  }
  const rawBody = await readJsonBody(request);
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return jsonResponse({ error: 'Invalid request body' }, 400);
  }
  const raw = rawBody as Record<string, unknown>;

  if (raw.manageToken !== undefined && raw.manageToken !== null) {
    const manageToken = typeof raw.manageToken === 'string' ? raw.manageToken.trim() : '';
    if (!manageToken) {
      return jsonResponse({ error: 'Invalid manageToken' }, 400);
    }
    const watch = await findLiveWatchByManageToken(deps.db, manageToken);
    if (!watch) {
      return jsonResponse({ error: 'Watch not found' }, 404);
    }
    await deleteLiveWatchAndOrphanSub(deps.db, watch.id, watch.subscription_id);
    return jsonResponse({ ok: true });
  }

  const endpoint = validateHttpsEndpoint(raw.endpoint);
  const slug = typeof raw.slug === 'string' ? raw.slug.trim() : '';
  const sectionKey = typeof raw.sectionKey === 'string' ? raw.sectionKey.trim() : '';
  if (!endpoint || !slug || !sectionKey) {
    return jsonResponse({ error: 'Missing manageToken or endpoint, slug, and sectionKey' }, 400);
  }

  const watch = await findLiveWatchByEndpoint(deps.db, endpoint, slug, sectionKey);
  if (!watch) {
    return jsonResponse({ error: 'Watch not found' }, 404);
  }
  await deleteLiveWatchAndOrphanSub(deps.db, watch.id, watch.subscription_id);
  return jsonResponse({ ok: true });
}

async function handleLiveStatus(request: Request, deps: LiveApiDeps): Promise<Response> {
  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Method Not Allowed' }, 405);
  }
  const rawBody = await readJsonBody(request);
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return jsonResponse({ error: 'Invalid request body' }, 400);
  }
  const raw = rawBody as Record<string, unknown>;

  const endpoint = validateHttpsEndpoint(raw.endpoint);
  const slug = typeof raw.slug === 'string' ? raw.slug.trim() : '';
  const sectionKey = typeof raw.sectionKey === 'string' ? raw.sectionKey.trim() : '';
  if (!endpoint || !slug || !sectionKey) {
    return jsonResponse({ error: 'Invalid endpoint, slug, or sectionKey' }, 400);
  }

  const watch = await findLiveWatchByEndpoint(deps.db, endpoint, slug, sectionKey);
  if (!watch) {
    return jsonResponse({
      active: false,
      manageToken: null,
      pinnedPlayerKey: null,
      pinnedPlayerName: null,
      lang: null,
    });
  }

  const active = watch.status === 'active';
  return jsonResponse({
    active,
    manageToken: active ? watch.manage_token : null,
    pinnedPlayerKey: active ? watch.pinned_player_key : null,
    pinnedPlayerName: active ? watch.pinned_player_name : null,
    lang: watch.lang,
  });
}

async function handleAdminRunLiveTracking(request: Request, deps: LiveApiDeps): Promise<Response> {
  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Method Not Allowed' }, 405);
  }
  if (!isAdminAuthorized(request, deps.adminSecret)) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }

  const rawBody = await readJsonBody(request);
  const raw =
    rawBody && typeof rawBody === 'object' && !Array.isArray(rawBody)
      ? (rawBody as Record<string, unknown>)
      : {};

  const slug = typeof raw.slug === 'string' && raw.slug.trim() ? raw.slug.trim() : undefined;
  const sectionKey =
    typeof raw.sectionKey === 'string' && raw.sectionKey.trim() ? raw.sectionKey.trim() : undefined;
  const force = raw.force === true;
  const dryRun = raw.dryRun === true;

  const summary = await runLiveTrackingCycle(
    {
      db: deps.db,
      tournaments: deps.tournaments,
      pushSender: deps.pushSender,
      now: deps.now,
      random: deps.random,
      fetchHtml: deps.fetchHtml,
    },
    { slug, sectionKey, force, dryRun },
  );

  return jsonResponse(summary);
}

export async function handleLiveApi(
  request: Request,
  deps: LiveApiDeps,
): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname === '/api/live/config') {
    return handleLiveConfig(request, deps);
  }
  const tournamentMatch = /^\/api\/live\/tournaments\/([^/]+)$/.exec(url.pathname);
  if (tournamentMatch) {
    return handleLiveTournamentGet(request, tournamentMatch[1], url, deps);
  }
  switch (url.pathname) {
    case '/api/live/push/subscribe':
      return handleLiveSubscribe(request, deps);
    case '/api/live/push/update':
      return handleLiveUpdate(request, deps);
    case '/api/live/push/unsubscribe':
      return handleLiveUnsubscribe(request, deps);
    case '/api/live/push/status':
      return handleLiveStatus(request, deps);
    case '/api/admin/run-live-tracking':
      return handleAdminRunLiveTracking(request, deps);
    default:
      return null;
  }
}
