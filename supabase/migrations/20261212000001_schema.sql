-- =====================================================================
-- CS2 Pick'Em Club — 0001: схема данных
-- Все денежные суммы хранятся в центах (bigint), очки — numeric(10,2).
-- =====================================================================

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------
-- Типы
-- ---------------------------------------------------------------------
create type public.stage_kind        as enum ('swiss', 'playoffs');
create type public.stage_status      as enum ('draft', 'open', 'locked', 'settled');
-- 'eliminated' — только для фактических результатов (вылет 1-3 / 2-3), в прогнозах запрещён
create type public.swiss_bucket      as enum ('3-0', 'advance', '0-3', 'eliminated');
create type public.tournament_status as enum ('draft', 'upcoming', 'live', 'finished');
create type public.membership_status as enum ('none', 'active', 'canceled', 'expired');
create type public.withdrawal_status as enum ('new', 'processing', 'completed', 'failed', 'rejected');
create type public.tenure_tier       as enum ('contender', 'veteran', 'elite', 'legend');
create type public.season_status     as enum ('draft', 'active', 'finished', 'settled');
create type public.ledger_kind       as enum (
  'prize_grand', 'prize_master', 'prize_season',
  'withdrawal_hold', 'withdrawal_refund', 'adjustment'
);
create type public.payout_method     as enum ('usdt_trc20', 'usdt_ton', 'btc', 'skrill_email');

create or replace function public.pct_sum(numeric[])
returns numeric language sql immutable
set search_path = ''
as $$ select coalesce(sum(x), 0) from unnest($1) as x $$;

