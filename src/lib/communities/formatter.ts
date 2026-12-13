import { COPY } from '../i18n';
import { addDaysISO } from '../newsletter/validation';
import {
  localizedCategories,
  localizedEloText,
  localizedFee,
  localizedRegistration,
  localizedTimeControl,
} from '../text';
import type { EnrichedTournament, Lang } from '../types';
import { buildChannelCalendarUrl, formatChannelFilterSummary, getOriginTown } from './matcher';
import { extractSlugsFromLogRow } from './store';
import type {
  CommunityChannel,
  CommunityLang,
  CommunityPublishLogRow,
  CommunityQueuePost,
} from './types';

export const MAX_DIGEST_ITEMS = 10;

function primaryLang(lang: CommunityLang): Lang {
  return lang === 'es' ? 'es' : 'eu';
}

export function buildWhatsappShareUrl(messageText: string): string {
  return `https://wa.me/?text=${encodeURIComponent(messageText)}`;
}

export function formatDistanceFromOrigin(
  t: Pick<EnrichedTournament, 'town' | 'approx_km' | 'approx_drive_min'>,
  originName: string,
  lang: CommunityLang,
): string {
  if (t.approx_km === null) return t.town;
  if (t.approx_km === 0) {
    if (lang === 'es') return 'en la localidad';
    if (lang === 'bilingual') return 'herrian bertan / en la localidad';
    return 'herrian bertan';
  }
  return `~${t.approx_km} km · ~${t.approx_drive_min} min (${originName})`;
}

function formatDateShort(isoDate: string, lang: Lang): string {
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return isoDate;
  const [, m, d] = parts;
  const mon = COPY[lang].monthsShort[m - 1] || String(m);
  return `${d} ${mon}`;
}

function formatDateRange(t: EnrichedTournament, lang: CommunityLang): string {
  const l = primaryLang(lang);
  const start = formatDateShort(t.date_start, l);
  const end = t.date_end && t.date_end !== t.date_start ? formatDateShort(t.date_end, l) : null;
  const datePart = end ? `${start} – ${end}` : start;
  if (t.time_start && t.time_end) {
    return `${datePart} · ${t.time_start}–${t.time_end}`;
  }
  if (t.time_start) {
    return `${datePart} · ${t.time_start}`;
  }
  return datePart;
}

function conciseSnippet(text: string | null | undefined, maxLen: number = 160): string | null {
  if (!text) return null;
  const collapsed = text.replace(/\s+/g, ' ').trim();
  if (!collapsed) return null;
  if (collapsed.length <= maxLen) return collapsed;
  return `${collapsed.slice(0, maxLen - 1).trimEnd()}…`;
}

export function renderWeeklyDigestPost(
  channel: CommunityChannel,
  matched: EnrichedTournament[],
  _todayISO: string,
  _weekKey: string,
  siteUrl: string,
): string {
  const baseUrl = siteUrl.replace(/\/$/, '');
  const originName = getOriginTown(channel.filters.originId)?.name || 'Oñati';
  const l = primaryLang(channel.lang);
  const filterSummary = formatChannelFilterSummary(channel);
  const calendarUrl = buildChannelCalendarUrl(channel, baseUrl);

  const lines: string[] = [];
  if (channel.lang === 'bilingual') {
    lines.push(`*♟️ ${channel.name} — Datozen txapelketak / Próximos torneos (${matched.length})*`);
  } else if (channel.lang === 'es') {
    lines.push(`*♟️ ${channel.name} — Próximos torneos (${matched.length})*`);
  } else {
    lines.push(`*♟️ ${channel.name} — Datozen txapelketak (${matched.length})*`);
  }
  if (filterSummary) {
    lines.push(`_${filterSummary}_`);
  }
  lines.push('');

  const shown = matched.slice(0, MAX_DIGEST_ITEMS);
  for (const t of shown) {
    const dateStr = formatDateShort(t.date_start, l);
    const distStr = formatDistanceFromOrigin(t, originName, channel.lang);
    const cats = localizedCategories(t.categories_raw, l);
    const metaBits = [t.town, distStr !== t.town ? distStr : null, cats.length > 0 ? cats.slice(0, 3).join(', ') : null]
      .filter(Boolean)
      .join(' · ');
    lines.push(`• *${dateStr}* — *${t.title}*`);
    lines.push(`  📍 ${metaBits}`);
    lines.push(`  🔗 ${baseUrl}/t/${t.slug}`);
  }

  const extra = matched.length - shown.length;
  if (extra > 0) {
    lines.push('');
    if (channel.lang === 'bilingual') {
      lines.push(`+${extra} txapelketa gehiago / torneos más egutegian.`);
    } else if (channel.lang === 'es') {
      lines.push(`+${extra} torneos más en el calendario.`);
    } else {
      lines.push(`+${extra} txapelketa gehiago egutegian.`);
    }
  }

  lines.push('');
  lines.push(
    channel.lang === 'es'
      ? `🗓️ Calendario completo: ${calendarUrl}`
      : channel.lang === 'bilingual'
        ? `🗓️ Egutegi osoa / Calendario completo: ${calendarUrl}`
        : `🗓️ Egutegi osoa: ${calendarUrl}`,
  );

  return lines.join('\n');
}

