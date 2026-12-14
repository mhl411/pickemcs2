-- =====================================================================
-- Кубок $10 000: квартальные (3-месячные) розыгрыши среди VIP-игроков,
-- закрывших хотя бы один турнир Pick'Em на 0 или 1 ошибку.
--
-- Правила (всё считает сервер, клиент только показывает):
--  * Окно розыгрыша: [starts_at, ends_at). Засчитываются турниры, рассчитанные
--    (entry_scores.settled_at) внутри окна. Ошибки — после «Защиты от 1 ошибки»
--    (entry_scores.effective_mistakes), только участие с подпиской (is_club).
--  * Допуск: лучший результат игрока за окно ≤ 1 ошибки и VIP (подписка
--    действует на момент окончания окна / сейчас, если окно ещё идёт).
--  * Фонд = prize_cents (по умолчанию $10 000, гарантирует платформа)
--    + carryover_in_cents (перенос из прошлого квартала).
--  * Делёж по весам: 0 ошибок → weight_zero (по умолчанию 2 доли),
--    1 ошибка → weight_one (1 доля). Доля = floor(фонд × вес / Σ весов).
--  * Нет ни одного претендента → весь фонд переносится в следующий квартал
--    (создаётся автоматически, если его ещё нет). Копейки от округления — туда же.
--    Выплачено + перенесено = фонд: платформа никогда не уходит в минус.
--  * Начисление идемпотентно: розыгрыш блокируется FOR UPDATE, награды —
--    PK (draw_id, user_id), кошелёк — ключ quarter:<draw>:<user>.
-- =====================================================================

alter type public.ledger_kind add value if not exists 'prize_quarter';

create table if not exists public.quarter_draws (
  id                 uuid primary key default gen_random_uuid(),
  title              text not null check (char_length(title) between 1 and 60),
  starts_at          timestamptz not null,
  ends_at            timestamptz not null,
  prize_cents        bigint not null default 1000000 check (prize_cents >= 0),
  carryover_in_cents bigint not null default 0 check (carryover_in_cents >= 0),
  weight_zero        smallint not null default 2 check (weight_zero between 1 and 10),
  weight_one         smallint not null default 1 check (weight_one between 1 and 10),
  carry_unclaimed    boolean not null default true,
  status             text not null default 'scheduled' check (status in ('scheduled', 'settled')),
  settled_at         timestamptz,
  winners            integer not null default 0 check (winners >= 0),
  paid_cents         bigint not null default 0 check (paid_cents >= 0),
  rolled_cents       bigint not null default 0 check (rolled_cents >= 0),
  rolled_to          uuid references public.quarter_draws (id),
  created_at         timestamptz not null default now(),
  check (ends_at > starts_at),
  check (paid_cents + rolled_cents <= prize_cents + carryover_in_cents)
);

create table if not exists public.quarter_awards (
  draw_id     uuid not null references public.quarter_draws (id) on delete restrict,
  user_id     uuid not null references auth.users (id) on delete restrict,
  best_errors smallint not null check (best_errors between 0 and 1),
  results     integer not null check (results > 0),
  weight      smallint not null check (weight > 0),
  amount_cents bigint not null check (amount_cents >= 0),
  credited    boolean not null default false,
  created_at  timestamptz not null default now(),
  primary key (draw_id, user_id)
);

alter table public.quarter_draws enable row level security;
alter table public.quarter_awards enable row level security;
revoke all on public.quarter_draws, public.quarter_awards from anon, authenticated;

-- Начисление: призы кварталов и тиров тоже идут в «выиграно всего»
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
                              + case when p_kind::text in ('prize_grand', 'prize_master', 'prize_season', 'prize_tier', 'prize_quarter')
                                     then p_amount else 0 end,
         updated_at         = now()
   where w.user_id = p_user
  returning w.available_cents into v_balance;

  insert into public.ledger (user_id, kind, amount_cents, balance_after_cents, tournament_id, season_id, idempotency_key, meta)
  values (p_user, p_kind, p_amount, v_balance, p_tournament, p_season, p_key, coalesce(p_meta, '{}'::jsonb));

  return true;
