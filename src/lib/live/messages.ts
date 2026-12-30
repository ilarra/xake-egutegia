import type { Lang } from '../types';
import { normalizePlayerKey } from './sources';
import type { LiveContestSnapshot, LiveEventType, LivePushPayload } from './types';

export interface BuildLivePushPayloadInput {
  slug: string;
  sectionKey: string;
  sectionLabel?: string | null;
  title: string;
  lang: Lang;
  eventType: LiveEventType;
  round: number;
  snapshot: LiveContestSnapshot;
  pinnedPlayerKey?: string | null;
  pinnedPlayerName?: string | null;
}

export function buildLivePushPayload(input: BuildLivePushPayloadInput): LivePushPayload {
  const isMultiSection = input.sectionKey !== 'main';
  const trimmedLabel = input.sectionLabel?.trim() || '';
  const baseTitle =
    isMultiSection && trimmedLabel ? `${input.title} (${trimmedLabel})` : input.title;
  const search = new URLSearchParams();
  if (isMultiSection) {
    search.set('section', input.sectionKey);
  }
  search.set('from', 'push');
  search.set('push_event', input.eventType);
  const url = `/t/${input.slug}?${search.toString()}#live`;
  const tag = `live:${input.slug}:${input.sectionKey}`;
  const targetKey = input.pinnedPlayerKey ? normalizePlayerKey(input.pinnedPlayerKey) : '';

  if (input.eventType === 'final_standings') {
    const title =
      input.lang === 'eu'
        ? `${baseTitle} — Sailkapen finala`
        : `${baseTitle} — Clasificación final`;
    if (targetKey) {
      const standing = input.snapshot.standings.find(
        (row) => normalizePlayerKey(row.playerKey) === targetKey,
      );
      if (standing) {
        return {
          title,
          body: `#${standing.pos} ${standing.name} (${standing.points} pt)`,
          url,
          tag,
        };
      }
    }
    const playerCount = input.snapshot.standings.length;
    const body =
      input.lang === 'eu'
        ? `Sailkapen finala prest (${playerCount} jokalari)`
        : `Clasificación final lista (${playerCount} jugadores)`;
    return { title, body, url, tag };
  }

  const title = `${baseTitle} — R${input.round}`;
  if (targetKey) {
    const pairing = input.snapshot.pairings.find(
      (row) =>
        normalizePlayerKey(row.whiteKey) === targetKey ||
        (row.blackKey !== null && normalizePlayerKey(row.blackKey) === targetKey),
    );
    if (pairing) {
      if (pairing.isBye || pairing.blackName === null) {
        const byeWord = input.lang === 'eu' ? 'Atsedena' : 'Descanso';
        return {
          title,
          body: `${pairing.whiteName} (${pairing.whitePoints}) — ${byeWord}`,
          url,
          tag,
        };
      }
      const isWhite = normalizePlayerKey(pairing.whiteKey) === targetKey;
      const blackPts = pairing.blackPoints !== null ? ` (${pairing.blackPoints})` : '';
      const matchup = `${pairing.whiteName} (${pairing.whitePoints}) vs ${pairing.blackName}${blackPts}`;
      const body =
        input.lang === 'eu'
          ? `${pairing.board}. mahaia (${isWhite ? 'Zuriak' : 'Beltzak'}): ${matchup}`
          : `Mesa ${pairing.board} (${isWhite ? 'Blancas' : 'Negras'}): ${matchup}`;
      return { title, body, url, tag };
    }
  }

  const boardCount = input.snapshot.pairings.filter(
    (row) => !row.isBye && row.blackName !== null,
  ).length;
  const body =
    input.lang === 'eu'
      ? `${input.round}. txandako parekatzeak prest (${boardCount} mahai)`
      : `Emparejamientos de la ronda ${input.round} listos (${boardCount} mesas)`;
  return { title, body, url, tag };
}
