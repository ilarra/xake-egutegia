import type { LiveContestSnapshot, LiveSource } from '../types';
import { fetchChessResultsSnapshot } from './chess-results';
import { fetchInfo64Snapshot } from './info64';

export async function fetchLiveContestSnapshot(input: {
  source: LiveSource;
  dateEnd: string;
  todayISO: string;
  cachedTotalRounds?: number | null;
  cachedRound?: number;
  nowIso: string;
  fetchHtml?: (url: string) => Promise<string>;
}): Promise<{ snapshot: LiveContestSnapshot; declaredTotalRounds: number | null }> {
  if (input.source.provider === 'info64') {
    return fetchInfo64Snapshot({
      sourceUrl: input.source.sourceUrl,
      dateEnd: input.dateEnd,
      todayISO: input.todayISO,
      cachedRound: input.cachedRound,
      nowIso: input.nowIso,
      fetchHtml: input.fetchHtml,
    });
  }
  return fetchChessResultsSnapshot({
    sourceUrl: input.source.sourceUrl,
    dateEnd: input.dateEnd,
    todayISO: input.todayISO,
    cachedTotalRounds: input.cachedTotalRounds,
    cachedRound: input.cachedRound,
    nowIso: input.nowIso,
    fetchHtml: input.fetchHtml,
  });
}
