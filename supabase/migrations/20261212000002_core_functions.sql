-- =====================================================================
-- CS2 Pick'Em Club — 0002: служебные функции и триггеры
-- Все функции: security definer + пустой search_path (защита от подмены объектов).
-- =====================================================================

-- ---------------------------------------------------------------------
-- Доступ и статусы
-- ---------------------------------------------------------------------
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.admins a where a.user_id = auth.uid()) $$;

create or replace function public.club_grace()
returns interval language sql stable security definer set search_path = ''
as $$
  select make_interval(days => coalesce((select s.renewal_grace_days from public.club_settings s where s.id = 1), 3))
$$;

-- Активная клубная подписка на момент p_at (по оплаченным периодам + льготный срок продления)
create or replace function public.has_club_access(p_user uuid, p_at timestamptz default now())
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
           select 1 from public.subscription_payments sp
           where sp.user_id = p_user
             and sp.period_start <= p_at
             and sp.period_end + public.club_grace() > p_at)
     and not exists (select 1 from public.profiles p where p.id = p_user and p.is_banned)
$$;

-- Текущий клубный ранг по непрерывной выслуге (null — нет активной подписки)
create or replace function public.effective_tier(p_user uuid)
returns public.tenure_tier language sql stable security definer set search_path = ''
as $$
  select case
    when not public.has_club_access(p_user, now()) then null
    else coalesce(
      (select t.tier
         from public.tenure_tiers t
         join public.memberships m on m.user_id = p_user and m.status = 'active'
        where t.min_months <= greatest(m.streak_months, 1)
        order by t.min_months desc
        limit 1),
      'contender'::public.tenure_tier)
  end
$$;

