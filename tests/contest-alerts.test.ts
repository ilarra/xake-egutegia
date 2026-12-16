import { afterEach, describe, expect, it } from 'vitest';
import {
  buildTournamentSnapshot,
  classifyRegistrationStatus,
  detectContestAlertEvents,
  extractRegistrationLinks,
  parseTournamentSnapshot,
  upgradeLegacySnapshot,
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
  updateWatchBaseline,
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

  it('detects Bergara placeholder-to-open registration, form link additions, time changes, and venue confirmations without false positives', () => {
    const bergaraPlaceholder = makeTournament({
      slug: '2027-01-17-circuito-escolar-de-gipuzkoa-j2-bergara',
      title: 'Circuito Escolar de Gipuzkoa J2 – Bergara',
      date_start: '2027-01-17',
      date_end: '2027-01-17',
      reg_open: null,
      reg_deadline: null,
      time_start: '09:30',
      location: 'Bergara (sede exacta por confirmar)',
      registration_info: 'Inscripción a través de la Federación Gipuzkoana (fgajedrez.org) cuando abra el plazo.',
      registration_info_eu: 'Izen-ematea Gipuzkoako Xake Federazioan (fgajedrez.org), epea irekitzean.',
      bases_url: 'https://www.fgajedrez.org/bases.pdf',
      age_data_complete: true,
      elo_rated: false,
    });
    const baseSnap = buildTournamentSnapshot(bergaraPlaceholder);
    expect(baseSnap.regStatus).toBe('pending');
    expect(baseSnap.locationConfirmed).toBe(false);
    expect(baseSnap.timeStart).toBe('09:30');

    // Placeholder text added to an empty registration_info should NOT trigger reg_info_published
    const emptyBase = buildTournamentSnapshot(
      makeTournament({
        bases_url: bergaraPlaceholder.bases_url,
        registration_info: null,
        registration_info_eu: null,
        reg_open: null,
      }),
    );
    expect(
      detectContestAlertEvents({
        baseline: emptyBase,
        current: baseSnap,
        tournament: bergaraPlaceholder,
        triggers: ['registration'],
        todayISO: '2026-12-13',
        watchCreatedDateISO: '2026-12-13',
      }),
    ).toEqual([]);

    // Exact Bergara transition: registration opens with forms.gle link and time_start changes 09:30 -> 10:00
    const bergaraOpen = makeTournament({
      ...bergaraPlaceholder,
      time_start: '10:00',
      registration_info: 'Inscripción abierta mediante formulario online oficial (https://forms.gle/GGdP71c13JoVHfxz9).',
      registration_info_eu: 'Izen-ematea zabalik online formulario ofizialaren bidez (https://forms.gle/GGdP71c13JoVHfxz9).',
    });
    const openSnap = buildTournamentSnapshot(bergaraOpen);
    expect(openSnap.regStatus).toBe('open');
    expect(openSnap.regUrls).toEqual(['https://forms.gle/GGdP71c13JoVHfxz9']);
    expect(extractRegistrationLinks(bergaraOpen)).toEqual(['https://forms.gle/GGdP71c13JoVHfxz9']);

    const regEvents = detectContestAlertEvents({
      baseline: baseSnap,
      current: openSnap,
      tournament: bergaraOpen,
      triggers: ['registration'],
      todayISO: '2026-12-15',
      watchCreatedDateISO: '2026-12-13',
    });
    expect(regEvents.map((e) => e.eventKey)).toEqual(['reg_opened']);

    const openMailEu = renderContestUpdateAlertEmail({
      lang: 'eu',
      tournament: bergaraOpen,
      events: regEvents,
      manageToken: 'tok-bergara',
      siteUrl: 'https://xake.app',
    });
    expect(openMailEu.subject).toMatch(/^Izen-ematea zabalik:/);
    expect(openMailEu.html).toContain('https://forms.gle/GGdP71c13JoVHfxz9');

    const openMailEs = renderContestUpdateAlertEmail({
      lang: 'es',
      tournament: bergaraOpen,
      events: regEvents,
      manageToken: 'tok-bergara',
      siteUrl: 'https://xake.app',
    });
    expect(openMailEs.subject).toMatch(/^Inscripción abierta:/);

    const timeEvents = detectContestAlertEvents({
      baseline: baseSnap,
      current: openSnap,
      tournament: bergaraOpen,
      triggers: ['details'],
      todayISO: '2026-12-15',
      watchCreatedDateISO: '2026-12-13',
    });
    expect(timeEvents.map((e) => e.eventKey)).toEqual(['schedule_or_venue_added:time:10:00']);

    // Venue confirmation: placeholder location -> real venue triggers location event
    const bergaraVenue = makeTournament({
      ...bergaraOpen,
      location: 'Polideportivo Labegaraieta, Bergara',
    });
    const venueSnap = buildTournamentSnapshot(bergaraVenue);
    expect(venueSnap.locationConfirmed).toBe(true);
    const venueEvents = detectContestAlertEvents({
      baseline: openSnap,
      current: venueSnap,
      tournament: bergaraVenue,
      triggers: ['details'],
      todayISO: '2026-12-20',
      watchCreatedDateISO: '2026-12-13',
    });
    expect(venueEvents.map((e) => e.eventKey)).toEqual(['schedule_or_venue_added:location']);

    // Generic 'available' instructions adding a direct form link triggers reg_link_published
    const genericAvailable = makeTournament({
      reg_open: null,
      registration_info: 'Consultar inscripción en fnajedrez.com.',
      registration_info_eu: 'Kontsultatu izen-ematea fnajedrez.com webgunean.',
    });
    const genericSnap = buildTournamentSnapshot(genericAvailable);
    expect(classifyRegistrationStatus(genericAvailable)).toBe('available');

    const genericWithLink = makeTournament({
      ...genericAvailable,
      registration_info: 'Consultar inscripción en fnajedrez.com (https://forms.gle/abc123).',
      registration_info_eu: 'Kontsultatu izen-ematea fnajedrez.com webgunean (https://forms.gle/abc123).',
    });
    const linkEvents = detectContestAlertEvents({
      baseline: genericSnap,
      current: buildTournamentSnapshot(genericWithLink),
      tournament: genericWithLink,
      triggers: ['registration'],
      todayISO: '2026-12-16',
      watchCreatedDateISO: '2026-12-13',
    });
    expect(linkEvents.map((e) => e.eventKey)).toEqual(['reg_link_published:https://forms.gle/abc123']);

    // Minor wording tweak on an already-open tournament emits no alerts
    const openCopyEdit = makeTournament({
      ...bergaraOpen,
      registration_info: 'Inscripción abierta en el formulario oficial (https://forms.gle/GGdP71c13JoVHfxz9) antes del sábado.',
    });
    expect(
      detectContestAlertEvents({
        baseline: openSnap,
        current: buildTournamentSnapshot(openCopyEdit),
        tournament: openCopyEdit,
        triggers: ['registration', 'details'],
        todayISO: '2026-12-16',
        watchCreatedDateISO: '2026-12-13',
      }),
    ).toEqual([]);

    // Adding a direct registration_url on a previously generic tournament opens registration and emails the link
    const withDirectRegUrl = makeTournament({
      ...genericAvailable,
      registration_url: 'https://fnajedrez.com/inscripcion-torneo/?inscribirme=8855',
    });
    const urlSnap = buildTournamentSnapshot(withDirectRegUrl);
    expect(urlSnap.regStatus).toBe('open');
    expect(urlSnap.regUrls).toEqual(['https://fnajedrez.com/inscripcion-torneo/?inscribirme=8855']);
    const urlEvents = detectContestAlertEvents({
      baseline: genericSnap,
      current: urlSnap,
      tournament: withDirectRegUrl,
      triggers: ['registration'],
      todayISO: '2026-12-16',
      watchCreatedDateISO: '2026-12-13',
    });
    expect(urlEvents.map((e) => e.eventKey)).toEqual([
      'reg_link_published:https://fnajedrez.com/inscripcion-torneo/?inscribirme=8855',
    ]);
    const urlEmail = renderContestUpdateAlertEmail({
      lang: 'es',
      tournament: withDirectRegUrl,
      events: urlEvents,
      manageToken: 'tok-navidad',
      siteUrl: 'https://xake.app',
    });
    expect(urlEmail.html).toContain('https://fnajedrez.com/inscripcion-torneo/?inscribirme=8855');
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

  it('silently upgrades legacy v1 baselines without false alerts, then detects subsequent venue and time changes', async () => {
    const stub = createStubSender();
    handle = createMockD1();
    const bergaraNow = makeTournament({
      slug: '2027-01-17-circuito-escolar-de-gipuzkoa-j2-bergara',
      title: 'Circuito Escolar de Gipuzkoa J2 – Bergara',
      date_start: '2027-01-17',
      date_end: '2027-01-17',
      reg_open: null,
      reg_deadline: null,
      time_start: '10:00',
      location: 'Bergara (sede exacta por confirmar)',
      registration_info: 'Inscripción abierta mediante formulario online oficial (https://forms.gle/GGdP71c13JoVHfxz9).',
      registration_info_eu: 'Izen-ematea zabalik online formulario ofizialaren bidez (https://forms.gle/GGdP71c13JoVHfxz9).',
      bases_url: 'https://www.fgajedrez.org/bases.pdf',
      age_data_complete: true,
      elo_rated: false,
    });
    let mutableTournaments: Tournament[] = [bergaraNow];
    let clock = new Date('2026-12-15T19:00:00Z');

    const deps: NewsletterDeps = {
      db: handle.db,
      sender: stub.sender,
      get tournaments() {
        return mutableTournaments;
      },
      siteUrl: 'https://xake.app',
      now: () => clock,
    };

    // Seed an active watch with a legacy v1 baseline_json (exact production shape)
    const legacyBaseline = JSON.stringify({
      regOpen: null,
      regDeadline: null,
      hasRegInfo: true,
      hasBases: true,
      hasChessResults: false,
      participantsCount: 0,
      hasBirthYears: false,
      hasLiveUrl: false,
      ageDataComplete: true,
      eloConfirmed: true,
      hasTimeStart: true,
      hasLocation: true,
      hasFee: false,
    });
    const parsedLegacy = parseTournamentSnapshot(legacyBaseline);
    expect(parsedLegacy?.snapshotVersion).toBe(1);
    expect(parsedLegacy?.locationConfirmed).toBeUndefined();
    expect(upgradeLegacySnapshot(parsedLegacy!, buildTournamentSnapshot(bergaraNow))?.snapshotVersion).toBe(2);

    const sub = await upsertPendingSubscriber(handle.db, {
      email: 'watch@example.eus',
      lang: 'eu',
      role: 'family',
      filters: {
        originId: 'onati',
        maxKm: 45,
        birthYear: 2016,
        includeOpen: true,
        category: null,
        eloOnly: false,
        eloType: null,
        duration: 'all',
      },
      consentVersion: 'v1',
      confirmToken: 'c'.repeat(64),
      manageToken: 'd'.repeat(64),
      nowIso: '2026-12-10T10:00:00Z',
    });
    await activateSubscriber(handle.db, sub.id, '2026-12-10T10:05:00Z');

    const watchRes = await handleContestAlertsApi(
      new Request('https://xake.app/api/contest-alerts/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'watch@example.eus',
          slug: bergaraNow.slug,
          lang: 'eu',
          triggers: ['registration', 'roster', 'details'],
          consent: true,
          manageToken: 'd'.repeat(64),
        }),
      }),
      deps,
    );
    expect(watchRes?.status).toBe(200);
    const createdWatch = await findWatchByEmailSlug(handle.db, 'watch@example.eus', bergaraNow.slug);
    expect(createdWatch).toBeTruthy();

    // Overwrite watch baseline with the legacy v1 JSON
    await updateWatchBaseline(handle.db, createdWatch!.id, legacyBaseline, '2026-12-13T17:26:07.704Z');

    // Dry run must NOT migrate the DB
    const dryRes = await runContestAlertsBatch(deps, { dryRun: true });
    expect(dryRes.sent).toBe(0);
    const afterDry = await findWatchByManageToken(handle.db, createdWatch!.manage_token);
    expect(parseTournamentSnapshot(afterDry!.baseline_json)?.snapshotVersion).toBe(1);

    // Live run sends 0 false alerts and upgrades baseline_json in-place to v2
    const firstLive = await runContestAlertsBatch(deps, { dryRun: false });
    expect(firstLive.triggeredWatches).toBe(0);
    expect(firstLive.sent).toBe(0);
    const afterUpgrade = await findWatchByManageToken(handle.db, createdWatch!.manage_token);
    const upgradedSnap = parseTournamentSnapshot(afterUpgrade!.baseline_json);
    expect(upgradedSnap?.snapshotVersion).toBe(2);
    expect(upgradedSnap?.locationConfirmed).toBe(false);
    expect(upgradedSnap?.timeStart).toBe('10:00');
    expect(upgradedSnap?.regStatus).toBe('open');

    // Confirming venue later triggers schedule_or_venue_added:location
    mutableTournaments = [
      makeTournament({
        ...bergaraNow,
        location: 'Polideportivo Labegaraieta, Bergara',
      }),
    ];
    clock = new Date('2026-12-20T09:00:00Z');
    const venueRun = await runContestAlertsBatch(deps, { dryRun: false });
    expect(venueRun.triggeredWatches).toBe(1);
    expect(venueRun.sent).toBe(1);
  });
});
