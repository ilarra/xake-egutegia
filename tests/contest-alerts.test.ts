import { afterEach, describe, expect, it } from 'vitest';
import {
  buildTournamentSnapshot,
  detectContestAlertEvents,
  validateAlertPreferencesPayload,
  validateAlertSubscribePayload,
} from '../src/lib/alerts/detect';
import {
  renderAlertConfirmationEmail,
  renderContestUpdateAlertEmail,
} from '../src/lib/alerts/emails';
import {
  handleContestAlertsApi,
  runContestAlertsBatch,
} from '../src/lib/alerts/handlers';
import {
  findWatchByEmailSlug,
  findWatchByManageToken,
} from '../src/lib/alerts/store';
import type { NewsletterDeps } from '../src/lib/newsletter/handlers';
import { upsertPendingSubscriber, activateSubscriber } from '../src/lib/newsletter/store';
import type { EmailMessage, EmailSender } from '../src/lib/newsletter/types';
import type { Tournament } from '../src/lib/types';
import { createMockD1, type MockD1Handle } from './helpers/mock-d1';

function makeTournament(overrides: Partial<Tournament> = {}): Tournament {
  return {
    slug: '2027-02-20-torneo-prueba',
    title: 'Torneo de Prueba 2027',
    date_start: '2027-02-20',
    date_end: '2027-02-20',
    time_start: null,
    time_end: null,
    reg_open: '2027-01-15',
    reg_deadline: '2027-02-18',
    location: null,
    town: 'Oñati',
    province: 'Gipuzkoa',
    lat: 43.0342,
    lng: -2.4136,
    location_precision: 'town',
    audience: 'youth',
    categories_raw: ['Sub-12'],
    eligible_categories: ['sub-12'],
    min_birth_year: null,
    max_birth_year: null,
    age_data_complete: false,
    time_control: 'rapid',
    format: 'Suizo 6 rondas',
    elo_rated: null,
    elo_types: [],
    elo_detail: null,
    fee: null,
    capacity: null,
    organizer: 'Xake Kluba',
    public_summary: null,
    public_summary_eu: null,
    registration_info: null,
    registration_info_eu: null,
    source_url: 'https://example.com/torneo',
    bases_url: null,
    chess_results_url: null,
    live_url: null,
    poster_path: null,
    field_stats: null,
    previous_edition: null,
    created: '2027-01-01',
    updated: '2027-01-05',
    ...overrides,
  };
}

function createStubSender(opts?: { failBatch?: boolean }) {
  const sentOne: EmailMessage[] = [];
  const sentBatches: EmailMessage[][] = [];
  let failBatch = Boolean(opts?.failBatch);
  const sender: EmailSender = {
    async sendOne(msg) {
      sentOne.push(msg);
      return { ok: true, id: `one_${sentOne.length}` };
    },
    async sendBatch(msgs) {
      sentBatches.push(msgs);
      if (failBatch) {
        return { results: msgs.map(() => ({ ok: false, error: 'Resend 500' })) };
      }
      return { results: msgs.map((_, i) => ({ ok: true, id: `batch_${sentBatches.length}_${i}` })) };
    },
  };
  return {
    sender,
    sentOne,
    sentBatches,
    setFailBatch(next: boolean) {
      failBatch = next;
    },
  };
}

