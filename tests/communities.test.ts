import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import {
  buildChannelPosts,
  buildWhatsappShareUrl,
  renderClosingSoonPost,
  renderContestSpotlightPost,
  renderWeeklyDigestPost,
} from '../src/lib/communities/formatter';
import { handleCommunitiesApi } from '../src/lib/communities/handlers';
import {
  DEFAULT_LOOKAHEAD_DAYS,
  getOriginTown,
  matchChannelTournaments,
  validateChannelInput,
} from '../src/lib/communities/matcher';
import { listCommunityChannels } from '../src/lib/communities/store';
import type { CommunityChannel, CommunityPublishLogRow } from '../src/lib/communities/types';
import { enrichTournament } from '../src/lib/filter';
import type { NewsletterDeps } from '../src/lib/newsletter/handlers';
import { openSqliteDatabase } from '../src/lib/newsletter/sqlite-db';
import type { Tournament } from '../src/lib/types';
import { createMockD1 } from './helpers/mock-d1';

function makeTournament(overrides: Partial<Tournament> = {}): Tournament {
  return {
    slug: '2026-12-20-abadino-s16',
    title: 'Abadiño 2026 S-16 Xake Txapelketa',
    date_start: '2026-12-20',
    date_end: '2026-12-20',
    time_start: '10:00',
    time_end: '13:30',
    reg_open: null,
    reg_deadline: '2026-12-17',
    location: 'Probaleku',
    town: 'Abadiño',
    province: 'Bizkaia',
    lat: 43.1536,
    lng: -2.6075,
    audience: 'youth',
    categories_raw: ['Txikis (Sub-8)', 'Benjamín', 'Alevín', 'S-16'],
    eligible_categories: ['sub-8', 'sub-10', 'sub-12', 'sub-14', 'sub-16'],
    min_birth_year: 2010,
    max_birth_year: null,
    age_data_complete: true,
    time_control: 'rapid',
    format: '6 rondas',
    elo_rated: false,
    elo_types: [],
    elo_detail: 'No',
    fee: 'Gratuito',
    capacity: 150,
    organizer: 'Abadiño Xake',
    public_summary: 'Torneo escolar.',
    public_summary_eu: 'Eskolarteko txapelketa.',
    registration_info: 'WhatsApp 616000000.',
    registration_info_eu: 'WhatsApp bidez 616000000 zenbakira.',
    source_url: 'https://example.eus/abadino',
    bases_url: null,
    chess_results_url: null,
    poster_path: '/posters/2026-12-20-abadino-s16.webp',
    field_stats: null,
    previous_edition: null,
    created: '2026-12-01',
    updated: '2026-12-10',
    ...overrides,
  };
}

function makeChannel(overrides: Partial<CommunityChannel> = {}): CommunityChannel {
  return {
    id: 'onati-sub-8',
    communityId: 'onati',
    communityName: 'Oñati Xake',
    name: 'Oñati · Sub-8',
    description: 'Sub-8',
    role: 'subgroup',
    lang: 'eu',
    filters: {
      originId: 'onati',
      maxKm: 45,
      audience: 'youth',
      categories: ['sub-8'],
      birthYear: null,
      includeOpen: false,
      strictAgeMatch: true,
      eloOnly: false,
      eloType: null,
      duration: 'all',
      timeControl: null,
    },
    lookaheadDays: DEFAULT_LOOKAHEAD_DAYS,
    closingSoonDays: 5,
    enabled: true,
    sortOrder: 10,
    externalTarget: null,
    createdAt: '2026-12-13T00:00:00Z',
    updatedAt: '2026-12-13T00:00:00Z',
    ...overrides,
  };
}

