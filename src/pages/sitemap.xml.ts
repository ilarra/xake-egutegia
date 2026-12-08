import type { APIRoute } from 'astro';
import tournamentsData from '../generated/tournaments.json';
import { LANDING_HUBS, normalizeSiteUrl } from '../lib/seo';
import type { Tournament } from '../lib/types';

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export const GET: APIRoute = ({ site }) => {
  const siteUrl = normalizeSiteUrl(site);
  const tournaments = tournamentsData as Tournament[];
  const todayIso = new Date().toISOString().slice(0, 10);

  const latestUpdate = tournaments.reduce(
    (max, t) => (t.updated && t.updated > max ? t.updated : max),
    todayIso,
  );

  const entries: Array<{ loc: string; lastmod: string; changefreq: string; priority: string }> = [
    {
      loc: `${siteUrl}/`,
      lastmod: latestUpdate,
      changefreq: 'daily',
      priority: '1.0',
    },
    {
      loc: `${siteUrl}/newsletter`,
      lastmod: latestUpdate,
      changefreq: 'monthly',
      priority: '0.6',
    },
    {
      loc: `${siteUrl}/privacy`,
      lastmod: latestUpdate,
      changefreq: 'yearly',
      priority: '0.3',
    },
  ];

  for (const hub of LANDING_HUBS) {
    const matched = tournaments.filter(hub.match);
    const hubLastmod = matched.reduce(
      (max, t) => (t.updated && t.updated > max ? t.updated : max),
      latestUpdate,
    );
    entries.push({
      loc: `${siteUrl}/${hub.slug}`,
      lastmod: hubLastmod,
      changefreq: 'daily',
      priority: '0.8',
    });
  }

  for (const t of tournaments) {
    const isUpcoming = t.date_end >= todayIso;
    entries.push({
      loc: `${siteUrl}/t/${t.slug}`,
      lastmod: t.updated || t.created || todayIso,
      changefreq: isUpcoming ? 'daily' : 'monthly',
      priority: isUpcoming ? '0.7' : '0.4',
    });
  }

  const body = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...entries.map(
      (e) =>
        `  <url><loc>${escapeXml(e.loc)}</loc><lastmod>${escapeXml(e.lastmod)}</lastmod><changefreq>${e.changefreq}</changefreq><priority>${e.priority}</priority></url>`,
    ),
    '</urlset>',
    '',
  ].join('\n');

  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
    },
  });
};