describe('contest alert detection and validation', () => {
  it('validates subscribe and preferences payloads strictly', () => {
    expect(
      validateAlertSubscribePayload({
        email: 'bot@spam.example',
        slug: '2027-02-20-torneo-prueba',
        triggers: ['roster'],
        consent: true,
        website: 'http://spam.example',
      }),
    ).toEqual({ ok: false, error: 'Honeypot triggered', honeypot: true });

    expect(
      validateAlertSubscribePayload({
        email: 'user@example.eus',
        slug: '2027-02-20-torneo-prueba',
        triggers: [],
        consent: true,
      }),
    ).toEqual({ ok: false, error: 'At least one alert trigger is required' });

    expect(
      validateAlertSubscribePayload({
        email: 'user@example.eus',
        slug: '../evil',
        triggers: ['roster'],
        consent: true,
      }),
    ).toEqual({ ok: false, error: 'Invalid tournament slug' });

    const valid = validateAlertSubscribePayload({
      email: ' Familia@Example.EUS ',
      slug: '2027-02-20-torneo-prueba',
      lang: 'es',
      triggers: ['roster', 'invalid', 'registration', 'roster'],
      consent: true,
    });
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.data.email).toBe('familia@example.eus');
      expect(valid.data.triggers).toEqual(['registration', 'roster']);
    }

    expect(validateAlertPreferencesPayload({ token: 'bad', triggers: ['roster'] })).toEqual({
      ok: false,
      error: 'Invalid token',
    });
  });

  it('detects registration, roster, and detail milestones accurately and stops on contest start', () => {
    const baseT = makeTournament();
    const baseline = buildTournamentSnapshot(baseT);

    // Next update: bases + roster published + details confirmed (before start)
    const updatedT = makeTournament({
      bases_url: 'https://example.com/bases.pdf',
      registration_info: 'Formulario en web del club',
      chess_results_url: 'https://s4.chess-results.com/tnr999999.aspx?lan=2',
      field_stats: {
        participants_count: 42,
        fide_federated_pct: 50,
        fide_elo_pct: 25,
        elo_avg: 1520,
        elo_min: 1410,
        elo_max: 1850,
        checked_at: '2027-01-20',
        birth_years: { '2016': 12, '2015': 10 },
      },
      age_data_complete: true,
      elo_rated: true,
      elo_detail: 'FIDE Rapid',
      time_start: '10:00',
      location: 'Gazteleku',
      live_url: 'https://www.chess.com/events/prueba',
    });
    const current = buildTournamentSnapshot(updatedT);

    // Subscribed to all 3 triggers on 2027-01-05, checked on 2027-01-15 (reg_open day!)
    const allEvents = detectContestAlertEvents({
      baseline,
      current,
      tournament: updatedT,
      triggers: ['registration', 'roster', 'details'],
      todayISO: '2027-01-15',
      watchCreatedDateISO: '2027-01-05',
    });
    expect(allEvents.map((e) => e.eventKey)).toEqual([
      'reg_open_reached:2027-01-15',
      'reg_info_published',
      'bases_published',
      'roster_published',
      'details_confirmed:age',
      'details_confirmed:elo',
      'schedule_or_venue_added:time',
      'schedule_or_venue_added:location',
      'live_url_published',
    ]);
    // Avoid double firing chess_results_linked when roster_published is already present
    expect(allEvents.some((e) => e.kind === 'chess_results_linked')).toBe(false);

    // Checkbox filtering: roster only
    const rosterOnly = detectContestAlertEvents({
      baseline,
      current,
      tournament: updatedT,
      triggers: ['roster'],
      todayISO: '2027-01-15',
      watchCreatedDateISO: '2027-01-05',
    });
    expect(rosterOnly.map((e) => e.eventKey)).toEqual(['roster_published']);

    // Closing soon window (2027-02-17 for 2027-02-18 deadline)
    const closingEvents = detectContestAlertEvents({
      baseline: current,
      current,
      tournament: updatedT,
      triggers: ['registration'],
      todayISO: '2027-02-17',
      watchCreatedDateISO: '2027-01-05',
    });
    expect(closingEvents.map((e) => e.eventKey)).toEqual(['reg_closing_soon:2027-02-18']);

    // Hard stop at start date (2027-02-20): zero events
    const atStart = detectContestAlertEvents({
      baseline,
      current,
      tournament: updatedT,
      triggers: ['registration', 'roster', 'details'],
      todayISO: '2027-02-20',
      watchCreatedDateISO: '2027-01-05',
    });
    expect(atStart).toEqual([]);
  });

  it('renders clear bilingual confirmation and batched update alert emails with canonical URLs', () => {
    const t = makeTournament({
      chess_results_url: 'https://s4.chess-results.com/tnr999999.aspx?lan=2',
      field_stats: {
        participants_count: 30,
        fide_federated_pct: 40,
        fide_elo_pct: 20,
        elo_avg: 1500,
        elo_min: 1400,
        elo_max: 1700,
        checked_at: '2027-01-20',
        birth_years: { '2016': 8 },
      },
      bases_url: 'https://example.com/bases.pdf',
    });

    const confirmMail = renderAlertConfirmationEmail({
      lang: 'eu',
      tournament: t,
      triggers: ['registration', 'roster'],
      confirmUrl: 'https://xake.app/api/contest-alerts/confirm?token=abc',
      siteUrl: 'https://xake.app',
    });
    expect(confirmMail.subject).toContain('Torneo de Prueba 2027');
    expect(confirmMail.html).toContain('Txapelketa hastean automatikoki etengo da');
    expect(confirmMail.html).toContain('ez da asteko buletinaren harpidetza');

    const alertMail = renderContestUpdateAlertEmail({
      lang: 'es',
      tournament: t,
      events: [
        { trigger: 'registration', kind: 'bases_published', eventKey: 'bases_published' },
        { trigger: 'roster', kind: 'roster_published', eventKey: 'roster_published' },
      ],
      manageToken: 'tok123',
      siteUrl: 'https://xake.app',
    });
    expect(alertMail.subject).toContain('Novedades en el torneo');
    expect(alertMail.html).toContain('Bases del torneo publicadas');
    expect(alertMail.html).toContain('30 inscritos');
    expect(alertMail.html).toContain('2016: 8');
    expect(alertMail.html).toContain('https://chess-results.com/tnr999999.aspx?lan=2');
    expect(alertMail.html).not.toContain('s4.chess-results.com');
    expect(alertMail.headers['List-Unsubscribe']).toBe(
      '<https://xake.app/api/contest-alerts/unsubscribe?token=tok123>',
    );
  });
});