end
$$;
revoke all on function public._wallet_credit(uuid, bigint, public.ledger_kind, text, uuid, uuid, jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------- внутренние
create or replace function public._quarter_phase(p_status text, p_starts timestamptz, p_ends timestamptz)
returns text language sql stable set search_path = ''
as $$
  select case when p_status = 'settled' then 'settled'
              when now() < p_starts then 'upcoming'
              when now() < p_ends then 'active'
              else 'closed' end
$$;

-- VIP на момент p_at: подписка оплачена (активна или отменена, но период ещё идёт)
create or replace function public._quarter_vip(p_user uuid, p_at timestamptz)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.memberships m
     where m.user_id = p_user and m.status in ('active', 'canceled')
       and m.current_period_end is not null and m.current_period_end >= p_at)
    and not exists (select 1 from public.profiles p where p.id = p_user and p.is_banned)
$$;

-- Претенденты розыгрыша: лучший результат ≤ 1 ошибки в окне + VIP
create or replace function public._quarter_qualifiers(p_draw uuid)
returns table (user_id uuid, best_errors integer, results integer, weight integer)
language sql stable security definer set search_path = ''
as $$
  with d as (select * from public.quarter_draws q where q.id = p_draw),
  r as (
    select es.user_id, min(es.effective_mistakes) as best, count(*) as n
      from public.entry_scores es, d
     where es.is_club and es.effective_mistakes <= 1
       and es.settled_at >= d.starts_at and es.settled_at < d.ends_at
     group by es.user_id)
  select r.user_id, r.best::integer, r.n::integer,
         (case when r.best = 0 then d.weight_zero else d.weight_one end)::integer
    from r, d
   where public._quarter_vip(r.user_id, least(now(), d.ends_at))
$$;

-- Делёж фонда по весам: доля = floor(фонд × вес / Σ весов); остаток — в перенос
create or replace function public._quarter_share(p_pool bigint, p_weight integer, p_total_weight integer)
returns bigint language sql immutable set search_path = ''
as $$
  select case when coalesce(p_total_weight, 0) <= 0 then 0::bigint
              else floor(p_pool::numeric * p_weight / p_total_weight)::bigint end
$$;

create or replace function public._quarter_json(d public.quarter_draws)
returns jsonb language sql stable security definer set search_path = ''
as $$
  with q as (select * from public._quarter_qualifiers(d.id))
  select jsonb_build_object(
    'id', d.id, 'title', d.title, 'starts_at', d.starts_at, 'ends_at', d.ends_at,
    'status', d.status, 'phase', public._quarter_phase(d.status, d.starts_at, d.ends_at),
    'prize_cents', d.prize_cents, 'carryover_in_cents', d.carryover_in_cents,
    'pool_cents', d.prize_cents + d.carryover_in_cents,
    'weight_zero', d.weight_zero, 'weight_one', d.weight_one, 'carry_unclaimed', d.carry_unclaimed,
    'settled_at', d.settled_at, 'winners', d.winners, 'paid_cents', d.paid_cents,
    'rolled_cents', d.rolled_cents, 'rolled_to', d.rolled_to,
    -- после расчёта — фактические победители, до — живые претенденты
    'zero_count', case when d.status = 'settled'
                       then (select count(*) from public.quarter_awards a where a.draw_id = d.id and a.best_errors = 0)
                       else (select count(*) from q where q.best_errors = 0) end,
    'one_count',  case when d.status = 'settled'
                       then (select count(*) from public.quarter_awards a where a.draw_id = d.id and a.best_errors = 1)
                       else (select count(*) from q where q.best_errors = 1) end,
    'total_weight', case when d.status = 'settled'
                         then (select coalesce(sum(a.weight), 0) from public.quarter_awards a where a.draw_id = d.id)
                         else (select coalesce(sum(q.weight), 0) from q) end)
$$;

-- ---------------------------------------------------------------- публичное
-- Текущий розыгрыш (ближайший нерассчитанный), личный статус игрока и итог прошлого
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

-- ---------------------------------------------------------------- админ
create or replace function public.admin_list_quarter_draws()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  perform public._require_admin();
  return coalesce((select jsonb_agg(public._quarter_json(q) order by q.starts_at desc) from public.quarter_draws q), '[]'::jsonb);
end
$$;

create or replace function public.admin_save_quarter_draw(p jsonb)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_starts timestamptz := (p ->> 'starts_at')::timestamptz;
  v_ends timestamptz := (p ->> 'ends_at')::timestamptz;
  v_cur public.quarter_draws;
