export type SwissBucket = '3-0' | 'advance' | '0-3';
export type ResultBucket = SwissBucket | 'eliminated';
export type TenureTier = 'contender' | 'veteran' | 'elite' | 'legend';
export type StageStatus = 'draft' | 'open' | 'locked' | 'settled';
export type TournamentStatus = 'draft' | 'upcoming' | 'live' | 'finished';
export type SeasonStatus = 'draft' | 'active' | 'finished' | 'settled';
export type WithdrawalStatus = 'new' | 'processing' | 'completed' | 'failed' | 'rejected';
export type PayoutMethod = 'usdt_trc20' | 'usdt_ton' | 'btc' | 'skrill_email';
export type MembershipStatus = 'none' | 'active' | 'canceled' | 'expired';
export type TournamentFormat = 'major' | 'swiss_playoffs' | 'groups_playoffs' | 'single_elim';
export type Region = 'EU' | 'CIS' | 'NA' | 'SA' | 'ASIA' | 'OCE' | 'MENA';

export interface Team {
  id: string;
  name: string;
  tag: string;
  logo_url: string | null;
  region: Region;
  color: string;
  /** место в рейтинге Valve; место, состав и дату база обновляет сама (миграция 0021) */
  world_rank?: number | null;
  roster?: string[] | null;
  /** на какую дату рейтинг, YYYY-MM-DD */
  rank_date?: string | null;
  /** название в рейтинге Valve, если автоматически команда не находится */
  vrs_name?: string | null;
}

/** Загрузка рейтинга Valve: RPC admin_vrs_sync */
export interface RankingSync {
  /** idle — ничего не грузится; list и file — шаги загрузки */
  phase: 'idle' | 'list' | 'file';
  file_date: string | null;
  checked_at: string | null;
  updated_at: string | null;
  error: string | null;
  /** проверка по расписанию включена (pg_cron и pg_net) */
  auto: boolean;
  /** наши команды, которых нет в рейтинге */
  missing: string[];
  /** все названия из рейтинга — подсказки для поля vrs_name */
  names: string[];
}

export interface Season {
  id: string;
  name: string;
  starts_at: string;
  ends_at: string;
  status: SeasonStatus;
  prize_fund_cents: number;
  rollover_cents: number;
  payout_table: number[];
  /** описание призов сезонного фонда для брифинга (редактируется в админке) */
  prize_note: string;
  /** отдельные награды лидерборда Pro (необязательно; без текста награды Pro не обещаются) */
  pro_prize_note?: string | null;
  pts_swiss_30: number;
  pts_swiss_advance: number;
  pts_swiss_03: number;
  pts_playoff_qf: number;
  pts_playoff_sf: number;
  pts_playoff_final: number;
  stage_multipliers: number[];
  bonus_multiplier: number;
  vip_multiplier: number;
}

export interface Tournament {
  id: string;
  season_id: string | null;
  slug: string;
  name: string;
  logo_url: string | null;
  location: string | null;
  status: TournamentStatus;
  starts_at: string;
  ends_at: string;
  base_prize_cents: number;
  grand_pool_pct: number;
  /** доли тиров 0–4 ошибок, % от current_tier_pool */
  tier_pcts: number[];
  /** бонус сезонных очков за ровно 5 ошибок */
  five_error_bonus_points: number;
  master_pool_pct: number;
  is_vip: boolean;
  settled_at: string | null;
  format: TournamentFormat;
  playoff_size: 4 | 8 | 16;
  /** есть матч за 3-е место (миграция 0020); участники — проигравшие полуфиналов */
  third_place?: boolean;
  third_score_a?: number | null;
  third_score_b?: number | null;
  /** вклад каждого VIP-участника в банк турнира, центы */
  vip_entry_contribution_cents: number;
  /** доля возврата игрокам, базисные пункты (9000 = 90%) */
  rtp_bps: number;
  carryover_enabled: boolean;
  carryover_in_cents: number;
  carryover_out_cents: number;
}

/** Что нужно карточке турнира в списке: этапы, составы и пары первого раунда — одним запросом на весь список */
export interface TournamentBrief {
  stages: Stage[];
  stageTeams: StageTeam[];
  matches: PlayoffMatch[];
}

