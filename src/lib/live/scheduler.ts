import { getMadridNow, parseTimeToMinutes } from '../filter';
import type { D1LikeDatabase } from '../newsletter/types';
import { addDaysISO } from '../newsletter/validation';
import type { Tournament } from '../types';
import { buildLivePushPayload } from './messages';
import { fetchLiveContestSnapshot } from './parsers';
import type { WebPushSender } from './push';
import { resolveLiveSources } from './sources';
import {
  claimLivePushSend,
  claimRetryablePushSends,
  countPendingRetriesForEvent,
  deletePushSubscriptionById,
  eventKeyRank,
  expireWatchesForTarget,
  getLiveState,
  listActiveWatchedTargets,
  listActiveWatchesForTarget,
  markLiveEventFannedOut,
  markLivePushSendFailed,
  markLivePushSendSent,
  persistLiveSnapshot,
  purgeExpiredLiveData,
  reclaimStuckSendingRows,
  recordLiveFetchError,
  resolveNeedsBaselineWatches,
  updateLiveNextCheckAt,
  updateWatchLastNotified,
} from './store';
import type {
  LiveContestSnapshot,
  LiveContestStateRow,
  LiveEventType,
  LiveTrackingRunSummary,
} from './types';

const DEFAULT_START_MIN = 9 * 60;
const PRE_START_LEAD_MIN = 30;
const QUIET_START_MIN = 22 * 60 + 30;
const QUIET_END_MIN = 8 * 60 + 30;
const STEADY_BASE_MIN = 5;
const STEADY_JITTER_MIN = 5;
const POST_PAIRING_JITTER_MIN = 5;
const ERROR_BASE_MIN = 5;
const ERROR_MAX_MIN = 60;
const ERROR_MAX_EXP = 4;
const ERROR_JITTER_MS = 60_000;
const MAX_PUSH_ATTEMPTS = 3;
const RETRY_DELAY_1_MS = 2 * 60_000;
const RETRY_DELAY_2_MS = 10 * 60_000;
const STUCK_SENDING_MS = 5 * 60_000;
const FINAL_EXPIRY_GRACE_MS = 60 * 60_000;
const DAILY_PURGE_INTERVAL_MS = 24 * 60 * 60_000;
const DEFAULT_HEARTBEAT_INTERVAL_MS = 60_000;

const lastPurgeAtByDb = new WeakMap<object, number>();

export interface LiveSchedulerDeps {
  db: D1LikeDatabase;
  tournaments: Tournament[];
  pushSender: WebPushSender | null;
  now?: () => Date;
  random?: () => number;
  fetchHtml?: (url: string) => Promise<string>;
}

function madridWallClockToDate(dateISO: string, minutesOfDay: number): Date {
  const [y, m, d] = dateISO.split('-').map(Number);
  const hh = Math.floor(minutesOfDay / 60);
  const mm = minutesOfDay % 60;
  const targetUtcMs = Date.UTC(y, m - 1, d, hh, mm, 0, 0);

  let candidateMs = targetUtcMs;
  let prevCandidateMs = NaN;
  for (let i = 0; i < 4; i++) {
    const madrid = getMadridNow(new Date(candidateMs));
    const [my, mMonth, md] = madrid.dateISO.split('-').map(Number);
    const madridAsUtcMs = Date.UTC(
      my,
      mMonth - 1,
      md,
      Math.floor(madrid.minutesOfDay / 60),
      madrid.minutesOfDay % 60,
      0,
      0,
    );
    const diffMs = targetUtcMs - madridAsUtcMs;
    if (diffMs === 0) break;
    const nextMs = candidateMs + diffMs;
    if (nextMs === prevCandidateMs) {
      candidateMs = Math.max(candidateMs, nextMs);
      break;
    }
    prevCandidateMs = candidateMs;
    candidateMs = nextMs;
  }
  return new Date(candidateMs);
}

function getPreStartDate(tournament: Pick<Tournament, 'date_start' | 'time_start'>): Date {
  const startMin = parseTimeToMinutes(tournament.time_start) ?? DEFAULT_START_MIN;
  const preStartMin = Math.max(0, startMin - PRE_START_LEAD_MIN);
  return madridWallClockToDate(tournament.date_start, preStartMin);
}