const SAMPLE_TOURNAMENTS: Tournament[] = [
  makeTournament(),
  // Astigarraga (~59 km from Oñati): exceeds 45 km cap
  makeTournament({
    slug: '2026-12-27-astigarraga-sub8',
    title: 'Astigarraga Sub-8',
    date_start: '2026-12-27',
    date_end: '2026-12-27',
    town: 'Astigarraga',
    lat: 43.281,
    lng: -1.946,
    eligible_categories: ['sub-8'],
  }),
  // Close open-only event (~12 km Bergara)
  makeTournament({
    slug: '2026-12-26-bergara-open',
    title: 'Bergara Open Blitz',
    date_start: '2026-12-26',
    date_end: '2026-12-26',
    town: 'Bergara',
    lat: 43.1175,
    lng: -2.4133,
    audience: 'open',
    eligible_categories: ['open'],
    min_birth_year: null,
    max_birth_year: null,
    elo_rated: true,
    elo_types: ['fide-blitz'],
    elo_detail: 'FIDE Blitz',
    time_control: 'blitz',
  }),
  // Ambiguous age_data_complete: false (~15 km Arrasate)
  makeTournament({
    slug: '2026-12-28-arrasate-escolar-sin-edades',
    title: 'Arrasate Eskolarra (oinarriak falta)',
    date_start: '2026-12-28',
    date_end: '2026-12-28',
    town: 'Arrasate',
    lat: 43.0658,
    lng: -2.4898,
    audience: 'youth',
    eligible_categories: [],
    min_birth_year: null,
    max_birth_year: null,
    age_data_complete: false,
  }),
  // Sub-10 only & Sub-12 only for multi-category test
  makeTournament({
    slug: '2026-12-29-azkoitia-sub10',
    title: 'Azkoitia Sub-10',
    date_start: '2026-12-29',
    date_end: '2026-12-29',
    town: 'Azkoitia',
    lat: 43.1782,
    lng: -2.3115,
    eligible_categories: ['sub-10'],
  }),
  makeTournament({
    slug: '2026-12-30-azpeitia-sub12',
    title: 'Azpeitia Sub-12',
    date_start: '2026-12-30',
    date_end: '2026-12-30',
    town: 'Azpeitia',
    lat: 43.1823,
    lng: -2.2655,
    eligible_categories: ['sub-12'],
  }),
  // Past event
  makeTournament({
    slug: '2026-12-12-past-onati',
    title: 'Oñati Past Event',
    date_start: '2026-12-12',
    date_end: '2026-12-12',
    town: 'Oñati',
    lat: 43.0342,
    lng: -2.4136,
    eligible_categories: ['sub-8'],
  }),
  // Likely finished today (already has top_finishers)
  makeTournament({
    slug: '2026-12-13-finished-today',
    title: 'Finished Today Sub-8',
    date_start: '2026-12-13',
    date_end: '2026-12-13',
    town: 'Oñati',
    lat: 43.0342,
    lng: -2.4136,
    eligible_categories: ['sub-8'],
    field_stats: {
      participants_count: 20,
      fide_federated_pct: null,
      fide_elo_pct: null,
      elo_avg: null,
      elo_min: null,
      elo_max: null,
      checked_at: '2026-12-13',
      top_finishers: [{ rank: 1, name: 'Winner', points: '6' }],
    },
  }),
  // Beyond 21-day (3-week) lookahead from 2026-12-13 (horizon 2027-01-03)
  makeTournament({
    slug: '2027-01-10-beyond-3-weeks',
    title: 'Oñati Beyond 3 Weeks Sub-8',
    date_start: '2027-01-10',
    date_end: '2027-01-10',
    reg_deadline: '2027-01-08',
    town: 'Oñati',
    lat: 43.0342,
    lng: -2.4136,
    eligible_categories: ['sub-8'],
  }),
];

