-- =====================================================================
-- Живой счёт и монета турнира.
--
-- Живой счёт: очки, место, «угадано / в игре / мимо» по ходу турнира, до расчёта settle_tournament.
--   * исход команды берётся из swiss_results, а пока этап не подведён — из сыгранных матчей:
--     3 победы или 3 поражения решают судьбу; после первого поражения 3-0 уже невозможно,
--     после первой победы — 0-3;
--   * формула очков та же, что в settle_tournament (raw_points), без бонуса стажа.
--
-- Монета: бронза → серебро → золото → алмаз за задания турнира. Денег и подарков за неё нет.
--   Нигде не хранится: каждый раз считается из прогнозов и результатов, накрутить её нельзя.
--   На мажоре выходит 11 заданий и пороги 4 / 8 / 11, как в Pick'Em Challenge; на турнире
--   «швейцарка + плей-офф» — 7 заданий и пороги 3 / 5 / 7.
--
-- История прогнозов в профиле и в досье игрока считает угаданное тем же способом: раньше она ждала,
-- пока админ внесёт итоги этапа, и показывала другие очки, чем страница турнира.
--
-- На призы, банк и сезонный рейтинг не влияет: миграция только читает данные.
-- Можно запускать повторно.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Состояние каждого выбора: open — этап ещё принимает прогнозы, hit — угадано,
-- miss — мимо (или уже не может сыграть), alive — ещё в игре.
-- value — сколько очков даёт выбор. p_users null — все игроки турнира
-- ---------------------------------------------------------------------
create or replace function public._pick_states(p_tournament_id uuid, p_users uuid[] default null)
returns table (entry_id uuid, user_id uuid, stage_id uuid, round smallint, state text, value numeric, team_id uuid, match_id uuid)
language sql stable security definer set search_path = ''
as $$
  with st as (
    select s.id, s.kind, s.variant,
           public.stage_phase(s.id) in ('locked', 'finished') as locked,
           coalesce(se.stage_multipliers[case when s.kind = 'playoffs' then 3 else least(s.ord, 3) end], 1) as mult,
           coalesce(se.pts_swiss_30, 5) as p30, coalesce(se.pts_swiss_advance, 2) as padv, coalesce(se.pts_swiss_03, 5) as p03,
           coalesce(se.pts_playoff_qf, 3) as pqf, coalesce(se.pts_playoff_sf, 5) as psf, coalesce(se.pts_playoff_final, 10) as pf
      from public.stages s
      join public.tournaments t on t.id = s.tournament_id
      left join public.seasons se on se.id = t.season_id
     where s.tournament_id = p_tournament_id
  ), rec as (
    select m.stage_id, x.team_id,
           count(*) filter (where m.winner = x.team_id) as w,
           count(*) filter (where m.winner <> x.team_id) as l
      from public.swiss_matches m
      join st on st.id = m.stage_id and st.variant = 'swiss'
     cross join lateral (values (m.team_a), (m.team_b)) as x (team_id)
     where m.winner is not null
     group by m.stage_id, x.team_id
  ), fate as (
    -- итог команды: внесённый админом важнее посчитанного по матчам
    select tm.stage_id, tm.team_id, coalesce(r.w, 0) as w, coalesce(r.l, 0) as l,
           coalesce(sr.bucket, case when r.w >= 3 and r.l = 0 then '3-0'
                                    when r.w >= 3 then 'advance'
                                    when r.l >= 3 and r.w = 0 then '0-3'
                                    when r.l >= 3 then 'eliminated' end::public.swiss_bucket) as bucket
      from public.stage_teams tm
      join st on st.id = tm.stage_id
      left join rec r on r.stage_id = tm.stage_id and r.team_id = tm.team_id
      left join public.swiss_results sr on sr.stage_id = tm.stage_id and sr.team_id = tm.team_id
  ), po as (
    select m.*, max(m.round) over (partition by m.stage_id) as final_round
      from public.playoff_matches m join st on st.id = m.stage_id
  ), entries as (
    select e.id, e.user_id from public.pickem_entries e
     where e.tournament_id = p_tournament_id and (p_users is null or e.user_id = any (p_users))
  )
  select e.id, e.user_id, sp.stage_id, null::smallint,
         case when not st.locked then 'open'
              when f.bucket is not null then case when f.bucket = sp.bucket then 'hit' else 'miss' end
              when sp.bucket = '3-0' and f.l > 0 then 'miss'
              when sp.bucket = '0-3' and f.w > 0 then 'miss'
              else 'alive' end,
         case sp.bucket when '3-0' then st.p30 when 'advance' then st.padv else st.p03 end * st.mult,
         sp.team_id, null::uuid
    from entries e
    join public.swiss_picks sp on sp.entry_id = e.id
    join st on st.id = sp.stage_id
    left join fate f on f.stage_id = sp.stage_id and f.team_id = sp.team_id
  union all
  select e.id, e.user_id, m.stage_id, m.round,
         case when not st.locked then 'open'
              when m.winner is not null then case when m.winner = pp.team_id then 'hit' else 'miss' end
              -- команда вылетела раньше — дальше по сетке этот выбор уже не сыграет
              when exists (select 1 from po x where x.stage_id = m.stage_id and x.winner is not null
                              and x.winner <> pp.team_id and pp.team_id in (x.team_a, x.team_b)) then 'miss'
              else 'alive' end,
         case when m.round = m.final_round then st.pf when m.round = m.final_round - 1 then st.psf else st.pqf end * st.mult,
         pp.team_id, m.id
    from entries e
    join public.playoff_picks pp on pp.entry_id = e.id
    join po m on m.id = pp.match_id
    join st on st.id = m.stage_id
