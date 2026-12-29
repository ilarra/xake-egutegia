import type { D1LikeDatabase } from '../newsletter/types';
import { addDaysISO } from '../newsletter/validation';
import type { Lang, Tournament } from '../types';
import type {
  LiveContestSnapshot,
  LiveContestStateRow,
  LiveProvider,
  LivePushSendRow,
  LiveWatchRow,
  PushSubscriptionRow,
} from './types';

export interface PersistLiveSnapshotInput {
  slug: string;
  sectionKey: string;
  provider: LiveProvider;
  sourceUrl: string;
  snapshot: LiveContestSnapshot;
  declaredTotalRounds?: number | null;
  dateEnd: string;
  nowIso: string;
  todayISO: string;
  nextCheckAt?: string | null;
}

export interface PersistLiveSnapshotResult {
  state: LiveContestStateRow;
  advancedEventKey: string | null;
  isNewRound: boolean;
  isNewFinal: boolean;
}

export async function getLiveState(
  db: D1LikeDatabase,
  slug: string,
  sectionKey: string,
): Promise<LiveContestStateRow | null> {
  return db
    .prepare('SELECT * FROM live_contest_states WHERE slug = ? AND section_key = ? LIMIT 1')
    .bind(slug, sectionKey)
    .first<LiveContestStateRow>();
}

export async function listActiveWatchedTargets(
  db: D1LikeDatabase,
): Promise<Array<{ slug: string; sectionKey: string }>> {
  const res = await db
    .prepare(
      `SELECT DISTINCT slug, section_key
       FROM live_contest_watches
       WHERE status = 'active'
       ORDER BY slug ASC, section_key ASC`,
    )
    .all<{ slug: string; section_key: string }>();
  return res.results.map((r) => ({ slug: r.slug, sectionKey: r.section_key }));
}

export function eventKeyRank(eventKey: string | null): number {
  if (!eventKey) return -1;
  const roundMatch = /^round_pairings:(\d+)$/.exec(eventKey);
  if (roundMatch) return Number(roundMatch[1]);
  const finalMatch = /^final_standings:(\d+)$/.exec(eventKey);
  if (finalMatch) return 1_000_000 + Number(finalMatch[1]);
  return -1;
}

