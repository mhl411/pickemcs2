-- =====================================================================
-- CS2 Pick'Em Club — 0016: тариф Pro
-- Уровень тарифа: free (нет подписки) | base | pro — единый источник правды plan_level(user).
-- Механики Pro (все проверки — на сервере):
--   А. Тактическая страховка пика — N раз за сезон (club_settings.pro_insurance_per_season, по умолчанию 1)
--   Б. Аналитика Pro — форма команд и распределение пиков: комьюнити vs топ-100 сезона
--   В. Приватные лиги — base: club_settings.base_max_leagues (1), pro: без лимита + свои правила
--   Г. Лидерборд Pro — сезонная таблица только игроков Pro (не-Pro видят топ-3)
--   Д. Бейдж PRO — pro_flags(users)
-- =====================================================================

-- ---------------------------------------------------------------------
-- Конфиг: уровень тарифа, лимиты, тариф Pro
-- ---------------------------------------------------------------------
alter table public.subscription_plans add column if not exists level text not null default 'base'
  check (level in ('base', 'pro'));
alter table public.club_settings add column if not exists pro_insurance_per_season integer not null default 1
  check (pro_insurance_per_season between 0 and 10);
alter table public.club_settings add column if not exists base_max_leagues integer not null default 1
  check (base_max_leagues between 0 and 50);
alter table public.seasons add column if not exists pro_prize_note text
  check (pro_prize_note is null or length(pro_prize_note) <= 300);

insert into public.subscription_plans (code, title, price_cents, currency, period_months, is_active, sort, level, auto_renew)
values ('club-pro', 'Pro · месяц', 5000, 'USD', 1, true, 2, 'pro', true)
on conflict (code) do nothing;

-- уровень тарифа игрока: доступ сохраняется до конца оплаченного периода (в т.ч. после отмены)
create or replace function public.plan_level(p_user uuid)
returns text language sql stable security definer set search_path = ''
as $$
  select coalesce((
    select coalesce(sp.level, 'base')
      from public.memberships m
      left join public.subscription_plans sp on sp.id = m.plan_id
     where m.user_id = p_user
       and m.status in ('active', 'canceled')
       and m.current_period_end > now()
  ), 'free')
$$;

create or replace function public._current_season()
returns uuid language sql stable security definer set search_path = ''
as $$
  select s.id from public.seasons s
   order by (s.status = 'active') desc, s.starts_at desc nulls last
   limit 1
$$;

-- ---------------------------------------------------------------------
-- А. Страховка пика
-- ---------------------------------------------------------------------
create table public.pick_insurance (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users (id) on delete cascade,
  season_id     uuid references public.seasons (id) on delete set null,
  tournament_id uuid not null references public.tournaments (id) on delete cascade,
  stage_id      uuid not null references public.stages (id) on delete cascade,
  kind          public.stage_kind not null,
  detail        jsonb not null,
  used_at       timestamptz not null default now()
);
create index pick_insurance_user_idx on public.pick_insurance (user_id, season_id);
alter table public.pick_insurance enable row level security;
grant select on public.pick_insurance to authenticated;
create policy pick_insurance_read_own on public.pick_insurance for select to authenticated
  using (user_id = (select auth.uid()) or public.is_admin());

-- замок прогнозов пропускает только запись из RPC страховки (флаг транзакции)
create or replace function public._picks_stage_open()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_stage uuid;
  v_phase text;
begin
  if current_setting('pickem.insurance', true) = 'on' then
    return new;
  end if;
  if tg_table_name = 'swiss_picks' then
    v_stage := new.stage_id;
  else
    select m.stage_id into v_stage from public.playoff_matches m where m.id = new.match_id;
  end if;
  v_phase := public.stage_phase(v_stage);
  if v_phase = 'upcoming' then
    raise exception 'STAGE_NOT_READY' using hint = 'Стейдж ожидает итогов предыдущего этапа';
  elsif v_phase <> 'open' then
    raise exception 'STAGE_LOCKED';
  end if;
  return new;
end
$$;