$$;

-- ---------------------------------------------------------------------
-- Счёт игроков турнира. Считаются только закрытые этапы: сетка открытого этапа — секрет игрока.
-- missed включает пустые слоты закрытых этапов, как и ошибки при расчёте призов.
-- Игрок, ответивший только на вопросы, тоже в таблице: расчёт турнира его очки считает.
-- p_users — только эти игроки (лига); null — все
-- ---------------------------------------------------------------------
drop function if exists public._live_scores(uuid);
create or replace function public._live_scores(p_tournament_id uuid, p_users uuid[] default null)
returns table (user_id uuid, correct integer, alive integer, missed integer, points numeric, max_points numeric)
language sql stable security definer set search_path = ''
as $$
  with cfg as (
    select coalesce(se.bonus_multiplier, 1) as mb,
           case when t.is_vip then coalesce(se.vip_multiplier, 1) else 1 end as mvip,
           (select coalesce(sum(case when s.kind = 'swiss' then s.slots_30 + s.slots_adv + s.slots_03
                                     else (select count(*) from public.playoff_matches m where m.stage_id = s.id) end), 0)
              from public.stages s
             where s.tournament_id = t.id and public.stage_phase(s.id) in ('locked', 'finished'))::integer as slots
      from public.tournaments t left join public.seasons se on se.id = t.season_id
     where t.id = p_tournament_id
  ), p as (
    select ps.entry_id, ps.user_id,
           (count(*) filter (where ps.state = 'hit'))::integer as correct,
           (count(*) filter (where ps.state = 'alive'))::integer as alive,
           coalesce(sum(ps.value) filter (where ps.state = 'hit'), 0) as pts,
           coalesce(sum(ps.value) filter (where ps.state = 'alive'), 0) as pts_alive
      from public._pick_states(p_tournament_id, p_users) ps
     where ps.state <> 'open'
     group by ps.entry_id, ps.user_id
  ), b as (
    select e.id as entry_id, e.user_id, coalesce(sum(q.points) filter (where not q.is_void and q.correct_option_id = ba.option_id), 0) as pts
      from public.bonus_answers ba
      join public.bonus_questions q on q.id = ba.question_id
      join public.pickem_entries e on e.id = ba.entry_id
     where q.tournament_id = p_tournament_id and (p_users is null or e.user_id = any (p_users))
     group by e.id
  ), x as (
    select coalesce(p.user_id, b.user_id) as user_id, coalesce(p.correct, 0) as correct, coalesce(p.alive, 0) as alive,
           coalesce(p.pts, 0) as pts, coalesce(p.pts_alive, 0) as pts_alive, coalesce(b.pts, 0) as bonus
      from p full join b on b.entry_id = p.entry_id
  )
  select x.user_id, x.correct, x.alive, cfg.slots - x.correct - x.alive,
         round((x.pts + x.bonus * cfg.mb) * cfg.mvip, 2),
         round((x.pts + x.pts_alive + x.bonus * cfg.mb) * cfg.mvip, 2)
    from x cross join cfg
   where cfg.slots > 0         -- до первого дедлайна таблица пуста
     and not exists (select 1 from public.profiles pr where pr.id = x.user_id and pr.is_banned)