-- ---------------------------------------------------------------------
-- Пользователи и привязки
-- ---------------------------------------------------------------------
create table public.admins (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.profiles (
  id         uuid primary key references auth.users (id) on delete cascade,
  username   text not null unique
             check (char_length(username) between 3 and 24 and username ~ '^[A-Za-z0-9_.-]+$'),
  avatar_url text,
  is_banned  boolean not null default false,
  created_at timestamptz not null default now()
);

-- Steam ID хранится отдельно от публичного профиля
create table public.account_links (
  user_id           uuid primary key references auth.users (id) on delete cascade,
  steam_id          text unique check (steam_id ~ '^7656119[0-9]{10}$'),
  steam_verified_at timestamptz,
  updated_at        timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Клубная подписка: тарифы, настройки, пороги выслуги
-- ---------------------------------------------------------------------
create table public.subscription_plans (
  id            uuid primary key default gen_random_uuid(),
  code          text not null unique check (code ~ '^[a-z0-9_-]{2,32}$'),
  title         text not null,
  price_cents   bigint not null check (price_cents > 0),
  currency      text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  period_months integer not null default 1 check (period_months between 1 and 12),
  is_active     boolean not null default true,
  sort          integer not null default 0,
  created_at    timestamptz not null default now()
);

create table public.club_settings (
  id                    smallint primary key default 1 check (id = 1),
  pool_contribution_pct numeric(5,2) not null default 30 check (pool_contribution_pct between 0 and 100),
  renewal_grace_days    integer not null default 3 check (renewal_grace_days between 0 and 14),
  min_withdrawal_cents  bigint not null default 1000 check (min_withdrawal_cents > 0),
  max_open_withdrawals  integer not null default 1 check (max_open_withdrawals between 1 and 5),
  updated_at            timestamptz not null default now()
);

create table public.tenure_tiers (
  tier               public.tenure_tier primary key,
  title              text not null,
  min_months         integer not null check (min_months >= 1),
  season_bonus_pct   numeric(5,2) not null default 0 check (season_bonus_pct between 0 and 200),
  shields_per_season integer not null default 0 check (shields_per_season between 0 and 10),
  priority_payout    boolean not null default false,
  vip_access         boolean not null default false,
  gold_frame         boolean not null default false
);

-- ---------------------------------------------------------------------
-- Сезоны (рейтинг и сезонный фонд)
-- ---------------------------------------------------------------------
create table public.seasons (
  id                 uuid primary key default gen_random_uuid(),
  name               text not null,
  starts_at          timestamptz not null,
  ends_at            timestamptz not null,
  status             public.season_status not null default 'draft',
  prize_fund_cents   bigint not null default 0 check (prize_fund_cents >= 0),
  rollover_cents     bigint not null default 0 check (rollover_cents >= 0),
  payout_table       numeric[] not null default '{35,20,12,8,6,5,4,4,3,3}'
                     check (public.pct_sum(payout_table) <= 100),
  pts_swiss_30       integer not null default 5 check (pts_swiss_30 >= 0),
  pts_swiss_advance  integer not null default 2 check (pts_swiss_advance >= 0),
  pts_swiss_03       integer not null default 5 check (pts_swiss_03 >= 0),
  pts_playoff_qf     integer not null default 3 check (pts_playoff_qf >= 0),
  pts_playoff_sf     integer not null default 5 check (pts_playoff_sf >= 0),
  pts_playoff_final  integer not null default 10 check (pts_playoff_final >= 0),
  -- множители очков по этапам: [Stage 1, Stage 2, Stage 3]
  stage_multipliers  numeric[] not null default '{1,1.25,1.5}',
  bonus_multiplier   numeric(4,2) not null default 1 check (bonus_multiplier between 0 and 10),
  vip_multiplier     numeric(4,2) not null default 1.5 check (vip_multiplier between 1 and 10),
  created_at         timestamptz not null default now(),
  check (ends_at > starts_at),
  check (array_length(stage_multipliers, 1) = 3)
);

-- ---------------------------------------------------------------------
-- Команды и турниры
-- ---------------------------------------------------------------------
create table public.teams (
  id         uuid primary key default gen_random_uuid(),
  name       text not null unique check (char_length(name) between 2 and 40),
  tag        text not null unique check (tag ~ '^[A-Z0-9]{2,6}$'),
  logo_url   text,
  region     text not null default 'EU' check (region in ('EU', 'CIS', 'NA', 'SA', 'ASIA', 'OCE', 'MENA')),
  color      text not null default '#F59E0B' check (color ~ '^#[0-9A-Fa-f]{6}$'),
  created_at timestamptz not null default now()
);

create table public.tournaments (
  id               uuid primary key default gen_random_uuid(),
  season_id        uuid references public.seasons (id) on delete set null,
  slug             text not null unique check (slug ~ '^[a-z0-9-]{3,48}$'),
  name             text not null,
  logo_url         text,
  location         text,
  status           public.tournament_status not null default 'draft',
  starts_at        timestamptz not null,
  ends_at          timestamptz not null,
  base_prize_cents bigint not null default 0 check (base_prize_cents >= 0),
  grand_pool_pct   numeric(5,2) not null default 60,
  master_pool_pct  numeric(5,2) not null default 25,
  is_vip           boolean not null default false,
  settled_at       timestamptz,
  created_at       timestamptz not null default now(),
  check (grand_pool_pct >= 0 and master_pool_pct >= 0 and grand_pool_pct + master_pool_pct <= 100),
  check (ends_at >= starts_at)
);

create table public.stages (
  id            uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references public.tournaments (id) on delete cascade,
  ord           smallint not null check (ord between 1 and 3),
  kind          public.stage_kind not null,
  name          text not null,
  lock_at       timestamptz not null,
  status        public.stage_status not null default 'draft',
  unique (tournament_id, ord),
  check ((ord < 3 and kind = 'swiss') or (ord = 3 and kind = 'playoffs'))
);

create table public.stage_teams (
  stage_id uuid not null references public.stages (id) on delete cascade,
  team_id  uuid not null references public.teams (id) on delete restrict,
  seed     smallint,
  primary key (stage_id, team_id)
);

-- Фактические итоги швейцарского этапа
create table public.swiss_results (
  stage_id uuid not null,
  team_id  uuid not null,
  bucket   public.swiss_bucket not null,
  primary key (stage_id, team_id),
  foreign key (stage_id, team_id) references public.stage_teams (stage_id, team_id) on delete cascade
);

-- Сетка плей-офф: round 1 = QF (4), 2 = SF (2), 3 = Grand Final (1); победитель финала = чемпион
create table public.playoff_matches (
  id       uuid primary key default gen_random_uuid(),
  stage_id uuid not null references public.stages (id) on delete cascade,
  round    smallint not null check (round between 1 and 3),
  slot     smallint not null,
  team_a   uuid references public.teams (id),
  team_b   uuid references public.teams (id),
  winner   uuid references public.teams (id),
  unique (stage_id, round, slot),
  check ((round = 1 and slot between 1 and 4) or (round = 2 and slot between 1 and 2) or (round = 3 and slot = 1)),
  check (team_a is null or team_b is null or team_a <> team_b),
  check (winner is null or winner = team_a or winner = team_b)
);

-- Бонусные вопросы (очки, без коэффициентов)
create table public.bonus_questions (
  id                uuid primary key default gen_random_uuid(),
  tournament_id     uuid not null references public.tournaments (id) on delete cascade,
  ord               smallint not null default 0,
  prompt            text not null check (char_length(prompt) between 3 and 160),
  points            integer not null default 3 check (points between 0 and 100),
  lock_at           timestamptz not null,
  correct_option_id uuid,
  is_void           boolean not null default false,
  created_at        timestamptz not null default now()
);

create table public.bonus_options (
  id          uuid primary key default gen_random_uuid(),
  question_id uuid not null references public.bonus_questions (id) on delete cascade,
  label       text not null check (char_length(label) between 1 and 60),
  team_id     uuid references public.teams (id) on delete set null,
  ord         smallint not null default 0
);

alter table public.bonus_questions
  add constraint bonus_questions_correct_fk
  foreign key (correct_option_id) references public.bonus_options (id) on delete set null;

-- ---------------------------------------------------------------------
-- Прогнозы пользователей
-- ---------------------------------------------------------------------
create table public.pickem_entries (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users (id) on delete cascade,
  tournament_id uuid not null references public.tournaments (id) on delete cascade,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (user_id, tournament_id)
);

create table public.swiss_picks (
  entry_id uuid not null references public.pickem_entries (id) on delete cascade,
  stage_id uuid not null references public.stages (id) on delete cascade,
  team_id  uuid not null references public.teams (id),
  bucket   public.swiss_bucket not null check (bucket <> 'eliminated'),
  primary key (entry_id, stage_id, team_id)
);

create table public.playoff_picks (
  entry_id uuid not null references public.pickem_entries (id) on delete cascade,
  match_id uuid not null references public.playoff_matches (id) on delete cascade,
  team_id  uuid not null references public.teams (id),
  primary key (entry_id, match_id)
);

create table public.bonus_answers (
  entry_id    uuid not null references public.pickem_entries (id) on delete cascade,
  question_id uuid not null references public.bonus_questions (id) on delete cascade,
  option_id   uuid not null references public.bonus_options (id) on delete cascade,
  primary key (entry_id, question_id)
);

-- ---------------------------------------------------------------------
-- Членство в клубе (выслуга) и платежи
-- ---------------------------------------------------------------------
create table public.memberships (
  user_id              uuid primary key references auth.users (id) on delete cascade,
  status               public.membership_status not null default 'none',
  plan_id              uuid references public.subscription_plans (id),
  streak_months        integer not null default 0 check (streak_months >= 0),
  streak_started_at    timestamptz,
  current_period_start timestamptz,
  current_period_end   timestamptz,
  canceled_at          timestamptz,
  updated_at           timestamptz not null default now()
);

create table public.subscription_payments (
  id                       uuid primary key default gen_random_uuid(),
  user_id                  uuid not null references auth.users (id) on delete cascade,
  plan_id                  uuid not null references public.subscription_plans (id),
  provider                 text not null,
  provider_ref             text not null,
  amount_cents             bigint not null check (amount_cents > 0),
  currency                 text not null,
  period_start             timestamptz not null,
  period_end               timestamptz not null,
  created_at               timestamptz not null default now(),
  unique (provider, provider_ref),
  check (period_end > period_start)
);

-- Отчисления от подписок в призовые фонды
create table public.pool_contributions (
  id            uuid primary key default gen_random_uuid(),
  payment_id    uuid not null unique references public.subscription_payments (id) on delete restrict,
  tournament_id uuid references public.tournaments (id) on delete restrict,
  season_id     uuid references public.seasons (id) on delete restrict,
  amount_cents  bigint not null check (amount_cents > 0),
  created_at    timestamptz not null default now(),
  check (tournament_id is not null or season_id is not null)
);

create table public.season_shields (
  user_id   uuid not null references auth.users (id) on delete cascade,
  season_id uuid not null references public.seasons (id) on delete cascade,
  used      integer not null default 0 check (used >= 0),
  primary key (user_id, season_id)
);

-- ---------------------------------------------------------------------
-- Результаты расчёта
-- ---------------------------------------------------------------------
create table public.entry_scores (
  entry_id           uuid primary key references public.pickem_entries (id) on delete cascade,
  user_id            uuid not null references auth.users (id) on delete cascade,
  tournament_id      uuid not null references public.tournaments (id) on delete cascade,
  season_id          uuid references public.seasons (id) on delete set null,
  swiss_points       numeric(10,2) not null default 0,
  playoff_points     numeric(10,2) not null default 0,
  bonus_points       numeric(10,2) not null default 0,
  raw_points         numeric(10,2) not null default 0,
  correct_slots      integer not null default 0,
  total_slots        integer not null default 0,
  mistakes           integer not null default 0,
  shield_used        boolean not null default false,
  effective_mistakes integer not null default 0,
  is_club            boolean not null default false,
  tier               public.tenure_tier,
  multiplier         numeric(5,3) not null default 1,
  season_points      numeric(10,2) not null default 0,
  pool               text check (pool in ('grand', 'master')),
  prize_cents        bigint not null default 0,
  settled_at         timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Экономика: кошельки, леджер, реквизиты, заявки
-- ---------------------------------------------------------------------
create table public.wallets (
  user_id            uuid primary key references auth.users (id) on delete cascade,
  available_cents    bigint not null default 0 check (available_cents >= 0),
  held_cents         bigint not null default 0 check (held_cents >= 0),
  lifetime_won_cents bigint not null default 0 check (lifetime_won_cents >= 0),
  updated_at         timestamptz not null default now()
);

create table public.ledger (
  id                  bigint generated always as identity primary key,
  user_id             uuid not null references auth.users (id) on delete restrict,
  kind                public.ledger_kind not null,
  amount_cents        bigint not null,
  balance_after_cents bigint not null,
  tournament_id       uuid references public.tournaments (id),
  season_id           uuid references public.seasons (id),
  withdrawal_id       uuid,
  idempotency_key     text not null unique,
  meta                jsonb not null default '{}'::jsonb,
  created_at          timestamptz not null default now()
);

-- Реквизиты: полный адрес видит только владелец и админ, уникальность — по хешу
create table public.payout_accounts (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references auth.users (id) on delete cascade,
  method         public.payout_method not null,
  details        text not null,
  details_masked text not null,
  details_hash   text not null unique,
  created_at     timestamptz not null default now()
);

create table public.withdrawals (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null references auth.users (id) on delete restrict,
  payout_account_id uuid not null references public.payout_accounts (id) on delete restrict,
  amount_cents      bigint not null check (amount_cents > 0),
  status            public.withdrawal_status not null default 'new',
  priority          boolean not null default false,
  tier              public.tenure_tier,
  admin_note        text,
  reviewed_by       uuid references auth.users (id),
  client_request_id uuid not null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  processed_at      timestamptz,
  unique (user_id, client_request_id)
);

alter table public.ledger
  add constraint ledger_withdrawal_fk foreign key (withdrawal_id) references public.withdrawals (id);

create table public.settlement_runs (
  id         bigint generated always as identity primary key,
  scope      text not null check (scope in ('tournament', 'season')),
  ref_id     uuid not null,
  run_by     uuid references auth.users (id),
  summary    jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (scope, ref_id)
);

create table public.audit_log (
  id         bigint generated always as identity primary key,
  actor      uuid,
  action     text not null,
  entity     text,
  entity_id  uuid,
  payload    jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Индексы
-- ---------------------------------------------------------------------
create index on public.tournaments (season_id);
create index on public.tournaments (status, starts_at);
create index on public.stages (tournament_id);
create index on public.stage_teams (team_id);
create index on public.playoff_matches (stage_id);
create index on public.bonus_questions (tournament_id);
create index on public.bonus_options (question_id);
create index on public.pickem_entries (tournament_id);
create index on public.swiss_picks (stage_id);
create index on public.playoff_picks (match_id);
create index on public.bonus_answers (question_id);
create index on public.subscription_payments (user_id, period_end desc);
create index on public.pool_contributions (tournament_id);
create index on public.pool_contributions (season_id);
create index on public.entry_scores (season_id, user_id);
create index on public.entry_scores (tournament_id);
create index on public.ledger (user_id, created_at desc);
create index on public.payout_accounts (user_id);
create index on public.withdrawals (status, priority desc, created_at);
create index on public.withdrawals (user_id, created_at desc);
create index on public.audit_log (entity, entity_id);
