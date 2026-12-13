import { getMadridTodayISO, parseFilterSearchParams } from '../filter';
import type { Lang, Tournament } from '../types';
import type { WeatherMap } from '../weather';
import {
  renderConfirmationEmail,
  renderDigestEmail,
  renderManageLinkEmail,
  selectDigestTournaments,
} from './digest';
import { selectSponsorForSubscriber } from './sponsors';
import {
  activateSubscriber,
  claimDigestSend,
  deleteSubscriberByManageToken,
  findSubscriberByConfirmToken,
  findSubscriberByEmail,
  findSubscriberByManageToken,
  listActiveSponsors,
  listUnsentSubscribersForWeek,
  purgeExpiredPending,
  recordDigestSendsBatch,
  touchConfirmSentAt,
  updateSubscriberPreferences,
  upsertPendingSubscriber,
} from './store';
import type { D1LikeDatabase, EmailMessage, EmailSender, SavedFilters, SendDay, SubscriberRow } from './types';
import {
  addDaysISO,
  generateHexToken,
  getIsoWeekKey,
  getIsoWeekStartISO,
  getIsoWeekday,
  maskEmail,
  normalizeEmail,
  normalizeLang,
  normalizeSendDay,
  validatePreferencesPayload,
  validateSavedFilters,
  validateSubscribePayload,
} from './validation';

export const CONFIRM_COOLDOWN_MS = 10 * 60 * 1000;
export const PENDING_TTL_DAYS = 30;

export interface NewsletterDeps {
  db: D1LikeDatabase;
  sender: EmailSender;
  tournaments: Tournament[];
  siteUrl: string;
  adminSecret?: string;
  maxDailySends?: number;
  now?: () => Date;
  getWeather?: (tournaments: Tournament[], todayISO: string) => Promise<WeatherMap>;
}

export interface DigestRunSummary {
  weekKey: string;
  todayISO: string;
  sendDay: SendDay;
  purgedPending: number;
  processed: number;
  sent: number;
  skippedEmpty: number;
  failed: number;
  dryRun: boolean;
}

export const API_HEADERS: Record<string, string> = {
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex, nofollow',
};

export function jsonResponse(body: unknown, status: number = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...API_HEADERS,
    },
  });
}

export function redirectResponse(location: string, status: number = 302): Response {
  return new Response(null, {
    status,
    headers: {
      Location: location,
      ...API_HEADERS,
    },
  });
}

export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function isAdminAuthorized(request: Request, adminSecret?: string): boolean {
  if (!adminSecret) return false;
  const auth = request.headers.get('authorization') || '';
  if (!auth.startsWith('Bearer ')) return false;
  return safeEqual(auth.slice(7).trim(), adminSecret);
}

export function withinCooldown(lastSentIso: string | null, nowDate: Date): boolean {
  if (!lastSentIso) return false;
  const ts = Date.parse(lastSentIso);
  if (Number.isNaN(ts)) return false;
  return nowDate.getTime() - ts < CONFIRM_COOLDOWN_MS;
}

function parseStoredFilters(rawJson: string): SavedFilters {
  try {
    return validateSavedFilters(JSON.parse(rawJson));
  } catch {
    return validateSavedFilters({});
  }
}

export async function readJsonBody(request: Request): Promise<unknown | null> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

