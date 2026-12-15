import { getMadridTodayISO } from '../filter';
import {
  isAdminAuthorized,
  jsonResponse,
  PENDING_TTL_DAYS,
  readJsonBody,
  redirectResponse,
  withinCooldown,
  type NewsletterDeps,
} from '../newsletter/handlers';
import { findSubscriberByManageToken } from '../newsletter/store';
import type { EmailMessage } from '../newsletter/types';
import { addDaysISO, generateHexToken, maskEmail } from '../newsletter/validation';
import type { Lang, Tournament } from '../types';
import {
  buildTournamentSnapshot,
  detectContestAlertEvents,
  parseAlertTriggersJson,
  parseTournamentSnapshot,
  upgradeLegacySnapshot,
  validateAlertPreferencesPayload,
  validateAlertSubscribePayload,
} from './detect';
import {
  renderAlertConfirmationEmail,
  renderAlertManageLinkEmail,
  renderContestUpdateAlertEmail,
} from './emails';
import {
  activateWatch,
  claimWatchAlertSends,
  deleteWatchByManageToken,
  expireWatch,
  finalizeWatchAlertSends,
  findWatchByConfirmToken,
  findWatchByEmailSlug,
  findWatchByManageToken,
  listBlockedEventKeysForWatch,
  listWatchesByStatuses,
  purgeExpiredPendingWatches,
  touchWatchConfirmSentAt,
  updateWatchBaseline,
  updateWatchPreferences,
  upsertActiveWatch,
  upsertPendingWatch,
} from './store';
import type {
  ContestAlertEvent,
  ContestAlertSendStatus,
  ContestAlertsRunSummary,
  ContestWatchRow,
} from './types';

function findTournamentBySlug(tournaments: Tournament[], slug: string): Tournament | null {
  return tournaments.find((t) => t.slug === slug) ?? null;
}

async function hasVerifiedEmailToken(
  deps: NewsletterDeps,
  manageToken: string | null,
  email: string,
): Promise<boolean> {
  if (!manageToken) return false;
  const watchMatch = await findWatchByManageToken(deps.db, manageToken);
  if (watchMatch && watchMatch.status === 'active' && watchMatch.email === email) {
    return true;
  }
  const subMatch = await findSubscriberByManageToken(deps.db, manageToken);
  if (subMatch && subMatch.status === 'active' && subMatch.email === email) {
    return true;
  }
  return false;
}

