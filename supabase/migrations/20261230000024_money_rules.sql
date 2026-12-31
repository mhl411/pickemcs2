-- =====================================================================
-- 0024 — деньги: подписка, оплата, кубок, выплаты
--
--   1. Оплаченные дни не пропадают: покупка после отмены и смена тарифа прибавляют срок, а не заменяют его.
--      Pro оплачен отдельным сроком (memberships.pro_until): обычная подписка его не отнимает,
--      а один месяц Pro не превращает в Pro весь остаток.
--   2. Оплата: срок и цена берутся из намерения, созданного сервером; смена провайдера создаёт новое намерение;
--      повторное списание по той же подписке продлевает её; повтор события ничего не меняет.
--   3. Все события провайдера идут через одну функцию handle_payment_event — в одной транзакции.
--   4. Кубок: право на приз — подписка в день окончания квартала, а не в день, когда нажали «Рассчитать».
--      Следующий квартал создаётся всегда.
--   5. Реквизиты: использованный кошелёк можно убрать; EQ… и UQ… одного кошелька TON — один адрес.
--   6. Steam: неподтверждённая привязка не мешает настоящему владельцу; админ может отвязать.
--   7. Просроченные подписки закрываются по расписанию.
--
-- Можно запускать повторно. Порядок: после 0023. Если функция club-webhook уже развёрнута, сразу после этой миграции
-- разверните её заново: старая версия вызывает удалённую запись платежа с периодом.
-- =====================================================================

do $$
begin
  if to_regclass('public.sign_in_log') is null then raise exception 'Сначала запустите миграцию 0023, потом эту'; end if;
end
$$;

-- ---------------------------------------------------------------------
-- 1. Подписка: срок, уровень, выслуга
-- ---------------------------------------------------------------------
alter table public.memberships add column if not exists pro_until timestamptz;
comment on column public.memberships.pro_until is 'До какого момента оплачен уровень Pro. current_period_end — конец всей подписки, он не раньше';
update public.memberships m
   set pro_until = m.current_period_end
  from public.subscription_plans sp
 where sp.id = m.plan_id and sp.level = 'pro' and m.pro_until is null and m.current_period_end is not null;

-- платёж помнит своё намерение (то есть подписку у провайдера) и время оплаты
alter table public.subscription_payments add column if not exists intent_id uuid references public.payment_intents (id) on delete set null;
alter table public.subscription_payments add column if not exists paid_at timestamptz;
update public.subscription_payments sp set intent_id = pi.id from public.payment_intents pi where pi.payment_id = sp.id and sp.intent_id is null;
create index if not exists subscription_payments_intent_idx on public.subscription_payments (intent_id);

-- уровень действует и в льготные дни — как и сам доступ (has_club_access)
create or replace function public.plan_level(p_user uuid)
returns text language sql stable security definer set search_path = ''
as $$
  select coalesce((
    select case
             when m.pro_until > now()
               or (m.pro_until >= m.current_period_end and m.pro_until + public.club_grace() > now()) then 'pro'
             when m.current_period_end + public.club_grace() > now() then 'base'
           end
      from public.memberships m
     where m.user_id = p_user and m.status in ('active', 'canceled')
  ), 'free')
$$;

-- Начало нового оплаченного периода: сразу после уже оплаченного, иначе — момент оплаты.
-- Строка подписки блокируется: два подтверждения одновременно не получат один и тот же период
create or replace function public._next_period_start(p_user uuid, p_paid_at timestamptz default null)
returns timestamptz language plpgsql security definer set search_path = ''
as $$
declare
  v_m  public.memberships%rowtype;
  v_at timestamptz := least(coalesce(p_paid_at, now()), now());
begin
  insert into public.memberships (user_id) values (p_user) on conflict (user_id) do nothing;
  select * into v_m from public.memberships m where m.user_id = p_user for update;
  -- отмена выключает продление и выслугу, но не отбирает оплаченные дни
  if v_m.current_period_end > v_at then return v_m.current_period_end; end if;
  return v_at;
end
$$;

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
  v_running    boolean;
  v_months     integer;
  v_streak     integer;
  v_started    timestamptz;
  v_from       timestamptz := least(p_period_start, now());
  v_end        timestamptz;
  v_pro        timestamptz;
  v_pct        numeric;
  v_contrib    bigint := 0;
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

  v_running := v_m.status in ('active', 'canceled') and v_m.current_period_end > now();
  -- выслуга продолжается, только если подписка не отменялась и продление пришло в льготный срок
  -- «expired» с непустым стажем: плановая задача прошла раньше, чем пришёл вебхук о вовремя сделанной оплате
  v_continuous := (v_m.status = 'active' or (v_m.status = 'expired' and v_m.streak_months > 0))
                  and v_m.current_period_end is not null
                  and v_m.current_period_end + public.club_grace() + interval '1 day' >= p_period_start;   -- 31 января → 28 февраля → 31 марта

  -- сколько месяцев оплачено: по самому периоду (тариф могли изменить, пока шла оплата)
  v_months := greatest(1, round(extract(epoch from p_period_end - p_period_start) / 2629746)::integer);
  if v_continuous then
    v_streak  := v_m.streak_months + v_months;
    v_started := v_m.streak_started_at;
  else
    v_streak  := v_months;
    v_started := v_from;
  end if;

  v_end := greatest(coalesce(case when v_running then v_m.current_period_end end, p_period_end), p_period_end);
  v_pro := v_m.pro_until;
  if v_plan.level = 'pro' then                          -- Pro начинается сразу, оплаченные обычные дни идут после него
    v_pro := least(greatest(coalesce(v_m.pro_until, v_from), v_from) + (p_period_end - p_period_start), v_end);
  end if;

  insert into public.subscription_payments (user_id, plan_id, provider, provider_ref, amount_cents, currency, period_start, period_end)
  values (p_user, v_plan.id, p_provider, p_provider_ref, p_amount_cents, p_currency, p_period_start, p_period_end)
  returning id into v_payment;

  update public.memberships m
     set status = 'active', plan_id = v_plan.id, streak_months = v_streak, streak_started_at = v_started,
         current_period_start = case when v_running and m.current_period_start is not null then m.current_period_start else v_from end,
         current_period_end = v_end, pro_until = v_pro, canceled_at = null, updated_at = now()
   where m.user_id = p_user;

  -- отчисление в ближайший обычный турнир; если его нет — в сезонный фонд. Подписка, выданная админом, денег не приносит
  select coalesce(cs.pool_contribution_pct, 0) into v_pct from public.club_settings cs where cs.id = 1;
  if p_provider <> 'manual' then v_contrib := floor(p_amount_cents * coalesce(v_pct, 0) / 100); end if;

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
                            'continuous', v_continuous, 'contribution_cents', v_contrib, 'period_end', v_end);
end
$$;

