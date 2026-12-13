import defaultCommunitiesData from '../../data/communities.json';
import type { D1LikeDatabase } from '../newsletter/types';
import { validateChannelFilters, validateChannelInput } from './matcher';
import type {
  ChannelRole,
  CommunityChannel,
  CommunityChannelInput,
  CommunityLang,
  CommunityPostKind,
  CommunityPublishLogRow,
} from './types';

interface RawChannelRow {
  id: string;
  community_id: string;
  community_name: string;
  name: string;
  description: string;
  role: string;
  lang: string;
  filters_json: string;
  lookahead_days: number;
  closing_soon_days: number;
  enabled: number;
  sort_order: number;
  external_target: string | null;
  created_at: string;
  updated_at: string;
}

function mapChannelRow(row: RawChannelRow): CommunityChannel {
  let rawFilters: unknown = {};
  try {
    rawFilters = JSON.parse(row.filters_json);
  } catch {
    rawFilters = {};
  }
  const role: ChannelRole = row.role === 'announcement' ? 'announcement' : 'subgroup';
  const lang: CommunityLang =
    row.lang === 'es' ? 'es' : row.lang === 'bilingual' ? 'bilingual' : 'eu';

  return {
    id: row.id,
    communityId: row.community_id,
    communityName: row.community_name,
    name: row.name,
    description: row.description || '',
    role,
    lang,
    filters: validateChannelFilters(rawFilters),
    lookaheadDays: Number(row.lookahead_days) || 21,
    closingSoonDays: Number(row.closing_soon_days) || 5,
    enabled: Boolean(row.enabled),
    sortOrder: Number(row.sort_order ?? 100),
    externalTarget: row.external_target || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function seedDefaultChannelsIfEmpty(db: D1LikeDatabase, nowIso: string): Promise<void> {
  const countRow = await db.prepare('SELECT COUNT(*) AS cnt FROM community_channels').first<{ cnt: number }>();
  if (Number(countRow?.cnt || 0) > 0) return;

  const seeds = Array.isArray(defaultCommunitiesData) ? defaultCommunitiesData : [];
  for (const item of seeds) {
    const parsed = validateChannelInput(item);
    if (!parsed.ok) continue;
    const ch = parsed.data;
    await db
      .prepare(
        `INSERT OR IGNORE INTO community_channels (
          id, community_id, community_name, name, description, role, lang,
          filters_json, lookahead_days, closing_soon_days, enabled, sort_order,
          external_target, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        ch.id,
        ch.communityId,
        ch.communityName,
        ch.name,
        ch.description,
        ch.role,
        ch.lang,
        JSON.stringify(ch.filters),
        ch.lookaheadDays,
        ch.closingSoonDays,
        ch.enabled ? 1 : 0,
        ch.sortOrder,
        ch.externalTarget,
        nowIso,
        nowIso,
      )
      .run();
  }
}

export async function listCommunityChannels(
  db: D1LikeDatabase,
  nowIso: string,
  includeDisabled: boolean = false,
): Promise<CommunityChannel[]> {
  await seedDefaultChannelsIfEmpty(db, nowIso);
  const sql = includeDisabled
    ? 'SELECT * FROM community_channels ORDER BY community_name ASC, sort_order ASC, name ASC'
    : 'SELECT * FROM community_channels WHERE enabled = 1 ORDER BY community_name ASC, sort_order ASC, name ASC';
  const res = await db.prepare(sql).all<RawChannelRow>();
  return res.results.map(mapChannelRow);
}

export async function findCommunityChannelById(
  db: D1LikeDatabase,
  id: string,
): Promise<CommunityChannel | null> {
  const row = await db
    .prepare('SELECT * FROM community_channels WHERE id = ?')
    .bind(id)
    .first<RawChannelRow>();
  return row ? mapChannelRow(row) : null;
}

export async function upsertCommunityChannel(
  db: D1LikeDatabase,
  input: CommunityChannelInput,
  nowIso: string,
): Promise<CommunityChannel> {
  await db
    .prepare(
      `INSERT INTO community_channels (
        id, community_id, community_name, name, description, role, lang,
        filters_json, lookahead_days, closing_soon_days, enabled, sort_order,
        external_target, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        community_id = excluded.community_id,
        community_name = excluded.community_name,
        name = excluded.name,
        description = excluded.description,
        role = excluded.role,
        lang = excluded.lang,
        filters_json = excluded.filters_json,
        lookahead_days = excluded.lookahead_days,
        closing_soon_days = excluded.closing_soon_days,
        enabled = excluded.enabled,
        sort_order = excluded.sort_order,
        external_target = excluded.external_target,
        updated_at = excluded.updated_at`,
    )
    .bind(
      input.id,
      input.communityId,
      input.communityName,
      input.name,
      input.description,
      input.role,
      input.lang,
      JSON.stringify(input.filters),
      input.lookaheadDays,
      input.closingSoonDays,
      input.enabled ? 1 : 0,
      input.sortOrder,
      input.externalTarget,
      nowIso,
      nowIso,
    )
    .run();

  const saved = await findCommunityChannelById(db, input.id);
  if (!saved) {
    throw new Error(`Failed to reload community channel ${input.id} after upsert`);
  }
  return saved;
}

export async function deleteCommunityChannel(db: D1LikeDatabase, id: string): Promise<boolean> {
  const res = await db.prepare('DELETE FROM community_channels WHERE id = ?').bind(id).run();
  return Number(res.meta?.changes ?? 0) > 0;
}

export async function listPublishLogsForChannels(
  db: D1LikeDatabase,
  channelIds: string[],
): Promise<Map<string, Map<string, CommunityPublishLogRow>>> {
  const out = new Map<string, Map<string, CommunityPublishLogRow>>();
  if (channelIds.length === 0) return out;

  const placeholders = channelIds.map(() => '?').join(',');
  const res = await db
    .prepare(`SELECT * FROM community_publish_log WHERE channel_id IN (${placeholders})`)
    .bind(...channelIds)
    .all<CommunityPublishLogRow>();

  for (const row of res.results) {
    let byPostKey = out.get(row.channel_id);
    if (!byPostKey) {
      byPostKey = new Map<string, CommunityPublishLogRow>();
      out.set(row.channel_id, byPostKey);
    }
    byPostKey.set(row.post_key, row);
  }
  return out;
}

export function dedupeSlugList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item === 'string') {
      const s = item.trim();
      if (s && s.length <= 140) seen.add(s);
    }
  }
  return Array.from(seen);
}

export function extractSlugsFromMessageText(messageText: string): string[] {
  const seen = new Set<string>();
  const re = /\/t\/([a-z0-9-]+)/gi;
  for (const match of messageText.matchAll(re)) {
    const slug = (match[1] || '').trim().toLowerCase();
    if (slug && slug.length <= 140) {
      seen.add(slug);
    }
  }
  return Array.from(seen);
}

export function extractSlugsFromLogRow(
  row: Pick<CommunityPublishLogRow, 'slug' | 'included_slugs_json' | 'message_text'>,
): string[] {
  if (row.included_slugs_json) {
    try {
      const parsed = dedupeSlugList(JSON.parse(row.included_slugs_json));
      if (parsed.length > 0) return parsed;
    } catch {
      // fall through
    }
  }
  if (row.slug && row.slug.trim()) {
    return [row.slug.trim()];
  }
  return extractSlugsFromMessageText(row.message_text || '');
}

export async function listPublishedSlugsForChannel(
  db: D1LikeDatabase,
  channelId: string,
  excludePostKey?: string,
): Promise<Map<string, string>> {
  const res = await db
    .prepare(
      `SELECT post_key, slug, included_slugs_json, message_text
       FROM community_publish_log
       WHERE channel_id = ? AND status = 'published'`,
    )
    .bind(channelId)
    .all<Pick<CommunityPublishLogRow, 'post_key' | 'slug' | 'included_slugs_json' | 'message_text'>>();

  const out = new Map<string, string>();
  for (const row of res.results) {
    if (excludePostKey && row.post_key === excludePostKey) continue;
    for (const s of extractSlugsFromLogRow(row)) {
      if (!out.has(s)) {
        out.set(s, row.post_key);
      }
    }
  }
  return out;
}

export async function recordCommunityPublish(
  db: D1LikeDatabase,
  input: {
    channelId: string;
    postKey: string;
    postKind: CommunityPostKind;
    slug: string | null;
    includedSlugs?: string[];
    messageText: string;
    status: 'published' | 'skipped';
    transport: string;
    externalMessageId?: string | null;
    nowIso: string;
  },
): Promise<CommunityPublishLogRow> {
  const dedupedSlugs = dedupeSlugList(input.includedSlugs);
  const includedSlugsJson = dedupedSlugs.length > 0 ? JSON.stringify(dedupedSlugs) : null;

  await db
    .prepare(
      `INSERT INTO community_publish_log (
        channel_id, post_key, post_kind, slug, included_slugs_json, message_text,
        status, transport, external_message_id, published_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(channel_id, post_key) DO UPDATE SET
        post_kind = excluded.post_kind,
        slug = excluded.slug,
        included_slugs_json = excluded.included_slugs_json,
        message_text = excluded.message_text,
        status = excluded.status,
        transport = excluded.transport,
        external_message_id = excluded.external_message_id,
        published_at = excluded.published_at`,
    )
    .bind(
      input.channelId,
      input.postKey,
      input.postKind,
      input.slug,
      includedSlugsJson,
      input.messageText,
      input.status,
      input.transport,
      input.externalMessageId ?? null,
      input.nowIso,
    )
    .run();

  const row = await db
    .prepare('SELECT * FROM community_publish_log WHERE channel_id = ? AND post_key = ?')
    .bind(input.channelId, input.postKey)
    .first<CommunityPublishLogRow>();
  if (!row) {
    throw new Error(`Failed to reload community_publish_log (${input.channelId}, ${input.postKey})`);
  }
  return row;
}

export async function deleteCommunityPublish(
  db: D1LikeDatabase,
  channelId: string,
  postKey: string,
): Promise<boolean> {
  const res = await db
    .prepare('DELETE FROM community_publish_log WHERE channel_id = ? AND post_key = ?')
    .bind(channelId, postKey)
    .run();
  return Number(res.meta?.changes ?? 0) > 0;
}