export interface Stage {
  id: string;
  tournament_id: string;
  ord: number;
  kind: 'swiss' | 'playoffs';
  /** swiss — классическая швейцарка с корзинами 3-0 / 3-1·3-2 / 0-3; groups — групповой этап «кто пройдёт» */
  variant: 'swiss' | 'groups';
  name: string;
  lock_at: string;
  status: StageStatus;
  team_count: number;
  slots_30: number;
  slots_adv: number;
  slots_03: number;
}

export interface StageTeam {
  stage_id: string;
  team_id: string;
  seed: number | null;
}

export interface SwissResult {
  stage_id: string;
  team_id: string;
  bucket: ResultBucket;
}

export interface PlayoffMatch {
  id: string;
  stage_id: string;
  round: number;
  slot: number;
  team_a: string | null;
  team_b: string | null;
  winner: string | null;
  score_a: number | null;
  score_b: number | null;
  /** начало матча (миграция 0025): до него действует страховка пика */
  starts_at?: string | null;
}

/** Матч швейцарки: pool — счёт команд перед матчем ('0:0' … '2:2') */
export interface SwissMatch {
  id: string;
  stage_id: string;
  round: number;
  pool: string;
  ord: number;
  team_a: string;
  team_b: string;
  score_a: number | null;
  score_b: number | null;
  best_of: 1 | 3 | 5;
  /** раунды за всю серию (миграция 0020); у Bo1 они и есть счёт матча */
  rounds_a?: number | null;
  rounds_b?: number | null;
  winner: string | null;
  /** начало матча (миграция 0025): до него действует страховка пика */
  starts_at?: string | null;
}

export interface BonusOption {
  id: string;
  question_id: string;
  label: string;
  team_id: string | null;
  ord: number;
}

export interface BonusQuestion {
  id: string;
  tournament_id: string;
  ord: number;
  prompt: string;
  points: number;
  lock_at: string;
  correct_option_id: string | null;
  is_void: boolean;
  options: BonusOption[];
}

export interface TournamentBundle {
  tournament: Tournament;
  stages: Stage[];
  stageTeams: StageTeam[];
  swissResults: SwissResult[];
  matches: PlayoffMatch[];
  swissMatches: SwissMatch[];
  questions: BonusQuestion[];
}

export interface SwissPick {
  stage_id: string;
  team_id: string;
  bucket: SwissBucket;
}
export interface PlayoffPick {
  match_id: string;
  team_id: string;
}
export interface BonusAnswer {
  question_id: string;
  option_id: string;
}

export interface EntryScore {
  raw_points: number;
  season_points: number;
  correct_slots: number;
  total_slots: number;
  mistakes: number;
  effective_mistakes: number;
  shield_used: boolean;
  multiplier: number;
  is_club: boolean;
  /** tier0…tier4 — призовой тир; grand и master — у турниров до миграции 0011 */
  pool: string | null;
  prize_cents: number;
  /** бонус за 5 ошибок, уже внутри season_points */
  tier_bonus_points?: number;
}

export interface MyEntry {
  entry_id: string | null;
  swiss: SwissPick[];
  playoffs: PlayoffPick[];
  bonus: BonusAnswer[];
  score: EntryScore | null;
}

/** Рейтинг турнира по ходу матчей (RPC get_live_score, миграция 0022) */
export interface LiveMe {
  rank: number;
  points: number;
  /** сколько выйдет, если сыграет всё, что ещё в игре */
  max_points: number;
  correct: number;
  alive: number;
  /** мимо, вместе с пустыми слотами закрытых этапов */
  missed: number;
}
export interface LiveRow extends Omit<LiveMe, 'max_points'> {
  user_id: string;
  username: string;
  avatar_url: string | null;
  coin: CoinLevel | null;
}
export interface LiveScore {
  /** before — ни один этап ещё не закрыт, live — идут матчи, final — турнир рассчитан */
  phase: 'before' | 'live' | 'final';
  players: number;
  rows: LiveRow[];
  me: LiveMe | null;
}

