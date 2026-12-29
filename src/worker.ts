import { onRequestGet as handleCalendarIcs } from '../functions/calendar.ics';
import tournamentsData from './generated/tournaments.json';
import { SITE_CONFIG } from './lib/config';
import {
  handleContestAlertsApi,
  runContestAlertsBatch,
} from './lib/alerts/handlers';
import { handleCommunitiesApi } from './lib/communities/handlers';
import {
  handleNewsletterApi,
  runWeeklyDigestBatch,
  type NewsletterDeps,
} from './lib/newsletter/handlers';
import { createResendSender } from './lib/newsletter/resend';
import type { NewsletterEnv } from './lib/newsletter/types';
import type { Tournament } from './lib/types';
import { getWeatherForTournaments } from './lib/weather';

function buildNewsletterDeps(env: NewsletterEnv): NewsletterDeps | null {
  if (!env.DB) return null;
  const mailFrom = env.MAIL_FROM || 'xake.app <egutegia@xake.app>';
  const mailReplyTo = (env.MAIL_REPLY_TO ?? SITE_CONFIG.submissionEmail).trim() || undefined;
  const siteUrl = (env.SITE_URL || SITE_CONFIG.defaultSiteUrl).replace(/\/$/, '');
  const maxDailySends = Number(env.MAX_DAILY_SENDS || 90);
  return {
    db: env.DB,
    sender: createResendSender(env.RESEND_API_KEY || '', mailFrom, fetch, mailReplyTo),
    tournaments: tournamentsData as Tournament[],
    siteUrl,
    adminSecret: env.ADMIN_SECRET,
    maxDailySends: Number.isFinite(maxDailySends) && maxDailySends > 0 ? maxDailySends : 90,
    getWeather: (ts, todayISO) => getWeatherForTournaments(ts, todayISO),
  };
}

export default {
  async fetch(request: Request, env: NewsletterEnv): Promise<Response> {
    const url = new URL(request.url);

    if (url.hostname === 'www.xake.app') {
      const target = new URL(url.pathname + url.search, 'https://xake.app');
      return Response.redirect(target.toString(), 301);
    }

    if (url.pathname === '/calendar.ics') {
      if (request.method === 'GET' || request.method === 'HEAD') {
        return handleCalendarIcs({ request });
      }
      return new Response('Method Not Allowed', { status: 405 });
    }

    if (url.pathname.startsWith('/api/')) {
      if (url.pathname.startsWith('/api/live/') || url.pathname === '/api/admin/run-live-tracking') {
        return new Response(JSON.stringify({ error: 'Live tracking is not supported on Cloudflare Workers' }), {
          status: 501,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            'X-Robots-Tag': 'noindex, nofollow',
          },
        });
      }
      const deps = buildNewsletterDeps(env);
      if (!deps) {
        return new Response(JSON.stringify({ error: 'Newsletter database not configured' }), {
          status: 503,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            'X-Robots-Tag': 'noindex, nofollow',
          },
        });
      }
      const apiResponse =
        (await handleNewsletterApi(request, deps)) ||
        (await handleContestAlertsApi(request, deps)) ||
        (await handleCommunitiesApi(request, deps));
      if (apiResponse) {
        return apiResponse;
      }
      return new Response(JSON.stringify({ error: 'Not Found' }), {
        status: 404,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Robots-Tag': 'noindex, nofollow',
        },
      });
    }

    const assetRes = await env.ASSETS.fetch(request);
    const isPrivateQueryPage =
      url.pathname === '/publish' ||
      url.pathname === '/publish/' ||
      ((url.pathname === '/newsletter' || url.pathname === '/newsletter/') && Boolean(url.search)) ||
      (url.pathname.startsWith('/t/') &&
        (url.searchParams.has('alert_token') ||
          url.searchParams.has('alert_confirmed') ||
          url.searchParams.has('alert_unsubscribed') ||
          url.searchParams.has('alert_expired') ||
          url.searchParams.has('alert_error')));
    const isSw = url.pathname === '/sw.js';
    const isManifest = url.pathname === '/manifest.webmanifest';
    if (isPrivateQueryPage || isSw || isManifest) {
      const headers = new Headers(assetRes.headers);
      if (isPrivateQueryPage) {
        headers.set('X-Robots-Tag', 'noindex, nofollow');
      }
      if (isSw) {
        headers.set('Cache-Control', 'no-cache');
      }
      if (isManifest) {
        headers.set('Content-Type', 'application/manifest+json; charset=utf-8');
        headers.set('Cache-Control', 'public, max-age=0, must-revalidate');
      }
      return new Response(assetRes.body, {
        status: assetRes.status,
        statusText: assetRes.statusText,
        headers,
      });
    }
    return assetRes;
  },

  async scheduled(
    _controller: { scheduledTime: number; cron: string },
    env: NewsletterEnv,
    ctx: { waitUntil(promise: Promise<unknown>): void },
  ): Promise<void> {
    const deps = buildNewsletterDeps(env);
    if (!deps || !env.RESEND_API_KEY) {
      return;
    }
    ctx.waitUntil(
      Promise.allSettled([
        runWeeklyDigestBatch(deps)
          .then((summary) => {
            console.log('Weekly digest run complete:', JSON.stringify(summary));
          })
          .catch((err) => {
            console.error('Weekly digest run failed:', err);
          }),
        runContestAlertsBatch(deps)
          .then((summary) => {
            console.log('Contest alerts run complete:', JSON.stringify(summary));
          })
          .catch((err) => {
            console.error('Contest alerts run failed:', err);
          }),
      ]),
    );
  },
};