export function renderContestSpotlightPost(
  channel: CommunityChannel,
  t: EnrichedTournament,
  originName: string,
  siteUrl: string,
): string {
  const baseUrl = siteUrl.replace(/\/$/, '');
  const l = primaryLang(channel.lang);
  const lines: string[] = [`*♟️ ${t.title}*`];

  lines.push(`📅 ${formatDateRange(t, channel.lang)}`);

  const placeParts = [t.location ? `${t.location}, ${t.town}` : t.town];
  const distStr = formatDistanceFromOrigin(t, originName, channel.lang);
  if (t.approx_km !== null) {
    placeParts.push(distStr);
  }
  lines.push(`📍 ${placeParts.join(' · ')}`);

  const cats = localizedCategories(t.categories_raw, l);
  if (cats.length > 0) {
    lines.push(`🏷️ ${cats.join(', ')}`);
  }

  const detailBits: string[] = [];
  const tcLabel = localizedTimeControl(t.time_control, l);
  if (tcLabel) detailBits.push(tcLabel);
  if (t.elo_rated !== null) {
    detailBits.push(`ELO: ${localizedEloText(t, l)}`);
  }
  const feeLabel = localizedFee(t.fee, l);
  if (feeLabel) detailBits.push(feeLabel);
  if (detailBits.length > 0) {
    lines.push(`⏱️ ${detailBits.join(' · ')}`);
  }

  const regSnippet = conciseSnippet(localizedRegistration(t, l), 160);
  if (t.reg_deadline || regSnippet) {
    const deadlineLabel =
      channel.lang === 'es'
        ? 'Inscripción hasta'
        : channel.lang === 'bilingual'
          ? 'Izen-ematea / Inscripción'
          : 'Izen-ematea';
    const regLine = [t.reg_deadline ? `*${t.reg_deadline}*` : null, regSnippet].filter(Boolean).join(' — ');
    lines.push(`📝 ${deadlineLabel}: ${regLine}`);
  }

  if (!t.age_data_complete) {
    if (channel.lang === 'bilingual') {
      lines.push('⚠️ Adin-mugak berrikusi / Revisar edades en las bases.');
    } else if (channel.lang === 'es') {
      lines.push('⚠️ Edades por confirmar — revisa las bases.');
    } else {
      lines.push('⚠️ Adin-mugak baieztatzeke — egiaztatu oinarriak.');
    }
  }

  lines.push(`🔗 ${baseUrl}/t/${t.slug}`);
  return lines.join('\n');
}

