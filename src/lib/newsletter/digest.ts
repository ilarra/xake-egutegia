import { SITE_CONFIG } from '../config';
import { filterTournaments, getOriginCoords } from '../filter';
import { getHolidayBadgeText, getTournamentHolidayBadge } from '../holidays';
import { COPY } from '../i18n';
import { escapeHtml, localizedCategories, localizedEloText, localizedTimeControl } from '../text';
import { formatStatsPlainText } from '../stats';
import type { EnrichedTournament, Lang, Tournament } from '../types';
import { formatWeatherCompact, type WeatherMap } from '../weather';
import type { SavedFilters, SponsorRow, SubscriberRow } from './types';
import { addDaysISO, savedFiltersToFilterState } from './validation';

const DEFAULT_LOOKAHEAD_DAYS = 42;
const CLOSING_SOON_DAYS = 10;
const NEW_TOURNAMENT_DAYS = 7;

function safeHttpUrl(url: string | null | undefined, fallback: string): string {
  if (!url) return fallback;
  const trimmed = url.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return fallback;
}

export function formatSavedFilterSummary(filters: SavedFilters, lang: Lang): string {
  const state = savedFiltersToFilterState(filters);
  const origin = getOriginCoords(state);
  const parts: string[] = [];
  if (origin) {
    parts.push(filters.maxKm ? `${origin.label} ≤ ${filters.maxKm} km` : origin.label);
  }
  if (filters.birthYear) {
    parts.push(filters.includeOpen ? `${filters.birthYear} + Open` : String(filters.birthYear));
  } else if (filters.category) {
    parts.push(filters.category.toUpperCase());
  }
  if (filters.eloOnly) {
    parts.push(filters.eloType ? filters.eloType.toUpperCase() : 'FIDE ELO');
  }
  if (filters.duration === 'one-day') {
    parts.push(COPY[lang].durationOneDay);
  } else if (filters.duration === 'multi-day') {
    parts.push(COPY[lang].durationMultiDay);
  }
  return parts.length > 0
    ? parts.join(' · ')
    : lang === 'eu'
      ? 'Datozen txapelketa guztiak'
      : 'Todos los próximos torneos';
}

export function selectDigestTournaments(
  allTournaments: Tournament[],
  filters: SavedFilters,
  todayISO: string,
  lookaheadDays: number = DEFAULT_LOOKAHEAD_DAYS,
): {
  matched: EnrichedTournament[];
  closingSoon: EnrichedTournament[];
  newSlugs: Set<string>;
} {
  const state = savedFiltersToFilterState(filters);
  const horizonISO = addDaysISO(todayISO, lookaheadDays);
  const closingHorizonISO = addDaysISO(todayISO, CLOSING_SOON_DAYS);
  const newSinceISO = addDaysISO(todayISO, -NEW_TOURNAMENT_DAYS);

  const upcoming = filterTournaments(allTournaments, state, todayISO);
  const matched = upcoming.filter((t) => t.date_start <= horizonISO);

  const closingSoon = matched.filter(
    (t) => t.reg_deadline !== null && t.reg_deadline >= todayISO && t.reg_deadline <= closingHorizonISO,
  );

  const newSlugs = new Set(
    matched.filter((t) => Boolean(t.created) && t.created >= newSinceISO).map((t) => t.slug),
  );

  return { matched, closingSoon, newSlugs };
}

function formatDateDisplay(t: EnrichedTournament): string {
  const range = t.date_end !== t.date_start ? `${t.date_start} – ${t.date_end}` : t.date_start;
  return t.time_start ? `${range} (${t.time_start})` : range;
}

function formatWeekLabel(todayISO: string, lang: Lang): string {
  const [, m, d] = todayISO.split('-').map(Number);
  const mon = COPY[lang].monthsShort[(m || 1) - 1] || '';
  return `${d} ${mon}`;
}

