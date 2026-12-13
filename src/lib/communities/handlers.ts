import { getMadridNow } from '../filter';
import {
  isAdminAuthorized,
  jsonResponse,
  readJsonBody,
  type NewsletterDeps,
} from '../newsletter/handlers';
import { getIsoWeekKey } from '../newsletter/validation';
import { buildChannelPosts } from './formatter';
import { formatChannelFilterSummary, matchChannelTournaments, validateChannelInput } from './matcher';
import {
  dedupeSlugList,
  deleteCommunityChannel,
  deleteCommunityPublish,
  extractSlugsFromMessageText,
  findCommunityChannelById,
  listCommunityChannels,
  listPublishedSlugsForChannel,
  listPublishLogsForChannels,
  recordCommunityPublish,
  upsertCommunityChannel,
} from './store';
import type {
  CommunityChannelQueue,
  CommunityGroupQueue,
  CommunityPostKind,
  CommunityPublishLogRow,
} from './types';

const VALID_POST_KINDS = new Set<CommunityPostKind>(['digest', 'contest', 'closing_soon']);

async function handleGetQueue(request: Request, deps: NewsletterDeps): Promise<Response> {
  if (request.method !== 'GET') return jsonResponse({ error: 'Method Not Allowed' }, 405);
  if (!isAdminAuthorized(request, deps.adminSecret)) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }

  const url = new URL(request.url);
  const filterCommunityId = url.searchParams.get('communityId')?.trim() || null;
  const filterChannelId = url.searchParams.get('channelId')?.trim() || null;
  const includeDisabled = url.searchParams.get('includeDisabled') === '1';

  const nowDate = deps.now ? deps.now() : new Date();
  const nowIso = nowDate.toISOString();
  const mNow = getMadridNow(nowDate);
  const todayISO = mNow.dateISO;
  const weekKey = getIsoWeekKey(todayISO);

  let channels = await listCommunityChannels(deps.db, nowIso, includeDisabled);
  if (filterCommunityId) {
    channels = channels.filter((c) => c.communityId === filterCommunityId);
  }
  if (filterChannelId) {
    channels = channels.filter((c) => c.id === filterChannelId);
  }

  const logsByChannel = await listPublishLogsForChannels(
    deps.db,
    channels.map((c) => c.id),
  );

  const grouped = new Map<string, CommunityGroupQueue>();
  for (const ch of channels) {
    const matched = matchChannelTournaments(deps.tournaments, ch, todayISO, mNow.minutesOfDay);
    const logMap = logsByChannel.get(ch.id) || new Map<string, CommunityPublishLogRow>();
    const posts = buildChannelPosts(ch, matched, logMap, todayISO, weekKey, deps.siteUrl);
    const pendingCount = posts.filter((p) => p.status === 'pending').length;

    const chQueue: CommunityChannelQueue = {
      channel: ch,
      filterSummary: formatChannelFilterSummary(ch),
      matchedCount: matched.length,
      pendingCount,
      posts,
    };

    let group = grouped.get(ch.communityId);
    if (!group) {
      group = {
        communityId: ch.communityId,
        communityName: ch.communityName,
        pendingCount: 0,
        channels: [],
      };
      grouped.set(ch.communityId, group);
    }
    group.channels.push(chQueue);
    group.pendingCount += pendingCount;
  }

  return jsonResponse(
    {
      todayISO,
      weekKey,
      communities: Array.from(grouped.values()),
    },
    200,
  );
}

async function handleChannelsMutation(request: Request, deps: NewsletterDeps): Promise<Response> {
  if (!isAdminAuthorized(request, deps.adminSecret)) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }

  const nowDate = deps.now ? deps.now() : new Date();
  const nowIso = nowDate.toISOString();

  if (request.method === 'POST') {
    const raw = await readJsonBody(request);
    const parsed = validateChannelInput(raw);
    if (!parsed.ok) {
      return jsonResponse({ error: parsed.error }, 400);
    }
    const channel = await upsertCommunityChannel(deps.db, parsed.data, nowIso);
    return jsonResponse({ ok: true, channel }, 200);
  }

  if (request.method === 'DELETE') {
    const url = new URL(request.url);
    const id = url.searchParams.get('id')?.trim() || '';
    if (!id) {
      return jsonResponse({ error: 'Missing channel id' }, 400);
    }
    const deleted = await deleteCommunityChannel(deps.db, id);
    return jsonResponse({ ok: true, deleted }, 200);
  }

  return jsonResponse({ error: 'Method Not Allowed' }, 405);
}