export function renderClosingSoonPost(
  channel: CommunityChannel,
  t: EnrichedTournament,
  originName: string,
  siteUrl: string,
): string {
  const baseUrl = siteUrl.replace(/\/$/, '');
  const l = primaryLang(channel.lang);
  const dateStr = formatDateShort(t.date_start, l);
  const distStr = formatDistanceFromOrigin(t, originName, channel.lang);

  const lines: string[] = [];
  if (channel.lang === 'bilingual') {
    lines.push(`*⏰ Izen-ematea ixtear / Últimos días de inscripción: ${t.title}*`);
  } else if (channel.lang === 'es') {
    lines.push(`*⏰ Últimos días de inscripción: ${t.title}*`);
  } else {
    lines.push(`*⏰ Izen-ematea ixtear: ${t.title}*`);
  }

  lines.push(`📅 ${dateStr} · 📍 ${t.town}${t.approx_km !== null ? ` (${distStr})` : ''}`);

  const deadlineText =
    channel.lang === 'es'
      ? `Fecha límite: *${t.reg_deadline}*`
      : channel.lang === 'bilingual'
        ? `Azken eguna / Fecha límite: *${t.reg_deadline}*`
        : `Azken eguna: *${t.reg_deadline}*`;
  lines.push(`📝 ${deadlineText}`);
  lines.push(`🔗 ${baseUrl}/t/${t.slug}`);

  return lines.join('\n');
}