/** Монета турнира (RPC get_coins, миграция 0022): значок за точность, без денег и подарков */
export type CoinLevel = 'bronze' | 'silver' | 'gold' | 'diamond';
export interface CoinTask {
  /** start — сохранить прогноз, fill — заполнить этап, hit — угадать в швейцарке, round — угадать в раунде плей-офф */
  key: 'start' | 'fill' | 'hit' | 'round';
  stage_id: string | null;
  round: number | null;
  need: number;
  total: number;
  have: number;
  /** failed — этап закрыт, и выполнить уже нельзя */
  state: 'done' | 'todo' | 'failed';
}
export interface Coin {
  tournament_id: string;
  slug: string;
  name: string;
  starts_at: string;
  settled: boolean;
  level: CoinLevel | null;
  done: number;
  total: number;
  silver_at: number;
  gold_at: number;
  tasks: CoinTask[];
}

export interface PoolTier {
  errors: number;
  pct: number;
  base_cents: number;
  incoming_cents: number;
  total_cents: number;
  winners: number;
  share_cents: number;
  paid_cents: number;
  moved_cents: number;
  moved_to: string | null;
}

/** Что мешает рассчитать турнир: code — код ошибки (errors.ts), detail — имя этапа, команды или вопроса */
export interface SettlementBlocker {
  code: string;
  detail: string | null;
}

export interface SettlementPreview {
  results_complete: boolean;
  /** пусто — можно рассчитывать; нет поля — на сервере нет миграции 0025 */
  blockers?: SettlementBlocker[];
  /** расчёту не мешает, но стоит проверить */
  warnings?: SettlementBlocker[];
  carryover_enabled?: boolean;
  settled: boolean;
  vip_entrants: number;
  tier_pool_cents: number;
  carryover_in_cents: number;
  distribution: { tiers: PoolTier[]; paid_cents: number; carryover_out_cents: number; remainder_cents: number };
  /** игроки с ровно 5 ошибками и полностью заполненным прогнозом: они получат бонус очков */
  five_error_count: number;
  /** 5 ошибок, но прогноз заполнен не весь — без бонуса */
  five_error_partial?: number;
  five_error_bonus_points: number;
  shields: number;
  beyond_five: number;
  non_club: number;
}

export interface PoolInfo {
  /** current_tier_pool = floor(VIP × вклад × RTP), без переноса */
  tier_pool_cents: number;
  /** джекпот за 0 ошибок: 40% пула + весь входящий перенос */
  jackpot_cents: number;
  tiers: PoolTier[];
  tier_pcts: number[];
  five_error_bonus_points: number;
  vip_entrants: number;
  entry_contribution_cents: number;
  gross_cents: number;
  rtp_bps: number;
  carryover_cents: number;
  carryover_enabled: boolean;
  carryover_out_cents: number;
  base_cents: number;
  contributions_cents: number;
  total_cents: number;
  grand_cents: number;
  master_cents: number;
  season_share_cents: number;
  grand_pct: number;
  master_pct: number;
  entries: number;
  settled: boolean;
  grand_winners: number;
  master_winners: number;
  /** дедлайн первого этапа: к нему нужна подписка, чтобы играть за призы (миграция 0025) */
  first_lock_at?: string | null;
  /** играет ли этот игрок за призы; null — гость */
  prize_eligible?: boolean | null;
  /** время сервера: таймер не зависит от часов на устройстве */
  now?: string;
}

export interface ClubInfo {
  user_id: string;
  username: string;
  is_admin: boolean;
  club_active: boolean;
  status: MembershipStatus;
  streak_months: number;
  streak_started_at: string | null;
  period_end: string | null;
  canceled_at: string | null;
  tier: TenureTier | null;
  season_bonus_pct: number;
  shields_total: number;
  shields_used: number;
  vip_access: boolean;
  priority_payout: boolean;
  gold_frame: boolean;
  wallet: { available_cents: number; held_cents: number; lifetime_won_cents: number };
  steam_id: string | null;
  steam_verified: boolean;
  /** регулярное продление включено (memberships.auto_renew) */
  auto_renew?: boolean;
  /** ниже — поля миграций 0023 и 0024 */
  level?: PlanLevel;
  is_banned?: boolean;
  /** только у админов: none — второй фактор не подключён, required — нужен код, ok — код введён */
  second_factor?: 'none' | 'required' | 'ok' | null;
  pro_until?: string | null;
  /** идёт льготный срок: до этой даты продление сохранит стаж */
  grace_until?: string | null;
}

