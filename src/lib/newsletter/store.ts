import type { Lang } from '../types';
import type {
  D1LikeDatabase,
  DigestSendStatus,
  SavedFilters,
  SendDay,
  SponsorRow,
  SubscriberRole,
  SubscriberRow,
} from './types';
import { DEFAULT_SEND_DAY } from './validation';

export async function findSubscriberByEmail(
  db: D1LikeDatabase,
  email: string,
): Promise<SubscriberRow | null> {
  return db
    .prepare('SELECT * FROM subscribers WHERE email = ? LIMIT 1')
    .bind(email)
    .first<SubscriberRow>();
}

export async function findSubscriberByConfirmToken(
  db: D1LikeDatabase,
  token: string,
): Promise<SubscriberRow | null> {
  return db
    .prepare('SELECT * FROM subscribers WHERE confirm_token = ? LIMIT 1')
    .bind(token)
    .first<SubscriberRow>();
}

export async function findSubscriberByManageToken(
  db: D1LikeDatabase,
  token: string,
): Promise<SubscriberRow | null> {
  return db
    .prepare('SELECT * FROM subscribers WHERE manage_token = ? LIMIT 1')
    .bind(token)
    .first<SubscriberRow>();
}

export async function upsertPendingSubscriber(
  db: D1LikeDatabase,
  input: {
    email: string;
    lang: Lang;
    role: SubscriberRole | null;
    sendDay?: SendDay;
    filters: SavedFilters;
    consentVersion: string;
    confirmToken: string;
    manageToken: string;
    nowIso: string;
  },
): Promise<SubscriberRow> {
  const filtersJson = JSON.stringify(input.filters);
  const sendDay = input.sendDay ?? DEFAULT_SEND_DAY;
  await db
    .prepare(
      `INSERT INTO subscribers (
        email, status, lang, role, plan, send_day, consent_version, filters_json,
        confirm_token, manage_token, consent_at, confirmed_at, last_confirm_sent_at,
        created_at, updated_at
      ) VALUES (?, 'pending', ?, ?, 'free', ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)
      ON CONFLICT(email) DO UPDATE SET
        lang = excluded.lang,
        role = excluded.role,
        send_day = excluded.send_day,
        consent_version = excluded.consent_version,
        filters_json = excluded.filters_json,
        confirm_token = excluded.confirm_token,
        consent_at = excluded.consent_at,
        updated_at = excluded.updated_at
      WHERE subscribers.status = 'pending'`,
    )
    .bind(
      input.email,
      input.lang,
      input.role,
      sendDay,
      input.consentVersion,
      filtersJson,
      input.confirmToken,
      input.manageToken,
      input.nowIso,
      input.nowIso,
      input.nowIso,
    )
    .run();

  const row = await findSubscriberByEmail(db, input.email);
  if (!row) {
    throw new Error('Failed to load upserted subscriber');
  }
  return row;
}

export async function touchConfirmSentAt(
  db: D1LikeDatabase,
  id: number,
  nowIso: string,
): Promise<void> {
  await db
    .prepare('UPDATE subscribers SET last_confirm_sent_at = ?, updated_at = ? WHERE id = ?')
    .bind(nowIso, nowIso, id)
    .run();
}

export async function activateSubscriber(
  db: D1LikeDatabase,
  id: number,
  nowIso: string,
): Promise<void> {
  await db
    .prepare(
      `UPDATE subscribers
       SET status = 'active', confirm_token = NULL, confirmed_at = ?, updated_at = ?
       WHERE id = ?`,
    )
    .bind(nowIso, nowIso, id)
    .run();
}

export async function updateSubscriberPreferences(
  db: D1LikeDatabase,
  manageToken: string,
  input: { lang: Lang; role: SubscriberRole | null; sendDay?: SendDay; filters: SavedFilters },
  nowIso: string,
): Promise<SubscriberRow | null> {
  const sendDay = input.sendDay ?? DEFAULT_SEND_DAY;
  const res = await db
    .prepare(
      `UPDATE subscribers
       SET lang = ?, role = ?, send_day = ?, filters_json = ?, updated_at = ?
       WHERE manage_token = ?`,
    )
    .bind(input.lang, input.role, sendDay, JSON.stringify(input.filters), nowIso, manageToken)
    .run();

  if (!res.meta || (res.meta.changes ?? 0) === 0) {
    return null;
  }
  return findSubscriberByManageToken(db, manageToken);
}