export async function persistLiveSnapshot(
  db: D1LikeDatabase,
  input: PersistLiveSnapshotInput,
): Promise<PersistLiveSnapshotResult> {
  const existing = await getLiveState(db, input.slug, input.sectionKey);
  const prevHighestRound = existing?.highest_paired_round ?? 0;
  const prevFinalDetectedAt = existing?.final_detected_at ?? null;
  const prevLatestEventKey = existing?.latest_event_key ?? null;
  const prevRoundDetectedAt = existing?.round_detected_at ?? null;

  const hasRealPairings =
    input.snapshot.currentRound > 0 && input.snapshot.pairings.some((r) => !r.isBye);
  const isNewRound = hasRealPairings && input.snapshot.currentRound > prevHighestRound;
  const canBeFinal = input.snapshot.isFinal === true && input.todayISO >= input.dateEnd;
  const isNewFinal = canBeFinal && prevFinalDetectedAt === null;

  const highestPairedRound = isNewRound ? input.snapshot.currentRound : prevHighestRound;
  const finalDetectedAt = isNewFinal ? input.nowIso : prevFinalDetectedAt;
  const roundDetectedAt =
    isNewRound && prevFinalDetectedAt === null ? input.nowIso : prevRoundDetectedAt;

  let latestEventKey = prevLatestEventKey;
  if (isNewFinal) {
    const finalRound = Math.max(highestPairedRound, input.snapshot.currentRound);
    latestEventKey = `final_standings:${finalRound}`;
  } else if (isNewRound && prevFinalDetectedAt === null) {
    latestEventKey = `round_pairings:${input.snapshot.currentRound}`;
  }

  const declaredTotalRounds =
    input.declaredTotalRounds !== undefined
      ? (input.declaredTotalRounds ?? existing?.declared_total_rounds ?? null)
      : (existing?.declared_total_rounds ?? null);

  const hasExplicitNextCheck = input.nextCheckAt !== undefined;
  const nextCheckAt = hasExplicitNextCheck ? input.nextCheckAt! : (existing?.next_check_at ?? null);

  const snapshotToStore: LiveContestSnapshot =
    input.snapshot.isFinal && !canBeFinal
      ? { ...input.snapshot, isFinal: false }
      : prevFinalDetectedAt !== null && !input.snapshot.isFinal
        ? { ...input.snapshot, isFinal: true }
        : input.snapshot;

  await db
    .prepare(
      `INSERT INTO live_contest_states (
        slug, section_key, provider, source_url, declared_total_rounds,
        snapshot_json, highest_paired_round, final_detected_at, latest_event_key,
        round_detected_at, last_checked_at, next_check_at, consecutive_errors,
        last_error, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?)
      ON CONFLICT(slug, section_key) DO UPDATE SET
        provider = excluded.provider,
        source_url = excluded.source_url,
        declared_total_rounds = COALESCE(excluded.declared_total_rounds, live_contest_states.declared_total_rounds),
        snapshot_json = CASE
          WHEN live_contest_states.final_detected_at IS NULL
               AND excluded.final_detected_at IS NOT NULL THEN excluded.snapshot_json
          WHEN live_contest_states.final_detected_at IS NULL
               AND excluded.highest_paired_round >= live_contest_states.highest_paired_round THEN excluded.snapshot_json
          WHEN live_contest_states.final_detected_at IS NOT NULL
               AND excluded.final_detected_at IS NOT NULL
               AND excluded.highest_paired_round >= live_contest_states.highest_paired_round THEN excluded.snapshot_json
          ELSE live_contest_states.snapshot_json
        END,
        highest_paired_round = MAX(live_contest_states.highest_paired_round, excluded.highest_paired_round),
        final_detected_at = COALESCE(live_contest_states.final_detected_at, excluded.final_detected_at),
        latest_event_key = CASE
          WHEN live_contest_states.final_detected_at IS NOT NULL THEN live_contest_states.latest_event_key
          WHEN excluded.final_detected_at IS NOT NULL THEN excluded.latest_event_key
          WHEN excluded.highest_paired_round > live_contest_states.highest_paired_round THEN excluded.latest_event_key
          ELSE live_contest_states.latest_event_key
        END,
        round_detected_at = CASE
          WHEN live_contest_states.final_detected_at IS NULL
               AND excluded.highest_paired_round > live_contest_states.highest_paired_round THEN excluded.round_detected_at
          ELSE live_contest_states.round_detected_at
        END,
        last_checked_at = excluded.last_checked_at,
        next_check_at = CASE
          WHEN ? = 1 THEN excluded.next_check_at
          ELSE live_contest_states.next_check_at
        END,
        consecutive_errors = 0,
        last_error = NULL,
        updated_at = excluded.updated_at`,
    )
    .bind(
      input.slug,
      input.sectionKey,
      input.provider,
      input.sourceUrl,
      declaredTotalRounds,
      JSON.stringify(snapshotToStore),
      highestPairedRound,
      finalDetectedAt,
      latestEventKey,
      roundDetectedAt,
      input.nowIso,
      nextCheckAt,
      input.nowIso,
      hasExplicitNextCheck ? 1 : 0,
    )
    .run();

  const state = await getLiveState(db, input.slug, input.sectionKey);
  if (!state) {
    throw new Error('Failed to load persisted live contest state');
  }
  const actualAdvanced =
    state.latest_event_key !== prevLatestEventKey ? state.latest_event_key : null;
  const actualIsNewRound = state.highest_paired_round > prevHighestRound;
  const actualIsNewFinal = prevFinalDetectedAt === null && state.final_detected_at !== null;
  return {
    state,
    advancedEventKey: actualAdvanced,
    isNewRound: actualIsNewRound,
    isNewFinal: actualIsNewFinal,
  };
}

