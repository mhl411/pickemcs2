-- =====================================================================
-- CS2 Pick'Em Club — 0005: универсальные форматы турниров
--   * tournaments.format: major (3× Swiss + Playoffs) | groups_playoffs | single_elim
--   * tournaments.playoff_size: 4 / 8 / 16 команд
--   * этапы с корзинами: настраиваемые слоты 3-0 / 3-1·3-2 / 0-3 и число команд (variant swiss | groups)
--   * swiss_matches: матчи швейцарки по пулам счёта 0:0 → 2:2 со счётом серии
--   * playoff_matches: счёт серии, сетка любой глубины
-- =====================================================================

create type public.tournament_format as enum ('major', 'groups_playoffs', 'single_elim');

alter table public.tournaments
  add column format public.tournament_format not null default 'major',
  add column playoff_size smallint not null default 8 check (playoff_size in (4, 8, 16));

-- снимаем жёсткие ограничения «2 швейцарки + плей-офф на 8»
do $$
declare
  r record;
begin
  for r in
    select c.conname, c.conrelid::regclass as tbl
      from pg_constraint c
     where c.contype = 'c'
       and c.conrelid in ('public.stages'::regclass, 'public.playoff_matches'::regclass)
       and pg_get_constraintdef(c.oid) ~ '(ord|slot|round)'
  loop
    execute format('alter table %s drop constraint %I', r.tbl, r.conname);
  end loop;
end
$$;

alter table public.stages
  add constraint stages_ord_range check (ord between 1 and 8),
  add column variant    text not null default 'swiss' check (variant in ('swiss', 'groups')),
  add column team_count smallint not null default 16 check (team_count between 4 and 32),
  add column slots_30   smallint not null default 2 check (slots_30 between 0 and 16),
  add column slots_adv  smallint not null default 6 check (slots_adv between 0 and 32),
  add column slots_03   smallint not null default 2 check (slots_03 between 0 and 16),
  add constraint stages_slots_fit check (slots_30 + slots_adv + slots_03 <= team_count);

alter table public.playoff_matches
  add constraint playoff_round_range check (round between 1 and 4),
  add constraint playoff_slot_range check (slot >= 1 and slot <= (16 >> round::integer)),
  add column score_a smallint check (score_a between 0 and 99),
  add column score_b smallint check (score_b between 0 and 99);

-- Матчи швейцарки: pool — запись счёта команд перед матчем ('0:0', '1:0', … '2:2') или имя группы
create table public.swiss_matches (
  id         uuid primary key default gen_random_uuid(),
  stage_id   uuid not null references public.stages (id) on delete cascade,
  round      smallint not null check (round between 1 and 9),
  pool       text not null check (char_length(pool) between 1 and 16),
  ord        smallint not null default 0,
  team_a     uuid not null references public.teams (id),
  team_b     uuid not null references public.teams (id),
  score_a    smallint check (score_a between 0 and 99),
  score_b    smallint check (score_b between 0 and 99),
  best_of    smallint not null default 1 check (best_of in (1, 3, 5)),
  winner     uuid references public.teams (id),
  created_at timestamptz not null default now(),
  check (team_a <> team_b),
  check (winner is null or winner = team_a or winner = team_b)
);
create index on public.swiss_matches (stage_id, round);

create trigger guard_settled before insert or update or delete on public.swiss_matches
  for each row execute function public._guard_settled();

alter table public.swiss_matches enable row level security;
grant select on public.swiss_matches to anon, authenticated;
grant insert, update, delete on public.swiss_matches to authenticated;
create policy swiss_matches_read on public.swiss_matches for select using (true);
create policy swiss_matches_admin_write on public.swiss_matches for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- ---------------------------------------------------------------------
-- Создание структуры турнира по формату
-- ---------------------------------------------------------------------
create or replace function public._tournament_bootstrap()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_ord    smallint := 0;
  v_stage  uuid;
  v_rounds integer := case new.playoff_size when 4 then 2 when 8 then 3 else 4 end;
  r        integer;
  k        integer;
