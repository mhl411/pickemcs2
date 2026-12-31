-- =====================================================================
-- 0025 — турниры и сезоны: этапы, составы, посев, расчёт, рейтинг
--
--   1. Джекпот не теряется при удалении турнира, а турнир с прогнозами не удалить случайно.
--   2. Состав, пары и результаты: одна проверка на все пути. Открытый этап не принимает итоги,
--      этап с итогами не открыть заново, замена команды переносит прогнозы на новую.
--   3. Посев следующего этапа как у Valve: счёт → сложность соперников → посев. Пары плей-офф стоят так,
--      что первый и второй номера встречаются только в финале; из одной группы — не раньше финала половин.
--   4. Страховка Pro: только пока матч не начался (для этого у матчей появилось время начала).
--   5. Расчёт: правила заморожены с первого дедлайна; бонус за 5 ошибок — только за полностью заполненный прогноз;
--      рассчитанный сезон закрыт; предпросмотр считает то же, что и расчёт.
--   6. Сезон: равные игроки делят место и деньги поровну; своё место видно и за пределами первой сотни.
--   7. Лиги, профиль, ник, блокировка игрока.
--
-- Можно запускать повторно. Порядок: после 0024.
-- =====================================================================

do $$
begin
  if to_regprocedure('public.handle_payment_event(jsonb)') is null then
    raise exception 'Сначала запустите 20261230000024_money_rules.sql';
  end if;
end
$$;

-- ---------------------------------------------------------------------
-- 1. Удаление турнира
-- ---------------------------------------------------------------------
-- рассчитанный турнир не удаляется; входящий перенос нерассчитанного возвращается в банк
create or replace function public._tournament_before_delete()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if old.settled_at is not null then
    raise exception 'TOURNAMENT_SETTLED' using hint = 'Рассчитанный турнир не удаляется: по нему начислены призы';
  end if;
  if coalesce(current_setting('pickem.delete_entries', true), '') <> 'on' and exists (
       select 1 from public.pickem_entries e where e.tournament_id = old.id
          and (exists (select 1 from public.swiss_picks sp where sp.entry_id = e.id)
            or exists (select 1 from public.playoff_picks pp where pp.entry_id = e.id)
            or exists (select 1 from public.bonus_answers ba where ba.entry_id = e.id))) then
    raise exception 'TOURNAMENT_HAS_ENTRIES' using hint = 'В турнире есть прогнозы игроков';
  end if;
  if old.carryover_in_cents > 0 then
    update public.club_settings cs set carryover_bank_cents = cs.carryover_bank_cents + old.carryover_in_cents where cs.id = 1;
  end if;
  -- взнос подписки, записанный на турнир (сейчас доля взноса 0 %), остаётся за сезоном: иначе ссылка не даст удалить строку
  update public.pool_contributions pc
     set season_id = coalesce(pc.season_id, old.season_id, public._current_season()), tournament_id = null
   where pc.tournament_id = old.id;
  return old;
end
$$;
drop trigger if exists tournament_before_delete on public.tournaments;
create trigger tournament_before_delete before delete on public.tournaments
  for each row execute function public._tournament_before_delete();

-- p_confirm = false: ничего не удаляет, если есть прогнозы, и возвращает, сколько их
create or replace function public.admin_delete_tournament(p_tournament_id uuid, p_confirm boolean default false)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_t public.tournaments%rowtype;
  v_n integer;
begin
  perform public._require_admin();
  select * into v_t from public.tournaments t where t.id = p_tournament_id for update;
  if not found then raise exception 'TOURNAMENT_NOT_FOUND'; end if;
  select count(*) into v_n from public.pickem_entries e where e.tournament_id = p_tournament_id;
  if v_t.settled_at is null and v_n > 0 and not coalesce(p_confirm, false) then
    return jsonb_build_object('ok', false, 'needs_confirm', true, 'entries', v_n, 'returned_cents', v_t.carryover_in_cents);
  end if;
  perform set_config('pickem.delete_entries', 'on', true);
  delete from public.tournaments t where t.id = p_tournament_id;
  perform set_config('pickem.delete_entries', 'off', true);
  perform public._audit('tournament_deleted', 'tournaments', p_tournament_id,
                        jsonb_build_object('name', v_t.name, 'entries', v_n, 'returned_cents', v_t.carryover_in_cents));
  return jsonb_build_object('ok', true, 'entries', v_n, 'returned_cents', v_t.carryover_in_cents);
end
$$;

-- ---------------------------------------------------------------------
-- 2. Состав, пары, результаты
-- ---------------------------------------------------------------------
-- время начала матча: пока оно не наступило, прогноз ещё можно застраховать
alter table public.playoff_matches add column if not exists starts_at timestamptz;
alter table public.swiss_matches   add column if not exists starts_at timestamptz;

-- есть ли у этапа внесённые результаты
create or replace function public._stage_has_results(p_stage_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.swiss_results r where r.stage_id = p_stage_id)
      or exists (select 1 from public.swiss_matches m where m.stage_id = p_stage_id and m.winner is not null)
      or exists (select 1 from public.playoff_matches m where m.stage_id = p_stage_id and m.winner is not null)
$$;
create or replace function public._stage_has_picks(p_stage_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.swiss_picks p where p.stage_id = p_stage_id)
      or exists (select 1 from public.playoff_picks p join public.playoff_matches m on m.id = p.match_id where m.stage_id = p_stage_id)
$$;

create or replace function public._guard_settled()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_row        jsonb := to_jsonb(case when tg_op = 'DELETE' then old else new end);
  v_old        jsonb := case when tg_op = 'INSERT' then '{}'::jsonb else to_jsonb(old) end;
  v_stage      uuid  := (v_row ->> 'stage_id')::uuid;
  v_tournament uuid;
  v_settled    timestamptz;
begin
  if tg_table_name = 'bonus_questions' then
    v_tournament := (v_row ->> 'tournament_id')::uuid;
  elsif tg_table_name = 'bonus_options' then
    select q.tournament_id into v_tournament from public.bonus_questions q where q.id = (v_row ->> 'question_id')::uuid;
  else
    select s.tournament_id into v_tournament from public.stages s where s.id = v_stage;
  end if;

  -- турнир, этап или вопрос удаляется целиком: строки уходят вместе с ним.
  -- key share: правка результата и расчёт турнира в один момент ждут друг друга, а не расходятся
  select t.settled_at into v_settled from public.tournaments t where t.id = v_tournament for key share;
  if not found then return case when tg_op = 'DELETE' then old else new end; end if;

  if v_settled is not null then
    raise exception 'TOURNAMENT_SETTLED' using hint = 'Результаты рассчитанного турнира заблокированы';
  end if;

  if tg_op = 'DELETE' then
    if tg_table_name = 'stage_teams' then
      if exists (select 1 from public.swiss_picks p where p.stage_id = v_stage and p.team_id = (v_row ->> 'team_id')::uuid) then
        raise exception 'TEAM_HAS_PICKS' using hint = 'На эту команду уже есть прогнозы пользователей';
      end if;
      if exists (select 1 from public.swiss_matches m where m.stage_id = v_stage and (v_row ->> 'team_id')::uuid in (m.team_a, m.team_b)) then
        raise exception 'TEAM_HAS_MATCHES' using hint = 'У команды есть матчи этого этапа';
      end if;
    elsif tg_table_name = 'bonus_options' then
      if exists (select 1 from public.bonus_answers a where a.option_id = (v_row ->> 'id')::uuid) then
        raise exception 'OPTION_HAS_ANSWERS' using hint = 'Этот вариант уже выбрали игроки: переименуйте его';
      end if;
    elsif tg_table_name = 'bonus_questions' then
      if exists (select 1 from public.bonus_answers a where a.question_id = (v_row ->> 'id')::uuid) then
        raise exception 'QUESTION_HAS_ANSWERS' using hint = 'На вопрос уже ответили игроки: отмените его';
      end if;
    end if;
    return old;
  end if;

  -- итоги вносятся после дедлайна: иначе прогноз можно сделать, зная результат
  if (tg_table_name = 'swiss_results'
      or (tg_table_name in ('swiss_matches', 'playoff_matches') and v_row ->> 'winner' is not null
          and v_row ->> 'winner' is distinct from v_old ->> 'winner'))
     and public.stage_phase(v_stage) = 'open' then
    raise exception 'STAGE_STILL_OPEN' using hint = 'Этап ещё принимает прогнозы: сначала закройте его';
  end if;
  return new;
end
$$;

-- матч швейцарки: обе команды из состава, один матч команды за раунд, счёт по картам не больше возможного
create or replace function public._swiss_match_check()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_variant text;
begin
  select s.variant into v_variant from public.stages s where s.id = new.stage_id;
  if tg_op = 'INSERT' or new.team_a is distinct from old.team_a or new.team_b is distinct from old.team_b or new.round is distinct from old.round then
    if exists (select 1 from (values (new.team_a), (new.team_b)) as x (id)
                where not exists (select 1 from public.stage_teams st where st.stage_id = new.stage_id and st.team_id = x.id)) then
      raise exception 'TEAM_NOT_IN_STAGE';
    end if;
    if exists (select 1 from public.swiss_matches m
                where m.stage_id = new.stage_id and m.id <> new.id
                  and case when v_variant = 'swiss' then m.round = new.round and (new.team_a in (m.team_a, m.team_b) or new.team_b in (m.team_a, m.team_b))
                           else m.pool = new.pool and new.team_a in (m.team_a, m.team_b) and new.team_b in (m.team_a, m.team_b)
                                and m.winner is null and new.winner is null end) then
      raise exception 'TEAM_ALREADY_IN_ROUND' using hint = 'Команда уже играет в этом раунде';
    end if;
  end if;
  -- Bo1 записывают и картами (1:0), и раундами (13:7), поэтому предел только у Bo3 и Bo5
  if new.best_of > 1 and greatest(new.score_a, new.score_b) > (new.best_of + 1) / 2 then
    raise exception 'BAD_SCORE' using hint = 'Счёт по картам больше возможного для этого формата';
  end if;
  return new;
end
$$;
drop trigger if exists swiss_match_check on public.swiss_matches;
create trigger swiss_match_check before insert or update on public.swiss_matches
  for each row execute function public._swiss_match_check();

-- пары первого раунда: пока прогнозов нет — правятся свободно, потом только через admin_set_playoff_pairs
create or replace function public._playoff_pairs_guard()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.round = 1 and (new.team_a is distinct from old.team_a or new.team_b is distinct from old.team_b)
     and coalesce(current_setting('pickem.pairs', true), '') <> 'on' then
    if public._stage_has_picks(new.stage_id) then
      raise exception 'STAGE_HAS_PICKS' using hint = 'Игроки уже сохранили сетку';
    end if;
    if (new.team_a is null or new.team_b is null) and public.stage_phase(new.stage_id) = 'open' then
      raise exception 'STAGE_NOT_READY' using hint = 'Этап открыт: в паре должны быть обе команды';
    end if;
  end if;
  return new;
end
$$;
drop trigger if exists guard_pairs on public.playoff_matches;
create trigger guard_pairs before update of team_a, team_b on public.playoff_matches
  for each row execute function public._playoff_pairs_guard();

-- в паре сменилась команда → счёт и победитель относились к другому матчу
create or replace function public._playoff_sanitize()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if new.team_a = old.team_b and new.team_b = old.team_a then       -- поменялись сторонами: матч тот же, счёт переворачивается
    if new.score_a is not distinct from old.score_a and new.score_b is not distinct from old.score_b then
      new.score_a := old.score_b;
      new.score_b := old.score_a;
    end if;
  elsif (old.team_a is not null and new.team_a is distinct from old.team_a)
     or (old.team_b is not null and new.team_b is distinct from old.team_b) then
    if new.winner is not distinct from old.winner then new.winner := null; end if;
    if new.score_a is not distinct from old.score_a and new.score_b is not distinct from old.score_b then
      new.score_a := null;
      new.score_b := null;
    end if;
  end if;
  if new.winner is not null and new.winner is distinct from new.team_a and new.winner is distinct from new.team_b then
    new.winner := null;
  end if;
  return new;
end
$$;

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
  -- сменился победитель полуфинала → сменился и состав матча за 3-е место
  if old.winner is not null and new.round = (select max(m.round) - 1 from public.playoff_matches m where m.stage_id = new.stage_id) then
    update public.tournaments t set third_score_a = null, third_score_b = null
     where t.id = (select s.tournament_id from public.stages s where s.id = new.stage_id)
       and (t.third_score_a is not null or t.third_score_b is not null);
  end if;
  return new;
end
$$;

