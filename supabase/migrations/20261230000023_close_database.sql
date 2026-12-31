-- =====================================================================
-- 0023 — закрытая база, закрытая админка, журнал входов
--
--   1. Права с нуля: гость и игрок видят только то, что показывает сайт; остальное — через функции с проверкой.
--      Всё, что появится в public позже, закрыто, пока миграция явно не выдаст право.
--   2. Черновики турниров и сезонов видит только админ (раньше состав и пары читались в обход).
--   3. Админка: второй фактор. Если у админа подключено приложение-аутентификатор, без кода из него
--      база не признаёт его админом — даже с перехваченной ссылкой входа.
--   4. Журнал входов: кто, когда, с какого адреса и устройства; подозрительные помечаются.
--   5. Поля, которые ведёт сервер (джекпот, банк переноса, фонд сезона, расчёт), нельзя затереть из формы.
--   6. Журнал изменений цен, способов оплаты и настроек клуба.
--   7. Чат поддержки: чужой диалог недоступен, предел новых диалогов на один адрес.
--
-- Можно запускать повторно. Порядок: сначала выложить новый сайт (он работает и на старой базе), потом
-- 0021 → 0022 → 0023 → 0024 → 0025 подряд, без перерыва: между 0023 и 0025 состав этапа не сохраняется.
-- После выкладки откройте админку заново (Ctrl+F5): старая страница не увидит способы оплаты.
-- =====================================================================

do $$
begin
  if to_regprocedure('public.get_live_score(uuid, uuid, integer)') is null
     or not exists (select 1 from information_schema.columns
                     where table_schema = 'public' and table_name = 'teams' and column_name = 'rank_date') then
    raise exception 'Сначала запустите миграции 0021 и 0022, потом эту';
  end if;
end
$$;

-- ---------------------------------------------------------------------
-- 1. Права на таблицы: снимаем всё и выдаём только нужное
-- ---------------------------------------------------------------------
alter default privileges in schema public revoke all on tables    from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke all on functions from anon, authenticated;
alter default privileges revoke execute on functions from public;

revoke all on all tables    in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

-- витрина: читают все
grant select on
  public.teams, public.tournaments, public.stages, public.stage_teams, public.swiss_matches, public.swiss_results,
  public.playoff_matches, public.bonus_questions, public.bonus_options, public.seasons,
  public.subscription_plans, public.tenure_tiers, public.club_settings
to anon, authenticated;
-- провайдер и адрес оплаты гостю не нужны: их отдаёт админу admin_payment_methods()
grant select (code, kind, title, network, is_enabled, sort, regions, recurring) on public.payment_methods to anon, authenticated;

-- свои данные (строки отбирает RLS). Полный адрес кошелька наружу не выходит — только маска
grant select on
  public.memberships, public.payment_intents, public.withdrawals, public.ledger,
  public.support_tickets, public.support_settings
to authenticated;
-- кто именно ответил, игроку не видно: author_id — это id администратора
grant select (id, ticket_id, is_staff, body, created_at) on public.support_messages to authenticated;
grant select (id, user_id, method, details_masked, created_at) on public.payout_accounts to authenticated;
grant select (id, username) on public.profiles to authenticated;

-- запись из админки (RLS пропускает только is_admin()); остальное — через функции.
-- Состав этапа меняет только admin_set_stage_teams (0025): удаление и запись двумя запросами оставляли пустой состав
grant insert, update, delete on
  public.teams, public.tournaments, public.swiss_matches, public.bonus_questions, public.bonus_options
to authenticated;
grant insert, update on public.seasons, public.subscription_plans to authenticated;
grant update on
  public.stages, public.playoff_matches, public.tenure_tiers, public.club_settings, public.payment_methods, public.support_settings
to authenticated;

-- ---------------------------------------------------------------------
-- 2. Политики строк
-- ---------------------------------------------------------------------
-- ник и дату регистрации чужих игроков отдают только функции рейтингов; напрямую — свой профиль, админу все
drop policy if exists profiles_read on public.profiles;
create policy profiles_read on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select public.is_admin()));
drop policy if exists profiles_update_own on public.profiles;

-- черновик: ни состава, ни пар, ни вариантов ответов (строку этапа закрывает политика stages_read)
drop policy if exists stage_teams_read on public.stage_teams;
create policy stage_teams_read on public.stage_teams for select
  using (exists (select 1 from public.stages s where s.id = stage_id));
drop policy if exists swiss_results_read on public.swiss_results;
create policy swiss_results_read on public.swiss_results for select
  using (exists (select 1 from public.stages s where s.id = stage_id));
drop policy if exists swiss_matches_read on public.swiss_matches;
create policy swiss_matches_read on public.swiss_matches for select
  using (exists (select 1 from public.stages s where s.id = stage_id));
drop policy if exists playoff_matches_read on public.playoff_matches;
create policy playoff_matches_read on public.playoff_matches for select
  using (exists (select 1 from public.stages s where s.id = stage_id));
drop policy if exists bonus_options_read on public.bonus_options;
create policy bonus_options_read on public.bonus_options for select
  using (exists (select 1 from public.bonus_questions q where q.id = question_id));
drop policy if exists seasons_read on public.seasons;
create policy seasons_read on public.seasons for select
  using (status <> 'draft' or public.is_admin());

-- ссылки на картинки: только https, путь сборки или встроенное изображение — никаких javascript: и чужих схем
-- Старые значения, которые не проходят проверку, очищаем: NOT VALID всё равно не дал бы изменить такую строку
-- (заблокировать игрока, закрыть этап турнира по расписанию)
alter table public.tournaments drop constraint if exists tournaments_logo_url_check;
update public.tournaments set logo_url = null
 where not (logo_url ~ '^(https://|/|\./|data:image/(png|webp|svg\+xml|jpeg|avif);base64,)' and char_length(logo_url) <= 300000);