async function handleContestAlertSubscribe(request: Request, deps: NewsletterDeps): Promise<Response> {
  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Method Not Allowed' }, 405);
  }
  const raw = await readJsonBody(request);
  const parsed = validateAlertSubscribePayload(raw);
  if (!parsed.ok) {
    if (parsed.honeypot) {
      return jsonResponse({ ok: true }, 200);
    }
    return jsonResponse({ error: parsed.error }, 400);
  }

  const nowDate = deps.now ? deps.now() : new Date();
  const nowIso = nowDate.toISOString();
  const todayISO = getMadridTodayISO(nowDate);
  const siteUrl = deps.siteUrl.replace(/\/$/, '');
  const { email, slug, lang, triggers, consentVersion, manageToken: suppliedManageToken } = parsed.data;

  const tournament = findTournamentBySlug(deps.tournaments, slug);
  if (!tournament) {
    return jsonResponse({ error: 'Tournament not found' }, 404);
  }
  if (tournament.date_start <= todayISO) {
    return jsonResponse({ error: 'Alerts are only available before the tournament starts' }, 400);
  }

  const baselineJson = JSON.stringify(buildTournamentSnapshot(tournament));
  const existing = await findWatchByEmailSlug(deps.db, email, slug);

  // If the caller holds a verified manage token belonging to this exact email, activate/update immediately.
  const canInstantActivate = await hasVerifiedEmailToken(deps, suppliedManageToken, email);
  if (canInstantActivate) {
    const manageToken = existing?.manage_token || generateHexToken(32);
    const activeRow = await upsertActiveWatch(deps.db, {
      email,
      slug,
      lang,
      triggers,
      baselineJson: existing?.status === 'active' ? existing.baseline_json : baselineJson,
      consentVersion,
      manageToken,
      nowIso,
    });
    return jsonResponse(
      {
        ok: true,
        instant: true,
        manageToken: activeRow.manage_token,
        maskedEmail: maskEmail(activeRow.email),
        lang: activeRow.lang,
        triggers: parseAlertTriggersJson(activeRow.triggers_json),
      },
      200,
    );
  }

  if (existing && existing.status === 'active') {
    if (!withinCooldown(existing.last_confirm_sent_at, nowDate)) {
      const manageUrl = `${siteUrl}/t/${encodeURIComponent(slug)}?alert_token=${encodeURIComponent(existing.manage_token)}#detail-alerts`;
      const unsubscribeUrl = `${siteUrl}/api/contest-alerts/unsubscribe?token=${encodeURIComponent(existing.manage_token)}`;
      const mail = renderAlertManageLinkEmail({
        lang: existing.lang,
        tournament,
        manageUrl,
        unsubscribeUrl,
        siteUrl,
      });
      const sent = await deps.sender.sendOne({ to: existing.email, ...mail });
      if (sent.ok) {
        await touchWatchConfirmSentAt(deps.db, existing.id, nowIso);
      }
    }
    return jsonResponse({ ok: true, instant: false }, 200);
  }

  const inCooldown = withinCooldown(existing?.last_confirm_sent_at ?? null, nowDate);
  const confirmToken =
    existing?.status === 'pending' && inCooldown && existing.confirm_token
      ? existing.confirm_token
      : generateHexToken(32);
  const manageToken = existing?.manage_token || generateHexToken(32);

  const row = await upsertPendingWatch(deps.db, {
    email,
    slug,
    lang,
    triggers,
    baselineJson,
    consentVersion,
    confirmToken,
    manageToken,
    nowIso,
  });

  if (!inCooldown) {
    const confirmUrl = `${siteUrl}/api/contest-alerts/confirm?token=${encodeURIComponent(confirmToken)}`;
    const mail = renderAlertConfirmationEmail({
      lang,
      tournament,
      triggers,
      confirmUrl,
      siteUrl,
    });
    const sent = await deps.sender.sendOne({ to: row.email, ...mail });
    if (sent.ok) {
      await touchWatchConfirmSentAt(deps.db, row.id, nowIso);
    } else {
      return jsonResponse({ error: 'Unable to send confirmation email right now' }, 502);
    }
  }

  return jsonResponse({ ok: true, instant: false }, 200);
}

async function handleContestAlertConfirm(request: Request, deps: NewsletterDeps): Promise<Response> {
  if (request.method !== 'GET') {
    return jsonResponse({ error: 'Method Not Allowed' }, 405);
  }
  const url = new URL(request.url);
  const siteUrl = deps.siteUrl.replace(/\/$/, '');
  const token = (url.searchParams.get('token') || '').trim();
  if (!token) {
    return redirectResponse(`${siteUrl}/?alert_error=invalid_token`);
  }

  const watch = await findWatchByConfirmToken(deps.db, token);
  if (!watch) {
    return redirectResponse(`${siteUrl}/?alert_error=invalid_token`);
  }

  const nowDate = deps.now ? deps.now() : new Date();
  const nowIso = nowDate.toISOString();
  const todayISO = getMadridTodayISO(nowDate);
  const langSuffix = watch.lang === 'es' ? '&lang=es' : '';
  const tournament = findTournamentBySlug(deps.tournaments, watch.slug);

  if (!tournament || tournament.date_start <= todayISO) {
    await expireWatch(deps.db, watch.id, nowIso);
    return redirectResponse(
      `${siteUrl}/t/${encodeURIComponent(watch.slug)}?alert_expired=1${langSuffix}#detail-alerts`,
    );
  }

  await activateWatch(deps.db, watch.id, nowIso);
  return redirectResponse(
    `${siteUrl}/t/${encodeURIComponent(watch.slug)}?alert_confirmed=1&alert_token=${encodeURIComponent(watch.manage_token)}${langSuffix}#detail-alerts`,
  );
}