export async function recordLiveFetchError(
  db: D1LikeDatabase,
  input: {
    slug: string;
    sectionKey: string;
    provider: LiveProvider;
    sourceUrl: string;
    error: string;
    nowIso: string;
    nextCheckAt: string;
  },
): Promise<LiveContestStateRow> {
  await db
    .prepare(
      `INSERT INTO live_contest_states (
        slug, section_key, provider, source_url, consecutive_errors, last_error,
        last_checked_at, next_check_at, updated_at
      ) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?)
      ON CONFLICT(slug, section_key) DO UPDATE SET
        provider = excluded.provider,
        source_url = excluded.source_url,
        consecutive_errors = live_contest_states.consecutive_errors + 1,
        last_error = excluded.last_error,
        last_checked_at = excluded.last_checked_at,
        next_check_at = excluded.next_check_at,
        updated_at = excluded.updated_at`,
    )
    .bind(
      input.slug,
      input.sectionKey,
      input.provider,
      input.sourceUrl,
      input.error,
      input.nowIso,
      input.nextCheckAt,
      input.nowIso,
    )
    .run();

  const state = await getLiveState(db, input.slug, input.sectionKey);
  if (!state) {
    throw new Error('Failed to load live contest state after error');
  }
  return state;
}

export async function updateLiveNextCheckAt(
  db: D1LikeDatabase,
  slug: string,
  sectionKey: string,
  nextCheckAt: string,
  nowIso: string,
): Promise<void> {
  await db
    .prepare(
      `UPDATE live_contest_states
       SET next_check_at = ?, updated_at = ?
       WHERE slug = ? AND section_key = ?`,
    )
    .bind(nextCheckAt, nowIso, slug, sectionKey)
    .run();
}

export async function markLiveEventFannedOut(
  db: D1LikeDatabase,
  slug: string,
  sectionKey: string,
  eventKey: string,
  nowIso: string,
): Promise<void> {
  const existing = await getLiveState(db, slug, sectionKey);
  if (!existing) return;
  if (eventKeyRank(existing.last_fanned_out_event_key) >= eventKeyRank(eventKey)) return;
  await db
    .prepare(
      `UPDATE live_contest_states
       SET last_fanned_out_event_key = ?, updated_at = ?
       WHERE slug = ? AND section_key = ?
         AND (last_fanned_out_event_key IS NULL OR last_fanned_out_event_key = ?)`,
    )
    .bind(eventKey, nowIso, slug, sectionKey, existing.last_fanned_out_event_key)
    .run();
}

export async function upsertPushSubscription(
  db: D1LikeDatabase,
  input: {
    endpoint: string;
    p256dh: string;
    auth: string;
    lang: Lang;
    userAgent: string | null;
    nowIso: string;
  },
): Promise<PushSubscriptionRow> {
  await db
    .prepare(
      `INSERT INTO push_subscriptions (
        endpoint, p256dh, auth, lang, user_agent, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(endpoint) DO UPDATE SET
        p256dh = excluded.p256dh,
        auth = excluded.auth,
        lang = excluded.lang,
        user_agent = excluded.user_agent,
        updated_at = excluded.updated_at`,
    )
    .bind(
      input.endpoint,
      input.p256dh,
      input.auth,
      input.lang,
      input.userAgent,
      input.nowIso,
      input.nowIso,
    )
    .run();

  const row = await db
    .prepare('SELECT * FROM push_subscriptions WHERE endpoint = ? LIMIT 1')
    .bind(input.endpoint)
    .first<PushSubscriptionRow>();
  if (!row) {
    throw new Error('Failed to load upserted push subscription');
  }
  return row;
}

export async function deletePushSubscriptionById(
  db: D1LikeDatabase,
  subscriptionId: number,
): Promise<void> {
  await db.prepare('DELETE FROM push_subscriptions WHERE id = ?').bind(subscriptionId).run();
}