alter table public.tournaments add constraint tournaments_logo_url_check
  check (logo_url is null or (logo_url ~ '^(https://|/|\./|data:image/(png|webp|svg\+xml|jpeg|avif);base64,)' and char_length(logo_url) <= 300000));
alter table public.profiles drop constraint if exists profiles_avatar_url_check;
update public.profiles set avatar_url = null
 where not (avatar_url ~ '^https://[^\s"''<>]+$' and char_length(avatar_url) <= 500);
alter table public.profiles add constraint profiles_avatar_url_check
  check (avatar_url is null or (avatar_url ~ '^https://[^\s"''<>]+$' and char_length(avatar_url) <= 500));

-- эмблемы команд: файл по ссылке открывают все (корзина публичная), список файлов — только админ
do $$
begin
  if to_regclass('storage.objects') is null then return; end if;
  execute 'drop policy if exists "team_logos_public_read" on storage.objects';
  execute 'drop policy if exists "team_logos_admin_read" on storage.objects';
  execute $p$create policy "team_logos_admin_read" on storage.objects
           for select to authenticated using (bucket_id = 'team-logos' and public.is_admin())$p$;
  update storage.buckets b
     set file_size_limit = 153600, allowed_mime_types = array['image/svg+xml', 'image/png', 'image/webp', 'image/avif', 'image/jpeg']
   where b.id = 'team-logos';
exception when insufficient_privilege then
  raise notice 'Нет прав на storage.objects — политика чтения эмблем не изменена';
end
$$;

-- ---------------------------------------------------------------------
-- 3. Второй фактор админа
-- ---------------------------------------------------------------------
-- none — приложение не подключено, required — подключено, но вход ещё без кода, ok — код введён
create or replace function public._second_factor()
returns text language sql stable security definer set search_path = ''
as $$ select case when auth.jwt() ->> 'aal' = 'aal2' then 'ok' else 'none' end $$;

-- полная проверка. Если базе закрыто чтение auth.mfa_factors, остаётся простая выше:
-- второй фактор не проверяется, но и админ не заперт снаружи
do $$
begin
  execute $f$create or replace function public._second_factor()
             returns text language sql stable security definer set search_path = ''
             as $b$
               select case when coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2' then 'ok'
                           when exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status = 'verified') then 'required'
                           else 'none' end
             $b$ $f$;
  perform public._second_factor();
exception when insufficient_privilege or undefined_table or undefined_column then
  raise notice 'Нет доступа к auth.mfa_factors — второй фактор админа не проверяется';
end
$$;
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.admins a where a.user_id = auth.uid()) and public._second_factor() <> 'required'
$$;

-- способы оплаты вместе с провайдером и адресом — только админу
create or replace function public.admin_payment_methods()
returns setof public.payment_methods language plpgsql stable security definer set search_path = ''
as $$
begin
  perform public._require_admin();
  return query select * from public.payment_methods pm order by pm.sort, pm.code;
end
$$;

-- ---------------------------------------------------------------------
-- 4. Журнал входов
-- ---------------------------------------------------------------------
create table if not exists public.sign_in_log (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users (id) on delete cascade,
  session_id uuid,
  ip         inet,
  user_agent text,
  device     text not null default 'Unknown',
  -- new_device — новое устройство и новая сеть, many_accounts — много аккаунтов с одного адреса,
  -- many_logins — частые входы, banned — вход заблокированного, admin — вход админа с нового места
  reasons    text[] not null default '{}',
  created_at timestamptz not null default now()
);
create index if not exists sign_in_log_user_idx on public.sign_in_log (user_id, created_at desc);
create index if not exists sign_in_log_ip_idx on public.sign_in_log (ip, created_at desc);
create index if not exists sign_in_log_created_idx on public.sign_in_log (created_at desc);
alter table public.sign_in_log enable row level security;
revoke all on public.sign_in_log from anon, authenticated;

-- «Chrome · Windows» вместо длинной строки браузера
create or replace function public._device_label(p_agent text)
returns text language sql immutable set search_path = ''
as $$
  select case when coalesce(p_agent, '') = '' then 'Unknown' else
    case when p_agent ~ 'Edg' then 'Edge' when p_agent ~ 'OPR|Opera' then 'Opera' when p_agent ~ 'YaBrowser' then 'Yandex'
         when p_agent ~ 'SamsungBrowser' then 'Samsung' when p_agent ~ 'Firefox|FxiOS' then 'Firefox'
         when p_agent ~ 'Chrome|CriOS' then 'Chrome' when p_agent ~ 'Safari' then 'Safari' else 'Other' end
    || ' · ' ||
    case when p_agent ~ 'Windows' then 'Windows' when p_agent ~ 'Android' then 'Android' when p_agent ~ 'iPhone|iPad|iOS' then 'iOS'
         when p_agent ~ 'Mac OS|Macintosh' then 'macOS' when p_agent ~ 'Linux|X11' then 'Linux' else 'Other' end
  end
$$;

-- сеть адреса: у домашнего и мобильного интернета последние цифры меняются, это ещё не новое место
create or replace function public._ip_net(p_ip inet)
returns inet language sql immutable set search_path = ''
as $$ select case when p_ip is null then null else network(set_masklen(p_ip, case when family(p_ip) = 4 then 24 else 48 end))::inet end $$;

-- запись о входе. Ошибка журнала никогда не мешает войти
create or replace function public._log_sign_in()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_row     jsonb := to_jsonb(new);
  v_ip      inet;
  v_agent   text;
  v_device  text;
  v_admin   boolean;
  v_known   boolean;
  v_new_dev boolean;
  v_new_net boolean;
  v_why     text[] := '{}';
  v_name    text;
