import { SITE_CONFIG } from '../config';
import { safeHttpUrl } from '../newsletter/digest';
import {
  formatCurrentParticipants,
  formatSectionsText,
  normalizeChessResultsUrl,
  summarizeBirthYears,
} from '../stats';
import {
  escapeHtml,
  localizedEloText,
  localizedRegistration,
  localizedTimeControl,
} from '../text';
import type { Lang, Tournament } from '../types';
import type { AlertTrigger, ContestAlertEvent } from './types';

function formatTournamentWhenWhere(t: Tournament): string {
  const dates = t.date_end && t.date_end !== t.date_start ? `${t.date_start} – ${t.date_end}` : t.date_start;
  const withTime = t.time_start ? `${dates} · ${t.time_start}` : dates;
  return `${withTime} · ${t.town} (${t.province})`;
}

export function formatAlertTriggerLabels(triggers: AlertTrigger[], lang: Lang): string[] {
  const labels: Record<Lang, Record<AlertTrigger, string>> = {
    eu: {
      registration: 'Izen-ematea irekitzean, oinarriak argitaratzean edo epea ixtear dagoenean',
      roster: 'Parte-hartzaileen zerrenda edo Chess-Results argitaratzean',
      details: 'Ordutegia, lekua, ELOa edo mailen datuak baieztatzean',
    },
    es: {
      registration: 'Cuando se abra la inscripción, salgan las bases o falte poco para cerrar',
      roster: 'Cuando se publique la lista de participantes o Chess-Results',
      details: 'Cuando se confirmen horario, lugar, ELO o categorías',
    },
  };
  return triggers.map((tr) => labels[lang][tr]);
}