$$;

-- ---------------------------------------------------------------------
-- Монеты игроков одного турнира с заданиями.
-- Задания: сохранить прогноз; заполнить каждый этап; угадать половину слотов швейцарки
-- (в группах — три четверти: половина там выходит и наугад); в каждом раунде плей-офф — половину пар.
-- ---------------------------------------------------------------------
create or replace function public._coins(p_tournament_id uuid, p_users uuid[])
returns table (user_id uuid, coin jsonb)
language sql stable security definer set search_path = ''
as $$
  with u as (
    select distinct x as user_id from unnest(p_users) as x where x is not null
  ), st as (
    select s.id, s.ord, s.kind, s.variant,
           public.stage_phase(s.id) in ('locked', 'finished') as locked,
           (case when s.kind = 'swiss' then s.slots_30 + s.slots_adv + s.slots_03
                 else (select count(*) from public.playoff_matches m where m.stage_id = s.id) end)::integer as slots
      from public.stages s where s.tournament_id = p_tournament_id
  ), rd as (
    select m.stage_id, m.round, count(*)::integer as n
      from public.playoff_matches m join st on st.id = m.stage_id group by m.stage_id, m.round
  ), ps as materialized (
    select * from public._pick_states(p_tournament_id, p_users)
  ), by_stage as (
    select ps.user_id, ps.stage_id, count(*)::integer as picks,
           (count(*) filter (where ps.state = 'hit'))::integer as hits,
           (count(*) filter (where ps.state = 'alive'))::integer as alive
      from ps group by ps.user_id, ps.stage_id
  ), by_round as (
    select ps.user_id, ps.stage_id, ps.round,
           (count(*) filter (where ps.state = 'hit'))::integer as hits,
           (count(*) filter (where ps.state = 'alive'))::integer as alive
      from ps where ps.round is not null group by ps.user_id, ps.stage_id, ps.round
  ), task as (
    select u.user_id, 0 as so, 0 as ro, 'start' as key, null::uuid as stage_id, null::integer as round, 1 as need, 1 as total,
           (case when exists (select 1 from by_stage b where b.user_id = u.user_id) then 1 else 0 end) as have,
           0 as alive, not exists (select 1 from st where not st.locked) as closed
      from u
    union all
    select u.user_id, st.ord, 1, 'fill', st.id, null, st.slots, st.slots, coalesce(b.picks, 0), 0, st.locked
      from u cross join st left join by_stage b on b.user_id = u.user_id and b.stage_id = st.id
    union all
    select u.user_id, st.ord, 2, 'hit', st.id, null,
           ceil(st.slots * case when st.variant = 'groups' then 0.75 else 0.5 end)::integer, st.slots,
           coalesce(b.hits, 0), coalesce(b.alive, 0), st.locked
      from u cross join st left join by_stage b on b.user_id = u.user_id and b.stage_id = st.id
     where st.kind = 'swiss'
    union all
    select u.user_id, st.ord, 2 + rd.round, 'round', st.id, rd.round, ceil(rd.n / 2.0)::integer, rd.n,
           coalesce(b.hits, 0), coalesce(b.alive, 0), st.locked
      from u cross join rd join st on st.id = rd.stage_id
      left join by_round b on b.user_id = u.user_id and b.stage_id = rd.stage_id and b.round = rd.round
  ), marked as (
    select t.*, case when t.have >= t.need then 'done'
                     when t.closed and t.have + t.alive < t.need then 'failed'
                     else 'todo' end as state
      from task t
  ), tot as (
    select m.user_id, count(*)::integer as total, (count(*) filter (where m.state = 'done'))::integer as done,
           greatest(2, round(count(*) * 4 / 11.0))::integer as silver_at,
           greatest(3, round(count(*) * 8 / 11.0))::integer as gold_at,
           jsonb_agg(jsonb_build_object('key', m.key, 'stage_id', m.stage_id, 'round', m.round, 'need', m.need,
                                        'total', m.total, 'have', m.have, 'state', m.state) order by m.so, m.ro) as tasks
      from marked m group by m.user_id
  )
  select x.user_id, jsonb_build_object(
           'tournament_id', t.id, 'slug', t.slug, 'name', t.name, 'starts_at', t.starts_at, 'settled', t.settled_at is not null,
           'level', case when x.done = 0 then null when x.done >= x.total then 'diamond' when x.done >= x.gold_at then 'gold'
                         when x.done >= x.silver_at then 'silver' else 'bronze' end,
           'done', x.done, 'total', x.total, 'silver_at', x.silver_at, 'gold_at', x.gold_at, 'tasks', x.tasks)
    from tot x join public.tournaments t on t.id = p_tournament_id