-- отменить можно только действующую подписку: строка со старым сроком — уже не подписка
create or replace function public._cancel_membership(p_user uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_prev integer;
begin
  select m.streak_months into v_prev from public.memberships m where m.user_id = p_user for update;
  update public.memberships m
     set status = 'canceled', streak_months = 0, streak_started_at = null, canceled_at = now(),
         auto_renew = false, updated_at = now()
   where m.user_id = p_user and m.status = 'active' and m.current_period_end + public.club_grace() > now();
  if not found then raise exception 'NO_ACTIVE_SUBSCRIPTION'; end if;
  perform public._audit('subscription_cancel', 'membership', p_user, jsonb_build_object('previous_streak', v_prev));
  return jsonb_build_object('canceled', true, 'previous_streak', v_prev);
end
$$;

-- стаж не стираем (игроку его не показываем): опоздавший вебхук о вовремя сделанной оплате его продолжит
create or replace function public.expire_memberships()
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  v_count integer;
begin
  update public.memberships m
     set status = 'expired', updated_at = now()
   where m.status in ('active', 'canceled') and m.current_period_end + public.club_grace() < now();
  get diagnostics v_count = row_count;
  return v_count;
end
$$;

-- p_request_id — номер нажатия «Выдать»: двойной клик не выдаст два периода
drop function if exists public.admin_grant_subscription(uuid, text, text);
create or replace function public.admin_grant_subscription(p_user uuid, p_plan_code text, p_note text default null, p_request_id uuid default null)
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
  if not exists (select 1 from public.profiles p where p.id = p_user) then raise exception 'USER_NOT_FOUND'; end if;

  v_start := public._next_period_start(p_user);
  v_res := public._apply_subscription_payment(
    p_user, p_plan_code, 'manual', coalesce(p_request_id, gen_random_uuid())::text, v_plan.price_cents, v_plan.currency,
    v_start, v_start + make_interval(months => v_plan.period_months));
  if not (v_res ->> 'duplicate')::boolean then
    perform public._audit('admin_grant_subscription', 'membership', p_user, jsonb_build_object('note', p_note, 'plan', p_plan_code));
  end if;
  return v_res;
end
$$;

-- ---------------------------------------------------------------------
-- 2. Оплата
-- ---------------------------------------------------------------------
alter table public.payment_intents add column if not exists period_months integer;
-- провайдер закрыл автоплатёж по этому намерению: списаний по нему больше не ждём
alter table public.payment_intents add column if not exists closed_at timestamptz;
update public.payment_intents pi set period_months = sp.period_months
  from public.subscription_plans sp where sp.id = pi.plan_id and pi.period_months is null;

create or replace function public.create_payment_intent(p_plan_code text, p_method text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid    uuid := auth.uid();
  v_plan   public.subscription_plans%rowtype;
  v_method public.payment_methods%rowtype;
  v_intent public.payment_intents%rowtype;
  v_url    text;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode = '28000'; end if;
  if exists (select 1 from public.profiles p where p.id = v_uid and p.is_banned) then
    raise exception 'ACCOUNT_BANNED';
  end if;

  select * into v_plan from public.subscription_plans sp where sp.code = p_plan_code and sp.is_active;
  if not found then raise exception 'PLAN_NOT_FOUND'; end if;

  select * into v_method from public.payment_methods pm where pm.code = p_method;
  if not found or not v_method.is_enabled or v_method.provider is null or v_method.checkout_url is null then
    raise exception 'PAYMENT_METHOD_UNAVAILABLE';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('intent:' || v_uid::text, 0));
  -- просроченные намерения пользователя закрываем
  update public.payment_intents pi set status = 'expired', updated_at = now()
   where pi.user_id = v_uid and pi.status = 'pending' and pi.expires_at <= now();

  -- повторное нажатие «Оплатить» не плодит намерения. Условия те же, провайдер тот же и время на оплату ещё есть
  select * into v_intent from public.payment_intents pi
   where pi.user_id = v_uid and pi.status = 'pending' and pi.plan_id = v_plan.id
     and pi.method_code = v_method.code and pi.provider = v_method.provider
     and pi.amount_cents = v_plan.price_cents and pi.currency = v_plan.currency and pi.period_months = v_plan.period_months
     and pi.expires_at > now() + interval '15 minutes'
   order by pi.created_at desc limit 1;

  if not found then
    if (select count(*) from public.payment_intents pi
         where pi.user_id = v_uid and pi.created_at > now() - interval '1 hour') >= 10 then
      raise exception 'TOO_MANY_PAYMENT_ATTEMPTS';
    end if;
    insert into public.payment_intents (user_id, plan_id, method_code, amount_cents, currency, provider, period_months)
    values (v_uid, v_plan.id, v_method.code, v_plan.price_cents, v_plan.currency, v_method.provider, v_plan.period_months)
    returning * into v_intent;
  end if;

  v_url := v_method.checkout_url;
  if position('{intent_id}' in v_url) = 0 then
    v_url := v_url || case when position('?' in v_url) > 0 then '&' else '?' end || 'intent_id={intent_id}&method={method}';
  end if;
  v_url := replace(replace(replace(replace(replace(replace(v_url,
             '{intent_id}', v_intent.id::text),
             '{amount_cents}', v_intent.amount_cents::text),
             '{amount}', to_char(v_intent.amount_cents / 100.0, 'FM999999990.00')),
             '{currency}', v_intent.currency),
             '{plan}', v_plan.code),
             '{method}', v_method.code);

  return jsonb_build_object('intent_id', v_intent.id, 'amount_cents', v_intent.amount_cents,
                            'currency', v_intent.currency, 'checkout_url', v_url);
end
$$;

-- p_paid_at — время оплаты по данным провайдера: подтверждение может прийти позже, а право на приз считается по оплате
drop function if exists public.confirm_payment_intent(uuid, text, text, bigint, text);
create or replace function public.confirm_payment_intent(p_intent uuid, p_provider text, p_provider_ref text,
                                                         p_amount_cents bigint, p_currency text, p_paid_at timestamptz default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_i       public.payment_intents%rowtype;
  v_plan    public.subscription_plans%rowtype;
  v_m       public.memberships%rowtype;
  v_months  integer;
  v_start   timestamptz;
  v_paid    timestamptz;
  v_known   uuid;
  v_renewal boolean := false;
  v_rec     boolean;
  v_res     jsonb;
begin
  if coalesce(p_provider_ref, '') = '' or coalesce(p_provider, '') = '' or p_amount_cents is null or coalesce(p_currency, '') = '' then
    raise exception 'BAD_PAYLOAD';
  end if;

  select * into v_i from public.payment_intents pi where pi.id = p_intent for update;
  if not found then raise exception 'PAYMENT_INTENT_NOT_FOUND'; end if;
  if v_i.provider <> p_provider then raise exception 'PROVIDER_MISMATCH'; end if;

  -- этот платёж уже засчитан — по этому намерению или по другому
  select sp.id into v_known from public.subscription_payments sp where sp.provider = p_provider and sp.provider_ref = p_provider_ref;
  if found then
    return jsonb_build_object('intent_id', v_i.id, 'ok', true, 'payment_id', v_known, 'duplicate', true);
  end if;

  select * into v_plan from public.subscription_plans sp where sp.id = v_i.plan_id;
  v_months := coalesce(v_i.period_months, v_plan.period_months);
  select coalesce(pm.recurring, false) and v_plan.auto_renew into v_rec from public.payment_methods pm where pm.code = v_i.method_code;
  v_rec := coalesce(v_rec, false);

  -- время оплаты неизвестно → сейчас, а не день создания намерения
  v_paid := least(case when p_paid_at is null then now() else greatest(p_paid_at, v_i.created_at) end, now());

  if v_i.status = 'paid' then
    -- новое списание по той же подписке: принимаем, если с прошлого прошло не меньше половины периода.
    -- Разовый способ или слишком рано — это повтор или лишний платёж, его разбирает админ
    if not v_rec or exists (select 1 from public.subscription_payments sp where sp.intent_id = v_i.id
                               and v_paid > coalesce(sp.paid_at, sp.created_at) - make_interval(days => v_months * 15)
                               and v_paid < coalesce(sp.paid_at, sp.created_at) + make_interval(days => v_months * 15)) then
      perform public._audit('payment_repeat', 'payment_intents', v_i.id,
        jsonb_build_object('user_id', v_i.user_id, 'provider', p_provider, 'ref', p_provider_ref, 'amount_cents', p_amount_cents, 'currency', p_currency));
      return jsonb_build_object('intent_id', v_i.id, 'ok', true, 'payment_id', v_i.payment_id, 'duplicate', true);
    end if;
    v_renewal := true;
  end if;

  -- сумма и валюта должны совпасть с намерением (их задал сервер, не клиент)
  if p_amount_cents <> v_i.amount_cents or upper(p_currency) <> upper(v_i.currency) then
    if not v_renewal then
      update public.payment_intents pi
         set status = 'failed', failure = 'AMOUNT_MISMATCH', provider_ref = p_provider_ref, updated_at = now()
       where pi.id = v_i.id;
    end if;
    perform public._audit('payment_amount_mismatch', 'payment_intents', v_i.id,
      jsonb_build_object('user_id', v_i.user_id, 'intent', v_i.id, 'provider', p_provider, 'ref', p_provider_ref,
                         'expected', v_i.amount_cents, 'amount_cents', p_amount_cents, 'currency', p_currency));
    return jsonb_build_object('intent_id', v_i.id, 'ok', false, 'error', 'AMOUNT_MISMATCH');
  end if;

  -- оплаченный период стыкуется с текущим (досрочное продление не теряет дни)
  select * into v_m from public.memberships m where m.user_id = v_i.user_id;
  v_start := public._next_period_start(v_i.user_id, v_paid);
  v_res := public._apply_subscription_payment(v_i.user_id, v_plan.code, p_provider, p_provider_ref,
             p_amount_cents, upper(p_currency), v_start, v_start + make_interval(months => v_months));

  update public.subscription_payments sp set intent_id = v_i.id, paid_at = v_paid where sp.id = (v_res ->> 'payment_id')::uuid;

  if v_renewal then
    update public.payment_intents pi set closed_at = null, updated_at = now() where pi.id = v_i.id and pi.closed_at < v_paid;   -- списывают снова
    -- игрок выключил автопродление, а списание пришло: дни засчитаны, продление не включаем, админ видит предупреждение
    if not v_m.auto_renew then
      perform public._audit('charge_after_cancel', 'payment_intents', v_i.id,
        jsonb_build_object('user_id', v_i.user_id, 'provider', p_provider, 'ref', p_provider_ref, 'amount_cents', p_amount_cents, 'currency', p_currency));
    end if;
  else
    update public.payment_intents pi
       set status = 'paid', provider_ref = p_provider_ref, payment_id = (v_res ->> 'payment_id')::uuid,
           failure = null, updated_at = now()
     where pi.id = v_i.id;
    -- регулярное продление: только тариф с автопродлением + способ, который умеет повторные списания
    -- разовый платёж поверх действующей подписки с карты её продление не отменяет
    update public.memberships m set auto_renew = v_rec or (coalesce(v_m.status = 'active', false) and m.auto_renew), updated_at = now() where m.user_id = v_i.user_id;
  end if;

  return jsonb_build_object('intent_id', v_i.id, 'ok', true, 'renewal', v_renewal) || v_res;
end
$$;

-- подписка, оформленная у провайдера напрямую (без намерения). Период считает сервер, сумма сверяется с тарифом
drop function if exists public.record_subscription_payment(uuid, text, text, text, bigint, text, timestamptz, timestamptz);
create or replace function public.record_subscription_payment(p_user uuid, p_plan_code text, p_provider text, p_provider_ref text,
                                                              p_amount_cents bigint, p_currency text, p_paid_at timestamptz default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_plan  public.subscription_plans%rowtype;
  v_m     public.memberships%rowtype;
  v_paid  timestamptz := least(coalesce(p_paid_at, now()), now());
  v_start timestamptz;
  v_res   jsonb;
begin
  if p_user is null or coalesce(p_provider_ref, '') = '' or coalesce(p_provider, '') = '' or p_amount_cents is null or coalesce(p_currency, '') = '' then
    raise exception 'BAD_PAYLOAD';
  end if;
  select * into v_plan from public.subscription_plans sp where sp.code = p_plan_code;
  if not found then raise exception 'PLAN_NOT_FOUND'; end if;
  if not exists (select 1 from public.profiles p where p.id = p_user) then raise exception 'USER_NOT_FOUND'; end if;
  -- подписка у провайдера живёт по цене, по которой оформлена: сумма прежнего засчитанного списания тоже годится
  if (p_amount_cents <> v_plan.price_cents or upper(p_currency) <> upper(v_plan.currency))
     and not exists (select 1 from public.subscription_payments sp where sp.user_id = p_user and sp.provider = p_provider and sp.plan_id = v_plan.id
                        and sp.amount_cents = p_amount_cents and sp.currency = upper(p_currency)) then
    perform public._audit('payment_amount_mismatch', 'membership', p_user,
      jsonb_build_object('user_id', p_user, 'provider', p_provider, 'ref', p_provider_ref,
                         'expected', v_plan.price_cents, 'amount_cents', p_amount_cents, 'currency', p_currency));
    return jsonb_build_object('ok', false, 'error', 'AMOUNT_MISMATCH');
  end if;

  select * into v_m from public.memberships m where m.user_id = p_user;
  v_start := public._next_period_start(p_user, p_paid_at);
  v_res := public._apply_subscription_payment(p_user, p_plan_code, p_provider, p_provider_ref, p_amount_cents, upper(p_currency),
                                              v_start, v_start + make_interval(months => v_plan.period_months));
  -- выключенное игроком продление очередное списание не включает
  if not (v_res ->> 'duplicate')::boolean and not (coalesce(v_m.status = 'active', false) and not v_m.auto_renew) then
    update public.memberships m set auto_renew = v_plan.auto_renew, updated_at = now() where m.user_id = p_user;
  end if;
  if not (v_res ->> 'duplicate')::boolean then
    update public.subscription_payments sp set paid_at = v_paid where sp.id = (v_res ->> 'payment_id')::uuid;
    -- продление выключено или подписка отменена, а провайдер списал следующий месяц: дни засчитаны, админ видит предупреждение
    if not coalesce(v_m.auto_renew, true) and exists (
         select 1 from public.subscription_payments sp
          where sp.user_id = p_user and sp.provider = p_provider and sp.intent_id is null and sp.id <> (v_res ->> 'payment_id')::uuid
            and sp.period_end > v_paid - interval '30 days') then
      perform public._audit('charge_after_cancel', 'membership', p_user,
        jsonb_build_object('user_id', p_user, 'provider', p_provider, 'ref', p_provider_ref, 'amount_cents', p_amount_cents, 'currency', p_currency));
    end if;
  end if;
  return jsonb_build_object('ok', true) || v_res;
end
$$;

-- ---------------------------------------------------------------------
-- 3. События провайдера: одна точка входа для Edge Function club-webhook
-- ---------------------------------------------------------------------
create table if not exists public.payment_events (
  provider    text not null,
  event_id    text not null,
  type        text not null,
  result      jsonb,
  received_at timestamptz not null default now(),
  primary key (provider, event_id, type)   -- у части провайдеров один номер на все события платежа
);
alter table public.payment_events enable row level security;
revoke all on public.payment_events from anon, authenticated;

-- { type, id, provider, intent_id | user_id + plan, amount_cents, currency, payment_id?, paid_at?, created_at?, reason? }
-- Любая ошибка отменяет всё, включая запись о событии: провайдер повторит, и оно обработается заново
create or replace function public.handle_payment_event(p_event jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_type     text := p_event ->> 'type';
  v_id       text := p_event ->> 'id';
  v_provider text;
  v_ref      text;
  v_intent   uuid;
  v_user     uuid;
  v_amount   bigint;
  v_at       timestamptz;
  v_res      jsonb;
  v_last     public.subscription_payments%rowtype;
  v_same     boolean;
begin
  if jsonb_typeof(p_event) is distinct from 'object' or coalesce(v_type, '') = '' then raise exception 'BAD_PAYLOAD'; end if;
  if v_type not in ('payment.succeeded', 'payment.failed', 'payment.canceled', 'payment.expired', 'payment.refunded', 'payment.disputed', 'subscription.canceled') then
    return jsonb_build_object('ok', true, 'ignored', true);
  end if;
  begin
    v_intent := nullif(p_event ->> 'intent_id', '')::uuid;
    v_user   := nullif(p_event ->> 'user_id', '')::uuid;
    v_amount := nullif(p_event ->> 'amount_cents', '')::bigint;
    v_at     := coalesce(nullif(p_event ->> 'paid_at', ''), nullif(p_event ->> 'created_at', ''))::timestamptz;
  exception when others then
    raise exception 'BAD_PAYLOAD';
  end;
  if coalesce(v_id, '') = '' or length(v_id) > 200 or (v_intent is null and v_user is null) then raise exception 'BAD_PAYLOAD'; end if;

  v_provider := coalesce(nullif(p_event ->> 'provider', ''), (select pi.provider from public.payment_intents pi where pi.id = v_intent), 'webhook');
  v_ref := coalesce(nullif(p_event ->> 'payment_id', ''), v_id);

  -- уже обработано: тот же ответ, без повторного действия
  insert into public.payment_events (provider, event_id, type) values (v_provider, v_id, v_type) on conflict do nothing;
  if not found then
    select e.result into v_res from public.payment_events e where e.provider = v_provider and e.event_id = v_id and e.type = v_type;
    return coalesce(v_res, jsonb_build_object('ok', true)) || jsonb_build_object('duplicate', true);
  end if;

  if v_type = 'payment.succeeded' then
    begin
      if v_intent is not null then
        v_res := public.confirm_payment_intent(v_intent, v_provider, v_ref, v_amount, p_event ->> 'currency', v_at);
      else
        v_res := public.record_subscription_payment(v_user, p_event ->> 'plan', v_provider, v_ref, v_amount, p_event ->> 'currency', v_at);
      end if;
    exception when raise_exception then
      -- деньги у провайдера списаны, а к кому их отнести — неизвестно: событие не засчитано (повтор обработается заново), но админ о нём узнает
      if sqlerrm not in ('PROVIDER_MISMATCH', 'PAYMENT_INTENT_NOT_FOUND', 'PLAN_NOT_FOUND', 'USER_NOT_FOUND') then raise; end if;
      delete from public.payment_events e where e.provider = v_provider and e.event_id = v_id and e.type = v_type;
      if not exists (select 1 from public.audit_log a where a.action = 'payment_unmatched' and a.payload ->> 'provider' = v_provider and a.payload ->> 'ref' = v_ref) then
        perform public._audit('payment_unmatched', 'payment_intents', v_intent, jsonb_build_object('error', sqlerrm, 'provider', v_provider, 'ref', v_ref,
          'user_id', coalesce(v_user, (select pi.user_id from public.payment_intents pi where pi.id = v_intent)), 'amount_cents', v_amount, 'currency', p_event ->> 'currency'));
      end if;
      return jsonb_build_object('ok', false, 'error', sqlerrm, 'unmatched', true);
    end;
  elsif v_type = 'subscription.canceled' then
    v_user := coalesce(v_user, (select pi.user_id from public.payment_intents pi where pi.id = v_intent));
    if v_at is null then raise exception 'BAD_PAYLOAD'; end if;        -- без времени не отличить старую отмену от новой
    -- оплата, которая подтверждается прямо сейчас, должна быть видна. Порядок блокировок как в confirm_payment_intent: намерение, потом подписка
    perform 1 from public.payment_intents pi where pi.id = v_intent for update;
    perform 1 from public.memberships m where m.user_id = v_user for update;
    update public.payment_intents pi set closed_at = v_at, updated_at = now()
     where pi.id = v_intent and pi.user_id = v_user
       and not exists (select 1 from public.subscription_payments sp where sp.intent_id = pi.id and coalesce(sp.paid_at, sp.created_at) > v_at);
    select * into v_last from public.subscription_payments sp
     where sp.user_id = v_user and sp.provider <> 'manual' order by sp.created_at desc, sp.period_end desc limit 1;
    v_same := coalesce(v_last.provider = v_provider and coalesce(v_last.intent_id = v_intent, true), false);
    -- последний платёж был по другой подписке, но и она уже закрыта: живых не осталось
    v_same := v_same or exists (select 1 from public.payment_intents pi where pi.id = v_last.intent_id and pi.closed_at is not null);
    if v_intent is not null and exists (
         select 1 from public.payment_intents pi
           join public.payment_methods pm on pm.code = pi.method_code and pm.recurring
           join public.subscription_plans pl on pl.id = pi.plan_id and pl.auto_renew
           join public.subscription_payments sp on sp.intent_id = pi.id
          where pi.user_id = v_user and pi.id <> v_intent and pi.closed_at is null
            and coalesce(sp.paid_at, sp.created_at) + make_interval(months => coalesce(pi.period_months, pl.period_months)) + public.club_grace() > now()) then
      -- у игрока два автоплатежа (сменил тариф, прежний ещё списывал): закрыли один, второй продолжает платить — стаж и продление остаются
      v_res := jsonb_build_object('ok', true, 'ignored', true, 'reason', 'OTHER_SUBSCRIPTION');
    elsif not v_same or v_last.period_end + public.club_grace() <= now() then
      -- закрылась прежняя подписка, а игрок уже платит по другой (или держится на выданной админом): стаж и уровень не трогаем.
      -- Продление выключаем, только если списаний больше не будет: закрыта последняя подписка или последний платёж разовый
      if v_same or exists (select 1 from public.payment_intents pi join public.payment_methods pm on pm.code = pi.method_code
                            where pi.id = v_last.intent_id and not pm.recurring) then
        update public.memberships m set auto_renew = false, updated_at = now() where m.user_id = v_user;
      end if;
      v_res := jsonb_build_object('ok', true, 'ignored', true, 'reason', 'OTHER_SUBSCRIPTION');
    elsif coalesce(v_last.paid_at, v_last.created_at) > v_at then     -- время оплаты, а не прихода вебхука
      v_res := jsonb_build_object('ok', true, 'ignored', true, 'reason', 'NEWER_PAYMENT');
    elsif exists (select 1 from public.memberships m where m.user_id = v_user and m.status = 'active' and not m.auto_renew) then
      -- игрок сам отключил продление и ему обещано, что стаж живёт до конца оплаченного срока: закрытие у провайдера — следствие этого
      v_res := jsonb_build_object('ok', true, 'ignored', true, 'reason', 'AUTO_RENEW_OFF');
    else
      begin
        v_res := jsonb_build_object('ok', true) || public._cancel_membership(v_user);
      exception when raise_exception then
        if sqlerrm <> 'NO_ACTIVE_SUBSCRIPTION' then raise; end if;
        v_res := jsonb_build_object('ok', true, 'ignored', true, 'reason', sqlerrm);
      end;
    end if;
  elsif v_type in ('payment.refunded', 'payment.disputed') then      -- срок не трогаем: решает админ
    perform public._audit(replace(v_type, '.', '_'), 'payment_intents', v_intent, jsonb_build_object(
      'user_id', coalesce(v_user, (select pi.user_id from public.payment_intents pi where pi.id = v_intent)),
      'provider', v_provider, 'ref', v_ref, 'amount_cents', v_amount, 'currency', p_event ->> 'currency'));
    v_res := jsonb_build_object('ok', true);
  elsif v_intent is not null then
    v_res := jsonb_build_object('ok', true) || public.fail_payment_intent(v_intent, split_part(v_type, '.', 2), p_event ->> 'reason');
  else
    v_res := jsonb_build_object('ok', true, 'ignored', true);
  end if;

  update public.payment_events e set result = v_res where e.provider = v_provider and e.event_id = v_id and e.type = v_type;
  return v_res;
end
$$;

-- платежи, которые должен разобрать человек: не та сумма, лишний платёж, списание после отключения продления
create or replace function public.admin_payment_alerts()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  perform public._require_admin();
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', a.id, 'at', a.created_at, 'kind', a.action, 'user_id', a.payload ->> 'user_id',
                                        'username', (select p.username from public.profiles p where p.id::text = a.payload ->> 'user_id'),
                                        'provider', a.payload ->> 'provider', 'ref', a.payload ->> 'ref',
                                        'amount_cents', a.payload -> 'amount_cents', 'expected_cents', a.payload -> 'expected',
                                        'currency', a.payload ->> 'currency') order by a.id desc)
      from (select * from public.audit_log x
             where x.action in ('payment_amount_mismatch', 'payment_repeat', 'charge_after_cancel', 'payment_unmatched', 'payment_refunded', 'payment_disputed') and x.created_at > now() - interval '90 days'
               -- получатель нашёлся, платёж засчитан: разбирать больше нечего
               and not (x.action = 'payment_unmatched' and exists (select 1 from public.subscription_payments sp
                                                                    where sp.provider = x.payload ->> 'provider' and sp.provider_ref = x.payload ->> 'ref'))
             order by x.id desc limit 50) a), '[]'::jsonb);