export async function upsertLiveWatch(
  db: D1LikeDatabase,
  input: {
    subscriptionId: number;
    slug: string;
    sectionKey: string;
    pinnedPlayerKey: string | null;
    pinnedPlayerName: string | null;
    manageToken: string;
    needsBaseline: boolean;
    lastNotifiedEventKey: string | null;
    nowIso: string;
  },
): Promise<LiveWatchRow> {
  await db
    .prepare(
      `INSERT INTO live_contest_watches (
        subscription_id, slug, section_key, pinned_player_key, pinned_player_name,
        manage_token, status, needs_baseline, last_notified_event_key, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)
      ON CONFLICT(subscription_id, slug, section_key) DO UPDATE SET
        pinned_player_key = excluded.pinned_player_key,
        pinned_player_name = excluded.pinned_player_name,
        status = 'active',
        needs_baseline = excluded.needs_baseline,
        last_notified_event_key = COALESCE(excluded.last_notified_event_key, live_contest_watches.last_notified_event_key),
        updated_at = excluded.updated_at`,
    )
    .bind(
      input.subscriptionId,
      input.slug,
      input.sectionKey,
      input.pinnedPlayerKey,
      input.pinnedPlayerName,
      input.manageToken,
      input.needsBaseline ? 1 : 0,
      input.lastNotifiedEventKey,
      input.nowIso,
      input.nowIso,
    )
    .run();

  const row = await db
    .prepare(
      `SELECT * FROM live_contest_watches
       WHERE subscription_id = ? AND slug = ? AND section_key = ?
       LIMIT 1`,
    )
    .bind(input.subscriptionId, input.slug, input.sectionKey)
    .first<LiveWatchRow>();
  if (!row) {
    throw new Error('Failed to load upserted live watch');
  }
  return row;
}

export async function findLiveWatchByManageToken(
  db: D1LikeDatabase,
  manageToken: string,
): Promise<LiveWatchRow | null> {
  return db
    .prepare('SELECT * FROM live_contest_watches WHERE manage_token = ? LIMIT 1')
    .bind(manageToken)
    .first<LiveWatchRow>();
}

export async function findLiveWatchByEndpoint(
  db: D1LikeDatabase,
  endpoint: string,
  slug: string,
  sectionKey: string,
): Promise<(LiveWatchRow & { endpoint: string; lang: Lang }) | null> {
  return db
    .prepare(
      `SELECT w.*, s.endpoint, s.lang
       FROM live_contest_watches w
       JOIN push_subscriptions s ON s.id = w.subscription_id
       WHERE s.endpoint = ? AND w.slug = ? AND w.section_key = ?
       LIMIT 1`,
    )
    .bind(endpoint, slug, sectionKey)
    .first<LiveWatchRow & { endpoint: string; lang: Lang }>();
}

export async function updateLiveWatchPin(
  db: D1LikeDatabase,
  manageToken: string,
  input: {
    pinnedPlayerKey: string | null;
    pinnedPlayerName: string | null;
    lang?: Lang;
    nowIso: string;
  },
): Promise<boolean> {
  const res = await db
    .prepare(
      `UPDATE live_contest_watches
       SET pinned_player_key = ?, pinned_player_name = ?, updated_at = ?
       WHERE manage_token = ?`,
    )
    .bind(input.pinnedPlayerKey, input.pinnedPlayerName, input.nowIso, manageToken)
    .run();
  if ((res.meta?.changes ?? 0) === 0) {
    return false;
  }

  if (input.lang !== undefined) {
    await db
      .prepare(
        `UPDATE push_subscriptions
         SET lang = ?, updated_at = ?
         WHERE id = (
           SELECT subscription_id FROM live_contest_watches WHERE manage_token = ?
         )`,
      )
      .bind(input.lang, input.nowIso, manageToken)
      .run();
  }
  return true;
}

export async function deleteLiveWatchAndOrphanSub(
  db: D1LikeDatabase,
  watchId: number,
  subscriptionId: number,
): Promise<void> {
  await db.prepare('DELETE FROM live_contest_watches WHERE id = ?').bind(watchId).run();
  await db
    .prepare(
      `DELETE FROM push_subscriptions
       WHERE id = ?
         AND NOT EXISTS (
           SELECT 1 FROM live_contest_watches WHERE subscription_id = ?
         )`,
    )
    .bind(subscriptionId, subscriptionId)
    .run();
}

