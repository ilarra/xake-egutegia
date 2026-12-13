import type { DurationFilter, EligibleCategory, EloType, Lang } from '../types';

export type SubscriberRole = 'family' | 'player' | 'club';
export type SubscriberPlan = 'free' | 'pro' | 'club';
export type SubscriberStatus = 'pending' | 'active' | 'bounced';
export type SendDay = 1 | 2 | 3 | 4 | 5 | 6 | 7;
export type SponsorKind = 'sponsor' | 'featured_tournament';
export type DigestSendStatus = 'sending' | 'sent' | 'skipped_empty' | 'failed';
export type AudienceTag = 'youth' | 'open' | 'fide' | 'family' | 'player' | 'club';

export interface SavedFilters {
  originId: string;
  maxKm: number | null;
  birthYear: number | null;
  includeOpen: boolean;
  category: EligibleCategory | null;
  eloOnly: boolean;
  eloType: EloType | null;
  duration: DurationFilter;
}

export interface SubscribeInput {
  email: string;
  lang: Lang;
  role: SubscriberRole | null;
  sendDay: SendDay;
  filters: SavedFilters;
  consentVersion: string;
}

export interface PreferencesUpdateInput {
  token: string;
  lang: Lang;
  role: SubscriberRole | null;
  sendDay: SendDay;
  filters: SavedFilters;
}

export interface SubscriberRow {
  id: number;
  email: string;
  status: SubscriberStatus;
  lang: Lang;
  role: SubscriberRole | null;
  plan: SubscriberPlan;
  send_day: SendDay;
  consent_version: string;
  filters_json: string;
  confirm_token: string | null;
  manage_token: string;
  consent_at: string;
  confirmed_at: string | null;
  last_confirm_sent_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface SponsorRow {
  id: number;
  kind: SponsorKind;
  active: number;
  priority: number;
  start_date: string;
  end_date: string;
  provinces_json: string | null;
  audiences_json: string | null;
  title_eu: string;
  title_es: string;
  body_eu: string;
  body_es: string;
  cta_label_eu: string;
  cta_label_es: string;
  cta_url: string;
  created_at: string;
}

export interface DigestSendRow {
  id: number;
  subscriber_id: number;
  week_key: string;
  tournament_count: number;
  sponsor_id: number | null;
  provider_message_id: string | null;
  status: DigestSendStatus;
  error: string | null;
  sent_at: string;
}

export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
  headers?: Record<string, string>;
}

export interface EmailSendResult {
  ok: boolean;
  id?: string;
  error?: string;
}

export interface EmailBatchResult {
  results: EmailSendResult[];
}

export interface EmailSender {
  sendOne(message: EmailMessage): Promise<EmailSendResult>;
  sendBatch(messages: EmailMessage[], idempotencyKey?: string): Promise<EmailBatchResult>;
}

export interface D1LikeRunResult {
  success: boolean;
  meta?: {
    changes?: number;
    last_row_id?: number;
  };
}

export interface D1LikeQueryResult<T = Record<string, unknown>> {
  results: T[];
  success: boolean;
}

export interface D1LikePreparedStatement {
  bind(...values: unknown[]): D1LikePreparedStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1LikeQueryResult<T>>;
  run(): Promise<D1LikeRunResult>;
}

export interface D1LikeDatabase {
  prepare(sql: string): D1LikePreparedStatement;
  batch?(statements: D1LikePreparedStatement[]): Promise<D1LikeRunResult[]>;
}

export interface NewsletterEnv {
  ASSETS: {
    fetch(request: Request): Promise<Response>;
  };
  DB?: D1LikeDatabase;
  RESEND_API_KEY?: string;
  ADMIN_SECRET?: string;
  MAIL_FROM?: string;
  MAIL_REPLY_TO?: string;
  MAX_DAILY_SENDS?: string;
  SITE_URL?: string;
}