$$;

-- ---------------------------------------------------------------------
-- Рейтинг турнира по ходу матчей: вся таблица или одна лига. Виден всем: в нём только имена и счёт, без самих прогнозов
-- ---------------------------------------------------------------------
create or replace function public.get_live_score(p_tournament_id uuid, p_league_id uuid default null, p_limit integer default 50)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_t     public.tournaments%rowtype;
  v_uid   uuid := auth.uid();
  v_phase text;
begin
  select * into v_t from public.tournaments t where t.id = p_tournament_id;
  if not found or (v_t.status = 'draft' and not public.is_admin()) then raise exception 'TOURNAMENT_NOT_FOUND'; end if;
  if p_league_id is not null and not exists (
       select 1 from public.leagues l where l.id = p_league_id
          and (not l.is_private or exists (select 1 from public.league_members m where m.league_id = l.id and m.user_id = v_uid))) then
    raise exception 'LEAGUE_NOT_FOUND';
  end if;

  v_phase := case when v_t.settled_at is not null then 'final'
                  when exists (select 1 from public.stages s where s.tournament_id = v_t.id
                                  and public.stage_phase(s.id) in ('locked', 'finished')) then 'live'
                  else 'before' end;
  if v_phase = 'before' then
    return jsonb_build_object('phase', v_phase, 'players', 0, 'rows', '[]'::jsonb, 'me', null);
  end if;

  return (
    with r as materialized (
      select s.*, rank() over (order by s.points desc, s.correct desc) as rk
        from public._live_scores(p_tournament_id, case when p_league_id is not null then
               array(select m.user_id from public.league_members m where m.league_id = p_league_id) end) s
    ), top as materialized (
      select r.*, p.username, p.avatar_url
        from r join public.profiles p on p.id = r.user_id
       order by r.rk, r.alive desc, p.username
       limit least(greatest(coalesce(p_limit, 50), 1), 200)
    ), c as materialized (
      select * from public._coins(p_tournament_id, (select array_agg(top.user_id) from top))
    )
    select jsonb_build_object(
      'phase', v_phase,
      'players', (select count(*) from r),
      'rows', coalesce((select jsonb_agg(jsonb_build_object(
                  'rank', top.rk, 'user_id', top.user_id, 'username', top.username, 'avatar_url', top.avatar_url, 'points', top.points,
                  'correct', top.correct, 'alive', top.alive, 'missed', top.missed, 'coin', c.coin ->> 'level')
                  order by top.rk, top.alive desc, top.username)
                from top left join c on c.user_id = top.user_id), '[]'::jsonb),
      'me', (select jsonb_build_object('rank', r.rk, 'points', r.points, 'max_points', r.max_points,
                                       'correct', r.correct, 'alive', r.alive, 'missed', r.missed)
               from r where r.user_id = v_uid))
  );