-- строка этапа: статус, дедлайн и число слотов
create or replace function public._stage_status_guard()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_opens boolean := new.status = 'open' and new.lock_at > now() and not (old.status = 'open' and old.lock_at > now());
begin
  if exists (select 1 from public.tournaments t where t.id = new.tournament_id and t.settled_at is not null)
     and (to_jsonb(new) - 'name' - 'status' is distinct from to_jsonb(old) - 'name' - 'status'
          or (new.status is distinct from old.status and new.status <> 'settled')) then
    raise exception 'TOURNAMENT_SETTLED' using hint = 'Турнир рассчитан';
  end if;
  if (new.slots_30, new.slots_adv, new.slots_03, new.team_count, new.ord, new.kind, new.variant)
       is distinct from (old.slots_30, old.slots_adv, old.slots_03, old.team_count, old.ord, old.kind, old.variant)
     and public._stage_has_picks(new.id) then
    raise exception 'STAGE_HAS_PICKS' using hint = 'Игроки уже сохранили прогнозы: число слотов не меняется';
  end if;
  if new.status = 'open' and old.status is distinct from 'open' and not public.stage_ready(new.id) then
    raise exception 'STAGE_NOT_READY' using hint = 'Сначала сформируйте состав стейджа';
  end if;
  if v_opens and public._stage_has_results(new.id) then
    raise exception 'STAGE_HAS_RESULTS' using hint = 'У этапа есть результаты: сначала уберите их';
  end if;
  -- закрыли раньше срока → дедлайн наступил сейчас. От него считаются право на приз и доступ к чужим прогнозам
  if new.status in ('locked', 'settled') and old.status is distinct from new.status and new.lock_at > now() then
    new.lock_at := now();
  end if;
  return new;
end
$$;
drop trigger if exists stage_status_guard on public.stages;
create trigger stage_status_guard before update on public.stages
  for each row execute function public._stage_status_guard();