describe('contest alerts API handlers and batch runner', () => {
  let handle: MockD1Handle | null = null;

  afterEach(() => {
    handle?.close();
    handle = null;
  });

  it('handles full opt-in, instant verified reuse, preferences, batched idempotent alerts, retry on failure, and auto-expire at start', async () => {
    const stub = createStubSender();
    handle = createMockD1();
    let clock = new Date('2027-01-05T10:00:00Z');
    let mutableTournaments: Tournament[] = [
      makeTournament({ slug: '2027-02-20-torneo-prueba', date_start: '2027-02-20', date_end: '2027-02-20' }),
      makeTournament({
        slug: '2027-03-01-segundo-torneo',
        title: 'Segundo Torneo 2027',
        date_start: '2027-03-01',
        date_end: '2027-03-01',
      }),
      makeTournament({
        slug: '2027-01-05-started-today',
        title: 'Started Today',
        date_start: '2027-01-05',
        date_end: '2027-01-05',
      }),
    ];

    const deps: NewsletterDeps = {
      db: handle.db,
      sender: stub.sender,
      get tournaments() {
        return mutableTournaments;
      },
      siteUrl: 'https://xake.app',
      adminSecret: 'secret-admin',
      maxDailySends: 50,
      now: () => clock,
    };

    // 1. Contest starting today rejects alert subscription
    const startedRes = await handleContestAlertsApi(
      new Request('https://xake.app/api/contest-alerts/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'ama@example.eus',
          slug: '2027-01-05-started-today',
          lang: 'eu',
          triggers: ['roster'],
          consent: true,
        }),
      }),
      deps,
    );
    expect(startedRes?.status).toBe(400);

    // 2. Real subscribe sends 1 confirmation email
    const subRes = await handleContestAlertsApi(
      new Request('https://xake.app/api/contest-alerts/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'Ama@Example.EUS',
          slug: '2027-02-20-torneo-prueba',
          lang: 'eu',
          triggers: ['registration', 'roster'],
          consent: true,
        }),
      }),
      deps,
    );
    expect(subRes?.status).toBe(200);
    expect(stub.sentOne).toHaveLength(1);
    const pendingWatch = await findWatchByEmailSlug(handle.db, 'ama@example.eus', '2027-02-20-torneo-prueba');
    expect(pendingWatch?.status).toBe('pending');
    expect(pendingWatch?.confirm_token).toBeTruthy();

    // 3. Confirm activates the watch and redirects with alert_token
    const confirmRes = await handleContestAlertsApi(
      new Request(
        `https://xake.app/api/contest-alerts/confirm?token=${encodeURIComponent(pendingWatch!.confirm_token!)}`,
      ),
      deps,
    );
    expect(confirmRes?.status).toBe(302);
    const loc = confirmRes?.headers.get('location') || '';
    expect(loc).toContain('/t/2027-02-20-torneo-prueba?alert_confirmed=1&alert_token=');
    const activeWatch = await findWatchByEmailSlug(handle.db, 'ama@example.eus', '2027-02-20-torneo-prueba');
    expect(activeWatch?.status).toBe('active');
    expect(activeWatch?.confirm_token).toBeNull();

    // 4. Re-subscribe without manageToken sends manage link email instead of resetting watch
    clock = new Date('2027-01-05T10:20:00Z');
    const dupActiveRes = await handleContestAlertsApi(
      new Request('https://xake.app/api/contest-alerts/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'ama@example.eus',
          slug: '2027-02-20-torneo-prueba',
          lang: 'es',
          triggers: ['details'],
          consent: true,
        }),
      }),
      deps,
    );
    expect(dupActiveRes?.status).toBe(200);
    expect(stub.sentOne).toHaveLength(2);
    expect(stub.sentOne[1].html).toContain('alert_token=');

    // 5. Subscribing to a second contest with verified manageToken for the same email activates instantly!
    const instantRes = await handleContestAlertsApi(
      new Request('https://xake.app/api/contest-alerts/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'ama@example.eus',
          slug: '2027-03-01-segundo-torneo',
          lang: 'es',
          triggers: ['roster', 'details'],
          consent: true,
          manageToken: activeWatch!.manage_token,
        }),
      }),
      deps,
    );
    expect(instantRes?.status).toBe(200);
    const instantJson = (await instantRes?.json()) as { instant?: boolean; manageToken?: string };
    expect(instantJson.instant).toBe(true);
    expect(stub.sentOne).toHaveLength(2); // no extra confirmation email!
    const secondWatch = await findWatchByEmailSlug(handle.db, 'ama@example.eus', '2027-03-01-segundo-torneo');
    expect(secondWatch?.status).toBe('active');

    // Mismatched email CANNOT hijack an existing manageToken to skip confirmation
    const hijackRes = await handleContestAlertsApi(
      new Request('https://xake.app/api/contest-alerts/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'other@example.eus',
          slug: '2027-03-01-segundo-torneo',
          lang: 'eu',
          triggers: ['roster'],
          consent: true,
          manageToken: activeWatch!.manage_token,
        }),
      }),
      deps,
    );
    const hijackJson = (await hijackRes?.json()) as { instant?: boolean };
    expect(hijackJson.instant).toBe(false);
    expect(stub.sentOne).toHaveLength(3);

    // Unsubscribe second watch cleanly
    const unsubSecond = await handleContestAlertsApi(
      new Request('https://xake.app/api/contest-alerts/unsubscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: secondWatch!.manage_token }),
      }),
      deps,
    );
    expect(unsubSecond?.status).toBe(200);
    expect(await findWatchByManageToken(handle.db, secondWatch!.manage_token)).toBeNull();

    // Remove pending 'other@example.eus' watch via unsubscribe or let it stay pending (never alerted)

    // 6. Update tournament data (bases + roster) and test dryRun -> batch send -> idempotency
    mutableTournaments = [
      makeTournament({
        slug: '2027-02-20-torneo-prueba',
        date_start: '2027-02-20',
        date_end: '2027-02-20',
        bases_url: 'https://example.com/bases.pdf',
        chess_results_url: 'https://chess-results.com/tnr999999.aspx?lan=2',
        field_stats: {
          participants_count: 25,
          fide_federated_pct: 40,
          fide_elo_pct: 20,
          elo_avg: null,
          elo_min: null,
          elo_max: null,
          checked_at: '2027-01-10',
        },
      }),
      mutableTournaments[1],
      mutableTournaments[2],
    ];
    clock = new Date('2027-01-10T09:00:00Z');

    const drySummary = await runContestAlertsBatch(deps, { dryRun: true });
    expect(drySummary.triggeredWatches).toBe(1);
    expect(drySummary.sent).toBe(1);
    expect(stub.sentBatches).toHaveLength(0);

    // Simulated Resend failure preserves baseline and retries cleanly on next run
    stub.setFailBatch(true);
    const failSummary = await runContestAlertsBatch(deps, { dryRun: false });
    expect(failSummary.failed).toBe(1);
    expect(failSummary.sent).toBe(0);

    stub.setFailBatch(false);
    const retrySummary = await runContestAlertsBatch(deps, { dryRun: false });
    expect(retrySummary.triggeredWatches).toBe(1);
    expect(retrySummary.sent).toBe(1);
    expect(retrySummary.failed).toBe(0);
    const mailed = stub.sentBatches.at(-1)?.[0];
    expect(mailed?.html).toContain('Txapelketako oinarriak argitaratu dira');
    expect(mailed?.html).toContain('Parte-hartzaileen zerrenda argitaratu da');

    // Re-run immediately sends 0 duplicate alerts
    const secondRun = await runContestAlertsBatch(deps, { dryRun: false });
    expect(secondRun.triggeredWatches).toBe(0);
    expect(secondRun.sent).toBe(0);

    // 7. Update preferences to include 'details', then publish live_url -> triggers new alert
    const prefPost = await handleContestAlertsApi(
      new Request('https://xake.app/api/contest-alerts/preferences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: activeWatch!.manage_token,
          lang: 'es',
          triggers: ['registration', 'roster', 'details'],
        }),
      }),
      deps,
    );
    expect(prefPost?.status).toBe(200);

    mutableTournaments[0] = makeTournament({
      ...mutableTournaments[0],
      live_url: 'https://www.chess.com/events/live',
    });
    const liveRun = await runContestAlertsBatch(deps, { dryRun: false });
    expect(liveRun.sent).toBe(1);
    expect(stub.sentBatches.at(-1)?.[0].html).toContain('retransmisión en directo');

    // 8. On contest start date (2027-02-20), batch auto-expires the watch and sends 0 alerts
    mutableTournaments[0] = makeTournament({
      ...mutableTournaments[0],
      registration_info: 'Late update after start',
    });
    clock = new Date('2027-02-20T08:00:00Z');
    const expiredRun = await runContestAlertsBatch(deps, { dryRun: false });
    expect(expiredRun.expired).toBeGreaterThanOrEqual(1);
    expect(expiredRun.sent).toBe(0);
    const expiredWatch = await findWatchByManageToken(handle.db, activeWatch!.manage_token);
    expect(expiredWatch?.status).toBe('expired');
  });

  it('allows instant contest watch activation when caller supplies an active newsletter manageToken', async () => {
    const stub = createStubSender();
    handle = createMockD1();
    const deps: NewsletterDeps = {
      db: handle.db,
      sender: stub.sender,
      tournaments: [makeTournament()],
      siteUrl: 'https://xake.app',
      now: () => new Date('2027-01-05T10:00:00Z'),
    };

    const sub = await upsertPendingSubscriber(handle.db, {
      email: 'sub@example.eus',
      lang: 'eu',
      role: 'family',
      filters: {
        originId: 'onati',
        maxKm: 60,
        birthYear: 2016,
        includeOpen: true,
        category: null,
        eloOnly: false,
        eloType: null,
        duration: 'all',
      },
      consentVersion: 'v1',
      confirmToken: 'a'.repeat(64),
      manageToken: 'b'.repeat(64),
      nowIso: '2027-01-01T10:00:00Z',
    });
    await activateSubscriber(handle.db, sub.id, '2027-01-01T10:05:00Z');

    const res = await handleContestAlertsApi(
      new Request('https://xake.app/api/contest-alerts/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'sub@example.eus',
          slug: '2027-02-20-torneo-prueba',
          lang: 'eu',
          triggers: ['roster'],
          consent: true,
          manageToken: 'b'.repeat(64),
        }),
      }),
      deps,
    );
    expect(res?.status).toBe(200);
    const json = (await res?.json()) as { instant?: boolean };
    expect(json.instant).toBe(true);
    expect(stub.sentOne).toHaveLength(0);
  });
});
