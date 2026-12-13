import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createResendSender } from '../src/lib/newsletter/resend';
import { openSqliteDatabase } from '../src/lib/newsletter/sqlite-db';
import {
  activateSubscriber,
  deleteSubscriberByManageToken,
  findSubscriberByConfirmToken,
  findSubscriberByEmail,
  findSubscriberByManageToken,
  listActiveSponsors,
  listUnsentSubscribersForWeek,
  purgeExpiredPending,
  recordDigestSend,
  updateSubscriberPreferences,
  upsertPendingSubscriber,
} from '../src/lib/newsletter/store';
import type { SavedFilters } from '../src/lib/newsletter/types';
import { createMockD1, type MockD1Handle } from './helpers/mock-d1';

const FILTERS: SavedFilters = {
  originId: 'onati',
  maxKm: 45,
  birthYear: 2016,
  includeOpen: true,
  category: null,
  eloOnly: false,
  eloType: null,
  duration: 'all',
};

describe('Resend adapter and D1 store layer', () => {
  let handle: MockD1Handle | null = null;

  afterEach(() => {
    handle?.close();
    handle = null;
  });

  it('sends single and batch emails via Resend API with User-Agent, Idempotency-Key, and permissive partial-error mapping', async () => {
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 'msg_1' }), { status: 200 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: [{ id: 'b_0' }, { id: 'b_2' }],
            errors: [{ index: 1, message: 'Invalid recipient' }],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(new Response('rate limited', { status: 429 }));

    const sender = createResendSender('re_test_key', 'xake.app <egutegia@xake.app>', mockFetch);

    const single = await sender.sendOne({
      to: 'user@example.com',
      subject: 'Hello',
      html: '<p>Hi</p>',
      text: 'Hi',
    });
    expect(single).toEqual({ ok: true, id: 'msg_1' });
    expect(mockFetch.mock.calls[0][0]).toBe('https://api.resend.com/emails');
    expect((mockFetch.mock.calls[0][1]?.headers as Record<string, string>)['User-Agent']).toContain('xake-app');

    const batch = await sender.sendBatch(
      [
        { to: 'a@example.com', subject: 'A', html: '<p>A</p>', text: 'A' },
        { to: 'bad@invalid', subject: 'Bad', html: '<p>Bad</p>', text: 'Bad' },
        { to: 'c@example.com', subject: 'C', html: '<p>C</p>', text: 'C' },
      ],
      'weekly-digest-2026-W50-1-3',
    );
    expect(batch.results).toEqual([
      { ok: true, id: 'b_0' },
      { ok: false, error: 'Invalid recipient' },
      { ok: true, id: 'b_2' },
    ]);
    expect(mockFetch.mock.calls[1][0]).toBe('https://api.resend.com/emails/batch');
    const batchHeaders = mockFetch.mock.calls[1][1]?.headers as Record<string, string>;
    expect(batchHeaders['x-batch-validation']).toBe('permissive');
    expect(batchHeaders['Idempotency-Key']).toBe('weekly-digest-2026-W50-1-3');
    expect(batchHeaders['User-Agent']).toContain('xake-app');

    const failedBatch = await sender.sendBatch([
      { to: 'd@example.com', subject: 'D', html: '<p>D</p>', text: 'D' },
    ]);
    expect(failedBatch.results[0].ok).toBe(false);
    expect(failedBatch.results[0].error).toContain('429');

    const singleBody = JSON.parse(String(mockFetch.mock.calls[0][1]?.body));
    expect(singleBody.reply_to).toBeUndefined();
  });

  it('includes reply_to in single and batch Resend payloads when default or per-message replyTo is set', async () => {
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 'msg_rt1' }), { status: 200 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: [{ id: 'b_rt0' }, { id: 'b_rt1' }],
          }),
          { status: 200 },
        ),
      );

    const sender = createResendSender(
      're_test_key',
      'xake.app <egutegia@xake.app>',
      mockFetch,
      'xakeegutegia@gmail.com',
    );

    await sender.sendOne({
      to: 'user@example.com',
      subject: 'Hello',
      html: '<p>Hi</p>',
      text: 'Hi',
    });
    const singlePayload = JSON.parse(String(mockFetch.mock.calls[0][1]?.body));
    expect(singlePayload.reply_to).toBe('xakeegutegia@gmail.com');

    await sender.sendBatch([
      { to: 'a@example.com', subject: 'A', html: '<p>A</p>', text: 'A' },
      {
        to: 'b@example.com',
        subject: 'B',
        html: '<p>B</p>',
        text: 'B',
        replyTo: 'override@example.com',
      },
    ]);
    const batchPayload = JSON.parse(String(mockFetch.mock.calls[1][1]?.body));
    expect(batchPayload[0].reply_to).toBe('xakeegutegia@gmail.com');
    expect(batchPayload[1].reply_to).toBe('override@example.com');
  });

  it('persists subscribers, tracks weekly send idempotency, cascades hard-delete, and purges stale pending rows', async () => {
    handle = createMockD1();
    const { db, raw } = handle;

    const sub = await upsertPendingSubscriber(db, {
      email: 'iker@example.eus',
      lang: 'eu',
      role: 'family',
      filters: FILTERS,
      consentVersion: 'v1',
      confirmToken: 'conf_1',
      manageToken: 'mgmt_1',
      nowIso: '2026-12-07T08:00:00Z',
    });
    expect(sub.status).toBe('pending');
    expect(sub.send_day).toBe(3);
    expect((await findSubscriberByConfirmToken(db, 'conf_1'))?.id).toBe(sub.id);

    // Not eligible until active
    expect(await listUnsentSubscribersForWeek(db, '2026-W50', 90)).toHaveLength(0);

    await activateSubscriber(db, sub.id, '2026-12-07T08:05:00Z');
    const active = await findSubscriberByEmail(db, 'iker@example.eus');
    expect(active?.status).toBe('active');
    expect(active?.confirm_token).toBeNull();

    // Update preferences via manage token
    const updated = await updateSubscriberPreferences(
      db,
      'mgmt_1',
      { lang: 'es', role: 'club', sendDay: 5, filters: { ...FILTERS, originId: 'bilbao', maxKm: 75 } },
      '2026-12-07T09:00:00Z',
    );
    expect(updated?.lang).toBe('es');
    expect(updated?.role).toBe('club');
    expect(updated?.send_day).toBe(5);
    expect((await findSubscriberByManageToken(db, 'mgmt_1'))?.filters_json).toContain('bilbao');

    // Weekday scheduling filter: send_day=5 is excluded on Thursday (4) and selected on Friday (5) + Saturday catch-up (6)
    expect(
      await listUnsentSubscribersForWeek(db, '2026-W50', 90, 0, { weekday: 4, weekStartISO: '2026-12-07' }),
    ).toHaveLength(0);
    expect(
      await listUnsentSubscribersForWeek(db, '2026-W50', 90, 0, { weekday: 5, weekStartISO: '2026-12-07' }),
    ).toHaveLength(1);
    expect(
      await listUnsentSubscribersForWeek(db, '2026-W50', 90, 0, { weekday: 6, weekStartISO: '2026-12-07' }),
    ).toHaveLength(1);

    // Eligible for 2026-W50; failed send keeps subscriber eligible for retry; sent excludes them
    expect(await listUnsentSubscribersForWeek(db, '2026-W50', 90)).toHaveLength(1);
    await recordDigestSend(db, {
      subscriberId: sub.id,
      weekKey: '2026-W50',
      tournamentCount: 5,
      sponsorId: null,
      providerMessageId: null,
      status: 'failed',
      error: 'Resend 500',
      sentAt: '2026-12-07T07:00:00Z',
    });
    expect(await listUnsentSubscribersForWeek(db, '2026-W50', 90)).toHaveLength(1);
    expect(
      await listUnsentSubscribersForWeek(db, '2026-W50', 90, 0, { weekday: 6, weekStartISO: '2026-12-07' }),
    ).toHaveLength(1);

    await recordDigestSend(db, {
      subscriberId: sub.id,
      weekKey: '2026-W50',
      tournamentCount: 5,
      sponsorId: null,
      providerMessageId: 're_ok_1',
      status: 'sent',
      error: null,
      sentAt: '2026-12-08T07:00:00Z',
    });
    expect(await listUnsentSubscribersForWeek(db, '2026-W50', 90)).toHaveLength(0);

    // Purge stale pending rows (>30d old) without touching active rows
    await upsertPendingSubscriber(db, {
      email: 'stale@example.eus',
      lang: 'eu',
      role: null,
      filters: FILTERS,
      consentVersion: 'v1',
      confirmToken: 'conf_old',
      manageToken: 'mgmt_old',
      nowIso: '2026-10-01T00:00:00Z',
    });
    const purged = await purgeExpiredPending(db, '2026-11-07T00:00:00Z');
    expect(purged).toBe(1);
    expect(await findSubscriberByEmail(db, 'stale@example.eus')).toBeNull();
    expect(await findSubscriberByEmail(db, 'iker@example.eus')).not.toBeNull();

    // Active sponsors query
    raw.exec(`
      INSERT INTO sponsors (kind, active, priority, start_date, end_date, title_eu, title_es, body_eu, body_es, cta_label_eu, cta_label_es, cta_url, created_at)
      VALUES ('sponsor', 1, 2, '2026-12-01', '2026-12-31', 'T eu', 'T es', 'B eu', 'B es', 'C eu', 'C es', 'https://example.com', '2026-12-01T00:00:00Z');
    `);
    expect(await listActiveSponsors(db, '2026-12-07')).toHaveLength(1);

    // Unsubscribe hard-deletes subscriber and cascades digest_sends
    const deleted = await deleteSubscriberByManageToken(db, 'mgmt_1');
    expect(deleted).toBe(true);
    expect(await findSubscriberByEmail(db, 'iker@example.eus')).toBeNull();
    const sendCount = raw.prepare('SELECT COUNT(*) AS n FROM digest_sends').get() as { n: number };
    expect(sendCount.n).toBe(0);
  });

  it('migrates legacy SQLite subscribers tables without send_day and defaults existing rows to Wednesday (3)', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xake-nl-mig-'));
    const dbFile = path.join(tmpDir, 'legacy.sqlite');
    try {
      const legacy = new DatabaseSync(dbFile);
      legacy.exec(`
        CREATE TABLE subscribers (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          email TEXT NOT NULL UNIQUE,
          status TEXT NOT NULL DEFAULT 'pending',
          lang TEXT NOT NULL DEFAULT 'eu',
          role TEXT,
          plan TEXT NOT NULL DEFAULT 'free',
          consent_version TEXT NOT NULL DEFAULT 'v1',
          filters_json TEXT NOT NULL,
          confirm_token TEXT UNIQUE,
          manage_token TEXT NOT NULL UNIQUE,
          consent_at TEXT NOT NULL,
          confirmed_at TEXT,
          last_confirm_sent_at TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        INSERT INTO subscribers (
          email, status, lang, role, plan, consent_version, filters_json,
          confirm_token, manage_token, consent_at, confirmed_at, last_confirm_sent_at,
          created_at, updated_at
        ) VALUES (
          'legacy@example.eus', 'active', 'eu', 'family', 'free', 'v1', '{"originId":"onati"}',
          NULL, 'legacy_mgmt', '2026-12-01T08:00:00Z', '2026-12-01T08:05:00Z', '2026-12-01T08:00:00Z',
          '2026-12-01T08:00:00Z', '2026-12-01T08:05:00Z'
        );
      `);
      legacy.close();

      const migrated = openSqliteDatabase(dbFile);
      handle = migrated;
      const row = await findSubscriberByEmail(migrated.db, 'legacy@example.eus');
      expect(row?.send_day).toBe(3);

      const wed = await listUnsentSubscribersForWeek(migrated.db, '2026-W50', 90, 0, {
        weekday: 3,
        weekStartISO: '2026-12-07',
      });
      expect(wed).toHaveLength(1);
      expect(wed[0].email).toBe('legacy@example.eus');
    } finally {
      handle?.close();
      handle = null;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
