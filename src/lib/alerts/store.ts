import type { D1LikeDatabase } from '../newsletter/types';
import type { Lang } from '../types';
import type {
  AlertTrigger,
  ContestAlertSendStatus,
  ContestWatchRow,
  ContestWatchStatus,
} from './types';

export async function findWatchByEmailSlug(
  db: D1LikeDatabase,
  email: string,
  slug: string,
): Promise<ContestWatchRow | null> {
  return db
    .prepare('SELECT * FROM contest_watches WHERE email = ? AND slug = ? LIMIT 1')
    .bind(email, slug)
    .first<ContestWatchRow>();
}

export async function findWatchByConfirmToken(
  db: D1LikeDatabase,
  token: string,
): Promise<ContestWatchRow | null> {
  return db
    .prepare('SELECT * FROM contest_watches WHERE confirm_token = ? LIMIT 1')
    .bind(token)
    .first<ContestWatchRow>();
}

export async function findWatchByManageToken(
  db: D1LikeDatabase,
  token: string,
): Promise<ContestWatchRow | null> {
  return db
    .prepare('SELECT * FROM contest_watches WHERE manage_token = ? LIMIT 1')
    .bind(token)
    .first<ContestWatchRow>();
}

export async function upsertPendingWatch(
  db: D1LikeDatabase,
  input: {
    email: string;
    slug: string;
    lang: Lang;
    triggers: AlertTrigger[];
    baselineJson: string;
    consentVersion: string;
    confirmToken: string;
    manageToken: string;
    nowIso: string;
  },
): Promise<ContestWatchRow> {
  await db
    .prepare(
      `INSERT INTO contest_watches (
        email, slug, status, lang, triggers_json, baseline_json, consent_version,
        confirm_token, manage_token, consent_at, confirmed_at, last_confirm_sent_at,
        created_at, updated_at
      ) VALUES (?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)
      ON CONFLICT(email, slug) DO UPDATE SET
        status = 'pending',
        lang = excluded.lang,
        triggers_json = excluded.triggers_json,
        baseline_json = excluded.baseline_json,
        consent_version = excluded.consent_version,
        confirm_token = excluded.confirm_token,
        consent_at = excluded.consent_at,
        confirmed_at = NULL,
        updated_at = excluded.updated_at
      WHERE contest_watches.status != 'active'`,
    )
    .bind(
      input.email,
      input.slug,
      input.lang,
      JSON.stringify(input.triggers),
      input.baselineJson,
      input.consentVersion,
      input.confirmToken,
      input.manageToken,
      input.nowIso,
      input.nowIso,
      input.nowIso,
    )
    .run();

  const row = await findWatchByEmailSlug(db, input.email, input.slug);
  if (!row) {
    throw new Error('Failed to load upserted contest watch');
  }
  return row;
}

export async function upsertActiveWatch(
  db: D1LikeDatabase,
  input: {
    email: string;
    slug: string;
    lang: Lang;
    triggers: AlertTrigger[];
    baselineJson: string;
    consentVersion: string;
    manageToken: string;
    nowIso: string;
  },
): Promise<ContestWatchRow> {
  await db
    .prepare(
      `INSERT INTO contest_watches (
        email, slug, status, lang, triggers_json, baseline_json, consent_version,
        confirm_token, manage_token, consent_at, confirmed_at, last_confirm_sent_at,
        created_at, updated_at
      ) VALUES (?, ?, 'active', ?, ?, ?, ?, NULL, ?, ?, ?, NULL, ?, ?)
      ON CONFLICT(email, slug) DO UPDATE SET
        status = 'active',
        lang = excluded.lang,
        triggers_json = excluded.triggers_json,
        baseline_json = excluded.baseline_json,
        consent_version = excluded.consent_version,
        confirm_token = NULL,
        confirmed_at = COALESCE(contest_watches.confirmed_at, excluded.confirmed_at),
        updated_at = excluded.updated_at`,
    )
    .bind(
      input.email,
      input.slug,
      input.lang,
      JSON.stringify(input.triggers),
      input.baselineJson,
      input.consentVersion,
      input.manageToken,
      input.nowIso,
      input.nowIso,
      input.nowIso,
      input.nowIso,
    )
    .run();

  const row = await findWatchByEmailSlug(db, input.email, input.slug);
  if (!row) {
    throw new Error('Failed to load active contest watch');
  }
  return row;
}

export async function touchWatchConfirmSentAt(
  db: D1LikeDatabase,
  id: number,
  nowIso: string,
): Promise<void> {
  await db
    .prepare('UPDATE contest_watches SET last_confirm_sent_at = ?, updated_at = ? WHERE id = ?')
    .bind(nowIso, nowIso, id)
    .run();
}

export async function activateWatch(
  db: D1LikeDatabase,
  id: number,
  nowIso: string,
): Promise<void> {
  await db
    .prepare(
      `UPDATE contest_watches
       SET status = 'active', confirm_token = NULL, confirmed_at = ?, updated_at = ?
       WHERE id = ?`,
    )
    .bind(nowIso, nowIso, id)
    .run();
}

