-- =====================================================================
-- CS2 Pick'Em Club — 0015: автопродление подписки
-- subscription_plans.auto_renew   — тариф продлевается автоматически (по умолчанию да)
-- payment_methods.recurring        — способ умеет повторные списания (карта, Apple/Google Pay, PayPal)
-- memberships.auto_renew           — у игрока включено регулярное продление
--   = тариф с автопродлением И оплата способом с повторными списаниями;
--   крипта и переводы — разовый платёж, без автоматических списаний.
-- Отмена выключает автопродление, доступ сохраняется до конца оплаченного периода.
-- =====================================================================

alter table public.subscription_plans add column if not exists auto_renew boolean not null default true;
alter table public.payment_methods   add column if not exists recurring  boolean not null default false;
alter table public.memberships       add column if not exists auto_renew boolean not null default false;

update public.payment_methods set recurring = true where code in ('card', 'apple_pay', 'google_pay', 'paypal');

-- прямые подписки у провайдера (вебхук без intent_id) — продлеваются по флагу тарифа
create or replace function public.record_subscription_payment(
  p_user uuid, p_plan_code text, p_provider text, p_provider_ref text,
  p_amount_cents bigint, p_currency text, p_period_start timestamptz, p_period_end timestamptz)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_res jsonb;
begin
  v_res := public._apply_subscription_payment(p_user, p_plan_code, p_provider, p_provider_ref,
                                              p_amount_cents, p_currency, p_period_start, p_period_end);
  update public.memberships m
     set auto_renew = coalesce((select sp.auto_renew from public.subscription_plans sp where sp.code = p_plan_code), false),
         updated_at = now()
   where m.user_id = p_user;
  return v_res;
end
$$;

create or replace function public.confirm_payment_intent(
  p_intent uuid, p_provider text, p_provider_ref text, p_amount_cents bigint, p_currency text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_i      public.payment_intents%rowtype;
  v_plan   public.subscription_plans%rowtype;
  v_m      public.memberships%rowtype;
  v_start  timestamptz;
  v_res    jsonb;
  v_rec    boolean;
begin
  if p_provider_ref is null or length(p_provider_ref) = 0 then raise exception 'BAD_PAYLOAD'; end if;

  select * into v_i from public.payment_intents pi where pi.id = p_intent for update;
  if not found then raise exception 'PAYMENT_INTENT_NOT_FOUND'; end if;

  -- повторный вебхук того же платежа — без повторного начисления
  if v_i.status = 'paid' then
    return jsonb_build_object('intent_id', v_i.id, 'payment_id', v_i.payment_id, 'duplicate', true);
  end if;
  if v_i.provider <> p_provider then raise exception 'PROVIDER_MISMATCH'; end if;

  -- сумма и валюта должны совпасть с намерением (их задал сервер, не клиент)
  if p_amount_cents <> v_i.amount_cents or upper(p_currency) <> upper(v_i.currency) then
    update public.payment_intents pi
       set status = 'failed', failure = 'AMOUNT_MISMATCH', provider_ref = p_provider_ref, updated_at = now()
     where pi.id = v_i.id;
    perform public._audit('payment_amount_mismatch', 'payment_intents', v_i.user_id,
      jsonb_build_object('intent', v_i.id, 'expected', v_i.amount_cents, 'got', p_amount_cents, 'currency', p_currency));
    return jsonb_build_object('intent_id', v_i.id, 'ok', false, 'error', 'AMOUNT_MISMATCH');
  end if;

  select * into v_plan from public.subscription_plans sp where sp.id = v_i.plan_id;

  -- оплаченный период стыкуется с текущим (досрочное продление не теряет дни)
  select * into v_m from public.memberships m where m.user_id = v_i.user_id;
  v_start := greatest(now(), case when v_m.status = 'active' then coalesce(v_m.current_period_end, now()) else now() end);

  v_res := public._apply_subscription_payment(v_i.user_id, v_plan.code, p_provider, p_provider_ref,
             p_amount_cents, upper(p_currency), v_start, v_start + make_interval(months => v_plan.period_months));

  update public.payment_intents pi
     set status = 'paid', provider_ref = p_provider_ref, payment_id = (v_res ->> 'payment_id')::uuid,
         failure = null, updated_at = now()
   where pi.id = v_i.id;

  -- регулярное продление: только тариф с автопродлением + способ, который умеет повторные списания
  select coalesce(pm.recurring, false) into v_rec from public.payment_methods pm where pm.code = v_i.method_code;
  update public.memberships m set auto_renew = v_plan.auto_renew and coalesce(v_rec, false), updated_at = now()
   where m.user_id = v_i.user_id;

  return jsonb_build_object('intent_id', v_i.id, 'ok', true) || v_res;
end
$$;


-- отмена: выключает автопродление и сбрасывает стаж; доступ — до конца оплаченного периода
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
   where m.user_id = p_user and m.status = 'active';
  if not found then raise exception 'NO_ACTIVE_SUBSCRIPTION'; end if;
  perform public._audit('subscription_cancel', 'membership', p_user, jsonb_build_object('previous_streak', v_prev));
  return jsonb_build_object('canceled', true, 'previous_streak', v_prev);
end
$$;

revoke all on function public.record_subscription_payment(uuid, text, text, text, bigint, text, timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function public.confirm_payment_intent(uuid, text, text, bigint, text) from public, anon, authenticated;
revoke all on function public._cancel_membership(uuid) from public, anon, authenticated;
grant execute on function public.record_subscription_payment(uuid, text, text, text, bigint, text, timestamptz, timestamptz) to service_role;
grant execute on function public.confirm_payment_intent(uuid, text, text, bigint, text) to service_role;