export function buildChannelPosts(
  channel: CommunityChannel,
  matched: EnrichedTournament[],
  logByPostKey: Map<string, CommunityPublishLogRow>,
  todayISO: string,
  weekKey: string,
  siteUrl: string,
): CommunityQueuePost[] {
  if (matched.length === 0) return [];

  const baseUrl = siteUrl.replace(/\/$/, '');
  const originName = getOriginTown(channel.filters.originId)?.name || 'Oñati';
  const closingHorizonISO = addDaysISO(todayISO, channel.closingSoonDays);
  const posts: CommunityQueuePost[] = [];

  const publishedSlugSource = new Map<
    string,
    { postKey: string; publishedAt: string; transport: string }
  >();
  const skippedContestSlugs = new Set<string>();
  for (const row of logByPostKey.values()) {
    if (row.status === 'published') {
      for (const s of extractSlugsFromLogRow(row)) {
        if (!publishedSlugSource.has(s)) {
          publishedSlugSource.set(s, {
            postKey: row.post_key,
            publishedAt: row.published_at,
            transport: row.transport,
          });
        }
      }
    } else if (row.status === 'skipped' && row.post_kind === 'contest' && row.slug) {
      skippedContestSlugs.add(row.slug);
    }
  }

  const unseen = matched.filter(
    (t) => !publishedSlugSource.has(t.slug) && !skippedContestSlugs.has(t.slug),
  );

  const toPost = (opts: {
    postKey: string;
    postKind: CommunityQueuePost['postKind'];
    slug: string | null;
    title: string;
    subtitle: string;
    tournamentCount: number;
    dateStart: string | null;
    approxKm: number | null;
    approxDriveMin: number | null;
    posterPath: string | null;
    detailUrl: string;
    renderedText: string;
    includedSlugs: string[];
    alreadyPublishedVia?: string | null;
  }): CommunityQueuePost => {
    const existing = logByPostKey.get(opts.postKey);
    const messageText = existing ? existing.message_text : opts.renderedText;
    return {
      postKey: opts.postKey,
      postKind: opts.postKind,
      slug: opts.slug,
      title: opts.title,
      subtitle: opts.subtitle,
      tournamentCount: opts.tournamentCount,
      dateStart: opts.dateStart,
      approxKm: opts.approxKm,
      approxDriveMin: opts.approxDriveMin,
      posterPath: opts.posterPath,
      detailUrl: opts.detailUrl,
      messageText,
      whatsappUrl: buildWhatsappShareUrl(messageText),
      includedSlugs: existing ? extractSlugsFromLogRow(existing) : opts.includedSlugs,
      alreadyPublishedVia: opts.alreadyPublishedVia ?? null,
      status: existing ? existing.status : 'pending',
      publishedAt: existing ? existing.published_at : null,
      transport: existing ? existing.transport : null,
    };
  };

  // 1. Weekly digest post (strictly unseen contests; omit pending digest if everything was already sent/skipped)
  const digestKey = `digest:${weekKey}`;
  const existingDigest = logByPostKey.get(digestKey);
  if (existingDigest) {
    const digestSlugs = extractSlugsFromLogRow(existingDigest);
    posts.push(
      toPost({
        postKey: digestKey,
        postKind: 'digest',
        slug: null,
        title:
          channel.lang === 'es'
            ? `Resumen semanal (${weekKey})`
            : `Asteko laburpena (${weekKey})`,
        subtitle: `${digestSlugs.length || matched.length} txapelketa datozen ${channel.lookaheadDays} egunetan`,
        tournamentCount: digestSlugs.length || matched.length,
        dateStart: matched[0]?.date_start || null,
        approxKm: null,
        approxDriveMin: null,
        posterPath: null,
        detailUrl: buildChannelCalendarUrl(channel, baseUrl),
        renderedText: existingDigest.message_text,
        includedSlugs: digestSlugs,
      }),
    );
  } else if (unseen.length > 0) {
    posts.push(
      toPost({
        postKey: digestKey,
        postKind: 'digest',
        slug: null,
        title:
          channel.lang === 'es'
            ? `Resumen semanal (${weekKey})`
            : `Asteko laburpena (${weekKey})`,
        subtitle: `${unseen.length} txapelketa datozen ${channel.lookaheadDays} egunetan`,
        tournamentCount: unseen.length,
        dateStart: unseen[0]?.date_start || null,
        approxKm: null,
        approxDriveMin: null,
        posterPath: null,
        detailUrl: buildChannelCalendarUrl(channel, baseUrl),
        renderedText: renderWeeklyDigestPost(channel, unseen, todayISO, weekKey, baseUrl),
        includedSlugs: unseen.slice(0, MAX_DIGEST_ITEMS).map((t) => t.slug),
      }),
    );
  }

  // 2. Closing-soon deadline reminders (only unseen contests unless already logged directly)
  for (const t of matched) {
    if (t.reg_deadline && t.reg_deadline >= todayISO && t.reg_deadline <= closingHorizonISO) {
      const closeKey = `closing:${t.slug}:${t.reg_deadline}`;
      if (logByPostKey.has(closeKey) || (!publishedSlugSource.has(t.slug) && !skippedContestSlugs.has(t.slug))) {
        posts.push(
          toPost({
            postKey: closeKey,
            postKind: 'closing_soon',
            slug: t.slug,
            title: t.title,
            subtitle: `Izen-ematea: ${t.reg_deadline} · ${t.town}`,
            tournamentCount: 1,
            dateStart: t.date_start,
            approxKm: t.approx_km,
            approxDriveMin: t.approx_drive_min,
            posterPath: t.poster_path,
            detailUrl: `${baseUrl}/t/${t.slug}`,
            renderedText: renderClosingSoonPost(channel, t, originName, baseUrl),
            includedSlugs: [t.slug],
          }),
        );
      }
    }
  }

  // 3. Individual contest spotlights
  for (const t of matched) {
    const contestKey = `contest:${t.slug}`;
    const existingContest = logByPostKey.get(contestKey);
    const via = publishedSlugSource.get(t.slug);
    if (!existingContest && via) {
      const text = renderContestSpotlightPost(channel, t, originName, baseUrl);
      posts.push({
        postKey: contestKey,
        postKind: 'contest',
        slug: t.slug,
        title: t.title,
        subtitle: `${t.date_start} · ${t.town} · Jada bidalia (${via.postKey})`,
        tournamentCount: 1,
        dateStart: t.date_start,
        approxKm: t.approx_km,
        approxDriveMin: t.approx_drive_min,
        posterPath: t.poster_path,
        detailUrl: `${baseUrl}/t/${t.slug}`,
        messageText: text,
        whatsappUrl: buildWhatsappShareUrl(text),
        includedSlugs: [t.slug],
        alreadyPublishedVia: via.postKey,
        status: 'published',
        publishedAt: via.publishedAt,
        transport: via.transport,
      });
      continue;
    }

    posts.push(
      toPost({
        postKey: contestKey,
        postKind: 'contest',
        slug: t.slug,
        title: t.title,
        subtitle: `${t.date_start} · ${t.town}`,
        tournamentCount: 1,
        dateStart: t.date_start,
        approxKm: t.approx_km,
        approxDriveMin: t.approx_drive_min,
        posterPath: t.poster_path,
        detailUrl: `${baseUrl}/t/${t.slug}`,
        renderedText: renderContestSpotlightPost(channel, t, originName, baseUrl),
        includedSlugs: [t.slug],
      }),
    );
  }

  return posts;
}
