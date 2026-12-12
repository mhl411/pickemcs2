-- =====================================================================
-- CS2 Pick'Em Club — 0006: экономика подписки $19.99 и пул от числа VIP-участников с 90% RTP
--
--   gross_entrants_pool = vip_entrants × vip_entry_contribution
--   distributable_pool  = floor(gross × rtp_bps / 10000) + carryover_in
--   Σ выплат ≤ distributable_pool (деление floor); невыигранное → carryover в следующий турнир
--
-- Отчисление процента от каждой оплаты подписки (модель 0003) отключено: вклад считается
-- за каждого VIP-участника турнира, поэтому деньги одной подписки не учитываются дважды.
-- =====================================================================

alter table public.tournaments
  add column vip_entry_contribution_cents bigint not null default 400 check (vip_entry_contribution_cents between 0 and 100000),
  add column rtp_bps            integer not null default 9000 check (rtp_bps between 0 and 10000),
  add column carryover_enabled  boolean not null default true,
  add column carryover_in_cents bigint not null default 0 check (carryover_in_cents >= 0),
  add column carryover_out_cents bigint not null default 0 check (carryover_out_cents >= 0),
  add column carryover_to       uuid references public.tournaments (id) on delete set null;

comment on column public.tournaments.base_prize_cents is 'Устарело с 0006: пул считается только от VIP-участников';

alter table public.club_settings
  add column carryover_bank_cents bigint not null default 0 check (carryover_bank_cents >= 0);

-- подписка по умолчанию $19.99 / месяц, процентное отчисление с оплат выключено
update public.subscription_plans set price_cents = 1999 where code = 'club-monthly';
alter table public.club_settings alter column pool_contribution_pct set default 0;
update public.club_settings set pool_contribution_pct = 0;

-- ---------------------------------------------------------------------
-- Живой расчёт банка (до расчёта турнира — оценка по текущим VIP-участникам)
-- ---------------------------------------------------------------------
create or replace function public.tournament_vip_entrants(p_tournament_id uuid)
returns integer language sql stable security definer set search_path = ''
as $$
  select count(distinct e.user_id)::integer
    from public.pickem_entries e
   where e.tournament_id = p_tournament_id
     and public.has_club_access(e.user_id, least(now(), coalesce(
           (select min(s.lock_at) from public.stages s where s.tournament_id = p_tournament_id), now())))
     and (exists (select 1 from public.swiss_picks sp where sp.entry_id = e.id)
       or exists (select 1 from public.playoff_picks pp where pp.entry_id = e.id))
$$;