async function handleSubscribe(request: Request, deps: NewsletterDeps): Promise<Response> {
  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Method Not Allowed' }, 405);
  }
  const raw = await readJsonBody(request);
  const parsed = validateSubscribePayload(raw);
  if (!parsed.ok) {
    if (parsed.honeypot) {
      return jsonResponse({ ok: true }, 200);
    }
    return jsonResponse({ error: parsed.error }, 400);
  }

  const nowDate = deps.now ? deps.now() : new Date();
  const nowIso = nowDate.toISOString();
  const siteUrl = deps.siteUrl.replace(/\/$/, '');
  const { email, lang, role, sendDay, filters, consentVersion } = parsed.data;

  const existing = await findSubscriberByEmail(deps.db, email);

  if (existing && existing.status === 'active') {
    if (!withinCooldown(existing.last_confirm_sent_at, nowDate)) {
      const manageUrl = `${siteUrl}/newsletter?token=${encodeURIComponent(existing.manage_token)}`;
      const mail = renderManageLinkEmail({ lang: existing.lang, manageUrl, siteUrl });
      const sent = await deps.sender.sendOne({ to: existing.email, ...mail });
      if (sent.ok) {
        await touchConfirmSentAt(deps.db, existing.id, nowIso);
      }
    }
    return jsonResponse({ ok: true }, 200);
  }

  if (existing && existing.status === 'bounced') {
    return jsonResponse({ ok: true }, 200);
  }

  const inCooldown = withinCooldown(existing?.last_confirm_sent_at ?? null, nowDate);
  const confirmToken =
    existing?.status === 'pending' && inCooldown && existing.confirm_token
      ? existing.confirm_token
      : generateHexToken(32);
  const manageToken = existing?.manage_token || generateHexToken(32);
  const row = await upsertPendingSubscriber(deps.db, {
    email,
    lang,
    role,
    sendDay,
    filters,
    consentVersion,
    confirmToken,
    manageToken,
    nowIso,
  });

  if (!inCooldown) {
    const confirmUrl = `${siteUrl}/api/confirm?token=${encodeURIComponent(confirmToken)}`;
    const mail = renderConfirmationEmail({ lang, confirmUrl, filters, sendDay, siteUrl });
    const sent = await deps.sender.sendOne({ to: row.email, ...mail });
    if (sent.ok) {
      await touchConfirmSentAt(deps.db, row.id, nowIso);
    } else {
      return jsonResponse({ error: 'Unable to send confirmation email right now' }, 502);
    }
  }

  return jsonResponse({ ok: true }, 200);
}

async function handleConfirm(request: Request, deps: NewsletterDeps): Promise<Response> {
  if (request.method !== 'GET') {
    return jsonResponse({ error: 'Method Not Allowed' }, 405);
  }
  const url = new URL(request.url);
  const siteUrl = deps.siteUrl.replace(/\/$/, '');
  const token = (url.searchParams.get('token') || '').trim();
  if (!token) {
    return redirectResponse(`${siteUrl}/newsletter?error=invalid_token`);
  }

  const row = await findSubscriberByConfirmToken(deps.db, token);
  if (!row) {
    return redirectResponse(`${siteUrl}/newsletter?error=invalid_token`);
  }

  const nowIso = (deps.now ? deps.now() : new Date()).toISOString();
  await activateSubscriber(deps.db, row.id, nowIso);
  const day = normalizeSendDay(row.send_day);
  const langSuffix = row.lang === 'es' ? '&lang=es' : '';
  return redirectResponse(`${siteUrl}/newsletter?confirmed=1&day=${day}${langSuffix}`);
}

async function handlePreferences(request: Request, deps: NewsletterDeps): Promise<Response> {
  if (request.method === 'GET') {
    const url = new URL(request.url);
    const token = (url.searchParams.get('token') || '').trim();
    if (!token) return jsonResponse({ error: 'Missing token' }, 400);
    const row = await findSubscriberByManageToken(deps.db, token);
    if (!row) return jsonResponse({ error: 'Subscriber not found' }, 404);
    return jsonResponse({
      maskedEmail: maskEmail(row.email),
      status: row.status,
      lang: row.lang,
      role: row.role,
      sendDay: normalizeSendDay(row.send_day),
      filters: parseStoredFilters(row.filters_json),
    });
  }

  if (request.method === 'POST') {
    const raw = await readJsonBody(request);
    const parsed = validatePreferencesPayload(raw);
    if (!parsed.ok) {
      return jsonResponse({ error: parsed.error }, 400);
    }
    const nowIso = (deps.now ? deps.now() : new Date()).toISOString();
    const updated = await updateSubscriberPreferences(
      deps.db,
      parsed.data.token,
      {
        lang: parsed.data.lang,
        role: parsed.data.role,
        sendDay: parsed.data.sendDay,
        filters: parsed.data.filters,
      },
      nowIso,
    );
    if (!updated) return jsonResponse({ error: 'Subscriber not found' }, 404);
    return jsonResponse({
      ok: true,
      maskedEmail: maskEmail(updated.email),
      lang: updated.lang,
      role: updated.role,
      sendDay: normalizeSendDay(updated.send_day),
      filters: parseStoredFilters(updated.filters_json),
    });
  }

  return jsonResponse({ error: 'Method Not Allowed' }, 405);
}

