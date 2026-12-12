-- =====================================================================
-- CS2 Pick'Em Club — 0011: 6-ступенчатая лестница ошибок (0–5), доли 40/25/17/13/5,
-- «Щит от 1 ошибки» по выслуге на момент фиксации прогноза и перенос джекпота.
--
--   gross_entrants_pool = vip_entrants × vip_entry_contribution
--   current_tier_pool   = floor(gross × rtp_bps / 10000)            (90% RTP)
--   Тир 0 ошибок        = floor(pool × 40%) + carryover_in          → нет победителей: целиком в carryover_out
--   Тир 1 / 2 / 3       = floor(pool × 25 / 17 / 13%) + каскад     → нет победителей: каскадом в следующий тир
--   Тир 4               = floor(pool × 5%) + каскад                → нет победителей: в carryover_out
--   Тир 5 ошибок        = 0 $ + бонус сезонных очков (по умолчанию 250) × множитель выслуги
--   Остаток от деления поровну (floor) → carryover_out; остаток от округления долей → сезонный фонд.
--   Инвариант: Σ выплат + carryover_out ≤ current_tier_pool + carryover_in.
-- =====================================================================

alter type public.ledger_kind add value if not exists 'prize_tier';

alter table public.tournaments
  add column if not exists tier_pcts numeric(5,2)[] not null default '{40,25,17,13,5}',
  add column if not exists five_error_bonus_points integer not null default 250;

alter table public.tournaments drop constraint if exists tournaments_tier_pcts_check;
alter table public.tournaments add constraint tournaments_tier_pcts_check
  check (array_length(tier_pcts, 1) = 5 and 0 <= all (tier_pcts) and public.pct_sum(tier_pcts) <= 100);
alter table public.tournaments drop constraint if exists tournaments_five_error_bonus_check;
alter table public.tournaments add constraint tournaments_five_error_bonus_check
  check (five_error_bonus_points between 0 and 10000);

comment on column public.tournaments.grand_pool_pct is 'Устарело с 0011: доли задаёт tier_pcts (0–4 ошибки)';
comment on column public.tournaments.master_pool_pct is 'Устарело с 0011: доли задаёт tier_pcts (0–4 ошибки)';

alter table public.entry_scores
  add column if not exists error_tier smallint check (error_tier between 0 and 5),
  add column if not exists tier_bonus_points numeric(10,2) not null default 0;

