import { afterEach, describe, expect, it } from 'vitest';
import tournamentsData from '../src/generated/tournaments.json';
import {
  handleNewsletterApi,
  runWeeklyDigestBatch,
  type NewsletterDeps,
} from '../src/lib/newsletter/handlers';
import { findSubscriberByEmail, upsertPendingSubscriber } from '../src/lib/newsletter/store';
import type { EmailMessage, EmailSender } from '../src/lib/newsletter/types';
import type { Tournament } from '../src/lib/types';
import { createMockD1, type MockD1Handle } from './helpers/mock-d1';

function createStubSender(opts?: { failBatch?: boolean }) {
  const sentOne: EmailMessage[] = [];
  const sentBatches: EmailMessage[][] = [];
  const sender: EmailSender = {
    async sendOne(msg) {
      sentOne.push(msg);
      return { ok: true, id: `one_${sentOne.length}` };
    },
    async sendBatch(msgs) {
      sentBatches.push(msgs);
      if (opts?.failBatch) {
        return { results: msgs.map(() => ({ ok: false, error: 'Resend 500' })) };
      }
      return { results: msgs.map((_, i) => ({ ok: true, id: `batch_${sentBatches.length}_${i}` })) };
    },
  };
  return { sender, sentOne, sentBatches };
}