export interface LeaderRow {
  rank: number;
  user_id: string;
  username: string;
  avatar_url: string | null;
  tier: TenureTier | null;
  gold_frame: boolean;
  points: number;
  tournaments: number;
  perfect: number;
  /** доля угаданных слотов, % */
  accuracy_pct: number | null;
  /** призовые за сезон (турнирные пулы + сезонный фонд), центы */
  prize_cents: number;
  /** начислено из фонда сезона, центы; null — сезон ещё не рассчитан (или на сервере нет миграции 0025) */
  paid_cents?: number | null;
}

export interface TierConfig {
  tier: TenureTier;
  title: string;
  min_months: number;
  season_bonus_pct: number;
  shields_per_season: number;
  priority_payout: boolean;
  vip_access: boolean;
  gold_frame: boolean;
}

export interface Plan {
  id: string;
  code: string;
  title: string;
  price_cents: number;
  currency: string;
  period_months: number;
  is_active: boolean;
  sort: number;
  /** тариф продлевается автоматически до отмены (по умолчанию да) */
  auto_renew?: boolean;
  /** уровень тарифа: base — Клубная подписка, pro — Pro */
  level?: 'base' | 'pro';
}

/** Обращение в техподдержку (переписка на сайте) */
export interface SupportTicket {
  id: string;
  subject: string;
  status: 'open' | 'answered' | 'closed';
  /** обращение игрока Pro — приоритетное */
  priority: boolean;
  plan: string;
  created_at: string;
  updated_at: string;
  user_id: string | null;
  username: string | null;
  /** обращение гостя (без аккаунта) */
  guest?: boolean;
  /** e-mail игрока или гостя — только в админке */
  email?: string | null;
  source?: 'page' | 'chat';
  /** язык, на котором игрок открыл сайт: на нём ему придёт письмо */
  lang?: string | null;
  messages: { id: string; is_staff: boolean; body: string; created_at: string }[];
  /** сколько сообщений всего; больше, чем в messages, — переписку догружает getSupportTicket */
  messages_count?: number;
}

/** Гость в чате поддержки: e-mail и секретный токен браузера */
export interface SupportGuest {
  email: string;
  token: string;
}

export interface SupportSettings {
  notify_email: string | null;
  from_email: string;
  notify_on: 'all' | 'new' | 'off';
  /** ключ Resend задан в Vault */
  resend_key: boolean;
  pg_net: boolean;
  /** судьба последнего письма: 200 — почтовый сервис принял (миграция 0023) */
  last_mail?: { at: string; kind: 'player' | 'operator'; status?: number | null; error?: string | null } | null;
}

/** Уровень тарифа игрока: free — без подписки */
export type PlanLevel = 'free' | 'base' | 'pro';

/** Запись использованной страховки пика */
export interface InsuranceLogItem {
  id: string;
  tournament: string;
  stage: string;
  kind: 'swiss' | 'playoffs';
  detail: Record<string, string>;
  used_at: string;
}

/** Состояние подписки — единый источник правды для useSubscription (RPC get_my_subscription) */
export interface SubscriptionState {
  plan: PlanLevel;
  status: 'active' | 'canceled' | 'none';
  renews_at: string | null;
  /** до какого дня действует Pro: после перехода с Base он может кончиться раньше подписки (миграция 0024) */
  pro_until?: string | null;
  grace_until?: string | null;
  auto_renew: boolean;
  cancel_at_period_end: boolean;
  season_id: string | null;
  insurance_limit: number;
  insurance_used: number;
  insurance_log: InsuranceLogItem[];
  leagues_owned: number;
  /** null — без лимита (Pro) */
  max_leagues: number | null;
}

