import { onRequestGet as handleCalendarIcs } from '../functions/calendar.ics';
import tournamentsData from './generated/tournaments.json';
import { SITE_CONFIG } from './lib/config';
import { getMadridTodayISO } from './lib/filter';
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
  const siteUrl = (env.SITE_URL || SITE_CONFIG.defaultSiteUrl).replace(/\/$/, '');
  const maxDailySends = Number(env.MAX_DAILY_SENDS || 90);
  return {
    db: env.DB,
    sender: createResendSender(env.RESEND_API_KEY || '', mailFrom),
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

    if (url.pathname === '/api/weather') {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
      }
      const allTournaments = tournamentsData as Tournament[];
      const slugParam = (url.searchParams.get('slug') || '').trim();
      const target = slugParam ? allTournaments.filter((t) => t.slug === slugParam) : allTournaments;
      const todayISO = getMadridTodayISO();
      const forecasts = await getWeatherForTournaments(target, todayISO).catch(() => ({}));
      const body = JSON.stringify({ updatedAt: new Date().toISOString(), forecasts });
      return new Response(request.method === 'HEAD' ? null : body, {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'public, max-age=1800',
          'X-Robots-Tag': 'noindex, nofollow',
        },
      });
    }

    if (url.pathname.startsWith('/api/')) {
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
      const apiResponse = await handleNewsletterApi(request, deps);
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
    if ((url.pathname === '/newsletter' || url.pathname === '/newsletter/') && url.search) {
      const headers = new Headers(assetRes.headers);
      headers.set('X-Robots-Tag', 'noindex, nofollow');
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
      runWeeklyDigestBatch(deps)
        .then((summary) => {
          console.log('Weekly digest run complete:', JSON.stringify(summary));
        })
        .catch((err) => {
          console.error('Weekly digest run failed:', err);
        }),
    );
  },
};