create or replace function public.get_tournament_pool(p_tournament_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_t      public.tournaments%rowtype;
  v_vip    integer;
  v_gross  bigint;
  v_total  bigint;
  v_grand  bigint;
  v_master bigint;
  v_run    jsonb;
begin
  select * into v_t from public.tournaments t where t.id = p_tournament_id;
  if not found then raise exception 'TOURNAMENT_NOT_FOUND'; end if;

  if v_t.settled_at is not null then
    -- после расчёта показываем зафиксированные цифры
    select sr.summary into v_run from public.settlement_runs sr where sr.scope = 'tournament' and sr.ref_id = p_tournament_id;
    v_vip   := coalesce((v_run ->> 'vip_entrants')::integer, 0);
    v_gross := coalesce((v_run ->> 'gross_cents')::bigint, 0);
    v_total := coalesce((v_run ->> 'pool_cents')::bigint, 0);
  else
    v_vip   := public.tournament_vip_entrants(p_tournament_id);
    v_gross := v_vip * v_t.vip_entry_contribution_cents;
    v_total := floor(v_gross * v_t.rtp_bps / 10000.0)::bigint + v_t.carryover_in_cents;
  end if;
  v_grand  := floor(v_total * v_t.grand_pool_pct / 100);
  v_master := floor(v_total * v_t.master_pool_pct / 100);

  return jsonb_build_object(
    'tournament_id',            p_tournament_id,
    'vip_entrants',             v_vip,
    'entry_contribution_cents', v_t.vip_entry_contribution_cents,
    'gross_cents',              v_gross,
    'rtp_bps',                  v_t.rtp_bps,
    'carryover_cents',          v_t.carryover_in_cents,
    'carryover_enabled',        v_t.carryover_enabled,
    'total_cents',              v_total,
    'grand_cents',              v_grand,
    'master_cents',             v_master,
    'season_share_cents',       v_total - v_grand - v_master,
    'grand_pct',                v_t.grand_pool_pct,
    'master_pct',               v_t.master_pool_pct,
    'entries',                  (select count(*) from public.pickem_entries e where e.tournament_id = p_tournament_id),
    'settled',                  v_t.settled_at is not null,
    'grand_winners',            (select count(*) from public.entry_scores es where es.tournament_id = p_tournament_id and es.pool = 'grand'),
    'master_winners',           (select count(*) from public.entry_scores es where es.tournament_id = p_tournament_id and es.pool = 'master'),
    'carryover_out_cents',      v_t.carryover_out_cents,
    -- совместимость со старым клиентом
    'base_cents',               v_t.carryover_in_cents,
    'contributions_cents',      floor(v_gross * v_t.rtp_bps / 10000.0)::bigint
  );
end
$$;

revoke all on function public.tournament_vip_entrants(uuid) from public, anon, authenticated;

-- клиент не может править банк переноса и его историю напрямую — только админ (RLS) и расчёт (definer)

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

  -- новый открытый турнир забирает накопленный банк переноса (если прошлые турниры остались без победителей)
  if not new.is_vip then
    update public.tournaments t
       set carryover_in_cents = t.carryover_in_cents + b.bank
      from (select cs.carryover_bank_cents as bank from public.club_settings cs where cs.id = 1 for update) b
     where t.id = new.id and b.bank > 0;
    update public.club_settings cs set carryover_bank_cents = 0 where cs.id = 1 and cs.carryover_bank_cents > 0;
  end if;
  return new;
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
  v_vip integer; v_gross bigint; v_pool bigint; v_grand bigint; v_master bigint; v_rollover bigint;
  v_carry bigint := 0; v_carry_to uuid; v_paid_total bigint;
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

  -- VIP-участник засчитывается только с валидным прогнозом (хотя бы один слот сетки до дедлайна)
  update public.entry_scores es set is_club = false, tier = null
   where es.tournament_id = p_tournament_id and es.is_club
     and not exists (select 1 from public.swiss_picks sp where sp.entry_id = es.entry_id)
     and not exists (select 1 from public.playoff_picks pp where pp.entry_id = es.entry_id);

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
  -- банк турнира строго от числа VIP-участников: floor(N × вклад × RTP) + перенос
  select count(distinct es.user_id) into v_vip from public.entry_scores es
   where es.tournament_id = p_tournament_id and es.is_club;
  v_gross    := v_vip * v_t.vip_entry_contribution_cents;
  v_pool     := floor(v_gross * v_t.rtp_bps / 10000.0)::bigint + v_t.carryover_in_cents;
  v_grand    := floor(v_pool * v_t.grand_pool_pct / 100);
  v_master   := floor(v_pool * v_t.master_pool_pct / 100);
  v_rollover := v_pool - v_grand - v_master;   -- сезонная доля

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
  -- невыигранные доли тиров и остатки от деления — перенос в следующий турнир (или в сезон, если перенос выключен)
  v_carry := (v_grand - v_paid_grand) + (v_master - v_paid_master);
  if not v_t.carryover_enabled then
    v_rollover := v_rollover + v_carry;
    v_carry := 0;
  end if;
  update public.seasons s set rollover_cents = s.rollover_cents + v_rollover where s.id = v_s.id;

  if v_carry > 0 then
    select t.id into v_carry_to from public.tournaments t
     where t.id <> p_tournament_id and t.settled_at is null and not t.is_vip and t.status in ('draft', 'upcoming', 'live')
     order by (t.starts_at < v_t.starts_at), t.starts_at
     limit 1
     for update;
    if v_carry_to is not null then
      update public.tournaments t set carryover_in_cents = t.carryover_in_cents + v_carry where t.id = v_carry_to;
    else
      update public.club_settings cs set carryover_bank_cents = cs.carryover_bank_cents + v_carry where cs.id = 1;
    end if;
  end if;

  -- жёсткий инвариант: выплаты не превышают банк, и весь банк учтён без «минуса»
  v_paid_total := v_paid_grand + v_paid_master;
  if v_paid_total > v_pool or v_paid_total + v_rollover + v_carry <> v_pool or v_paid_total < 0 then
    raise exception 'POOL_INVARIANT_VIOLATED' using detail = format('paid=%s pool=%s season=%s carry=%s', v_paid_total, v_pool, v_rollover, v_carry);
  end if;

  update public.tournaments t set carryover_out_cents = v_carry, carryover_to = v_carry_to where t.id = p_tournament_id;

  update public.tournaments t set settled_at = now(), status = 'finished' where t.id = p_tournament_id;
  update public.stages s set status = 'settled' where s.tournament_id = p_tournament_id;

  v_summary := jsonb_build_object(
    'tournament_id',      p_tournament_id,
    'entries',            (select count(*) from public.entry_scores es where es.tournament_id = p_tournament_id),
    'club_entries',       (select count(*) from public.entry_scores es where es.tournament_id = p_tournament_id and es.is_club),
    'total_slots',        v_total_slots,
    'vip_entrants',       v_vip,
    'gross_cents',        v_gross,
    'rtp_bps',            v_t.rtp_bps,
    'carryover_in_cents', v_t.carryover_in_cents,
    'pool_cents',         v_pool,
    'paid_cents',         v_paid_total,
    'carryover_out_cents', v_carry,
    'carryover_to',       v_carry_to,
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