begin
  perform public._require_admin();
  if v_starts is null or v_ends is null or v_ends <= v_starts or coalesce(char_length(p ->> 'title'), 0) not between 1 and 60
     or coalesce((p ->> 'prize_cents')::bigint, 0) < 0
     or coalesce((p ->> 'weight_zero')::int, 2) not between 1 and 10 or coalesce((p ->> 'weight_one')::int, 1) not between 1 and 10 then
    raise exception 'INVALID_INPUT';
  end if;
  if exists (select 1 from public.quarter_draws q
              where q.id is distinct from v_id and q.starts_at < v_ends and v_starts < q.ends_at) then
    raise exception 'QUARTER_OVERLAP';
  end if;

  if v_id is null then
    insert into public.quarter_draws (title, starts_at, ends_at, prize_cents, weight_zero, weight_one, carry_unclaimed)
    values (p ->> 'title', v_starts, v_ends, coalesce((p ->> 'prize_cents')::bigint, 1000000),
            coalesce((p ->> 'weight_zero')::smallint, 2), coalesce((p ->> 'weight_one')::smallint, 1),
            coalesce((p ->> 'carry_unclaimed')::boolean, true))
    returning id into v_id;
  else
    select * into v_cur from public.quarter_draws q where q.id = v_id for update;
    if v_cur.id is null then raise exception 'QUARTER_NOT_FOUND'; end if;
    if v_cur.status = 'settled' then raise exception 'QUARTER_SETTLED'; end if;
    update public.quarter_draws q
       set title = p ->> 'title', starts_at = v_starts, ends_at = v_ends,
           prize_cents = coalesce((p ->> 'prize_cents')::bigint, q.prize_cents),
           weight_zero = coalesce((p ->> 'weight_zero')::smallint, q.weight_zero),
           weight_one = coalesce((p ->> 'weight_one')::smallint, q.weight_one),
           carry_unclaimed = coalesce((p ->> 'carry_unclaimed')::boolean, q.carry_unclaimed)
     where q.id = v_id;
  end if;
  perform public._audit('quarter_save', 'quarter_draws', v_id, p);
  return v_id;
end
$$;

-- Претенденты (до расчёта) или победители (после) с ожидаемой/фактической долей
create or replace function public.admin_quarter_qualifiers(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  d public.quarter_draws;
  v_total integer;
begin
  perform public._require_admin();
  select * into d from public.quarter_draws q where q.id = p_id;
  if d.id is null then raise exception 'QUARTER_NOT_FOUND'; end if;
  if d.status = 'settled' then
    return coalesce((select jsonb_agg(jsonb_build_object(
        'user_id', a.user_id, 'username', p.username, 'best_errors', a.best_errors, 'results', a.results,
        'weight', a.weight, 'amount_cents', a.amount_cents, 'credited', a.credited) order by a.best_errors, a.amount_cents desc, p.username)
      from public.quarter_awards a join public.profiles p on p.id = a.user_id where a.draw_id = d.id), '[]'::jsonb);
  end if;
  select coalesce(sum(q.weight), 0) into v_total from public._quarter_qualifiers(d.id) q;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'user_id', q.user_id, 'username', p.username, 'best_errors', q.best_errors, 'results', q.results,
      'weight', q.weight, 'amount_cents', public._quarter_share(d.prize_cents + d.carryover_in_cents, q.weight, v_total),
      'credited', false) order by q.best_errors, p.username)
    from public._quarter_qualifiers(d.id) q join public.profiles p on p.id = q.user_id), '[]'::jsonb);
end
$$;