begin
  v_ip     := nullif(v_row ->> 'ip', '')::inet;
  v_agent  := left(v_row ->> 'user_agent', 400);
  v_device := public._device_label(v_agent);
  v_admin  := exists (select 1 from public.admins a where a.user_id = new.user_id);

  delete from public.sign_in_log l where l.created_at < now() - interval '180 days';

  select count(*) > 0,
         not coalesce(bool_or(l.device = v_device), false),
         not coalesce(bool_or(public._ip_net(l.ip) is not distinct from public._ip_net(v_ip)), false)
    into v_known, v_new_dev, v_new_net
    from public.sign_in_log l where l.user_id = new.user_id;

  if v_known and v_new_dev and v_new_net then v_why := array_append(v_why, 'new_device'); end if;
  if v_known and v_admin and (v_new_dev or v_new_net) then v_why := array_append(v_why, 'admin'); end if;
  if v_ip is not null and (select count(distinct l.user_id) from public.sign_in_log l
                            where l.ip = v_ip and l.user_id <> new.user_id and l.created_at > now() - interval '1 day') >= 3 then
    v_why := array_append(v_why, 'many_accounts');
  end if;
  if (select count(*) from public.sign_in_log l where l.user_id = new.user_id and l.created_at > now() - interval '1 hour') >= 5 then
    v_why := array_append(v_why, 'many_logins');
  end if;
  if exists (select 1 from public.profiles p where p.id = new.user_id and p.is_banned) then
    v_why := array_append(v_why, 'banned');
  end if;

  insert into public.sign_in_log (user_id, session_id, ip, user_agent, device, reasons)
  values (new.user_id, new.id, v_ip, v_agent, v_device, v_why);

  -- вход в админский аккаунт с нового места: письмо на адрес уведомлений поддержки (если почта настроена)
  if 'admin' = any (v_why) then
    select p.username into v_name from public.profiles p where p.id = new.user_id;
    perform public._support_mail(
      (select s.notify_email from public.support_settings s where s.id = 1),
      'Вход в аккаунт администратора с нового места',
      '<p><b>' || public._html(v_name) || '</b> · ' || public._html(v_device) || ' · ' || public._html(host(v_ip)) || '</p>'
        || '<p>Если это не вы: профиль → «Привязки и безопасность» → «Выйти на всех устройствах», затем подключите второй фактор в админке.</p>');
  end if;
  return new;
exception when others then
  raise warning 'sign-in log skipped: %', sqlerrm;
  return new;
end
$$;

do $$
begin
  if to_regclass('auth.sessions') is null then return; end if;
  execute 'drop trigger if exists pickem_log_sign_in on auth.sessions';
  execute 'create trigger pickem_log_sign_in after insert on auth.sessions for each row execute function public._log_sign_in()';
exception when insufficient_privilege then
  raise notice 'Нет прав на триггер auth.sessions — журнал входов не включён';
end
$$;

-- журнал начинается с уже открытых сеансов: иначе первый вход чужого после обновления выглядел бы привычным
do $$
begin
  insert into public.sign_in_log (user_id, session_id, ip, user_agent, device, created_at)
  select s.user_id, s.id, s.ip, left(s.user_agent, 400), public._device_label(s.user_agent), coalesce(s.created_at, now())
    from auth.sessions s
   where s.created_at > now() - interval '180 days'
     and not exists (select 1 from public.sign_in_log l where l.session_id = s.id);
exception when others then
  raise notice 'Прежние сеансы в журнал не перенесены: %', sqlerrm;
end
$$;

-- последние входы игрока: показываем ему самому
create or replace function public.get_my_sign_ins()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED' using errcode = '28000'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'at', l.created_at, 'device', l.device, 'ip', host(l.ip),
             'current', coalesce(l.session_id::text = auth.jwt() ->> 'session_id', false),
             'suspicious', l.reasons && array['new_device', 'admin']) order by l.created_at desc)
      from (select * from public.sign_in_log x where x.user_id = auth.uid() order by x.created_at desc limit 10) l), '[]'::jsonb);
end
$$;

-- журнал для админки: подозрительные или все
create or replace function public.admin_sign_ins(p_all boolean default false, p_limit integer default 100)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  perform public._require_admin();
  return jsonb_build_object(
    'enabled', exists (select 1 from pg_catalog.pg_trigger t where t.tgname = 'pickem_log_sign_in' and not t.tgisinternal),
    'day_total', (select count(*) from public.sign_in_log l where l.created_at > now() - interval '1 day'),
    'day_suspicious', (select count(*) from public.sign_in_log l where l.created_at > now() - interval '1 day' and l.reasons <> '{}'),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', l.id, 'at', l.created_at, 'user_id', l.user_id, 'username', p.username, 'email', u.email,
               'device', l.device, 'ip', host(l.ip), 'reasons', to_jsonb(l.reasons),
               'is_admin', exists (select 1 from public.admins a where a.user_id = l.user_id), 'is_banned', p.is_banned)
               order by l.created_at desc)
        from (select * from public.sign_in_log x where p_all or x.reasons <> '{}'
               order by x.created_at desc limit least(greatest(coalesce(p_limit, 100), 1), 500)) l
        left join public.profiles p on p.id = l.user_id
        left join auth.users u on u.id = l.user_id), '[]'::jsonb));
end
$$;