async function handleContestAlertPreferences(request: Request, deps: NewsletterDeps): Promise<Response> {
  if (request.method === 'GET') {
    const url = new URL(request.url);
    const token = (url.searchParams.get('token') || '').trim();
    if (!token) return jsonResponse({ error: 'Missing token' }, 400);

    const watch = await findWatchByManageToken(deps.db, token);
    if (!watch || watch.status === 'expired') {
      return jsonResponse({ error: 'Alert subscription not found' }, 404);
    }

    const nowDate = deps.now ? deps.now() : new Date();
    const todayISO = getMadridTodayISO(nowDate);
    const tournament = findTournamentBySlug(deps.tournaments, watch.slug);
    if (!tournament || tournament.date_start <= todayISO) {
      await expireWatch(deps.db, watch.id, nowDate.toISOString());
      return jsonResponse({ error: 'Tournament already started' }, 404);
    }

    return jsonResponse({
      maskedEmail: maskEmail(watch.email),
      slug: watch.slug,
      status: watch.status,
      lang: watch.lang,
      triggers: parseAlertTriggersJson(watch.triggers_json),
    });
  }

  if (request.method === 'POST') {
    const raw = await readJsonBody(request);
    const parsed = validateAlertPreferencesPayload(raw);
    if (!parsed.ok) {
      return jsonResponse({ error: parsed.error }, 400);
    }

    const existing = await findWatchByManageToken(deps.db, parsed.data.token);
    if (!existing || existing.status === 'expired') {
      return jsonResponse({ error: 'Alert subscription not found' }, 404);
    }

    const nowDate = deps.now ? deps.now() : new Date();
    const nowIso = nowDate.toISOString();
    const todayISO = getMadridTodayISO(nowDate);
    const tournament = findTournamentBySlug(deps.tournaments, existing.slug);
    if (!tournament || tournament.date_start <= todayISO) {
      await expireWatch(deps.db, existing.id, nowIso);
      return jsonResponse({ error: 'Tournament already started' }, 400);
    }

    const updated = await updateWatchPreferences(
      deps.db,
      parsed.data.token,
      {
        lang: parsed.data.lang,
        triggers: parsed.data.triggers,
      },
      nowIso,
    );
    if (!updated) {
      return jsonResponse({ error: 'Alert subscription not found' }, 404);
    }

    return jsonResponse({
      ok: true,
      maskedEmail: maskEmail(updated.email),
      slug: updated.slug,
      status: updated.status,
      lang: updated.lang,
      triggers: parseAlertTriggersJson(updated.triggers_json),
    });
  }

  return jsonResponse({ error: 'Method Not Allowed' }, 405);
}

async function handleContestAlertUnsubscribe(request: Request, deps: NewsletterDeps): Promise<Response> {
  const url = new URL(request.url);
  const siteUrl = deps.siteUrl.replace(/\/$/, '');
  let token = (url.searchParams.get('token') || '').trim();

  if (request.method === 'GET') {
    const deleted = token ? await deleteWatchByManageToken(deps.db, token) : null;
    if (deleted) {
      const langSuffix = deleted.lang === 'es' ? '&lang=es' : '';
      return redirectResponse(
        `${siteUrl}/t/${encodeURIComponent(deleted.slug)}?alert_unsubscribed=1${langSuffix}#detail-alerts`,
      );
    }
    return redirectResponse(`${siteUrl}/?alert_unsubscribed=1`);
  }

  if (request.method === 'POST') {
    if (!token) {
      const ct = (request.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('application/json')) {
        const raw = (await readJsonBody(request)) as Record<string, unknown> | null;
        if (raw && typeof raw.token === 'string') {
          token = raw.token.trim();
        }
      }
    }
    if (!token) return jsonResponse({ error: 'Missing token' }, 400);
    await deleteWatchByManageToken(deps.db, token);
    return jsonResponse({ ok: true }, 200);
  }

  return jsonResponse({ error: 'Method Not Allowed' }, 405);
}