export type LeagueScoring = 'points' | 'accuracy' | 'perfect';
export interface League {
  id: string;
  name: string;
  is_private: boolean;
  scoring: LeagueScoring;
  invite_code: string;
  is_owner: boolean;
  owner: string;
  members: number;
  created_at: string;
}
export interface LeagueRow {
  rank: number;
  user_id: string;
  username: string;
  points: number;
  accuracy_pct: number | null;
  perfect: number;
  tournaments: number;
  is_pro: boolean;
  is_me: boolean;
}
export interface LeagueStandings {
  league: Pick<League, 'id' | 'name' | 'scoring' | 'is_private'>;
  rows: LeagueRow[];
}

/** Форма команды: последние 5 матчей (W/L), винрейт на платформе */
export interface TeamForm {
  played: number;
  wins: number;
  winrate: number | null;
  last: ('W' | 'L')[] | null;
}
type BucketPct = { '3-0': number | null; advance: number | null; '0-3': number | null };
export type PickDistribution =
  // min_n — сколько прогнозов нужно, чтобы показать проценты: пока приём открыт, мало прогнозов — это чужие прогнозы
  | { kind: 'swiss'; community_n: number; top_n: number; min_n?: number; teams: Record<string, { community: BucketPct; top: BucketPct | null }> }
  | { kind: 'playoffs'; community_n: number; top_n: number; min_n?: number; matches: Record<string, Record<string, { community: number | null; top: number | null }>> };

/** Своё место в сезоне, и за пределами таблицы (RPC season_place, миграция 0025) */
export interface SeasonPlace {
  players: number;
  /** null — в сезоне ещё нет очков */
  rank: number | null;
  /** сколько игроков делят это место */
  tied: number | null;
  points: number | null;
  accuracy_pct: number | null;
  tournaments: number | null;
  perfect: number | null;
  /** начислено из фонда сезона, центы; null — сезон ещё не рассчитан */
  paid_cents?: number | null;
}

export interface ProLeaderboard {
  rows: LeaderRow[];
  /** true — превью топ-3 для игроков без Pro */
  preview: boolean;
  prize_note: string | null;
  me: { rank: number; user_id: string; points: number } | null;
}

/** Способ оплаты из каталога payment_methods (вкладка «Оплата») */
export type PaymentKind = 'card' | 'crypto' | 'wallet' | 'local' | 'bank';
export interface PaymentMethod {
  code: string;
  kind: PaymentKind;
  title: string;
  network: string | null;
  /** провайдер, который принимает способ; null — не подключён */
  provider: string | null;
  /** адрес оплаты провайдера с плейсхолдерами {intent_id} {amount} {currency} … */
  checkout_url: string | null;
  is_enabled: boolean;
  sort: number;
  regions: string[];
  /** способ умеет повторные списания (карта, Apple/Google Pay, PayPal); иначе — разовый платёж */
  recurring?: boolean;
}
export type PaymentIntentStatus = 'pending' | 'paid' | 'failed' | 'canceled' | 'expired';
export interface PaymentIntent {
  id: string;
  user_id?: string;
  method_code: string;
  amount_cents: number;
  currency: string;
  status: PaymentIntentStatus;
  provider: string;
  provider_ref: string | null;
  failure: string | null;
  created_at: string;
  plan_code?: string;
  plan_title?: string;
  username?: string;
}

/** Платёж, который требует внимания: сумма не совпала, оплатили дважды или списали после отмены (миграция 0024) */
export interface PaymentAlert {
  id: number;
  at: string;
  kind: 'payment_amount_mismatch' | 'payment_repeat' | 'charge_after_cancel' | 'payment_unmatched' | 'payment_refunded' | 'payment_disputed';
  user_id: string | null;
  username: string | null;
  provider: string | null;
  ref: string | null;
  amount_cents: number | null;
  expected_cents: number | null;
  currency: string | null;
}

export interface ClubSettings {
  id: 1;
  pool_contribution_pct: number;
  renewal_grace_days: number;
  min_withdrawal_cents: number;
  max_open_withdrawals: number;
  carryover_bank_cents: number;
  /** страховок пика за сезон на Pro */
  pro_insurance_per_season?: number;
  /** приватных лиг на Base */
  base_max_leagues?: number;
}