-- ---------------------------------------------------------------------
-- 5. Поля, которые ведёт сервер. Прямой запрос из админки (роль authenticated) их не меняет:
--    форма, открытая до расчёта, больше не вернёт старый банк, фонд или статус
-- ---------------------------------------------------------------------
create or replace function public._guard_server_fields()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if current_user::text <> 'authenticated' then return new; end if;

  if tg_table_name = 'club_settings' then
    new.carryover_bank_cents := old.carryover_bank_cents;

  elsif tg_table_name = 'seasons' then
    if tg_op = 'INSERT' then
      new.rollover_cents := 0;
      if new.status = 'settled' then new.status := 'finished'; end if;
      return new;
    end if;
    new.rollover_cents := old.rollover_cents;
    if old.status = 'settled' then                      -- сезон рассчитан: правятся только подписи
      new.status := old.status;
      new.starts_at := old.starts_at;
      new.ends_at := old.ends_at;
      new.prize_fund_cents := old.prize_fund_cents;
      new.payout_table := old.payout_table;
      new.stage_multipliers := old.stage_multipliers;
      new.bonus_multiplier := old.bonus_multiplier;
      new.vip_multiplier := old.vip_multiplier;
      new.pts_swiss_30 := old.pts_swiss_30;
      new.pts_swiss_advance := old.pts_swiss_advance;
      new.pts_swiss_03 := old.pts_swiss_03;
      new.pts_playoff_qf := old.pts_playoff_qf;
      new.pts_playoff_sf := old.pts_playoff_sf;
      new.pts_playoff_final := old.pts_playoff_final;
    elsif new.status = 'settled' then
      new.status := old.status;                         -- рассчитать сезон можно только кнопкой
    end if;

  elsif tg_table_name = 'tournaments' then
    if tg_op = 'INSERT' then
      new.settled_at := null;
      new.carryover_out_cents := 0;
      new.carryover_to := null;
      return new;
    end if;
    new.settled_at := old.settled_at;
    new.carryover_out_cents := old.carryover_out_cents;
    new.carryover_to := old.carryover_to;
    -- форма, открытая до чужого расчёта, не стирает пришедший джекпот. Уменьшить — admin_set_jackpot
    new.carryover_in_cents := greatest(new.carryover_in_cents, old.carryover_in_cents);
    if old.settled_at is not null then                  -- турнир рассчитан: правятся только подписи и картинка
      new.status := old.status;
      new.season_id := old.season_id;
      new.format := old.format;
      new.playoff_size := old.playoff_size;
      new.is_vip := old.is_vip;
      new.starts_at := old.starts_at;
      new.ends_at := old.ends_at;
      new.carryover_in_cents := old.carryover_in_cents;
      new.carryover_enabled := old.carryover_enabled;
      new.vip_entry_contribution_cents := old.vip_entry_contribution_cents;
      new.rtp_bps := old.rtp_bps;
      new.tier_pcts := old.tier_pcts;
      new.five_error_bonus_points := old.five_error_bonus_points;
    end if;
  end if;
  return new;
end
$$;

drop trigger if exists guard_server_fields on public.club_settings;
create trigger guard_server_fields before update on public.club_settings
  for each row execute function public._guard_server_fields();
drop trigger if exists guard_server_fields on public.seasons;
create trigger guard_server_fields before insert or update on public.seasons
  for each row execute function public._guard_server_fields();
drop trigger if exists guard_server_fields on public.tournaments;
create trigger guard_server_fields before insert or update on public.tournaments
  for each row execute function public._guard_server_fields();

-- ---------------------------------------------------------------------
-- 6. Журнал изменений: цены, способы оплаты, настройки, список админов
-- ---------------------------------------------------------------------
create or replace function public._audit_change()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_old  jsonb := case when tg_op = 'INSERT' then '{}'::jsonb else to_jsonb(old) end;
  v_new  jsonb := case when tg_op = 'DELETE' then '{}'::jsonb else to_jsonb(new) end;
  v_diff jsonb;
begin
  select jsonb_object_agg(k.key, jsonb_build_array(v_old -> k.key, v_new -> k.key)) into v_diff
    from jsonb_object_keys(v_old || v_new) as k (key)
   where k.key not in ('updated_at', 'created_at') and v_old -> k.key is distinct from v_new -> k.key;
  if v_diff is not null then
    perform public._audit('change_' || tg_table_name, tg_table_name, null, jsonb_build_object(
      'op', lower(tg_op), 'key', coalesce(v_new, '{}'::jsonb) ->> 'code', 'diff', v_diff));
  end if;
  return null;
end
$$;

do $$
declare
  t text;
begin
  foreach t in array array['payment_methods', 'subscription_plans', 'club_settings', 'tenure_tiers', 'support_settings', 'admins'] loop
    execute format('drop trigger if exists audit_change on public.%I', t);
    execute format('create trigger audit_change after insert or update or delete on public.%I for each row execute function public._audit_change()', t);
  end loop;
end
$$;

-- ---------------------------------------------------------------------
-- 7. Чат поддержки
-- ---------------------------------------------------------------------
-- адрес посетителя нужен только для предела новых диалогов; через неделю стирается
alter table public.support_tickets add column if not exists guest_ip inet;
-- язык, на котором игрок открыл сайт: на нём придёт письмо с ответом
alter table public.support_tickets add column if not exists lang text;
alter table public.support_tickets drop constraint if exists support_tickets_lang_check;
alter table public.support_tickets add constraint support_tickets_lang_check check (lang is null or lang in ('ru', 'en', 'pl', 'pt-BR', 'zh-CN'));
alter table public.support_tickets drop constraint if exists support_tickets_subject_check;
alter table public.support_tickets add constraint support_tickets_subject_check check (char_length(subject) between 1 and 120);
create index if not exists support_tickets_guest_ip_idx on public.support_tickets (guest_ip, created_at desc) where guest_ip is not null;

