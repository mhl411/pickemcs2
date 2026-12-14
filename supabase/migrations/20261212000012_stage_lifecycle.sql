-- =====================================================================
-- CS2 Pick'Em Club — 0012: поэтапный жизненный цикл стейджей
--   Stage I → Stage II → Stage III → Playoffs, у каждого свой lock_at и статус.
--
-- Статусы (enum stage_status) и их смысл:
--   draft   = UPCOMING — состав ещё не сформирован, прогнозы закрыты
--   open    = OPEN     — состав сформирован, приём прогнозов до lock_at
--   locked  = LOCKED   — дедлайн наступил (или now() >= lock_at), идут матчи
--   settled = FINISHED — итоги стейджа зафиксированы
-- Фактическая фаза = public.stage_phase(stage): учитывает и статус, и время, и готовность состава.
-- Прогноз принимается только в фазе OPEN — проверка в RPC и в триггере таблиц прогнозов.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Готовность состава стейджа (eligible teams сформированы)
-- ---------------------------------------------------------------------
create or replace function public.stage_ready(p_stage_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select case s.kind
           when 'swiss' then (select count(*) from public.stage_teams st where st.stage_id = s.id) = s.team_count
           else exists (select 1 from public.playoff_matches m where m.stage_id = s.id and m.round = 1)
                and not exists (select 1 from public.playoff_matches m where m.stage_id = s.id and m.round = 1
                                   and (m.team_a is null or m.team_b is null))
         end
    from public.stages s where s.id = p_stage_id
$$;

-- eligible_team_ids стейджа (для витрины и админки)
create or replace function public.stage_eligible_team_ids(p_stage_id uuid)
returns uuid[] language sql stable security definer set search_path = ''
as $$
  select case s.kind
           when 'swiss' then (select coalesce(array_agg(st.team_id order by st.seed nulls last), '{}') from public.stage_teams st where st.stage_id = s.id)
           else (select coalesce(array_agg(x order by m.slot, k), '{}')
                   from public.playoff_matches m, lateral (values (1, m.team_a), (2, m.team_b)) v(k, x)
                  where m.stage_id = s.id and m.round = 1 and x is not null)
         end
    from public.stages s where s.id = p_stage_id
$$;

create or replace function public.stage_phase(p_stage_id uuid)
returns text language sql stable security definer set search_path = ''
as $$
  select case
           when s.status = 'settled' then 'finished'
           when s.status = 'locked' or (s.status = 'open' and now() >= s.lock_at) then 'locked'
           when s.status = 'open' and public.stage_ready(s.id) then 'open'
           else 'upcoming'
         end
    from public.stages s where s.id = p_stage_id
$$;

grant execute on function public.stage_ready(uuid), public.stage_eligible_team_ids(uuid), public.stage_phase(uuid) to anon, authenticated;

-- ---------------------------------------------------------------------
-- Нельзя открыть стейдж без сформированного состава
-- ---------------------------------------------------------------------
create or replace function public._stage_status_guard()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.status = 'open' and old.status is distinct from 'open' and not public.stage_ready(new.id) then
    raise exception 'STAGE_NOT_READY' using hint = 'Сначала сформируйте состав стейджа';
  end if;
  return new;
end
$$;

drop trigger if exists stage_status_guard on public.stages;
create trigger stage_status_guard before update of status on public.stages
  for each row execute function public._stage_status_guard();

-- ---------------------------------------------------------------------
-- Защита в глубину: прогноз пишется только в стейдж в фазе OPEN
-- (submit_pickem проверяет то же самое; триггер ловит любой другой путь записи)
-- ---------------------------------------------------------------------
create or replace function public._picks_stage_open()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_stage uuid;
  v_phase text;
begin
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

drop trigger if exists picks_stage_open on public.swiss_picks;
create trigger picks_stage_open before insert or update on public.swiss_picks
  for each row execute function public._picks_stage_open();
drop trigger if exists picks_stage_open on public.playoff_picks;
create trigger picks_stage_open before insert or update on public.playoff_picks
  for each row execute function public._picks_stage_open();

-- ---------------------------------------------------------------------
-- save_stage_picks — имя RPC по ТЗ; та же серверная проверка lock_at/статуса,
-- что и в submit_pickem, плюс внятная ошибка для стейджа, который ещё не открыт
-- ---------------------------------------------------------------------
create or replace function public.save_stage_picks(p_stage_id uuid, p_picks jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED' using errcode = '28000'; end if;
  if public.stage_phase(p_stage_id) = 'upcoming' then
    raise exception 'STAGE_NOT_READY' using hint = 'Стейдж ожидает итогов предыдущего этапа';
  end if;
  return public.submit_pickem(p_stage_id, p_picks);
end
$$;

revoke all on function public.save_stage_picks(uuid, jsonb) from public, anon;
grant execute on function public.save_stage_picks(uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------
-- Админ: дедлайн и статус конкретного стейджа
-- ---------------------------------------------------------------------
create or replace function public.admin_set_stage(p_stage_id uuid, p_status public.stage_status, p_lock_at timestamptz default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_s public.stages%rowtype;
  v_t public.tournaments%rowtype;
begin
  perform public._require_admin();
  select * into v_s from public.stages s where s.id = p_stage_id for update;
  if not found then raise exception 'STAGE_NOT_FOUND'; end if;
  select * into v_t from public.tournaments t where t.id = v_s.tournament_id;
  if v_t.settled_at is not null then raise exception 'TOURNAMENT_SETTLED'; end if;

  if p_lock_at is not null then
    update public.stages s set lock_at = p_lock_at where s.id = p_stage_id;
    v_s.lock_at := p_lock_at;
  end if;

  if p_status = 'open' and v_s.lock_at <= now() then
    raise exception 'LOCK_IN_PAST' using hint = 'Для открытия приёма дедлайн стейджа должен быть в будущем';
  end if;
  if p_status = 'settled' and not public._stage_results_complete(p_stage_id) then
    raise exception 'STAGE_RESULTS_INCOMPLETE';
  end if;

  update public.stages s set status = p_status where s.id = p_stage_id;   -- open без состава отклонит триггер
  perform public._audit('stage_set', 'stages', p_stage_id, jsonb_build_object('status', p_status, 'lock_at', v_s.lock_at));
  return jsonb_build_object('ok', true, 'phase', public.stage_phase(p_stage_id));
end
$$;

create or replace function public._stage_results_complete(p_stage_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select case s.kind
           when 'swiss' then
             (select count(*) from public.swiss_results sr where sr.stage_id = s.id) = s.team_count
             and (select count(*) from public.swiss_results sr where sr.stage_id = s.id and sr.bucket = '3-0') = s.slots_30
             and (select count(*) from public.swiss_results sr where sr.stage_id = s.id and sr.bucket = 'advance') = s.slots_adv
             and (select count(*) from public.swiss_results sr where sr.stage_id = s.id and sr.bucket = '0-3') = s.slots_03
           else exists (select 1 from public.playoff_matches m where m.stage_id = s.id)
                and not exists (select 1 from public.playoff_matches m where m.stage_id = s.id and m.winner is null)
         end
    from public.stages s where s.id = p_stage_id
$$;

-- ---------------------------------------------------------------------
-- Завершить стейдж и протолкнуть прошедшие команды (+ приглашённые) в следующий
--   swiss → swiss: состав следующего = 3-0 и 3-1/3-2 + приглашённые; размер должен совпасть с team_count
--   swiss → playoffs: посев 1…N (3-0 выше 3-1/3-2, затем приглашённые), пары 1–N, 2–(N-1)…
-- ---------------------------------------------------------------------
create or replace function public.advance_tournament_stage(
  p_stage_id uuid,
  p_invited uuid[] default '{}',
  p_next_lock_at timestamptz default null,
  p_open_next boolean default true)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_s     public.stages%rowtype;
  v_next  public.stages%rowtype;
  v_t     public.tournaments%rowtype;
  v_adv   uuid[];
  v_ids   uuid[];
  v_n     integer;
  v_pairs integer;
  k       integer;
begin
  perform public._require_admin();
  select * into v_s from public.stages s where s.id = p_stage_id for update;
  if not found then raise exception 'STAGE_NOT_FOUND'; end if;
  select * into v_t from public.tournaments t where t.id = v_s.tournament_id for update;
  if v_t.settled_at is not null then raise exception 'TOURNAMENT_SETTLED'; end if;
  if now() < v_s.lock_at and v_s.status <> 'locked' then
    raise exception 'STAGE_NOT_LOCKED' using hint = 'Стейдж ещё принимает прогнозы';
  end if;
  if not public._stage_results_complete(p_stage_id) then raise exception 'STAGE_RESULTS_INCOMPLETE'; end if;

  -- текущий стейдж → FINISHED
  update public.stages s set status = 'settled' where s.id = p_stage_id;

  select * into v_next from public.stages s
   where s.tournament_id = v_s.tournament_id and s.ord > v_s.ord order by s.ord limit 1 for update;
  if not found then
    perform public._audit('stage_advance', 'stages', p_stage_id, jsonb_build_object('last', true));
    return jsonb_build_object('ok', true, 'finished', p_stage_id, 'next', null);
  end if;
  if v_s.kind <> 'swiss' then raise exception 'ADVANCE_FROM_PLAYOFFS'; end if;

  -- прошедшие: 3-0 выше 3-1/3-2, внутри — по посеву стейджа
  select coalesce(array_agg(sr.team_id order by (sr.bucket = '3-0') desc, st.seed nulls last), '{}')
    into v_adv
    from public.swiss_results sr
    left join public.stage_teams st on st.stage_id = sr.stage_id and st.team_id = sr.team_id
   where sr.stage_id = p_stage_id and sr.bucket in ('3-0', 'advance');

  if exists (select 1 from unnest(coalesce(p_invited, '{}')) x where x = any (v_adv)) then
    raise exception 'INVITED_ALREADY_ADVANCED';
  end if;
  if (select count(*) from unnest(coalesce(p_invited, '{}'))) <> (select count(distinct x) from unnest(coalesce(p_invited, '{}')) x) then
    raise exception 'DUPLICATE_TEAM';
  end if;
  if exists (select 1 from unnest(coalesce(p_invited, '{}')) x where not exists (select 1 from public.teams tm where tm.id = x)) then
    raise exception 'TEAM_NOT_FOUND';
  end if;
  v_ids := v_adv || coalesce(p_invited, '{}');
  v_n := coalesce(array_length(v_ids, 1), 0);

  if v_next.kind = 'swiss' then
    if v_n <> v_next.team_count then
      raise exception 'NEXT_STAGE_SIZE' using detail = format('нужно %s команд, есть %s (прошли %s + приглашены %s)',
                                                                 v_next.team_count, v_n, coalesce(array_length(v_adv, 1), 0),
                                                                 coalesce(array_length(p_invited, 1), 0));
    end if;
    if exists (select 1 from public.swiss_picks sp where sp.stage_id = v_next.id) then
      raise exception 'NEXT_STAGE_HAS_PICKS';
    end if;
    delete from public.stage_teams st where st.stage_id = v_next.id;
    insert into public.stage_teams (stage_id, team_id, seed)
    select v_next.id, u.tid, u.ord::smallint from unnest(v_ids) with ordinality u(tid, ord);
  else
    select count(*) into v_pairs from public.playoff_matches m where m.stage_id = v_next.id and m.round = 1;
    if v_n <> v_pairs * 2 then
      raise exception 'NEXT_STAGE_SIZE' using detail = format('нужно %s команд, есть %s', v_pairs * 2, v_n);
    end if;
    if exists (select 1 from public.playoff_picks pp join public.playoff_matches m on m.id = pp.match_id where m.stage_id = v_next.id) then
      raise exception 'NEXT_STAGE_HAS_PICKS';
    end if;
    for k in 1..v_pairs loop
      update public.playoff_matches m
         set team_a = v_ids[k], team_b = v_ids[v_n + 1 - k], winner = null, score_a = null, score_b = null
       where m.stage_id = v_next.id and m.round = 1 and m.slot = k;
    end loop;
  end if;

  if p_next_lock_at is not null then
    update public.stages s set lock_at = p_next_lock_at where s.id = v_next.id;
    v_next.lock_at := p_next_lock_at;
  end if;
  if p_open_next then
    if v_next.lock_at <= now() then raise exception 'LOCK_IN_PAST' using hint = 'Укажите дедлайн следующего стейджа в будущем'; end if;
    update public.stages s set status = 'open' where s.id = v_next.id;
  end if;
  if v_t.status = 'upcoming' then
    update public.tournaments t set status = 'live' where t.id = v_t.id;
  end if;

  perform public._audit('stage_advance', 'stages', p_stage_id,
    jsonb_build_object('next', v_next.id, 'advanced', v_adv, 'invited', p_invited, 'open', p_open_next));
  return jsonb_build_object('ok', true, 'finished', p_stage_id, 'next', v_next.id,
                            'advanced', coalesce(array_length(v_adv, 1), 0), 'invited', coalesce(array_length(p_invited, 1), 0),
                            'phase', public.stage_phase(v_next.id));
end
$$;

-- ---------------------------------------------------------------------
-- Автозаморозка по времени (pg_cron раз в минуту, если расширение есть).
-- Даже без cron сервер считает стейдж закрытым по now() >= lock_at.
-- ---------------------------------------------------------------------
create or replace function public.lock_due_stages()
returns integer language plpgsql security definer set search_path = ''
as $$
declare v_n integer;
begin
  update public.stages s set status = 'locked' where s.status = 'open' and now() >= s.lock_at;
  get diagnostics v_n = row_count;
  return v_n;
end
$$;

revoke all on function public.admin_set_stage(uuid, public.stage_status, timestamptz), public.advance_tournament_stage(uuid, uuid[], timestamptz, boolean),
                       public.lock_due_stages(), public._stage_results_complete(uuid) from public, anon;
grant execute on function public.admin_set_stage(uuid, public.stage_status, timestamptz), public.advance_tournament_stage(uuid, uuid[], timestamptz, boolean)
  to authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('pickem-lock-due-stages', '* * * * *', 'select public.lock_due_stages()');
  end if;
end $$;