export async function deleteSubscriberByManageToken(
  db: D1LikeDatabase,
  manageToken: string,
): Promise<boolean> {
  const res = await db
    .prepare('DELETE FROM subscribers WHERE manage_token = ?')
    .bind(manageToken)
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

export async function purgeExpiredPending(
  db: D1LikeDatabase,
  cutoffIso: string,
): Promise<number> {
  const res = await db
    .prepare("DELETE FROM subscribers WHERE status = 'pending' AND created_at < ?")
    .bind(cutoffIso)
    .run();
  return res.meta?.changes ?? 0;
}

export async function listActiveSponsors(
  db: D1LikeDatabase,
  todayISO: string,
): Promise<SponsorRow[]> {
  const res = await db
    .prepare(
      `SELECT * FROM sponsors
       WHERE active = 1 AND start_date <= ? AND end_date >= ?
       ORDER BY priority DESC, id DESC`,
    )
    .bind(todayISO, todayISO)
    .all<SponsorRow>();
  return res.results;
}

export async function listUnsentSubscribersForWeek(
  db: D1LikeDatabase,
  weekKey: string,
  limit: number,
  afterId: number = 0,
  schedule?: { weekday: SendDay; weekStartISO: string },
): Promise<SubscriberRow[]> {
  if (schedule) {
    const res = await db
      .prepare(
        `SELECT s.* FROM subscribers s
         WHERE s.status = 'active'
           AND s.id > ?
           AND (
             s.send_day = ?
             OR (
               s.send_day < ?
               AND substr(COALESCE(s.confirmed_at, s.created_at), 1, 10) <= date(?, '+' || (s.send_day - 1) || ' days')
               AND substr(s.updated_at, 1, 10) <= date(?, '+' || (s.send_day - 1) || ' days')
             )
             OR EXISTS (
               SELECT 1 FROM digest_sends ds_fail
               WHERE ds_fail.subscriber_id = s.id
                 AND ds_fail.week_key = ?
                 AND ds_fail.status = 'failed'
             )
           )
           AND NOT EXISTS (
             SELECT 1 FROM digest_sends ds
             WHERE ds.subscriber_id = s.id
               AND ds.week_key = ?
               AND ds.status IN ('sent', 'skipped_empty', 'sending')
           )
         ORDER BY s.id ASC
         LIMIT ?`,
      )
      .bind(
        afterId,
        schedule.weekday,
        schedule.weekday,
        schedule.weekStartISO,
        schedule.weekStartISO,
        weekKey,
        weekKey,
        limit,
      )
      .all<SubscriberRow>();
    return res.results;
  }

  const res = await db
    .prepare(
      `SELECT s.* FROM subscribers s
       WHERE s.status = 'active'
         AND s.id > ?
         AND NOT EXISTS (
           SELECT 1 FROM digest_sends ds
           WHERE ds.subscriber_id = s.id
             AND ds.week_key = ?
             AND ds.status IN ('sent', 'skipped_empty', 'sending')
         )
       ORDER BY s.id ASC
       LIMIT ?`,
    )
    .bind(afterId, weekKey, limit)
    .all<SubscriberRow>();
  return res.results;
}

export async function claimDigestSend(
  db: D1LikeDatabase,
  record: {
    subscriberId: number;
    weekKey: string;
    tournamentCount: number;
    sponsorId: number | null;
    nowIso: string;
  },
): Promise<boolean> {
  const res = await db
    .prepare(
      `INSERT INTO digest_sends (
        subscriber_id, week_key, tournament_count, sponsor_id, provider_message_id, status, error, sent_at
      ) VALUES (?, ?, ?, ?, NULL, 'sending', NULL, ?)
      ON CONFLICT(subscriber_id, week_key) DO UPDATE SET
        tournament_count = excluded.tournament_count,
        sponsor_id = excluded.sponsor_id,
        provider_message_id = NULL,
        status = 'sending',
        error = NULL,
        sent_at = excluded.sent_at
      WHERE digest_sends.status = 'failed'`,
    )
    .bind(record.subscriberId, record.weekKey, record.tournamentCount, record.sponsorId, record.nowIso)
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

export async function recordDigestSendsBatch(
  db: D1LikeDatabase,
  records: Array<{
    subscriberId: number;
    weekKey: string;
    tournamentCount: number;
    sponsorId: number | null;
    providerMessageId: string | null;
    status: DigestSendStatus;
    error: string | null;
    sentAt: string;
  }>,
): Promise<void> {
  if (records.length === 0) return;
  const sql = `INSERT INTO digest_sends (
        subscriber_id, week_key, tournament_count, sponsor_id, provider_message_id, status, error, sent_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(subscriber_id, week_key) DO UPDATE SET
        tournament_count = excluded.tournament_count,
        sponsor_id = excluded.sponsor_id,
        provider_message_id = excluded.provider_message_id,
        status = excluded.status,
        error = excluded.error,
        sent_at = excluded.sent_at`;

  const stmts = records.map((r) =>
    db
      .prepare(sql)
      .bind(
        r.subscriberId,
        r.weekKey,
        r.tournamentCount,
        r.sponsorId,
        r.providerMessageId,
        r.status,
        r.error,
        r.sentAt,
      ),
  );

  if (db.batch) {
    await db.batch(stmts);
  } else {
    for (const s of stmts) {
      await s.run();
    }
  }
}

export async function recordDigestSend(
  db: D1LikeDatabase,
  record: {
    subscriberId: number;
    weekKey: string;
    tournamentCount: number;
    sponsorId: number | null;
    providerMessageId: string | null;
    status: DigestSendStatus;
    error: string | null;
    sentAt: string;
  },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO digest_sends (
        subscriber_id, week_key, tournament_count, sponsor_id, provider_message_id, status, error, sent_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(subscriber_id, week_key) DO UPDATE SET
        tournament_count = excluded.tournament_count,
        sponsor_id = excluded.sponsor_id,
        provider_message_id = excluded.provider_message_id,
        status = excluded.status,
        error = excluded.error,
        sent_at = excluded.sent_at`,
    )
    .bind(
      record.subscriberId,
      record.weekKey,
      record.tournamentCount,
      record.sponsorId,
      record.providerMessageId,
      record.status,
      record.error,
      record.sentAt,
    )
    .run();
}