describe('newsletter HTTP API handlers and weekly batch runner', () => {
  let handle: MockD1Handle | null = null;
  const tournaments = tournamentsData as Tournament[];

  afterEach(() => {
    handle?.close();
    handle = null;
  });

  function makeDeps(
    sender: EmailSender,
    now: Date = new Date('2026-12-07T08:00:00Z'),
  ): NewsletterDeps {
    handle = createMockD1();
    return {
      db: handle.db,
      sender,
      tournaments,
      siteUrl: 'https://xake.app',
      adminSecret: 'super-secret-admin',
      maxDailySends: 90,
      now: () => now,
    };
  }

  it('handles full double opt-in, honeypot, cooldown, active-email protection, preferences, and hard-delete unsubscribe', async () => {
    const stub = createStubSender();
    let clock = new Date('2026-12-07T08:00:00Z');
    handle = createMockD1();
    const deps: NewsletterDeps = {
      db: handle.db,
      sender: stub.sender,
      tournaments,
      siteUrl: 'https://xake.app',
      adminSecret: 'super-secret-admin',
      maxDailySends: 90,
      now: () => clock,
    };

    // 1. Honeypot -> silent 200, no DB row, no email
    const botRes = await handleNewsletterApi(
      new Request('https://xake.app/api/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'bot@spam.example',
          consent: true,
          lang: 'eu',
          website: 'http://evil.example',
        }),
      }),
      deps,
    );
    expect(botRes?.status).toBe(200);
    expect(botRes?.headers.get('cache-control')).toBe('no-store');
    expect(botRes?.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(await findSubscriberByEmail(handle.db, 'bot@spam.example')).toBeNull();
    expect(stub.sentOne).toHaveLength(0);

    // 2. Real subscribe -> pending row + confirmation email
    const subRes = await handleNewsletterApi(
      new Request('https://xake.app/api/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'Familia@Example.eus',
          consent: true,
          lang: 'eu',
          role: 'family',
          filters: { originId: 'onati', maxKm: 60, birthYear: 2016, includeOpen: true },
        }),
      }),
      deps,
    );
    expect(subRes?.status).toBe(200);
    expect(stub.sentOne).toHaveLength(1);
    expect(stub.sentOne[0].html).toContain('asteazkenero');
    const pending = await findSubscriberByEmail(handle.db, 'familia@example.eus');
    expect(pending?.status).toBe('pending');
    expect(pending?.send_day).toBe(3);
    expect(pending?.confirm_token).toBeTruthy();

    // 3. Repeated subscribe within 10-minute cooldown -> 200 but NO second email
    clock = new Date('2026-12-07T08:03:00Z');
    const dupRes = await handleNewsletterApi(
      new Request('https://xake.app/api/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'familia@example.eus',
          consent: true,
          lang: 'eu',
          filters: { originId: 'onati', maxKm: 60 },
        }),
      }),
      deps,
    );
    expect(dupRes?.status).toBe(200);
    expect(stub.sentOne).toHaveLength(1);

    // 4. Confirm via GET /api/confirm -> 302 to /newsletter?confirmed=1&day=3
    const confRes = await handleNewsletterApi(
      new Request(`https://xake.app/api/confirm?token=${pending!.confirm_token}`, { method: 'GET' }),
      deps,
    );
    expect(confRes?.status).toBe(302);
    expect(confRes?.headers.get('location')).toBe('https://xake.app/newsletter?confirmed=1&day=3');
    const active = await findSubscriberByEmail(handle.db, 'familia@example.eus');
    expect(active?.status).toBe('active');
    expect(active?.confirm_token).toBeNull();

    // 5. Re-submitting an already-active email after cooldown must NOT overwrite filters; sends manage link
    clock = new Date('2026-12-07T08:20:00Z');
    const tamperRes = await handleNewsletterApi(
      new Request('https://xake.app/api/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'familia@example.eus',
          consent: true,
          lang: 'es',
          filters: { originId: 'bilbao', maxKm: 25 },
        }),
      }),
      deps,
    );
    expect(tamperRes?.status).toBe(200);
    expect(stub.sentOne).toHaveLength(2);
    expect(stub.sentOne[1].html).toContain(`/newsletter?token=${active!.manage_token}`);
    const afterTamper = await findSubscriberByEmail(handle.db, 'familia@example.eus');
    expect(JSON.parse(afterTamper!.filters_json).originId).toBe('onati');

    // 6. GET & POST /api/preferences with manage_token
    const getPrefs = await handleNewsletterApi(
      new Request(`https://xake.app/api/preferences?token=${active!.manage_token}`),
      deps,
    );
    expect(getPrefs?.status).toBe(200);
    const prefsBody = (await getPrefs!.json()) as { maskedEmail: string; lang: string; sendDay: number };
    expect(prefsBody.maskedEmail).toBe('fa***@example.eus');
    expect(prefsBody.lang).toBe('eu');
    expect(prefsBody.sendDay).toBe(3);

    const badPrefs = await handleNewsletterApi(
      new Request('https://xake.app/api/preferences?token=deadbeef'),
      deps,
    );
    expect(badPrefs?.status).toBe(404);

    const updPrefs = await handleNewsletterApi(
      new Request('https://xake.app/api/preferences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: active!.manage_token,
          lang: 'es',
          role: 'club',
          sendDay: 5,
          filters: { originId: 'vitoria-gasteiz', maxKm: 45, includeOpen: true },
        }),
      }),
      deps,
    );
    expect(updPrefs?.status).toBe(200);
    const updJson = (await updPrefs!.json()) as { sendDay: number };
    expect(updJson.sendDay).toBe(5);
    const updatedRow = await findSubscriberByEmail(handle.db, 'familia@example.eus');
    expect(updatedRow?.lang).toBe('es');
    expect(updatedRow?.send_day).toBe(5);
    expect(JSON.parse(updatedRow!.filters_json).originId).toBe('vitoria-gasteiz');

    // 7. POST /api/unsubscribe (RFC 8058 one-click) hard-deletes subscriber
    const unsubRes = await handleNewsletterApi(
      new Request(`https://xake.app/api/unsubscribe?token=${active!.manage_token}`, {
        method: 'POST',
      }),
      deps,
    );
    expect(unsubRes?.status).toBe(200);
    expect(await findSubscriberByEmail(handle.db, 'familia@example.eus')).toBeNull();
  });

  it('schedules digests by chosen weekday (default Wednesday), retries failed sends, avoids post-day signups, and catches up overflows', async () => {
    const failStub = createStubSender({ failBatch: true });
    const deps = makeDeps(failStub.sender, new Date('2026-12-07T07:00:00Z'));

    // Stale pending (>30 days old)
    await upsertPendingSubscriber(deps.db, {
      email: 'oldpending@example.eus',
      lang: 'eu',
      role: null,
      filters: { originId: 'onati', maxKm: null, birthYear: null, includeOpen: true, category: null, eloOnly: false, eloType: null, duration: 'all' },
      consentVersion: 'v1',
      confirmToken: 'old_tok',
      manageToken: 'old_mgmt',
      nowIso: '2026-10-01T00:00:00Z',
    });

    // Monday subscriber (sendDay: 1) with matches
    const monSub = await upsertPendingSubscriber(deps.db, {
      email: 'monday1@example.eus',
      lang: 'eu',
      role: 'family',
      sendDay: 1,
      filters: { originId: 'vitoria-gasteiz', maxKm: 50, birthYear: 2016, includeOpen: true, category: null, eloOnly: false, eloType: null, duration: 'all' },
      consentVersion: 'v1',
      confirmToken: 'c1',
      manageToken: 'm1',
      nowIso: '2026-12-01T00:00:00Z',
    });
    handle!.raw
      .prepare("UPDATE subscribers SET status = 'active', confirm_token = NULL, confirmed_at = '2026-12-01T00:05:00Z', updated_at = '2026-12-01T00:05:00Z' WHERE id = ?")
      .run(monSub.id);

    // Default Wednesday subscriber (sendDay: 3) with matches
    const wedSub = await upsertPendingSubscriber(deps.db, {
      email: 'wednesday@example.eus',
      lang: 'eu',
      role: 'family',
      filters: { originId: 'vitoria-gasteiz', maxKm: 50, birthYear: 2016, includeOpen: true, category: null, eloOnly: false, eloType: null, duration: 'all' },
      consentVersion: 'v1',
      confirmToken: 'c_wed',
      manageToken: 'm_wed',
      nowIso: '2026-12-01T00:00:00Z',
    });
    handle!.raw
      .prepare("UPDATE subscribers SET status = 'active', confirm_token = NULL, confirmed_at = '2026-12-01T00:05:00Z', updated_at = '2026-12-01T00:05:00Z' WHERE id = ?")
      .run(wedSub.id);

    // Monday subscriber with 0 matches (FIDE blitz only within 5km of a remote town)
    const emptySub = await upsertPendingSubscriber(deps.db, {
      email: 'empty@example.eus',
      lang: 'es',
      role: 'player',
      sendDay: 1,
      filters: { originId: 'onati', maxKm: 5, birthYear: null, includeOpen: true, category: null, eloOnly: true, eloType: 'fide-blitz', duration: 'multi-day' },
      consentVersion: 'v1',
      confirmToken: 'c2',
      manageToken: 'm2',
      nowIso: '2026-12-01T00:00:00Z',
    });
    handle!.raw
      .prepare("UPDATE subscribers SET status = 'active', confirm_token = NULL, confirmed_at = '2026-12-01T00:05:00Z', updated_at = '2026-12-01T00:05:00Z' WHERE id = ?")
      .run(emptySub.id);

    // Monday (2026-12-07): runs ONLY Monday subscribers; Wednesday subscriber is untouched
    const runMon = await runWeeklyDigestBatch(deps);
    expect(runMon.sendDay).toBe(1);
    expect(runMon.purgedPending).toBe(1);
    expect(runMon.skippedEmpty).toBe(1);
    expect(runMon.failed).toBe(1);
    expect(runMon.sent).toBe(0);
    expect(failStub.sentBatches).toHaveLength(1);
    expect(failStub.sentBatches[0]).toHaveLength(1);
    expect(failStub.sentBatches[0][0].to).toBe('monday1@example.eus');

    // Tuesday (2026-12-08) with healthy sender -> retries monday1 ONLY; still does NOT send to wednesday
    const okStub = createStubSender({ failBatch: false });
    const tuesdayDeps: NewsletterDeps = {
      ...deps,
      sender: okStub.sender,
      now: () => new Date('2026-12-08T07:00:00Z'),
    };
    const runTue = await runWeeklyDigestBatch(tuesdayDeps);
    expect(runTue.sendDay).toBe(2);
    expect(runTue.sent).toBe(1);
    expect(runTue.skippedEmpty).toBe(0);
    expect(okStub.sentBatches).toHaveLength(1);
    expect(okStub.sentBatches[0]).toHaveLength(1);
    expect(okStub.sentBatches[0][0].to).toBe('monday1@example.eus');

    // Wednesday (2026-12-09) -> sends to default Wednesday subscriber
    const wedDeps: NewsletterDeps = {
      ...deps,
      sender: okStub.sender,
      now: () => new Date('2026-12-09T07:00:00Z'),
    };
    const runWed = await runWeeklyDigestBatch(wedDeps);
    expect(runWed.sendDay).toBe(3);
    expect(runWed.sent).toBe(1);
    expect(okStub.sentBatches).toHaveLength(2);
    expect(okStub.sentBatches[1][0].to).toBe('wednesday@example.eus');

    // Repeat Wednesday run in same ISO week -> 0 emails sent (strict idempotency)
    const runWedRepeat = await runWeeklyDigestBatch(wedDeps);
    expect(runWedRepeat.sent).toBe(0);
    expect(runWedRepeat.processed).toBe(0);

    // Subscriber who signs up & confirms on Thursday (2026-12-10) with sendDay=3 must NOT get a backdated Friday send
    const lateWedSub = await upsertPendingSubscriber(deps.db, {
      email: 'latewed@example.eus',
      lang: 'eu',
      role: 'family',
      sendDay: 3,
      filters: { originId: 'vitoria-gasteiz', maxKm: 50, birthYear: 2016, includeOpen: true, category: null, eloOnly: false, eloType: null, duration: 'all' },
      consentVersion: 'v1',
      confirmToken: 'c_late',
      manageToken: 'm_late',
      nowIso: '2026-12-10T09:00:00Z',
    });
    handle!.raw
      .prepare("UPDATE subscribers SET status = 'active', confirm_token = NULL, confirmed_at = '2026-12-10T10:00:00Z', updated_at = '2026-12-10T10:00:00Z' WHERE id = ?")
      .run(lateWedSub.id);

    const friDeps: NewsletterDeps = {
      ...deps,
      sender: okStub.sender,
      now: () => new Date('2026-12-11T07:00:00Z'),
    };
    const runFri = await runWeeklyDigestBatch(friDeps);
    expect(runFri.sendDay).toBe(5);
    expect(runFri.sent).toBe(0);
    expect(okStub.sentBatches).toHaveLength(2);
  });

  it('catches up Wednesday subscribers deferred by maxDailySends overflow on Thursday', async () => {
    const stub = createStubSender({ failBatch: false });
    handle = createMockD1();
    const deps: NewsletterDeps = {
      db: handle.db,
      sender: stub.sender,
      tournaments,
      siteUrl: 'https://xake.app',
      adminSecret: 'super-secret-admin',
      maxDailySends: 1,
      now: () => new Date('2026-12-09T07:00:00Z'),
    };

    for (const email of ['cap1@example.eus', 'cap2@example.eus']) {
      const row = await upsertPendingSubscriber(deps.db, {
        email,
        lang: 'eu',
        role: 'family',
        sendDay: 3,
        filters: { originId: 'vitoria-gasteiz', maxKm: 50, birthYear: 2016, includeOpen: true, category: null, eloOnly: false, eloType: null, duration: 'all' },
        consentVersion: 'v1',
        confirmToken: `c_${email}`,
        manageToken: `m_${email}`,
        nowIso: '2026-12-01T00:00:00Z',
      });
      handle.raw
        .prepare("UPDATE subscribers SET status = 'active', confirm_token = NULL, confirmed_at = '2026-12-01T00:05:00Z', updated_at = '2026-12-01T00:05:00Z' WHERE id = ?")
        .run(row.id);
    }

    const wedRun = await runWeeklyDigestBatch(deps);
    expect(wedRun.sent).toBe(1);
    expect(stub.sentBatches[0][0].to).toBe('cap1@example.eus');

    const thuRun = await runWeeklyDigestBatch({
      ...deps,
      now: () => new Date('2026-12-10T07:00:00Z'),
    });
    expect(thuRun.sendDay).toBe(4);
    expect(thuRun.sent).toBe(1);
    expect(stub.sentBatches[1][0].to).toBe('cap2@example.eus');
  });

  it('protects admin endpoints with ADMIN_SECRET and renders digest preview', async () => {
    const stub = createStubSender();
    const deps = makeDeps(stub.sender);

    const unauth = await handleNewsletterApi(
      new Request('https://xake.app/api/admin/digest-preview?town=onati&km=60'),
      deps,
    );
    expect(unauth?.status).toBe(401);

    const ok = await handleNewsletterApi(
      new Request('https://xake.app/api/admin/digest-preview?town=vitoria-gasteiz&km=50&lang=eu', {
        headers: { Authorization: 'Bearer super-secret-admin' },
      }),
      deps,
    );
    expect(ok?.status).toBe(200);
    expect(ok?.headers.get('content-type')).toContain('text/html');
    const html = await ok!.text();
    expect(html).toContain('xake');
  });
});
