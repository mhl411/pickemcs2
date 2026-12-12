-- =====================================================================
-- CS2 Pick'Em Club — 0003: RPC (вся бизнес-логика на стороне БД)
-- Коды ошибок возвращаются текстом исключения (UPPER_SNAKE) — клиент переводит их в сообщения.
-- =====================================================================

-- =====================================================================
-- 1. ПРОГНОЗЫ
-- =====================================================================

-- Сохранение прогноза одного этапа.
--   swiss:    p_picks = [{"team_id": uuid, "bucket": "3-0"|"advance"|"0-3"}, ...]  (≤2 / ≤7 / ≤2)
--   playoffs: p_picks = [{"match_id": uuid, "team_id": uuid}, ...]               (согласованная сетка)
create or replace function public.submit_pickem(p_stage_id uuid, p_picks jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid      uuid := auth.uid();
  v_stage    public.stages%rowtype;
  v_t        public.tournaments%rowtype;
  v_entry    uuid;
  v_total    integer;
  v_distinct integer;
  v_c30      integer;
  v_cadv     integer;
  v_c03      integer;
  v_bad      integer;
  v_joined   integer;
  v_qf       uuid[] := array[null, null, null, null]::uuid[];
  v_sf       uuid[] := array[null, null]::uuid[];
  r          record;
begin
  if v_uid is null then
    raise exception 'AUTH_REQUIRED' using errcode = '28000';
  end if;
  if exists (select 1 from public.profiles p where p.id = v_uid and p.is_banned) then
    raise exception 'ACCOUNT_BANNED';
  end if;
  if p_picks is null or jsonb_typeof(p_picks) <> 'array' or jsonb_array_length(p_picks) > 16 then
    raise exception 'BAD_PAYLOAD';
  end if;

  -- блокируем строку этапа, чтобы дедлайн и статус проверялись атомарно
  select * into v_stage from public.stages s where s.id = p_stage_id for share;
  if not found then
    raise exception 'STAGE_NOT_FOUND';
  end if;
  select * into v_t from public.tournaments t where t.id = v_stage.tournament_id;

  if v_t.status not in ('upcoming', 'live') or v_t.settled_at is not null then
    raise exception 'TOURNAMENT_CLOSED';
  end if;
  if v_stage.status <> 'open' or now() >= v_stage.lock_at then
    raise exception 'STAGE_LOCKED';
  end if;
  if v_t.is_vip and not public.has_vip_access(v_uid) then
    raise exception 'VIP_ONLY';
  end if;

  insert into public.pickem_entries (user_id, tournament_id)
  values (v_uid, v_t.id)
  on conflict (user_id, tournament_id) do update set updated_at = now()
  returning id into v_entry;

  if v_stage.kind = 'swiss' then
    select count(*),
           count(distinct x ->> 'team_id'),
           count(*) filter (where x ->> 'bucket' = '3-0'),
           count(*) filter (where x ->> 'bucket' = 'advance'),
           count(*) filter (where x ->> 'bucket' = '0-3'),
           count(*) filter (where coalesce(x ->> 'bucket', '') not in ('3-0', 'advance', '0-3'))
      into v_total, v_distinct, v_c30, v_cadv, v_c03, v_bad
      from jsonb_array_elements(p_picks) as x;

    if v_bad > 0 then raise exception 'INVALID_BUCKET'; end if;
    if v_total <> v_distinct then raise exception 'DUPLICATE_TEAM'; end if;
    if v_c30 > 2 or v_cadv > 7 or v_c03 > 2 then raise exception 'BUCKET_OVERFLOW'; end if;

    if exists (
      select 1 from jsonb_array_elements(p_picks) as x
       where not exists (select 1 from public.stage_teams st
                          where st.stage_id = p_stage_id and st.team_id = (x ->> 'team_id')::uuid)) then
      raise exception 'TEAM_NOT_IN_STAGE';
    end if;

    delete from public.swiss_picks sp where sp.entry_id = v_entry and sp.stage_id = p_stage_id;
    insert into public.swiss_picks (entry_id, stage_id, team_id, bucket)
    select v_entry, p_stage_id, (x ->> 'team_id')::uuid, (x ->> 'bucket')::public.swiss_bucket
      from jsonb_array_elements(p_picks) as x;

  else
    select count(*), count(distinct x ->> 'match_id')
      into v_total, v_distinct
      from jsonb_array_elements(p_picks) as x;
    if v_total <> v_distinct or v_total > 7 then raise exception 'DUPLICATE_MATCH'; end if;

    v_joined := 0;
    for r in
      select m.id, m.round, m.slot, m.team_a, m.team_b, (x ->> 'team_id')::uuid as pick
        from jsonb_array_elements(p_picks) as x
        join public.playoff_matches m on m.id = (x ->> 'match_id')::uuid and m.stage_id = p_stage_id
       order by m.round, m.slot
    loop
      v_joined := v_joined + 1;
      if r.pick is null then raise exception 'INVALID_PICK'; end if;

      if r.round = 1 then
        if r.team_a is null or r.team_b is null then raise exception 'PLAYOFF_TEAMS_NOT_SET'; end if;
        if r.pick <> r.team_a and r.pick <> r.team_b then raise exception 'INVALID_PICK'; end if;
        v_qf[r.slot] := r.pick;
      elsif r.round = 2 then
        if r.pick is distinct from v_qf[2 * r.slot - 1] and r.pick is distinct from v_qf[2 * r.slot] then
          raise exception 'INVALID_PICK' using hint = 'Полуфиналист должен быть выбран победителем своего четвертьфинала';
        end if;
        v_sf[r.slot] := r.pick;
      else
        if r.pick is distinct from v_sf[1] and r.pick is distinct from v_sf[2] then
          raise exception 'INVALID_PICK' using hint = 'Финалист должен быть выбран победителем полуфинала';
        end if;
      end if;
    end loop;

    if v_joined <> v_total then raise exception 'MATCH_NOT_IN_STAGE'; end if;

    delete from public.playoff_picks pp
     using public.playoff_matches m
     where pp.match_id = m.id and m.stage_id = p_stage_id and pp.entry_id = v_entry;
    insert into public.playoff_picks (entry_id, match_id, team_id)
    select v_entry, (x ->> 'match_id')::uuid, (x ->> 'team_id')::uuid
      from jsonb_array_elements(p_picks) as x;
  end if;

  return jsonb_build_object('entry_id', v_entry, 'stage_id', p_stage_id, 'saved', jsonb_array_length(p_picks));
end
$$;

-- Ответы на бонусные вопросы: p_answers = [{"question_id": uuid, "option_id": uuid}, ...]
create or replace function public.submit_bonus_answers(p_tournament_id uuid, p_answers jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid   uuid := auth.uid();
  v_t     public.tournaments%rowtype;
  v_entry uuid;
  v_count integer;
  r       record;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode = '28000'; end if;
  if exists (select 1 from public.profiles p where p.id = v_uid and p.is_banned) then
    raise exception 'ACCOUNT_BANNED';
  end if;
  if p_answers is null or jsonb_typeof(p_answers) <> 'array' or jsonb_array_length(p_answers) > 10 then
    raise exception 'BAD_PAYLOAD';
  end if;

  select * into v_t from public.tournaments t where t.id = p_tournament_id;
  if not found or v_t.status not in ('upcoming', 'live') or v_t.settled_at is not null then
    raise exception 'TOURNAMENT_CLOSED';
  end if;
  if v_t.is_vip and not public.has_vip_access(v_uid) then raise exception 'VIP_ONLY'; end if;

  select count(distinct x ->> 'question_id') into v_count from jsonb_array_elements(p_answers) as x;
  if v_count <> jsonb_array_length(p_answers) then raise exception 'DUPLICATE_QUESTION'; end if;

  insert into public.pickem_entries (user_id, tournament_id)
  values (v_uid, p_tournament_id)
  on conflict (user_id, tournament_id) do update set updated_at = now()
  returning id into v_entry;

  for r in
    select (x ->> 'question_id')::uuid as qid, (x ->> 'option_id')::uuid as oid
      from jsonb_array_elements(p_answers) as x
  loop
    if not exists (select 1 from public.bonus_questions q
                    where q.id = r.qid and q.tournament_id = p_tournament_id and not q.is_void) then
      raise exception 'QUESTION_NOT_FOUND';
    end if;
    if exists (select 1 from public.bonus_questions q where q.id = r.qid and now() >= q.lock_at) then
      raise exception 'QUESTION_LOCKED';
    end if;
    if not exists (select 1 from public.bonus_options o where o.id = r.oid and o.question_id = r.qid) then
      raise exception 'OPTION_NOT_IN_QUESTION';
    end if;

    insert into public.bonus_answers (entry_id, question_id, option_id)
    values (v_entry, r.qid, r.oid)
    on conflict (entry_id, question_id) do update set option_id = excluded.option_id;
  end loop;

  return jsonb_build_object('entry_id', v_entry, 'saved', jsonb_array_length(p_answers));
end
$$;

-- Полный прогноз текущего пользователя по турниру
create or replace function public.get_my_entry(p_tournament_id uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'entry_id', e.id,
    'updated_at', e.updated_at,
    'swiss', coalesce((select jsonb_agg(jsonb_build_object('stage_id', sp.stage_id, 'team_id', sp.team_id, 'bucket', sp.bucket))
                         from public.swiss_picks sp where sp.entry_id = e.id), '[]'::jsonb),
    'playoffs', coalesce((select jsonb_agg(jsonb_build_object('match_id', pp.match_id, 'team_id', pp.team_id))
                            from public.playoff_picks pp where pp.entry_id = e.id), '[]'::jsonb),
    'bonus', coalesce((select jsonb_agg(jsonb_build_object('question_id', ba.question_id, 'option_id', ba.option_id))
                         from public.bonus_answers ba where ba.entry_id = e.id), '[]'::jsonb),
    'score', (select to_jsonb(es) - 'user_id' from public.entry_scores es where es.entry_id = e.id)
  )
  from public.pickem_entries e
  where e.user_id = auth.uid() and e.tournament_id = p_tournament_id
$$;

-- =====================================================================
-- 2. ПРИЗОВОЙ ПУЛ И РЕЙТИНГ (публичное чтение)
-- =====================================================================
create or replace function public.get_tournament_pool(p_tournament_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_t       public.tournaments%rowtype;
  v_contrib bigint;
  v_total   bigint;
  v_grand   bigint;
  v_master  bigint;
begin
  select * into v_t from public.tournaments t where t.id = p_tournament_id;
  if not found then raise exception 'TOURNAMENT_NOT_FOUND'; end if;

  select coalesce(sum(pc.amount_cents), 0) into v_contrib
    from public.pool_contributions pc where pc.tournament_id = p_tournament_id;

  v_total  := v_t.base_prize_cents + v_contrib;
  v_grand  := floor(v_total * v_t.grand_pool_pct / 100);
  v_master := floor(v_total * v_t.master_pool_pct / 100);

  return jsonb_build_object(
    'tournament_id',       p_tournament_id,
    'base_cents',          v_t.base_prize_cents,
    'contributions_cents', v_contrib,
    'total_cents',         v_total,
    'grand_cents',         v_grand,
    'master_cents',        v_master,
    'season_share_cents',  v_total - v_grand - v_master,
    'grand_pct',           v_t.grand_pool_pct,
    'master_pct',          v_t.master_pool_pct,
    'entries',             (select count(*) from public.pickem_entries e where e.tournament_id = p_tournament_id),
    'settled',             v_t.settled_at is not null,
    'grand_winners',       (select count(*) from public.entry_scores es where es.tournament_id = p_tournament_id and es.pool = 'grand'),
    'master_winners',      (select count(*) from public.entry_scores es where es.tournament_id = p_tournament_id and es.pool = 'master')
  );
end
$$;

create or replace function public.season_leaderboard(p_season_id uuid, p_limit integer default 100)
returns table (
  rank        bigint,
  user_id     uuid,
  username    text,
  avatar_url  text,
  tier        public.tenure_tier,
  gold_frame  boolean,
  points      numeric,
  tournaments bigint,
  perfect     bigint
)
language sql stable security definer set search_path = ''
as $$
  with agg as (
    select es.user_id,
           sum(es.season_points)                        as points,
           count(*)                                     as tournaments,
           count(*) filter (where es.effective_mistakes = 0) as perfect,
           sum(es.correct_slots)                        as correct,
           min(es.settled_at)                           as first_at
      from public.entry_scores es
      join public.profiles p on p.id = es.user_id and not p.is_banned
     where es.season_id = p_season_id and es.is_club
     group by es.user_id
  )
  select row_number() over (order by a.points desc, a.correct desc, a.first_at asc, a.user_id) as rank,
         a.user_id, p.username, p.avatar_url,
         public.effective_tier(a.user_id) as tier,
         coalesce((select t.gold_frame from public.tenure_tiers t where t.tier = public.effective_tier(a.user_id)), false),
         a.points, a.tournaments, a.perfect
    from agg a
    join public.profiles p on p.id = a.user_id
   order by rank
   limit least(greatest(coalesce(p_limit, 100), 1), 500)
$$;

-- =====================================================================
-- 3. КЛУБ: статус, выслуга, подписка
-- =====================================================================
create or replace function public.get_my_club()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_uid    uuid := auth.uid();
  v_m      public.memberships%rowtype;
  v_tier   public.tenure_tier;
  v_cfg    public.tenure_tiers%rowtype;
  v_w      public.wallets%rowtype;
  v_l      public.account_links%rowtype;
  v_season uuid;
  v_used   integer := 0;
begin
  if v_uid is null then return null; end if;

  select * into v_m from public.memberships m where m.user_id = v_uid;
  select * into v_w from public.wallets w where w.user_id = v_uid;
  select * into v_l from public.account_links l where l.user_id = v_uid;
  v_tier := public.effective_tier(v_uid);
  select * into v_cfg from public.tenure_tiers t where t.tier = v_tier;

  select s.id into v_season from public.seasons s where s.status = 'active' order by s.starts_at desc limit 1;
  select coalesce(ss.used, 0) into v_used from public.season_shields ss where ss.user_id = v_uid and ss.season_id = v_season;

  return jsonb_build_object(
    'user_id',          v_uid,
    'username',         (select p.username from public.profiles p where p.id = v_uid),
    'is_admin',         public.is_admin(),
    'club_active',      public.has_club_access(v_uid, now()),
    'status',           coalesce(v_m.status, 'none'),
    'plan_id',          v_m.plan_id,
    'streak_months',    coalesce(v_m.streak_months, 0),
    'streak_started_at', v_m.streak_started_at,
    'period_end',       v_m.current_period_end,
    'canceled_at',      v_m.canceled_at,
    'tier',             v_tier,
    'season_bonus_pct', coalesce(v_cfg.season_bonus_pct, 0),
    'shields_total',    coalesce(v_cfg.shields_per_season, 0),
    'shields_used',     coalesce(v_used, 0),
    'vip_access',       coalesce(v_cfg.vip_access, false),
    'priority_payout',  coalesce(v_cfg.priority_payout, false),
    'gold_frame',       coalesce(v_cfg.gold_frame, false),
    'wallet', jsonb_build_object(
      'available_cents',    coalesce(v_w.available_cents, 0),
      'held_cents',         coalesce(v_w.held_cents, 0),
      'lifetime_won_cents', coalesce(v_w.lifetime_won_cents, 0)),
    'steam_id',         v_l.steam_id,
    'steam_verified',   v_l.steam_verified_at is not null
  );
end
$$;

-- Внутренняя: применение оплаченного периода (выслуга + отчисление в призовой фонд). Идемпотентна.
create or replace function public._apply_subscription_payment(
  p_user uuid, p_plan_code text, p_provider text, p_provider_ref text,
  p_amount_cents bigint, p_currency text, p_period_start timestamptz, p_period_end timestamptz)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_plan       public.subscription_plans%rowtype;
  v_m          public.memberships%rowtype;
  v_payment    uuid;
  v_continuous boolean;
  v_streak     integer;
  v_started    timestamptz;
  v_pct        numeric;
  v_contrib    bigint;
  v_t_id       uuid;
  v_s_id       uuid;
begin
  if p_period_end <= p_period_start then raise exception 'BAD_PERIOD'; end if;

  select * into v_plan from public.subscription_plans sp where sp.code = p_plan_code;
  if not found then raise exception 'PLAN_NOT_FOUND'; end if;

  select sp.id into v_payment from public.subscription_payments sp
   where sp.provider = p_provider and sp.provider_ref = p_provider_ref;
  if found then
    return jsonb_build_object('payment_id', v_payment, 'duplicate', true);
  end if;

  insert into public.memberships (user_id) values (p_user) on conflict (user_id) do nothing;
  select * into v_m from public.memberships m where m.user_id = p_user for update;

  -- выслуга продолжается, только если подписка не отменялась и продление пришло в льготный срок
  v_continuous := v_m.status = 'active'
                  and v_m.current_period_end is not null
                  and v_m.current_period_end + public.club_grace() >= p_period_start;

  if v_continuous then
    v_streak  := v_m.streak_months + v_plan.period_months;
    v_started := v_m.streak_started_at;
  else
    v_streak  := v_plan.period_months;
    v_started := p_period_start;
  end if;

  insert into public.subscription_payments (user_id, plan_id, provider, provider_ref, amount_cents, currency, period_start, period_end)
  values (p_user, v_plan.id, p_provider, p_provider_ref, p_amount_cents, p_currency, p_period_start, p_period_end)
  returning id into v_payment;

  update public.memberships m
     set status = 'active', plan_id = v_plan.id, streak_months = v_streak, streak_started_at = v_started,
         current_period_start = p_period_start,
         current_period_end = greatest(coalesce(case when v_continuous then m.current_period_end end, p_period_end), p_period_end),
         canceled_at = null, updated_at = now()
   where m.user_id = p_user;

  -- отчисление в ближайший обычный турнир; если его нет — в сезонный фонд
  select coalesce(cs.pool_contribution_pct, 0) into v_pct from public.club_settings cs where cs.id = 1;
  v_contrib := floor(p_amount_cents * coalesce(v_pct, 0) / 100);

  if v_contrib > 0 then
    select t.id, t.season_id into v_t_id, v_s_id
      from public.tournaments t
     where t.status in ('upcoming', 'live') and t.settled_at is null and not t.is_vip
     order by t.starts_at
     limit 1;

    if v_t_id is not null then
      insert into public.pool_contributions (payment_id, tournament_id, season_id, amount_cents)
      values (v_payment, v_t_id, v_s_id, v_contrib);
    else
      select s.id into v_s_id from public.seasons s where s.status = 'active' order by s.starts_at desc limit 1;
      if v_s_id is not null then
        insert into public.pool_contributions (payment_id, tournament_id, season_id, amount_cents)
        values (v_payment, null, v_s_id, v_contrib);
        update public.seasons s set rollover_cents = s.rollover_cents + v_contrib where s.id = v_s_id;
      end if;
    end if;
  end if;

  perform public._audit('subscription_payment', 'membership', p_user,
    jsonb_build_object('payment_id', v_payment, 'plan', p_plan_code, 'streak', v_streak, 'continuous', v_continuous));

  return jsonb_build_object('payment_id', v_payment, 'duplicate', false, 'streak_months', v_streak,
                            'continuous', v_continuous, 'contribution_cents', v_contrib);
end
$$;

-- Вызывается вебхуком платёжного провайдера (только service_role)
create or replace function public.record_subscription_payment(
  p_user uuid, p_plan_code text, p_provider text, p_provider_ref text,
  p_amount_cents bigint, p_currency text, p_period_start timestamptz, p_period_end timestamptz)
returns jsonb language sql security definer set search_path = ''
as $$
  select public._apply_subscription_payment(p_user, p_plan_code, p_provider, p_provider_ref,
                                            p_amount_cents, p_currency, p_period_start, p_period_end)
$$;

-- Отмена (провайдер или пользователь): доступ сохраняется до конца оплаченного периода, выслуга сбрасывается
create or replace function public._cancel_membership(p_user uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_prev integer;
begin
  select m.streak_months into v_prev from public.memberships m where m.user_id = p_user for update;
  update public.memberships m
     set status = 'canceled', streak_months = 0, streak_started_at = null, canceled_at = now(), updated_at = now()
   where m.user_id = p_user and m.status = 'active';
  if not found then raise exception 'NO_ACTIVE_SUBSCRIPTION'; end if;
  perform public._audit('subscription_cancel', 'membership', p_user, jsonb_build_object('previous_streak', v_prev));
  return jsonb_build_object('canceled', true, 'previous_streak', v_prev);
end
$$;

create or replace function public.cancel_my_subscription()
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED' using errcode = '28000'; end if;
  return public._cancel_membership(auth.uid());
end
$$;

create or replace function public.record_subscription_cancel(p_user uuid)
returns jsonb language sql security definer set search_path = ''
as $$ select public._cancel_membership(p_user) $$;

-- =====================================================================
-- 4. ANTI-ABUSE: Steam и реквизиты
-- =====================================================================
create or replace function public.link_steam(p_steam_id text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid  uuid := auth.uid();
  v_id   text := btrim(p_steam_id);
  v_link public.account_links%rowtype;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode = '28000'; end if;
  if v_id !~ '^7656119[0-9]{10}$' then
    return jsonb_build_object('ok', false, 'error', 'INVALID_STEAM_ID');
  end if;

  select * into v_link from public.account_links l where l.user_id = v_uid for update;
  if v_link.steam_verified_at is not null then
    return jsonb_build_object('ok', false, 'error', 'STEAM_ALREADY_VERIFIED');
  end if;

  if exists (select 1 from public.account_links l where l.steam_id = v_id and l.user_id <> v_uid) then
    perform public._audit('steam_collision', 'account_links', v_uid, jsonb_build_object('user_id', v_uid));
    return jsonb_build_object('ok', false, 'error', 'STEAM_IN_USE');
  end if;

  insert into public.account_links (user_id, steam_id) values (v_uid, v_id)
  on conflict (user_id) do update set steam_id = excluded.steam_id, updated_at = now();
  perform public._audit('steam_linked', 'account_links', v_uid, '{}'::jsonb);
  return jsonb_build_object('ok', true);
end
$$;

create or replace function public.add_payout_account(p_method public.payout_method, p_details text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid    uuid := auth.uid();
  v_norm   text := regexp_replace(coalesce(p_details, ''), '\s', '', 'g');
  v_hash   text;
  v_masked text;
  v_id     uuid;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode = '28000'; end if;

  if p_method = 'skrill_email' then
    v_norm := lower(v_norm);
    if v_norm !~ '^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$' then
      return jsonb_build_object('ok', false, 'error', 'INVALID_DETAILS');
    end if;
    v_masked := left(v_norm, 2) || '***' || substr(v_norm, position('@' in v_norm));
  else
    if (p_method = 'usdt_trc20' and v_norm !~ '^T[1-9A-HJ-NP-Za-km-z]{33}$')
       or (p_method = 'usdt_ton' and v_norm !~ '^(EQ|UQ)[A-Za-z0-9_-]{46}$')
       or (p_method = 'btc' and v_norm !~ '^(bc1[a-z0-9]{25,62}|[13][a-km-zA-HJ-NP-Z1-9]{25,34})$') then
      return jsonb_build_object('ok', false, 'error', 'INVALID_DETAILS');
    end if;
    v_masked := left(v_norm, 5) || '…' || right(v_norm, 4);
  end if;

  v_hash := encode(extensions.digest(p_method::text || ':' || v_norm, 'sha256'), 'hex');

  if exists (select 1 from public.payout_accounts pa where pa.details_hash = v_hash and pa.user_id <> v_uid) then
    perform public._audit('payout_details_collision', 'payout_accounts', v_uid,
                          jsonb_build_object('user_id', v_uid, 'method', p_method));
    return jsonb_build_object('ok', false, 'error', 'PAYOUT_DETAILS_IN_USE');
  end if;
  if exists (select 1 from public.payout_accounts pa where pa.details_hash = v_hash and pa.user_id = v_uid) then
    return jsonb_build_object('ok', false, 'error', 'PAYOUT_DETAILS_DUPLICATE');
  end if;
  if (select count(*) from public.payout_accounts pa where pa.user_id = v_uid) >= 3 then
    return jsonb_build_object('ok', false, 'error', 'PAYOUT_ACCOUNTS_LIMIT');
  end if;

  insert into public.payout_accounts (user_id, method, details, details_masked, details_hash)
  values (v_uid, p_method, v_norm, v_masked, v_hash)
  returning id into v_id;

  perform public._audit('payout_account_added', 'payout_accounts', v_id, jsonb_build_object('method', p_method));
  return jsonb_build_object('ok', true, 'id', v_id, 'masked', v_masked);
end
$$;

create or replace function public.remove_payout_account(p_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED' using errcode = '28000'; end if;
  if exists (select 1 from public.withdrawals w where w.payout_account_id = p_id) then
    return jsonb_build_object('ok', false, 'error', 'PAYOUT_ACCOUNT_IN_USE');
  end if;
  delete from public.payout_accounts pa where pa.id = p_id and pa.user_id = auth.uid();
  return jsonb_build_object('ok', found);
end
$$;

-- =====================================================================
-- 5. ВЫВОД ПРИЗОВ
-- =====================================================================
create or replace function public.request_withdrawal(p_payout_account_id uuid, p_amount_cents bigint, p_client_request_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid      uuid := auth.uid();
  v_cfg      public.club_settings%rowtype;
  v_existing uuid;
  v_wallet   public.wallets%rowtype;
  v_tier     public.tenure_tier;
  v_priority boolean;
  v_id       uuid;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode = '28000'; end if;
  if p_client_request_id is null then raise exception 'BAD_PAYLOAD'; end if;

  -- идемпотентность: повторный запрос с тем же client_request_id возвращает ту же заявку
  select w.id into v_existing from public.withdrawals w
   where w.user_id = v_uid and w.client_request_id = p_client_request_id;
  if found then
    return jsonb_build_object('ok', true, 'id', v_existing, 'duplicate', true);
  end if;

  if exists (select 1 from public.profiles p where p.id = v_uid and p.is_banned) then
    return jsonb_build_object('ok', false, 'error', 'ACCOUNT_BANNED');
  end if;
  if not public.has_club_access(v_uid, now()) then
    return jsonb_build_object('ok', false, 'error', 'CLUB_REQUIRED');
  end if;
  if not exists (select 1 from public.account_links l where l.user_id = v_uid and l.steam_id is not null) then
    return jsonb_build_object('ok', false, 'error', 'STEAM_REQUIRED');
  end if;
  if not exists (select 1 from public.payout_accounts pa where pa.id = p_payout_account_id and pa.user_id = v_uid) then
    return jsonb_build_object('ok', false, 'error', 'PAYOUT_ACCOUNT_NOT_FOUND');
  end if;

  select * into v_cfg from public.club_settings where id = 1;
  if p_amount_cents is null or p_amount_cents < v_cfg.min_withdrawal_cents then
    return jsonb_build_object('ok', false, 'error', 'AMOUNT_TOO_SMALL', 'min_cents', v_cfg.min_withdrawal_cents);
  end if;

  select * into v_wallet from public.wallets w where w.user_id = v_uid for update;
  if not found or v_wallet.available_cents < p_amount_cents then
    return jsonb_build_object('ok', false, 'error', 'INSUFFICIENT_FUNDS');
  end if;

  if (select count(*) from public.withdrawals w
       where w.user_id = v_uid and w.status in ('new', 'processing', 'failed')) >= v_cfg.max_open_withdrawals then
    return jsonb_build_object('ok', false, 'error', 'TOO_MANY_OPEN_WITHDRAWALS');
  end if;

  v_tier := public.effective_tier(v_uid);
  select coalesce(t.priority_payout, false) into v_priority from public.tenure_tiers t where t.tier = v_tier;

  insert into public.withdrawals (user_id, payout_account_id, amount_cents, priority, tier, client_request_id)
  values (v_uid, p_payout_account_id, p_amount_cents, coalesce(v_priority, false), v_tier, p_client_request_id)
  returning id into v_id;

  update public.wallets w
     set available_cents = w.available_cents - p_amount_cents,
         held_cents      = w.held_cents + p_amount_cents,
         updated_at      = now()
   where w.user_id = v_uid;

  insert into public.ledger (user_id, kind, amount_cents, balance_after_cents, withdrawal_id, idempotency_key)
  values (v_uid, 'withdrawal_hold', -p_amount_cents, v_wallet.available_cents - p_amount_cents, v_id, 'wd-hold:' || v_id);

  perform public._audit('withdrawal_requested', 'withdrawals', v_id, jsonb_build_object('amount_cents', p_amount_cents));
  return jsonb_build_object('ok', true, 'id', v_id, 'priority', coalesce(v_priority, false));
end
$$;

-- =====================================================================
-- 6. АДМИН: результаты, расчёт, выплаты
-- =====================================================================
create or replace function public._require_admin()
returns void language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
end
$$;

-- Фиксация итогов швейцарки: p_results = [{"team_id": uuid, "bucket": "3-0"|"advance"|"0-3"|"eliminated"}]
create or replace function public.admin_set_swiss_results(p_stage_id uuid, p_results jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_stage public.stages%rowtype;
  v_c30 integer; v_cadv integer; v_c03 integer; v_cel integer; v_total integer; v_distinct integer;
begin
  perform public._require_admin();
  select * into v_stage from public.stages s where s.id = p_stage_id;
  if not found or v_stage.kind <> 'swiss' then raise exception 'STAGE_NOT_FOUND'; end if;
  if jsonb_typeof(p_results) <> 'array' then raise exception 'BAD_PAYLOAD'; end if;

  select count(*), count(distinct x ->> 'team_id'),
         count(*) filter (where x ->> 'bucket' = '3-0'),
         count(*) filter (where x ->> 'bucket' = 'advance'),
         count(*) filter (where x ->> 'bucket' = '0-3'),
         count(*) filter (where x ->> 'bucket' = 'eliminated')
    into v_total, v_distinct, v_c30, v_cadv, v_c03, v_cel
    from jsonb_array_elements(p_results) as x;

  if v_total <> v_distinct then raise exception 'DUPLICATE_TEAM'; end if;
  if v_c30 + v_cadv + v_c03 + v_cel <> v_total then raise exception 'INVALID_BUCKET'; end if;
  if v_c30 > 2 or v_cadv > 7 or v_c03 > 2 or v_cel > 5 then raise exception 'BUCKET_OVERFLOW'; end if;

  delete from public.swiss_results sr where sr.stage_id = p_stage_id;
  insert into public.swiss_results (stage_id, team_id, bucket)
  select p_stage_id, (x ->> 'team_id')::uuid, (x ->> 'bucket')::public.swiss_bucket
    from jsonb_array_elements(p_results) as x;

  perform public._audit('swiss_results_set', 'stages', p_stage_id, jsonb_build_object('count', v_total));
  return jsonb_build_object('ok', true, 'count', v_total, 'complete', v_total = 16);
end
$$;

-- Ручная выдача периода подписки (тестирование, компенсации). Провайдер 'manual'.
create or replace function public.admin_grant_subscription(p_user uuid, p_plan_code text, p_note text default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_plan  public.subscription_plans%rowtype;
  v_start timestamptz;
  v_res   jsonb;
begin
  perform public._require_admin();
  select * into v_plan from public.subscription_plans sp where sp.code = p_plan_code;
  if not found then raise exception 'PLAN_NOT_FOUND'; end if;

  select greatest(now(), coalesce(case when m.status = 'active' then m.current_period_end end, now()))
    into v_start from public.memberships m where m.user_id = p_user;
  v_start := coalesce(v_start, now());

  v_res := public._apply_subscription_payment(
    p_user, p_plan_code, 'manual', gen_random_uuid()::text, v_plan.price_cents, v_plan.currency,
    v_start, v_start + make_interval(months => v_plan.period_months));
  perform public._audit('admin_grant_subscription', 'membership', p_user, jsonb_build_object('note', p_note));
  return v_res;
end
$$;

create or replace function public.admin_verify_steam(p_user uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  perform public._require_admin();
  update public.account_links l set steam_verified_at = now(), updated_at = now()
   where l.user_id = p_user and l.steam_id is not null;
  if not found then return jsonb_build_object('ok', false, 'error', 'STEAM_NOT_LINKED'); end if;
  perform public._audit('steam_verified', 'account_links', p_user, '{}'::jsonb);
  return jsonb_build_object('ok', true);
end
$$;

-- -------------------------------------------------------------------
-- РАСЧЁТ ТУРНИРА: очки, щиты, множители выслуги, призовые пулы. Идемпотентен.
-- -------------------------------------------------------------------
create or replace function public.settle_tournament(p_tournament_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_t            public.tournaments%rowtype;
  v_s            public.seasons%rowtype;
  v_stage        record;
  r              record;
  v_summary      jsonb;
  v_first_lock   timestamptz;
  v_total_slots  integer;
  v_cteams integer; v_c30 integer; v_cadv integer; v_c03 integer; v_cel integer;
  -- очки и множители сезона
  v_p30 numeric; v_padv numeric; v_p03 numeric; v_pqf numeric; v_psf numeric; v_pf numeric;
  v_m1 numeric; v_m2 numeric; v_m3 numeric; v_mb numeric; v_mvip numeric;
  -- пулы
  v_contrib bigint; v_pool bigint; v_grand bigint; v_master bigint; v_rollover bigint;
  v_n_grand integer := 0; v_n_master integer := 0; v_share bigint;
  v_paid_grand bigint := 0; v_paid_master bigint := 0;
  v_allowed integer; v_used integer; v_shields integer := 0;
begin
  perform public._require_admin();

  select * into v_t from public.tournaments t where t.id = p_tournament_id for update;
  if not found then raise exception 'TOURNAMENT_NOT_FOUND'; end if;

  if v_t.settled_at is not null then
    select sr.summary into v_summary from public.settlement_runs sr
     where sr.scope = 'tournament' and sr.ref_id = p_tournament_id;
    return coalesce(v_summary, '{}'::jsonb) || jsonb_build_object('already_settled', true);
  end if;

  select * into v_s from public.seasons s where s.id = v_t.season_id for update;
  if not found then raise exception 'SEASON_REQUIRED'; end if;

  -- --- проверка полноты результатов ---
  if exists (select 1 from public.stages s where s.tournament_id = p_tournament_id and now() < s.lock_at) then
    raise exception 'STAGES_NOT_LOCKED';
  end if;

  for v_stage in select * from public.stages s where s.tournament_id = p_tournament_id and s.kind = 'swiss' loop
    select count(*) into v_cteams from public.stage_teams st where st.stage_id = v_stage.id;
    select count(*) filter (where sr.bucket = '3-0'),
           count(*) filter (where sr.bucket = 'advance'),
           count(*) filter (where sr.bucket = '0-3'),
           count(*) filter (where sr.bucket = 'eliminated')
      into v_c30, v_cadv, v_c03, v_cel
      from public.swiss_results sr where sr.stage_id = v_stage.id;
    if v_cteams <> 16 or v_c30 <> 2 or v_cadv <> 7 or v_c03 <> 2 or v_cel <> 5 then
      raise exception 'SWISS_RESULTS_INCOMPLETE' using detail = v_stage.name;
    end if;
  end loop;

  if exists (select 1 from public.playoff_matches m join public.stages s on s.id = m.stage_id
              where s.tournament_id = p_tournament_id and m.winner is null) then
    raise exception 'PLAYOFF_RESULTS_INCOMPLETE';
  end if;

  if exists (select 1 from public.bonus_questions q
              where q.tournament_id = p_tournament_id and not q.is_void and q.correct_option_id is null) then
    raise exception 'BONUS_RESULTS_INCOMPLETE';
  end if;

  -- --- параметры ---
  v_p30 := v_s.pts_swiss_30;   v_padv := v_s.pts_swiss_advance; v_p03 := v_s.pts_swiss_03;
  v_pqf := v_s.pts_playoff_qf; v_psf := v_s.pts_playoff_sf;     v_pf  := v_s.pts_playoff_final;
  v_m1 := coalesce(v_s.stage_multipliers[1], 1);
  v_m2 := coalesce(v_s.stage_multipliers[2], 1);
  v_m3 := coalesce(v_s.stage_multipliers[3], 1);
  v_mb := v_s.bonus_multiplier;
  v_mvip := case when v_t.is_vip then v_s.vip_multiplier else 1 end;

  select min(s.lock_at) into v_first_lock from public.stages s where s.tournament_id = p_tournament_id;
  v_total_slots := (select count(*) * 11 from public.stages s where s.tournament_id = p_tournament_id and s.kind = 'swiss')
                 + (select count(*) from public.playoff_matches m join public.stages s on s.id = m.stage_id
                     where s.tournament_id = p_tournament_id);

  -- --- очки ---
  insert into public.entry_scores (entry_id, user_id, tournament_id, season_id,
                                   swiss_points, playoff_points, bonus_points,
                                   correct_slots, total_slots, is_club, tier)
  with sw as (
    select sp.entry_id,
           count(*) filter (where sr.bucket = sp.bucket) as correct,
           sum(case when sr.bucket = sp.bucket then
                 (case sp.bucket when '3-0' then v_p30 when 'advance' then v_padv else v_p03 end)
                 * (case st.ord when 1 then v_m1 else v_m2 end)
               else 0 end) as pts
      from public.swiss_picks sp
      join public.stages st on st.id = sp.stage_id and st.tournament_id = p_tournament_id
      left join public.swiss_results sr on sr.stage_id = sp.stage_id and sr.team_id = sp.team_id
     group by sp.entry_id
  ), po as (
    select pp.entry_id,
           count(*) filter (where m.winner = pp.team_id) as correct,
           sum(case when m.winner = pp.team_id then
                 (case m.round when 1 then v_pqf when 2 then v_psf else v_pf end) * v_m3
               else 0 end) as pts
      from public.playoff_picks pp
      join public.playoff_matches m on m.id = pp.match_id
      join public.stages st on st.id = m.stage_id and st.tournament_id = p_tournament_id
     group by pp.entry_id
  ), bo as (
    select ba.entry_id, sum(q.points * v_mb) as pts
      from public.bonus_answers ba
      join public.bonus_questions q on q.id = ba.question_id and q.tournament_id = p_tournament_id
     where not q.is_void and q.correct_option_id = ba.option_id
     group by ba.entry_id
  )
  select e.id, e.user_id, e.tournament_id, v_t.season_id,
         coalesce(sw.pts, 0), coalesce(po.pts, 0), coalesce(bo.pts, 0),
         coalesce(sw.correct, 0) + coalesce(po.correct, 0), v_total_slots,
         public.has_club_access(e.user_id, v_first_lock),
         null
    from public.pickem_entries e
    left join sw on sw.entry_id = e.id
    left join po on po.entry_id = e.id
    left join bo on bo.entry_id = e.id
   where e.tournament_id = p_tournament_id;

  update public.entry_scores es
     set raw_points         = round((es.swiss_points + es.playoff_points + es.bonus_points) * v_mvip, 2),
         mistakes           = es.total_slots - es.correct_slots,
         effective_mistakes = es.total_slots - es.correct_slots,
         is_club            = es.is_club and not exists (select 1 from public.profiles p where p.id = es.user_id and p.is_banned),
         tier               = case when es.is_club then coalesce(public.effective_tier(es.user_id), 'contender') end
   where es.tournament_id = p_tournament_id;

  -- --- «Щит от ошибки»: прощает 1 слот, применяется только когда меняет призовой статус ---
  for r in
    select es.entry_id, es.user_id, es.tier from public.entry_scores es
     where es.tournament_id = p_tournament_id and es.is_club and es.mistakes in (1, 2)
     order by es.mistakes, es.entry_id
  loop
    select coalesce(t.shields_per_season, 0) into v_allowed from public.tenure_tiers t where t.tier = r.tier;
    continue when coalesce(v_allowed, 0) = 0;

    insert into public.season_shields (user_id, season_id) values (r.user_id, v_s.id) on conflict do nothing;
    select ss.used into v_used from public.season_shields ss
     where ss.user_id = r.user_id and ss.season_id = v_s.id for update;

    if v_used < v_allowed then
      update public.season_shields ss set used = ss.used + 1 where ss.user_id = r.user_id and ss.season_id = v_s.id;
      update public.entry_scores es set shield_used = true, effective_mistakes = es.mistakes - 1 where es.entry_id = r.entry_id;
      v_shields := v_shields + 1;
    end if;
  end loop;

  -- --- множитель выслуги в сезонный рейтинг ---
  update public.entry_scores es
     set multiplier    = 1 + coalesce(t.season_bonus_pct, 0) / 100,
         season_points = case when es.is_club then round(es.raw_points * (1 + coalesce(t.season_bonus_pct, 0) / 100), 2) else 0 end
    from public.entry_scores es2
    left join public.tenure_tiers t on t.tier = es2.tier
   where es2.entry_id = es.entry_id and es.tournament_id = p_tournament_id;

  -- --- призовые пулы ---
  select coalesce(sum(pc.amount_cents), 0) into v_contrib
    from public.pool_contributions pc where pc.tournament_id = p_tournament_id;
  v_pool     := v_t.base_prize_cents + v_contrib;
  v_grand    := floor(v_pool * v_t.grand_pool_pct / 100);
  v_master   := floor(v_pool * v_t.master_pool_pct / 100);
  v_rollover := v_pool - v_grand - v_master;

  select count(*) into v_n_grand from public.entry_scores es
   where es.tournament_id = p_tournament_id and es.is_club and es.effective_mistakes = 0;
  if v_n_grand > 0 then
    v_share := v_grand / v_n_grand;
    for r in select es.entry_id, es.user_id from public.entry_scores es
              where es.tournament_id = p_tournament_id and es.is_club and es.effective_mistakes = 0 loop
      update public.entry_scores es set pool = 'grand', prize_cents = v_share where es.entry_id = r.entry_id;
      perform public._wallet_credit(r.user_id, v_share, 'prize_grand', 'grand:' || p_tournament_id || ':' || r.user_id,
                                    p_tournament_id, v_s.id, jsonb_build_object('entry_id', r.entry_id));
    end loop;
    v_paid_grand := v_share * v_n_grand;
  end if;

  select count(*) into v_n_master from public.entry_scores es
   where es.tournament_id = p_tournament_id and es.is_club and es.effective_mistakes = 1;
  if v_n_master > 0 then
    v_share := v_master / v_n_master;
    for r in select es.entry_id, es.user_id from public.entry_scores es
              where es.tournament_id = p_tournament_id and es.is_club and es.effective_mistakes = 1 loop
      update public.entry_scores es set pool = 'master', prize_cents = v_share where es.entry_id = r.entry_id;
      perform public._wallet_credit(r.user_id, v_share, 'prize_master', 'master:' || p_tournament_id || ':' || r.user_id,
                                    p_tournament_id, v_s.id, jsonb_build_object('entry_id', r.entry_id));
    end loop;
    v_paid_master := v_share * v_n_master;
  end if;

  -- нераспределённое (нет победителей / остаток от деления / сезонная доля) уходит в сезонный фонд
  v_rollover := v_rollover + (v_grand - v_paid_grand) + (v_master - v_paid_master);
  update public.seasons s set rollover_cents = s.rollover_cents + v_rollover where s.id = v_s.id;

  update public.tournaments t set settled_at = now(), status = 'finished' where t.id = p_tournament_id;
  update public.stages s set status = 'settled' where s.tournament_id = p_tournament_id;

  v_summary := jsonb_build_object(
    'tournament_id',      p_tournament_id,
    'entries',            (select count(*) from public.entry_scores es where es.tournament_id = p_tournament_id),
    'club_entries',       (select count(*) from public.entry_scores es where es.tournament_id = p_tournament_id and es.is_club),
    'total_slots',        v_total_slots,
    'pool_cents',         v_pool,
    'grand_cents',        v_grand,
    'master_cents',       v_master,
    'grand_winners',      v_n_grand,
    'master_winners',     v_n_master,
    'grand_paid_cents',   v_paid_grand,
    'master_paid_cents',  v_paid_master,
    'rollover_cents',     v_rollover,
    'shields_used',       v_shields,
    'settled_at',         now());

  insert into public.settlement_runs (scope, ref_id, run_by, summary)
  values ('tournament', p_tournament_id, auth.uid(), v_summary);
  perform public._audit('settle_tournament', 'tournaments', p_tournament_id, v_summary);

  return v_summary;
end
$$;

-- -------------------------------------------------------------------
-- РАСЧЁТ СЕЗОНА: топ рейтинга делит сезонный фонд по payout_table
-- -------------------------------------------------------------------
create or replace function public.settle_season(p_season_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_s       public.seasons%rowtype;
  v_table   numeric[];
  v_fund    bigint;
  v_amount  bigint;
  v_paid    bigint := 0;
  v_winners integer := 0;
  v_summary jsonb;
  r         record;
begin
  perform public._require_admin();

  select * into v_s from public.seasons s where s.id = p_season_id for update;
  if not found then raise exception 'SEASON_NOT_FOUND'; end if;

  if v_s.status = 'settled' then
    select sr.summary into v_summary from public.settlement_runs sr where sr.scope = 'season' and sr.ref_id = p_season_id;
    return coalesce(v_summary, '{}'::jsonb) || jsonb_build_object('already_settled', true);
  end if;
  if v_s.status <> 'finished' and now() < v_s.ends_at then
    raise exception 'SEASON_NOT_FINISHED';
  end if;
  if exists (select 1 from public.tournaments t
              where t.season_id = p_season_id and t.status <> 'draft' and t.settled_at is null) then
    raise exception 'TOURNAMENTS_NOT_SETTLED';
  end if;

  v_table := v_s.payout_table;
  v_fund  := v_s.prize_fund_cents + v_s.rollover_cents;

  for r in select lb.rank, lb.user_id from public.season_leaderboard(p_season_id, coalesce(array_length(v_table, 1), 0)) lb
  loop
    exit when r.rank > coalesce(array_length(v_table, 1), 0);
    v_amount := floor(v_fund * v_table[r.rank::integer] / 100);
    if public._wallet_credit(r.user_id, v_amount, 'prize_season', 'season:' || p_season_id || ':' || r.rank,
                             null, p_season_id, jsonb_build_object('rank', r.rank)) then
      v_paid := v_paid + v_amount;
      v_winners := v_winners + 1;
    end if;
  end loop;

  update public.seasons s set status = 'settled' where s.id = p_season_id;

  v_summary := jsonb_build_object('season_id', p_season_id, 'fund_cents', v_fund, 'paid_cents', v_paid,
                                  'winners', v_winners, 'unpaid_cents', v_fund - v_paid, 'settled_at', now());
  insert into public.settlement_runs (scope, ref_id, run_by, summary) values ('season', p_season_id, auth.uid(), v_summary);
  perform public._audit('settle_season', 'seasons', p_season_id, v_summary);
  return v_summary;
end
$$;

-- -------------------------------------------------------------------
-- ЗАЯВКИ НА ВЫВОД: смена статуса (машина состояний, FOR UPDATE)
--   new → processing | rejected;  processing → completed | failed;  failed → processing | rejected
-- -------------------------------------------------------------------
create or replace function public.admin_set_withdrawal_status(p_id uuid, p_status public.withdrawal_status, p_note text default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_w       public.withdrawals%rowtype;
  v_balance bigint;
begin
  perform public._require_admin();

  select * into v_w from public.withdrawals w where w.id = p_id for update;
  if not found then raise exception 'WITHDRAWAL_NOT_FOUND'; end if;

  if not ((v_w.status = 'new'        and p_status in ('processing', 'rejected'))
       or (v_w.status = 'processing' and p_status in ('completed', 'failed'))
       or (v_w.status = 'failed'     and p_status in ('processing', 'rejected'))) then
    raise exception 'INVALID_TRANSITION' using detail = v_w.status || ' -> ' || p_status;
  end if;

  perform 1 from public.wallets w where w.user_id = v_w.user_id for update;

  if p_status = 'completed' then
    update public.wallets w set held_cents = w.held_cents - v_w.amount_cents, updated_at = now()
     where w.user_id = v_w.user_id;
  elsif p_status = 'rejected' then
    update public.wallets w
       set held_cents = w.held_cents - v_w.amount_cents,
           available_cents = w.available_cents + v_w.amount_cents,
           updated_at = now()
     where w.user_id = v_w.user_id
    returning w.available_cents into v_balance;
    insert into public.ledger (user_id, kind, amount_cents, balance_after_cents, withdrawal_id, idempotency_key, meta)
    values (v_w.user_id, 'withdrawal_refund', v_w.amount_cents, v_balance, v_w.id, 'wd-refund:' || v_w.id,
            jsonb_build_object('note', p_note));
  end if;

  update public.withdrawals w
     set status = p_status,
         admin_note = coalesce(p_note, w.admin_note),
         reviewed_by = auth.uid(),
         updated_at = now(),
         processed_at = case when p_status in ('completed', 'rejected') then now() else w.processed_at end
   where w.id = p_id;

  perform public._audit('withdrawal_status', 'withdrawals', p_id,
                        jsonb_build_object('from', v_w.status, 'to', p_status, 'note', p_note));
  return jsonb_build_object('ok', true, 'id', p_id, 'status', p_status);
end
$$;

-- Досье для проверки перед выплатой: привязки, история прогнозов, движения средств, сигналы мультиаккаунта
create or replace function public.admin_withdrawal_review(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_w   public.withdrawals%rowtype;
  v_uid uuid;
begin
  perform public._require_admin();
  select * into v_w from public.withdrawals w where w.id = p_id;
  if not found then raise exception 'WITHDRAWAL_NOT_FOUND'; end if;
  v_uid := v_w.user_id;

  return jsonb_build_object(
    'withdrawal', to_jsonb(v_w),
    'profile', (select to_jsonb(p) from public.profiles p where p.id = v_uid),
    'account_age_days', (select extract(day from now() - p.created_at)::integer from public.profiles p where p.id = v_uid),
    'links', (select to_jsonb(l) from public.account_links l where l.user_id = v_uid),
    'payout_account', (select jsonb_build_object('method', pa.method, 'details', pa.details, 'masked', pa.details_masked, 'created_at', pa.created_at)
                         from public.payout_accounts pa where pa.id = v_w.payout_account_id),
    'wallet', (select to_jsonb(w) from public.wallets w where w.user_id = v_uid),
    'membership', (select to_jsonb(m) from public.memberships m where m.user_id = v_uid),
    'club_active', public.has_club_access(v_uid, now()),
    'tier', public.effective_tier(v_uid),
    'entries', coalesce((select jsonb_agg(x order by x ->> 'settled_at' desc) from (
                 select jsonb_build_object('tournament', t.name, 'raw_points', es.raw_points, 'mistakes', es.mistakes,
                                           'effective_mistakes', es.effective_mistakes, 'pool', es.pool,
                                           'prize_cents', es.prize_cents, 'shield_used', es.shield_used,
                                           'settled_at', es.settled_at) as x
                   from public.entry_scores es join public.tournaments t on t.id = es.tournament_id
                  where es.user_id = v_uid
                  order by es.settled_at desc limit 25) q), '[]'::jsonb),
    'ledger', coalesce((select jsonb_agg(to_jsonb(l) order by l.id desc) from (
                 select * from public.ledger l where l.user_id = v_uid order by l.id desc limit 25) l), '[]'::jsonb),
    'abuse_signals', coalesce((select jsonb_agg(jsonb_build_object('action', a.action, 'at', a.created_at))
                                 from public.audit_log a
                                where a.action in ('payout_details_collision', 'steam_collision')
                                  and (a.actor = v_uid or a.payload ->> 'user_id' = v_uid::text)), '[]'::jsonb),
    'other_withdrawals', coalesce((select jsonb_agg(jsonb_build_object('id', w.id, 'amount_cents', w.amount_cents,
                                                                         'status', w.status, 'created_at', w.created_at))
                                     from public.withdrawals w where w.user_id = v_uid and w.id <> p_id), '[]'::jsonb)
  );
end
$$;