-- общие проверки: Pro, этап закрыт (идут матчи), лимит сезона; возвращает запись прогноза
create or replace function public._insurance_guard(p_uid uuid, p_stage uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_st     public.stages%rowtype;
  v_t      public.tournaments%rowtype;
  v_entry  uuid;
  v_limit  integer;
  v_used   integer;
  v_phase  text;
begin
  if p_uid is null then raise exception 'AUTH_REQUIRED' using errcode = '28000'; end if;
  if exists (select 1 from public.profiles p where p.id = p_uid and p.is_banned) then raise exception 'ACCOUNT_BANNED'; end if;
  if public.plan_level(p_uid) <> 'pro' then raise exception 'PRO_REQUIRED'; end if;

  select * into v_st from public.stages s where s.id = p_stage;
  if not found then raise exception 'STAGE_NOT_FOUND'; end if;
  select * into v_t from public.tournaments t where t.id = v_st.tournament_id;

  v_phase := public.stage_phase(p_stage);
  if v_phase = 'open' then raise exception 'INSURANCE_STAGE_OPEN'; end if;      -- пока приём открыт, пик меняется бесплатно
  if v_phase <> 'locked' then raise exception 'INSURANCE_TOO_LATE'; end if;     -- этап завершён или не начат

  select e.id into v_entry from public.pickem_entries e where e.user_id = p_uid and e.tournament_id = v_t.id;
  if v_entry is null then raise exception 'INSURANCE_NO_PICKS'; end if;

  -- атомарность лимита: один игрок — одна страховка за раз
  perform pg_advisory_xact_lock(hashtextextended('insurance:' || p_uid::text, 0));
  select cs.pro_insurance_per_season into v_limit from public.club_settings cs where cs.id = 1;
  select count(*) into v_used from public.pick_insurance pi
   where pi.user_id = p_uid and pi.season_id is not distinct from v_t.season_id;
  if v_used >= coalesce(v_limit, 1) then raise exception 'INSURANCE_LIMIT'; end if;

  return jsonb_build_object('entry_id', v_entry, 'tournament_id', v_t.id, 'season_id', v_t.season_id,
                            'used', v_used, 'limit', coalesce(v_limit, 1));
end
$$;

-- швейцарка: поменять местами корзины двух команд своего прогноза (число слотов не меняется);
-- обе команды ещё не решили судьбу (нет итога этапа, < 3 побед и < 3 поражений)
create or replace function public.use_insurance_swiss(p_stage uuid, p_team_a uuid, p_team_b uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_g   jsonb;
  v_ba  public.swiss_bucket;
  v_bb  public.swiss_bucket;
  v_team uuid;
begin
  v_g := public._insurance_guard(v_uid, p_stage);
  if (select s.kind from public.stages s where s.id = p_stage) <> 'swiss' then raise exception 'BAD_PAYLOAD'; end if;
  if p_team_a = p_team_b then raise exception 'INSURANCE_BAD_PICK'; end if;

  select sp.bucket into v_ba from public.swiss_picks sp
   where sp.entry_id = (v_g ->> 'entry_id')::uuid and sp.stage_id = p_stage and sp.team_id = p_team_a;
  select sp.bucket into v_bb from public.swiss_picks sp
   where sp.entry_id = (v_g ->> 'entry_id')::uuid and sp.stage_id = p_stage and sp.team_id = p_team_b;
  if v_ba is null or v_bb is null or v_ba = v_bb then raise exception 'INSURANCE_BAD_PICK'; end if;

  foreach v_team in array array[p_team_a, p_team_b] loop
    if exists (select 1 from public.swiss_results r where r.stage_id = p_stage and r.team_id = v_team)
       or (select count(*) from public.swiss_matches m where m.stage_id = p_stage and m.winner = v_team) >= 3
       or (select count(*) from public.swiss_matches m where m.stage_id = p_stage and m.winner is not null
             and v_team in (m.team_a, m.team_b) and m.winner <> v_team) >= 3 then
      raise exception 'INSURANCE_TEAM_DECIDED';
    end if;
  end loop;

  perform set_config('pickem.insurance', 'on', true);
  update public.swiss_picks sp set bucket = case when sp.team_id = p_team_a then v_bb else v_ba end
   where sp.entry_id = (v_g ->> 'entry_id')::uuid and sp.stage_id = p_stage and sp.team_id in (p_team_a, p_team_b);
  perform set_config('pickem.insurance', 'off', true);

  insert into public.pick_insurance (user_id, season_id, tournament_id, stage_id, kind, detail)
  values (v_uid, (v_g ->> 'season_id')::uuid, (v_g ->> 'tournament_id')::uuid, p_stage, 'swiss',
          jsonb_build_object('team_a', p_team_a, 'from_a', v_ba, 'team_b', p_team_b, 'from_b', v_bb));
  perform public._audit('pick_insurance', 'stages', p_stage, jsonb_build_object('user', v_uid, 'kind', 'swiss'));

  return jsonb_build_object('ok', true, 'used', (v_g ->> 'used')::int + 1, 'limit', (v_g ->> 'limit')::int);
end
$$;

-- плей-офф: сменить победителя ещё не сыгранного матча
create or replace function public.use_insurance_playoff(p_match uuid, p_team uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_m   public.playoff_matches%rowtype;
  v_g   jsonb;
  v_old uuid;
begin
  select * into v_m from public.playoff_matches m where m.id = p_match;
  if not found then raise exception 'BAD_PAYLOAD'; end if;
  v_g := public._insurance_guard(v_uid, v_m.stage_id);
  if v_m.winner is not null then raise exception 'INSURANCE_TEAM_DECIDED'; end if;
  if v_m.team_a is null or v_m.team_b is null or p_team not in (v_m.team_a, v_m.team_b) then raise exception 'INSURANCE_BAD_PICK'; end if;

  select pp.team_id into v_old from public.playoff_picks pp
   where pp.entry_id = (v_g ->> 'entry_id')::uuid and pp.match_id = p_match;
  if v_old is null or v_old = p_team then raise exception 'INSURANCE_BAD_PICK'; end if;

  perform set_config('pickem.insurance', 'on', true);
  update public.playoff_picks pp set team_id = p_team
   where pp.entry_id = (v_g ->> 'entry_id')::uuid and pp.match_id = p_match;
  perform set_config('pickem.insurance', 'off', true);

  insert into public.pick_insurance (user_id, season_id, tournament_id, stage_id, kind, detail)
  values (v_uid, (v_g ->> 'season_id')::uuid, (v_g ->> 'tournament_id')::uuid, v_m.stage_id, 'playoffs',
          jsonb_build_object('match', p_match, 'from', v_old, 'to', p_team));
  perform public._audit('pick_insurance', 'stages', v_m.stage_id, jsonb_build_object('user', v_uid, 'kind', 'playoffs'));

  return jsonb_build_object('ok', true, 'used', (v_g ->> 'used')::int + 1, 'limit', (v_g ->> 'limit')::int);
end
$$;

-- ---------------------------------------------------------------------
-- Состояние подписки (для useSubscription)
-- ---------------------------------------------------------------------
create or replace function public.get_my_subscription()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_uid    uuid := auth.uid();
  v_m      public.memberships%rowtype;
  v_level  text;
  v_season uuid := public._current_season();
  v_cs     public.club_settings%rowtype;
begin
  if v_uid is null then return null; end if;
  select * into v_m from public.memberships m where m.user_id = v_uid;
  select * into v_cs from public.club_settings c where c.id = 1;
  v_level := public.plan_level(v_uid);
  return jsonb_build_object(
    'plan', v_level,
    'status', case when v_level = 'free' then 'none' when v_m.status = 'active' then 'active' else 'canceled' end,
    'renews_at', v_m.current_period_end,
    'auto_renew', coalesce(v_m.auto_renew, false),
    'cancel_at_period_end', v_level <> 'free' and not coalesce(v_m.auto_renew, false),
    'season_id', v_season,
    'insurance_limit', case when v_level = 'pro' then v_cs.pro_insurance_per_season else 0 end,
    'insurance_used', (select count(*) from public.pick_insurance pi where pi.user_id = v_uid and pi.season_id is not distinct from v_season),
    'insurance_log', coalesce((
      select jsonb_agg(jsonb_build_object('id', pi.id, 'tournament', t.name, 'stage', s.name, 'kind', pi.kind, 'detail', pi.detail, 'used_at', pi.used_at) order by pi.used_at desc)
        from public.pick_insurance pi
        join public.tournaments t on t.id = pi.tournament_id
        join public.stages s on s.id = pi.stage_id
       where pi.user_id = v_uid and pi.season_id is not distinct from v_season), '[]'::jsonb),
    'leagues_owned', (select count(*) from public.leagues l where l.owner_id = v_uid),
    'max_leagues', case v_level when 'pro' then null when 'base' then v_cs.base_max_leagues else 0 end
  );
end
$$;

-- отключить автопродление: доступ и стаж сохраняются до конца оплаченного периода
create or replace function public.cancel_auto_renew()
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED' using errcode = '28000'; end if;
  update public.memberships m set auto_renew = false, updated_at = now()
   where m.user_id = auth.uid() and m.status = 'active';
  if not found then raise exception 'NO_ACTIVE_SUBSCRIPTION'; end if;
  perform public._audit('auto_renew_off', 'membership', auth.uid(), '{}'::jsonb);
  return jsonb_build_object('ok', true);
end
$$;

-- ---------------------------------------------------------------------
-- В. Приватные лиги
-- ---------------------------------------------------------------------
create table public.leagues (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references auth.users (id) on delete cascade,
  name        text not null check (length(btrim(name)) between 3 and 40),
  is_private  boolean not null default true,
  scoring     text not null default 'points' check (scoring in ('points', 'accuracy', 'perfect')),
  invite_code text not null unique default upper(substr(md5(gen_random_uuid()::text), 1, 8)),
  created_at  timestamptz not null default now()
);
create table public.league_members (
  league_id uuid not null references public.leagues (id) on delete cascade,
  user_id   uuid not null references auth.users (id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (league_id, user_id)
);
create index leagues_owner_idx on public.leagues (owner_id);
create index league_members_user_idx on public.league_members (user_id);
alter table public.leagues enable row level security;
alter table public.league_members enable row level security;
-- доступ только через RPC ниже

create or replace function public.create_league(p_name text, p_private boolean default true, p_scoring text default 'points')
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid   uuid := auth.uid();
  v_level text;
  v_max   integer;
  v_owned integer;
  v_l     public.leagues%rowtype;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode = '28000'; end if;
  if exists (select 1 from public.profiles p where p.id = v_uid and p.is_banned) then raise exception 'ACCOUNT_BANNED'; end if;
  v_level := public.plan_level(v_uid);
  if v_level = 'free' then raise exception 'LEAGUES_NEED_SUBSCRIPTION'; end if;

  perform pg_advisory_xact_lock(hashtextextended('leagues:' || v_uid::text, 0));
  select count(*) into v_owned from public.leagues l where l.owner_id = v_uid;
  if v_level = 'base' then
    select cs.base_max_leagues into v_max from public.club_settings cs where cs.id = 1;
    if v_owned >= coalesce(v_max, 1) then raise exception 'LEAGUE_LIMIT_BASE'; end if;
    -- свои правила (публичная лига, другая система очков) — только Pro
    if coalesce(p_scoring, 'points') <> 'points' or not coalesce(p_private, true) then raise exception 'PRO_REQUIRED'; end if;
  elsif v_owned >= 100 then
    raise exception 'LEAGUE_LIMIT_BASE';
  end if;

  insert into public.leagues (owner_id, name, is_private, scoring)
  values (v_uid, btrim(p_name), coalesce(p_private, true), coalesce(p_scoring, 'points'))
  returning * into v_l;
  insert into public.league_members (league_id, user_id) values (v_l.id, v_uid);
  return jsonb_build_object('id', v_l.id, 'invite_code', v_l.invite_code);
end
$$;

create or replace function public.join_league(p_code text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_l   public.leagues%rowtype;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode = '28000'; end if;
  select * into v_l from public.leagues l where l.invite_code = upper(btrim(p_code));
  if not found then raise exception 'LEAGUE_NOT_FOUND'; end if;
  if (select count(*) from public.league_members m where m.league_id = v_l.id) >= 200 then raise exception 'LEAGUE_FULL'; end if;
  insert into public.league_members (league_id, user_id) values (v_l.id, v_uid) on conflict do nothing;
  return jsonb_build_object('id', v_l.id, 'name', v_l.name);
end
$$;

create or replace function public.leave_league(p_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED' using errcode = '28000'; end if;
  if exists (select 1 from public.leagues l where l.id = p_id and l.owner_id = auth.uid()) then
    delete from public.leagues l where l.id = p_id;            -- владелец удаляет лигу целиком
  else
    delete from public.league_members m where m.league_id = p_id and m.user_id = auth.uid();
  end if;
  return jsonb_build_object('ok', true);
end
$$;

create or replace function public.my_leagues()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', l.id, 'name', l.name, 'is_private', l.is_private, 'scoring', l.scoring,
           'invite_code', l.invite_code, 'is_owner', l.owner_id = auth.uid(),
           'owner', (select p.username from public.profiles p where p.id = l.owner_id),
           'members', (select count(*) from public.league_members x where x.league_id = l.id),
           'created_at', l.created_at) order by l.created_at), '[]'::jsonb)
    from public.leagues l
    join public.league_members m on m.league_id = l.id and m.user_id = auth.uid()
$$;

-- таблица лиги: сезонные очки участников текущего сезона, порядок — по правилам лиги
create or replace function public.league_standings(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_l      public.leagues%rowtype;
  v_season uuid := public._current_season();
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED' using errcode = '28000'; end if;
  select * into v_l from public.leagues l where l.id = p_id;
  if not found then raise exception 'LEAGUE_NOT_FOUND'; end if;
  if v_l.is_private and not exists (select 1 from public.league_members m where m.league_id = p_id and m.user_id = auth.uid()) then
    raise exception 'LEAGUE_NOT_FOUND';
  end if;
  return (
    with s as (
      select m.user_id, p.username,
             coalesce(sum(es.season_points), 0) as points,
             round(100.0 * sum(es.correct_slots) / nullif(sum(es.total_slots), 0), 1) as accuracy_pct,
             count(es.entry_id) filter (where es.effective_mistakes = 0) as perfect,
             count(es.entry_id) as tournaments
        from public.league_members m
        join public.profiles p on p.id = m.user_id
        left join public.entry_scores es on es.user_id = m.user_id and es.season_id is not distinct from v_season
       where m.league_id = p_id
       group by m.user_id, p.username
    )
    select jsonb_build_object(
      'league', jsonb_build_object('id', v_l.id, 'name', v_l.name, 'scoring', v_l.scoring, 'is_private', v_l.is_private),
      'rows', coalesce(jsonb_agg(jsonb_build_object(
                'rank', r.rk, 'user_id', r.user_id, 'username', r.username, 'points', r.points,
                'accuracy_pct', r.accuracy_pct, 'perfect', r.perfect, 'tournaments', r.tournaments,
                'is_pro', public.plan_level(r.user_id) = 'pro', 'is_me', r.user_id = auth.uid()) order by r.rk), '[]'::jsonb))
      from (
        select s.*, row_number() over (order by
                 case v_l.scoring when 'accuracy' then coalesce(s.accuracy_pct, 0) when 'perfect' then s.perfect else s.points end desc,
                 s.points desc, s.username) as rk
          from s
      ) r
  );
end
$$;

-- ---------------------------------------------------------------------
-- Б. Аналитика Pro
-- ---------------------------------------------------------------------
-- форма команд: последние 5 сыгранных матчей (швейцарка + плей-офф), винрейт за всё время на платформе
create or replace function public.team_form(p_team_ids uuid[])
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  if public.plan_level(auth.uid()) <> 'pro' then raise exception 'PRO_REQUIRED'; end if;
  return (
    with games as (
      select m.team_a, m.team_b, m.winner, m.score_a, m.score_b, m.created_at as at
        from public.swiss_matches m where m.winner is not null
      union all
      select m.team_a, m.team_b, m.winner, m.score_a, m.score_b, s.lock_at as at
        from public.playoff_matches m join public.stages s on s.id = m.stage_id where m.winner is not null
    ), per as (
      select t.id as team_id, g.at, g.winner = t.id as won,
             case when g.team_a = t.id then g.team_b else g.team_a end as opp
        from unnest(p_team_ids) as t(id)
        join games g on t.id in (g.team_a, g.team_b)
    )
    select coalesce(jsonb_object_agg(x.team_id, jsonb_build_object(
             'played', x.played, 'wins', x.wins,
             'winrate', case when x.played > 0 then round(100.0 * x.wins / x.played) end,
             'last', x.last)), '{}'::jsonb)
      from (
        select p.team_id, count(*) as played, count(*) filter (where p.won) as wins,
               (select jsonb_agg(case when q.won then 'W' else 'L' end order by q.at desc)
                  from (select * from per q2 where q2.team_id = p.team_id order by q2.at desc limit 5) q) as last
          from per p group by p.team_id
      ) x
  );
end
$$;

-- распределение пиков: доля игроков, поставивших команду в корзину (швейцарка) или победителем матча (плей-офф);
-- комьюнити = все прогнозы этапа, топ-100 = игроки из первой сотни сезонного рейтинга
create or replace function public.stage_pick_distribution(p_stage uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_st     public.stages%rowtype;
  v_season uuid;
  v_top    uuid[];
begin
  if public.plan_level(auth.uid()) <> 'pro' then raise exception 'PRO_REQUIRED'; end if;
  select * into v_st from public.stages s where s.id = p_stage;
  if not found then raise exception 'STAGE_NOT_FOUND'; end if;
  select t.season_id into v_season from public.tournaments t where t.id = v_st.tournament_id;
  select coalesce(array_agg(lb.user_id), '{}') into v_top from public.season_leaderboard(v_season, 100) lb;

  if v_st.kind = 'swiss' then
    return (
      with picks as (
        select sp.team_id, sp.bucket, e.user_id = any (v_top) as top
          from public.swiss_picks sp join public.pickem_entries e on e.id = sp.entry_id
         where sp.stage_id = p_stage
      ), n as (
        select count(distinct sp.entry_id) as all_n,
               count(distinct sp.entry_id) filter (where e.user_id = any (v_top)) as top_n
          from public.swiss_picks sp join public.pickem_entries e on e.id = sp.entry_id where sp.stage_id = p_stage
      )
      select jsonb_build_object('kind', 'swiss', 'community_n', n.all_n, 'top_n', n.top_n,
        'teams', coalesce((select jsonb_object_agg(x.team_id, x.v) from (
          select p.team_id, jsonb_build_object(
                   'community', jsonb_build_object(
                     '3-0', round(100.0 * count(*) filter (where p.bucket = '3-0') / nullif(n.all_n, 0)),
                     'advance', round(100.0 * count(*) filter (where p.bucket = 'advance') / nullif(n.all_n, 0)),
                     '0-3', round(100.0 * count(*) filter (where p.bucket = '0-3') / nullif(n.all_n, 0))),
                   'top', jsonb_build_object(
                     '3-0', round(100.0 * count(*) filter (where p.bucket = '3-0' and p.top) / nullif(n.top_n, 0)),
                     'advance', round(100.0 * count(*) filter (where p.bucket = 'advance' and p.top) / nullif(n.top_n, 0)),
                     '0-3', round(100.0 * count(*) filter (where p.bucket = '0-3' and p.top) / nullif(n.top_n, 0)))) as v
            from picks p group by p.team_id) x), '{}'::jsonb))
        from n
    );
  end if;

  return (
    with picks as (
      select pp.match_id, pp.team_id, e.user_id = any (v_top) as top
        from public.playoff_picks pp
        join public.pickem_entries e on e.id = pp.entry_id
        join public.playoff_matches m on m.id = pp.match_id
       where m.stage_id = p_stage
    ), n as (
      select pk.match_id, count(*) as all_n, count(*) filter (where pk.top) as top_n from picks pk group by pk.match_id
    )
    select jsonb_build_object('kind', 'playoffs',
      'community_n', coalesce((select max(all_n) from n), 0), 'top_n', coalesce((select max(top_n) from n), 0),
      'matches', coalesce((select jsonb_object_agg(x.match_id, x.v) from (
        select p.match_id, jsonb_object_agg(p.team_id, jsonb_build_object(
                 'community', round(100.0 * p.c / nullif(nn.all_n, 0)),
                 'top', round(100.0 * p.ct / nullif(nn.top_n, 0)))) as v
          from (select match_id, team_id, count(*) as c, count(*) filter (where top) as ct from picks group by match_id, team_id) p
          join n nn on nn.match_id = p.match_id
         group by p.match_id) x), '{}'::jsonb))
  );
end
$$;

-- ---------------------------------------------------------------------
-- Г. Лидерборд Pro и Д. бейдж
-- ---------------------------------------------------------------------
create or replace function public.pro_flags(p_users uuid[])
returns uuid[] language sql stable security definer set search_path = ''
as $$
  select coalesce(array_agg(u), '{}') from unnest(p_users[1:500]) as u where public.plan_level(u) = 'pro'
$$;

-- сезонная таблица только игроков Pro; не-Pro получают превью топ-3
create or replace function public.season_leaderboard_pro(p_season_id uuid, p_limit integer default 100)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_pro  boolean := public.plan_level(auth.uid()) = 'pro';
  v_rows jsonb;
begin
  select coalesce(jsonb_agg(to_jsonb(r) order by r.rank), '[]'::jsonb) into v_rows
    from (
      select row_number() over (order by lb.rank) as rank, lb.user_id, lb.username, lb.avatar_url, lb.tier, lb.gold_frame,
             lb.points, lb.tournaments, lb.perfect, lb.accuracy_pct, lb.prize_cents
        from public.season_leaderboard(p_season_id, 500) lb
       where public.plan_level(lb.user_id) = 'pro'
       order by lb.rank
       limit case when v_pro then least(greatest(coalesce(p_limit, 100), 1), 500) else 3 end
    ) r;
  return jsonb_build_object(
    'rows', v_rows,
    'preview', not v_pro,
    'prize_note', (select s.pro_prize_note from public.seasons s where s.id = p_season_id),
    'me', case when v_pro then (
      select to_jsonb(x) from (
        select row_number() over (order by lb.rank) as rank, lb.user_id, lb.points
          from public.season_leaderboard(p_season_id, 500) lb where public.plan_level(lb.user_id) = 'pro'
      ) x where x.user_id = auth.uid()) end);
end
$$;

-- ---------------------------------------------------------------------
-- Права
-- ---------------------------------------------------------------------
revoke all on function public.plan_level(uuid) from public, anon, authenticated;
revoke all on function public._current_season() from public, anon, authenticated;
revoke all on function public._insurance_guard(uuid, uuid) from public, anon, authenticated;
revoke all on function public.use_insurance_swiss(uuid, uuid, uuid) from public, anon;
revoke all on function public.use_insurance_playoff(uuid, uuid) from public, anon;
revoke all on function public.get_my_subscription() from public, anon;
revoke all on function public.cancel_auto_renew() from public, anon;
revoke all on function public.create_league(text, boolean, text) from public, anon;
revoke all on function public.join_league(text) from public, anon;
revoke all on function public.leave_league(uuid) from public, anon;
revoke all on function public.my_leagues() from public, anon;
revoke all on function public.league_standings(uuid) from public, anon;
revoke all on function public.team_form(uuid[]) from public, anon;
revoke all on function public.stage_pick_distribution(uuid) from public, anon;
revoke all on function public.pro_flags(uuid[]) from public;
revoke all on function public.season_leaderboard_pro(uuid, integer) from public;

grant execute on function
  public.use_insurance_swiss(uuid, uuid, uuid), public.use_insurance_playoff(uuid, uuid),
  public.get_my_subscription(), public.cancel_auto_renew(),
  public.create_league(text, boolean, text), public.join_league(text), public.leave_league(uuid),
  public.my_leagues(), public.league_standings(uuid),
  public.team_form(uuid[]), public.stage_pick_distribution(uuid)
to authenticated;
grant execute on function public.pro_flags(uuid[]), public.season_leaderboard_pro(uuid, integer) to anon, authenticated;