export interface PayoutAccount {
  id: string;
  method: PayoutMethod;
  details_masked: string;
  created_at: string;
}

export interface Withdrawal {
  id: string;
  user_id: string;
  payout_account_id: string;
  amount_cents: number;
  status: WithdrawalStatus;
  priority: boolean;
  tier: TenureTier | null;
  admin_note: string | null;
  created_at: string;
  updated_at?: string;
  processed_at: string | null;
  username?: string;
}

/** Заявки для админа: открытые — все, закрытые — постранично */
export interface WithdrawalQueue {
  open: Withdrawal[];
  done: Withdrawal[];
  done_total: number;
}

export interface LedgerRow {
  id: number;
  kind: string;
  amount_cents: number;
  balance_after_cents: number;
  created_at: string;
  meta: Record<string, unknown>;
}

export interface SettleSummary {
  entries?: number;
  club_entries?: number;
  pool_cents?: number;
  grand_cents?: number;
  master_cents?: number;
  grand_winners?: number;
  master_winners?: number;
  rollover_cents?: number;
  shields_used?: number;
  distribution?: { tiers: PoolTier[]; paid_cents: number; carryover_out_cents: number; remainder_cents: number };
  already_settled?: boolean;
  [k: string]: unknown;
}

export type RpcResult = { ok: boolean; error?: string; id?: string; [k: string]: unknown };

/** Правка, которая затрагивает чужие прогнозы: сначала сервер только считает их, меняет — после подтверждения */
export interface ConfirmResult {
  ok: boolean;
  needs_confirm?: boolean;
  /** у скольких игроков есть затронутые прогнозы */
  entries: number;
  /** выборов перенесено на новую команду и снято как невозможные */
  moved?: number;
  cleared?: number;
  /** удаление турнира: сколько джекпота вернулось в банк */
  returned_cents?: number;
}

/** Вход в аккаунт (журнал, миграция 0023) */
export interface SignIn {
  at: string;
  device: string;
  ip: string | null;
  /** этот самый вход */
  current: boolean;
  suspicious: boolean;
}
export type SignInReason = 'new_device' | 'admin' | 'many_accounts' | 'many_logins' | 'banned';
export interface AdminSignIn extends Omit<SignIn, 'current' | 'suspicious'> {
  id: number;
  user_id: string;
  username: string | null;
  email: string | null;
  reasons: SignInReason[];
  is_admin: boolean;
  is_banned: boolean | null;
}
export interface AdminSignIns {
  /** журнал ведётся (на рабочей базе — триггер на auth.sessions) */
  enabled: boolean;
  day_total: number;
  day_suspicious: number;
  rows: AdminSignIn[];
}

// ------------------------------------------------------------------ аккаунт / профиль (RPC get_my_account и др.)

export type VerificationStatus = 'verified' | 'pending' | 'incomplete' | 'flagged';

export interface AccountVerification {
  steam_id: string | null;
  steam_verified: boolean;
  payout_accounts: number;
  flags: number;
  status: VerificationStatus;
}

export interface AccountSummary {
  user_id: string;
  username: string;
  avatar_url: string | null;
  created_at: string | null;
  is_banned?: boolean;
  level?: PlanLevel;
  membership: { status: MembershipStatus; streak_months: number; period_end: string | null; canceled_at: string | null; auto_renew?: boolean } | null;
  club_active: boolean;
  tier: TenureTier | null;
  plan: { title: string; code?: string; price_cents: number; currency: string; period_months: number } | null;
  wallet: { available_cents: number; held_cents: number; lifetime_won_cents: number };
  season: {
    id: string;
    name: string;
    rank: number | null;
    tied?: number | null;
    points: number | null;
    accuracy_pct: number | null;
    tournaments: number | null;
    perfect: number | null;
    prize_cents: number | null;
    players: number;
  } | null;
  career: { tournaments: number; accuracy_pct: number | null; perfect: number; shields_used: number; prize_cents: number };
  verification: AccountVerification;
  payout_accounts: PayoutAccount[];
}

