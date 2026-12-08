import type { EnrichedTournament } from '../types';
import type { AudienceTag, SavedFilters, SponsorRow, SubscriberRole } from './types';

function parseStringArray(raw: string | null): { valid: boolean; values: string[] | null } {
  if (raw === null || raw.trim() === '') return { valid: true, values: null };
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return { valid: false, values: null };
    const cleaned = parsed
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      .map((v) => v.trim().toLowerCase());
    // Fail closed if non-null targeting column is empty or malformed
    if (cleaned.length === 0) return { valid: false, values: null };
    return { valid: true, values: cleaned };
  } catch {
    return { valid: false, values: null };
  }
}

export function deriveSubscriberAudiences(
  filters: SavedFilters,
  role: SubscriberRole | null,
): Set<AudienceTag> {
  const tags = new Set<AudienceTag>();
  if (filters.birthYear !== null || (filters.category !== null && filters.category !== 'open')) {
    tags.add('youth');
  }
  if (filters.includeOpen || filters.category === 'open') {
    tags.add('open');
  }
  if (filters.eloOnly) {
    tags.add('fide');
  }
  if (role) {
    tags.add(role);
  }
  return tags;
}

export function selectSponsorForSubscriber(
  sponsors: SponsorRow[],
  matchedTournaments: EnrichedTournament[],
  filters: SavedFilters,
  role: SubscriberRole | null,
  todayISO: string,
): SponsorRow | null {
  const matchedProvinces = new Set(
    matchedTournaments.map((t) => t.province.trim().toLowerCase()).filter(Boolean),
  );
  const audienceTags = deriveSubscriberAudiences(filters, role);

  const candidates: Array<{ sponsor: SponsorRow; specificity: number }> = [];

  for (const s of sponsors) {
    if (s.active !== 1) continue;
    if (s.start_date > todayISO || s.end_date < todayISO) continue;

    const provs = parseStringArray(s.provinces_json);
    if (!provs.valid) continue;
    if (provs.values && !provs.values.some((p) => matchedProvinces.has(p))) {
      continue;
    }

    const auds = parseStringArray(s.audiences_json);
    if (!auds.valid) continue;
    if (auds.values && !auds.values.some((a) => audienceTags.has(a as AudienceTag))) {
      continue;
    }

    const specificity = (provs.values ? 1 : 0) + (auds.values ? 1 : 0);
    candidates.push({ sponsor: s, specificity });
  }

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    if (b.sponsor.priority !== a.sponsor.priority) return b.sponsor.priority - a.sponsor.priority;
    if (b.specificity !== a.specificity) return b.specificity - a.specificity;
    return b.sponsor.id - a.sponsor.id;
  });

  return candidates[0].sponsor;
}
