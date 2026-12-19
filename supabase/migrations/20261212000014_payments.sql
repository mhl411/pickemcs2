-- =====================================================================
-- CS2 Pick'Em Club — 0014: вкладка «Оплата»
-- Каталог способов оплаты + платёжные намерения (intent).
--
-- Поток:
--   1) клиент вызывает create_payment_intent(план, способ) — сумму и валюту
--      сервер берёт из тарифа, клиент их не передаёт;
--   2) сервер возвращает checkout_url провайдера (шаблон задаётся в админке);
--   3) провайдер шлёт вебхук → Edge Function club-webhook →
--      confirm_payment_intent (только service_role): сверка суммы/валюты,
--      идемпотентное начисление подписки через _apply_subscription_payment.
--
-- Пока провайдер не подключён, все способы выключены (is_enabled = false):
-- вкладка показывает их со статусом «Скоро», создать платёж нельзя.
-- =====================================================================

create table public.payment_methods (
  code         text primary key check (code ~ '^[a-z0-9_-]{2,40}$'),
  kind         text not null check (kind in ('card', 'crypto', 'wallet', 'local', 'bank')),
  title        text not null check (length(title) between 1 and 60),
  network      text check (network is null or length(network) <= 30),
  -- slug провайдера, который принимает этот способ (stripe, nowpayments, …); null — не подключён
  provider     text check (provider is null or provider ~ '^[a-z0-9_-]{2,40}$'),
  -- адрес оплаты провайдера; плейсхолдеры {intent_id} {amount} {amount_cents} {currency} {plan} {method}
  checkout_url text check (checkout_url is null or checkout_url ~ '^https://[^\s]+$'),
  is_enabled   boolean not null default false,
  sort         integer not null default 0,
  -- где способ популярен (подсказка для порядка в интерфейсе): GLOBAL, EU, BR, PL, CN
  regions      text[] not null default '{}',
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  -- включить способ можно только с провайдером и адресом оплаты
  check (not is_enabled or (provider is not null and checkout_url is not null))
);

create type public.payment_intent_status as enum ('pending', 'paid', 'failed', 'canceled', 'expired');

create table public.payment_intents (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users (id) on delete cascade,
  plan_id       uuid not null references public.subscription_plans (id),
  method_code   text not null references public.payment_methods (code),
  amount_cents  bigint not null check (amount_cents > 0),
  currency      text not null,
  status        public.payment_intent_status not null default 'pending',
  provider      text not null,
  provider_ref  text,
  payment_id    uuid unique references public.subscription_payments (id) on delete restrict,
  failure       text,
  expires_at    timestamptz not null default now() + interval '2 hours',
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (provider, provider_ref)
);
create index payment_intents_user_idx on public.payment_intents (user_id, created_at desc);

-- ---------------------------------------------------------------------
-- RLS: каталог читают все, правит админ; намерения — свои (админ — все), запись только RPC
-- ---------------------------------------------------------------------
alter table public.payment_methods enable row level security;
alter table public.payment_intents enable row level security;

grant select on public.payment_methods to anon, authenticated;
grant insert, update, delete on public.payment_methods to authenticated;
grant select on public.payment_intents to authenticated;

create policy payment_methods_read on public.payment_methods for select using (true);
create policy payment_methods_admin_write on public.payment_methods for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy payment_intents_read_own on public.payment_intents for select to authenticated
  using (user_id = (select auth.uid()) or public.is_admin());

-- ---------------------------------------------------------------------
-- Каталог способов (все выключены до подключения провайдера)
-- ---------------------------------------------------------------------
insert into public.payment_methods (code, kind, title, network, sort, regions) values
  ('card',        'card',   'Visa / Mastercard', null,       10, '{GLOBAL}'),
  ('apple_pay',   'card',   'Apple Pay',         null,       20, '{GLOBAL}'),
  ('google_pay',  'card',   'Google Pay',        null,       30, '{GLOBAL}'),
  ('usdt_trc20',  'crypto', 'USDT',              'TRC-20',  110, '{GLOBAL}'),
  ('usdt_erc20',  'crypto', 'USDT',              'ERC-20',  120, '{GLOBAL}'),
  ('usdc',        'crypto', 'USDC',              'ERC-20',  130, '{GLOBAL}'),
  ('btc',         'crypto', 'Bitcoin',           'BTC',     140, '{GLOBAL}'),
  ('eth',         'crypto', 'Ethereum',          'ETH',     150, '{GLOBAL}'),
  ('ton',         'crypto', 'Toncoin',           'TON',     160, '{GLOBAL}'),
  ('ltc',         'crypto', 'Litecoin',          'LTC',     170, '{GLOBAL}'),
  ('sol',         'crypto', 'Solana',            'SOL',     180, '{GLOBAL}'),
  ('paypal',      'wallet', 'PayPal',            null,      210, '{GLOBAL}'),
  ('skrill',      'wallet', 'Skrill',            null,      220, '{GLOBAL,EU}'),
  ('neteller',    'wallet', 'Neteller',          null,      230, '{GLOBAL,EU}'),
  ('pix',         'local',  'PIX',               null,      310, '{BR}'),
  ('blik',        'local',  'BLIK',              null,      320, '{PL}'),
  ('alipay',      'local',  'Alipay',            null,      330, '{CN}'),
  ('wechat_pay',  'local',  'WeChat Pay',        null,      340, '{CN}'),
  ('sepa',        'bank',   'SEPA',              null,      410, '{EU}')