export interface PickemStageHistory {
  stage_id: string;
  ord: number;
  name: string;
  kind: 'swiss' | 'playoffs';
  status: StageStatus;
  /** фаза на сервере (миграция 0025): у открытого этапа с прошедшим дедлайном — locked */
  phase?: 'upcoming' | 'open' | 'locked' | 'finished';
  lock_at: string;
  slots: number;
  picks: number;
  decided: number;
  correct: number;
  points: number;
}

export interface PickemHistoryRow {
  entry_id: string;
  tournament_id: string;
  slug: string;
  name: string;
  status: TournamentStatus;
  format: string;
  is_vip: boolean;
  starts_at: string;
  ends_at: string;
  updated_at: string;
  settled: boolean;
  raw_points: number | null;
  season_points: number | null;
  multiplier: number | null;
  tier_bonus_points?: number;
  correct_slots: number | null;
  total_slots: number | null;
  mistakes: number | null;
  effective_mistakes: number | null;
  shield_used: boolean;
  is_club: boolean | null;
  /** tier0…tier4; grand и master — у турниров до миграции 0011 */
  pool: string | null;
  prize_cents: number;
  stages: PickemStageHistory[];
  bonus: { answered: number; correct: number; points: number };
}

export interface StagePickDetail {
  stage: { id: string; name: string; kind: 'swiss' | 'playoffs'; status: StageStatus; lock_at: string } | null;
  swiss: { team_id: string; team: string; tag: string; color: string; bucket: SwissBucket; actual: SwissBucket | 'eliminated' | null; correct: boolean | null }[];
  playoffs: {
    match_id: string;
    round: number;
    slot: number;
    team_id: string;
    team: string;
    tag: string;
    color: string;
    winner_id: string | null;
    winner: string | null;
    score_a: number | null;
    score_b: number | null;
    correct: boolean | null;
  }[];
}

export interface FinanceWithdrawal {
  id: string;
  amount_cents: number;
  status: WithdrawalStatus;
  priority: boolean;
  admin_note: string | null;
  created_at: string;
  processed_at: string | null;
  method: PayoutMethod;
  details_masked: string;
}

export interface FinanceLedgerRow extends LedgerRow {
  tournament: string | null;
  season: string | null;
  withdrawal_id: string | null;
}

export interface FinanceHistory {
  withdrawals: FinanceWithdrawal[];
  /** последние 200 операций */
  ledger: FinanceLedgerRow[];
  /** суммы по видам операций за всё время (миграция 0024) */
  totals?: Record<string, number>;
}

export interface UserDossier {
  account: AccountSummary;
  pickem: PickemHistoryRow[];
  finance: FinanceHistory;
}

// ---------------------------------------------------------------- Кубок $10 000 (квартальный фонд)
export type QuarterPhase = 'upcoming' | 'active' | 'closed' | 'settled';

export interface QuarterDraw {
  id: string;
  title: string;
  starts_at: string;
  ends_at: string;
  status: 'scheduled' | 'settled';
  phase: QuarterPhase;
  prize_cents: number;
  carryover_in_cents: number;
  pool_cents: number;
  weight_zero: number;
  weight_one: number;
  carry_unclaimed: boolean;
  settled_at: string | null;
  winners: number;
  paid_cents: number;
  rolled_cents: number;
  rolled_to: string | null;
  zero_count: number;
  one_count: number;
  total_weight: number;
}

export interface QuarterMe {
  is_vip: boolean;
  /** подписки хватает до конца квартала — иначе доли не будет (миграция 0025) */
  covered?: boolean;
  paid_until?: string | null;
  best_errors: number | null;
  results: number;
  qualified: boolean;
  est_share_cents: number;
  award_cents: number | null;
}

export interface QuarterInfo {
  draw: QuarterDraw | null;
  me: QuarterMe | null;
  last: { id: string; title: string; winners: number; paid_cents: number; rolled_cents: number; settled_at: string } | null;
}

export interface QuarterQualifier {
  user_id: string;
  username: string;
  best_errors: number;
  results: number;
  weight: number;
  amount_cents: number;
  credited: boolean;
}

export interface QuarterSettleSummary {
  already_settled: boolean;
  winners: number;
  paid_cents: number;
  rolled_cents: number;
  rolled_to: string | null;
  pool_cents?: number;
}