-- pool: tier0…tier4 (старые grand/master допустимы для истории)
do $$
declare c record;
begin
  for c in select conname from pg_constraint
            where conrelid = 'public.entry_scores'::regclass and contype = 'c' and pg_get_constraintdef(oid) ~ 'pool'
  loop
    execute format('alter table public.entry_scores drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.entry_scores add constraint entry_scores_pool_check
  check (pool in ('tier0', 'tier1', 'tier2', 'tier3', 'tier4', 'grand', 'master'));

-- ---------------------------------------------------------------------
-- Ранг выслуги на момент фиксации прогноза: снимок при каждой отправке сетки/ответов
-- ---------------------------------------------------------------------
alter table public.pickem_entries add column if not exists locked_tier public.tenure_tier;

create or replace function public._entry_lock_tier()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  new.locked_tier := public.effective_tier(new.user_id);
  return new;
end
$$;

drop trigger if exists pickem_entries_lock_tier on public.pickem_entries;
create trigger pickem_entries_lock_tier
  before insert or update of updated_at on public.pickem_entries
  for each row execute function public._entry_lock_tier();

-- ---------------------------------------------------------------------
-- Чистая функция распределения по тирам — одна и та же для расчёта и предпросмотра
--   p_counts[1..5] — число VIP-участников с effective_errors = 0..4
-- ---------------------------------------------------------------------
create or replace function public._tier_distribution(p_pool bigint, p_carry_in bigint, p_pcts numeric[], p_counts integer[])
returns jsonb language plpgsql immutable set search_path = ''
as $$
declare
  v_tiers   jsonb := '[]'::jsonb;
  v_base    bigint;
  v_total   bigint;
  v_cascade bigint := 0;
  v_n       integer;
  v_share   bigint;
  v_paid    bigint;
  v_carry   bigint := 0;
  v_paid_all bigint := 0;
  v_bases   bigint := 0;
  v_moved   bigint;
  k         integer;
begin
  if p_pool < 0 or p_carry_in < 0 then raise exception 'POOL_NEGATIVE'; end if;
  for k in 0..4 loop
    v_base  := floor(p_pool * coalesce(p_pcts[k + 1], 0) / 100)::bigint;
    v_bases := v_bases + v_base;
    v_total := v_base + case when k = 0 then p_carry_in else v_cascade end;
    v_n     := coalesce(p_counts[k + 1], 0);
    v_moved := 0;
    if v_n > 0 then
      v_share := v_total / v_n;                      -- поровну, floor
      v_paid  := v_share * v_n;
      v_carry := v_carry + (v_total - v_paid);        -- копейки от деления — в джекпот следующего турнира
      if k > 0 then v_cascade := 0; end if;
    else
      v_share := 0;
      v_paid  := 0;
      if k = 0 or k = 4 then
        v_carry := v_carry + v_total;                 -- 0 ошибок и 4 ошибки без победителей → carryover_out
        v_moved := v_total;
        if k = 4 then v_cascade := 0; end if;
      else
        v_cascade := v_total;                         -- 1–3 ошибки без победителей → каскад в следующий тир
        v_moved := v_total;
      end if;
    end if;
    v_paid_all := v_paid_all + v_paid;
    v_tiers := v_tiers || jsonb_build_object(
      'errors', k, 'pct', coalesce(p_pcts[k + 1], 0), 'base_cents', v_base,
      'incoming_cents', v_total - v_base, 'total_cents', v_total,
      'winners', v_n, 'share_cents', v_share, 'paid_cents', v_paid,
      'moved_cents', v_moved, 'moved_to', case when v_n > 0 then null when k in (0, 4) then 'carryover' else 'tier' || (k + 1) end);
  end loop;

  if v_paid_all + v_carry > p_pool + p_carry_in then
    raise exception 'POOL_INVARIANT_VIOLATED' using detail = format('paid=%s carry=%s pool=%s in=%s', v_paid_all, v_carry, p_pool, p_carry_in);
  end if;

  return jsonb_build_object(
    'tiers', v_tiers,
    'paid_cents', v_paid_all,
    'carryover_out_cents', v_carry,
    'remainder_cents', p_pool - v_bases);             -- остаток от округления долей (и доля сверх Σ%) → сезонный фонд
end
$$;

-- ---------------------------------------------------------------------
-- Ошибки участников (для предпросмотра; settle_tournament считает так же)
-- ---------------------------------------------------------------------
create or replace function public._entry_errors(p_tournament_id uuid)
returns table (entry_id uuid, user_id uuid, is_club boolean, shield_tier public.tenure_tier,
               correct integer, total integer, raw_errors integer, shield boolean, effective_errors integer)
language sql stable security definer set search_path = ''
as $$
  with t as (
    select (select min(s.lock_at) from public.stages s where s.tournament_id = p_tournament_id) as first_lock,
           (select coalesce(sum(s.slots_30 + s.slots_adv + s.slots_03), 0) from public.stages s
             where s.tournament_id = p_tournament_id and s.kind = 'swiss')
         + (select count(*) from public.playoff_matches m join public.stages s on s.id = m.stage_id
             where s.tournament_id = p_tournament_id) as total
  ), base as (
    select e.id as entry_id, e.user_id,
           public.has_club_access(e.user_id, t.first_lock)
             and not exists (select 1 from public.profiles p where p.id = e.user_id and p.is_banned)
             and (exists (select 1 from public.swiss_picks sp where sp.entry_id = e.id)
               or exists (select 1 from public.playoff_picks pp where pp.entry_id = e.id)) as is_club,
           coalesce(e.locked_tier, public.effective_tier(e.user_id)) as shield_tier,
           ((select count(*) from public.swiss_picks sp
               join public.swiss_results sr on sr.stage_id = sp.stage_id and sr.team_id = sp.team_id and sr.bucket = sp.bucket
               join public.stages st on st.id = sp.stage_id and st.tournament_id = p_tournament_id
              where sp.entry_id = e.id)
          + (select count(*) from public.playoff_picks pp
               join public.playoff_matches m on m.id = pp.match_id and m.winner = pp.team_id
               join public.stages st on st.id = m.stage_id and st.tournament_id = p_tournament_id
              where pp.entry_id = e.id))::integer as correct,
           t.total::integer as total
      from public.pickem_entries e, t
     where e.tournament_id = p_tournament_id
  )
  select b.entry_id, b.user_id, b.is_club, b.shield_tier, b.correct, b.total,
         b.total - b.correct,
         b.is_club and b.total - b.correct >= 1 and coalesce(tt.shields_per_season, 0) > 0,
         b.total - b.correct - case when b.is_club and b.total - b.correct >= 1 and coalesce(tt.shields_per_season, 0) > 0 then 1 else 0 end
    from base b
    left join public.tenure_tiers tt on tt.tier = b.shield_tier
$$;

revoke all on function public._tier_distribution(bigint, bigint, numeric[], integer[]) from public, anon, authenticated;
revoke all on function public._entry_errors(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Витрина пула: джекпот за 0 ошибок и лестница тиров
-- ---------------------------------------------------------------------
create or replace function public.get_tournament_pool(p_tournament_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_t     public.tournaments%rowtype;
  v_vip   integer;
  v_gross bigint;
  v_pool  bigint;          -- current_tier_pool (без переноса)
  v_carry bigint;
  v_run   jsonb;
  v_dist  jsonb;
begin
  select * into v_t from public.tournaments t where t.id = p_tournament_id;
  if not found then raise exception 'TOURNAMENT_NOT_FOUND'; end if;

  v_carry := v_t.carryover_in_cents;
  if v_t.settled_at is not null then
    select sr.summary into v_run from public.settlement_runs sr where sr.scope = 'tournament' and sr.ref_id = p_tournament_id;
    v_vip   := coalesce((v_run ->> 'vip_entrants')::integer, 0);
    v_gross := coalesce((v_run ->> 'gross_cents')::bigint, 0);
    v_pool  := coalesce((v_run ->> 'pool_cents')::bigint, 0) - coalesce((v_run ->> 'carryover_in_cents')::bigint, v_carry);
    v_dist  := v_run -> 'distribution';
  else
    v_vip   := public.tournament_vip_entrants(p_tournament_id);
    v_gross := v_vip * v_t.vip_entry_contribution_cents;
    v_pool  := floor(v_gross * v_t.rtp_bps / 10000.0)::bigint;
  end if;
  -- до расчёта: суммы тиров без каскада (победители неизвестны)
  if v_dist is null then
    v_dist := public._tier_distribution(v_pool, v_carry, v_t.tier_pcts, array[1, 1, 1, 1, 1]);
  end if;

  return jsonb_build_object(
    'tournament_id',            p_tournament_id,
    'vip_entrants',             v_vip,
    'entry_contribution_cents', v_t.vip_entry_contribution_cents,
    'gross_cents',              v_gross,
    'rtp_bps',                  v_t.rtp_bps,
    'tier_pool_cents',          v_pool,
    'carryover_cents',          v_carry,
    'carryover_enabled',        v_t.carryover_enabled,
    'total_cents',              v_pool + v_carry,
    'jackpot_cents',            (v_dist -> 'tiers' -> 0 ->> 'total_cents')::bigint,
    'tiers',                    v_dist -> 'tiers',
    'tier_pcts',                to_jsonb(v_t.tier_pcts),
    'five_error_bonus_points',  v_t.five_error_bonus_points,
    -- совместимость: grand = тир 0 (джекпот), master = тир 1
    'grand_cents',              (v_dist -> 'tiers' -> 0 ->> 'total_cents')::bigint,
    'master_cents',             (v_dist -> 'tiers' -> 1 ->> 'total_cents')::bigint,
    'grand_pct',                v_t.tier_pcts[1],
    'master_pct',               v_t.tier_pcts[2],
    'season_share_cents',       (v_dist ->> 'remainder_cents')::bigint,
    'entries',                  (select count(*) from public.pickem_entries e where e.tournament_id = p_tournament_id),
    'settled',                  v_t.settled_at is not null,
    'grand_winners',            (select count(*) from public.entry_scores es where es.tournament_id = p_tournament_id and es.pool in ('tier0', 'grand')),
    'master_winners',           (select count(*) from public.entry_scores es where es.tournament_id = p_tournament_id and es.pool in ('tier1', 'master')),
    'carryover_out_cents',      v_t.carryover_out_cents,
    'base_cents',               v_carry,
    'contributions_cents',      v_pool
  );
end
$$;

-- ---------------------------------------------------------------------
-- Предпросмотр расчёта для админа: ничего не пишет
-- ---------------------------------------------------------------------
create or replace function public.admin_preview_settlement(p_tournament_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_t      public.tournaments%rowtype;
  v_vip    integer;
  v_pool   bigint;
  v_counts integer[];
  v_dist   jsonb;
  v_ready  boolean;
begin
  perform public._require_admin();
  select * into v_t from public.tournaments t where t.id = p_tournament_id;
  if not found then raise exception 'TOURNAMENT_NOT_FOUND'; end if;

  select count(distinct x.user_id) into v_vip from public._entry_errors(p_tournament_id) x where x.is_club;
  v_pool := floor(v_vip * v_t.vip_entry_contribution_cents * v_t.rtp_bps / 10000.0)::bigint;
  select array_agg(coalesce(c.n, 0) order by g.k) into v_counts
    from generate_series(0, 4) g(k)
    left join (select x.effective_errors as k, count(*)::integer as n from public._entry_errors(p_tournament_id) x
                where x.is_club group by x.effective_errors) c on c.k = g.k;
  v_dist := public._tier_distribution(v_pool, v_t.carryover_in_cents, v_t.tier_pcts, v_counts);

  v_ready := not exists (select 1 from public.playoff_matches m join public.stages s on s.id = m.stage_id
                          where s.tournament_id = p_tournament_id and m.winner is null)
         and not exists (select 1 from public.stages s where s.tournament_id = p_tournament_id and s.kind = 'swiss'
                            and (select count(*) from public.swiss_results sr where sr.stage_id = s.id) < s.team_count);

  return jsonb_build_object(
    'results_complete', v_ready,
    'settled', v_t.settled_at is not null,
    'vip_entrants', v_vip,
    'tier_pool_cents', v_pool,
    'carryover_in_cents', v_t.carryover_in_cents,
    'distribution', v_dist,
    'five_error_count', (select count(*) from public._entry_errors(p_tournament_id) x where x.is_club and x.effective_errors = 5),
    'five_error_bonus_points', v_t.five_error_bonus_points,
    'shields', (select count(*) from public._entry_errors(p_tournament_id) x where x.shield),
    'beyond_five', (select count(*) from public._entry_errors(p_tournament_id) x where x.is_club and x.effective_errors > 5),
    'non_club', (select count(*) from public._entry_errors(p_tournament_id) x where not x.is_club));
end
$$;

revoke all on function public.admin_preview_settlement(uuid) from public, anon;
grant execute on function public.admin_preview_settlement(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Расчёт турнира: очки → ошибки → щит → тиры → выплаты → перенос (одна транзакция, FOR UPDATE)
-- ---------------------------------------------------------------------
create or replace function public.settle_tournament(p_tournament_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_t       public.tournaments%rowtype;
  v_s       public.seasons%rowtype;
  v_stage   public.stages%rowtype;
  v_summary jsonb;
  r         record;
  v_first_lock timestamptz;
  v_total_slots integer;
  v_cteams integer; v_c30 integer; v_cadv integer; v_c03 integer; v_cel integer;
  v_p30 numeric; v_padv numeric; v_p03 numeric; v_pqf numeric; v_psf numeric; v_pf numeric;
  v_m1 numeric; v_m2 numeric; v_m3 numeric; v_mb numeric; v_mvip numeric;
  v_vip integer; v_gross bigint; v_pool bigint; v_counts integer[]; v_dist jsonb;
  v_share bigint; v_carry bigint; v_rollover bigint; v_carry_to uuid; v_paid_total bigint := 0;
  v_shields integer := 0; v_final smallint; k integer;
begin
  perform public._require_admin();

  -- блокировка строки турнира: параллельный или повторный расчёт ждёт и видит settled_at
  select * into v_t from public.tournaments t where t.id = p_tournament_id for update;
  if not found then raise exception 'TOURNAMENT_NOT_FOUND'; end if;

  if v_t.settled_at is not null then
    select sr.summary into v_summary from public.settlement_runs sr
     where sr.scope = 'tournament' and sr.ref_id = p_tournament_id;
    return coalesce(v_summary, '{}'::jsonb) || jsonb_build_object('already_settled', true);
  end if;

  select * into v_s from public.seasons s where s.id = v_t.season_id for update;
  if not found then raise exception 'SEASON_REQUIRED'; end if;

  -- --- полнота результатов ---
  if exists (select 1 from public.stages s where s.tournament_id = p_tournament_id and now() < s.lock_at) then
    raise exception 'STAGES_NOT_LOCKED';
  end if;
  for v_stage in select * from public.stages s where s.tournament_id = p_tournament_id and s.kind = 'swiss' loop
    select count(*) into v_cteams from public.stage_teams st where st.stage_id = v_stage.id;
    select count(*) filter (where sr.bucket = '3-0'), count(*) filter (where sr.bucket = 'advance'),
           count(*) filter (where sr.bucket = '0-3'), count(*) filter (where sr.bucket = 'eliminated')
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

  -- --- параметры очков ---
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

  -- --- очки и верные слоты ---
  insert into public.entry_scores (entry_id, user_id, tournament_id, season_id,
                                   swiss_points, playoff_points, bonus_points, correct_slots, total_slots, is_club, tier)
  with sw as (
    select sp.entry_id,
           count(*) filter (where sr.bucket = sp.bucket) as correct,
           sum(case when sr.bucket = sp.bucket then
                 (case sp.bucket when '3-0' then v_p30 when 'advance' then v_padv else v_p03 end)
                 * (case st.ord when 1 then v_m1 when 2 then v_m2 else v_m3 end) else 0 end) as pts
      from public.swiss_picks sp
      join public.stages st on st.id = sp.stage_id and st.tournament_id = p_tournament_id
      left join public.swiss_results sr on sr.stage_id = sp.stage_id and sr.team_id = sp.team_id
     group by sp.entry_id
  ), po as (
    select pp.entry_id,
           count(*) filter (where m.winner = pp.team_id) as correct,
           sum(case when m.winner = pp.team_id then
                 (case when m.round = v_final then v_pf when m.round = v_final - 1 then v_psf else v_pqf end) * v_m3 else 0 end) as pts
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
         public.has_club_access(e.user_id, v_first_lock), null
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

  -- VIP-участник засчитывается только с валидным прогнозом
  update public.entry_scores es set is_club = false, tier = null
   where es.tournament_id = p_tournament_id and es.is_club
     and not exists (select 1 from public.swiss_picks sp where sp.entry_id = es.entry_id)
     and not exists (select 1 from public.playoff_picks pp where pp.entry_id = es.entry_id);

  -- --- «Щит от 1 ошибки»: выслуга с щитом (Elite 4+ / Major Legend 7+) на момент фиксации прогноза ---
  for r in
    select es.entry_id, es.user_id from public.entry_scores es
      join public.pickem_entries e on e.id = es.entry_id
      join public.tenure_tiers tt on tt.tier = coalesce(e.locked_tier, es.tier)
     where es.tournament_id = p_tournament_id and es.is_club and es.mistakes >= 1 and tt.shields_per_season > 0
  loop
    update public.entry_scores es set shield_used = true, effective_mistakes = es.mistakes - 1 where es.entry_id = r.entry_id;
    insert into public.season_shields (user_id, season_id, used) values (r.user_id, v_s.id, 1)
    on conflict (user_id, season_id) do update set used = public.season_shields.used + 1;
    v_shields := v_shields + 1;
  end loop;

  -- --- тир ошибок, бонус за 5 ошибок, множитель выслуги ---
  update public.entry_scores es
     set error_tier        = case when es.is_club and es.effective_mistakes <= 5 then es.effective_mistakes end,
         tier_bonus_points = case when es.is_club and es.effective_mistakes = 5 then v_t.five_error_bonus_points else 0 end
   where es.tournament_id = p_tournament_id;

  update public.entry_scores es
     set multiplier    = 1 + coalesce(t.season_bonus_pct, 0) / 100,
         season_points = case when es.is_club
                              then round((es.raw_points + es.tier_bonus_points) * (1 + coalesce(t.season_bonus_pct, 0) / 100), 2)
                              else 0 end
    from public.entry_scores es2
    left join public.tenure_tiers t on t.tier = es2.tier
   where es2.entry_id = es.entry_id and es.tournament_id = p_tournament_id;

  -- --- банк: строго от числа VIP-участников ---
  select count(distinct es.user_id) into v_vip from public.entry_scores es
   where es.tournament_id = p_tournament_id and es.is_club;
  v_gross := v_vip * v_t.vip_entry_contribution_cents;
  v_pool  := floor(v_gross * v_t.rtp_bps / 10000.0)::bigint;

  select array_agg(coalesce(c.n, 0) order by g.k) into v_counts
    from generate_series(0, 4) g(k)
    left join (select es.effective_mistakes as k, count(*)::integer as n from public.entry_scores es
                where es.tournament_id = p_tournament_id and es.is_club group by es.effective_mistakes) c on c.k = g.k;

  v_dist := public._tier_distribution(v_pool, v_t.carryover_in_cents, v_t.tier_pcts, v_counts);

  -- --- выплаты по тирам (идемпотентные ключи ledger) ---
  for k in 0..4 loop
    v_share := (v_dist -> 'tiers' -> k ->> 'share_cents')::bigint;
    continue when v_share <= 0;
    for r in select es.entry_id, es.user_id from public.entry_scores es
              where es.tournament_id = p_tournament_id and es.is_club and es.effective_mistakes = k loop
      update public.entry_scores es set pool = 'tier' || k, prize_cents = v_share where es.entry_id = r.entry_id;
      if public._wallet_credit(r.user_id, v_share, case when k = 0 then 'prize_grand' else 'prize_tier' end::public.ledger_kind,
                               'tier' || k || ':' || p_tournament_id || ':' || r.user_id,
                               p_tournament_id, v_s.id, jsonb_build_object('entry_id', r.entry_id, 'errors', k)) then
        v_paid_total := v_paid_total + v_share;
      end if;
    end loop;
  end loop;

  -- --- перенос джекпота и остатки ---
  v_carry    := (v_dist ->> 'carryover_out_cents')::bigint;
  v_rollover := (v_dist ->> 'remainder_cents')::bigint;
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

  -- жёсткие инварианты: выплаты + перенос ≤ банк + входящий перенос, весь банк учтён без «минуса»
  if v_paid_total <> (v_dist ->> 'paid_cents')::bigint
     or v_paid_total + v_carry > v_pool + v_t.carryover_in_cents + (case when v_t.carryover_enabled then 0 else 0 end)
     or v_paid_total + v_carry + v_rollover <> v_pool + v_t.carryover_in_cents
     or v_paid_total < 0 then
    raise exception 'POOL_INVARIANT_VIOLATED'
      using detail = format('paid=%s carry=%s season=%s pool=%s in=%s', v_paid_total, v_carry, v_rollover, v_pool, v_t.carryover_in_cents);
  end if;

  update public.tournaments t
     set carryover_out_cents = v_carry, carryover_to = v_carry_to, settled_at = now(), status = 'finished'
   where t.id = p_tournament_id;
  update public.stages s set status = 'settled' where s.tournament_id = p_tournament_id;

  v_summary := jsonb_build_object(
    'tournament_id',       p_tournament_id,
    'entries',             (select count(*) from public.entry_scores es where es.tournament_id = p_tournament_id),
    'club_entries',        (select count(*) from public.entry_scores es where es.tournament_id = p_tournament_id and es.is_club),
    'total_slots',         v_total_slots,
    'vip_entrants',        v_vip,
    'gross_cents',         v_gross,
    'rtp_bps',             v_t.rtp_bps,
    'tier_pool_cents',     v_pool,
    'carryover_in_cents',  v_t.carryover_in_cents,
    'pool_cents',          v_pool + v_t.carryover_in_cents,
    'paid_cents',          v_paid_total,
    'carryover_out_cents', v_carry,
    'carryover_to',        v_carry_to,
    'rollover_cents',      v_rollover,
    'distribution',        v_dist,
    'grand_winners',       v_counts[1],
    'master_winners',      v_counts[2],
    'five_error_entries',  (select count(*) from public.entry_scores es where es.tournament_id = p_tournament_id and es.is_club and es.effective_mistakes = 5),
    'shields_used',        v_shields,
    'settled_at',          now());

  insert into public.settlement_runs (scope, ref_id, run_by, summary)
  values ('tournament', p_tournament_id, auth.uid(), v_summary);
  perform public._audit('settle_tournament', 'tournaments', p_tournament_id, v_summary);
  return v_summary;
end
$$;