export function renderDigestEmail(params: {
  subscriber: Pick<SubscriberRow, 'lang' | 'manage_token' | 'role'>;
  filters: SavedFilters;
  matched: EnrichedTournament[];
  closingSoon: EnrichedTournament[];
  newSlugs: Set<string>;
  sponsor: SponsorRow | null;
  weatherBySlug?: WeatherMap;
  todayISO: string;
  siteUrl: string;
}): { subject: string; html: string; text: string; headers: Record<string, string> } {
  const { subscriber, filters, matched, closingSoon, newSlugs, sponsor, todayISO } = params;
  const lang: Lang = subscriber.lang === 'es' ? 'es' : 'eu';
  const siteUrl = params.siteUrl.replace(/\/$/, '');
  const manageUrl = `${siteUrl}/newsletter?token=${encodeURIComponent(subscriber.manage_token)}`;
  const unsubscribeUrl = `${siteUrl}/api/unsubscribe?token=${encodeURIComponent(subscriber.manage_token)}`;
  const privacyUrl = `${siteUrl}/privacy`;
  const filterSummary = formatSavedFilterSummary(filters, lang);
  const weekLabel = formatWeekLabel(todayISO, lang);

  const count = matched.length;
  const subject =
    lang === 'eu'
      ? `xake.app · Zure datozen txapelketak (${count}) — ${weekLabel}`
      : `xake.app · Tus próximos torneos (${count}) — ${weekLabel}`;

  const tCopy =
    lang === 'eu'
      ? {
          preheader: `${count} xake txapelketa datozen 6 asteetan (${filterSummary})`,
          heading: 'Datozen 6 asteetako txapelketak',
          closingHeading: 'Izen-ematea laster itxiko da',
          newBadge: 'Berria',
          deadlineLabel: 'Izen-ematea',
          linkDetails: 'Fitxa',
          linkBases: 'Oinarriak',
          linkPlayers: 'Chess-Results',
          manage: 'Aldatu hobespenak',
          unsubscribe: 'Kendu harpidetza',
          privacy: 'Pribatutasuna',
          footerNote: 'Euskal Herriko eta inguruko xake txapelketen egutegi irekia.',
          submitClub: 'Bidali zure klubeko txapelketa',
          sponsorTag: 'Babeslea',
          featuredTag: 'Nabarmendua',
        }
      : {
          preheader: `${count} torneos de ajedrez en las próximas 6 semanas (${filterSummary})`,
          heading: 'Torneos en las próximas 6 semanas',
          closingHeading: 'Cierre de inscripción próximo',
          newBadge: 'Nuevo',
          deadlineLabel: 'Inscripción',
          linkDetails: 'Ficha',
          linkBases: 'Bases',
          linkPlayers: 'Chess-Results',
          manage: 'Cambiar preferencias',
          unsubscribe: 'Darse de baja',
          privacy: 'Privacidad',
          footerNote: 'Calendario abierto de torneos de ajedrez de Euskal Herria y entorno.',
          submitClub: 'Envía el torneo de tu club',
          sponsorTag: 'Patrocinado',
          featuredTag: 'Destacado',
        };

  const closingHtml =
    closingSoon.length > 0
      ? `<div style="background:#FFF7E8;border:1px solid #F0D3A0;border-radius:10px;padding:14px 16px;margin:0 0 20px;">
          <div style="font-size:13px;font-weight:700;color:#8A5300;text-transform:uppercase;letter-spacing:0.04em;margin-bottom:8px;">${escapeHtml(tCopy.closingHeading)}</div>
          ${closingSoon
            .map(
              (t) =>
                `<div style="font-size:14px;line-height:1.5;margin-bottom:4px;"><a href="${escapeHtml(`${siteUrl}/t/${t.slug}`)}" style="color:#0B3B2A;font-weight:600;text-decoration:none;">${escapeHtml(t.title)}</a> — <strong>${escapeHtml(t.reg_deadline || '')}</strong> (${escapeHtml(t.town)})</div>`,
            )
            .join('')}
        </div>`
      : '';

  const itemsHtml = matched
    .map((t) => {
      const detailUrl = `${siteUrl}/t/${t.slug}`;
      const isNew = newSlugs.has(t.slug);
      const dist =
        t.approx_km !== null
          ? t.approx_km === 0
            ? '0 km'
            : `~${t.approx_km} km · ~${t.approx_drive_min} min`
          : '';
      const cats =
        t.categories_raw.length > 0 ? localizedCategories(t.categories_raw, lang).slice(0, 3).join(' · ') : '';
      const tc = localizedTimeControl(t.time_control, lang);
      const statsText = formatStatsPlainText(t, lang, false);
      const weather = params.weatherBySlug?.[t.slug];
      const weatherText = weather ? formatWeatherCompact(weather, lang) : '';
      const metaBits = [
        `${t.town} (${t.province})`,
        dist,
        tc,
        t.elo_rated === true ? localizedEloText(t, lang) : '',
        weatherText,
        cats,
        statsText,
      ].filter(Boolean);

      const holidayBadge = getTournamentHolidayBadge(t);
      const holidayText = holidayBadge ? getHolidayBadgeText(holidayBadge, lang) : '';

      const badges: string[] = [];
      if (isNew) {
        badges.push(
          `<span style="display:inline-block;background:#E5F4EC;color:#0B3B2A;font-size:11px;font-weight:700;padding:2px 7px;border-radius:999px;margin-right:6px;">${escapeHtml(tCopy.newBadge)}</span>`,
        );
      }
      if (holidayText) {
        badges.push(
          `<span style="display:inline-block;background:#E8F4F2;color:#0F564B;font-size:11px;font-weight:600;padding:2px 7px;border-radius:999px;margin-right:6px;">${escapeHtml(holidayText)}</span>`,
        );
      }
      if (t.reg_deadline) {
        badges.push(
          `<span style="display:inline-block;background:#FFF2E6;color:#9A4B00;font-size:11px;font-weight:600;padding:2px 7px;border-radius:999px;">${escapeHtml(tCopy.deadlineLabel)}: ${escapeHtml(t.reg_deadline)}</span>`,
        );
      }

      const links: string[] = [
        `<a href="${escapeHtml(detailUrl)}" style="color:#0B3B2A;font-weight:600;text-decoration:underline;margin-right:12px;">${escapeHtml(tCopy.linkDetails)}</a>`,
      ];
      if (t.bases_url) {
        links.push(
          `<a href="${escapeHtml(safeHttpUrl(t.bases_url, detailUrl))}" style="color:#0B3B2A;text-decoration:underline;margin-right:12px;">${escapeHtml(tCopy.linkBases)}</a>`,
        );
      }
      if (t.chess_results_url) {
        links.push(
          `<a href="${escapeHtml(safeHttpUrl(t.chess_results_url, detailUrl))}" style="color:#0B3B2A;text-decoration:underline;">${escapeHtml(tCopy.linkPlayers)}</a>`,
        );
      }

      return `<tr><td style="padding:14px 0;border-bottom:1px solid #E8E3D8;">
        <div style="font-size:12px;color:#5B6760;font-weight:600;margin-bottom:4px;">${escapeHtml(formatDateDisplay(t))}</div>
        <div style="font-size:16px;font-weight:700;line-height:1.35;margin-bottom:4px;">
          <a href="${escapeHtml(detailUrl)}" style="color:#16201B;text-decoration:none;">${escapeHtml(t.title)}</a>
        </div>
        ${badges.length > 0 ? `<div style="margin-bottom:6px;">${badges.join('')}</div>` : ''}
        <div style="font-size:13px;color:#47544D;line-height:1.45;margin-bottom:6px;">${escapeHtml(metaBits.join(' · '))}</div>
        <div style="font-size:13px;">${links.join('')}</div>
      </td></tr>`;
    })
    .join('');

  let sponsorHtml = '';
  let sponsorText = '';
  if (sponsor) {
    const label = sponsor.kind === 'featured_tournament' ? tCopy.featuredTag : tCopy.sponsorTag;
    const sTitle = lang === 'eu' ? sponsor.title_eu : sponsor.title_es;
    const sBody = lang === 'eu' ? sponsor.body_eu : sponsor.body_es;
    const sCta = lang === 'eu' ? sponsor.cta_label_eu : sponsor.cta_label_es;
    const sUrl = safeHttpUrl(sponsor.cta_url, siteUrl);

    sponsorHtml = `<div style="margin:22px 0;padding:16px 18px;background:#F4F8F5;border:1px solid #C8DDD1;border-radius:10px;">
      <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:#0B3B2A;margin-bottom:6px;">${escapeHtml(label)}</div>
      <div style="font-size:15px;font-weight:700;color:#16201B;margin-bottom:6px;">${escapeHtml(sTitle)}</div>
      <div style="font-size:13px;color:#3E4B44;line-height:1.5;margin-bottom:10px;">${escapeHtml(sBody)}</div>
      <a href="${escapeHtml(sUrl)}" style="display:inline-block;background:#0B3B2A;color:#FFFFFF;font-size:13px;font-weight:600;text-decoration:none;padding:8px 14px;border-radius:6px;">${escapeHtml(sCta)}</a>
    </div>`;
    sponsorText = `\n[${label.toUpperCase()}] ${sTitle}\n${sBody}\n${sCta}: ${sUrl}\n`;
  }

  const html = `<!doctype html>
<html lang="${lang}">
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /></head>
<body style="margin:0;padding:0;background:#F6F3EC;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#16201B;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(tCopy.preheader)}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#F6F3EC;padding:24px 12px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#FFFFFF;border:1px solid #E5DFD3;border-radius:14px;overflow:hidden;">
        <tr><td style="background:#0B3B2A;color:#FFFFFF;padding:20px 24px;">
          <a href="${escapeHtml(siteUrl)}" style="color:#FFFFFF;font-size:20px;font-weight:800;text-decoration:none;">xake<span style="color:#F5B841;">.app</span></a>
          <div style="font-size:13px;color:#D5E5DC;margin-top:4px;">${escapeHtml(filterSummary)}</div>
        </td></tr>
        <tr><td style="padding:22px 24px;">
          <h1 style="margin:0 0 16px;font-size:20px;line-height:1.25;color:#16201B;">${escapeHtml(tCopy.heading)}</h1>
          ${closingHtml}
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0">${itemsHtml}</table>
          ${sponsorHtml}
        </td></tr>
        <tr><td style="background:#FAF8F3;border-top:1px solid #E8E3D8;padding:18px 24px;font-size:12px;color:#5B6760;line-height:1.6;">
          <div style="margin-bottom:8px;">
            <a href="${escapeHtml(manageUrl)}" style="color:#0B3B2A;font-weight:600;margin-right:14px;">${escapeHtml(tCopy.manage)}</a>
            <a href="${escapeHtml(unsubscribeUrl)}" style="color:#0B3B2A;margin-right:14px;">${escapeHtml(tCopy.unsubscribe)}</a>
            <a href="${escapeHtml(privacyUrl)}" style="color:#5B6760;">${escapeHtml(tCopy.privacy)}</a>
          </div>
          <div>${escapeHtml(tCopy.footerNote)} · <a href="mailto:${escapeHtml(SITE_CONFIG.submissionEmail)}" style="color:#0B3B2A;">${escapeHtml(tCopy.submitClub)}</a></div>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;

  const textLines: string[] = [
    `xake.app — ${tCopy.heading}`,
    filterSummary,
    '',
  ];
  if (closingSoon.length > 0) {
    textLines.push(`${tCopy.closingHeading.toUpperCase()}:`);
    for (const t of closingSoon) {
      textLines.push(`- ${t.title} (${t.reg_deadline}, ${t.town}): ${siteUrl}/t/${t.slug}`);
    }
    textLines.push('');
  }
  for (const t of matched) {
    const newPrefix = newSlugs.has(t.slug) ? `[${tCopy.newBadge}] ` : '';
    const stats = formatStatsPlainText(t, lang, false);
    const holidayBadge = getTournamentHolidayBadge(t);
    const holidayText = holidayBadge ? getHolidayBadgeText(holidayBadge, lang) : '';
    const weather = params.weatherBySlug?.[t.slug];
    const weatherText = weather ? formatWeatherCompact(weather, lang) : '';
    const lineMeta = [`${t.town} (${t.province})`, holidayText, weatherText, stats].filter(Boolean).join(' · ');
    textLines.push(`${newPrefix}${formatDateDisplay(t)} — ${t.title}`);
    textLines.push(`  ${lineMeta} · ${siteUrl}/t/${t.slug}`);
  }
  if (sponsorText) {
    textLines.push(sponsorText.trim());
  }
  textLines.push(
    '',
    `${tCopy.manage}: ${manageUrl}`,
    `${tCopy.unsubscribe}: ${unsubscribeUrl}`,
    `${tCopy.privacy}: ${privacyUrl}`,
  );

  return {
    subject,
    html,
    text: textLines.join('\n'),
    headers: {
      'List-Unsubscribe': `<${unsubscribeUrl}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  };
}