export async function listActiveWatchesForTarget(
  db: D1LikeDatabase,
  slug: string,
  sectionKey: string,
): Promise<
  Array<LiveWatchRow & { endpoint: string; p256dh: string; auth: string; lang: Lang }>
> {
  const res = await db
    .prepare(
      `SELECT w.*, s.endpoint, s.p256dh, s.auth, s.lang
       FROM live_contest_watches w
       JOIN push_subscriptions s ON s.id = w.subscription_id
       WHERE w.status = 'active' AND w.slug = ? AND w.section_key = ?
       ORDER BY w.id ASC`,
    )
    .bind(slug, sectionKey)
    .all<LiveWatchRow & { endpoint: string; p256dh: string; auth: string; lang: Lang }>();
  return res.results;
}

export async function resolveNeedsBaselineWatches(
  db: D1LikeDatabase,
  input: {
    slug: string;
    sectionKey: string;
    dateStart: string;
    todayISO: string;
    currentRound: number;
    latestEventKey: string | null;
    nowIso: string;
  },
): Promise<number> {
  if (
    input.todayISO <= input.dateStart &&
    input.currentRound <= 1 &&
    !input.latestEventKey?.startsWith('final_standings:')
  ) {
    const res = await db
      .prepare(
        `UPDATE live_contest_watches
         SET needs_baseline = 0, updated_at = ?
         WHERE status = 'active' AND slug = ? AND section_key = ? AND needs_baseline = 1`,
      )
      .bind(input.nowIso, input.slug, input.sectionKey)
      .run();
    return res.meta?.changes ?? 0;
  }

  const res = await db
    .prepare(
      `UPDATE live_contest_watches
       SET needs_baseline = 0, last_notified_event_key = ?, updated_at = ?
       WHERE status = 'active' AND slug = ? AND section_key = ? AND needs_baseline = 1`,
    )
    .bind(input.latestEventKey, input.nowIso, input.slug, input.sectionKey)
    .run();
  return res.meta?.changes ?? 0;
}

export async function expireWatchesForTarget(
  db: D1LikeDatabase,
  slug: string,
  sectionKey: string,
  nowIso: string,
): Promise<number> {
  const res = await db
    .prepare(
      `UPDATE live_contest_watches
       SET status = 'expired', updated_at = ?
       WHERE status = 'active' AND slug = ? AND section_key = ?`,
    )
    .bind(nowIso, slug, sectionKey)
    .run();
  return res.meta?.changes ?? 0;
}

export async function claimLivePushSend(
  db: D1LikeDatabase,
  watchId: number,
  eventKey: string,
  nowIso: string,
): Promise<boolean> {
  const res = await db
    .prepare(
      `INSERT OR IGNORE INTO live_push_sends (
        watch_id, event_key, status, attempts, next_retry_at, error, sent_at, updated_at
      ) VALUES (?, ?, 'sending', 1, NULL, NULL, ?, ?)`,
    )
    .bind(watchId, eventKey, nowIso, nowIso)
    .run();
  return (res.meta?.changes ?? 0) === 1;
}

export async function markLivePushSendSent(
  db: D1LikeDatabase,
  watchId: number,
  eventKey: string,
  nowIso: string,
): Promise<void> {
  await db
    .prepare(
      `UPDATE live_push_sends
       SET status = 'sent', next_retry_at = NULL, error = NULL, sent_at = ?, updated_at = ?
       WHERE watch_id = ? AND event_key = ?`,
    )
    .bind(nowIso, nowIso, watchId, eventKey)
    .run();
}

export async function markLivePushSendFailed(
  db: D1LikeDatabase,
  watchId: number,
  eventKey: string,
  error: string,
  nextRetryAt: string | null,
  nowIso: string,
): Promise<void> {
  await db
    .prepare(
      `UPDATE live_push_sends
       SET status = 'failed', error = ?, next_retry_at = ?, updated_at = ?
       WHERE watch_id = ? AND event_key = ?`,
    )
    .bind(error, nextRetryAt, nowIso, watchId, eventKey)
    .run();
}

