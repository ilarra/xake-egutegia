import type { DurationFilter, EligibleCategory, EloType, TimeControl } from '../types';

export type CommunityLang = 'eu' | 'es' | 'bilingual';
export type ChannelRole = 'announcement' | 'subgroup';
export type CommunityPostKind = 'digest' | 'contest' | 'closing_soon';
export type CommunityPublishStatus = 'pending' | 'published' | 'skipped';

export interface CommunityChannelFilters {
  originId: string;
  maxKm: number | null;
  audience: 'all' | 'youth' | 'open';
  categories: EligibleCategory[];
  birthYear: number | null;
  includeOpen: boolean;
  strictAgeMatch: boolean;
  eloOnly: boolean;
  eloType: EloType | null;
  duration: DurationFilter;
  timeControl: TimeControl | null;
}

export interface CommunityChannelInput {
  id: string;
  communityId: string;
  communityName: string;
  name: string;
  description: string;
  role: ChannelRole;
  lang: CommunityLang;
  filters: CommunityChannelFilters;
  lookaheadDays: number;
  closingSoonDays: number;
  enabled: boolean;
  sortOrder: number;
  externalTarget: string | null;
}

export interface CommunityChannel extends CommunityChannelInput {
  createdAt: string;
  updatedAt: string;
}

export interface CommunityPublishLogRow {
  id: number;
  channel_id: string;
  post_key: string;
  post_kind: CommunityPostKind;
  slug: string | null;
  included_slugs_json: string | null;
  message_text: string;
  status: 'published' | 'skipped';
  transport: string;
  external_message_id: string | null;
  published_at: string;
}

export interface CommunityQueuePost {
  postKey: string;
  postKind: CommunityPostKind;
  slug: string | null;
  title: string;
  subtitle: string;
  tournamentCount: number;
  dateStart: string | null;
  approxKm: number | null;
  approxDriveMin: number | null;
  posterPath: string | null;
  detailUrl: string;
  messageText: string;
  whatsappUrl: string;
  includedSlugs: string[];
  alreadyPublishedVia: string | null;
  status: CommunityPublishStatus;
  publishedAt: string | null;
  transport: string | null;
}

export interface CommunityChannelQueue {
  channel: CommunityChannel;
  filterSummary: string;
  matchedCount: number;
  pendingCount: number;
  posts: CommunityQueuePost[];
}

export interface CommunityGroupQueue {
  communityId: string;
  communityName: string;
  pendingCount: number;
  channels: CommunityChannelQueue[];
}