export function renderConfirmationEmail(params: {
  lang: Lang;
  confirmUrl: string;
  filters: SavedFilters;
  siteUrl: string;
}): { subject: string; html: string; text: string } {
  const lang: Lang = params.lang === 'es' ? 'es' : 'eu';
  const siteUrl = params.siteUrl.replace(/\/$/, '');
  const summary = formatSavedFilterSummary(params.filters, lang);
  const copy =
    lang === 'eu'
      ? {
          subject: 'Baieztatu zure harpidetza · xake.app',
          heading: 'Baieztatu asteko xake buletina',
          body: 'Egin klik beheko botoian zure posta elektronikoa baieztatzeko eta astelehenero zure iragazkietara egokitutako xake txapelketak jasotzeko:',
          cta: 'Baieztatu harpidetza',
          ignore: 'Ez baduzu harpidetza hau eskatu, ez ikusiarena egin mezu honi.',
          privacy: 'Pribatutasuna',
        }
      : {
          subject: 'Confirma tu suscripción · xake.app',
          heading: 'Confirma el boletín semanal de ajedrez',
          body: 'Haz clic en el botón para confirmar tu correo y recibir cada lunes los próximos torneos filtrados a tu medida:',
          cta: 'Confirmar suscripción',
          ignore: 'Si no solicitaste esta suscripción, puedes ignorar este mensaje.',
          privacy: 'Privacidad',
        };

  const html = `<!doctype html>
<html lang="${lang}"><head><meta charset="utf-8" /></head>
<body style="margin:0;padding:24px 12px;background:#F6F3EC;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#16201B;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
    <tr><td align="center">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#FFFFFF;border:1px solid #E5DFD3;border-radius:14px;overflow:hidden;">
        <tr><td style="background:#0B3B2A;color:#FFFFFF;padding:18px 24px;font-size:20px;font-weight:800;">xake<span style="color:#F5B841;">.app</span></td></tr>
        <tr><td style="padding:24px;">
          <h1 style="margin:0 0 12px;font-size:20px;">${escapeHtml(copy.heading)}</h1>
          <p style="margin:0 0 12px;font-size:14px;line-height:1.55;color:#3E4B44;">${escapeHtml(copy.body)}</p>
          <p style="margin:0 0 20px;font-size:13px;color:#5B6760;background:#FAF8F3;padding:10px 12px;border-radius:8px;">${escapeHtml(summary)}</p>
          <a href="${escapeHtml(params.confirmUrl)}" style="display:inline-block;background:#D98A1C;color:#16201B;font-weight:700;font-size:14px;text-decoration:none;padding:11px 18px;border-radius:8px;">${escapeHtml(copy.cta)}</a>
          <p style="margin:20px 0 0;font-size:12px;color:#6B7670;">${escapeHtml(copy.ignore)} · <a href="${escapeHtml(`${siteUrl}/privacy`)}" style="color:#0B3B2A;">${escapeHtml(copy.privacy)}</a></p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`;

  const text = `${copy.heading}\n\n${copy.body}\n(${summary})\n\n${copy.cta}: ${params.confirmUrl}\n\n${copy.ignore}`;
  return { subject: copy.subject, html, text };
}