describe('Community matcher, formatter, and API', () => {
  it('filters strictly for onati-sub-8 and respects 21-day default window, strictAgeMatch, multi-category, past, and likely_finished', () => {
    expect(DEFAULT_LOOKAHEAD_DAYS).toBe(21);
    const validatedDefault = validateChannelInput({
      communityId: 'test',
      communityName: 'Test',
      name: 'Sub-8',
    });
    expect(validatedDefault.ok).toBe(true);
    if (validatedDefault.ok) {
      expect(validatedDefault.data.lookaheadDays).toBe(21);
    }

    const strictSub8 = makeChannel();
    const matchedStrict = matchChannelTournaments(SAMPLE_TOURNAMENTS, strictSub8, '2026-12-13', 10 * 60);
    expect(matchedStrict.map((t) => t.slug)).toEqual(['2026-12-20-abadino-s16']);
    expect(matchedStrict[0].approx_km).toBeGreaterThan(20);
    expect(matchedStrict[0].approx_km).toBeLessThan(35);

    const widerSub8 = makeChannel({ lookaheadDays: 35 });
    const matchedWider = matchChannelTournaments(SAMPLE_TOURNAMENTS, widerSub8, '2026-12-13', 10 * 60);
    expect(matchedWider.map((t) => t.slug)).toEqual([
      '2026-12-20-abadino-s16',
      '2027-01-10-beyond-3-weeks',
    ]);

    const nonStrictSub8 = makeChannel({
      filters: {
        ...strictSub8.filters,
        strictAgeMatch: false,
      },
    });
    const matchedRelaxed = matchChannelTournaments(SAMPLE_TOURNAMENTS, nonStrictSub8, '2026-12-13', 10 * 60);
    expect(matchedRelaxed.map((t) => t.slug)).toEqual([
      '2026-12-20-abadino-s16',
      '2026-12-28-arrasate-escolar-sin-edades',
    ]);

    const sub1012 = makeChannel({
      id: 'onati-sub-10-12',
      filters: {
        ...strictSub8.filters,
        maxKm: 60,
        categories: ['sub-10', 'sub-12'],
        strictAgeMatch: false,
      },
    });
    const matchedMulti = matchChannelTournaments(SAMPLE_TOURNAMENTS, sub1012, '2026-12-13', 10 * 60);
    expect(matchedMulti.map((t) => t.slug)).toEqual([
      '2026-12-20-abadino-s16',
      '2026-12-28-arrasate-escolar-sin-edades',
      '2026-12-29-azkoitia-sub10',
      '2026-12-30-azpeitia-sub12',
    ]);
  });

  it('renders WhatsApp digest, spotlight, and closing-soon posts in eu, es, and bilingual with wa.me URLs', () => {
    const origin = getOriginTown('onati');
    const enriched = enrichTournament(
      SAMPLE_TOURNAMENTS[0],
      origin ? { lat: origin.lat, lng: origin.lng } : null,
      '2026-12-13',
    );
    const ambiguous = enrichTournament(
      SAMPLE_TOURNAMENTS[3],
      origin ? { lat: origin.lat, lng: origin.lng } : null,
      '2026-12-13',
    );

    for (const lang of ['eu', 'es', 'bilingual'] as const) {
      const ch = makeChannel({ lang });
      const digest = renderWeeklyDigestPost(ch, [enriched], '2026-12-13', '2026-W50', 'https://xake.app');
      expect(digest).toContain('Abadiño 2026 S-16 Xake Txapelketa');
      expect(digest).toContain('Oñati');
      expect(digest).toContain('https://xake.app/t/2026-12-20-abadino-s16');
      expect(digest).toContain('https://xake.app/?km=45');

      const spotlight = renderContestSpotlightPost(ch, ambiguous, 'Oñati', 'https://xake.app');
      expect(spotlight).toContain('⚠️');
      expect(spotlight).toContain('https://xake.app/t/2026-12-28-arrasate-escolar-sin-edades');

      const closing = renderClosingSoonPost(ch, enriched, 'Oñati', 'https://xake.app');
      expect(closing).toContain('*2026-12-17*');
      expect(closing).toContain('⏰');

      const waUrl = buildWhatsappShareUrl(spotlight);
      expect(waUrl.startsWith('https://wa.me/?text=')).toBe(true);
      expect(decodeURIComponent(waUrl.slice('https://wa.me/?text='.length))).toBe(spotlight);
    }

    const posts = buildChannelPosts(
      makeChannel(),
      [enriched],
      new Map<string, CommunityPublishLogRow>(),
      '2026-12-13',
      '2026-W50',
      'https://xake.app',
    );
    expect(posts.map((p) => p.postKind)).toEqual(['digest', 'closing_soon', 'contest']);
    expect(posts.every((p) => p.status === 'pending')).toBe(true);
  });

  it('seeds default Oñati community, enforces admin auth, supports CRUD, and tracks publish/skip/undo', async () => {
    const handle = createMockD1();
    try {
      const deps: NewsletterDeps = {
        db: handle.db,
        sender: {
          async sendOne() {
            return { ok: true, id: '1' };
          },
          async sendBatch(m) {
            return { results: m.map(() => ({ ok: true })) };
          },
        },
        tournaments: SAMPLE_TOURNAMENTS,
        siteUrl: 'https://xake.app',
        adminSecret: 'secret-xyz',
        now: () => new Date('2026-12-13T10:00:00Z'),
      };

      // Unauthorized rejected with 401
      const unauth = await handleCommunitiesApi(
        new Request('https://xake.app/api/admin/communities/queue'),
        deps,
      );
      expect(unauth?.status).toBe(401);

      const authHeaders = {
        Authorization: 'Bearer secret-xyz',
        'Content-Type': 'application/json',
      };

      // First fetch auto-seeds default 5 Oñati channels
      const qRes1 = await handleCommunitiesApi(
        new Request('https://xake.app/api/admin/communities/queue', { headers: authHeaders }),
        deps,
      );
      expect(qRes1?.status).toBe(200);
      const qJson1 = (await qRes1!.json()) as {
        communities: Array<{
          communityId: string;
          pendingCount: number;
          channels: Array<{
            channel: { id: string; lookaheadDays: number };
            pendingCount: number;
            posts: Array<{
              postKey: string;
              postKind: string;
              slug: string | null;
              includedSlugs: string[];
              alreadyPublishedVia: string | null;
              messageText: string;
              status: string;
            }>;
          }>;
        }>;
      };
      expect(qJson1.communities).toHaveLength(1);
      expect(qJson1.communities[0].communityId).toBe('onati');
      expect(qJson1.communities[0].channels.every((c) => c.channel.lookaheadDays === 21)).toBe(true);
      expect(qJson1.communities[0].channels.map((c) => c.channel.id)).toEqual([
        'onati-announcements',
        'onati-sub-8',
        'onati-sub-10-12',
        'onati-sub-14-18',
        'onati-open',
      ]);

      const sub8 = qJson1.communities[0].channels.find((c) => c.channel.id === 'onati-sub-8')!;
      const initialPending = sub8.pendingCount;
      expect(initialPending).toBe(3); // digest + closing_soon + contest
      const firstPost = sub8.posts[0]; // digest:2026-W50

      // Mark published -> automatically deduplicates closing_soon and contest spotlight for that slug
      const pubRes = await handleCommunitiesApi(
        new Request('https://xake.app/api/admin/communities/publish', {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({
            channelId: 'onati-sub-8',
            postKey: firstPost.postKey,
            postKind: firstPost.postKind,
            slug: firstPost.slug,
            includedSlugs: firstPost.includedSlugs,
            messageText: `${firstPost.messageText}\n(edited)`,
            status: 'published',
          }),
        }),
        deps,
      );
      expect(pubRes?.status).toBe(200);

      // Re-fetch queue: digest is published, contest is marked published via digest, closing_soon is omitted, pendingCount === 0
      const qRes2 = await handleCommunitiesApi(
        new Request('https://xake.app/api/admin/communities/queue?channelId=onati-sub-8', { headers: authHeaders }),
        deps,
      );
      const qJson2 = (await qRes2!.json()) as typeof qJson1;
      const updatedSub8 = qJson2.communities[0].channels[0];
      expect(updatedSub8.pendingCount).toBe(0);
      expect(updatedSub8.posts[0].status).toBe('published');
      expect(updatedSub8.posts[0].messageText).toContain('(edited)');
      const coveredSpotlight = updatedSub8.posts.find((p) => p.postKind === 'contest');
      expect(coveredSpotlight?.status).toBe('published');
      expect(coveredSpotlight?.alreadyPublishedVia).toBe(firstPost.postKey);
      expect(updatedSub8.posts.some((p) => p.postKind === 'closing_soon')).toBe(false);

      // Switch to skipped, then undo -> restores all 3 pending posts
      const skipRes = await handleCommunitiesApi(
        new Request('https://xake.app/api/admin/communities/publish', {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({
            channelId: 'onati-sub-8',
            postKey: firstPost.postKey,
            postKind: firstPost.postKind,
            slug: firstPost.slug,
            includedSlugs: firstPost.includedSlugs,
            messageText: firstPost.messageText,
            status: 'skipped',
          }),
        }),
        deps,
      );
      expect(skipRes?.status).toBe(200);

      const undoRes = await handleCommunitiesApi(
        new Request('https://xake.app/api/admin/communities/publish', {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({
            channelId: 'onati-sub-8',
            postKey: firstPost.postKey,
            action: 'undo',
          }),
        }),
        deps,
      );
      expect(undoRes?.status).toBe(200);

      const qRes3 = await handleCommunitiesApi(
        new Request('https://xake.app/api/admin/communities/queue?channelId=onati-sub-8', { headers: authHeaders }),
        deps,
      );
      const qJson3 = (await qRes3!.json()) as typeof qJson1;
      expect(qJson3.communities[0].channels[0].pendingCount).toBe(initialPending);
      expect(qJson3.communities[0].channels[0].posts[0].status).toBe('pending');

      // Create custom Bergara community channel -> verifies distance calculated from Bergara (0 km for Bergara Open)
      const createRes = await handleCommunitiesApi(
        new Request('https://xake.app/api/admin/communities/channels', {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({
            communityId: 'bergara',
            communityName: 'Bergara Xake',
            name: 'Bergara · Open',
            lang: 'bilingual',
            filters: {
              originId: 'bergara',
              maxKm: 20,
              audience: 'open',
              categories: ['open'],
              includeOpen: true,
            },
          }),
        }),
        deps,
      );
      expect(createRes?.status).toBe(200);
      const createdJson = (await createRes!.json()) as { channel: { id: string } };
      expect(createdJson.channel.id).toBe('bergara-bergara-open');

      const bergaraQueueRes = await handleCommunitiesApi(
        new Request(`https://xake.app/api/admin/communities/queue?channelId=${createdJson.channel.id}`, {
          headers: authHeaders,
        }),
        deps,
      );
      const bergaraQueue = (await bergaraQueueRes!.json()) as typeof qJson1;
      const bergaraPost = bergaraQueue.communities[0].channels[0].posts.find(
        (p) => p.slug === '2026-12-26-bergara-open',
      );
      expect(bergaraPost?.messageText).toContain('herrian bertan / en la localidad');

      // Delete custom channel
      const delRes = await handleCommunitiesApi(
        new Request(`https://xake.app/api/admin/communities/channels?id=${createdJson.channel.id}`, {
          method: 'DELETE',
          headers: authHeaders,
        }),
        deps,
      );
      expect(delRes?.status).toBe(200);
      expect(await delRes!.json()).toEqual({ ok: true, deleted: true });
    } finally {
      handle.close();
    }
  });

  it('prevents sending the same contest twice within a channel across digests, spotlights, weeks, and 409 server guard', async () => {
    const handle = createMockD1();
    try {
      const slugA = '2026-12-20-abadino-sub8-a';
      const slugB = '2026-12-27-onati-sub8-b';
      const twoContests: Tournament[] = [
        makeTournament({
          slug: slugA,
          title: 'Abadiño Sub-8 A',
          date_start: '2026-12-20',
          date_end: '2026-12-20',
          reg_deadline: '2026-12-17',
          eligible_categories: ['sub-8'],
        }),
        makeTournament({
          slug: slugB,
          title: 'Oñati Sub-8 B',
          date_start: '2026-12-27',
          date_end: '2026-12-27',
          reg_deadline: '2026-12-24',
          town: 'Oñati',
          lat: 43.0342,
          lng: -2.4136,
          eligible_categories: ['sub-8'],
        }),
      ];

      let fakeNow = new Date('2026-12-13T10:00:00Z');
      const deps: NewsletterDeps = {
        db: handle.db,
        sender: {
          async sendOne() {
            return { ok: true, id: '1' };
          },
          async sendBatch(m) {
            return { results: m.map(() => ({ ok: true })) };
          },
        },
        tournaments: [twoContests[0]],
        siteUrl: 'https://xake.app',
        adminSecret: 'secret-dedupe',
        now: () => fakeNow,
      };
      const authHeaders = {
        Authorization: 'Bearer secret-dedupe',
        'Content-Type': 'application/json',
      };

      type QueuePayload = {
        weekKey: string;
        communities: Array<{
          channels: Array<{
            channel: { id: string };
            pendingCount: number;
            posts: Array<{
              postKey: string;
              postKind: string;
              slug: string | null;
              includedSlugs: string[];
              alreadyPublishedVia: string | null;
              messageText: string;
              status: string;
            }>;
          }>;
        }>;
      };

      // 1. Publish digest:2026-W50 covering [slugA]
      const q1 = (await (
        await handleCommunitiesApi(
          new Request('https://xake.app/api/admin/communities/queue?channelId=onati-sub-8', {
            headers: authHeaders,
          }),
          deps,
        )
      )!.json()) as QueuePayload;
      const digestW50 = q1.communities[0].channels[0].posts.find((p) => p.postKey === 'digest:2026-W50')!;
      expect(digestW50.includedSlugs).toEqual([slugA]);

      const pubDigest = await handleCommunitiesApi(
        new Request('https://xake.app/api/admin/communities/publish', {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({
            channelId: 'onati-sub-8',
            postKey: digestW50.postKey,
            postKind: digestW50.postKind,
            slug: digestW50.slug,
            includedSlugs: digestW50.includedSlugs,
            messageText: digestW50.messageText,
            status: 'published',
          }),
        }),
        deps,
      );
      expect(pubDigest?.status).toBe(200);

      // 2. Attempting to publish contest:slugA on the SAME channel returns 409 Conflict
      const dupAttempt = await handleCommunitiesApi(
        new Request('https://xake.app/api/admin/communities/publish', {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({
            channelId: 'onati-sub-8',
            postKey: `contest:${slugA}`,
            postKind: 'contest',
            slug: slugA,
            includedSlugs: [slugA],
            messageText: `Spotlight ${slugA}`,
            status: 'published',
          }),
        }),
        deps,
      );
      expect(dupAttempt?.status).toBe(409);
      const dupJson = (await dupAttempt!.json()) as { duplicateSlugs: string[] };
      expect(dupJson.duplicateSlugs).toEqual([slugA]);

      // 3. Same slugA on DIFFERENT channel (onati-announcements) succeeds (per-channel dedupe)
      const otherChannelPub = await handleCommunitiesApi(
        new Request('https://xake.app/api/admin/communities/publish', {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({
            channelId: 'onati-announcements',
            postKey: `contest:${slugA}`,
            postKind: 'contest',
            slug: slugA,
            includedSlugs: [slugA],
            messageText: `Announcement ${slugA}`,
            status: 'published',
          }),
        }),
        deps,
      );
      expect(otherChannelPub?.status).toBe(200);

      // 4. Advance to next week (2026-W51 = 2026-12-14): no unseen contest -> no pending digest emitted
      fakeNow = new Date('2026-12-14T10:00:00Z');
      const qNextWeekEmpty = (await (
        await handleCommunitiesApi(
          new Request('https://xake.app/api/admin/communities/queue?channelId=onati-sub-8', {
            headers: authHeaders,
          }),
          deps,
        )
      )!.json()) as QueuePayload;
      expect(qNextWeekEmpty.weekKey).toBe('2026-W51');
      expect(qNextWeekEmpty.communities[0].channels[0].pendingCount).toBe(0);
      expect(qNextWeekEmpty.communities[0].channels[0].posts.some((p) => p.postKey === 'digest:2026-W51')).toBe(
        false,
      );

      // 5. Add new contest slugB: digest:2026-W51 contains ONLY unseen slugB (never repeats slugA)
      deps.tournaments = twoContests;
      const qNextWeekWithB = (await (
        await handleCommunitiesApi(
          new Request('https://xake.app/api/admin/communities/queue?channelId=onati-sub-8', {
            headers: authHeaders,
          }),
          deps,
        )
      )!.json()) as QueuePayload;
      const digestW51 = qNextWeekWithB.communities[0].channels[0].posts.find(
        (p) => p.postKey === 'digest:2026-W51',
      )!;
      expect(digestW51).toBeTruthy();
      expect(digestW51.includedSlugs).toEqual([slugB]);
      expect(digestW51.messageText).toContain(slugB);
      expect(digestW51.messageText).not.toContain(slugA);

      // 6. Publish contest:slugB individually -> omits digest:2026-W51 and closing:slugB from pending
      await handleCommunitiesApi(
        new Request('https://xake.app/api/admin/communities/publish', {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({
            channelId: 'onati-sub-8',
            postKey: `contest:${slugB}`,
            postKind: 'contest',
            slug: slugB,
            includedSlugs: [slugB],
            messageText: `Spotlight ${slugB}`,
            status: 'published',
          }),
        }),
        deps,
      );
      const qAfterB = (await (
        await handleCommunitiesApi(
          new Request('https://xake.app/api/admin/communities/queue?channelId=onati-sub-8', {
            headers: authHeaders,
          }),
          deps,
        )
      )!.json()) as QueuePayload;
      expect(qAfterB.communities[0].channels[0].pendingCount).toBe(0);

      // 7. Undo contest:slugB & digest:2026-W50; verify skipping digest leaves contest pending, while skipping contest excludes it from digest
      await handleCommunitiesApi(
        new Request('https://xake.app/api/admin/communities/publish', {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({ channelId: 'onati-sub-8', postKey: `contest:${slugB}`, action: 'undo' }),
        }),
        deps,
      );
      await handleCommunitiesApi(
        new Request('https://xake.app/api/admin/communities/publish', {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({ channelId: 'onati-sub-8', postKey: 'digest:2026-W50', action: 'undo' }),
        }),
        deps,
      );

      // Skip digest:2026-W51 -> contest:slugA & contest:slugB remain pending
      await handleCommunitiesApi(
        new Request('https://xake.app/api/admin/communities/publish', {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({
            channelId: 'onati-sub-8',
            postKey: 'digest:2026-W51',
            postKind: 'digest',
            slug: null,
            messageText: 'skipped digest',
            status: 'skipped',
          }),
        }),
        deps,
      );
      const qAfterSkipDigest = (await (
        await handleCommunitiesApi(
          new Request('https://xake.app/api/admin/communities/queue?channelId=onati-sub-8', {
            headers: authHeaders,
          }),
          deps,
        )
      )!.json()) as QueuePayload;
      expect(
        qAfterSkipDigest.communities[0].channels[0].posts
          .filter((p) => p.postKind === 'contest' && p.status === 'pending')
          .map((p) => p.slug),
      ).toEqual([slugA, slugB]);

      // Undo skipped digest, skip contest:slugA, check next week digest:2026-W52 includes ONLY slugB
      await handleCommunitiesApi(
        new Request('https://xake.app/api/admin/communities/publish', {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({ channelId: 'onati-sub-8', postKey: 'digest:2026-W51', action: 'undo' }),
        }),
        deps,
      );
      await handleCommunitiesApi(
        new Request('https://xake.app/api/admin/communities/publish', {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({
            channelId: 'onati-sub-8',
            postKey: `contest:${slugA}`,
            postKind: 'contest',
            slug: slugA,
            messageText: `Skipped ${slugA}`,
            status: 'skipped',
          }),
        }),
        deps,
      );
      fakeNow = new Date('2026-12-19T10:00:00Z');
      const qAfterSkipA = (await (
        await handleCommunitiesApi(
          new Request('https://xake.app/api/admin/communities/queue?channelId=onati-sub-8', {
            headers: authHeaders,
          }),
          deps,
        )
      )!.json()) as QueuePayload;
      const digestW51OnlyB = qAfterSkipA.communities[0].channels[0].posts.find(
        (p) => p.postKey === 'digest:2026-W51',
      )!;
      expect(digestW51OnlyB.includedSlugs).toEqual([slugB]);
      expect(digestW51OnlyB.messageText).not.toContain(slugA);
    } finally {
      handle.close();
    }
  });

  it('migrates legacy community_publish_log (without included_slugs_json) and 35/42 lookahead_days once in SQLite', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xake-comm-migrate-'));
    const dbFile = path.join(tmpDir, 'legacy.sqlite');
    try {
      const legacy = new DatabaseSync(dbFile);
      legacy.exec(`
        CREATE TABLE subscribers (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          email TEXT NOT NULL UNIQUE,
          status TEXT NOT NULL DEFAULT 'pending',
          lang TEXT NOT NULL DEFAULT 'eu',
          role TEXT,
          plan TEXT NOT NULL DEFAULT 'free',
          send_day INTEGER NOT NULL DEFAULT 3,
          consent_version TEXT NOT NULL DEFAULT 'v1',
          filters_json TEXT NOT NULL,
          confirm_token TEXT UNIQUE,
          manage_token TEXT NOT NULL UNIQUE,
          consent_at TEXT NOT NULL,
          confirmed_at TEXT,
          last_confirm_sent_at TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE community_channels (
          id TEXT PRIMARY KEY,
          community_id TEXT NOT NULL,
          community_name TEXT NOT NULL,
          name TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          role TEXT NOT NULL DEFAULT 'subgroup',
          lang TEXT NOT NULL DEFAULT 'eu',
          filters_json TEXT NOT NULL,
          lookahead_days INTEGER NOT NULL DEFAULT 42,
          closing_soon_days INTEGER NOT NULL DEFAULT 5,
          enabled INTEGER NOT NULL DEFAULT 1,
          sort_order INTEGER NOT NULL DEFAULT 100,
          external_target TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE community_publish_log (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          channel_id TEXT NOT NULL REFERENCES community_channels(id) ON DELETE CASCADE,
          post_key TEXT NOT NULL,
          post_kind TEXT NOT NULL,
          slug TEXT,
          message_text TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'published',
          transport TEXT NOT NULL DEFAULT 'manual_whatsapp',
          external_message_id TEXT,
          published_at TEXT NOT NULL,
          UNIQUE(channel_id, post_key)
        );
        INSERT INTO community_channels VALUES
          ('onati-announcements', 'onati', 'Oñati Xake', 'Oñati · Iragarkiak', '', 'announcement', 'eu', '{}', 35, 5, 1, 5, NULL, '2026-12-13T00:00:00Z', '2026-12-13T00:00:00Z'),
          ('onati-sub-8', 'onati', 'Oñati Xake', 'Oñati · Sub-8', '', 'subgroup', 'eu', '{}', 42, 5, 1, 10, NULL, '2026-12-13T00:00:00Z', '2026-12-13T00:00:00Z'),
          ('onati-custom', 'onati', 'Oñati Xake', 'Oñati · Custom 14d', '', 'subgroup', 'eu', '{}', 14, 5, 1, 20, NULL, '2026-12-13T00:00:00Z', '2026-12-13T00:00:00Z');
      `);
      legacy.close();

      const migrated1 = openSqliteDatabase(dbFile);
      const channels1 = await listCommunityChannels(migrated1.db, '2026-12-13T10:00:00Z', true);
      expect(channels1.find((c) => c.id === 'onati-announcements')?.lookaheadDays).toBe(21);
      expect(channels1.find((c) => c.id === 'onati-sub-8')?.lookaheadDays).toBe(21);
      expect(channels1.find((c) => c.id === 'onati-custom')?.lookaheadDays).toBe(14);
      // Verify included_slugs_json column exists and manual subsequent 35-day override isn't clobbered on restart
      migrated1.raw.exec("UPDATE community_channels SET lookahead_days = 35 WHERE id = 'onati-sub-8'");
      migrated1.close();

      const migrated2 = openSqliteDatabase(dbFile);
      const channels2 = await listCommunityChannels(migrated2.db, '2026-12-13T10:00:00Z', true);
      expect(channels2.find((c) => c.id === 'onati-sub-8')?.lookaheadDays).toBe(35);
      migrated2.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