end
$$;

-- ---------------------------------------------------------------------
-- 4. Что видит игрок
-- ---------------------------------------------------------------------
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
  v_over   boolean;
  v_status text;
begin
  if v_uid is null then return null; end if;

  select * into v_m from public.memberships m where m.user_id = v_uid;
  select * into v_w from public.wallets w where w.user_id = v_uid;
  select * into v_l from public.account_links l where l.user_id = v_uid;
  v_tier := public.effective_tier(v_uid);
  select * into v_cfg from public.tenure_tiers t where t.tier = v_tier;
  -- срок вышел вместе с льготным: для игрока подписка закончилась, даже если плановая задача ещё не прошла
  v_over := v_m.status in ('active', 'canceled', 'expired') and v_m.current_period_end + public.club_grace() <= now();
  v_status := case when v_over then 'expired' else coalesce(v_m.status::text, 'none') end;

  select s.id into v_season from public.seasons s where s.status = 'active' order by s.starts_at desc limit 1;
  select coalesce(ss.used, 0) into v_used from public.season_shields ss where ss.user_id = v_uid and ss.season_id = v_season;

  return jsonb_build_object(
    'user_id',          v_uid,
    'username',         (select p.username from public.profiles p where p.id = v_uid),
    'is_admin',         public.is_admin(),
    -- только для админов: none — второй фактор не подключён, required — нужен код, ok — код введён
    'second_factor',    case when exists (select 1 from public.admins a where a.user_id = v_uid) then public._second_factor() end,
    'is_banned',        coalesce((select p.is_banned from public.profiles p where p.id = v_uid), false),
    'club_active',      public.has_club_access(v_uid, now()),
    'status',           v_status,
    'level',            public.plan_level(v_uid),
    'auto_renew',       coalesce(v_m.auto_renew, false) and not coalesce(v_over, false),
    'plan_id',          v_m.plan_id,
    'streak_months',    case when v_over then 0 else coalesce(v_m.streak_months, 0) end,
    'streak_started_at', case when v_over then null else v_m.streak_started_at end,
    'period_end',       v_m.current_period_end,
    'pro_until',        v_m.pro_until,
    -- идёт льготный срок: период закончился, но продление ещё сохранит стаж
    'grace_until',      case when v_status = 'active' and v_m.current_period_end <= now() then v_m.current_period_end + public.club_grace() end,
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
    'pro_until', case when v_level = 'pro' then v_m.pro_until end,
    'grace_until', case when v_level <> 'free' and v_m.current_period_end <= now() then v_m.current_period_end + public.club_grace() end,
    'auto_renew', v_level <> 'free' and coalesce(v_m.auto_renew, false),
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

-- totals: сколько всего пришло по каждому виду начислений (список строк обрезан, сумма — нет)
create or replace function public._finance_history(p_uid uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'withdrawals', coalesce((
      select jsonb_agg(jsonb_build_object('id', w.id, 'amount_cents', w.amount_cents, 'status', w.status,
                                          'priority', w.priority, 'admin_note', w.admin_note,
                                          'created_at', w.created_at, 'processed_at', w.processed_at,
                                          'method', pa.method, 'details_masked', pa.details_masked)
                       order by w.created_at desc)
        from public.withdrawals w join public.payout_accounts pa on pa.id = w.payout_account_id
       where w.user_id = p_uid), '[]'::jsonb),
    'totals', coalesce((
      select jsonb_object_agg(k.kind, k.total)
        from (select x.kind::text as kind, sum(x.amount_cents) as total from public.ledger x where x.user_id = p_uid group by x.kind) k), '{}'::jsonb),
    'ledger', coalesce((
      select jsonb_agg(jsonb_build_object('id', l.id, 'kind', l.kind, 'amount_cents', l.amount_cents,
                                          'balance_after_cents', l.balance_after_cents, 'created_at', l.created_at,
                                          'tournament', t.name, 'season', s.name, 'withdrawal_id', l.withdrawal_id, 'meta', l.meta)
                       order by l.id desc)
        from (select * from public.ledger x where x.user_id = p_uid order by x.id desc limit 200) l
        left join public.tournaments t on t.id = l.tournament_id
        left join public.seasons s on s.id = l.season_id), '[]'::jsonb)
  )
$$;

-- ---------------------------------------------------------------------
-- 5. Кубок (квартальный розыгрыш)
-- ---------------------------------------------------------------------
-- p_at — конец квартала (или сейчас, пока квартал идёт): важен оплаченный период на эту дату,
-- а не то, что с подпиской стало к моменту расчёта
create or replace function public._quarter_vip(p_user uuid, p_at timestamptz)
returns boolean language sql stable security definer set search_path = ''
as $$ select public.has_club_access(p_user, p_at) $$;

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
  v_rest := case when d.carry_unclaimed then v_pool - v_paid else 0 end;

  -- следующий квартал: кубок разыгрывается каждый квартал, даже если фонд разделился без остатка
  select q.id into v_next from public.quarter_draws q
   where q.status = 'scheduled' and q.id <> d.id and q.starts_at >= d.ends_at - interval '1 day'
   order by q.starts_at limit 1 for update;
  if v_next is null then
    -- встаёт сразу после последнего существующего — без пересечений окон
    v_start := greatest(d.ends_at, (select max(q.ends_at) from public.quarter_draws q));
    -- название — по середине квартала: границы бывают не в UTC, и начало может прийтись на последний день прошлого
    insert into public.quarter_draws (title, starts_at, ends_at, prize_cents, weight_zero, weight_one, carry_unclaimed)
    values (to_char((v_start + interval '45 days') at time zone 'UTC', '"Q"Q YYYY'),
            -- через день после границы: 30 сентября 21:00 UTC — это уже 1 октября, и конец должен быть 31 декабря, а не 30-го
            v_start, v_start + interval '1 day' + interval '3 months' - interval '1 day', d.prize_cents, d.weight_zero, d.weight_one, d.carry_unclaimed)
    returning id into v_next;
  end if;
  -- нет претендентов / копейки округления → в следующий квартал
  if v_rest > 0 then
    update public.quarter_draws q set carryover_in_cents = q.carryover_in_cents + v_rest where q.id = v_next;
  end if;

  update public.quarter_draws q
     set status = 'settled', settled_at = now(), winners = v_winners, paid_cents = v_paid,
         rolled_cents = v_rest, rolled_to = case when v_rest > 0 then v_next end
   where q.id = d.id;

  perform public._audit('quarter_settle', 'quarter_draws', d.id,
    jsonb_build_object('pool', v_pool, 'winners', v_winners, 'paid', v_paid, 'rolled', v_rest, 'next', v_next));
  return jsonb_build_object('already_settled', false, 'winners', v_winners, 'paid_cents', v_paid,
                            'rolled_cents', v_rest, 'rolled_to', case when v_rest > 0 then v_next end,
                            'next_id', v_next, 'pool_cents', v_pool);
end
$$;

-- ---------------------------------------------------------------------
-- 6. Реквизиты выплат
-- ---------------------------------------------------------------------
-- убранный кошелёк остаётся в истории заявок, но хозяину не виден (админу — только чужие) и не занимает место
alter table public.payout_accounts add column if not exists archived_at timestamptz;
drop policy if exists payout_accounts_read_own on public.payout_accounts;
create policy payout_accounts_read_own on public.payout_accounts for select to authenticated
  using (case when user_id = (select auth.uid()) then archived_at is null else public.is_admin() end);
grant select (archived_at) on public.payout_accounts to authenticated;

-- одинаковый для всех записей одного кошелька: у TON EQ… и UQ… отличаются только первый байт и контрольная сумма
create or replace function public._payout_hash(p_method public.payout_method, p_details text)
returns text language sql immutable set search_path = ''
as $$
  select encode(extensions.digest(p_method::text || ':' ||
           case when p_method = 'usdt_ton' and p_details ~ '^[A-Za-z0-9_-]{48}$'
                then encode(substring(decode(translate(p_details, '-_', '+/'), 'base64') from 2 for 33), 'hex')
                else p_details end, 'sha256'), 'hex')
$$;
do $$
declare
  r record;
begin
  for r in select pa.id, public._payout_hash(pa.method, pa.details) as h from public.payout_accounts pa where pa.method = 'usdt_ton' and pa.details_hash not like 'released:%' order by pa.created_at loop
    begin
      update public.payout_accounts pa set details_hash = r.h where pa.id = r.id and pa.details_hash <> r.h;
    exception when unique_violation then      -- один кошелёк уже записан дважды: оставляем как есть, админ увидит сигнал
      insert into public.audit_log (action, entity, entity_id, payload)
      select 'payout_details_collision', 'payout_accounts', pa.id, jsonb_build_object('user_id', pa.user_id, 'method', pa.method)
        from public.payout_accounts pa where pa.id = r.id
         and not exists (select 1 from public.audit_log a where a.action = 'payout_details_collision' and a.entity_id = pa.id);
    end;
  end loop;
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
  v_old    public.payout_accounts%rowtype;
  v_id     uuid;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode = '28000'; end if;

  if p_method = 'skrill_email' then
    v_norm := lower(v_norm);
    if length(v_norm) > 200 or v_norm !~ '^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$' then
      return jsonb_build_object('ok', false, 'error', 'INVALID_DETAILS');
    end if;
    v_masked := left(v_norm, 2) || '***' || substr(v_norm, position('@' in v_norm));
  else
    if p_method is null
       or (p_method = 'usdt_trc20' and v_norm !~ '^T[1-9A-HJ-NP-Za-km-z]{33}$')
       or (p_method = 'usdt_ton' and v_norm !~ '^(EQ|UQ)[A-Za-z0-9_-]{46}$')
       or (p_method = 'btc' and v_norm !~ '^(bc1[a-z0-9]{25,62}|[13][a-km-zA-HJ-NP-Z1-9]{25,34})$') then
      return jsonb_build_object('ok', false, 'error', 'INVALID_DETAILS');
    end if;
    v_masked := left(v_norm, 5) || '…' || right(v_norm, 4);
  end if;

  v_hash := public._payout_hash(p_method, v_norm);
  perform pg_advisory_xact_lock(hashtextextended('payout:' || v_uid::text, 0));   -- два запроса сразу не обойдут предел

  select * into v_old from public.payout_accounts pa where pa.details_hash = v_hash;
  if found and v_old.user_id <> v_uid then
    perform public._audit('payout_details_collision', 'payout_accounts', v_uid,
                          jsonb_build_object('user_id', v_uid, 'method', p_method, 'other', v_old.user_id));
    return jsonb_build_object('ok', false, 'error', 'PAYOUT_DETAILS_IN_USE');
  end if;
  if v_old.id is not null and v_old.archived_at is null then
    return jsonb_build_object('ok', false, 'error', 'PAYOUT_DETAILS_DUPLICATE');
  end if;
  if (select count(*) from public.payout_accounts pa where pa.user_id = v_uid and pa.archived_at is null) >= 3 then
    return jsonb_build_object('ok', false, 'error', 'PAYOUT_ACCOUNTS_LIMIT');
  end if;

  if v_old.id is not null then                                   -- вернули убранный раньше кошелёк
    update public.payout_accounts pa set archived_at = null, details = v_norm, details_masked = v_masked where pa.id = v_old.id;
    v_id := v_old.id;
  else
    insert into public.payout_accounts (user_id, method, details, details_masked, details_hash)
    values (v_uid, p_method, v_norm, v_masked, v_hash)
    returning id into v_id;
  end if;

  perform public._audit('payout_account_added', 'payout_accounts', v_id, jsonb_build_object('method', p_method));
  return jsonb_build_object('ok', true, 'id', v_id, 'masked', v_masked);
end
$$;

create or replace function public.remove_payout_account(p_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode = '28000'; end if;
  perform 1 from public.payout_accounts pa where pa.id = p_id and pa.user_id = v_uid and pa.archived_at is null for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'PAYOUT_ACCOUNT_NOT_FOUND'); end if;
  if exists (select 1 from public.withdrawals w where w.payout_account_id = p_id and w.status in ('new', 'processing', 'failed')) then
    return jsonb_build_object('ok', false, 'error', 'PAYOUT_ACCOUNT_IN_USE');
  end if;
  if exists (select 1 from public.withdrawals w where w.payout_account_id = p_id) then
    update public.payout_accounts pa set archived_at = now() where pa.id = p_id;
  else
    delete from public.payout_accounts pa where pa.id = p_id;
  end if;
  perform public._audit('payout_account_removed', 'payout_accounts', p_id, '{}'::jsonb);
  return jsonb_build_object('ok', true);
end
$$;

-- реквизиты записал посторонний: админ проверил настоящего владельца и освобождает их
create or replace function public.admin_release_payout_details(p_method public.payout_method, p_details text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_norm text := regexp_replace(coalesce(p_details, ''), '\s', '', 'g');
  v_pa   public.payout_accounts%rowtype;
begin
  perform public._require_admin();
  if p_method = 'skrill_email' then v_norm := lower(v_norm); end if;
  select * into v_pa from public.payout_accounts pa where pa.details_hash = public._payout_hash(p_method, v_norm) for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'PAYOUT_ACCOUNT_NOT_FOUND'); end if;
  if exists (select 1 from public.withdrawals w where w.payout_account_id = v_pa.id and w.status in ('new', 'processing', 'failed')) then
    return jsonb_build_object('ok', false, 'error', 'PAYOUT_ACCOUNT_IN_USE');
  end if;
  if exists (select 1 from public.withdrawals w where w.payout_account_id = v_pa.id) then   -- история выплат остаётся
    update public.payout_accounts pa set archived_at = coalesce(pa.archived_at, now()), details_hash = 'released:' || pa.id where pa.id = v_pa.id;
  else
    delete from public.payout_accounts pa where pa.id = v_pa.id;
  end if;
  perform public._audit('payout_account_released', 'payout_accounts', v_pa.id, jsonb_build_object('user_id', v_pa.user_id, 'method', p_method));
  return jsonb_build_object('ok', true, 'user_id', v_pa.user_id);
end
$$;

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

  -- кошелёк блокируется первым: повтор того же запроса дождётся первого и получит ту же заявку
  select * into v_wallet from public.wallets w where w.user_id = v_uid for update;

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
  perform 1 from public.payout_accounts pa
   where pa.id = p_payout_account_id and pa.user_id = v_uid and pa.archived_at is null for share;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'PAYOUT_ACCOUNT_NOT_FOUND');
  end if;

  select * into v_cfg from public.club_settings where id = 1;
  if p_amount_cents is null or p_amount_cents < v_cfg.min_withdrawal_cents then
    return jsonb_build_object('ok', false, 'error', 'AMOUNT_TOO_SMALL', 'min_cents', v_cfg.min_withdrawal_cents);
  end if;
  if v_wallet.user_id is null or v_wallet.available_cents < p_amount_cents then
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