function isInQuietHours(minutesOfDay: number): boolean {
  return minutesOfDay >= QUIET_START_MIN || minutesOfDay < QUIET_END_MIN;
}

function getNextQuietEnd(dateISO: string, minutesOfDay: number): Date {
  const targetDate = minutesOfDay >= QUIET_START_MIN ? addDaysISO(dateISO, 1) : dateISO;
  return madridWallClockToDate(targetDate, QUIET_END_MIN);
}

function parseEventKey(eventKey: string | null): { eventType: LiveEventType; round: number } | null {
  if (!eventKey) return null;
  const roundMatch = /^round_pairings:(\d+)$/.exec(eventKey);
  if (roundMatch) {
    return { eventType: 'round_pairings', round: Number(roundMatch[1]) };
  }
  const finalMatch = /^final_standings:(\d+)$/.exec(eventKey);
  if (finalMatch) {
    return { eventType: 'final_standings', round: Number(finalMatch[1]) };
  }
  return null;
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

function getRetryDelayMs(attempts: number): number | null {
  if (attempts === 1) return RETRY_DELAY_1_MS;
  if (attempts === 2) return RETRY_DELAY_2_MS;
  return null;
}

async function applyPushSendResult(
  deps: LiveSchedulerDeps,
  input: {
    watchId: number;
    subscriptionId: number;
    eventKey: string;
    attempts: number;
    result: { ok: boolean; statusCode?: number; gone?: boolean; error?: string };
    nowMs: number;
    nowIso: string;
  },
): Promise<'sent' | 'failed' | 'pruned'> {
  if (input.result.ok) {
    await markLivePushSendSent(deps.db, input.watchId, input.eventKey, input.nowIso);
    await updateWatchLastNotified(deps.db, input.watchId, input.eventKey, input.nowIso);
    return 'sent';
  }
  if (input.result.gone) {
    await deletePushSubscriptionById(deps.db, input.subscriptionId);
    return 'pruned';
  }
  const retryDelay = getRetryDelayMs(input.attempts);
  const nextRetryAt = retryDelay !== null ? new Date(input.nowMs + retryDelay).toISOString() : null;
  const errorMsg =
    input.result.error ??
    (input.result.statusCode !== undefined ? `HTTP ${input.result.statusCode}` : 'Push send failed');
  await markLivePushSendFailed(
    deps.db,
    input.watchId,
    input.eventKey,
    errorMsg,
    nextRetryAt,
    input.nowIso,
  );
  return 'failed';
}

async function maybeExpireIfFinalDone(
  deps: LiveSchedulerDeps,
  slug: string,
  sectionKey: string,
  state: LiveContestStateRow,
  nowMs: number,
  nowIso: string,
  dryRun: boolean,
): Promise<number> {
  if (dryRun) return 0;
  if (!state.final_detected_at || !state.latest_event_key) return 0;
  if (state.last_fanned_out_event_key !== state.latest_event_key) return 0;
  const pendingRetries = await countPendingRetriesForEvent(
    deps.db,
    slug,
    sectionKey,
    state.latest_event_key,
  );
  const finalDetectedMs = Date.parse(state.final_detected_at);
  const timedOut =
    Number.isFinite(finalDetectedMs) && nowMs >= finalDetectedMs + FINAL_EXPIRY_GRACE_MS;
  if (pendingRetries === 0 || timedOut) {
    return expireWatchesForTarget(deps.db, slug, sectionKey, nowIso);
  }
  return 0;
}

export function computeNextCheckAt(input: {
  tournament: Pick<Tournament, 'date_start' | 'date_end' | 'time_start' | 'time_control'>;
  now: Date;
  isNewRound: boolean;
  consecutiveErrors: number;
  random?: () => number;
}): Date {
  const preStartDate = getPreStartDate(input.tournament);
  if (input.now.getTime() < preStartDate.getTime()) {
    return preStartDate;
  }

  const madridNow = getMadridNow(input.now);
  if (isInQuietHours(madridNow.minutesOfDay)) {
    return getNextQuietEnd(madridNow.dateISO, madridNow.minutesOfDay);
  }

  const rand = input.random ?? Math.random;
  let delayMs: number;
  if (input.consecutiveErrors >= 1) {
    const backoffMin = Math.min(
      ERROR_MAX_MIN,
      ERROR_BASE_MIN * 2 ** Math.min(input.consecutiveErrors, ERROR_MAX_EXP),
    );
    delayMs = backoffMin * 60_000 + rand() * ERROR_JITTER_MS;
  } else if (input.isNewRound) {
    const baseMin =
      input.tournament.time_control === 'blitz'
        ? 10
        : input.tournament.time_control === 'rapid'
          ? 20
          : 45;
    delayMs = (baseMin + rand() * POST_PAIRING_JITTER_MIN) * 60_000;
  } else {
    delayMs = (STEADY_BASE_MIN + rand() * STEADY_JITTER_MIN) * 60_000;
  }

  const candidate = new Date(input.now.getTime() + Math.round(delayMs));
  const madridCandidate = getMadridNow(candidate);
  if (isInQuietHours(madridCandidate.minutesOfDay)) {
    return getNextQuietEnd(madridCandidate.dateISO, madridCandidate.minutesOfDay);
  }
  return candidate;
}

export async function fanOutLiveEvent(
  deps: LiveSchedulerDeps,
  slug: string,
  sectionKey: string,
  dryRun: boolean = false,
): Promise<{ sent: number; failed: number; pruned: number }> {
  const result = { sent: 0, failed: 0, pruned: 0 };
  if (dryRun || !deps.pushSender) {
    return result;
  }

  const tournament = deps.tournaments.find((t) => t.slug === slug);
  if (!tournament) return result;

  const state = await getLiveState(deps.db, slug, sectionKey);
  const snapshot = parseSnapshot(state?.snapshot_json ?? null);
  if (!state || !snapshot) return result;

  const nowDate = (deps.now ?? (() => new Date()))();
  const nowMs = nowDate.getTime();
  const nowIso = nowDate.toISOString();
  const todayISO = getMadridNow(nowDate).dateISO;

  await resolveNeedsBaselineWatches(deps.db, {
    slug,
    sectionKey,
    dateStart: tournament.date_start,
    todayISO,
    currentRound: snapshot.currentRound,
    latestEventKey: state.latest_event_key,
    nowIso,
  });

  const eventKey = state.latest_event_key;
  const parsedEvent = parseEventKey(eventKey);
  if (!eventKey || !parsedEvent) return result;

  const sectionLabel =
    resolveLiveSources(tournament).find((s) => s.sectionKey === sectionKey)?.label ?? null;
  const watches = await listActiveWatchesForTarget(deps.db, slug, sectionKey);

  for (const watch of watches) {
    if (watch.needs_baseline !== 0) continue;
    if (eventKeyRank(watch.last_notified_event_key) >= eventKeyRank(eventKey)) continue;

    const claimed = await claimLivePushSend(deps.db, watch.id, eventKey, nowIso);
    if (!claimed) continue;

    const payload = buildLivePushPayload({
      slug,
      sectionKey,
      sectionLabel,
      title: tournament.title,
      lang: watch.lang,
      eventType: parsedEvent.eventType,
      round: parsedEvent.round,
      snapshot,
      pinnedPlayerKey: watch.pinned_player_key,
      pinnedPlayerName: watch.pinned_player_name,
    });

    let sendResult: { ok: boolean; statusCode?: number; gone?: boolean; error?: string };
    try {
      sendResult = await deps.pushSender.send(
        { endpoint: watch.endpoint, p256dh: watch.p256dh, auth: watch.auth },
        payload,
      );
    } catch (err) {
      sendResult = { ok: false, gone: false, error: sanitizeErrorMessage(err) };
    }

    const outcome = await applyPushSendResult(deps, {
      watchId: watch.id,
      subscriptionId: watch.subscription_id,
      eventKey,
      attempts: 1,
      result: sendResult,
      nowMs,
      nowIso,
    });
    result[outcome] += 1;
  }

  await markLiveEventFannedOut(deps.db, slug, sectionKey, eventKey, nowIso);
  return result;
}

export async function runRetryAndRecoveryPass(
  deps: LiveSchedulerDeps,
  dryRun: boolean = false,
  filter?: { slug?: string; sectionKey?: string },
): Promise<{ sent: number; failed: number; pruned: number }> {
  const result = { sent: 0, failed: 0, pruned: 0 };
  if (dryRun || !deps.pushSender) {
    return result;
  }

  const nowDate = (deps.now ?? (() => new Date()))();
  const nowMs = nowDate.getTime();
  const nowIso = nowDate.toISOString();
  const staleBeforeIso = new Date(nowMs - STUCK_SENDING_MS).toISOString();

  await reclaimStuckSendingRows(deps.db, staleBeforeIso, MAX_PUSH_ATTEMPTS, nowIso);
  const claimedRows = await claimRetryablePushSends(deps.db, nowIso, MAX_PUSH_ATTEMPTS, filter);

  const tournamentBySlug = new Map(deps.tournaments.map((t) => [t.slug, t]));
  const stateCache = new Map<string, LiveContestStateRow | null>();
  const prunedSubscriptionIds = new Set<number>();

  for (const row of claimedRows) {
    if (prunedSubscriptionIds.has(row.subscription_id)) continue;

    const tournament = tournamentBySlug.get(row.slug);
    const parsedEvent = parseEventKey(row.event_key);
    const cacheKey = `${row.slug}\0${row.section_key}`;
    let state = stateCache.get(cacheKey);
    if (state === undefined) {
      state = await getLiveState(deps.db, row.slug, row.section_key);
      stateCache.set(cacheKey, state);
    }
    const snapshot = parseSnapshot(state?.snapshot_json ?? null);

    if (!tournament || !parsedEvent || !snapshot) {
      await markLivePushSendFailed(
        deps.db,
        row.watch_id,
        row.event_key,
        'Missing tournament or cached snapshot for retry',
        null,
        nowIso,
      );
      result.failed += 1;
      continue;
    }

    // Never send a stale round title paired with a newer round's boards.
    let retrySnapshot = snapshot;
    if (parsedEvent.eventType === 'round_pairings' && snapshot.currentRound !== parsedEvent.round) {
      if (snapshot.previousRound === parsedEvent.round && snapshot.previousResults.length > 0) {
        retrySnapshot = {
          ...snapshot,
          currentRound: parsedEvent.round,
          pairings: snapshot.previousResults,
        };
      } else {
        await markLivePushSendFailed(
          deps.db,
          row.watch_id,
          row.event_key,
          'Superseded by newer round',
          null,
          nowIso,
        );
        result.failed += 1;
        continue;
      }
    }

    const sectionLabel =
      resolveLiveSources(tournament).find((s) => s.sectionKey === row.section_key)?.label ?? null;
    const payload = buildLivePushPayload({
      slug: row.slug,
      sectionKey: row.section_key,
      sectionLabel,
      title: tournament.title,
      lang: row.lang,
      eventType: parsedEvent.eventType,
      round: parsedEvent.round,
      snapshot: retrySnapshot,
      pinnedPlayerKey: row.pinned_player_key,
      pinnedPlayerName: row.pinned_player_name,
    });

    let sendResult: { ok: boolean; statusCode?: number; gone?: boolean; error?: string };
    try {
      sendResult = await deps.pushSender.send(
        { endpoint: row.endpoint, p256dh: row.p256dh, auth: row.auth },
        payload,
      );
    } catch (err) {
      sendResult = { ok: false, gone: false, error: sanitizeErrorMessage(err) };
    }

    const outcome = await applyPushSendResult(deps, {
      watchId: row.watch_id,
      subscriptionId: row.subscription_id,
      eventKey: row.event_key,
      attempts: row.attempts,
      result: sendResult,
      nowMs,
      nowIso,
    });
    if (outcome === 'pruned') {
      prunedSubscriptionIds.add(row.subscription_id);
    }
    result[outcome] += 1;
  }

  return result;
}

export async function runLiveTrackingCycle(
  deps: LiveSchedulerDeps,
  opts?: { slug?: string; sectionKey?: string; force?: boolean; dryRun?: boolean },
): Promise<LiveTrackingRunSummary> {
  const summary: LiveTrackingRunSummary = {
    checked: 0,
    updated: 0,
    events: 0,
    sent: 0,
    failed: 0,
    pruned: 0,
    expired: 0,
  };

  const nowDate = (deps.now ?? (() => new Date()))();
  const nowMs = nowDate.getTime();
  const nowIso = nowDate.toISOString();
  const todayISO = getMadridNow(nowDate).dateISO;
  const dryRun = Boolean(opts?.dryRun);
  const force = Boolean(opts?.force);

  const isTargeted = Boolean(opts?.slug || opts?.sectionKey);

  if (!dryRun && !isTargeted) {
    const lastPurgeAt = lastPurgeAtByDb.get(deps.db);
    if (force || lastPurgeAt === undefined || nowMs - lastPurgeAt >= DAILY_PURGE_INTERVAL_MS) {
      const purged = await purgeExpiredLiveData(deps.db, deps.tournaments, todayISO, nowIso);
      summary.pruned += purged.deletedSubscriptions;
      lastPurgeAtByDb.set(deps.db, nowMs);
    }
  }

  const retryRes = await runRetryAndRecoveryPass(
    deps,
    dryRun,
    isTargeted ? { slug: opts?.slug, sectionKey: opts?.sectionKey } : undefined,
  );
  summary.sent += retryRes.sent;
  summary.failed += retryRes.failed;
  summary.pruned += retryRes.pruned;

  const tournamentBySlug = new Map(deps.tournaments.map((t) => [t.slug, t]));
  const allTargets = await listActiveWatchedTargets(deps.db);
  const targets = allTargets.filter((target) => {
    if (opts?.slug && target.slug !== opts.slug) return false;
    if (opts?.sectionKey && target.sectionKey !== opts.sectionKey) return false;
    return true;
  });

  const madridNow = getMadridNow(nowDate);

  for (const { slug, sectionKey } of targets) {
    const tournament = tournamentBySlug.get(slug);
    if (!tournament) continue;

    const source = resolveLiveSources(tournament).find((s) => s.sectionKey === sectionKey);
    if (!source) continue;

    // Guard against a 410/404 cascade on an earlier section deleting the only watch on this target.
    const activeWatches = await listActiveWatchesForTarget(deps.db, slug, sectionKey);
    if (activeWatches.length === 0) continue;

    const state = await getLiveState(deps.db, slug, sectionKey);

    if (todayISO > addDaysISO(tournament.date_end, 1)) {
      if (!dryRun) {
        summary.expired += await expireWatchesForTarget(deps.db, slug, sectionKey, nowIso);
      }
      continue;
    }

    if (state?.final_detected_at) {
      if (state.latest_event_key && state.last_fanned_out_event_key !== state.latest_event_key) {
        const fo = await fanOutLiveEvent(deps, slug, sectionKey, dryRun);
        summary.sent += fo.sent;
        summary.failed += fo.failed;
        summary.pruned += fo.pruned;
      }
      const freshState = (await getLiveState(deps.db, slug, sectionKey)) ?? state;
      summary.expired += await maybeExpireIfFinalDone(
        deps,
        slug,
        sectionKey,
        freshState,
        nowMs,
        nowIso,
        dryRun,
      );
      continue;
    }

    const hasPendingFanOut = Boolean(
      state?.latest_event_key && state.last_fanned_out_event_key !== state.latest_event_key,
    );

    if (!force) {
      const preStartDate = getPreStartDate(tournament);
      if (nowMs < preStartDate.getTime()) {
        const preStartIso = preStartDate.toISOString();
        if (!dryRun && state && state.next_check_at !== preStartIso) {
          await updateLiveNextCheckAt(deps.db, slug, sectionKey, preStartIso, nowIso);
        }
        continue;
      }

      if (isInQuietHours(madridNow.minutesOfDay)) {
        const quietEndIso = getNextQuietEnd(madridNow.dateISO, madridNow.minutesOfDay).toISOString();
        if (!dryRun && state && state.next_check_at !== quietEndIso) {
          await updateLiveNextCheckAt(deps.db, slug, sectionKey, quietEndIso, nowIso);
        }
        continue;
      }

      if (state?.next_check_at) {
        const nextCheckMs = Date.parse(state.next_check_at);
        if (Number.isFinite(nextCheckMs) && nowMs < nextCheckMs) {
          if (hasPendingFanOut) {
            const fo = await fanOutLiveEvent(deps, slug, sectionKey, dryRun);
            summary.sent += fo.sent;
            summary.failed += fo.failed;
            summary.pruned += fo.pruned;
          }
          continue;
        }
      }
    }

    summary.checked += 1;
    let fetched: { snapshot: LiveContestSnapshot; declaredTotalRounds: number | null };
    try {
      fetched = await fetchLiveContestSnapshot({
        source,
        dateEnd: tournament.date_end,
        todayISO,
        cachedTotalRounds: state?.declared_total_rounds ?? null,
        cachedRound: state?.highest_paired_round ?? 0,
        nowIso,
        fetchHtml: deps.fetchHtml,
      });
    } catch (err) {
      if (!dryRun) {
        const consecutiveErrors = (state?.consecutive_errors ?? 0) + 1;
        const nextCheckAt = computeNextCheckAt({
          tournament,
          now: nowDate,
          isNewRound: false,
          consecutiveErrors,
          random: deps.random,
        }).toISOString();
        await recordLiveFetchError(deps.db, {
          slug,
          sectionKey,
          provider: source.provider,
          sourceUrl: source.sourceUrl,
          error: sanitizeErrorMessage(err),
          nowIso,
          nextCheckAt,
        });
      }
      continue;
    }

    const hasRealPairings =
      fetched.snapshot.currentRound > 0 && fetched.snapshot.pairings.some((r) => !r.isBye);
    const isNewRoundCandidate =
      hasRealPairings && fetched.snapshot.currentRound > (state?.highest_paired_round ?? 0);
    const isNewFinalCandidate =
      fetched.snapshot.isFinal === true &&
      todayISO >= tournament.date_end &&
      !state?.final_detected_at;

    if (dryRun) {
      summary.updated += 1;
      if (isNewRoundCandidate || isNewFinalCandidate) {
        summary.events += 1;
      }
      continue;
    }

    const nextCheckAt = computeNextCheckAt({
      tournament,
      now: nowDate,
      isNewRound: isNewRoundCandidate,
      consecutiveErrors: 0,
      random: deps.random,
    }).toISOString();

    const persisted = await persistLiveSnapshot(deps.db, {
      slug,
      sectionKey,
      provider: source.provider,
      sourceUrl: source.sourceUrl,
      snapshot: fetched.snapshot,
      declaredTotalRounds: fetched.declaredTotalRounds,
      dateEnd: tournament.date_end,
      nowIso,
      todayISO,
      nextCheckAt,
    });

    if (persisted.isNewRound !== isNewRoundCandidate && !persisted.state.final_detected_at) {
      const adjustedNextCheckAt = computeNextCheckAt({
        tournament,
        now: nowDate,
        isNewRound: persisted.isNewRound,
        consecutiveErrors: 0,
        random: deps.random,
      }).toISOString();
      await updateLiveNextCheckAt(deps.db, slug, sectionKey, adjustedNextCheckAt, nowIso);
    }

    summary.updated += 1;
    if (persisted.advancedEventKey) {
      summary.events += 1;
    }

    const fo = await fanOutLiveEvent(deps, slug, sectionKey, dryRun);
    summary.sent += fo.sent;
    summary.failed += fo.failed;
    summary.pruned += fo.pruned;

    if (persisted.state.final_detected_at) {
      const freshState = (await getLiveState(deps.db, slug, sectionKey)) ?? persisted.state;
      summary.expired += await maybeExpireIfFinalDone(
        deps,
        slug,
        sectionKey,
        freshState,
        nowMs,
        nowIso,
        dryRun,
      );
    }
  }

  return summary;
}

export function startLiveTrackingHeartbeat(
  deps: LiveSchedulerDeps,
  intervalMs: number = DEFAULT_HEARTBEAT_INTERVAL_MS,
): { stop(): void } {
  let stopped = false;
  let inFlight = false;

  const timer = setInterval(() => {
    if (stopped || inFlight) return;
    inFlight = true;
    void runLiveTrackingCycle(deps)
      .catch(() => {
        // Keep the heartbeat running; per-contest fetch errors are persisted in SQLite.
      })
      .finally(() => {
        inFlight = false;
      });
  }, intervalMs);

  timer.unref?.();

  return {
    stop() {
      stopped = true;
      clearInterval(timer);
    },
  };
}