function renderEmailShell(params: {
  lang: Lang;
  preheader: string;
  headerSub: string;
  bodyHtml: string;
  footerHtml: string;
  siteUrl: string;
}): string {
  const { lang, preheader, headerSub, bodyHtml, footerHtml, siteUrl } = params;
  return `<!doctype html>
<html lang="${lang}">
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /></head>
<body style="margin:0;padding:0;background:#F6F3EC;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#16201B;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(preheader)}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#F6F3EC;padding:24px 12px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:580px;background:#FFFFFF;border:1px solid #E5DFD3;border-radius:14px;overflow:hidden;">
        <tr><td style="background:#0B3B2A;color:#FFFFFF;padding:18px 24px;">
          <a href="${escapeHtml(siteUrl)}" style="color:#FFFFFF;font-size:20px;font-weight:800;text-decoration:none;">xake<span style="color:#F5B841;">.app</span></a>
          <div style="font-size:13px;color:#D5E5DC;margin-top:4px;">${escapeHtml(headerSub)}</div>
        </td></tr>
        <tr><td style="padding:24px;">
          ${bodyHtml}
        </td></tr>
        <tr><td style="background:#FAF8F3;border-top:1px solid #E8E3D8;padding:16px 24px;font-size:12px;color:#5B6760;line-height:1.6;">
          ${footerHtml}
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

export function renderAlertConfirmationEmail(params: {
  lang: Lang;
  tournament: Tournament;
  triggers: AlertTrigger[];
  confirmUrl: string;
  siteUrl: string;
}): { subject: string; html: string; text: string } {
  const lang: Lang = params.lang === 'es' ? 'es' : 'eu';
  const siteUrl = params.siteUrl.replace(/\/$/, '');
  const { tournament: t, triggers, confirmUrl } = params;
  const triggerLabels = formatAlertTriggerLabels(triggers, lang);
  const whenWhere = formatTournamentWhenWhere(t);

  const copy =
    lang === 'eu'
      ? {
          subject: `Baieztatu abisuak: ${t.title} · xake.app`,
          headerSub: 'Txapelketa honetarako abisuak',
          heading: 'Baieztatu txapelketako abisuak',
          intro: `Egin klik beheko botoian <strong>${escapeHtml(t.title)}</strong> (${escapeHtml(whenWhere)}) txapelketan aukeratu dituzun nobedadeak daudenean mezu bat jasotzeko:`,
          selectedTitle: 'Aukeratutako abisuak:',
          stopNote: 'Hau ez da asteko buletinaren harpidetza, txapelketa bakar honetarako abisua baizik. Txapelketa hastean automatikoki etengo da.',
          cta: 'Baieztatu abisuak',
          ignore: 'Ez baduzu eskaera hau egin, ez ikusiarena egin mezu honi.',
          privacy: 'Pribatutasuna',
        }
      : {
          subject: `Confirma tus avisos: ${t.title} · xake.app`,
          headerSub: 'Alertas para este torneo',
          heading: 'Confirma las alertas del torneo',
          intro: `Haz clic en el botón para confirmar tu correo y recibir avisos cuando haya novedades de <strong>${escapeHtml(t.title)}</strong> (${escapeHtml(whenWhere)}):`,
          selectedTitle: 'Alertas elegidas:',
          stopNote: 'Esto no te suscribe al boletín semanal, solo a alertas de este torneo. Se detendrán automáticamente cuando empiece.',
          cta: 'Confirmar alertas',
          ignore: 'Si no solicitaste estas alertas, puedes ignorar este mensaje.',
          privacy: 'Privacidad',
        };

  const listHtml = triggerLabels
    .map((lbl) => `<li style="margin:4px 0;color:#2E3B34;">${escapeHtml(lbl)}</li>`)
    .join('');

  const bodyHtml = `
    <h1 style="margin:0 0 12px;font-size:20px;line-height:1.25;">${escapeHtml(copy.heading)}</h1>
    <p style="margin:0 0 14px;font-size:14px;line-height:1.55;color:#3E4B44;">${copy.intro}</p>
    <div style="margin:0 0 18px;padding:12px 14px;background:#FAF8F3;border:1px solid #E8E3D8;border-radius:10px;">
      <div style="font-size:13px;font-weight:700;color:#16201B;margin-bottom:6px;">${escapeHtml(copy.selectedTitle)}</div>
      <ul style="margin:0;padding-left:18px;font-size:13px;line-height:1.5;">${listHtml}</ul>
    </div>
    <a href="${escapeHtml(confirmUrl)}" style="display:inline-block;background:#D98A1C;color:#16201B;font-weight:700;font-size:14px;text-decoration:none;padding:11px 18px;border-radius:8px;">${escapeHtml(copy.cta)}</a>
    <p style="margin:16px 0 0;font-size:12px;line-height:1.5;color:#5B6760;">${escapeHtml(copy.stopNote)}</p>
  `;

  const footerHtml = `${escapeHtml(copy.ignore)} · <a href="${escapeHtml(`${siteUrl}/privacy`)}" style="color:#0B3B2A;">${escapeHtml(copy.privacy)}</a>`;
  const html = renderEmailShell({
    lang,
    preheader: `${t.title} — ${copy.heading}`,
    headerSub: copy.headerSub,
    bodyHtml,
    footerHtml,
    siteUrl,
  });

  const text = [
    copy.heading,
    '',
    `${t.title} (${whenWhere})`,
    '',
    copy.selectedTitle,
    ...triggerLabels.map((lbl) => `- ${lbl}`),
    '',
    `${copy.cta}: ${confirmUrl}`,
    '',
    copy.stopNote,
    copy.ignore,
  ].join('\n');

  return { subject: copy.subject, html, text };
}

export function renderAlertManageLinkEmail(params: {
  lang: Lang;
  tournament: Tournament;
  manageUrl: string;
  unsubscribeUrl: string;
  siteUrl: string;
}): { subject: string; html: string; text: string } {
  const lang: Lang = params.lang === 'es' ? 'es' : 'eu';
  const siteUrl = params.siteUrl.replace(/\/$/, '');
  const { tournament: t, manageUrl, unsubscribeUrl } = params;

  const copy =
    lang === 'eu'
      ? {
          subject: `Kudeatu zure abisuak: ${t.title} · xake.app`,
          headerSub: 'Txapelketako abisuak',
          heading: 'Dagoeneko aktibo dituzu txapelketa honetarako abisuak',
          body: `${t.title} txapelketarako abisuak aldatzeko edo bertan behera uzteko, erabili esteka pribatu hau:`,
          cta: 'Kudeatu abisuak',
          unsub: 'Utzi abisuak jasotzeari',
          ignore: 'Ez baduzu eskaera hau egin, ez duzu ezer egin behar.',
        }
      : {
          subject: `Gestiona tus alertas: ${t.title} · xake.app`,
          headerSub: 'Alertas del torneo',
          heading: 'Ya tienes alertas activas para este torneo',
          body: `Para cambiar qué avisos recibes sobre ${t.title} o desactivarlos, usa este enlace privado:`,
          cta: 'Gestionar alertas',
          unsub: 'Dejar de recibir alertas',
          ignore: 'Si no solicitaste este enlace, puedes ignorar este mensaje.',
        };

  const bodyHtml = `
    <h1 style="margin:0 0 12px;font-size:20px;line-height:1.25;">${escapeHtml(copy.heading)}</h1>
    <p style="margin:0 0 18px;font-size:14px;line-height:1.55;color:#3E4B44;">${escapeHtml(copy.body)}</p>
    <a href="${escapeHtml(manageUrl)}" style="display:inline-block;background:#0B3B2A;color:#FFFFFF;font-weight:700;font-size:14px;text-decoration:none;padding:11px 18px;border-radius:8px;">${escapeHtml(copy.cta)}</a>
  `;

  const footerHtml = `<a href="${escapeHtml(unsubscribeUrl)}" style="color:#0B3B2A;">${escapeHtml(copy.unsub)}</a> · ${escapeHtml(copy.ignore)}`;
  const html = renderEmailShell({
    lang,
    preheader: copy.heading,
    headerSub: copy.headerSub,
    bodyHtml,
    footerHtml,
    siteUrl,
  });

  const text = `${copy.heading}\n\n${copy.body}\n\n${copy.cta}: ${manageUrl}\n${copy.unsub}: ${unsubscribeUrl}\n\n${copy.ignore}`;
  return { subject: copy.subject, html, text };
}

interface AlertBullet {
  title: string;
  detail: string;
}

function buildUpdateBullets(t: Tournament, events: ContestAlertEvent[], lang: Lang): AlertBullet[] {
  const bullets: AlertBullet[] = [];
  const seenKinds = new Set<string>();
  const regText = localizedRegistration(t, lang);
  const regUrl = t.registration_url ? safeHttpUrl(t.registration_url, '') : '';
  const basesUrl = t.bases_url ? safeHttpUrl(t.bases_url, '') : '';
  const crUrl = normalizeChessResultsUrl(t.chess_results_url);
  const liveUrl = t.live_url ? safeHttpUrl(t.live_url, '') : '';
  const regUrlExtra = regUrl && (!regText || !regText.includes(regUrl)) ? regUrl : '';

  for (const ev of events) {
    if (seenKinds.has(ev.kind)) continue;
    seenKinds.add(ev.kind);

    switch (ev.kind) {
      case 'reg_open_reached':
      case 'reg_opened':
        bullets.push({
          title: lang === 'eu' ? 'Izen-ematea zabaldu da' : 'Inscripción abierta',
          detail: [
            t.reg_deadline
              ? lang === 'eu'
                ? `Muga-data: ${t.reg_deadline}`
                : `Fecha límite: ${t.reg_deadline}`
              : '',
            regText || '',
            regUrlExtra,
          ]
            .filter(Boolean)
            .join(' · '),
        });
        break;

      case 'reg_link_published':
        bullets.push({
          title: lang === 'eu' ? 'Izen-emateko esteka argitaratu da' : 'Enlace de inscripción publicado',
          detail: [regText || '', regUrlExtra].filter(Boolean).join(' · '),
        });
        break;

      case 'reg_info_published':
        bullets.push({
          title: lang === 'eu' ? 'Izen-emateko argibideak gehitu dira' : 'Instrucciones de inscripción publicadas',
          detail: regText || '',
        });
        break;

      case 'bases_published':
        bullets.push({
          title: lang === 'eu' ? 'Txapelketako oinarriak argitaratu dira' : 'Bases del torneo publicadas',
          detail: basesUrl || '',
        });
        break;

      case 'reg_deadline_published':
        bullets.push({
          title: lang === 'eu' ? 'Izen-ematearen muga-data zehaztu da' : 'Fecha límite de inscripción confirmada',
          detail: t.reg_deadline || '',
        });
        break;

      case 'reg_closing_soon':
        bullets.push({
          title: lang === 'eu' ? 'Izen-ematea ixtear dago' : 'La inscripción cierra pronto',
          detail:
            lang === 'eu'
              ? `Azken eguna: ${t.reg_deadline || ''}`
              : `Último día: ${t.reg_deadline || ''}`,
        });
        break;

      case 'roster_published': {
        const fs = t.field_stats;
        const bits: string[] = [];
        if (fs && fs.participants_count > 0) {
          bits.push(formatCurrentParticipants(fs.participants_count, fs.participants_unit, lang, false));
          if (fs.sections && fs.sections.length >= 2) {
            bits.push(formatSectionsText(fs.sections, lang));
          }
          if (fs.birth_years) {
            const summary = summarizeBirthYears(fs.birth_years, Number(t.date_start.slice(0, 4)) || 2026);
            if (summary.knownTotal > 0) {
              const youthPreview = summary.entries
                .filter(([yr]) => yr >= 2008)
                .map(([yr, cnt]) => `${yr}: ${cnt}`)
                .join(' · ');
              if (youthPreview) {
                bits.push(youthPreview);
              }
            }
          }
        }
        if (crUrl) bits.push(crUrl);
        bullets.push({
          title: lang === 'eu' ? 'Parte-hartzaileen zerrenda argitaratu da' : 'Lista de participantes publicada',
          detail: bits.filter(Boolean).join(' · '),
        });
        break;
      }

      case 'chess_results_linked':
        bullets.push({
          title: lang === 'eu' ? 'Chess-Results orria lotu da' : 'Enlace oficial en Chess-Results publicado',
          detail: crUrl || '',
        });
        break;

      case 'details_confirmed': {
        const parts: string[] = [];
        if (t.elo_rated !== null) {
          parts.push(localizedEloText(t, lang));
        }
        if (t.min_birth_year || t.max_birth_year) {
          const range =
            t.min_birth_year && t.max_birth_year
              ? `${t.min_birth_year}–${t.max_birth_year}`
              : t.min_birth_year
                ? `>= ${t.min_birth_year}`
                : `<= ${t.max_birth_year}`;
          parts.push(range);
        }
        bullets.push({
          title: lang === 'eu' ? 'ELOa eta mailak baieztatu dira' : 'ELO y categorías confirmados',
          detail: parts.join(' · '),
        });
        break;
      }

      case 'schedule_or_venue_added': {
        const parts: string[] = [];
        if (t.time_start) {
          parts.push(t.time_end ? `${t.time_start}–${t.time_end}` : t.time_start);
        }
        if (t.location) parts.push(t.location);
        if (t.fee) parts.push(t.fee);
        const tc = localizedTimeControl(t.time_control, lang);
        if (tc) parts.push(tc);
        bullets.push({
          title: lang === 'eu' ? 'Ordutegia edo tokia eguneratu da' : 'Horario o lugar actualizado',
          detail: parts.join(' · '),
        });
        break;
      }

      case 'live_url_published':
        bullets.push({
          title: lang === 'eu' ? 'Zuzeneko partiden esteka argitaratu da' : 'Enlace de retransmisión en directo publicado',
          detail: liveUrl || '',
        });
        break;
    }
  }

  return bullets;
}

export function renderContestUpdateAlertEmail(params: {
  lang: Lang;
  tournament: Tournament;
  events: ContestAlertEvent[];
  manageToken: string;
  siteUrl: string;
}): { subject: string; html: string; text: string; headers: Record<string, string> } {
  const lang: Lang = params.lang === 'es' ? 'es' : 'eu';
  const siteUrl = params.siteUrl.replace(/\/$/, '');
  const { tournament: t, events, manageToken } = params;
  const detailUrl = `${siteUrl}/t/${encodeURIComponent(t.slug)}`;
  const manageUrl = `${detailUrl}?alert_token=${encodeURIComponent(manageToken)}#detail-alerts`;
  const unsubscribeUrl = `${siteUrl}/api/contest-alerts/unsubscribe?token=${encodeURIComponent(manageToken)}`;
  const privacyUrl = `${siteUrl}/privacy`;
  const whenWhere = formatTournamentWhenWhere(t);
  const bullets = buildUpdateBullets(t, events, lang);

  const primaryKind = events[0]?.kind;
  let subjectActionEu = 'Nobedadeak txapelketan';
  let subjectActionEs = 'Novedades en el torneo';
  if (events.length === 1) {
    if (primaryKind === 'roster_published') {
      subjectActionEu = 'Parte-hartzaileak argitaratuta';
      subjectActionEs = 'Participantes publicados';
    } else if (primaryKind === 'reg_open_reached' || primaryKind === 'reg_opened') {
      subjectActionEu = 'Izen-ematea zabalik';
      subjectActionEs = 'Inscripción abierta';
    } else if (primaryKind === 'reg_link_published') {
      subjectActionEu = 'Izen-emateko esteka argitaratuta';
      subjectActionEs = 'Enlace de inscripción publicado';
    } else if (primaryKind === 'reg_closing_soon') {
      subjectActionEu = 'Izen-ematea ixtear';
      subjectActionEs = 'Cierre de inscripción próximo';
    } else if (primaryKind === 'bases_published') {
      subjectActionEu = 'Oinarriak argitaratuta';
      subjectActionEs = 'Bases publicadas';
    }
  }

  const subject =
    lang === 'eu'
      ? `${subjectActionEu}: ${t.title} · xake.app`
      : `${subjectActionEs}: ${t.title} · xake.app`;

  const copy =
    lang === 'eu'
      ? {
          headerSub: 'Txapelketako abisua',
          heading: t.title,
          intro: 'Jarraitzen ari zaren txapelketa honetan informazio berria argitaratu da:',
          cta: 'Ikusi txapelketaren fitxa →',
          manage: 'Kudeatu abisuak',
          unsubscribe: 'Utzi txapelketa hau jarraitzeari',
          privacy: 'Pribatutasuna',
          autoStop: 'Txapelketa hastean abisu hauek automatikoki etengo dira.',
          footerClub: 'Zure klubeko txapelketa bidali',
        }
      : {
          headerSub: 'Alerta del torneo',
          heading: t.title,
          intro: 'Se ha publicado nueva información en este torneo que estás siguiendo:',
          cta: 'Ver ficha del torneo →',
          manage: 'Gestionar alertas',
          unsubscribe: 'Dejar de seguir este torneo',
          privacy: 'Privacidad',
          autoStop: 'Estas alertas se detendrán automáticamente cuando empiece el torneo.',
          footerClub: 'Enviar torneo de tu club',
        };

  const bulletsHtml = bullets
    .map(
      (b) => `<li style="margin:0 0 10px;">
        <div style="font-weight:700;font-size:14px;color:#16201B;">${escapeHtml(b.title)}</div>
        ${b.detail ? `<div style="font-size:13px;color:#3E4B44;line-height:1.45;margin-top:2px;word-break:break-word;">${escapeHtml(b.detail)}</div>` : ''}
      </li>`,
    )
    .join('');

  const bodyHtml = `
    <div style="font-size:13px;font-weight:600;color:#0E4A33;margin-bottom:4px;">${escapeHtml(whenWhere)}</div>
    <h1 style="margin:0 0 10px;font-size:20px;line-height:1.25;color:#16201B;">${escapeHtml(copy.heading)}</h1>
    <p style="margin:0 0 14px;font-size:14px;line-height:1.5;color:#3E4B44;">${escapeHtml(copy.intro)}</p>
    <div style="margin:0 0 20px;padding:14px 16px;background:#FAF8F3;border:1px solid #E8E3D8;border-radius:10px;">
      <ul style="margin:0;padding-left:18px;">${bulletsHtml}</ul>
    </div>
    <a href="${escapeHtml(detailUrl)}" style="display:inline-block;background:#125A3E;color:#FFFFFF;font-weight:700;font-size:14px;text-decoration:none;padding:11px 18px;border-radius:8px;">${escapeHtml(copy.cta)}</a>
    <p style="margin:16px 0 0;font-size:12px;color:#5B6760;">${escapeHtml(copy.autoStop)}</p>
  `;

  const footerHtml = `
    <div style="margin-bottom:6px;">
      <a href="${escapeHtml(manageUrl)}" style="color:#0B3B2A;font-weight:600;margin-right:14px;">${escapeHtml(copy.manage)}</a>
      <a href="${escapeHtml(unsubscribeUrl)}" style="color:#0B3B2A;margin-right:14px;">${escapeHtml(copy.unsubscribe)}</a>
      <a href="${escapeHtml(privacyUrl)}" style="color:#5B6760;">${escapeHtml(copy.privacy)}</a>
    </div>
    <div><a href="mailto:${escapeHtml(SITE_CONFIG.submissionEmail)}" style="color:#0B3B2A;">${escapeHtml(copy.footerClub)}</a></div>
  `;

  const html = renderEmailShell({
    lang,
    preheader: `${t.title} — ${bullets.map((b) => b.title).join(', ')}`,
    headerSub: copy.headerSub,
    bodyHtml,
    footerHtml,
    siteUrl,
  });

  const textLines = [
    `${t.title} (${whenWhere})`,
    '',
    copy.intro,
    ...bullets.map((b) => (b.detail ? `- ${b.title}: ${b.detail}` : `- ${b.title}`)),
    '',
    `${copy.cta} ${detailUrl}`,
    '',
    copy.autoStop,
    `${copy.manage}: ${manageUrl}`,
    `${copy.unsubscribe}: ${unsubscribeUrl}`,
  ];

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