-- состав этапа одним действием: порядок списка — посев.
-- p_expected — состав, который видел админ: если его уже поменяли в другой вкладке, ничего не стираем
drop function if exists public.admin_set_stage_teams(uuid, uuid[]);
create or replace function public.admin_set_stage_teams(p_stage_id uuid, p_team_ids uuid[], p_expected uuid[] default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_s public.stages%rowtype;
  v_n integer := coalesce(array_length(p_team_ids, 1), 0);
begin
  perform public._require_admin();
  select * into v_s from public.stages s where s.id = p_stage_id for update;
  if not found or v_s.kind <> 'swiss' then raise exception 'STAGE_NOT_FOUND'; end if;
  if v_n <> (select count(distinct x) from unnest(p_team_ids) as x) then raise exception 'DUPLICATE_TEAM'; end if;
  if p_expected is not null and p_expected is distinct from array(
       select st.team_id from public.stage_teams st where st.stage_id = p_stage_id
        order by case when (select count(distinct o.seed) = count(*) from public.stage_teams o where o.stage_id = p_stage_id) then st.seed end,   -- посев задан — сверяем и порядок
                 array_position(p_expected, st.team_id)) then
    raise exception 'DATA_CHANGED';
  end if;
  if v_n > v_s.team_count or (v_s.status <> 'draft' and v_n <> v_s.team_count) then
    raise exception 'STAGE_ROSTER_SIZE' using detail = format('нужно %s команд, есть %s', v_s.team_count, v_n);
  end if;
  delete from public.stage_teams st where st.stage_id = p_stage_id and st.team_id <> all (coalesce(p_team_ids, '{}'));
  insert into public.stage_teams (stage_id, team_id, seed)
  select p_stage_id, u.id, u.ord::smallint from unnest(p_team_ids) with ordinality as u (id, ord)
  on conflict (stage_id, team_id) do update set seed = excluded.seed where public.stage_teams.seed is distinct from excluded.seed;
  perform public._audit('stage_teams_set', 'stages', p_stage_id, jsonb_build_object('count', v_n));
  return jsonb_build_object('ok', true, 'count', v_n);
end
$$;

-- пары первого раунда: [{slot, team_a, team_b}]. Если сетку уже сохранили, сначала вернёт число игроков.
-- Команду просто заменили → её прогнозы переходят новой; пары перемешали → выборы, которые стали невозможны, снимаются
create or replace function public.admin_set_playoff_pairs(p_stage_id uuid, p_pairs jsonb, p_confirm boolean default false)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_s       public.stages%rowtype;
  v_old     uuid[];
  v_new     uuid[];
  v_entries integer;
  v_cleared integer := 0;
  v_moved   integer := 0;
  v_step    integer;
  r         record;
begin
  perform public._require_admin();
  select * into v_s from public.stages s where s.id = p_stage_id for update;
  if not found or v_s.kind <> 'playoffs' then raise exception 'STAGE_NOT_FOUND'; end if;
  if exists (select 1 from public.tournaments t where t.id = v_s.tournament_id and t.settled_at is not null) then raise exception 'TOURNAMENT_SETTLED'; end if;
  if p_pairs is null or jsonb_typeof(p_pairs) <> 'array' then raise exception 'BAD_PAYLOAD'; end if;

  with now_pairs as (
    select m.slot, m.team_a, m.team_b, x.p
      from public.playoff_matches m
      left join lateral (select p from jsonb_array_elements(p_pairs) as p where (p ->> 'slot')::integer = m.slot limit 1) x on true
     where m.stage_id = p_stage_id and m.round = 1
  )
  select array_agg(v.was order by n.slot, v.side),
         array_agg(case when n.p is null then v.was else v.want end order by n.slot, v.side)
    into v_old, v_new
    from now_pairs n
   cross join lateral (values (1, n.team_a, (n.p ->> 'team_a')::uuid), (2, n.team_b, (n.p ->> 'team_b')::uuid)) as v (side, was, want);

  if (select count(x) <> count(distinct x) from unnest(v_new) as x) then raise exception 'DUPLICATE_TEAM'; end if;
  if v_new is not distinct from v_old then return jsonb_build_object('ok', true, 'changed', false, 'entries', 0, 'cleared', 0); end if;
  if array_position(v_new, null) is not null and public.stage_phase(p_stage_id) = 'open' then
    raise exception 'STAGE_NOT_READY' using hint = 'Этап открыт: в каждой паре должны быть обе команды';
  end if;
  select count(distinct pp.entry_id) into v_entries
    from public.playoff_picks pp join public.playoff_matches m on m.id = pp.match_id where m.stage_id = p_stage_id;
  if v_entries > 0 and not coalesce(p_confirm, false) then
    return jsonb_build_object('ok', false, 'needs_confirm', true, 'entries', v_entries);
  end if;

  perform set_config('pickem.pairs', 'on', true);
  update public.playoff_matches m set team_a = v_new[2 * m.slot - 1], team_b = v_new[2 * m.slot]
   where m.stage_id = p_stage_id and m.round = 1
     and (m.team_a, m.team_b) is distinct from (v_new[2 * m.slot - 1], v_new[2 * m.slot]);
  perform set_config('pickem.pairs', 'off', true);

  if v_entries > 0 then
    perform set_config('pickem.insurance', 'on', true);       -- служебная правка прогнозов, а не действие игрока
    for r in select v_old[i] as was, v_new[i] as becomes from generate_subscripts(v_old, 1) as i
              where v_old[i] is not null and v_new[i] is not null and v_old[i] <> all (array_remove(v_new, null)) and v_new[i] <> all (array_remove(v_old, null))
    loop
      update public.playoff_picks pp set team_id = r.becomes
        from public.playoff_matches m where m.id = pp.match_id and m.stage_id = p_stage_id and pp.team_id = r.was;
      get diagnostics v_step = row_count;
      v_moved := v_moved + v_step;
    end loop;
    perform set_config('pickem.insurance', 'off', true);
    for r in select distinct m.round from public.playoff_matches m where m.stage_id = p_stage_id order by m.round loop
      delete from public.playoff_picks pp using public.playoff_matches m
       where m.id = pp.match_id and m.stage_id = p_stage_id and m.round = r.round
         and not case when m.round = 1 then coalesce(pp.team_id in (m.team_a, m.team_b), false)
                      -- после дедлайна снимается только невозможное: застрахованный выбор мог законно разойтись со следующим раундом
                      when public.stage_phase(p_stage_id) <> 'open' then exists (select 1 from public.playoff_matches m1
                                    where m1.stage_id = p_stage_id and m1.round = 1 and (m1.slot - 1) >> (m.round - 1) = m.slot - 1
                                      and pp.team_id in (m1.team_a, m1.team_b))
                      else exists (select 1 from public.playoff_picks p2 join public.playoff_matches m2 on m2.id = p2.match_id
                                    where p2.entry_id = pp.entry_id and m2.stage_id = p_stage_id and m2.round = m.round - 1
                                      and (m2.slot + 1) / 2 = m.slot and p2.team_id = pp.team_id) end;
      get diagnostics v_step = row_count;
      v_cleared := v_cleared + v_step;
    end loop;
  end if;
  perform public._audit('playoff_pairs_set', 'stages', p_stage_id,
                        jsonb_build_object('from', to_jsonb(v_old), 'to', to_jsonb(v_new), 'entries', v_entries, 'moved', v_moved, 'cleared', v_cleared));
  return jsonb_build_object('ok', true, 'changed', true, 'entries', v_entries, 'moved', v_moved, 'cleared', v_cleared);
end
$$;

-- замена команды: место в посеве, матчи и прогнозы переходят новой команде
create or replace function public.admin_replace_stage_team(p_stage_id uuid, p_old uuid, p_new uuid, p_confirm boolean default false)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_s       public.stages%rowtype;
  v_entries integer;
  v_pairs   jsonb;
begin
  perform public._require_admin();
  select * into v_s from public.stages s where s.id = p_stage_id for update;
  if not found then raise exception 'STAGE_NOT_FOUND'; end if;
  if exists (select 1 from public.tournaments t where t.id = v_s.tournament_id and t.settled_at is not null) then raise exception 'TOURNAMENT_SETTLED'; end if;
  if p_new is null or p_old is null or p_new = p_old then raise exception 'BAD_PAYLOAD'; end if;
  if not exists (select 1 from public.teams t where t.id = p_new) then raise exception 'TEAM_NOT_FOUND'; end if;
  if p_old <> all (public.stage_eligible_team_ids(p_stage_id)) then raise exception 'TEAM_NOT_IN_STAGE'; end if;
  if p_new = any (public.stage_eligible_team_ids(p_stage_id)) then raise exception 'DUPLICATE_TEAM'; end if;

  if v_s.kind = 'playoffs' then
    select jsonb_agg(jsonb_build_object('slot', m.slot, 'team_a', case when m.team_a = p_old then p_new else m.team_a end,
                                        'team_b', case when m.team_b = p_old then p_new else m.team_b end)) into v_pairs
      from public.playoff_matches m where m.stage_id = p_stage_id and m.round = 1;
    return public.admin_set_playoff_pairs(p_stage_id, v_pairs, p_confirm);
  end if;

  select count(distinct sp.entry_id) into v_entries from public.swiss_picks sp where sp.stage_id = p_stage_id and sp.team_id = p_old;
  if v_entries > 0 and not coalesce(p_confirm, false) then
    return jsonb_build_object('ok', false, 'needs_confirm', true, 'entries', v_entries);
  end if;
  insert into public.stage_teams (stage_id, team_id, seed)
  select st.stage_id, p_new, st.seed from public.stage_teams st where st.stage_id = p_stage_id and st.team_id = p_old;
  update public.swiss_matches m
     set team_a = case when m.team_a = p_old then p_new else m.team_a end,
         team_b = case when m.team_b = p_old then p_new else m.team_b end,
         winner = case when m.winner = p_old then p_new else m.winner end
   where m.stage_id = p_stage_id and p_old in (m.team_a, m.team_b);
  update public.swiss_results sr set team_id = p_new where sr.stage_id = p_stage_id and sr.team_id = p_old;
  perform set_config('pickem.insurance', 'on', true);
  update public.swiss_picks sp set team_id = p_new where sp.stage_id = p_stage_id and sp.team_id = p_old;
  perform set_config('pickem.insurance', 'off', true);
  delete from public.stage_teams st where st.stage_id = p_stage_id and st.team_id = p_old;
  perform public._audit('stage_team_replaced', 'stages', p_stage_id, jsonb_build_object('from', p_old, 'to', p_new, 'entries', v_entries));
  return jsonb_build_object('ok', true, 'changed', true, 'entries', v_entries, 'moved', v_entries, 'cleared', 0);
end
$$;

-- убрать внесённые результаты этапа (например, чтобы открыть его заново)
create or replace function public.admin_clear_stage_results(p_stage_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_s public.stages%rowtype;
begin
  perform public._require_admin();
  select * into v_s from public.stages s where s.id = p_stage_id for update;
  if not found then raise exception 'STAGE_NOT_FOUND'; end if;
  delete from public.swiss_results r where r.stage_id = p_stage_id;
  update public.swiss_matches m set winner = null, score_a = null, score_b = null, rounds_a = null, rounds_b = null
   where m.stage_id = p_stage_id and (m.winner is not null or m.score_a is not null or m.score_b is not null);
  update public.playoff_matches m set winner = null, score_a = null, score_b = null
   where m.stage_id = p_stage_id and (m.winner is not null or m.score_a is not null or m.score_b is not null);
  if v_s.status = 'settled' then update public.stages s set status = 'locked' where s.id = p_stage_id; end if;
  perform public._audit('stage_results_cleared', 'stages', p_stage_id);
  return jsonb_build_object('ok', true);
end
$$;

-- ---------------------------------------------------------------------
-- 3. Итоги швейцарки и посев следующего этапа
-- ---------------------------------------------------------------------
-- корзина команды по её матчам (3 победы — проход, 3 поражения — вылет)
create or replace function public._swiss_records(p_stage_id uuid)
returns table (team_id uuid, w integer, l integer, bucket public.swiss_bucket)
language sql stable security definer set search_path = ''
as $$
  select st.team_id, coalesce(g.w, 0), coalesce(g.l, 0),
         (case when g.w >= 3 and g.l = 0 then '3-0' when g.w >= 3 then 'advance'
               when g.l >= 3 and g.w = 0 then '0-3' when g.l >= 3 then 'eliminated' end)::public.swiss_bucket
    from public.stage_teams st
    left join (
      select x.team_id, (count(*) filter (where m.winner = x.team_id))::integer as w, (count(*) filter (where m.winner <> x.team_id))::integer as l
        from public.swiss_matches m cross join lateral (values (m.team_a), (m.team_b)) as x (team_id)
       where m.stage_id = p_stage_id and m.winner is not null
       group by x.team_id) g on g.team_id = st.team_id
   where st.stage_id = p_stage_id
$$;

-- расхождение «корзина ≠ матчи»: название первой такой команды
create or replace function public._swiss_mismatch(p_stage_id uuid)
returns text language sql stable security definer set search_path = ''
as $$
  select tm.name from public._swiss_records(p_stage_id) r
    join public.stages s on s.id = p_stage_id and s.kind = 'swiss' and s.variant = 'swiss'
    join public.swiss_results sr on sr.stage_id = p_stage_id and sr.team_id = r.team_id
    join public.teams tm on tm.id = r.team_id
   where r.bucket is not null and r.bucket <> sr.bucket
   order by tm.name limit 1
$$;

create or replace function public.admin_derive_swiss_results(p_stage_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_stage   public.stages%rowtype;
  v_res     jsonb;
  v_derived integer;
  v_changed integer;
  v_bad     text;
begin
  perform public._require_admin();
  select * into v_stage from public.stages s where s.id = p_stage_id;
  if not found or v_stage.kind <> 'swiss' then raise exception 'STAGE_NOT_FOUND'; end if;
  if v_stage.variant <> 'swiss' then raise exception 'DERIVE_SWISS_ONLY'; end if;

  select tm.name into v_bad from public._swiss_records(p_stage_id) r join public.teams tm on tm.id = r.team_id
   where r.w > 3 or r.l > 3 or (r.w = 3 and r.l = 3) order by tm.name limit 1;
  if v_bad is not null then
    raise exception 'SWISS_RECORD_IMPOSSIBLE' using detail = v_bad, hint = 'После 3 побед или 3 поражений команда больше не играет';
  end if;

  -- команды, чья судьба по матчам ещё не решена, сохраняют внесённую вручную корзину
  select jsonb_agg(jsonb_build_object('team_id', r.team_id, 'bucket', coalesce(r.bucket, sr.bucket))),
         count(r.bucket), count(*) filter (where r.bucket is not null and sr.bucket is not null and r.bucket <> sr.bucket)
    into v_res, v_derived, v_changed
    from public._swiss_records(p_stage_id) r
    left join public.swiss_results sr on sr.stage_id = p_stage_id and sr.team_id = r.team_id
   where coalesce(r.bucket, sr.bucket) is not null;

  return public.admin_set_swiss_results(p_stage_id, coalesce(v_res, '[]'::jsonb)) || jsonb_build_object('derived', v_derived, 'changed', v_changed);
end
$$;

-- p_expected — итоги, которые видел админ: внесённое тем временем с другого устройства не стирается
drop function if exists public.admin_set_swiss_results(uuid, jsonb);
create or replace function public.admin_set_swiss_results(p_stage_id uuid, p_results jsonb, p_expected jsonb default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_stage public.stages%rowtype;
  v_c30 integer; v_cadv integer; v_c03 integer; v_cel integer; v_total integer; v_distinct integer;
begin
  perform public._require_admin();
  select * into v_stage from public.stages s where s.id = p_stage_id for update;
  if not found or v_stage.kind <> 'swiss' then raise exception 'STAGE_NOT_FOUND'; end if;
  if p_results is null or jsonb_typeof(p_results) <> 'array' or jsonb_typeof(p_expected) <> 'array' then raise exception 'BAD_PAYLOAD'; end if;
  if p_expected is not null
     and coalesce((select jsonb_object_agg(sr.team_id, sr.bucket) from public.swiss_results sr where sr.stage_id = p_stage_id), '{}'::jsonb)
         <> coalesce((select jsonb_object_agg(x ->> 'team_id', x ->> 'bucket') from jsonb_array_elements(p_expected) x where x ->> 'team_id' is not null), '{}'::jsonb) then
    raise exception 'DATA_CHANGED';
  end if;

  select count(*), count(distinct x ->> 'team_id'),
         count(*) filter (where x ->> 'bucket' = '3-0'),
         count(*) filter (where x ->> 'bucket' = 'advance'),
         count(*) filter (where x ->> 'bucket' = '0-3'),
         count(*) filter (where x ->> 'bucket' = 'eliminated')
    into v_total, v_distinct, v_c30, v_cadv, v_c03, v_cel
    from jsonb_array_elements(p_results) as x;

  if v_total <> v_distinct then raise exception 'DUPLICATE_TEAM'; end if;
  if v_c30 + v_cadv + v_c03 + v_cel <> v_total then raise exception 'INVALID_BUCKET'; end if;
  if exists (select 1 from jsonb_array_elements(p_results) as x
              where not exists (select 1 from public.stage_teams st where st.stage_id = p_stage_id and st.team_id = (x ->> 'team_id')::uuid)) then
    raise exception 'TEAM_NOT_IN_STAGE';
  end if;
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

-- Прошедшие команды по порядку мест.
-- Швейцарка: 3-0 выше 3-1 и 3-2, затем сложность соперников (их победы минус поражения), затем посев этапа.
-- Группы: место в своей группе — победы, поражения, разница карт, посев.
create or replace function public._stage_advanced(p_stage_id uuid)
returns table (team_id uuid, place integer, grp text, grp_place integer)
language sql stable security definer set search_path = ''
as $$
  with games as (
    select x.team, x.opp, m.winner = x.team as won, m.pool, coalesce(x.d, 0) as diff
      from public.swiss_matches m
     cross join lateral (values (m.team_a, m.team_b, m.score_a - m.score_b), (m.team_b, m.team_a, m.score_b - m.score_a)) as x (team, opp, d)
     where m.stage_id = p_stage_id and m.winner is not null
  ), rec as (
    select g.team, count(*) filter (where g.won) as w, count(*) filter (where not g.won) as l, sum(g.diff) as diff,
           case when count(distinct g.pool) = 1 then min(g.pool) end as grp
      from games g group by g.team
  ), hard as (
    select g.team, sum(o.w - o.l) as score from games g join rec o on o.team = g.opp group by g.team
  ), t as (
    select st.team_id, st.seed, sr.bucket, s.variant, coalesce(r.w, 0) as w, coalesce(r.l, 0) as l, coalesce(r.diff, 0) as diff,
           coalesce(h.score, 0) as score, r.grp,
           -- счёт сравнивается, только если матчи внесены у всех прошедших: иначе неполные данные перепутают порядок
           bool_and(coalesce(r.w, 0) >= 3) over () as full_data
      from public.stage_teams st
      join public.stages s on s.id = st.stage_id
      join public.swiss_results sr on sr.stage_id = st.stage_id and sr.team_id = st.team_id and sr.bucket in ('3-0', 'advance')
      left join rec r on r.team = st.team_id
      left join hard h on h.team = st.team_id
     where st.stage_id = p_stage_id
  )
  select t.team_id,
         (row_number() over (order by (t.bucket = '3-0') desc, case when t.full_data then t.l end, case when t.full_data then t.score end desc,
                                      t.seed nulls last, t.team_id))::integer,
         case when t.variant = 'groups' then t.grp end,
         case when t.variant = 'groups' and t.grp is not null then
           (row_number() over (partition by t.variant, t.grp order by t.w desc, t.l, t.diff desc, t.seed nulls last, t.team_id))::integer end
    from t
$$;

-- Команды по местам сетки: [slot1.a, slot1.b, slot2.a, …]. null — группы неизвестны, пары расставляет админ.
create or replace function public._bracket_order(p_stage_id uuid)
returns uuid[] language plpgsql stable security definer set search_path = ''
as $$
declare
  v_ids    uuid[];
  v_groups text[];
  v_per    integer;
  v_map    text[];
  v_slots  integer[];
  v_out    uuid[] := '{}';
  v_n      integer;
  k        integer;
  x        text;
begin
  select array_agg(a.team_id order by a.place) into v_ids from public._stage_advanced(p_stage_id) a;
  v_n := coalesce(array_length(v_ids, 1), 0);

  if (select s.variant from public.stages s where s.id = p_stage_id) = 'groups' then
    select array_agg(distinct a.grp order by a.grp) filter (where a.grp is not null) into v_groups from public._stage_advanced(p_stage_id) a;
    v_per := v_n / nullif(array_length(v_groups, 1), 0);
    if v_per is null or exists (select 1 from public._stage_advanced(p_stage_id) a where a.grp is null)
       or exists (select 1 from public._stage_advanced(p_stage_id) a group by a.grp having count(*) <> v_per) then
      return null;
    end if;
    -- 11 — группа 1, место 1. Команды одной группы стоят в разных половинах сетки
    v_map := case array_length(v_groups, 1) || 'x' || v_per
      when '2x2' then array['11','22', '21','12']
      when '2x4' then array['11','24', '22','13', '21','14', '12','23']
      when '4x2' then array['11','22', '31','42', '21','12', '41','32']
      when '4x4' then array['11','24', '42','33', '31','44', '22','13', '21','14', '32','43', '41','34', '12','23']
      when '8x2' then array['11','22', '31','42', '51','62', '71','82', '21','12', '41','32', '61','52', '81','72'] end;
    if v_map is null then return null; end if;
    foreach x in array v_map loop
      v_out := v_out || (select a.team_id from public._stage_advanced(p_stage_id) a
                          where a.grp = v_groups[left(x, 1)::integer] and a.grp_place = right(x, 1)::integer);
    end loop;
    return v_out;
  end if;

  -- 1-й и 2-й номера могут встретиться только в финале: 1–8, 4–5 | 2–7, 3–6
  v_slots := case v_n when 4 then array[1, 2] when 8 then array[1, 4, 2, 3] when 16 then array[1, 8, 4, 5, 2, 7, 3, 6] end;
  if v_slots is null then return v_ids; end if;
  foreach k in array v_slots loop
    v_out := v_out || v_ids[k] || v_ids[v_n + 1 - k];
  end loop;
  return v_out;
end
$$;

create or replace function public.advance_tournament_stage(p_stage_id uuid, p_invited uuid[] default '{}', p_next_lock_at timestamptz default null, p_open_next boolean default true)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_s       public.stages%rowtype;
  v_next    public.stages%rowtype;
  v_t       public.tournaments%rowtype;
  v_invited uuid[] := coalesce(p_invited, '{}');
  v_adv     uuid[];
  v_ids     uuid[];
  v_n       integer;
  v_pairs   integer;
  v_open    boolean := coalesce(p_open_next, true);
  v_manual  boolean := false;
  v_bad     text;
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
  v_bad := public._swiss_mismatch(p_stage_id);
  if v_bad is not null then raise exception 'SWISS_RESULTS_MISMATCH' using detail = v_bad; end if;
  -- часть матчей внесена, но не все: посев по таким данным был бы неверным. Признак пропуска — у команды нет трёх побед
  -- или поражений либо матчей меньше, чем номер её последнего раунда. Без матчей вовсе посев идёт по номерам команд
  if v_s.kind = 'swiss' and v_s.variant = 'swiss'
     and exists (select 1 from public.swiss_matches m where m.stage_id = p_stage_id and m.winner is not null) then
    select tm.name into v_bad
      from public._swiss_records(p_stage_id) r join public.teams tm on tm.id = r.team_id
     where r.bucket is null
        or r.w + r.l <> (select max(m.round) from public.swiss_matches m
                          where m.stage_id = p_stage_id and m.winner is not null and r.team_id in (m.team_a, m.team_b))
     order by tm.name limit 1;
    if v_bad is not null then raise exception 'SWISS_MATCHES_INCOMPLETE' using detail = v_bad; end if;
  end if;

  -- текущий стейдж → FINISHED
  update public.stages s set status = 'settled' where s.id = p_stage_id;

  select * into v_next from public.stages s
   where s.tournament_id = v_s.tournament_id and s.ord > v_s.ord order by s.ord limit 1 for update;
  if not found then
    perform public._audit('stage_advance', 'stages', p_stage_id, jsonb_build_object('last', true));
    return jsonb_build_object('ok', true, 'finished', p_stage_id, 'next', null);
  end if;
  if v_s.kind <> 'swiss' then raise exception 'ADVANCE_FROM_PLAYOFFS'; end if;

  select coalesce(array_agg(a.team_id order by a.place), '{}') into v_adv from public._stage_advanced(p_stage_id) a;

  if exists (select 1 from unnest(v_invited) x where x = any (v_adv)) then
    raise exception 'INVITED_ALREADY_ADVANCED';
  end if;
  if (select count(*) from unnest(v_invited)) <> (select count(distinct x) from unnest(v_invited) x) then
    raise exception 'DUPLICATE_TEAM';
  end if;
  if exists (select 1 from unnest(v_invited) x where not exists (select 1 from public.teams tm where tm.id = x)) then
    raise exception 'TEAM_NOT_FOUND';
  end if;
  v_n := coalesce(array_length(v_adv, 1), 0) + coalesce(array_length(v_invited, 1), 0);
  if public._stage_has_picks(v_next.id) then raise exception 'NEXT_STAGE_HAS_PICKS'; end if;
  if public._stage_has_results(v_next.id) then raise exception 'NEXT_STAGE_HAS_RESULTS'; end if;

  if v_next.kind = 'swiss' then
    if v_n <> v_next.team_count then
      raise exception 'NEXT_STAGE_SIZE' using detail = format('нужно %s команд, есть %s (прошли %s + приглашены %s)',
                                                                 v_next.team_count, v_n, coalesce(array_length(v_adv, 1), 0),
                                                                 coalesce(array_length(v_invited, 1), 0));
    end if;
    -- приглашённые сеются выше прошедших: на мейджоре номера 1–8 — команды, которые начинают с этого этапа
    v_ids := v_invited || v_adv;
    delete from public.swiss_matches m where m.stage_id = v_next.id;
    delete from public.stage_teams st where st.stage_id = v_next.id;
    insert into public.stage_teams (stage_id, team_id, seed)
    select v_next.id, u.tid, u.ord::smallint from unnest(v_ids) with ordinality u(tid, ord);
  else
    select count(*) into v_pairs from public.playoff_matches m where m.stage_id = v_next.id and m.round = 1;
    if v_n <> v_pairs * 2 then
      raise exception 'NEXT_STAGE_SIZE' using detail = format('нужно %s команд, есть %s', v_pairs * 2, v_n);
    end if;
    v_ids := case when v_invited = '{}' then public._bracket_order(p_stage_id) end;
    -- кто с кем играет, по данным не понять (группы не внесены или есть приглашённые): пары расставляет админ
    if v_ids is null then
      v_manual := true;
      v_open := false;
      -- пары уже расставлены вручную из этих же команд (повторный вызов) → остаются
      select array_agg(x.t order by m.slot, x.side) into v_ids
        from public.playoff_matches m cross join lateral (values (1, m.team_a), (2, m.team_b)) as x (side, t)
       where m.stage_id = v_next.id and m.round = 1;
      if exists (select 1 from unnest(v_adv || v_invited) as a (t) where a.t <> all (array_remove(v_ids, null))) then
        v_ids := array_fill(null::uuid, array[v_n]);
      end if;
    end if;
    update public.playoff_matches m
       set team_a = v_ids[2 * m.slot - 1], team_b = v_ids[2 * m.slot], winner = null, score_a = null, score_b = null
     where m.stage_id = v_next.id and m.round = 1;
  end if;

  if p_next_lock_at is not null then
    update public.stages s set lock_at = p_next_lock_at where s.id = v_next.id;
    v_next.lock_at := p_next_lock_at;
  end if;
  if v_open then
    if v_next.lock_at <= now() then raise exception 'LOCK_IN_PAST' using hint = 'Укажите дедлайн следующего стейджа в будущем'; end if;
    update public.stages s set status = 'open' where s.id = v_next.id;
  end if;
  if v_t.status = 'upcoming' then
    update public.tournaments t set status = 'live' where t.id = v_t.id;
  end if;

  perform public._audit('stage_advance', 'stages', p_stage_id,
    jsonb_build_object('next', v_next.id, 'advanced', v_adv, 'invited', v_invited, 'open', v_open, 'manual_pairs', v_manual));
  return jsonb_build_object('ok', true, 'finished', p_stage_id, 'next', v_next.id, 'pairs_needed', v_manual,
                            'advanced', coalesce(array_length(v_adv, 1), 0), 'invited', coalesce(array_length(v_invited, 1), 0),
                            'phase', public.stage_phase(v_next.id));
end
$$;

-- этапы нового турнира. Из швейцарки до 3 побед проходит ровно половина, поэтому состав зависит от плей-офф:
-- 4 команды ← 8 (1/3/1), 8 ← 16 (2/6/2), 16 ← 32 (4/12/4)
create or replace function public._tournament_bootstrap()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_ord    smallint := 0;
  v_stage  uuid;
  v_rounds integer := case new.playoff_size when 4 then 2 when 8 then 3 else 4 end;
  v_eighth integer := new.playoff_size / 4;
  r        integer;
  k        integer;
begin
  if new.format::text = 'major' then
    insert into public.stages (tournament_id, ord, kind, variant, name, lock_at) values
      (new.id, 1, 'swiss', 'swiss', 'Stage 1', new.starts_at),
      (new.id, 2, 'swiss', 'swiss', 'Stage 2', new.starts_at + interval '3 days'),
      (new.id, 3, 'swiss', 'swiss', 'Stage 3', new.starts_at + interval '6 days');
    v_ord := 3;
  elsif new.format::text = 'swiss_playoffs' then
    insert into public.stages (tournament_id, ord, kind, variant, name, lock_at, team_count, slots_30, slots_adv, slots_03)
    values (new.id, 1, 'swiss', 'swiss', 'Swiss Stage', new.starts_at, new.playoff_size * 2, v_eighth, new.playoff_size - v_eighth, v_eighth);
    v_ord := 1;
  elsif new.format::text = 'groups_playoffs' then
    insert into public.stages (tournament_id, ord, kind, variant, name, lock_at, team_count, slots_30, slots_adv, slots_03)
    values (new.id, 1, 'swiss', 'groups', 'Group Stage', new.starts_at, greatest(16, new.playoff_size * 2), 0, new.playoff_size, 0);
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

-- этап закрылся → турнир уже идёт
create or replace function public.lock_due_stages()
returns integer language plpgsql security definer set search_path = ''
as $$
declare v_n integer;
begin
  update public.stages s set status = 'locked' where s.status = 'open' and now() >= s.lock_at;
  get diagnostics v_n = row_count;
  update public.tournaments t set status = 'live'
   where t.status = 'upcoming' and exists (select 1 from public.stages s where s.tournament_id = t.id and s.status in ('locked', 'settled'));
  return v_n;
end
$$;

-- ---------------------------------------------------------------------
-- 4. Бонусные вопросы и страховка
-- ---------------------------------------------------------------------
-- ответ внесён → вопрос закрыт: отвечать, зная результат, нельзя
create or replace function public._bonus_validate()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.correct_option_id is not null then
    if not exists (select 1 from public.bonus_options o where o.id = new.correct_option_id and o.question_id = new.id) then
      raise exception 'OPTION_NOT_IN_QUESTION';
    end if;
    new.lock_at := least(new.lock_at, now());
  end if;
  return new;
end
$$;
drop trigger if exists bonus_validate on public.bonus_questions;
create trigger bonus_validate before insert or update on public.bonus_questions
  for each row execute function public._bonus_validate();
-- ответы, внесённые раньше срока до этой миграции
update public.bonus_questions q set lock_at = now()
 where q.correct_option_id is not null and q.lock_at > now()
   and exists (select 1 from public.tournaments t where t.id = q.tournament_id and t.settled_at is null);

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
  if v_st.variant = 'groups' and v_st.kind = 'swiss' then raise exception 'INSURANCE_NOT_FOR_GROUPS'; end if;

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

-- время матча: идёт или начался — поздно; не указано — страховка закрыта, пока админ его не внесёт
create or replace function public._insurance_time(p_starts_at timestamptz)
returns void language plpgsql stable set search_path = ''
as $$
begin
  if p_starts_at is null then raise exception 'INSURANCE_NO_TIME'; end if;
  if p_starts_at <= now() then raise exception 'INSURANCE_MATCH_STARTED'; end if;
end
$$;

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
       or exists (select 1 from public._swiss_records(p_stage) r where r.team_id = v_team and r.bucket is not null) then
      raise exception 'INSURANCE_TEAM_DECIDED';
    end if;
  end loop;
  -- у обеих команд впереди матч, который ещё не начался
  foreach v_team in array array[p_team_a, p_team_b] loop
    perform public._insurance_time((select min(coalesce(m.starts_at, '-infinity'::timestamptz)) from public.swiss_matches m
                                     where m.stage_id = p_stage and m.winner is null and m.starts_at is not null and v_team in (m.team_a, m.team_b)));
    if exists (select 1 from public.swiss_matches m where m.stage_id = p_stage and m.winner is null and m.starts_at is null and v_team in (m.team_a, m.team_b)) then
      raise exception 'INSURANCE_NO_TIME';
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
  if v_m.team_a is null or v_m.team_b is null or p_team is null or p_team not in (v_m.team_a, v_m.team_b) then raise exception 'INSURANCE_BAD_PICK'; end if;

  select pp.team_id into v_old from public.playoff_picks pp
   where pp.entry_id = (v_g ->> 'entry_id')::uuid and pp.match_id = p_match;
  if v_old is null or v_old = p_team then raise exception 'INSURANCE_BAD_PICK'; end if;
  perform public._insurance_time(v_m.starts_at);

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
-- 5. Банк и расчёт турнира
-- ---------------------------------------------------------------------
-- правила турнира и очки сезона не меняются с момента, когда закрылся первый этап: люди уже сделали прогноз на этих условиях.
-- Действует на запросы из админки; ошибка видна сразу
create or replace function public._guard_rules()
returns trigger language plpgsql set search_path = ''
as $$
declare
  v_rules text[];
begin
  if current_user::text <> 'authenticated' then return new; end if;

  if tg_table_name = 'tournaments' then
    if tg_op = 'INSERT' then
      if exists (select 1 from public.seasons s where s.id = new.season_id and s.status = 'settled') then raise exception 'SEASON_ALREADY_SETTLED'; end if;
      if new.format = 'major' and new.playoff_size = 4 then
        raise exception 'MAJOR_PLAYOFF_SIZE' using hint = 'Из третьего этапа мейджора выходят 8 команд';
      end if;
      return new;
    end if;
    if old.settled_at is not null then return new; end if;      -- поля рассчитанного турнира сохраняет _guard_server_fields (0023)
    if new.format is distinct from old.format or new.playoff_size is distinct from old.playoff_size then
      raise exception 'FORMAT_FIXED' using hint = 'Формат задаётся при создании турнира';
    end if;
    if new.season_id is distinct from old.season_id
       and exists (select 1 from public.seasons s where s.id = new.season_id and s.status = 'settled') then
      raise exception 'SEASON_ALREADY_SETTLED';
    end if;
    v_rules := array['season_id', 'is_vip', 'vip_entry_contribution_cents', 'rtp_bps', 'tier_pcts', 'five_error_bonus_points', 'carryover_enabled'];
    if exists (select 1 from unnest(v_rules) as k
                where to_jsonb(new) -> k is distinct from to_jsonb(old) -> k
                  -- забытый или уже рассчитанный сезон можно заменить и после дедлайна: иначе турнир не рассчитать
                  and not (k = 'season_id' and new.season_id is not null
                           and (old.season_id is null or exists (select 1 from public.seasons s where s.id = old.season_id and s.status = 'settled'))))
       and exists (select 1 from public.stages s where s.tournament_id = new.id and (s.status in ('locked', 'settled') or (s.status = 'open' and s.lock_at <= now()))) then
      raise exception 'RULES_LOCKED' using hint = 'Первый этап закрыт: призовые правила турнира больше не меняются';
    end if;
    return new;
  end if;

  -- сезоны
  if new.status = 'active' and (tg_op = 'INSERT' or old.status is distinct from 'active')
     and exists (select 1 from public.seasons s where s.status = 'active' and s.id <> new.id) then
    raise exception 'SEASON_ALREADY_ACTIVE' using hint = 'Сначала завершите текущий сезон';
  end if;
  if tg_op = 'INSERT' or old.status = 'settled' then return new; end if;
  v_rules := array['pts_swiss_30', 'pts_swiss_advance', 'pts_swiss_03', 'pts_playoff_qf', 'pts_playoff_sf', 'pts_playoff_final',
                   'stage_multipliers', 'bonus_multiplier', 'vip_multiplier'];
  if exists (select 1 from unnest(v_rules) as k where to_jsonb(new) -> k is distinct from to_jsonb(old) -> k)
     and exists (select 1 from public.tournaments t join public.stages s on s.tournament_id = t.id
                  where t.season_id = new.id and t.status <> 'draft'
                    and (s.status in ('locked', 'settled') or (s.status = 'open' and s.lock_at <= now()))) then
    raise exception 'RULES_LOCKED' using hint = 'В сезоне уже есть закрытый этап: очки больше не меняются';
  end if;
  return new;
end
$$;
drop trigger if exists guard_rules on public.tournaments;
create trigger guard_rules before insert or update on public.tournaments
  for each row execute function public._guard_rules();
drop trigger if exists guard_rules on public.seasons;
create trigger guard_rules before insert or update on public.seasons
  for each row execute function public._guard_rules();

do $$
declare v_name text;
begin
  select s.name into v_name from public.seasons s where not (0 <= all (s.stage_multipliers) and 10 >= all (s.stage_multipliers)) limit 1;
  if found then raise exception 'Сезон «%»: множитель этапа вне 0–10. Исправьте его в админке и запустите миграцию снова', v_name; end if;
end
$$;
alter table public.seasons drop constraint if exists seasons_stage_multipliers_range;
alter table public.seasons add constraint seasons_stage_multipliers_range
  check (0 <= all (stage_multipliers) and 10 >= all (stage_multipliers));

-- ошибки каждого участника. picks — сколько слотов он заполнил
drop function if exists public._entry_errors(uuid);
create or replace function public._entry_errors(p_tournament_id uuid)
returns table (entry_id uuid, user_id uuid, is_club boolean, shield_tier public.tenure_tier, correct integer, total integer,
               raw_errors integer, shield boolean, effective_errors integer, picks integer)
language sql stable security definer set search_path = ''
as $$
  with t as materialized (
    select (select s.lock_at from public.stages s where s.tournament_id = p_tournament_id order by s.ord limit 1) as first_lock,   -- у следующих этапов до открытия дата черновая
           ((select coalesce(sum(s.slots_30 + s.slots_adv + s.slots_03), 0) from public.stages s
              where s.tournament_id = p_tournament_id and s.kind = 'swiss')
          + (select count(*) from public.playoff_matches m join public.stages s on s.id = m.stage_id
              where s.tournament_id = p_tournament_id))::integer as total
  ), hits as materialized (
    select x.entry_id, count(*)::integer as picks, (count(*) filter (where x.hit))::integer as correct
      from (
        select sp.entry_id, sr.bucket is not distinct from sp.bucket as hit
          from public.swiss_picks sp
          join public.stages st on st.id = sp.stage_id and st.tournament_id = p_tournament_id
          left join public.swiss_results sr on sr.stage_id = sp.stage_id and sr.team_id = sp.team_id
        union all
        select pp.entry_id, m.winner is not distinct from pp.team_id
          from public.playoff_picks pp
          join public.playoff_matches m on m.id = pp.match_id
          join public.stages st on st.id = m.stage_id and st.tournament_id = p_tournament_id
      ) x group by x.entry_id
  ), base as materialized (
    select e.id as entry_id, e.user_id, h.picks is not null and public.has_club_access(e.user_id, t.first_lock) as is_club,
           coalesce(e.locked_tier, public.effective_tier(e.user_id)) as shield_tier,
           coalesce(h.correct, 0) as correct, coalesce(h.picks, 0) as picks, t.total
      from public.pickem_entries e cross join t
      left join hits h on h.entry_id = e.id
     where e.tournament_id = p_tournament_id
  ), marked as (
    select b.*, b.is_club and b.total - b.correct >= 1 and coalesce(tt.shields_per_season, 0) > 0 as shield
      from base b left join public.tenure_tiers tt on tt.tier = b.shield_tier
  )
  select m.entry_id, m.user_id, m.is_club, m.shield_tier, m.correct, m.total, m.total - m.correct,
         m.shield, m.total - m.correct - (case when m.shield then 1 else 0 end), m.picks
    from marked m
$$;

-- что мешает рассчитать турнир: [{code, detail}]
create or replace function public._settlement_blockers(p_tournament_id uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('code', b.code, 'detail', b.detail) order by b.n, b.detail), '[]'::jsonb)
    from (
      select 1 as n, 'SEASON_REQUIRED' as code, null::text as detail
        from public.tournaments t where t.id = p_tournament_id and t.season_id is null
      union all
      select 2, 'SEASON_ALREADY_SETTLED', s.name
        from public.tournaments t join public.seasons s on s.id = t.season_id and s.status = 'settled' where t.id = p_tournament_id
      union all
      select 3, 'STAGES_NOT_LOCKED', min(s.name) from public.stages s where s.tournament_id = p_tournament_id and now() < s.lock_at having count(*) > 0
      union all
      select 3, 'STAGE_NOT_OPENED', s.name from public.stages s where s.tournament_id = p_tournament_id and s.status = 'draft'
      union all
      select 4, 'SWISS_RESULTS_INCOMPLETE', s.name
        from public.stages s where s.tournament_id = p_tournament_id and s.kind = 'swiss'
         and ((select count(*) from public.stage_teams st where st.stage_id = s.id) <> s.team_count or not public._stage_results_complete(s.id))
      union all
      select 5, 'SWISS_RESULTS_MISMATCH', s.name || ': ' || public._swiss_mismatch(s.id)
        from public.stages s where s.tournament_id = p_tournament_id and s.kind = 'swiss' and public._swiss_mismatch(s.id) is not null
      union all
      select 6, 'PLAYOFF_RESULTS_INCOMPLETE', min(s.name)
        from public.playoff_matches m join public.stages s on s.id = m.stage_id
       where s.tournament_id = p_tournament_id and m.winner is null having count(*) > 0
      union all
      select 7, 'BONUS_RESULTS_INCOMPLETE', min(q.prompt)
        from public.bonus_questions q where q.tournament_id = p_tournament_id and not q.is_void and q.correct_option_id is null having count(*) > 0
    ) b
$$;

-- раздача с учётом выключенного переноса: без переноса непризовой остаток уходит в сезонный фонд
create or replace function public._settlement_split(p_dist jsonb, p_carryover boolean)
returns jsonb language sql immutable set search_path = ''
as $$
  select case when p_carryover then p_dist
              else p_dist || jsonb_build_object('carryover_out_cents', 0,
                     'remainder_cents', (p_dist ->> 'remainder_cents')::bigint + (p_dist ->> 'carryover_out_cents')::bigint) end
$$;

create or replace function public.settle_tournament(p_tournament_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_t       public.tournaments%rowtype;
  v_s       public.seasons%rowtype;
  v_summary jsonb;
  v_block   jsonb;
  r         record;
  v_total_slots integer;
  v_m1 numeric; v_m2 numeric; v_m3 numeric; v_mvip numeric;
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
  v_block := public._settlement_blockers(p_tournament_id) -> 0;
  if v_block is not null then
    raise exception '%', v_block ->> 'code' using detail = coalesce(v_block ->> 'detail', '');
  end if;

  -- --- параметры очков ---
  v_m1 := coalesce(v_s.stage_multipliers[1], 1);
  v_m2 := coalesce(v_s.stage_multipliers[2], 1);
  v_m3 := coalesce(v_s.stage_multipliers[3], 1);
  v_mvip := case when v_t.is_vip then v_s.vip_multiplier else 1 end;
  select coalesce(max(m.round), 0) into v_final from public.playoff_matches m
    join public.stages s on s.id = m.stage_id where s.tournament_id = p_tournament_id;

  -- --- очки и ошибки: участие в пуле и щит считает _entry_errors — та же функция, что и в предпросмотре ---
  insert into public.entry_scores (entry_id, user_id, tournament_id, season_id, swiss_points, playoff_points, bonus_points,
                                   correct_slots, total_slots, mistakes, effective_mistakes, shield_used, is_club, tier, tier_bonus_points)
  with sw as (
    select sp.entry_id,
           sum((case sp.bucket when '3-0' then v_s.pts_swiss_30 when 'advance' then v_s.pts_swiss_advance else v_s.pts_swiss_03 end)
               * (case st.ord when 1 then v_m1 when 2 then v_m2 else v_m3 end)) as pts
      from public.swiss_picks sp
      join public.stages st on st.id = sp.stage_id and st.tournament_id = p_tournament_id
      join public.swiss_results sr on sr.stage_id = sp.stage_id and sr.team_id = sp.team_id and sr.bucket = sp.bucket
     group by sp.entry_id
  ), po as (
    select pp.entry_id,
           sum((case when m.round = v_final then v_s.pts_playoff_final when m.round = v_final - 1 then v_s.pts_playoff_sf else v_s.pts_playoff_qf end) * v_m3) as pts
      from public.playoff_picks pp
      join public.playoff_matches m on m.id = pp.match_id and m.winner = pp.team_id
      join public.stages st on st.id = m.stage_id and st.tournament_id = p_tournament_id
     group by pp.entry_id
  ), bo as (
    select ba.entry_id, sum(q.points * v_s.bonus_multiplier) as pts
      from public.bonus_answers ba
      join public.bonus_questions q on q.id = ba.question_id and q.tournament_id = p_tournament_id
     where not q.is_void and q.correct_option_id = ba.option_id
     group by ba.entry_id
  )
  select x.entry_id, x.user_id, p_tournament_id, v_t.season_id, coalesce(sw.pts, 0), coalesce(po.pts, 0), coalesce(bo.pts, 0),
         x.correct, x.total, x.raw_errors, x.effective_errors, x.shield, x.is_club,
         case when x.is_club then coalesce(public.effective_tier(x.user_id), 'contender') end,
         -- бонус за 5 ошибок — утешение для полного прогноза, а не награда за пустые слоты
         case when x.is_club and x.effective_errors = 5 and x.picks = x.total then v_t.five_error_bonus_points else 0 end
    from public._entry_errors(p_tournament_id) x
    left join sw on sw.entry_id = x.entry_id
    left join po on po.entry_id = x.entry_id
    left join bo on bo.entry_id = x.entry_id;

  update public.entry_scores es
     set raw_points    = round((es.swiss_points + es.playoff_points + es.bonus_points) * v_mvip, 2),
         error_tier    = case when es.is_club and es.effective_mistakes <= 5 then es.effective_mistakes end,
         multiplier    = 1 + coalesce((select t.season_bonus_pct from public.tenure_tiers t where t.tier = es.tier), 0) / 100
   where es.tournament_id = p_tournament_id;
  update public.entry_scores es
     set season_points = case when es.is_club then round((es.raw_points + es.tier_bonus_points) * es.multiplier, 2) else 0 end
   where es.tournament_id = p_tournament_id;

  insert into public.season_shields (user_id, season_id, used)
  select es.user_id, v_s.id, 1 from public.entry_scores es where es.tournament_id = p_tournament_id and es.shield_used
  on conflict (user_id, season_id) do update set used = public.season_shields.used + 1;
  get diagnostics v_shields = row_count;
  select coalesce(max(es.total_slots), 0) into v_total_slots from public.entry_scores es where es.tournament_id = p_tournament_id;

  -- --- банк: строго от числа VIP-участников ---
  select count(distinct es.user_id) into v_vip from public.entry_scores es
   where es.tournament_id = p_tournament_id and es.is_club;
  v_gross := v_vip * v_t.vip_entry_contribution_cents;
  v_pool  := floor(v_gross * v_t.rtp_bps / 10000.0)::bigint;

  select array_agg(coalesce(c.n, 0) order by g.k) into v_counts
    from generate_series(0, 4) g(k)
    left join (select es.effective_mistakes as k, count(*)::integer as n from public.entry_scores es
                where es.tournament_id = p_tournament_id and es.is_club group by es.effective_mistakes) c on c.k = g.k;

  v_dist := public._settlement_split(public._tier_distribution(v_pool, v_t.carryover_in_cents, v_t.tier_pcts, v_counts), v_t.carryover_enabled);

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

  -- жёсткий инвариант: весь банк и входящий перенос учтены до цента
  if v_paid_total <> (v_dist ->> 'paid_cents')::bigint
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
    'five_error_entries',  (select count(*) from public.entry_scores es where es.tournament_id = p_tournament_id and es.tier_bonus_points > 0),
    'shields_used',        v_shields,
    'settled_at',          now());

  insert into public.settlement_runs (scope, ref_id, run_by, summary)
  values ('tournament', p_tournament_id, auth.uid(), v_summary);
  perform public._audit('settle_tournament', 'tournaments', p_tournament_id, v_summary);
  return v_summary;
end
$$;

create or replace function public.admin_preview_settlement(p_tournament_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_t     public.tournaments%rowtype;
  v_pool  bigint;
  v_block jsonb;
  v_run   jsonb;
  e       record;
begin
  perform public._require_admin();
  select * into v_t from public.tournaments t where t.id = p_tournament_id;
  if not found then raise exception 'TOURNAMENT_NOT_FOUND'; end if;
  v_block := public._settlement_blockers(p_tournament_id);

  select count(distinct x.user_id) filter (where x.is_club) as vip,
         array[count(*) filter (where x.is_club and x.effective_errors = 0), count(*) filter (where x.is_club and x.effective_errors = 1),
               count(*) filter (where x.is_club and x.effective_errors = 2), count(*) filter (where x.is_club and x.effective_errors = 3),
               count(*) filter (where x.is_club and x.effective_errors = 4)]::integer[] as counts,
         count(*) filter (where x.is_club and x.effective_errors = 5) as five,
         count(*) filter (where x.is_club and x.effective_errors = 5 and x.picks = x.total) as five_full,
         count(*) filter (where x.shield) as shields,
         count(*) filter (where x.is_club and x.effective_errors > 5) as beyond,
         count(*) filter (where not x.is_club) as non_club
    into e from public._entry_errors(p_tournament_id) x;
  -- уже рассчитан → показываем начисленное: настройки рангов с тех пор могли поменять
  if v_t.settled_at is not null then
    select sr.summary into v_run from public.settlement_runs sr where sr.scope = 'tournament' and sr.ref_id = p_tournament_id;
    select count(distinct x.user_id) filter (where x.is_club) as vip,
           array[count(*) filter (where x.is_club and x.effective_mistakes = 0), count(*) filter (where x.is_club and x.effective_mistakes = 1),
                 count(*) filter (where x.is_club and x.effective_mistakes = 2), count(*) filter (where x.is_club and x.effective_mistakes = 3),
                 count(*) filter (where x.is_club and x.effective_mistakes = 4)]::integer[] as counts,
           count(*) filter (where x.is_club and x.effective_mistakes = 5) as five,
           count(*) filter (where x.is_club and x.effective_mistakes = 5 and (x.tier_bonus_points > 0 or v_t.five_error_bonus_points = 0)) as five_full,
           count(*) filter (where x.shield_used) as shields,
           count(*) filter (where x.is_club and x.effective_mistakes > 5) as beyond,
           count(*) filter (where not x.is_club) as non_club
      into e from public.entry_scores x where x.tournament_id = p_tournament_id;
  end if;
  v_pool := coalesce((v_run ->> 'tier_pool_cents')::bigint, floor(e.vip * v_t.vip_entry_contribution_cents * v_t.rtp_bps / 10000.0)::bigint);

  return jsonb_build_object(
    'results_complete', not exists (select 1 from jsonb_array_elements(v_block) b where b ->> 'code' like '%RESULTS%'),
    'blockers', v_block,
    -- расчёту не мешает: состав следующего этапа расходится с итогами этого (итоги правили позже или команду заменили)
    'warnings', coalesce((
      select jsonb_agg(jsonb_build_object('code', 'NEXT_STAGE_TEAMS_DIFFER', 'detail', n.name) order by n.ord)
        from public.stages s join public.stages n on n.tournament_id = s.tournament_id and n.ord = s.ord + 1 and n.status <> 'draft'
       where s.tournament_id = p_tournament_id and s.kind = 'swiss'
         and exists (select 1 from public.swiss_results sr where sr.stage_id = s.id and sr.bucket in ('3-0', 'advance')
                        and sr.team_id <> all (public.stage_eligible_team_ids(n.id)))), '[]'::jsonb),
    'settled', v_t.settled_at is not null,
    'vip_entrants', e.vip,
    'tier_pool_cents', v_pool,
    'carryover_in_cents', v_t.carryover_in_cents,
    'carryover_enabled', v_t.carryover_enabled,
    'distribution', coalesce(v_run -> 'distribution',
                             public._settlement_split(public._tier_distribution(v_pool, v_t.carryover_in_cents, v_t.tier_pcts, e.counts), v_t.carryover_enabled)),
    'five_error_count', e.five_full,
    'five_error_partial', e.five - e.five_full,
    'five_error_bonus_points', v_t.five_error_bonus_points,
    'shields', e.shields,
    'beyond_five', e.beyond,
    'non_club', e.non_club);
end
$$;

-- prize_eligible — играет ли этот игрок за приз: подписка нужна к первому дедлайну (до него — сейчас).
-- now — время сервера: таймер не зависит от часов на устройстве
create or replace function public.get_tournament_pool(p_tournament_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_t     public.tournaments%rowtype;
  v_first timestamptz;
  v_vip   integer;
  v_gross bigint;
  v_pool  bigint;
  v_carry bigint;
  v_run   jsonb;
  v_dist  jsonb;
begin
  select * into v_t from public.tournaments t where t.id = p_tournament_id;
  if not found or (v_t.status = 'draft' and not public.is_admin()) then raise exception 'TOURNAMENT_NOT_FOUND'; end if;
  select s.lock_at into v_first from public.stages s where s.tournament_id = p_tournament_id order by s.ord limit 1;

  v_carry := v_t.carryover_in_cents;
  if v_t.settled_at is not null then
    select sr.summary into v_run from public.settlement_runs sr where sr.scope = 'tournament' and sr.ref_id = p_tournament_id;
    v_vip   := coalesce((v_run ->> 'vip_entrants')::integer, 0);
    v_gross := coalesce((v_run ->> 'gross_cents')::bigint, 0);
    v_carry := coalesce((v_run ->> 'carryover_in_cents')::bigint, v_carry);
    v_pool  := coalesce((v_run ->> 'pool_cents')::bigint, 0) - v_carry;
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
    'contributions_cents',      v_pool,
    'first_lock_at',            v_first,
    'prize_eligible',           case when auth.uid() is not null then public.has_club_access(auth.uid(), least(now(), coalesce(v_first, now()))) end,
    'now',                      now()
  );
end
$$;

-- ---------------------------------------------------------------------
-- 6. Сезон
-- ---------------------------------------------------------------------
-- текущий сезон: активный, иначе последний начавшийся. Черновик игрокам не показывается
create or replace function public._current_season()
returns uuid language sql stable security definer set search_path = ''
as $$
  select s.id from public.seasons s where s.status <> 'draft'
   order by (s.status = 'active') desc, s.starts_at desc nulls last
   limit 1
$$;

-- все места сезона без ограничения. Равные очки и число верных слотов — общее место.
-- Заблокированный игрок места не занимает; если приз сезона ему уже начислен — занимает: иначе у остальных место на сайте
-- разошлось бы с начисленным. В таблице его не показывает season_leaderboard
create or replace function public._season_rows(p_season_id uuid)
returns table (place bigint, tied bigint, user_id uuid, points numeric, tournaments bigint, perfect bigint, correct bigint, total bigint, won bigint, first_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  with agg as materialized (
    select es.user_id, sum(es.season_points) as points, count(*) as tournaments,
           count(*) filter (where es.effective_mistakes = 0) as perfect,
           sum(es.correct_slots) as correct, sum(es.total_slots) as total, sum(es.prize_cents)::bigint as won, min(es.settled_at) as first_at
      from public.entry_scores es
      join public.profiles p on p.id = es.user_id
     where es.season_id = p_season_id and es.is_club
       and (not p.is_banned or exists (select 1 from public.ledger l where l.user_id = es.user_id and l.season_id = p_season_id and l.kind = 'prize_season'))
     group by es.user_id
  )
  select rank() over (order by a.points desc, a.correct desc), count(*) over (partition by a.points, a.correct),
         a.user_id, a.points, a.tournaments, a.perfect, a.correct, a.total, a.won, a.first_at
    from agg a
$$;

-- сколько игроку начислено из фонда сезона; null — сезон ещё не рассчитан
create or replace function public._season_paid(p_season_id uuid, p_user uuid)
returns bigint language sql stable security definer set search_path = ''
as $$
  select case when exists (select 1 from public.settlement_runs sr where sr.scope = 'season' and sr.ref_id = p_season_id) then
           coalesce((select sum(l.amount_cents) from public.ledger l where l.user_id = p_user and l.season_id = p_season_id and l.kind = 'prize_season'), 0)::bigint end
$$;

-- paid_cents — начислено из фонда сезона (см. _season_paid)
drop function if exists public.season_leaderboard(uuid, integer);
create or replace function public.season_leaderboard(p_season_id uuid, p_limit integer default 100)
returns table (rank bigint, user_id uuid, username text, avatar_url text, tier public.tenure_tier, gold_frame boolean, points numeric,
               tournaments bigint, perfect bigint, accuracy_pct numeric, prize_cents bigint, paid_cents bigint)
language sql stable security definer set search_path = ''
as $$
  with top as materialized (
    select r.* from public._season_rows(p_season_id) r
     where exists (select 1 from public.seasons s where s.id = p_season_id and (s.status <> 'draft' or public.is_admin()))
       and not exists (select 1 from public.profiles b where b.id = r.user_id and b.is_banned)
     order by r.place, r.first_at, r.user_id
     limit least(greatest(coalesce(p_limit, 100), 1), 500)
  ), lvl as materialized (
    select t.*, public.effective_tier(t.user_id) as tier, public._season_paid(p_season_id, t.user_id) as paid from top t
  )
  select l.place, l.user_id, p.username, p.avatar_url, l.tier,
         coalesce((select t.gold_frame from public.tenure_tiers t where t.tier = l.tier), false),
         l.points, l.tournaments, l.perfect, round(100.0 * l.correct / nullif(l.total, 0), 1),
         (l.won + coalesce(l.paid, 0))::bigint, l.paid
    from lvl l join public.profiles p on p.id = l.user_id
   order by l.place, l.first_at, l.user_id
$$;

-- своё место: и за пределами первой сотни
create or replace function public.season_place(p_season_id uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  with r as materialized (select * from public._season_rows(p_season_id))
  select jsonb_build_object('players', (select count(*) from r), 'rank', me.place, 'tied', me.tied, 'points', me.points,
                            'accuracy_pct', round(100.0 * me.correct / nullif(me.total, 0), 1), 'tournaments', me.tournaments, 'perfect', me.perfect,
                            'paid_cents', public._season_paid(p_season_id, auth.uid()))
    from (select 1) one left join r me on me.user_id = auth.uid()
   where exists (select 1 from public.seasons s where s.id = p_season_id and (s.status <> 'draft' or public.is_admin()))
$$;

create or replace function public.season_leaderboard_pro(p_season_id uuid, p_limit integer default 100)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_pro boolean := public.plan_level(auth.uid()) = 'pro';
begin
  return (
    with pro as materialized (
      select r.*, rank() over (order by r.place) as pro_place from public._season_rows(p_season_id) r
       where public.plan_level(r.user_id) = 'pro'
         and not exists (select 1 from public.profiles b where b.id = r.user_id and b.is_banned)
         and exists (select 1 from public.seasons s where s.id = p_season_id and (s.status <> 'draft' or public.is_admin()))
    ), top as materialized (
      select x.*, public.effective_tier(x.user_id) as tier from pro x order by x.pro_place, x.first_at, x.user_id
       limit case when v_pro then least(greatest(coalesce(p_limit, 100), 1), 500) else 3 end
    )
    select jsonb_build_object(
      'rows', coalesce((select jsonb_agg(jsonb_build_object(
                  'rank', t.pro_place, 'user_id', t.user_id, 'username', p.username, 'avatar_url', p.avatar_url, 'tier', t.tier,
                  'gold_frame', coalesce((select tt.gold_frame from public.tenure_tiers tt where tt.tier = t.tier), false),
                  'points', t.points, 'tournaments', t.tournaments, 'perfect', t.perfect,
                  'accuracy_pct', round(100.0 * t.correct / nullif(t.total, 0), 1),
                  'prize_cents', t.won + coalesce((select sum(l.amount_cents) from public.ledger l
                                                    where l.user_id = t.user_id and l.season_id = p_season_id and l.kind = 'prize_season'), 0))
                  order by t.pro_place, t.first_at, t.user_id)
                from top t join public.profiles p on p.id = t.user_id), '[]'::jsonb),
      'preview', not v_pro,
      'prize_note', (select s.pro_prize_note from public.seasons s where s.id = p_season_id and (s.status <> 'draft' or public.is_admin())),
      'me', case when v_pro then (select jsonb_build_object('rank', x.pro_place, 'user_id', x.user_id, 'points', x.points)
                                    from pro x where x.user_id = auth.uid()) end)
  );
end
$$;

create or replace function public.settle_season(p_season_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_s       public.seasons%rowtype;
  v_table   numeric[];
  v_places  integer;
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

  -- расчёт бывает один раз, даже если статус сезона потом поменяли
  select sr.summary into v_summary from public.settlement_runs sr where sr.scope = 'season' and sr.ref_id = p_season_id;
  if v_summary is not null or v_s.status = 'settled' then
    return coalesce(v_summary, '{}'::jsonb) || jsonb_build_object('already_settled', true);
  end if;
  if v_s.status <> 'finished' and now() < v_s.ends_at then
    raise exception 'SEASON_NOT_FINISHED';
  end if;
  if exists (select 1 from public.tournaments t
              where t.season_id = p_season_id and t.settled_at is null
                and (t.status <> 'draft' or exists (select 1 from public.stages s where s.tournament_id = t.id and public._stage_has_picks(s.id)))) then
    raise exception 'TOURNAMENTS_NOT_SETTLED';
  end if;

  v_table  := v_s.payout_table;
  v_places := coalesce(array_length(v_table, 1), 0);
  v_fund   := v_s.prize_fund_cents + v_s.rollover_cents;

  -- общее место: игроки делят поровну деньги всех мест, которые занимают вместе
  for r in select x.place, x.tied, x.user_id from public._season_rows(p_season_id) x where x.place <= v_places order by x.place, x.user_id
  loop
    v_amount := floor(v_fund * (select coalesce(sum(v_table[i]), 0) from generate_series(r.place, least(r.place + r.tied - 1, v_places)) as i) / 100 / r.tied)::bigint;
    if public._wallet_credit(r.user_id, v_amount, 'prize_season', 'season:' || p_season_id || ':' || r.user_id,
                             null, p_season_id, jsonb_build_object('rank', r.place, 'tied', r.tied)) then
      v_paid := v_paid + v_amount;
      v_winners := v_winners + 1;
    end if;
  end loop;
  if v_paid > v_fund then raise exception 'POOL_INVARIANT_VIOLATED' using detail = format('paid=%s fund=%s', v_paid, v_fund); end if;

  update public.seasons s set status = 'settled' where s.id = p_season_id;

  v_summary := jsonb_build_object('season_id', p_season_id, 'fund_cents', v_fund, 'paid_cents', v_paid,
                                  'winners', v_winners, 'unpaid_cents', v_fund - v_paid, 'settled_at', now());
  insert into public.settlement_runs (scope, ref_id, run_by, summary) values ('season', p_season_id, auth.uid(), v_summary);
  perform public._audit('settle_season', 'seasons', p_season_id, v_summary);
  return v_summary;
end
$$;

-- ---------------------------------------------------------------------
-- 7. Профиль, история, лиги, аналитика
-- ---------------------------------------------------------------------
create or replace function public._account_summary(p_uid uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_season uuid := public._current_season();
  v_level  text := public.plan_level(p_uid);
  v_me     record;
begin
  select r.*, (select count(*) from public._season_rows(v_season)) as players,
         coalesce((select sum(l.amount_cents) from public.ledger l where l.user_id = p_uid and l.season_id = v_season and l.kind = 'prize_season'), 0) as season_prize
    into v_me from (select 1) one left join public._season_rows(v_season) r on r.user_id = p_uid;

  return jsonb_build_object(
    'user_id', p_uid,
    'username', (select p.username from public.profiles p where p.id = p_uid),
    'avatar_url', (select p.avatar_url from public.profiles p where p.id = p_uid),
    'created_at', (select p.created_at from public.profiles p where p.id = p_uid),
    'is_banned', coalesce((select p.is_banned from public.profiles p where p.id = p_uid), false),
    'membership', (select jsonb_build_object('status', case when m.status = 'active' and not public.has_club_access(p_uid, now()) then 'expired' else m.status::text end,
                                             'streak_months', case when m.current_period_end + public.club_grace() > now() then m.streak_months else 0 end,
                                             'period_end', m.current_period_end, 'canceled_at', m.canceled_at)
                     from public.memberships m where m.user_id = p_uid),
    'club_active', public.has_club_access(p_uid, now()),
    'tier', public.effective_tier(p_uid),
    'level', v_level,
    -- тариф, который действует сейчас: последний купленный — если его уровень действует, иначе тариф этого уровня; без подписки — тариф, который можно купить
    'plan', coalesce(
      (select jsonb_build_object('title', sp.title, 'code', sp.code, 'price_cents', sp.price_cents, 'currency', sp.currency, 'period_months', sp.period_months)
         from public.memberships m join public.subscription_plans sp on sp.id = m.plan_id where m.user_id = p_uid and coalesce(sp.level, 'base') = v_level),
      (select jsonb_build_object('title', sp.title, 'code', sp.code, 'price_cents', sp.price_cents, 'currency', sp.currency, 'period_months', sp.period_months)
         from public.subscription_plans sp where sp.is_active and coalesce(sp.level, 'base') = v_level order by sp.sort limit 1),
      (select jsonb_build_object('title', sp.title, 'code', sp.code, 'price_cents', sp.price_cents, 'currency', sp.currency, 'period_months', sp.period_months)
         from public.subscription_plans sp where sp.is_active order by sp.sort limit 1)),
    'wallet', coalesce((select jsonb_build_object('available_cents', w.available_cents, 'held_cents', w.held_cents,
                                                  'lifetime_won_cents', w.lifetime_won_cents)
                          from public.wallets w where w.user_id = p_uid),
                       jsonb_build_object('available_cents', 0, 'held_cents', 0, 'lifetime_won_cents', 0)),
    'season', case when v_season is null then null else jsonb_build_object(
                'id', v_season,
                'name', (select s.name from public.seasons s where s.id = v_season),
                'rank', v_me.place, 'tied', v_me.tied, 'points', v_me.points, 'accuracy_pct', round(100.0 * v_me.correct / nullif(v_me.total, 0), 1),
                'tournaments', v_me.tournaments, 'perfect', v_me.perfect, 'prize_cents', v_me.won + v_me.season_prize,
                'players', v_me.players) end,
    'career', (select jsonb_build_object(
                 'tournaments', count(*),
                 'accuracy_pct', round(100.0 * sum(es.correct_slots) / nullif(sum(es.total_slots), 0), 1),
                 'perfect', count(*) filter (where es.effective_mistakes = 0),
                 'shields_used', count(*) filter (where es.shield_used),
                 'prize_cents', coalesce(sum(es.prize_cents), 0))
                 from public.entry_scores es where es.user_id = p_uid),
    'verification', public._account_verification(p_uid),
    'payout_accounts', coalesce((select jsonb_agg(jsonb_build_object('id', pa.id, 'method', pa.method,
                                                                     'details_masked', pa.details_masked, 'created_at', pa.created_at)
                                                  order by pa.created_at)
                                   from public.payout_accounts pa where pa.user_id = p_uid and pa.archived_at is null), '[]'::jsonb)
  );
end
$$;

-- очки этапов и бонуса — уже с множителем VIP-турнира: сумма строк равна очкам турнира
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

-- лига: заблокированный не вступает и не показывается; участник по своей ссылке входит и в полную лигу
create or replace function public.join_league(p_code text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_l   public.leagues%rowtype;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode = '28000'; end if;
  if exists (select 1 from public.profiles p where p.id = v_uid and p.is_banned) then raise exception 'ACCOUNT_BANNED'; end if;
  select * into v_l from public.leagues l where l.invite_code = upper(btrim(p_code)) for update;
  if not found then raise exception 'LEAGUE_NOT_FOUND'; end if;
  if not exists (select 1 from public.league_members m where m.league_id = v_l.id and m.user_id = v_uid) then
    if (select count(*) from public.league_members m where m.league_id = v_l.id) >= 200 then raise exception 'LEAGUE_FULL'; end if;
    insert into public.league_members (league_id, user_id) values (v_l.id, v_uid);
  end if;
  return jsonb_build_object('id', v_l.id, 'name', v_l.name);
end
$$;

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
             count(es.entry_id) as tournaments,
             coalesce(sum(es.correct_slots) filter (where es.is_club), 0) as correct
        from public.league_members m
        join public.profiles p on p.id = m.user_id and not p.is_banned
        left join public.entry_scores es on es.user_id = m.user_id and es.season_id is not distinct from v_season
       where m.league_id = p_id
       group by m.user_id, p.username
    )
    select jsonb_build_object(
      'league', jsonb_build_object('id', v_l.id, 'name', v_l.name, 'scoring', v_l.scoring, 'is_private', v_l.is_private),
      'season_id', v_season,
      'rows', coalesce(jsonb_agg(jsonb_build_object(
                'rank', r.rk, 'user_id', r.user_id, 'username', r.username, 'points', r.points,
                'accuracy_pct', r.accuracy_pct, 'perfect', r.perfect, 'tournaments', r.tournaments,
                'is_pro', public.plan_level(r.user_id) = 'pro', 'is_me', r.user_id = auth.uid()) order by r.rk, r.username), '[]'::jsonb))
      from (
        select s.*, rank() over (order by
                 case v_l.scoring when 'accuracy' then coalesce(s.accuracy_pct, 0) when 'perfect' then s.perfect else s.points end desc,
                 s.points desc, s.correct desc) as rk
          from s
      ) r
  );
end
$$;

create or replace function public.my_leagues()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', l.id, 'name', l.name, 'is_private', l.is_private, 'scoring', l.scoring,
           'invite_code', l.invite_code, 'is_owner', l.owner_id = auth.uid(),
           'owner', (select p.username from public.profiles p where p.id = l.owner_id),
           'members', (select count(*) from public.league_members x join public.profiles p on p.id = x.user_id and not p.is_banned where x.league_id = l.id),
           'created_at', l.created_at) order by l.created_at), '[]'::jsonb)
    from public.leagues l
    join public.league_members m on m.league_id = l.id and m.user_id = auth.uid()
$$;

-- форма команды: порядок матчей — время начала, а если его нет — дедлайн этапа и раунд
create or replace function public.team_form(p_team_ids uuid[])
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  if public.plan_level(auth.uid()) <> 'pro' then raise exception 'PRO_REQUIRED'; end if;
  return (
    with games as (
      select m.team_a, m.team_b, m.winner, coalesce(m.starts_at, s.lock_at + make_interval(hours => m.round::integer)) as at, m.id
        from public.swiss_matches m join public.stages s on s.id = m.stage_id
        join public.tournaments t on t.id = s.tournament_id and t.status <> 'draft' where m.winner is not null
      union all
      select m.team_a, m.team_b, m.winner, coalesce(m.starts_at, s.lock_at + make_interval(hours => m.round::integer)), m.id
        from public.playoff_matches m join public.stages s on s.id = m.stage_id
        join public.tournaments t on t.id = s.tournament_id and t.status <> 'draft' where m.winner is not null
    ), per as (
      select t.id as team_id, g.at, g.id, g.winner = t.id as won,
             row_number() over (partition by t.id order by g.at desc, g.id) as n
        from (select distinct x as id from unnest(p_team_ids[1:64]) as x) t
        join games g on t.id in (g.team_a, g.team_b)
    )
    select coalesce(jsonb_object_agg(x.team_id, jsonb_build_object(
             'played', x.played, 'wins', x.wins, 'winrate', round(100.0 * x.wins / x.played), 'last', x.last)), '{}'::jsonb)
      from (select p.team_id, count(*) as played, count(*) filter (where p.won) as wins,
                   jsonb_agg(case when p.won then 'W' else 'L' end order by p.n) filter (where p.n <= 5) as last
              from per p group by p.team_id) x
  );
end
$$;

-- пока приём открыт, проценты по двум-трём прогнозам — это чужие прогнозы. Меньше пяти — не показываем
create or replace function public.stage_pick_distribution(p_stage uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_st     public.stages%rowtype;
  v_season uuid;
  v_top    uuid[];
  v_min    integer;
begin
  if public.plan_level(auth.uid()) <> 'pro' then raise exception 'PRO_REQUIRED'; end if;
  select s.* into v_st from public.stages s join public.tournaments t on t.id = s.tournament_id and (t.status <> 'draft' or public.is_admin()) where s.id = p_stage;
  if not found then raise exception 'STAGE_NOT_FOUND'; end if;
  select t.season_id into v_season from public.tournaments t where t.id = v_st.tournament_id;
  select coalesce(array_agg(r.user_id), '{}') into v_top from public._season_rows(v_season) r where r.place <= 100;
  v_min := case when public.stage_phase(p_stage) = 'open' then 5 else 1 end;

  if v_st.kind = 'swiss' then
    return (
      with picks as (
        select sp.entry_id, sp.team_id, sp.bucket, e.user_id = any (v_top) as top
          from public.swiss_picks sp join public.pickem_entries e on e.id = sp.entry_id
         where sp.stage_id = p_stage
      ), n as (
        select count(distinct p.entry_id) as all_n, count(distinct p.entry_id) filter (where p.top) as top_n from picks p
      )
      select jsonb_build_object('kind', 'swiss', 'community_n', n.all_n, 'top_n', n.top_n, 'min_n', v_min,
        'teams', case when n.all_n < v_min then '{}'::jsonb else coalesce((select jsonb_object_agg(x.team_id, x.v) from (
          select p.team_id, jsonb_build_object(
                   'community', jsonb_build_object(
                     '3-0', round(100.0 * count(*) filter (where p.bucket = '3-0') / n.all_n),
                     'advance', round(100.0 * count(*) filter (where p.bucket = 'advance') / n.all_n),
                     '0-3', round(100.0 * count(*) filter (where p.bucket = '0-3') / n.all_n)),
                   'top', case when n.top_n < v_min then '{}'::jsonb else jsonb_build_object(
                     '3-0', round(100.0 * count(*) filter (where p.bucket = '3-0' and p.top) / nullif(n.top_n, 0)),
                     'advance', round(100.0 * count(*) filter (where p.bucket = 'advance' and p.top) / nullif(n.top_n, 0)),
                     '0-3', round(100.0 * count(*) filter (where p.bucket = '0-3' and p.top) / nullif(n.top_n, 0))) end) as v
            from picks p group by p.team_id) x), '{}'::jsonb) end)
        from n
    );
  end if;

  return (
    with picks as (
      select pp.entry_id, pp.match_id, pp.team_id, e.user_id = any (v_top) as top
        from public.playoff_picks pp
        join public.pickem_entries e on e.id = pp.entry_id
        join public.playoff_matches m on m.id = pp.match_id
       where m.stage_id = p_stage
    ), n as (
      select count(distinct p.entry_id) as all_n, count(distinct p.entry_id) filter (where p.top) as top_n from picks p
    ), per as (
      select p.match_id, count(*) as all_n, count(*) filter (where p.top) as top_n from picks p group by p.match_id
    )
    select jsonb_build_object('kind', 'playoffs', 'community_n', n.all_n, 'top_n', n.top_n, 'min_n', v_min,
      'matches', case when n.all_n < v_min then '{}'::jsonb else coalesce((select jsonb_object_agg(x.match_id, x.v) from (
        select c.match_id, jsonb_object_agg(c.team_id, jsonb_build_object(
                 'community', round(100.0 * c.c / nullif(per.all_n, 0)),
                 'top', case when n.top_n < v_min then null else round(100.0 * c.ct / nullif(per.top_n, 0)) end)) as v
          from (select p.match_id, p.team_id, count(*) as c, count(*) filter (where p.top) as ct from picks p group by p.match_id, p.team_id) c
          join per on per.match_id = c.match_id
         group by c.match_id) x), '{}'::jsonb) end)
      from n
  );
end
$$;

-- кубок: сколько выиграл игрок в последнем розыгрыше и до какого дня хватает подписки
create or replace function public.get_quarter_draw()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  d public.quarter_draws;
  v_last public.quarter_draws;
  v_draw jsonb;
  v_me jsonb := null;
  v_best integer;
  v_results integer;
  v_weight integer;
  v_total integer;
begin
  select * into d from public.quarter_draws q where q.status = 'scheduled' order by q.starts_at limit 1;
  select * into v_last from public.quarter_draws q where q.status = 'settled' order by q.ends_at desc limit 1;
  if d.id is null and v_last.id is null then
    return jsonb_build_object('draw', null, 'me', null, 'last', null);
  end if;
  if d.id is null then d := v_last; end if;
  v_draw := public._quarter_json(d);

  if v_uid is not null then
    select min(es.effective_mistakes), count(*) into v_best, v_results
      from public.entry_scores es
     where es.user_id = v_uid and es.is_club and es.settled_at >= d.starts_at and es.settled_at < d.ends_at;
    select q.weight into v_weight from public._quarter_qualifiers(d.id) q where q.user_id = v_uid;
    v_total := (v_draw ->> 'total_weight')::integer;
    v_me := jsonb_build_object(
      'is_vip', public._quarter_vip(v_uid, least(now(), d.ends_at)),
      'covered', public._quarter_vip(v_uid, d.ends_at),
      'paid_until', (select m.current_period_end from public.memberships m where m.user_id = v_uid),
      'best_errors', v_best,
      'results', coalesce(v_results, 0),
      'qualified', v_weight is not null,
      'est_share_cents', case when v_weight is null then 0
                              else public._quarter_share(d.prize_cents + d.carryover_in_cents, v_weight, v_total) end,
      'award_cents', (select a.amount_cents from public.quarter_awards a where a.draw_id = coalesce(v_last.id, d.id) and a.user_id = v_uid));
  end if;

  return jsonb_build_object(
    'draw', v_draw,
    'me', v_me,
    'last', case when v_last.id is null or v_last.id = d.id then null else jsonb_build_object(
      'id', v_last.id, 'title', v_last.title, 'winners', v_last.winners,
      'paid_cents', v_last.paid_cents, 'rolled_cents', v_last.rolled_cents, 'settled_at', v_last.settled_at) end);
end
$$;

-- ---------------------------------------------------------------------
-- 8. Ник, блокировка, заявки
-- ---------------------------------------------------------------------
-- «Vasya» и «vasya» — один ник: иначе легко выдать себя за другого
do $$
begin
  if exists (select 1 from public.profiles p group by lower(p.username) having count(*) > 1) then
    raise notice 'Есть ники, которые отличаются только регистром: индекс не создан, set_username всё равно не пропустит новые';
  else
    create unique index if not exists profiles_username_lower_key on public.profiles (lower(username));
  end if;
end
$$;
alter table public.profiles add column if not exists username_changed_at timestamptz;

create or replace function public.set_username(p_username text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid  uuid := auth.uid();
  v_name text := btrim(coalesce(p_username, ''));
  v_p    public.profiles%rowtype;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode = '28000'; end if;
  select * into v_p from public.profiles p where p.id = v_uid for update;
  if not found then raise exception 'USER_NOT_FOUND'; end if;
  if v_p.is_banned then raise exception 'ACCOUNT_BANNED'; end if;
  if v_name = v_p.username then return jsonb_build_object('ok', true, 'username', v_name); end if;
  if v_name !~ '^[A-Za-z0-9_.-]{3,24}$' then raise exception 'USERNAME_INVALID'; end if;
  -- нельзя выдать себя за сайт или занять имя вида player_…, которое база даёт новичкам
  if regexp_replace(lower(v_name), '[^a-z0-9]', '', 'g') ~ '(ezpick|admin|moderator|support|official)' or lower(v_name) ~ '^player_' then
    raise exception 'USERNAME_RESERVED';
  end if;
  if v_p.username_changed_at > now() - interval '30 days' then
    raise exception 'USERNAME_TOO_SOON' using detail = to_char(v_p.username_changed_at + interval '30 days', 'YYYY-MM-DD');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('username:' || lower(v_name), 0));
  if exists (select 1 from public.profiles p where lower(p.username) = lower(v_name) and p.id <> v_uid) then raise exception 'USERNAME_TAKEN'; end if;
  update public.profiles p set username = v_name, username_changed_at = now() where p.id = v_uid;
  perform public._audit('username_changed', 'profiles', v_uid, jsonb_build_object('from', v_p.username, 'to', v_name));
  return jsonb_build_object('ok', true, 'username', v_name);
end
$$;

create or replace function public.admin_set_ban(p_user uuid, p_banned boolean, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  perform public._require_admin();
  if p_banned is null then raise exception 'BAD_PAYLOAD'; end if;
  if p_banned and exists (select 1 from public.admins a where a.user_id = p_user) then raise exception 'ADMIN_CANNOT_BE_BANNED'; end if;
  update public.profiles p set is_banned = p_banned where p.id = p_user;
  if not found then raise exception 'USER_NOT_FOUND'; end if;
  perform public._audit(case when p_banned then 'user_banned' else 'user_unbanned' end, 'profiles', p_user,
                        jsonb_build_object('reason', left(p_reason, 500)));
  return jsonb_build_object('ok', true);
end
$$;

-- id администратора в заявке видел бы игрок; кто её проверил, записано в audit_log
update public.withdrawals set reviewed_by = null where reviewed_by is not null;

-- пустой комментарий стирает прежний, null оставляет как был. Отказ без причины не проходит: её увидит игрок
create or replace function public.admin_set_withdrawal_status(p_id uuid, p_status public.withdrawal_status, p_note text default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_w       public.withdrawals%rowtype;
  v_balance bigint;
  v_note    text;
begin
  perform public._require_admin();

  select * into v_w from public.withdrawals w where w.id = p_id for update;
  if not found then raise exception 'WITHDRAWAL_NOT_FOUND'; end if;

  if not ((v_w.status = 'new'        and p_status in ('processing', 'rejected'))
       or (v_w.status = 'processing' and p_status in ('completed', 'failed'))
       or (v_w.status = 'failed'     and p_status in ('processing', 'rejected'))) then
    raise exception 'INVALID_TRANSITION' using detail = v_w.status || ' -> ' || p_status;
  end if;
  v_note := case when p_note is null then v_w.admin_note else nullif(left(btrim(p_note), 500), '') end;
  if p_status = 'rejected' and v_note is null then raise exception 'REASON_REQUIRED'; end if;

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
            jsonb_build_object('note', v_note));
  end if;

  update public.withdrawals w
     set status = p_status,
         admin_note = v_note,
         updated_at = now(),
         processed_at = case when p_status in ('completed', 'rejected') then now() else w.processed_at end
   where w.id = p_id;

  perform public._audit('withdrawal_status', 'withdrawals', p_id,
                        jsonb_build_object('from', v_w.status, 'to', p_status, 'note', v_note));
  return jsonb_build_object('ok', true, 'id', p_id, 'status', p_status);
end
$$;

-- ---------------------------------------------------------------------
-- 9. Дедлайн этапа, джекпот, вопросы, точность очков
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

  -- закрытый этап: дедлайн, который уже наступил, вперёд не двигается (форма могла прислать прежнюю дату) —
  -- иначе право на приз получил бы тот, кто купил подписку, уже зная результаты
  if p_status in ('locked', 'settled') then p_lock_at := least(p_lock_at, v_s.lock_at, now()); end if;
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

-- участники с подпиской на первый дедлайн (0006), дата — первого этапа
create or replace function public.tournament_vip_entrants(p_tournament_id uuid)
returns integer language sql stable security definer set search_path = ''
as $$
  select count(distinct e.user_id)::integer
    from public.pickem_entries e
   where e.tournament_id = p_tournament_id
     and public.has_club_access(e.user_id, least(now(), coalesce(
           (select s.lock_at from public.stages s where s.tournament_id = p_tournament_id order by s.ord limit 1), now())))
     and (exists (select 1 from public.swiss_picks sp where sp.entry_id = e.id)
       or exists (select 1 from public.playoff_picks pp where pp.entry_id = e.id))
$$;

-- джекпот меняется осознанно: форма присылает сумму, которую видел админ
create or replace function public.admin_set_jackpot(p_tournament_id uuid, p_expected bigint, p_value bigint)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_t public.tournaments%rowtype;
begin
  perform public._require_admin();
  select * into v_t from public.tournaments t where t.id = p_tournament_id for update;
  if not found then raise exception 'TOURNAMENT_NOT_FOUND'; end if;
  if v_t.settled_at is not null then raise exception 'TOURNAMENT_SETTLED'; end if;
  if p_value is null or p_value < 0 then raise exception 'BAD_PAYLOAD'; end if;
  if p_expected is distinct from v_t.carryover_in_cents then raise exception 'JACKPOT_CHANGED'; end if;
  update public.tournaments t set carryover_in_cents = p_value where t.id = p_tournament_id;
  perform public._audit('jackpot_set', 'tournaments', p_tournament_id, jsonb_build_object('from', p_expected, 'to', p_value));
  return jsonb_build_object('ok', true, 'carryover_in_cents', p_value);
end
$$;

-- вопрос в рассчитанный турнир не добавить: его уже нельзя было бы ни изменить, ни удалить
drop trigger if exists guard_settled on public.bonus_questions;
create trigger guard_settled before insert or update or delete on public.bonus_questions
  for each row execute function public._guard_settled();

-- части очков хранятся точнее, чем показываются: иначе живой счёт и расчёт расходились бы на 0,01
alter table public.entry_scores
  alter column swiss_points type numeric(12,4),
  alter column playoff_points type numeric(12,4),
  alter column bonus_points type numeric(12,4);

-- ---------------------------------------------------------------------
-- 10. Права и расписание
-- ---------------------------------------------------------------------
do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig, p.proname as name from pg_catalog.pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.proname in (
       '_tournament_before_delete', '_stage_has_results', '_stage_has_picks', '_swiss_match_check', '_playoff_pairs_guard', '_swiss_records', '_swiss_mismatch',
       '_stage_advanced', '_bracket_order', '_insurance_time', '_guard_rules', '_entry_errors', '_settlement_blockers', '_settlement_split', '_season_rows', '_season_paid',
       'admin_delete_tournament', 'admin_set_stage_teams', 'admin_set_playoff_pairs', 'admin_replace_stage_team', 'admin_clear_stage_results',
       'admin_set_swiss_results', 'admin_set_stage', 'admin_set_jackpot', 'tournament_vip_entrants', 'season_place', 'set_username')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.name not like '\_%' and f.name <> 'tournament_vip_entrants' then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end
$$;
revoke all on function public.season_leaderboard(uuid, integer) from public;
grant execute on function public.season_leaderboard(uuid, integer) to anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    -- журнал самого планировщика: задания раз в минуту иначе копят в нём тысячи строк в день
    perform cron.schedule('pickem-cron-log', '20 4 * * *', $c$delete from cron.job_run_details where end_time < now() - interval '7 days'$c$);
  end if;
end
$$;

notify pgrst, 'reload schema';

-- Редактор SQL покажет этот ответ. Все строки «да» — защита включилась полностью
select 'Журнал входов ведётся' as "Проверка", case when exists (select 1 from pg_trigger where tgname = 'pickem_log_sign_in') then 'да' else 'НЕТ: нет прав на таблицу auth.sessions' end as "Итог"
union all
select 'Второй фактор администратора проверяется', case when (select p.prosrc like '%mfa_factors%' from pg_proc p where p.oid = to_regproc('public._second_factor')) then 'да' else 'НЕТ: нет прав на таблицу auth.mfa_factors' end
union all
select 'Ники не повторяются', coalesce((select 'НЕТ, переименуйте одного и запустите файл ещё раз: ' || string_agg(p.username || ' (' || p.id || ')', ', ' order by lower(p.username), p.created_at)
  from public.profiles p where exists (select 1 from public.profiles o where o.id <> p.id and lower(o.username) = lower(p.username))), 'да');
