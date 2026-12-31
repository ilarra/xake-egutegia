export type Audience = 'youth' | 'open' | 'both';

export type EligibleCategory =
  | 'sub-8'
  | 'sub-10'
  | 'sub-12'
  | 'sub-14'
  | 'sub-16'
  | 'sub-18'
  | 'open';

export type TimeControl = 'classical' | 'rapid' | 'blitz';

export type EloType = 'fide-standard' | 'fide-rapid' | 'fide-blitz' | 'feda';

export type ParticipantsUnit = 'players' | 'teams';

export type LocationPrecision = 'venue' | 'town';

export type CountryCode = 'ES' | 'FR' | 'PT' | 'AD' | 'MC' | 'CH' | 'IT' | 'LU' | 'BE' | 'GB';

export type TournamentScope = 'local' | 'extended';

export interface TopFinisher {
  rank: number;
  name: string;
  title?: string | null;
  elo?: number | null;
  club?: string | null;
  points: string;
}

export interface FieldStatsSection {
  label: string;
  participants_count: number;
  chess_results_url: string | null;
  top_finishers?: TopFinisher[];
}

export interface FieldStats {
  participants_count: number;
  participants_unit?: ParticipantsUnit;
  sections?: FieldStatsSection[];
  top_finishers?: TopFinisher[];
  birth_years?: Record<string, number>;
  fide_federated_pct: number | null;
  fide_elo_pct: number | null;
  elo_avg: number | null;
  elo_min: number | null;
  elo_max: number | null;
  checked_at: string;
}

export interface PreviousEdition {
  year: number;
  participants_count: number;
  participants_unit?: ParticipantsUnit;
  chess_results_url: string | null;
}

export interface Tournament {
  slug: string;
  title: string;
  date_start: string;
  date_end: string;
  time_start: string | null;
  time_end: string | null;
  reg_open: string | null;
  reg_deadline: string | null;
  location: string | null;
  town: string;
  province: string;
  lat: number;
  lng: number;
  location_precision?: LocationPrecision;
  scope?: TournamentScope;
  country?: CountryCode;
  fide_event_id?: string | null;
  audience: Audience;
  categories_raw: string[];
  eligible_categories: EligibleCategory[];
  min_birth_year: number | null;
  max_birth_year: number | null;
  age_data_complete: boolean;
  time_control: TimeControl | null;
  format: string | null;
  elo_rated: boolean | null;
  elo_types: EloType[];
  elo_detail: string | null;
  fee: string | null;
  capacity: number | null;
  organizer: string | null;
  public_summary: string | null;
  public_summary_eu: string | null;
  registration_info: string | null;
  registration_info_eu: string | null;
  registration_url?: string | null;
  source_url: string | null;
  bases_url: string | null;
  chess_results_url: string | null;
  live_url?: string | null;
  poster_path: string | null;
  field_stats: FieldStats | null;
  previous_edition: PreviousEdition | null;
  created: string;
  updated: string;
}

export interface Town {
  id: string;
  name: string;
  province: string;
  lat: number;
  lng: number;
}

export type DurationFilter = 'all' | 'one-day' | 'multi-day';
export type ViewTab = 'upcoming' | 'past';
export type Lang = 'eu' | 'es';
export type ContestPhase = 'upcoming' | 'live' | 'likely_finished' | 'past';

export interface FilterState {
  tab: ViewTab;
  originId: string;
  customLat: number | null;
  customLng: number | null;
  customLabel: string | null;
  maxKm: number | null;
  includeExtended: boolean;
  country: CountryCode | null;
  audience: 'all' | 'youth' | 'open';
  birthYear: number | null;
  includeOpen: boolean;
  category: EligibleCategory | null;
  eloOnly: boolean;
  eloType: EloType | null;
  timeControl: TimeControl | null;
  duration: DurationFilter;
  query: string;
}

export interface EnrichedTournament extends Tournament {
  approx_km: number | null;
  approx_drive_min: number | null;
  duration_days: number;
  is_multi_day: boolean;
  is_past: boolean;
  is_live: boolean;
  contest_phase: ContestPhase;
  is_today: boolean;
  needs_bases_check: boolean;
  is_unconfirmed: boolean;
}
