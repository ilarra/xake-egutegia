import type { Lang } from '../types';

export type LiveProvider = 'info64' | 'chess-results';
export type LiveEventType = 'round_pairings' | 'final_standings';
export type LiveWatchStatus = 'active' | 'expired';
export type LivePushSendStatus = 'sending' | 'sent' | 'failed';

export interface LivePlayerRef {
  playerKey: string;
  name: string;
  rank?: number | null;
  elo?: number | null;
  club?: string | null;
}

export interface LivePairingRow {
  board: number;
  whiteName: string;
  whiteKey: string;
  whitePoints: string;
  whiteElo: number | null;
  blackName: string | null;
  blackKey: string | null;
  blackPoints: string | null;
  blackElo: number | null;
  result: string | null;
  isBye: boolean;
}

export interface LiveStandingRow {
  pos: number;
  playerKey: string;
  name: string;
  points: string;
  tiebreak: string | null;
  elo: number | null;
  club: string | null;
}

export interface LiveContestSnapshot {
  provider: LiveProvider;
  sourceUrl: string;
  fetchedAt: string;
  totalRounds: number | null;
  currentRound: number;
  currentRoundComplete: boolean;
  isFinal: boolean;
  pairings: LivePairingRow[];
  previousRound: number | null;
  previousResults: LivePairingRow[];
  standings: LiveStandingRow[];
  players: LivePlayerRef[];
}

export interface LiveSource {
  sectionKey: string;
  label: string;
  provider: LiveProvider;
  sourceUrl: string;
}

export interface LiveContestStateRow {
  slug: string;
  section_key: string;
  provider: LiveProvider;
  source_url: string;
  declared_total_rounds: number | null;
  snapshot_json: string | null;
  highest_paired_round: number;
  final_detected_at: string | null;
  latest_event_key: string | null;
  last_fanned_out_event_key: string | null;
  round_detected_at: string | null;
  last_checked_at: string | null;
  next_check_at: string | null;
  consecutive_errors: number;
  last_error: string | null;
  updated_at: string;
}

export interface PushSubscriptionRow {
  id: number;
  endpoint: string;
  p256dh: string;
  auth: string;
  lang: Lang;
  user_agent: string | null;
  created_at: string;
  updated_at: string;
}

export interface LiveWatchRow {
  id: number;
  subscription_id: number;
  slug: string;
  section_key: string;
  pinned_player_key: string | null;
  pinned_player_name: string | null;
  manage_token: string;
  status: LiveWatchStatus;
  needs_baseline: number;
  last_notified_event_key: string | null;
  created_at: string;
  updated_at: string;
}

export interface LivePushSendRow {
  id: number;
  watch_id: number;
  event_key: string;
  status: LivePushSendStatus;
  attempts: number;
  next_retry_at: string | null;
  error: string | null;
  sent_at: string;
  updated_at: string;
}

export interface LivePushPayload {
  title: string;
  body: string;
  url: string;
  tag: string;
}

export interface LiveTrackingRunSummary {
  checked: number;
  updated: number;
  events: number;
  sent: number;
  failed: number;
  pruned: number;
  expired: number;
}
