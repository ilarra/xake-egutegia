import tournamentsData from '../src/generated/tournaments.json';
import extendedTournamentsData from '../src/generated/tournaments-extended.json';
import { SITE_CONFIG } from '../src/lib/config';
import { filterTournaments, getOriginCoords, parseFilterSearchParams } from '../src/lib/filter';
import { generateIcs } from '../src/lib/ics';
import type { Lang, Tournament } from '../src/lib/types';

interface PagesContext {
  request: Request;
}

export async function onRequestGet(context: PagesContext): Promise<Response> {
  const url = new URL(context.request.url);
  const params = url.searchParams;
  const state = parseFilterSearchParams(params);
  // Calendar subscriptions default to upcoming tournaments unless explicitly requesting past
  if (!params.has('tab')) {
    state.tab = 'upcoming';
  }

  const lang: Lang = params.get('lang') === 'es' ? 'es' : 'eu';
  const includeDeadlines = params.get('deadlines') === '1' || params.get('deadlines') === 'true';

  const sourceTournaments = state.includeExtended
    ? [...(tournamentsData as Tournament[]), ...(extendedTournamentsData as unknown as Tournament[])]
    : (tournamentsData as Tournament[]);
  const matched = filterTournaments(sourceTournaments, state);

  const labelParts: string[] = [SITE_CONFIG.brandName];
  if (state.birthYear) labelParts.push(String(state.birthYear));
  else if (state.category) labelParts.push(state.category.toUpperCase());
  if (state.eloOnly) labelParts.push('FIDE');
  if (state.maxKm) {
    const origin = getOriginCoords(state);
    labelParts.push(`<= ${state.maxKm}km ${origin?.label || ''}`.trim());
  }
  if (state.country) labelParts.push(state.country);

  const ics = generateIcs(matched, {
    siteUrl: url.origin,
    includeDeadlines,
    lang,
    calendarName: labelParts.join(' · '),
  });

  return new Response(ics, {
    status: 200,
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': 'inline; filename="xake-app.ics"',
      'Cache-Control': 'public, max-age=1800',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  });
}