create or replace function public._client_ip()
returns inet language plpgsql stable set search_path = ''
as $$
declare
  v_headers json := nullif(current_setting('request.headers', true), '')::json;
begin
  return nullif(btrim(coalesce(v_headers ->> 'cf-connecting-ip', split_part(v_headers ->> 'x-forwarded-for', ',', 1))), '')::inet;
exception when others then
  return null;
end
$$;

-- язык из списка сайта; незнакомое значение не мешает написать в поддержку
create or replace function public._support_lang(p_lang text)
returns text language sql immutable set search_path = ''
as $$ select case when p_lang in ('ru', 'en', 'pl', 'pt-BR', 'zh-CN') then p_lang end $$;

drop function if exists public.support_chat_send(text, uuid, text, uuid);
create or replace function public.support_chat_send(p_body text, p_ticket uuid default null, p_guest_email text default null,
                                                    p_guest_token uuid default null, p_lang text default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid     uuid := auth.uid();
  v_t       public.support_tickets%rowtype;
  v_body    text := left(btrim(coalesce(p_body, ''), E' \t\r\n'), 4000);
  v_subject text;
  v_level   text;
  v_ip      inet;
begin
  if v_body = '' then raise exception 'BAD_PAYLOAD'; end if;
  if v_uid is null and (p_guest_token is null or p_guest_email is null or p_guest_email !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'
                        or length(p_guest_email) > 200) then
    raise exception 'GUEST_EMAIL_REQUIRED';
  end if;

  if p_ticket is not null then
    select * into v_t from public.support_tickets t where t.id = p_ticket for update;
    -- игрок пишет только в свой диалог, гость — только в гостевой со своим токеном
    if not found
       or (v_uid is not null and v_t.user_id is distinct from v_uid)
       or (v_uid is null and (v_t.user_id is not null or v_t.guest_token is distinct from p_guest_token)) then
      raise exception 'SUPPORT_NOT_FOUND';
    end if;
    if v_t.status = 'closed' then raise exception 'SUPPORT_CLOSED'; end if;
    if (select count(*) from public.support_messages m where m.ticket_id = v_t.id and not m.is_staff and m.created_at > now() - interval '1 minute') >= 10 then
      raise exception 'SUPPORT_TOO_FAST';
    end if;
    if (select count(*) from public.support_messages m where m.ticket_id = v_t.id and not m.is_staff) >= 200 then
      raise exception 'SUPPORT_DIALOG_FULL';
    end if;
    insert into public.support_messages (ticket_id, author_id, is_staff, body) values (v_t.id, v_uid, false, v_body);
    -- тариф мог смениться после начала диалога: Pro сразу попадает в приоритетную очередь
    if v_uid is not null then v_level := public.plan_level(v_uid); end if;
    update public.support_tickets t
       set status = 'open', updated_at = now(), lang = coalesce(public._support_lang(p_lang), t.lang),
           plan = coalesce(v_level, t.plan), priority = t.priority or coalesce(v_level = 'pro', false)
     where t.id = v_t.id returning * into v_t;
    return jsonb_build_object('id', v_t.id, 'priority', v_t.priority);
  end if;

  -- новый диалог: защита от спама (на игрока, гостя, адрес и общий предел гостевых)
  if v_uid is not null then
    perform pg_advisory_xact_lock(hashtextextended('support:' || v_uid::text, 0));
    if (select count(*) from public.support_tickets t where t.user_id = v_uid and t.status <> 'closed') >= 5
       or (select count(*) from public.support_tickets t where t.user_id = v_uid and t.created_at > now() - interval '1 day') >= 10 then
      raise exception 'SUPPORT_LIMIT';
    end if;
    v_level := public.plan_level(v_uid);
  else
    perform pg_advisory_xact_lock(hashtextextended('support-guest', 0));
    v_ip := public._client_ip();
    if (select count(*) from public.support_tickets t where t.guest_token = p_guest_token and t.status <> 'closed') >= 3
       or (select count(*) from public.support_tickets t where lower(t.guest_email) = lower(btrim(p_guest_email)) and t.created_at > now() - interval '1 day') >= 5
       or (v_ip is not null and (select count(*) from public.support_tickets t    -- у IPv6 одному абоненту принадлежит целая сеть адресов
                                    where (t.guest_ip = v_ip or (family(v_ip) = 6 and public._ip_net(t.guest_ip) = public._ip_net(v_ip)))
                                      and t.created_at > now() - interval '1 hour') >= 5) then
      raise exception 'SUPPORT_LIMIT';
    end if;
    if (select count(*) from public.support_tickets t where t.guest_email is not null and t.created_at > now() - interval '1 hour') >= 120 then
      raise exception 'SUPPORT_BUSY';
    end if;
    v_level := 'free';
  end if;

  v_subject := btrim(left(regexp_replace(v_body, '\s+', ' ', 'g'), 80));       -- тема — начало сообщения

  insert into public.support_tickets (user_id, guest_email, guest_token, guest_ip, subject, priority, plan, source, lang)
  values (v_uid, case when v_uid is null then lower(btrim(p_guest_email)) end, case when v_uid is null then p_guest_token end,
          v_ip, v_subject, v_level = 'pro', v_level, 'chat', public._support_lang(p_lang))
  returning * into v_t;
  insert into public.support_messages (ticket_id, author_id, is_staff, body) values (v_t.id, v_uid, false, v_body);
  return jsonb_build_object('id', v_t.id, 'priority', v_t.priority);
end
$$;

-- обращение из формы на странице поддержки
drop function if exists public.create_support_ticket(text, text);
create or replace function public.create_support_ticket(p_subject text, p_body text, p_lang text default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid     uuid := auth.uid();
  v_level   text;
  v_id      uuid;
  v_subject text := left(btrim(coalesce(p_subject, ''), E' \t\r\n'), 120);
  v_body    text := left(btrim(coalesce(p_body, ''), E' \t\r\n'), 4000);
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode = '28000'; end if;
  if v_subject = '' or v_body = '' then raise exception 'BAD_PAYLOAD'; end if;
  perform pg_advisory_xact_lock(hashtextextended('support:' || v_uid::text, 0));
  if (select count(*) from public.support_tickets t where t.user_id = v_uid and t.status <> 'closed') >= 5
     or (select count(*) from public.support_tickets t where t.user_id = v_uid and t.created_at > now() - interval '1 day') >= 10 then
    raise exception 'SUPPORT_LIMIT';
  end if;
  v_level := public.plan_level(v_uid);
  insert into public.support_tickets (user_id, subject, priority, plan, lang)
  values (v_uid, v_subject, v_level = 'pro', v_level, public._support_lang(p_lang))
  returning id into v_id;
  insert into public.support_messages (ticket_id, author_id, is_staff, body) values (v_id, v_uid, false, v_body);
  return jsonb_build_object('id', v_id, 'priority', v_level = 'pro');
end
$$;

-- гость вошёл в аккаунт: его диалоги (и ответы в них) переходят в аккаунт
create or replace function public.support_claim_guest(p_guest_token uuid)
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  v_n integer;
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED' using errcode = '28000'; end if;
  if p_guest_token is null then return 0; end if;
  update public.support_tickets t set user_id = auth.uid(), guest_token = null
   where t.guest_token = p_guest_token and t.user_id is null;
  get diagnostics v_n = row_count;
  return v_n;
end
$$;

-- текст игрока в письме: кавычки тоже экранируются, чтобы он не вышел за пределы атрибута
create or replace function public._html(p text)
returns text language sql immutable set search_path = ''
as $$
  select replace(replace(replace(replace(replace(replace(coalesce(p, ''), '&', '&amp;'), '<', '&lt;'), '>', '&gt;'), '"', '&quot;'), '''', '&#39;'), E'\n', '<br>')
$$;

-- последние письма поддержки: админка показывает, дошло ли письмо до почтового сервиса
create table if not exists public.support_mail_log (
  id         bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  kind       text not null,
  request_id bigint
);
alter table public.support_mail_log enable row level security;
revoke all on public.support_mail_log from anon, authenticated;

create or replace function public._support_mail(p_to text, p_subject text, p_html text, p_reply_to text default null)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_key  text;
  v_from text;
  v_body jsonb;
  v_id   bigint;
begin
  if p_to is null or to_regclass('vault.decrypted_secrets') is null or to_regnamespace('net') is null then
    return;
  end if;
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1' into v_key using 'resend_api_key';
  if v_key is null or v_key = '' then return; end if;
  select s.from_email into v_from from public.support_settings s where s.id = 1;
  v_body := jsonb_build_object('from', coalesce(v_from, 'EZPick Support <noreply@ezpick.pro>'), 'to', jsonb_build_array(p_to),
                               'subject', left(regexp_replace(p_subject, '[\r\n]+', ' ', 'g'), 200), 'html', p_html);
  if p_reply_to is not null then v_body := v_body || jsonb_build_object('reply_to', p_reply_to); end if;
  execute 'select net.http_post(url := $1, body := $2, headers := $3)' into v_id
    using 'https://api.resend.com/emails', v_body,
          jsonb_build_object('Authorization', 'Bearer ' || v_key, 'Content-Type', 'application/json');
  insert into public.support_mail_log (kind, request_id) values (case when p_reply_to is null then 'player' else 'operator' end, v_id);
exception when others then
  -- письмо не должно ломать отправку сообщения в чат
  raise warning 'support mail skipped: %', sqlerrm;
end
$$;

-- «выключено» и «только новые» касаются писем оператору. Игрок письмо с ответом получает всегда — мы ему это обещаем
create or replace function public._support_notify()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_t     public.support_tickets%rowtype;
  v_s     public.support_settings%rowtype;
  v_first boolean;
  v_who   text;
  v_mail  text;
  v_lang  text;
  v_quote text := '<blockquote style="border-left:3px solid #F59E0B;margin:0;padding:8px 12px;background:#f6f6f6">'
                  || public._html(new.body) || '</blockquote>';
begin
  select * into v_t from public.support_tickets t where t.id = new.ticket_id;
  select * into v_s from public.support_settings s where s.id = 1;
  v_mail := coalesce((select u.email from auth.users u where u.id = v_t.user_id), v_t.guest_email);

  if not new.is_staff then
    if v_s.notify_on = 'off' then return new; end if;
    v_first := not exists (select 1 from public.support_messages m where m.ticket_id = new.ticket_id and m.id <> new.id);
    if v_s.notify_on = 'new' and not v_first then return new; end if;
    -- игрок пишет частями: одно письмо оператору на диалог в 10 минут, пока оператор не ответил
    if not v_first and exists (
         select 1 from public.support_messages m
          where m.ticket_id = new.ticket_id and m.id <> new.id and not m.is_staff and m.created_at > now() - interval '10 minutes'
            and not exists (select 1 from public.support_messages a where a.ticket_id = m.ticket_id and a.is_staff and a.created_at >= m.created_at)) then
      return new;
    end if;
    v_who := coalesce((select p.username from public.profiles p where p.id = v_t.user_id), v_t.guest_email, '—');
    perform public._support_mail(
      v_s.notify_email,
      case when v_t.priority then '[PRO] ' else '' end || case when v_first then 'Новое обращение: ' else 'Новое сообщение: ' end || v_t.subject,
      '<p><b>' || public._html(v_who) || '</b>' || case when v_t.priority then ' · <b style="color:#10B981">PRO — приоритет</b>' else '' end
        || coalesce(' · ' || public._html(v_mail), '') || '</p>' || v_quote
        || '<p><a href="' || v_s.site_url || '/ru/admin/payouts">Ответить в админке →</a></p>',
      v_mail);
    return new;
  end if;

  v_lang := coalesce(v_t.lang, 'ru');
  perform public._support_mail(
    v_mail,
    case v_lang when 'en' then 'EZPick support replied: ' when 'pl' then 'Odpowiedź wsparcia EZPick: '
                when 'pt-BR' then 'Resposta do suporte EZPick: ' when 'zh-CN' then 'EZPick 客服回复：' else 'Ответ поддержки EZPick: ' end || v_t.subject,
    '<p>' || case v_lang
               when 'en' then 'Support has replied to your message “' || public._html(v_t.subject) || '”:'
               when 'pl' then 'Wsparcie odpowiedziało na Twoją wiadomość „' || public._html(v_t.subject) || '”:'
               when 'pt-BR' then 'O suporte respondeu à sua mensagem “' || public._html(v_t.subject) || '”:'
               when 'zh-CN' then '客服已回复您的消息“' || public._html(v_t.subject) || '”：'
               else 'Поддержка ответила на ваше обращение «' || public._html(v_t.subject) || '»:' end || '</p>'
      || replace(v_quote, '#F59E0B', '#10B981')
      || '<p><a href="' || v_s.site_url || '/' || v_lang || '/support">'
      || case v_lang when 'en' then 'Open the conversation' when 'pl' then 'Otwórz rozmowę' when 'pt-BR' then 'Abrir a conversa'
                     when 'zh-CN' then '打开对话' else 'Открыть переписку' end || ' →</a></p>');
  return new;
end
$$;

-- настройки поддержки и судьба последнего письма: 200 — почтовый сервис принял, иначе видно, что не так
create or replace function public.admin_support_settings()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_s    public.support_settings%rowtype;
  v_key  boolean := false;
  v_mail public.support_mail_log%rowtype;
  v_res  jsonb;
begin
  if not public.is_admin() then raise exception 'FORBIDDEN'; end if;
  select * into v_s from public.support_settings s where s.id = 1;
  if to_regclass('vault.decrypted_secrets') is not null then
    execute 'select exists (select 1 from vault.decrypted_secrets where name = $1 and coalesce(decrypted_secret, '''') <> '''')' into v_key using 'resend_api_key';
  end if;
  select * into v_mail from public.support_mail_log m order by m.id desc limit 1;
  if v_mail.id is not null and to_regclass('net._http_response') is not null then
    begin
      execute 'select jsonb_build_object(''status'', r.status_code, ''error'', left(coalesce(r.error_msg, case when r.status_code >= 300 then r.content end), 300))
                 from net._http_response r where r.id = $1' into v_res using v_mail.request_id;
    exception when others then
      v_res := null;
    end;
  end if;
  return jsonb_build_object('notify_email', v_s.notify_email, 'from_email', v_s.from_email, 'notify_on', v_s.notify_on,
                            'resend_key', v_key, 'pg_net', to_regnamespace('net') is not null,
                            'last_mail', case when v_mail.id is not null then
                              jsonb_build_object('at', v_mail.created_at, 'kind', v_mail.kind) || coalesce(v_res, '{}'::jsonb) end);
end
$$;

-- предел сообщений — для игрока; оператор ответит и в длинном диалоге
create or replace function public.reply_support_ticket(p_ticket uuid, p_body text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid   uuid := auth.uid();
  v_t     public.support_tickets%rowtype;
  v_staff boolean := public.is_admin();
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode = '28000'; end if;
  if btrim(coalesce(p_body, ''), E' \t\r\n') = '' then raise exception 'BAD_PAYLOAD'; end if;
  select * into v_t from public.support_tickets t where t.id = p_ticket for update;
  if not found or (v_t.user_id is distinct from v_uid and not v_staff) then raise exception 'SUPPORT_NOT_FOUND'; end if;
  -- админ, пишущий в своё же обращение, отвечает как игрок
  v_staff := v_staff and v_t.user_id is distinct from v_uid;
  if not v_staff and (select count(*) from public.support_messages m where m.ticket_id = p_ticket and not m.is_staff) >= 200 then
    raise exception 'SUPPORT_DIALOG_FULL';
  end if;
  insert into public.support_messages (ticket_id, author_id, is_staff, body)
  values (p_ticket, v_uid, v_staff, left(btrim(p_body, E' \t\r\n'), 4000));
  update public.support_tickets t set status = case when v_staff then 'answered' else 'open' end, updated_at = now()
   where t.id = p_ticket;
  if not v_staff then
    update public.support_tickets t set plan = l.level, priority = t.priority or l.level = 'pro'
      from (select public.plan_level(v_uid) as level) l where t.id = p_ticket;
  end if;
  if v_staff then
    insert into public.support_operators (user_id, last_seen) values (v_uid, now())
    on conflict (user_id) do update set last_seen = now();
  end if;
  return jsonb_build_object('ok', true);
end
$$;

-- одно обращение для списка. p_full = false — только последнее сообщение, сколько их всего — в messages_count
create or replace function public._support_ticket(t public.support_tickets, p_staff boolean, p_full boolean)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'id', t.id, 'subject', t.subject, 'status', t.status, 'priority', t.priority, 'plan', t.plan, 'source', t.source,
    'created_at', t.created_at, 'updated_at', t.updated_at, 'user_id', t.user_id,
    'username', coalesce((select p.username from public.profiles p where p.id = t.user_id), t.guest_email),
    'guest', t.user_id is null,
    'email', case when p_staff then coalesce((select u.email from auth.users u where u.id = t.user_id), t.guest_email) end,
    'messages_count', (select count(*) from public.support_messages m where m.ticket_id = t.id),
    'messages', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'is_staff', m.is_staff, 'body', m.body, 'created_at', m.created_at) order by m.created_at, m.id), '[]'::jsonb)
                   from (select * from public.support_messages x where x.ticket_id = t.id
                          order by x.created_at desc, x.id desc limit case when p_full then null else 1 end) m))
$$;

-- закрытое обращение целиком: в общем списке у него только последнее сообщение
create or replace function public.admin_support_ticket(p_ticket uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_t public.support_tickets%rowtype;
begin
  perform public._require_admin();
  select * into v_t from public.support_tickets t where t.id = p_ticket;
  if not found then raise exception 'SUPPORT_NOT_FOUND'; end if;
  return public._support_ticket(v_t, true, true);
end
$$;

-- очередь оператора: ждущие и приоритетные не выпадают из списка за свежими закрытыми.
-- Список перечитывается несколько раз в минуту, поэтому переписка закрытых обращений в него не входит
create or replace function public.support_tickets_list(p_all boolean default false)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode = '28000'; end if;
  if p_all and not public.is_admin() then raise exception 'FORBIDDEN'; end if;
  return coalesce((
    select jsonb_agg(public._support_ticket(t, p_all, not p_all or t.status <> 'closed')
           order by case when p_all then (t.status = 'closed')::int else 0 end, case when p_all then (not t.priority)::int else 0 end, t.updated_at desc)
      from (select * from public.support_tickets x
             where (p_all or x.user_id = v_uid)
             order by case when p_all then (x.status = 'closed')::int else 0 end, case when p_all then (not x.priority)::int else 0 end, x.updated_at desc
             limit 300) t
  ), '[]'::jsonb);
end
$$;

-- ---------------------------------------------------------------------
-- 8. Права на функции: полный список того, что можно вызвать снаружи.
--    Остальные функции доступны только самой базе и серверу
-- ---------------------------------------------------------------------
do $$
declare
  f       record;
  v_guest text[] := array[
    'is_admin', 'get_tournament_pool', 'season_leaderboard', 'season_leaderboard_pro', 'pro_flags', 'get_quarter_draw',
    'get_live_score', 'get_coins', 'support_status', 'support_chat_send', 'support_guest_list', 'support_guest_close'];
  v_user  text[] := array[
    -- проверка таблицы долей при сохранении турнира и сезона
    'pct_sum',
    -- игрок
    'get_my_club', 'get_my_account', 'get_my_subscription', 'get_my_entry', 'get_my_pickem_history', 'get_my_stage_picks',
    'get_my_finance_history', 'get_my_sign_ins', 'submit_pickem', 'save_stage_picks', 'submit_bonus_answers',
    'create_payment_intent', 'cancel_my_subscription', 'cancel_auto_renew', 'link_steam', 'add_payout_account',
    'remove_payout_account', 'request_withdrawal', 'use_insurance_swiss', 'use_insurance_playoff', 'team_form',
    'stage_pick_distribution', 'create_league', 'join_league', 'leave_league', 'my_leagues', 'league_standings',
    'create_support_ticket', 'reply_support_ticket', 'close_support_ticket', 'support_tickets_list', 'support_heartbeat', 'support_claim_guest',
    -- админ: внутри каждой — проверка is_admin()
    'admin_set_ban', 'admin_set_swiss_results', 'admin_derive_swiss_results', 'admin_grant_subscription', 'admin_verify_steam',
    'admin_set_withdrawal_status', 'admin_withdrawal_review', 'admin_user_dossier', 'admin_user_stage_picks', 'admin_set_stage',
    'advance_tournament_stage', 'admin_preview_settlement', 'settle_tournament', 'settle_season', 'admin_vrs_sync',
    'admin_list_quarter_draws', 'admin_save_quarter_draw', 'admin_quarter_qualifiers', 'admin_settle_quarter_draw',
    'admin_support_settings', 'admin_support_ticket', 'admin_payment_methods', 'admin_sign_ins',
    -- появятся в 0024 и 0025: чтобы повторный запуск этой миграции их не закрыл
    'admin_withdrawals', 'admin_unlink_steam', 'admin_release_payout_details', 'admin_payment_alerts', 'season_place', 'set_username', 'admin_delete_tournament',
    'admin_set_stage_teams', 'admin_replace_stage_team', 'admin_set_playoff_pairs', 'admin_clear_stage_results', 'admin_set_jackpot'];
begin
  for f in
    select p.oid::regprocedure as sig, p.proname as name
      from pg_catalog.pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
       and not exists (select 1 from pg_catalog.pg_depend d where d.objid = p.oid and d.deptype = 'e')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.name = any (v_guest) then
      execute format('grant execute on function %s to anon, authenticated', f.sig);
    elsif f.name = any (v_user) then
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end
$$;

-- ---------------------------------------------------------------------
-- Уборка по расписанию (если в проекте включён pg_cron)
-- ---------------------------------------------------------------------
create or replace function public._forget_addresses()
returns void language sql security definer set search_path = ''
as $$
  update public.support_tickets t set guest_ip = null where t.guest_ip is not null and t.created_at < now() - interval '7 days';
  delete from public.sign_in_log l where l.created_at < now() - interval '180 days';
  delete from public.support_mail_log m where m.created_at < now() - interval '30 days';
$$;
revoke all on function public._forget_addresses() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('pickem-forget-addresses', '40 3 * * *', 'select public._forget_addresses()');
  end if;
end
$$;

notify pgrst, 'reload schema';