export function renderManageLinkEmail(params: {
  lang: Lang;
  manageUrl: string;
  siteUrl: string;
}): { subject: string; html: string; text: string } {
  const lang: Lang = params.lang === 'es' ? 'es' : 'eu';
  const copy =
    lang === 'eu'
      ? {
          subject: 'Aldatu zure hobespenak · xake.app',
          heading: 'Dagoeneko harpidetuta zaude xake.app-en',
          body: 'Zure segurtasunerako, ez ditugu zure iragazkiak zuzenean aldatu. Erabili esteka pribatu hau zure hobespenak aldatzeko edo harpidetza kentzeko:',
          cta: 'Kudeatu hobespenak',
          ignore: 'Ez baduzu eskaera hau egin, ez duzu ezer egin behar.',
        }
      : {
          subject: 'Gestiona tus preferencias · xake.app',
          heading: 'Ya estás suscrito a xake.app',
          body: 'Por tu seguridad, no hemos modificado tus filtros automáticamente. Usa este enlace privado para editar tus preferencias o darte de baja:',
          cta: 'Gestionar preferencias',
          ignore: 'Si no solicitaste este enlace, puedes ignorar este mensaje.',
        };

  const html = `<!doctype html>
<html lang="${lang}"><head><meta charset="utf-8" /></head>
<body style="margin:0;padding:24px 12px;background:#F6F3EC;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#16201B;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
    <tr><td align="center">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#FFFFFF;border:1px solid #E5DFD3;border-radius:14px;overflow:hidden;">
        <tr><td style="background:#0B3B2A;color:#FFFFFF;padding:18px 24px;font-size:20px;font-weight:800;">xake<span style="color:#F5B841;">.app</span></td></tr>
        <tr><td style="padding:24px;">
          <h1 style="margin:0 0 12px;font-size:20px;">${escapeHtml(copy.heading)}</h1>
          <p style="margin:0 0 18px;font-size:14px;line-height:1.55;color:#3E4B44;">${escapeHtml(copy.body)}</p>
          <a href="${escapeHtml(params.manageUrl)}" style="display:inline-block;background:#0B3B2A;color:#FFFFFF;font-weight:700;font-size:14px;text-decoration:none;padding:11px 18px;border-radius:8px;">${escapeHtml(copy.cta)}</a>
          <p style="margin:20px 0 0;font-size:12px;color:#6B7670;">${escapeHtml(copy.ignore)}</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`;

  const text = `${copy.heading}\n\n${copy.body}\n\n${copy.cta}: ${params.manageUrl}\n\n${copy.ignore}`;
  return { subject: copy.subject, html, text };
}