async function handleUnsubscribe(request: Request, deps: NewsletterDeps): Promise<Response> {
  const url = new URL(request.url);
  const siteUrl = deps.siteUrl.replace(/\/$/, '');
  let token = (url.searchParams.get('token') || '').trim();

  if (request.method === 'GET') {
    if (token) {
      await deleteSubscriberByManageToken(deps.db, token);
    }
    return redirectResponse(`${siteUrl}/newsletter?unsubscribed=1`);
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
    await deleteSubscriberByManageToken(deps.db, token);
    return jsonResponse({ ok: true }, 200);
  }

  return jsonResponse({ error: 'Method Not Allowed' }, 405);
}

async function handleAdminDigestPreview(request: Request, deps: NewsletterDeps): Promise<Response> {
  if (request.method !== 'GET') return jsonResponse({ error: 'Method Not Allowed' }, 405);
  if (!isAdminAuthorized(request, deps.adminSecret)) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }
  const url = new URL(request.url);
  const lang: Lang = normalizeLang(url.searchParams.get('lang'));
  const parsedState = parseFilterSearchParams(url.searchParams);
  const filters = validateSavedFilters({
    originId: parsedState.originId,
    customLat: parsedState.customLat,
    customLng: parsedState.customLng,
    maxKm: parsedState.maxKm,
    birthYear: parsedState.birthYear,
    includeOpen: parsedState.includeOpen,
    category: parsedState.category,
    eloOnly: parsedState.eloOnly,
    eloType: parsedState.eloType,
    duration: parsedState.duration,
  });
  const nowDate = deps.now ? deps.now() : new Date();
  const todayISO = getMadridTodayISO(nowDate);
  const { matched, closingSoon, newSlugs } = selectDigestTournaments(deps.tournaments, filters, todayISO);
  const sponsors = await listActiveSponsors(deps.db, todayISO);
  const sponsor = selectSponsorForSubscriber(sponsors, matched, filters, null, todayISO);
  const weatherBySlug = deps.getWeather
    ? await deps.getWeather(deps.tournaments, todayISO).catch(() => ({}))
    : {};
  const rendered = renderDigestEmail({
    subscriber: { lang, manage_token: 'preview-token', role: null },
    filters,
    matched,
    closingSoon,
    newSlugs,
    sponsor,
    weatherBySlug,
    todayISO,
    siteUrl: deps.siteUrl,
  });
  return new Response(rendered.html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      ...API_HEADERS,
    },
  });
}

async function handleAdminSendTest(request: Request, deps: NewsletterDeps): Promise<Response> {
  if (request.method !== 'POST') return jsonResponse({ error: 'Method Not Allowed' }, 405);
  if (!isAdminAuthorized(request, deps.adminSecret)) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }
  const raw = (await readJsonBody(request)) as Record<string, unknown> | null;
  const to = normalizeEmail(raw?.to);
  if (!to) return jsonResponse({ error: 'Invalid recipient email' }, 400);

  const lang = normalizeLang(raw?.lang);
  const filters = validateSavedFilters(raw?.filters);
  const nowDate = deps.now ? deps.now() : new Date();
  const todayISO = getMadridTodayISO(nowDate);
  const { matched, closingSoon, newSlugs } = selectDigestTournaments(deps.tournaments, filters, todayISO);
  const sponsors = await listActiveSponsors(deps.db, todayISO);
  const sponsor = selectSponsorForSubscriber(sponsors, matched, filters, null, todayISO);
  const weatherBySlug = deps.getWeather
    ? await deps.getWeather(deps.tournaments, todayISO).catch(() => ({}))
    : {};
  const rendered = renderDigestEmail({
    subscriber: { lang, manage_token: 'test-token', role: null },
    filters,
    matched,
    closingSoon,
    newSlugs,
    sponsor,
    weatherBySlug,
    todayISO,
    siteUrl: deps.siteUrl,
  });
  const result = await deps.sender.sendOne({ to, ...rendered });
  return jsonResponse({ ok: result.ok, id: result.id, error: result.error, matchedCount: matched.length }, result.ok ? 200 : 502);
}