async function handlePublishMutation(request: Request, deps: NewsletterDeps): Promise<Response> {
  if (request.method !== 'POST') return jsonResponse({ error: 'Method Not Allowed' }, 405);
  if (!isAdminAuthorized(request, deps.adminSecret)) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }

  const raw = (await readJsonBody(request)) as Record<string, unknown> | null;
  if (!raw || typeof raw !== 'object') {
    return jsonResponse({ error: 'Invalid request body' }, 400);
  }

  const channelId = typeof raw.channelId === 'string' ? raw.channelId.trim() : '';
  const postKey = typeof raw.postKey === 'string' ? raw.postKey.trim() : '';
  if (!channelId || channelId.length > 180 || !postKey || postKey.length > 180) {
    return jsonResponse({ error: 'channelId and postKey are required (max 180 chars)' }, 400);
  }

  if (raw.action === 'undo') {
    const deleted = await deleteCommunityPublish(deps.db, channelId, postKey);
    return jsonResponse({ ok: true, undone: true, deleted }, 200);
  }

  const channel = await findCommunityChannelById(deps.db, channelId);
  if (!channel) {
    return jsonResponse({ error: 'Channel not found' }, 404);
  }

  const postKind = typeof raw.postKind === 'string' ? raw.postKind.trim() : '';
  if (!VALID_POST_KINDS.has(postKind as CommunityPostKind)) {
    return jsonResponse({ error: 'Invalid postKind' }, 400);
  }

  const status = raw.status === 'skipped' ? 'skipped' : raw.status === 'published' ? 'published' : null;
  if (!status) {
    return jsonResponse({ error: 'status must be published or skipped' }, 400);
  }

  const messageText = typeof raw.messageText === 'string' ? raw.messageText.trim() : '';
  if (!messageText || messageText.length > 8000) {
    return jsonResponse({ error: 'messageText is required (max 8000 chars)' }, 400);
  }

  const rawSlug = typeof raw.slug === 'string' ? raw.slug.trim() : '';
  const slug = rawSlug ? rawSlug.slice(0, 140) : null;

  const includedSlugs = Array.isArray(raw.includedSlugs)
    ? dedupeSlugList(raw.includedSlugs)
    : slug
      ? [slug]
      : extractSlugsFromMessageText(messageText);

  if (status === 'published' && includedSlugs.length > 0) {
    const publishedBySlug = await listPublishedSlugsForChannel(deps.db, channelId, postKey);
    const duplicateSlugs = includedSlugs.filter((s) => publishedBySlug.has(s));
    if (duplicateSlugs.length > 0) {
      return jsonResponse(
        {
          error: `Txapelketa hau(ek) jada argitaratuta daude talde honetan: ${duplicateSlugs.join(', ')}`,
          duplicateSlugs,
        },
        409,
      );
    }
  }

  const rawTransport = typeof raw.transport === 'string' ? raw.transport.trim() : '';
  const transport = rawTransport ? rawTransport.slice(0, 64) : 'manual_whatsapp';

  const rawExtMsgId =
    typeof raw.externalMessageId === 'string' ? raw.externalMessageId.trim() : '';
  const externalMessageId = rawExtMsgId ? rawExtMsgId.slice(0, 180) : null;

  const nowIso = (deps.now ? deps.now() : new Date()).toISOString();
  const log = await recordCommunityPublish(deps.db, {
    channelId,
    postKey,
    postKind: postKind as CommunityPostKind,
    slug,
    includedSlugs,
    messageText,
    status,
    transport,
    externalMessageId,
    nowIso,
  });

  return jsonResponse({ ok: true, log }, 200);
}

export async function handleCommunitiesApi(
  request: Request,
  deps: NewsletterDeps,
): Promise<Response | null> {
  const url = new URL(request.url);
  switch (url.pathname) {
    case '/api/admin/communities/queue':
      return handleGetQueue(request, deps);
    case '/api/admin/communities/channels':
      return handleChannelsMutation(request, deps);
    case '/api/admin/communities/publish':
      return handlePublishMutation(request, deps);
    default:
      return null;
  }
}