-- Фиксация розыгрыша: одна транзакция, FOR UPDATE, повторный вызов ничего не начисляет
create or replace function public.admin_settle_quarter_draw(p_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  d public.quarter_draws;
  v_pool bigint;
  v_total integer;
  v_paid bigint := 0;
  v_winners integer := 0;
  v_rest bigint;
  v_next uuid := null;
  r record;
  v_amount bigint;
  v_start timestamptz;
begin
  perform public._require_admin();
  select * into d from public.quarter_draws q where q.id = p_id for update;
  if d.id is null then raise exception 'QUARTER_NOT_FOUND'; end if;
  if d.status = 'settled' then
    return jsonb_build_object('already_settled', true, 'winners', d.winners, 'paid_cents', d.paid_cents,
                              'rolled_cents', d.rolled_cents, 'rolled_to', d.rolled_to);
  end if;
  if now() < d.ends_at then raise exception 'QUARTER_NOT_FINISHED'; end if;

  v_pool := d.prize_cents + d.carryover_in_cents;
  select coalesce(sum(q.weight), 0) into v_total from public._quarter_qualifiers(d.id) q;

  for r in select q.* from public._quarter_qualifiers(d.id) q order by q.user_id loop
    v_amount := public._quarter_share(v_pool, r.weight, v_total);
    insert into public.quarter_awards (draw_id, user_id, best_errors, results, weight, amount_cents, credited)
    values (d.id, r.user_id, r.best_errors, r.results, r.weight, v_amount,
            public._wallet_credit(r.user_id, v_amount, 'prize_quarter', 'quarter:' || d.id || ':' || r.user_id, null, null,
                                  jsonb_build_object('draw_id', d.id, 'title', d.title, 'best_errors', r.best_errors)));
    v_paid := v_paid + v_amount;
    v_winners := v_winners + 1;
  end loop;

  if v_paid > v_pool then raise exception 'QUARTER_OVERPAY'; end if;   -- предохранитель: не может сработать при floor-долях
  v_rest := v_pool - v_paid;

  -- нет претендентов / копейки округления → в следующий квартал (создаётся при необходимости)
  if v_rest > 0 and d.carry_unclaimed then
    select q.id into v_next from public.quarter_draws q
     where q.status = 'scheduled' and q.id <> d.id and q.starts_at >= d.ends_at - interval '1 day'
     order by q.starts_at limit 1 for update;
    if v_next is null then
      -- новый квартал встаёт сразу после последнего существующего — без пересечений окон
      v_start := greatest(d.ends_at, (select max(q.ends_at) from public.quarter_draws q));
      insert into public.quarter_draws (title, starts_at, ends_at, prize_cents, weight_zero, weight_one, carry_unclaimed)
      values ('Q' || extract(quarter from v_start)::int || ' ' || extract(year from v_start)::int,
              v_start, v_start + interval '3 months', d.prize_cents, d.weight_zero, d.weight_one, d.carry_unclaimed)
      returning id into v_next;
    end if;
    update public.quarter_draws q set carryover_in_cents = q.carryover_in_cents + v_rest where q.id = v_next;
  else
    v_rest := case when d.carry_unclaimed then v_rest else 0 end;
  end if;

  update public.quarter_draws q
     set status = 'settled', settled_at = now(), winners = v_winners, paid_cents = v_paid,
         rolled_cents = case when v_next is null then 0 else v_rest end, rolled_to = v_next
   where q.id = d.id;

  perform public._audit('quarter_settle', 'quarter_draws', d.id,
    jsonb_build_object('pool', v_pool, 'winners', v_winners, 'paid', v_paid, 'rolled', v_rest, 'next', v_next));
  return jsonb_build_object('already_settled', false, 'winners', v_winners, 'paid_cents', v_paid,
                            'rolled_cents', case when v_next is null then 0 else v_rest end, 'rolled_to', v_next, 'pool_cents', v_pool);
end
$$;

revoke all on function public._quarter_phase(text, timestamptz, timestamptz), public._quarter_vip(uuid, timestamptz),
  public._quarter_qualifiers(uuid), public._quarter_share(bigint, integer, integer), public._quarter_json(public.quarter_draws)
  from public, anon, authenticated;
revoke all on function public.get_quarter_draw(), public.admin_list_quarter_draws(), public.admin_save_quarter_draw(jsonb),
  public.admin_quarter_qualifiers(uuid), public.admin_settle_quarter_draw(uuid) from public;
grant execute on function public.get_quarter_draw() to anon, authenticated;
grant execute on function public.admin_list_quarter_draws(), public.admin_save_quarter_draw(jsonb),
  public.admin_quarter_qualifiers(uuid), public.admin_settle_quarter_draw(uuid) to authenticated;

-- Текущий квартал создаётся сразу (фонд $10 000), если розыгрышей ещё нет
insert into public.quarter_draws (title, starts_at, ends_at)
select 'Q' || extract(quarter from now())::int || ' ' || extract(year from now())::int,
       date_trunc('quarter', now()), date_trunc('quarter', now()) + interval '3 months'
 where not exists (select 1 from public.quarter_draws);