async function handleAdminRunDigest(request: Request, deps: NewsletterDeps): Promise<Response> {
  if (request.method !== 'POST') return jsonResponse({ error: 'Method Not Allowed' }, 405);
  if (!isAdminAuthorized(request, deps.adminSecret)) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }
  const raw = (await readJsonBody(request)) as Record<string, unknown> | null;
  const dryRun = raw?.dryRun === true;
  const sendDay = raw?.sendDay !== undefined && raw?.sendDay !== null ? normalizeSendDay(raw.sendDay) : undefined;
  const summary = await runWeeklyDigestBatch(deps, { dryRun, sendDay });
  return jsonResponse(summary, 200);
}

export async function handleNewsletterApi(
  request: Request,
  deps: NewsletterDeps,
): Promise<Response | null> {
  const url = new URL(request.url);
  switch (url.pathname) {
    case '/api/subscribe':
      return handleSubscribe(request, deps);
    case '/api/confirm':
      return handleConfirm(request, deps);
    case '/api/preferences':
      return handlePreferences(request, deps);
    case '/api/unsubscribe':
      return handleUnsubscribe(request, deps);
    case '/api/admin/digest-preview':
      return handleAdminDigestPreview(request, deps);
    case '/api/admin/send-test':
      return handleAdminSendTest(request, deps);
    case '/api/admin/run-digest':
      return handleAdminRunDigest(request, deps);
    default:
      return null;
  }
}