export async function expireWatch(
  db: D1LikeDatabase,
  id: number,
  nowIso: string,
): Promise<void> {
  await db
    .prepare(
      `UPDATE contest_watches
       SET status = 'expired', confirm_token = NULL, updated_at = ?
       WHERE id = ?`,
    )
    .bind(nowIso, id)
    .run();
}

export async function updateWatchPreferences(
  db: D1LikeDatabase,
  manageToken: string,
  input: { lang: Lang; triggers: AlertTrigger[]; baselineJson?: string },
  nowIso: string,
): Promise<ContestWatchRow | null> {
  const res = input.baselineJson
    ? await db
        .prepare(
          `UPDATE contest_watches
           SET lang = ?, triggers_json = ?, baseline_json = ?, updated_at = ?
           WHERE manage_token = ?`,
        )
        .bind(input.lang, JSON.stringify(input.triggers), input.baselineJson, nowIso, manageToken)
        .run()
    : await db
        .prepare(
          `UPDATE contest_watches
           SET lang = ?, triggers_json = ?, updated_at = ?
           WHERE manage_token = ?`,
        )
        .bind(input.lang, JSON.stringify(input.triggers), nowIso, manageToken)
        .run();

  if (!res.meta || (res.meta.changes ?? 0) === 0) {
    return null;
  }
  return findWatchByManageToken(db, manageToken);
}

export async function updateWatchBaseline(
  db: D1LikeDatabase,
  id: number,
  baselineJson: string,
  nowIso: string,
): Promise<void> {
  await db
    .prepare('UPDATE contest_watches SET baseline_json = ?, updated_at = ? WHERE id = ?')
    .bind(baselineJson, nowIso, id)
    .run();
}

export async function deleteWatchByManageToken(
  db: D1LikeDatabase,
  manageToken: string,
): Promise<ContestWatchRow | null> {
  const existing = await findWatchByManageToken(db, manageToken);
  if (!existing) return null;
  await db.prepare('DELETE FROM contest_watches WHERE id = ?').bind(existing.id).run();
  return existing;
}

export async function purgeExpiredPendingWatches(
  db: D1LikeDatabase,
  cutoffIso: string,
): Promise<number> {
  const res = await db
    .prepare("DELETE FROM contest_watches WHERE status = 'pending' AND created_at < ?")
    .bind(cutoffIso)
    .run();
  return res.meta?.changes ?? 0;
}

export async function listWatchesByStatuses(
  db: D1LikeDatabase,
  statuses: ContestWatchStatus[],
  limit: number,
  afterId: number = 0,
): Promise<ContestWatchRow[]> {
  if (statuses.length === 0) return [];
  const placeholders = statuses.map(() => '?').join(', ');
  const res = await db
    .prepare(
      `SELECT * FROM contest_watches
       WHERE status IN (${placeholders}) AND id > ?
       ORDER BY id ASC
       LIMIT ?`,
    )
    .bind(...statuses, afterId, limit)
    .all<ContestWatchRow>();
  return res.results;
}

export async function listBlockedEventKeysForWatch(
  db: D1LikeDatabase,
  watchId: number,
): Promise<Set<string>> {
  const res = await db
    .prepare(
      `SELECT event_key FROM contest_alert_sends
       WHERE watch_id = ? AND status IN ('sent', 'sending')`,
    )
    .bind(watchId)
    .all<{ event_key: string }>();
  return new Set(res.results.map((r) => r.event_key));
}

export async function claimWatchAlertSends(
  db: D1LikeDatabase,
  watchId: number,
  eventKeys: string[],
  nowIso: string,
): Promise<string[]> {
  const uniqueKeys = Array.from(new Set(eventKeys));
  if (uniqueKeys.length === 0) return [];

  const claimSql = `INSERT INTO contest_alert_sends (
        watch_id, event_key, provider_message_id, status, error, sent_at
      ) VALUES (?, ?, NULL, 'sending', NULL, ?)
      ON CONFLICT(watch_id, event_key) DO UPDATE SET
        provider_message_id = NULL,
        status = 'sending',
        error = NULL,
        sent_at = excluded.sent_at
      WHERE contest_alert_sends.status = 'failed'`;

  const claimed: string[] = [];
  for (const key of uniqueKeys) {
    const res = await db.prepare(claimSql).bind(watchId, key, nowIso).run();
    if ((res.meta?.changes ?? 0) > 0) {
      claimed.push(key);
    }
  }
  return claimed;
}

export async function finalizeWatchAlertSends(
  db: D1LikeDatabase,
  records: Array<{
    watchId: number;
    eventKey: string;
    providerMessageId: string | null;
    status: ContestAlertSendStatus;
    error: string | null;
    sentAt: string;
  }>,
): Promise<void> {
  if (records.length === 0) return;
  const sql = `INSERT INTO contest_alert_sends (
        watch_id, event_key, provider_message_id, status, error, sent_at
      ) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(watch_id, event_key) DO UPDATE SET
        provider_message_id = excluded.provider_message_id,
        status = excluded.status,
        error = excluded.error,
        sent_at = excluded.sent_at`;

  const stmts = records.map((r) =>
    db.prepare(sql).bind(r.watchId, r.eventKey, r.providerMessageId, r.status, r.error, r.sentAt),
  );

  if (db.batch) {
    await db.batch(stmts);
  } else {
    for (const s of stmts) {
      await s.run();
    }
  }
}