async function handleAdminRunContestAlerts(request: Request, deps: NewsletterDeps): Promise<Response> {
  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Method Not Allowed' }, 405);
  }
  if (!isAdminAuthorized(request, deps.adminSecret)) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }
  const raw = (await readJsonBody(request)) as Record<string, unknown> | null;
  const dryRun = raw?.dryRun === true;
  const summary = await runContestAlertsBatch(deps, { dryRun });
  return jsonResponse(summary, 200);
}

export async function handleContestAlertsApi(
  request: Request,
  deps: NewsletterDeps,
): Promise<Response | null> {
  const url = new URL(request.url);
  switch (url.pathname) {
    case '/api/contest-alerts/subscribe':
      return handleContestAlertSubscribe(request, deps);
    case '/api/contest-alerts/confirm':
      return handleContestAlertConfirm(request, deps);
    case '/api/contest-alerts/preferences':
      return handleContestAlertPreferences(request, deps);
    case '/api/contest-alerts/unsubscribe':
      return handleContestAlertUnsubscribe(request, deps);
    case '/api/admin/run-contest-alerts':
      return handleAdminRunContestAlerts(request, deps);
    default:
      return null;
  }
}

export async function runContestAlertsBatch(
  deps: NewsletterDeps,
  options?: { dryRun?: boolean; now?: Date },
): Promise<ContestAlertsRunSummary> {
  const dryRun = options?.dryRun === true;
  const nowDate = options?.now || (deps.now ? deps.now() : new Date());
  const nowIso = nowDate.toISOString();
  const todayISO = getMadridTodayISO(nowDate);
  const maxToSend = Math.max(1, deps.maxDailySends ?? 90);
  const pageSize = 100;

  const cutoffIso = `${addDaysISO(todayISO, -PENDING_TTL_DAYS)}T00:00:00.000Z`;
  const purgedPending = dryRun ? 0 : await purgeExpiredPendingWatches(deps.db, cutoffIso);

  const tournamentBySlug = new Map<string, Tournament>();
  for (const t of deps.tournaments) {
    tournamentBySlug.set(t.slug, t);
  }

  let expired = 0;
  let checked = 0;
  let triggeredWatches = 0;
  let sent = 0;
  let failed = 0;

  const toSend: Array<{
    watch: ContestWatchRow;
    events: ContestAlertEvent[];
    nextBaselineJson: string;
    message: EmailMessage;
  }> = [];

  let afterId = 0;
  while (true) {
    const page = await listWatchesByStatuses(deps.db, ['pending', 'active'], pageSize, afterId);
    if (page.length === 0) break;

    for (const watch of page) {
      afterId = watch.id;
      const tournament = tournamentBySlug.get(watch.slug);

      if (!tournament || tournament.date_start <= todayISO) {
        if (!dryRun) {
          await expireWatch(deps.db, watch.id, nowIso);
        }
        expired += 1;
        continue;
      }

      if (watch.status !== 'active') {
        continue;
      }

      checked += 1;
      if (toSend.length >= maxToSend) {
        continue;
      }

      const current = buildTournamentSnapshot(tournament);
      const baseline = parseTournamentSnapshot(watch.baseline_json) ?? current;
      const triggers = parseAlertTriggersJson(watch.triggers_json);
      const watchCreatedDateISO = watch.created_at.slice(0, 10);

      const rawEvents = detectContestAlertEvents({
        baseline,
        current,
        tournament,
        triggers,
        todayISO,
        watchCreatedDateISO,
      });
      if (rawEvents.length === 0) {
        if (!dryRun) {
          const upgraded = upgradeLegacySnapshot(baseline, current);
          if (upgraded) {
            await updateWatchBaseline(deps.db, watch.id, JSON.stringify(upgraded), nowIso);
          }
        }
        continue;
      }

      const blockedKeys = await listBlockedEventKeysForWatch(deps.db, watch.id);
      const pendingEvents = rawEvents.filter((ev) => !blockedKeys.has(ev.eventKey));
      if (pendingEvents.length === 0) {
        if (!dryRun) {
          const upgraded = upgradeLegacySnapshot(baseline, current);
          if (upgraded) {
            await updateWatchBaseline(deps.db, watch.id, JSON.stringify(upgraded), nowIso);
          }
        }
        continue;
      }

      let activeEvents = pendingEvents;
      if (!dryRun) {
        const claimed = await claimWatchAlertSends(
          deps.db,
          watch.id,
          pendingEvents.map((ev) => ev.eventKey),
          nowIso,
        );
        const claimedSet = new Set(claimed);
        activeEvents = pendingEvents.filter((ev) => claimedSet.has(ev.eventKey));
        if (activeEvents.length === 0) {
          continue;
        }
      }

      const lang: Lang = watch.lang === 'es' ? 'es' : 'eu';
      const rendered = renderContestUpdateAlertEmail({
        lang,
        tournament,
        events: activeEvents,
        manageToken: watch.manage_token,
        siteUrl: deps.siteUrl,
      });

      triggeredWatches += 1;
      toSend.push({
        watch,
        events: activeEvents,
        nextBaselineJson: JSON.stringify(current),
        message: {
          to: watch.email,
          subject: rendered.subject,
          html: rendered.html,
          text: rendered.text,
          headers: rendered.headers,
        },
      });
    }

    if (page.length < pageSize) break;
  }

  if (toSend.length > 0) {
    if (dryRun) {
      sent = toSend.length;
    } else {
      const CHUNK_SIZE = 100;
      for (let offset = 0; offset < toSend.length; offset += CHUNK_SIZE) {
        const chunk = toSend.slice(offset, offset + CHUNK_SIZE);
        const digestTag = chunk.map((item) => item.watch.id).join('-').slice(0, 48);
        const idempotencyKey = `contest-alerts-${todayISO}-${digestTag}-${chunk.length}`;
        const batchRes = await deps.sender.sendBatch(
          chunk.map((item) => item.message),
          idempotencyKey,
        );
        const finalizeRecords: Array<{
          watchId: number;
          eventKey: string;
          providerMessageId: string | null;
          status: ContestAlertSendStatus;
          error: string | null;
          sentAt: string;
        }> = [];

        for (let i = 0; i < chunk.length; i += 1) {
          const item = chunk[i];
          const res = batchRes.results[i] || { ok: false, error: 'Missing batch result' };
          if (res.ok) {
            sent += 1;
            for (const ev of item.events) {
              finalizeRecords.push({
                watchId: item.watch.id,
                eventKey: ev.eventKey,
                providerMessageId: res.id || null,
                status: 'sent',
                error: null,
                sentAt: nowIso,
              });
            }
            await updateWatchBaseline(deps.db, item.watch.id, item.nextBaselineJson, nowIso);
          } else {
            failed += 1;
            for (const ev of item.events) {
              finalizeRecords.push({
                watchId: item.watch.id,
                eventKey: ev.eventKey,
                providerMessageId: null,
                status: 'failed',
                error: res.error || 'Unknown error',
                sentAt: nowIso,
              });
            }
          }
        }
        await finalizeWatchAlertSends(deps.db, finalizeRecords);
      }
    }
  }

  return {
    todayISO,
    purgedPending,
    expired,
    checked,
    triggeredWatches,
    sent,
    failed,
    dryRun,
  };
}
