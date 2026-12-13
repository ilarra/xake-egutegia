import type { Lang } from '../types';

export type AlertTrigger = 'registration' | 'roster' | 'details';
export type ContestWatchStatus = 'pending' | 'active' | 'expired';
export type ContestAlertSendStatus = 'sending' | 'sent' | 'failed';

export type ContestAlertEventKind =
  | 'reg_open_reached'
  | 'reg_info_published'
  | 'bases_published'
  | 'reg_deadline_published'
  | 'reg_closing_soon'
  | 'roster_published'
  | 'chess_results_linked'
  | 'details_confirmed'
  | 'schedule_or_venue_added'
  | 'live_url_published';

export interface TournamentSnapshot {
  regOpen: string | null;
  regDeadline: string | null;
  hasRegInfo: boolean;
  hasBases: boolean;
  hasChessResults: boolean;
  participantsCount: number;
  hasBirthYears: boolean;
  hasLiveUrl: boolean;
  ageDataComplete: boolean;
  eloConfirmed: boolean;
  hasTimeStart: boolean;
  hasLocation: boolean;
  hasFee: boolean;
}

export interface ContestWatchRow {
  id: number;
  email: string;
  slug: string;
  status: ContestWatchStatus;
  lang: Lang;
  triggers_json: string;
  baseline_json: string;
  consent_version: string;
  confirm_token: string | null;
  manage_token: string;
  consent_at: string;
  confirmed_at: string | null;
  last_confirm_sent_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ContestAlertEvent {
  trigger: AlertTrigger;
  eventKey: string;
  kind: ContestAlertEventKind;
}

export interface AlertSubscribeInput {
  email: string;
  slug: string;
  lang: Lang;
  triggers: AlertTrigger[];
  consentVersion: string;
  manageToken: string | null;
}

export interface AlertPreferencesUpdateInput {
  token: string;
  lang: Lang;
  triggers: AlertTrigger[];
}

export interface ContestAlertsRunSummary {
  todayISO: string;
  purgedPending: number;
  expired: number;
  checked: number;
  triggeredWatches: number;
  sent: number;
  failed: number;
  dryRun: boolean;
}