create or replace function public.has_vip_access(p_user uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select coalesce((select t.vip_access from public.tenure_tiers t
                    where t.tier = public.effective_tier(p_user)), false)
$$;

create or replace function public.stage_is_locked(p_stage public.stages)
returns boolean language sql stable set search_path = ''
as $$ select p_stage.status in ('locked', 'settled') or now() >= p_stage.lock_at $$;

-- ---------------------------------------------------------------------
-- Аудит и кошелёк (внутренние — без GRANT пользователям)
-- ---------------------------------------------------------------------
create or replace function public._audit(p_action text, p_entity text, p_entity_id uuid, p_payload jsonb default '{}'::jsonb)
returns void language sql security definer set search_path = ''
as $$
  insert into public.audit_log (actor, action, entity, entity_id, payload)
  values (auth.uid(), p_action, p_entity, p_entity_id, coalesce(p_payload, '{}'::jsonb))
$$;

-- Идемпотентное начисление: повторный вызов с тем же ключом ничего не меняет
create or replace function public._wallet_credit(
  p_user uuid, p_amount bigint, p_kind public.ledger_kind, p_key text,
  p_tournament uuid default null, p_season uuid default null, p_meta jsonb default '{}'::jsonb)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  v_balance bigint;
begin
  if p_amount is null or p_amount <= 0 then
    return false;
  end if;

  insert into public.wallets (user_id) values (p_user) on conflict (user_id) do nothing;
  perform 1 from public.wallets w where w.user_id = p_user for update;

  if exists (select 1 from public.ledger l where l.idempotency_key = p_key) then
    return false;
  end if;

  update public.wallets w
     set available_cents    = w.available_cents + p_amount,
         lifetime_won_cents = w.lifetime_won_cents
                              + case when p_kind in ('prize_grand', 'prize_master', 'prize_season') then p_amount else 0 end,
         updated_at         = now()
   where w.user_id = p_user
  returning w.available_cents into v_balance;

  insert into public.ledger (user_id, kind, amount_cents, balance_after_cents, tournament_id, season_id, idempotency_key, meta)
  values (p_user, p_kind, p_amount, v_balance, p_tournament, p_season, p_key, coalesce(p_meta, '{}'::jsonb));

  return true;
end
$$;

-- ---------------------------------------------------------------------
-- Новый пользователь: профиль, привязки, кошелёк, членство
-- ---------------------------------------------------------------------
create or replace function public._handle_new_user()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.profiles (id, username)
  values (new.id, 'player_' || right(replace(new.id::text, '-', ''), 12))
  on conflict (id) do nothing;
  insert into public.account_links (user_id) values (new.id) on conflict do nothing;
  insert into public.wallets (user_id)       values (new.id) on conflict do nothing;
  insert into public.memberships (user_id)   values (new.id) on conflict do nothing;
  return new;
end
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public._handle_new_user();

-- ---------------------------------------------------------------------
-- Новый турнир: автоматически создаются 3 этапа и пустая сетка плей-офф
-- ---------------------------------------------------------------------
create or replace function public._tournament_bootstrap()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.stages (tournament_id, ord, kind, name, lock_at) values
    (new.id, 1, 'swiss',    'Stage 1: Opening',     new.starts_at),
    (new.id, 2, 'swiss',    'Stage 2: Elimination', new.starts_at + interval '4 days'),
    (new.id, 3, 'playoffs', 'Stage 3: Playoffs',    new.starts_at + interval '8 days');

  insert into public.playoff_matches (stage_id, round, slot)
  select s.id, r.round, r.slot
    from public.stages s
   cross join (values (1, 1), (1, 2), (1, 3), (1, 4), (2, 1), (2, 2), (3, 1)) as r (round, slot)
   where s.tournament_id = new.id and s.ord = 3;

  return new;
end
$$;

create trigger tournament_bootstrap
  after insert on public.tournaments
  for each row execute function public._tournament_bootstrap();

-- ---------------------------------------------------------------------
-- Плей-офф: победитель уходит в следующий раунд, устаревшие исходы сбрасываются
-- ---------------------------------------------------------------------
create or replace function public._playoff_sanitize()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if new.winner is not null and new.winner is distinct from new.team_a and new.winner is distinct from new.team_b then
    new.winner := null;
  end if;
  return new;
end
$$;

create trigger playoff_sanitize
  before update on public.playoff_matches
  for each row execute function public._playoff_sanitize();

create or replace function public._playoff_propagate()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_next_round smallint := new.round + 1;
  v_next_slot  smallint := (new.slot + 1) / 2;
begin
  if new.round >= 3 then
    return new;
  end if;

  if new.slot % 2 = 1 then
    update public.playoff_matches m
       set team_a = new.winner
     where m.stage_id = new.stage_id and m.round = v_next_round and m.slot = v_next_slot
       and m.team_a is distinct from new.winner;
  else
    update public.playoff_matches m
       set team_b = new.winner
     where m.stage_id = new.stage_id and m.round = v_next_round and m.slot = v_next_slot
       and m.team_b is distinct from new.winner;
  end if;
  return new;
end
$$;

create trigger playoff_propagate
  after update on public.playoff_matches
  for each row
  when (old.winner is distinct from new.winner)
  execute function public._playoff_propagate();

-- ---------------------------------------------------------------------
-- Защита: после расчёта турнира его результаты менять нельзя
-- ---------------------------------------------------------------------
create or replace function public._guard_settled()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_row        jsonb := to_jsonb(case when tg_op = 'DELETE' then old else new end);
  v_tournament uuid;
begin
  if tg_table_name = 'bonus_questions' then
    v_tournament := (v_row ->> 'tournament_id')::uuid;
  elsif tg_table_name = 'bonus_options' then
    select q.tournament_id into v_tournament from public.bonus_questions q where q.id = (v_row ->> 'question_id')::uuid;
  else
    select s.tournament_id into v_tournament from public.stages s where s.id = (v_row ->> 'stage_id')::uuid;
  end if;

  if exists (select 1 from public.tournaments t where t.id = v_tournament and t.settled_at is not null) then
    raise exception 'TOURNAMENT_SETTLED' using hint = 'Результаты рассчитанного турнира заблокированы';
  end if;

  if tg_table_name = 'stage_teams' and tg_op = 'DELETE' then
    if exists (select 1 from public.swiss_picks p
                where p.stage_id = (v_row ->> 'stage_id')::uuid and p.team_id = (v_row ->> 'team_id')::uuid) then
      raise exception 'TEAM_HAS_PICKS' using hint = 'На эту команду уже есть прогнозы пользователей';
    end if;
  end if;

  return case when tg_op = 'DELETE' then old else new end;
end
$$;

create trigger guard_settled before insert or update or delete on public.swiss_results
  for each row execute function public._guard_settled();
create trigger guard_settled before insert or update or delete on public.stage_teams
  for each row execute function public._guard_settled();
create trigger guard_settled before update on public.playoff_matches
  for each row execute function public._guard_settled();
create trigger guard_settled before update or delete on public.bonus_questions
  for each row execute function public._guard_settled();
create trigger guard_settled before insert or update or delete on public.bonus_options
  for each row execute function public._guard_settled();

-- Верный ответ бонуса должен принадлежать этому вопросу
create or replace function public._bonus_validate()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.correct_option_id is not null and not exists (
       select 1 from public.bonus_options o where o.id = new.correct_option_id and o.question_id = new.id) then
    raise exception 'OPTION_NOT_IN_QUESTION';
  end if;
  return new;
end
$$;

create trigger bonus_validate
  before insert or update of correct_option_id on public.bonus_questions
  for each row execute function public._bonus_validate();

-- ---------------------------------------------------------------------
-- Плановые задачи (pg_cron): блокировка этапов, истечение подписок
-- ---------------------------------------------------------------------
create or replace function public.lock_due_stages()
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  v_count integer;
begin
  update public.stages s set status = 'locked'
   where s.status in ('draft', 'open') and s.lock_at <= now();
  get diagnostics v_count = row_count;
  return v_count;
end
$$;

create or replace function public.expire_memberships()
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  v_count integer;
begin
  update public.memberships m
     set status = 'expired', streak_months = 0, streak_started_at = null, updated_at = now()
   where m.status in ('active', 'canceled')
     and m.current_period_end + public.club_grace() < now();
  get diagnostics v_count = row_count;
  return v_count;
end
$$;