export async function runWeeklyDigestBatch(
  deps: NewsletterDeps,
  options?: { dryRun?: boolean; now?: Date; sendDay?: SendDay },
): Promise<DigestRunSummary> {
  const dryRun = options?.dryRun === true;
  const nowDate = options?.now || (deps.now ? deps.now() : new Date());
  const nowIso = nowDate.toISOString();
  const todayISO = getMadridTodayISO(nowDate);
  const weekKey = getIsoWeekKey(todayISO);
  const sendDay = options?.sendDay ?? getIsoWeekday(todayISO);
  const weekStartISO = getIsoWeekStartISO(todayISO);
  const maxToSend = Math.max(1, deps.maxDailySends ?? 90);
  const pageSize = Math.min(100, Math.max(25, maxToSend));

  const cutoffIso = `${addDaysISO(todayISO, -PENDING_TTL_DAYS)}T00:00:00.000Z`;
  const purgedPending = dryRun ? 0 : await purgeExpiredPending(deps.db, cutoffIso);

  const sponsors = await listActiveSponsors(deps.db, todayISO);

  let processed = 0;
  let skippedEmpty = 0;
  let sent = 0;
  let failed = 0;
  let weatherBySlug: WeatherMap | null = null;

  const skippedRecords: Array<{
    subscriberId: number;
    weekKey: string;
    tournamentCount: number;
    sponsorId: number | null;
    providerMessageId: string | null;
    status: 'skipped_empty';
    error: null;
    sentAt: string;
  }> = [];

  const toSend: Array<{
    subscriber: SubscriberRow;
    tournamentCount: number;
    sponsorId: number | null;
    message: EmailMessage;
  }> = [];

  let afterId = 0;
  while (toSend.length < maxToSend) {
    const page = await listUnsentSubscribersForWeek(deps.db, weekKey, pageSize, afterId, {
      weekday: sendDay,
      weekStartISO,
    });
    if (page.length === 0) break;

    for (const sub of page) {
      afterId = sub.id;
      if (toSend.length >= maxToSend) break;
      processed += 1;

      const filters = parseStoredFilters(sub.filters_json);
      const { matched, closingSoon, newSlugs } = selectDigestTournaments(deps.tournaments, filters, todayISO);
      if (matched.length === 0) {
        skippedEmpty += 1;
        skippedRecords.push({
          subscriberId: sub.id,
          weekKey,
          tournamentCount: 0,
          sponsorId: null,
          providerMessageId: null,
          status: 'skipped_empty',
          error: null,
          sentAt: nowIso,
        });
        continue;
      }

      const sponsor = selectSponsorForSubscriber(sponsors, matched, filters, sub.role, todayISO);

      if (weatherBySlug === null) {
        weatherBySlug = deps.getWeather
          ? await deps.getWeather(deps.tournaments, todayISO).catch(() => ({}))
          : {};
      }

      if (!dryRun) {
        const claimed = await claimDigestSend(deps.db, {
          subscriberId: sub.id,
          weekKey,
          tournamentCount: matched.length,
          sponsorId: sponsor ? sponsor.id : null,
          nowIso,
        });
        if (!claimed) {
          continue;
        }
      }

      const rendered = renderDigestEmail({
        subscriber: sub,
        filters,
        matched,
        closingSoon,
        newSlugs,
        sponsor,
        weatherBySlug,
        todayISO,
        siteUrl: deps.siteUrl,
      });
      toSend.push({
        subscriber: sub,
        tournamentCount: matched.length,
        sponsorId: sponsor ? sponsor.id : null,
        message: {
          to: sub.email,
          subject: rendered.subject,
          html: rendered.html,
          text: rendered.text,
          headers: rendered.headers,
        },
      });
    }

    if (page.length < pageSize) break;
  }

  if (!dryRun && skippedRecords.length > 0) {
    await recordDigestSendsBatch(deps.db, skippedRecords);
  }

  if (toSend.length > 0) {
    if (dryRun) {
      sent = toSend.length;
    } else {
      const CHUNK_SIZE = 100;
      for (let offset = 0; offset < toSend.length; offset += CHUNK_SIZE) {
        const chunk = toSend.slice(offset, offset + CHUNK_SIZE);
        const idempotencyKey = `weekly-digest-${weekKey}-${chunk[0].subscriber.id}-${chunk.length}`;
        const batchRes = await deps.sender.sendBatch(
          chunk.map((item) => item.message),
          idempotencyKey,
        );
        const batchWrites: Array<{
          subscriberId: number;
          weekKey: string;
          tournamentCount: number;
          sponsorId: number | null;
          providerMessageId: string | null;
          status: 'sent' | 'failed';
          error: string | null;
          sentAt: string;
        }> = [];
        for (let i = 0; i < chunk.length; i += 1) {
          const item = chunk[i];
          const res = batchRes.results[i] || { ok: false, error: 'Missing batch result' };
          if (res.ok) {
            sent += 1;
            batchWrites.push({
              subscriberId: item.subscriber.id,
              weekKey,
              tournamentCount: item.tournamentCount,
              sponsorId: item.sponsorId,
              providerMessageId: res.id || null,
              status: 'sent',
              error: null,
              sentAt: nowIso,
            });
          } else {
            failed += 1;
            batchWrites.push({
              subscriberId: item.subscriber.id,
              weekKey,
              tournamentCount: item.tournamentCount,
              sponsorId: item.sponsorId,
              providerMessageId: null,
              status: 'failed',
              error: res.error || 'Unknown error',
              sentAt: nowIso,
            });
          }
        }
        await recordDigestSendsBatch(deps.db, batchWrites);
      }
    }
  }

  return {
    weekKey,
    todayISO,
    sendDay,
    purgedPending,
    processed,
    sent,
    skippedEmpty,
    failed,
    dryRun,
  };
}