-- очередь выплат: открытые заявки — все, закрытые — страницами. Раньше после 1000 строк новые заявки терялись
create or replace function public.admin_withdrawals(p_done_limit integer default 100, p_done_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  perform public._require_admin();
  return jsonb_build_object(
    'open', coalesce((
      select jsonb_agg(to_jsonb(w) || jsonb_build_object('username', p.username) order by w.priority desc, w.created_at)
        from public.withdrawals w left join public.profiles p on p.id = w.user_id
       where w.status in ('new', 'processing', 'failed')), '[]'::jsonb),
    'done', coalesce((
      select jsonb_agg(to_jsonb(w) || jsonb_build_object('username', p.username) order by w.updated_at desc)
        from (select * from public.withdrawals x where x.status in ('completed', 'rejected')
               order by x.updated_at desc limit least(greatest(coalesce(p_done_limit, 100), 1), 500) offset greatest(coalesce(p_done_offset, 0), 0)) w
        left join public.profiles p on p.id = w.user_id), '[]'::jsonb),
    'done_total', (select count(*) from public.withdrawals w where w.status in ('completed', 'rejected')));
end
$$;

-- ---------------------------------------------------------------------
-- 7. Steam
-- ---------------------------------------------------------------------
-- один подтверждённый владелец. Неподтверждённую привязку может записать кто угодно, и она никого не блокирует
alter table public.account_links drop constraint if exists account_links_steam_id_key;
create unique index if not exists account_links_steam_verified_key on public.account_links (steam_id) where steam_verified_at is not null;
create index if not exists account_links_steam_id_idx on public.account_links (steam_id) where steam_id is not null;
create index if not exists audit_log_signals_idx on public.audit_log (created_at) where action in ('payout_details_collision', 'steam_collision');

create or replace function public.link_steam(p_steam_id text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid   uuid := auth.uid();
  v_id    text := nullif(btrim(coalesce(p_steam_id, '')), '');
  v_link  public.account_links%rowtype;
  v_other uuid;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode = '28000'; end if;
  if v_id is not null and v_id !~ '^7656119[0-9]{10}$' then
    return jsonb_build_object('ok', false, 'error', 'INVALID_STEAM_ID');
  end if;

  select * into v_link from public.account_links l where l.user_id = v_uid for update;
  if v_link.steam_verified_at is not null then
    return jsonb_build_object('ok', false, 'error', 'STEAM_ALREADY_VERIFIED');
  end if;
  -- заявку проверяют по этому Steam ID: пока она открыта, привязка не меняется
  if v_link.steam_id is distinct from v_id and v_link.steam_id is not null
     and exists (select 1 from public.withdrawals w where w.user_id = v_uid and w.status in ('new', 'processing', 'failed')) then
    return jsonb_build_object('ok', false, 'error', 'STEAM_LOCKED_BY_WITHDRAWAL');
  end if;

  if v_id is not null then
    if exists (select 1 from public.account_links l where l.steam_id = v_id and l.user_id <> v_uid and l.steam_verified_at is not null) then
      perform public._audit('steam_collision', 'account_links', v_uid, jsonb_build_object('user_id', v_uid));
      return jsonb_build_object('ok', false, 'error', 'STEAM_IN_USE');
    end if;
    -- тот же ID заявлен на другом аккаунте без подтверждения: отмечаем обоих, решит админ при проверке
    -- Повтор за сутки новой отметки не даёт: иначе журнал и карточку соперника можно забить повторными привязками
    for v_other in select l.user_id from public.account_links l where l.steam_id = v_id and l.user_id <> v_uid
                      and not exists (select 1 from public.audit_log x
                                       where x.entity = 'account_links' and x.entity_id = l.user_id and x.action = 'steam_collision'
                                         and x.payload ->> 'user_id' = v_uid::text and x.created_at > now() - interval '1 day') loop
      perform public._audit('steam_collision', 'account_links', v_other, jsonb_build_object('user_id', v_uid, 'other', v_other));
      insert into public.audit_log (action, entity, entity_id, payload)
      values ('steam_collision', 'account_links', v_uid, jsonb_build_object('user_id', v_other, 'other', v_uid));
    end loop;
  end if;

  insert into public.account_links (user_id, steam_id) values (v_uid, v_id)
  on conflict (user_id) do update set steam_id = excluded.steam_id, updated_at = now();
  perform public._audit(case when v_id is null then 'steam_unlinked' else 'steam_linked' end, 'account_links', v_uid, '{}'::jsonb);
  return jsonb_build_object('ok', true);
end
$$;

create or replace function public.admin_verify_steam(p_user uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_steam text;
  v_other uuid;
begin
  perform public._require_admin();
  select l.steam_id into v_steam from public.account_links l where l.user_id = p_user for update;
  if v_steam is null then return jsonb_build_object('ok', false, 'error', 'STEAM_NOT_LINKED'); end if;
  if exists (select 1 from public.account_links l where l.steam_id = v_steam and l.user_id <> p_user and l.steam_verified_at is not null) then
    return jsonb_build_object('ok', false, 'error', 'STEAM_IN_USE');
  end if;
  update public.account_links l set steam_verified_at = now(), updated_at = now() where l.user_id = p_user;
  -- остальные, кто записал этот же ID без подтверждения, теряют привязку
  for v_other in update public.account_links l set steam_id = null, updated_at = now()
                  where l.steam_id = v_steam and l.user_id <> p_user returning l.user_id loop
    perform public._audit('steam_unlinked', 'account_links', v_other, jsonb_build_object('reason', 'verified_by_other'));
  end loop;
  perform public._audit('steam_verified', 'account_links', p_user, '{}'::jsonb);
  return jsonb_build_object('ok', true);
end
$$;

create or replace function public.admin_unlink_steam(p_user uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  perform public._require_admin();
  update public.account_links l set steam_id = null, steam_verified_at = null, updated_at = now()
   where l.user_id = p_user and l.steam_id is not null;
  if not found then return jsonb_build_object('ok', false, 'error', 'STEAM_NOT_LINKED'); end if;
  perform public._audit('steam_unlinked', 'account_links', p_user, jsonb_build_object('reason', 'admin'));
  return jsonb_build_object('ok', true);
end
$$;

-- подтверждение Steam админом закрывает старые сигналы: «требует проверки» остаётся только из-за новых
create or replace function public._account_verification(p_uid uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  with l as (select al.steam_id, al.steam_verified_at from public.account_links al where al.user_id = p_uid),
       pa as (select count(*) as n from public.payout_accounts x where x.user_id = p_uid and x.archived_at is null),
       fl as (select count(*) as n from public.audit_log a
               where a.action in ('payout_details_collision', 'steam_collision')
                 and a.created_at > coalesce((select l.steam_verified_at from l), '-infinity'::timestamptz)
                 and (a.actor = p_uid or a.payload ->> 'user_id' = p_uid::text))
  select jsonb_build_object(
    'steam_id',        (select l.steam_id from l),
    'steam_verified',  coalesce((select l.steam_verified_at is not null from l), false),
    'payout_accounts', (select pa.n from pa),
    'flags',           (select fl.n from fl),
    'status', case
      when (select fl.n from fl) > 0 then 'flagged'
      when (select l.steam_id from l) is null or (select pa.n from pa) = 0 then 'incomplete'
      when coalesce((select l.steam_verified_at is null from l), true) then 'pending'
      else 'verified' end)
$$;

-- ---------------------------------------------------------------------
-- 8. Права и расписание
-- ---------------------------------------------------------------------
do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig, p.proname as name from pg_catalog.pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.proname in (
       '_next_period_start', '_apply_subscription_payment', '_cancel_membership', '_payout_hash', '_quarter_vip', '_finance_history',
       '_account_verification', 'plan_level', 'confirm_payment_intent', 'record_subscription_payment', 'handle_payment_event', 'fail_payment_intent',
       'admin_grant_subscription', 'admin_payment_alerts', 'admin_withdrawals', 'admin_unlink_steam', 'admin_release_payout_details')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.name like 'admin\_%' then execute format('grant execute on function %s to authenticated', f.sig); end if;
    if f.name in ('confirm_payment_intent', 'record_subscription_payment', 'handle_payment_event', 'fail_payment_intent') then
      execute format('grant execute on function %s to service_role', f.sig);
    end if;
  end loop;
end
$$;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('pickem-expire-memberships', '7 * * * *', 'select public.expire_memberships()');
  end if;
end
$$;

notify pgrst, 'reload schema';