on conflict (code) do nothing;

-- ---------------------------------------------------------------------
-- create_payment_intent: сумма/валюта — из тарифа на сервере
-- ---------------------------------------------------------------------
create or replace function public.create_payment_intent(p_plan_code text, p_method text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid    uuid := auth.uid();
  v_plan   public.subscription_plans%rowtype;
  v_method public.payment_methods%rowtype;
  v_intent public.payment_intents%rowtype;
  v_url    text;
  v_amount text;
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

  -- просроченные намерения пользователя закрываем
  update public.payment_intents pi set status = 'expired', updated_at = now()
   where pi.user_id = v_uid and pi.status = 'pending' and pi.expires_at <= now();

  -- повторное нажатие «Оплатить» не плодит намерения: тот же план + способ → то же намерение
  select * into v_intent from public.payment_intents pi
   where pi.user_id = v_uid and pi.status = 'pending' and pi.plan_id = v_plan.id
     and pi.method_code = v_method.code and pi.amount_cents = v_plan.price_cents and pi.currency = v_plan.currency
   order by pi.created_at desc limit 1;

  if not found then
    if (select count(*) from public.payment_intents pi
         where pi.user_id = v_uid and pi.created_at > now() - interval '1 hour') >= 10 then
      raise exception 'TOO_MANY_PAYMENT_ATTEMPTS';
    end if;
    insert into public.payment_intents (user_id, plan_id, method_code, amount_cents, currency, provider)
    values (v_uid, v_plan.id, v_method.code, v_plan.price_cents, v_plan.currency, v_method.provider)
    returning * into v_intent;
  end if;

  v_amount := to_char(v_intent.amount_cents / 100.0, 'FM999999990.00');
  v_url := v_method.checkout_url;
  if position('{intent_id}' in v_url) > 0 then
    v_url := replace(replace(replace(replace(replace(replace(v_url,
               '{intent_id}', v_intent.id::text),
               '{amount_cents}', v_intent.amount_cents::text),
               '{amount}', v_amount),
               '{currency}', v_intent.currency),
               '{plan}', v_plan.code),
               '{method}', v_method.code);
  else
    v_url := v_url || case when position('?' in v_url) > 0 then '&' else '?' end
             || 'intent_id=' || v_intent.id::text || '&method=' || v_method.code;
  end if;

  return jsonb_build_object('intent_id', v_intent.id, 'amount_cents', v_intent.amount_cents,
                            'currency', v_intent.currency, 'checkout_url', v_url);
end
$$;

-- ---------------------------------------------------------------------
-- confirm_payment_intent: вызывает только вебхук (service_role)
-- ---------------------------------------------------------------------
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

  return jsonb_build_object('intent_id', v_i.id, 'ok', true) || v_res;
end
$$;

-- неуспех/отмена у провайдера (только service_role)
create or replace function public.fail_payment_intent(p_intent uuid, p_status text, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if p_status not in ('failed', 'canceled', 'expired') then raise exception 'BAD_PAYLOAD'; end if;
  update public.payment_intents pi
     set status = p_status::public.payment_intent_status, failure = left(p_reason, 200), updated_at = now()
   where pi.id = p_intent and pi.status = 'pending';
  return jsonb_build_object('intent_id', p_intent, 'updated', found);
end
$$;

revoke all on function public.create_payment_intent(text, text) from public, anon;
revoke all on function public.confirm_payment_intent(uuid, text, text, bigint, text) from public, anon, authenticated;
revoke all on function public.fail_payment_intent(uuid, text, text) from public, anon, authenticated;
grant execute on function public.create_payment_intent(text, text) to authenticated;
grant execute on function public.confirm_payment_intent(uuid, text, text, bigint, text) to service_role;
grant execute on function public.fail_payment_intent(uuid, text, text) to service_role;