begin
  if new.format = 'major' then
    insert into public.stages (tournament_id, ord, kind, variant, name, lock_at) values
      (new.id, 1, 'swiss', 'swiss', 'Stage 1', new.starts_at),
      (new.id, 2, 'swiss', 'swiss', 'Stage 2', new.starts_at + interval '3 days'),
      (new.id, 3, 'swiss', 'swiss', 'Stage 3', new.starts_at + interval '6 days');
    v_ord := 3;
  elsif new.format = 'groups_playoffs' then
    insert into public.stages (tournament_id, ord, kind, variant, name, lock_at, slots_30, slots_adv, slots_03)
    values (new.id, 1, 'swiss', 'groups', 'Group Stage', new.starts_at, 0, new.playoff_size, 0);
    v_ord := 1;
  end if;

  insert into public.stages (tournament_id, ord, kind, name, lock_at)
  values (new.id, v_ord + 1, 'playoffs', 'Playoffs', new.starts_at + make_interval(days => v_ord * 3))
  returning id into v_stage;

  for r in 1..v_rounds loop
    for k in 1..(new.playoff_size >> r) loop
      insert into public.playoff_matches (stage_id, round, slot) values (v_stage, r, k);
    end loop;
  end loop;
  return new;
end
$$;

-- продвижение победителя для сетки любой глубины (финал — последний раунд без следующего матча)
create or replace function public._playoff_propagate()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_next_round smallint := new.round + 1;
  v_next_slot  smallint := (new.slot + 1) / 2;
begin
  if new.slot % 2 = 1 then
    update public.playoff_matches m set team_a = new.winner
     where m.stage_id = new.stage_id and m.round = v_next_round and m.slot = v_next_slot
       and m.team_a is distinct from new.winner;
  else
    update public.playoff_matches m set team_b = new.winner
     where m.stage_id = new.stage_id and m.round = v_next_round and m.slot = v_next_slot
       and m.team_b is distinct from new.winner;
  end if;
  return new;
end
$$;

-- ---------------------------------------------------------------------
-- Обобщённые RPC
-- ---------------------------------------------------------------------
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
  v_map      jsonb := '{}'::jsonb;
  r          record;
begin
  if v_uid is null then
    raise exception 'AUTH_REQUIRED' using errcode = '28000';
  end if;
  if exists (select 1 from public.profiles p where p.id = v_uid and p.is_banned) then
    raise exception 'ACCOUNT_BANNED';
  end if;
  if p_picks is null or jsonb_typeof(p_picks) <> 'array' or jsonb_array_length(p_picks) > 32 then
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
    if v_c30 > v_stage.slots_30 or v_cadv > v_stage.slots_adv or v_c03 > v_stage.slots_03 then
      raise exception 'BUCKET_OVERFLOW';
    end if;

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
    if v_total <> v_distinct or v_total > 15 then raise exception 'DUPLICATE_MATCH'; end if;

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
      elsif r.pick is distinct from (v_map ->> ((r.round - 1) || ':' || (2 * r.slot - 1)))::uuid
        and r.pick is distinct from (v_map ->> ((r.round - 1) || ':' || (2 * r.slot)))::uuid then
        raise exception 'INVALID_PICK' using hint = 'Победитель пары должен быть выбран победителем своего матча в предыдущем раунде';
      end if;
      v_map := v_map || jsonb_build_object(r.round || ':' || r.slot, r.pick);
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
  if v_c30 > v_stage.slots_30 or v_cadv > v_stage.slots_adv or v_c03 > v_stage.slots_03
     or v_cel > v_stage.team_count - v_stage.slots_30 - v_stage.slots_adv - v_stage.slots_03 then
    raise exception 'BUCKET_OVERFLOW';
  end if;

  delete from public.swiss_results sr where sr.stage_id = p_stage_id;
  insert into public.swiss_results (stage_id, team_id, bucket)
  select p_stage_id, (x ->> 'team_id')::uuid, (x ->> 'bucket')::public.swiss_bucket
    from jsonb_array_elements(p_results) as x;

  perform public._audit('swiss_results_set', 'stages', p_stage_id, jsonb_build_object('count', v_total));
  return jsonb_build_object('ok', true, 'count', v_total, 'complete', v_total = v_stage.team_count);