export async function updateWatchLastNotified(
  db: D1LikeDatabase,
  watchId: number,
  eventKey: string,
  nowIso: string,
): Promise<void> {
  const existing = await db
    .prepare('SELECT last_notified_event_key FROM live_contest_watches WHERE id = ? LIMIT 1')
    .bind(watchId)
    .first<{ last_notified_event_key: string | null }>();
  if (!existing) return;
  if (eventKeyRank(existing.last_notified_event_key) >= eventKeyRank(eventKey)) return;
  await db
    .prepare(
      `UPDATE live_contest_watches
       SET last_notified_event_key = ?, updated_at = ?
       WHERE id = ?
         AND (last_notified_event_key IS NULL OR last_notified_event_key = ?)`,
    )
    .bind(eventKey, nowIso, watchId, existing.last_notified_event_key)
    .run();
}

export async function countPendingRetriesForEvent(
  db: D1LikeDatabase,
  slug: string,
  sectionKey: string,
  eventKey: string,
): Promise<number> {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS count
       FROM live_push_sends lps
       JOIN live_contest_watches w ON w.id = lps.watch_id
       WHERE w.slug = ?
         AND w.section_key = ?
         AND w.status = 'active'
         AND lps.event_key = ?
         AND (
           lps.status = 'sending'
           OR (lps.status = 'failed' AND lps.next_retry_at IS NOT NULL)
         )`,
    )
    .bind(slug, sectionKey, eventKey)
    .first<{ count: number }>();
  return Number(row?.count ?? 0);
}

export async function reclaimStuckSendingRows(
  db: D1LikeDatabase,
  staleBeforeIso: string,
  maxAttempts: number,
  nowIso: string,
): Promise<number> {
  const retryable = await db
    .prepare(
      `UPDATE live_push_sends
       SET status = 'failed',
           next_retry_at = ?,
           error = COALESCE(error, 'Interrupted while sending'),
           updated_at = ?
       WHERE status = 'sending'
         AND updated_at < ?
         AND attempts < ?`,
    )
    .bind(nowIso, nowIso, staleBeforeIso, maxAttempts)
    .run();

  await db
    .prepare(
      `UPDATE live_push_sends
       SET status = 'failed',
           next_retry_at = NULL,
           error = COALESCE(error, 'Interrupted while sending (max attempts reached)'),
           updated_at = ?
       WHERE status = 'sending'
         AND updated_at < ?
         AND attempts >= ?`,
    )
    .bind(nowIso, staleBeforeIso, maxAttempts)
    .run();

  return retryable.meta?.changes ?? 0;
}

export async function claimRetryablePushSends(
  db: D1LikeDatabase,
  nowIso: string,
  maxAttempts: number,
  filter?: { slug?: string; sectionKey?: string },
): Promise<
  Array<
    LivePushSendRow & {
      watch_id: number;
      slug: string;
      section_key: string;
      pinned_player_key: string | null;
      pinned_player_name: string | null;
      endpoint: string;
      p256dh: string;
      auth: string;
      lang: Lang;
      subscription_id: number;
    }
  >
> {
  type RetryRow = LivePushSendRow & {
    watch_id: number;
    slug: string;
    section_key: string;
    pinned_player_key: string | null;
    pinned_player_name: string | null;
    endpoint: string;
    p256dh: string;
    auth: string;
    lang: Lang;
    subscription_id: number;
  };

  const conditions = [
    "w.status = 'active'",
    "lps.status = 'failed'",
    'lps.attempts < ?',
    'lps.next_retry_at IS NOT NULL',
    'lps.next_retry_at <= ?',
  ];
  const params: unknown[] = [maxAttempts, nowIso];
  if (filter?.slug) {
    conditions.push('w.slug = ?');
    params.push(filter.slug);
  }
  if (filter?.sectionKey) {
    conditions.push('w.section_key = ?');
    params.push(filter.sectionKey);
  }

  const candidates = await db
    .prepare(
      `SELECT lps.*, w.slug, w.section_key, w.pinned_player_key, w.pinned_player_name,
              w.subscription_id, s.endpoint, s.p256dh, s.auth, s.lang
       FROM live_push_sends lps
       JOIN live_contest_watches w ON w.id = lps.watch_id
       JOIN push_subscriptions s ON s.id = w.subscription_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY lps.next_retry_at ASC, lps.id ASC`,
    )
    .bind(...params)
    .all<RetryRow>();

  const claimed: RetryRow[] = [];
  for (const row of candidates.results) {
    const res = await db
      .prepare(
        `UPDATE live_push_sends
         SET status = 'sending', attempts = attempts + 1, next_retry_at = NULL, updated_at = ?
         WHERE id = ?
           AND status = 'failed'
           AND attempts < ?
           AND next_retry_at IS NOT NULL
           AND next_retry_at <= ?
           AND EXISTS (
             SELECT 1 FROM live_contest_watches w
             WHERE w.id = live_push_sends.watch_id AND w.status = 'active'
           )`,
      )
      .bind(nowIso, row.id, maxAttempts, nowIso)
      .run();
    if ((res.meta?.changes ?? 0) === 1) {
      claimed.push({
        ...row,
        status: 'sending',
        attempts: row.attempts + 1,
        next_retry_at: null,
        updated_at: nowIso,
      });
    }
  }
  return claimed;
}

export async function purgeExpiredLiveData(
  db: D1LikeDatabase,
  tournaments: Tournament[],
  todayISO: string,
  nowIso: string = new Date().toISOString(),
): Promise<{ deletedWatches: number; deletedSubscriptions: number; clearedStates: number }> {
  const bySlug = new Map(tournaments.map((t) => [t.slug, t]));
  const slugRows = await db
    .prepare(
      `SELECT DISTINCT slug FROM live_contest_watches
       UNION
       SELECT DISTINCT slug FROM live_contest_states`,
    )
    .all<{ slug: string }>();

  const nowMs = Date.parse(nowIso);
  const missingCutoffIso = new Date((Number.isNaN(nowMs) ? Date.now() : nowMs) - 30 * 86_400_000).toISOString();
  const orphanGraceIso = new Date((Number.isNaN(nowMs) ? Date.now() : nowMs) - 10 * 60_000).toISOString();

  let deletedWatches = 0;
  let clearedStates = 0;

  for (const { slug } of slugRows.results) {
    const t = bySlug.get(slug);
    if (t) {
      if (todayISO <= addDaysISO(t.date_end, 7)) continue;
    } else {
      const latest = await db
        .prepare(
          `SELECT MAX(updated_at) AS max_updated FROM (
             SELECT updated_at FROM live_contest_watches WHERE slug = ?
             UNION ALL
             SELECT updated_at FROM live_contest_states WHERE slug = ?
           )`,
        )
        .bind(slug, slug)
        .first<{ max_updated: string | null }>();
      if (latest?.max_updated && latest.max_updated >= missingCutoffIso) continue;
    }

    const delWatches = await db
      .prepare('DELETE FROM live_contest_watches WHERE slug = ?')
      .bind(slug)
      .run();
    deletedWatches += delWatches.meta?.changes ?? 0;

    const delStates = await db
      .prepare(
        `DELETE FROM live_contest_states
         WHERE slug = ?
           AND NOT EXISTS (
             SELECT 1 FROM live_contest_watches w
             WHERE w.slug = live_contest_states.slug
               AND w.section_key = live_contest_states.section_key
           )`,
      )
      .bind(slug)
      .run();
    clearedStates += delStates.meta?.changes ?? 0;

    const nulledStates = await db
      .prepare(
        `UPDATE live_contest_states
         SET snapshot_json = NULL
         WHERE slug = ? AND snapshot_json IS NOT NULL`,
      )
      .bind(slug)
      .run();
    clearedStates += nulledStates.meta?.changes ?? 0;
  }

  const delSubs = await db
    .prepare(
      `DELETE FROM push_subscriptions
       WHERE updated_at < ?
         AND NOT EXISTS (
           SELECT 1 FROM live_contest_watches w
           WHERE w.subscription_id = push_subscriptions.id
         )`,
    )
    .bind(orphanGraceIso)
    .run();

  return {
    deletedWatches,
    deletedSubscriptions: delSubs.meta?.changes ?? 0,
    clearedStates,
  };
}