end
$$;

-- ---------------------------------------------------------------------
-- Монета турнира с заданиями (гостю — те же задания, пустые) или все свои монеты для профиля
-- ---------------------------------------------------------------------
create or replace function public.get_coins(p_tournament_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if p_tournament_id is not null then
    if not exists (select 1 from public.tournaments t where t.id = p_tournament_id and (t.status <> 'draft' or public.is_admin())) then
      raise exception 'TOURNAMENT_NOT_FOUND';
    end if;
    return (select coalesce(jsonb_agg(c.coin), '[]'::jsonb)
              from public._coins(p_tournament_id, array[coalesce(v_uid, '00000000-0000-0000-0000-000000000000'::uuid)]) c);
  end if;
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode = '28000'; end if;
  return (
    select coalesce(jsonb_agg(c.coin order by t.starts_at desc), '[]'::jsonb)
      from public.pickem_entries e
      join public.tournaments t on t.id = e.tournament_id and t.status <> 'draft'
     cross join lateral public._coins(t.id, array[v_uid]) c
     where e.user_id = v_uid and c.coin ->> 'level' is not null
  );
end
$$;

-- ---------------------------------------------------------------------
-- История Pick'Em и прогноз этапа (были в 0009): поля те же, исход выбора — из _pick_states
-- ---------------------------------------------------------------------
-- тот же текст, что в 0025: повторный запуск этого файла после 0025 ничего не откатывает. Менять в обоих местах
create or replace function public._pickem_history(p_uid uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(x order by (x ->> 'starts_at') desc), '[]'::jsonb) from (
    select jsonb_build_object(
      'entry_id', e.id, 'tournament_id', t.id, 'slug', t.slug, 'name', t.name, 'status', t.status,
      'format', t.format, 'is_vip', t.is_vip, 'starts_at', t.starts_at, 'ends_at', t.ends_at,
      'updated_at', e.updated_at,
      'settled', es.entry_id is not null,
      'raw_points', es.raw_points, 'season_points', es.season_points, 'multiplier', es.multiplier, 'tier_bonus_points', coalesce(es.tier_bonus_points, 0),
      'correct_slots', es.correct_slots, 'total_slots', es.total_slots, 'mistakes', es.mistakes,
      'effective_mistakes', es.effective_mistakes, 'shield_used', coalesce(es.shield_used, false),
      'is_club', es.is_club, 'pool', es.pool, 'prize_cents', coalesce(es.prize_cents, 0),
      'stages', (
        select coalesce(jsonb_agg(jsonb_build_object(
                 'stage_id', st.id, 'ord', st.ord, 'name', st.name, 'kind', st.kind, 'status', st.status, 'lock_at', st.lock_at,
                 'phase', public.stage_phase(st.id),
                 'slots', case when st.kind = 'swiss' then st.slots_30 + st.slots_adv + st.slots_03
                               else (select count(*) from public.playoff_matches m where m.stage_id = st.id) end,
                 'picks', coalesce(ps.picks, 0), 'decided', coalesce(ps.decided, 0),
                 'correct', coalesce(ps.correct, 0), 'points', round(coalesce(ps.points, 0) * v.mult, 2)) order by st.ord), '[]'::jsonb)
          from public.stages st
          left join (
            select s.stage_id, count(*) as picks,
                   count(*) filter (where s.state in ('hit', 'miss')) as decided,
                   count(*) filter (where s.state = 'hit') as correct,
                   sum(s.value) filter (where s.state = 'hit') as points
              from public._pick_states(t.id, array[p_uid]) s
             group by s.stage_id
          ) ps on ps.stage_id = st.id
         where st.tournament_id = t.id
      ),
      'bonus', (
        select jsonb_build_object(
          'answered', count(*),
          'correct', count(*) filter (where not q.is_void and q.correct_option_id = ba.option_id),
          'points', round(coalesce(sum(q.points) filter (where not q.is_void and q.correct_option_id = ba.option_id), 0) * coalesce(se.bonus_multiplier, 1) * v.mult, 2))
          from public.bonus_answers ba join public.bonus_questions q on q.id = ba.question_id
         where ba.entry_id = e.id)
    ) as x
    from public.pickem_entries e
    join public.tournaments t on t.id = e.tournament_id and t.status <> 'draft'
    left join public.seasons se on se.id = t.season_id
    left join public.entry_scores es on es.entry_id = e.id
   cross join lateral (select case when t.is_vip then coalesce(se.vip_multiplier, 1) else 1 end as mult) v
   where e.user_id = p_uid
  ) q
$$;

create or replace function public._stage_picks(p_uid uuid, p_stage_id uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  with st as (select s.* from public.stages s where s.id = p_stage_id),
       e  as (select pe.id from public.pickem_entries pe join st on st.tournament_id = pe.tournament_id where pe.user_id = p_uid),
       ps as (select s.team_id, s.match_id, case s.state when 'hit' then true when 'miss' then false end as correct
                from st cross join lateral public._pick_states(st.tournament_id, array[p_uid]) s
               where s.stage_id = p_stage_id)
  select jsonb_build_object(
    'stage', (select jsonb_build_object('id', st.id, 'name', st.name, 'kind', st.kind, 'status', st.status, 'lock_at', st.lock_at) from st),
    'swiss', coalesce((
      select jsonb_agg(jsonb_build_object('team_id', sp.team_id, 'team', tm.name, 'tag', tm.tag, 'color', tm.color,
                                          'bucket', sp.bucket, 'actual', sr.bucket, 'correct', ps.correct)
                       order by case sp.bucket when '3-0' then 1 when 'advance' then 2 else 3 end, tm.name)
        from public.swiss_picks sp join e on e.id = sp.entry_id
        join public.teams tm on tm.id = sp.team_id
        left join ps on ps.team_id = sp.team_id
        left join public.swiss_results sr on sr.stage_id = sp.stage_id and sr.team_id = sp.team_id
       where sp.stage_id = p_stage_id), '[]'::jsonb),
    'playoffs', coalesce((
      select jsonb_agg(jsonb_build_object('match_id', m.id, 'round', m.round, 'slot', m.slot,
                                          'team_id', pp.team_id, 'team', tm.name, 'tag', tm.tag, 'color', tm.color,
                                          'winner_id', m.winner, 'winner', wt.name, 'score_a', m.score_a, 'score_b', m.score_b,
                                          'correct', ps.correct)
                       order by m.round, m.slot)
        from public.playoff_picks pp join e on e.id = pp.entry_id
        join public.playoff_matches m on m.id = pp.match_id and m.stage_id = p_stage_id
        join public.teams tm on tm.id = pp.team_id
        left join ps on ps.match_id = m.id
        left join public.teams wt on wt.id = m.winner), '[]'::jsonb)
  )
$$;

revoke all on function public._pickem_history(uuid) from public, anon, authenticated;
revoke all on function public._stage_picks(uuid, uuid) from public, anon, authenticated;
revoke all on function public._pick_states(uuid, uuid[]) from public, anon, authenticated;
revoke all on function public._live_scores(uuid, uuid[]) from public, anon, authenticated;
revoke all on function public._coins(uuid, uuid[]) from public, anon, authenticated;
revoke all on function public.get_live_score(uuid, uuid, integer) from public;
revoke all on function public.get_coins(uuid) from public;
grant execute on function public.get_live_score(uuid, uuid, integer), public.get_coins(uuid) to anon, authenticated;

notify pgrst, 'reload schema';