end
$$;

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
  v_final smallint;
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
    if v_cteams <> v_stage.team_count or v_c30 <> v_stage.slots_30 or v_cadv <> v_stage.slots_adv or v_c03 <> v_stage.slots_03
       or v_cel <> v_stage.team_count - v_stage.slots_30 - v_stage.slots_adv - v_stage.slots_03 then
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
  select coalesce(max(m.round), 0) into v_final from public.playoff_matches m
    join public.stages s on s.id = m.stage_id where s.tournament_id = p_tournament_id;
  v_total_slots := (select coalesce(sum(s.slots_30 + s.slots_adv + s.slots_03), 0) from public.stages s
                     where s.tournament_id = p_tournament_id and s.kind = 'swiss')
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
                 * (case st.ord when 1 then v_m1 when 2 then v_m2 else v_m3 end)
               else 0 end) as pts
      from public.swiss_picks sp
      join public.stages st on st.id = sp.stage_id and st.tournament_id = p_tournament_id
      left join public.swiss_results sr on sr.stage_id = sp.stage_id and sr.team_id = sp.team_id
     group by sp.entry_id
  ), po as (
    select pp.entry_id,
           count(*) filter (where m.winner = pp.team_id) as correct,
           sum(case when m.winner = pp.team_id then
                 (case when m.round = v_final then v_pf when m.round = v_final - 1 then v_psf else v_pqf end) * v_m3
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


-- Корзины швейцарки из сыгранных матчей: 3 победы без поражений → 3-0, 3 победы → 3-1/3-2,
-- 3 поражения без побед → 0-3, иначе 3 поражения → вылет (1-3 / 2-3). Незавершённые команды не трогаются.
create or replace function public.admin_derive_swiss_results(p_stage_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_stage public.stages%rowtype;
  v_res   jsonb;
begin
  perform public._require_admin();
  select * into v_stage from public.stages s where s.id = p_stage_id;
  if not found or v_stage.kind <> 'swiss' then raise exception 'STAGE_NOT_FOUND'; end if;
  if v_stage.variant <> 'swiss' then raise exception 'DERIVE_SWISS_ONLY'; end if;

  with games as (
    select m.team_a as team, m.winner = m.team_a as won from public.swiss_matches m
     where m.stage_id = p_stage_id and m.winner is not null
    union all
    select m.team_b, m.winner = m.team_b from public.swiss_matches m
     where m.stage_id = p_stage_id and m.winner is not null
  ), rec as (
    select st.team_id,
           count(*) filter (where g.won) as w,
           count(*) filter (where g.won = false) as l
      from public.stage_teams st
      left join games g on g.team = st.team_id
     where st.stage_id = p_stage_id
     group by st.team_id
  )
  select jsonb_agg(jsonb_build_object('team_id', rec.team_id, 'bucket',
           case when rec.w >= 3 and rec.l = 0 then '3-0'
                when rec.w >= 3 then 'advance'
                when rec.l >= 3 and rec.w = 0 then '0-3'
                else 'eliminated' end))
    into v_res
    from rec
   where rec.w >= 3 or rec.l >= 3;

  return public.admin_set_swiss_results(p_stage_id, coalesce(v_res, '[]'::jsonb));
end
$$;

revoke all on function public.admin_derive_swiss_results(uuid) from public, anon;
grant execute on function public.admin_derive_swiss_results(uuid) to authenticated;

-- существующим этапам — корректная математика швейцарки на 16 команд: 2 / 6 / 2 (+6 вылет)
update public.stages set slots_adv = 6 where kind = 'swiss' and variant = 'swiss';
