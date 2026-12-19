-- =====================================================================
-- CS2 Pick'Em Club — 0018: онлайн-чат поддержки
-- • чат на всех страницах сайта, в т.ч. для гостей (гость — по e-mail и секретному токену в браузере);
-- • оператор (админ) отвечает из админки, сообщения приходят вживую (Supabase Realtime + опрос как запасной путь);
-- • статус «оператор онлайн» — по активности админки (heartbeat);
-- • каждое новое обращение и сообщение игрока дублируется на почту оператора, ответ оператора — игроку
--   (письма уходят прямо из базы через pg_net → Resend API; ключ Resend хранится в Supabase Vault).
-- =====================================================================

-- ---------------------------------------------------------------------
-- Гостевые обращения
-- ---------------------------------------------------------------------
alter table public.support_tickets alter column user_id drop not null;
alter table public.support_tickets add column if not exists guest_email text
  check (guest_email is null or guest_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$');
alter table public.support_tickets add column if not exists guest_token uuid;
alter table public.support_tickets add column if not exists source text not null default 'page'
  check (source in ('page', 'chat'));
alter table public.support_tickets add constraint support_tickets_owner_check
  check (user_id is not null or (guest_email is not null and guest_token is not null));
create index if not exists support_tickets_guest_idx on public.support_tickets (guest_token);

-- ---------------------------------------------------------------------
-- Настройки поддержки и операторы (только админ)
-- ---------------------------------------------------------------------
create table public.support_settings (
  id           smallint primary key default 1 check (id = 1),
  notify_email text check (notify_email is null or notify_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  from_email   text not null default 'EZPick Support <noreply@ezpick.pro>',
  site_url     text not null default 'https://ezpick.pro',
  notify_on    text not null default 'all' check (notify_on in ('all', 'new', 'off')),
  updated_at   timestamptz not null default now()
);
insert into public.support_settings (id) values (1) on conflict do nothing;
alter table public.support_settings enable row level security;
grant select, update on public.support_settings to authenticated;
create policy support_settings_admin on public.support_settings for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create table public.support_operators (
  user_id   uuid primary key references auth.users (id) on delete cascade,
  last_seen timestamptz not null default now()
);
alter table public.support_operators enable row level security;

-- ---------------------------------------------------------------------
-- Почта через Resend (pg_net + Vault). Без ключа или расширения — молча пропускает.
-- ---------------------------------------------------------------------
create or replace function public._support_mail(p_to text, p_subject text, p_html text, p_reply_to text default null)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_key  text;
  v_from text;
  v_body jsonb;
begin
  if p_to is null or to_regclass('vault.decrypted_secrets') is null or to_regnamespace('net') is null then
    return;
  end if;
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1' into v_key using 'resend_api_key';
  if v_key is null or v_key = '' then return; end if;
  select s.from_email into v_from from public.support_settings s where s.id = 1;
  v_body := jsonb_build_object('from', coalesce(v_from, 'EZPick Support <noreply@ezpick.pro>'), 'to', jsonb_build_array(p_to),
                               'subject', left(p_subject, 200), 'html', p_html);
  if p_reply_to is not null then v_body := v_body || jsonb_build_object('reply_to', p_reply_to); end if;
  execute 'select net.http_post(url := $1, body := $2, headers := $3)'
    using 'https://api.resend.com/emails', v_body,
          jsonb_build_object('Authorization', 'Bearer ' || v_key, 'Content-Type', 'application/json');
exception when others then
  -- письмо не должно ломать отправку сообщения в чат
  raise warning 'support mail skipped: %', sqlerrm;
end
$$;

create or replace function public._html(p text)
returns text language sql immutable set search_path = ''
as $$ select replace(replace(replace(replace(coalesce(p, ''), '&', '&amp;'), '<', '&lt;'), '>', '&gt;'), E'\n', '<br>') $$;

-- уведомления: новое сообщение игрока → оператору; ответ оператора → игроку
create or replace function public._support_notify()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_t     public.support_tickets%rowtype;
  v_s     public.support_settings%rowtype;
  v_first boolean;
  v_who   text;
  v_mail  text;
  v_link  text;
begin
  select * into v_t from public.support_tickets t where t.id = new.ticket_id;
  select * into v_s from public.support_settings s where s.id = 1;
  if v_s.notify_on = 'off' then return new; end if;
  v_first := not exists (select 1 from public.support_messages m where m.ticket_id = new.ticket_id and m.id <> new.id);
  v_who := coalesce((select p.username from public.profiles p where p.id = v_t.user_id), v_t.guest_email, '—');
  v_mail := coalesce((select u.email from auth.users u where u.id = v_t.user_id), v_t.guest_email);

  if not new.is_staff then
    if v_s.notify_on = 'new' and not v_first then return new; end if;
    perform public._support_mail(
      v_s.notify_email,
      case when v_t.priority then '[PRO] ' else '' end || case when v_first then 'Новое обращение: ' else 'Новое сообщение: ' end || v_t.subject,
      '<p><b>' || public._html(v_who) || '</b>' || case when v_t.priority then ' · <b style="color:#10B981">PRO — приоритет</b>' else '' end
        || coalesce(' · ' || public._html(v_mail), '') || '</p>'
        || '<blockquote style="border-left:3px solid #F59E0B;margin:0;padding:8px 12px;background:#f6f6f6">' || public._html(new.body) || '</blockquote>'
        || '<p><a href="' || v_s.site_url || '/ru/admin/payouts">Ответить в админке →</a></p>',
      v_mail);
  else
    v_link := v_s.site_url || '/ru/support';
    perform public._support_mail(
      v_mail,
      'Ответ поддержки EZPick: ' || v_t.subject,
      '<p>Поддержка ответила на ваше обращение «' || public._html(v_t.subject) || '»:</p>'
        || '<blockquote style="border-left:3px solid #10B981;margin:0;padding:8px 12px;background:#f6f6f6">' || public._html(new.body) || '</blockquote>'
        || '<p><a href="' || v_link || '">Открыть переписку →</a></p>');
  end if;
  return new;
end
$$;

drop trigger if exists support_messages_notify on public.support_messages;
create trigger support_messages_notify after insert on public.support_messages
  for each row execute function public._support_notify();

-- ---------------------------------------------------------------------
-- Чат: создать / дописать (игрок или гость), прочитать свои диалоги
-- ---------------------------------------------------------------------
create or replace function public.support_chat_send(p_body text, p_ticket uuid default null,
                                                    p_guest_email text default null, p_guest_token uuid default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid   uuid := auth.uid();
  v_t     public.support_tickets%rowtype;
  v_body  text := left(btrim(coalesce(p_body, '')), 4000);
  v_level text;
begin
  if v_body = '' then raise exception 'BAD_PAYLOAD'; end if;
  if v_uid is null and (p_guest_token is null or p_guest_email is null or p_guest_email !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
    raise exception 'GUEST_EMAIL_REQUIRED';
  end if;

  if p_ticket is not null then
    select * into v_t from public.support_tickets t where t.id = p_ticket for update;
    if not found or not ((v_uid is not null and v_t.user_id = v_uid) or (v_uid is null and v_t.guest_token = p_guest_token)) then
      raise exception 'SUPPORT_NOT_FOUND';
    end if;
    if v_t.status = 'closed' then raise exception 'SUPPORT_CLOSED'; end if;
    if (select count(*) from public.support_messages m where m.ticket_id = v_t.id and m.created_at > now() - interval '1 minute') >= 10 then
      raise exception 'SUPPORT_LIMIT';
    end if;
    insert into public.support_messages (ticket_id, author_id, is_staff, body) values (v_t.id, v_uid, false, v_body);
    update public.support_tickets t set status = 'open', updated_at = now() where t.id = v_t.id;
    return jsonb_build_object('id', v_t.id, 'priority', v_t.priority);
  end if;

  -- новый диалог: защита от спама (на игрока/гостя и общий лимит гостевых)
  if v_uid is not null then
    perform pg_advisory_xact_lock(hashtextextended('support:' || v_uid::text, 0));
    if (select count(*) from public.support_tickets t where t.user_id = v_uid and t.status <> 'closed') >= 5
       or (select count(*) from public.support_tickets t where t.user_id = v_uid and t.created_at > now() - interval '1 day') >= 10 then
      raise exception 'SUPPORT_LIMIT';
    end if;
    v_level := public.plan_level(v_uid);
  else
    perform pg_advisory_xact_lock(hashtextextended('support-guest', 0));
    if (select count(*) from public.support_tickets t where t.guest_token = p_guest_token and t.status <> 'closed') >= 3
       or (select count(*) from public.support_tickets t where lower(t.guest_email) = lower(p_guest_email) and t.created_at > now() - interval '1 day') >= 5 then
      raise exception 'SUPPORT_LIMIT';
    end if;
    if (select count(*) from public.support_tickets t where t.user_id is null and t.created_at > now() - interval '1 hour') >= 30 then
      raise exception 'SUPPORT_BUSY';
    end if;
    v_level := 'free';
  end if;

  insert into public.support_tickets (user_id, guest_email, guest_token, subject, priority, plan, source)
  values (v_uid, case when v_uid is null then lower(btrim(p_guest_email)) end, case when v_uid is null then p_guest_token end,
          left(regexp_replace(v_body, '\s+', ' ', 'g'), 80), v_level = 'pro', v_level, 'chat')
  returning * into v_t;
  insert into public.support_messages (ticket_id, author_id, is_staff, body) values (v_t.id, v_uid, false, v_body);
  return jsonb_build_object('id', v_t.id, 'priority', v_t.priority);
end
$$;

-- диалоги гостя по токену из браузера
create or replace function public.support_guest_list(p_guest_token uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', t.id, 'subject', t.subject, 'status', t.status, 'priority', t.priority, 'plan', t.plan,
           'created_at', t.created_at, 'updated_at', t.updated_at, 'user_id', t.user_id, 'username', t.guest_email,
           'messages', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'is_staff', m.is_staff, 'body', m.body, 'created_at', m.created_at) order by m.created_at), '[]'::jsonb)
                          from public.support_messages m where m.ticket_id = t.id))
         order by t.updated_at desc), '[]'::jsonb)
    from public.support_tickets t
   where p_guest_token is not null and t.guest_token = p_guest_token
$$;

create or replace function public.support_guest_close(p_guest_token uuid, p_ticket uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  update public.support_tickets t set status = 'closed', updated_at = now()
   where t.id = p_ticket and t.guest_token = p_guest_token;
  if not found then raise exception 'SUPPORT_NOT_FOUND'; end if;
  return jsonb_build_object('ok', true);
end
$$;

-- список обращений (заменяет версию 0017): + e-mail гостя и источник для админки
create or replace function public.support_tickets_list(p_all boolean default false)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode = '28000'; end if;
  if p_all and not public.is_admin() then raise exception 'FORBIDDEN'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', t.id, 'subject', t.subject, 'status', t.status, 'priority', t.priority, 'plan', t.plan, 'source', t.source,
             'created_at', t.created_at, 'updated_at', t.updated_at, 'user_id', t.user_id,
             'username', coalesce((select p.username from public.profiles p where p.id = t.user_id), t.guest_email),
             'guest', t.user_id is null,
             'email', case when p_all then coalesce((select u.email from auth.users u where u.id = t.user_id), t.guest_email) end,
             'messages', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'is_staff', m.is_staff, 'body', m.body, 'created_at', m.created_at) order by m.created_at), '[]'::jsonb)
                            from public.support_messages m where m.ticket_id = t.id))
           order by case when p_all then (t.status = 'closed')::int else 0 end, case when p_all then (not t.priority)::int else 0 end, t.updated_at desc)
      from (select * from public.support_tickets x
             where (p_all or x.user_id = v_uid)
             order by x.updated_at desc limit 300) t
  ), '[]'::jsonb);
end
$$;

-- ответ (заменяет 0017): владелец — только игрок-автор (у гостевых обращений user_id пустой)
create or replace function public.reply_support_ticket(p_ticket uuid, p_body text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid   uuid := auth.uid();
  v_t     public.support_tickets%rowtype;
  v_staff boolean := public.is_admin();
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode = '28000'; end if;
  if length(btrim(coalesce(p_body, ''))) < 1 then raise exception 'BAD_PAYLOAD'; end if;
  select * into v_t from public.support_tickets t where t.id = p_ticket for update;
  if not found or (v_t.user_id is distinct from v_uid and not v_staff) then raise exception 'SUPPORT_NOT_FOUND'; end if;
  if (select count(*) from public.support_messages m where m.ticket_id = p_ticket) >= 200 then raise exception 'SUPPORT_LIMIT'; end if;
  v_staff := v_staff and v_t.user_id is distinct from v_uid;
  insert into public.support_messages (ticket_id, author_id, is_staff, body)
  values (p_ticket, v_uid, v_staff, left(btrim(p_body), 4000));
  update public.support_tickets t set status = case when v_staff then 'answered' else 'open' end, updated_at = now()
   where t.id = p_ticket;
  if v_staff then
    insert into public.support_operators (user_id, last_seen) values (v_uid, now())
    on conflict (user_id) do update set last_seen = now();
  end if;
  return jsonb_build_object('ok', true);
end
$$;

-- ---------------------------------------------------------------------
-- Оператор онлайн
-- ---------------------------------------------------------------------
create or replace function public.support_heartbeat()
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'FORBIDDEN'; end if;
  insert into public.support_operators (user_id, last_seen) values (auth.uid(), now())
  on conflict (user_id) do update set last_seen = now();
  return jsonb_build_object('ok', true);
end
$$;

create or replace function public.support_status()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('online', exists (select 1 from public.support_operators o where o.last_seen > now() - interval '2 minutes'))
$$;

-- настройки почты для админки (ключ Resend не отдаётся — только факт, что он задан)
create or replace function public.admin_support_settings()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_s   public.support_settings%rowtype;
  v_key boolean := false;
begin
  if not public.is_admin() then raise exception 'FORBIDDEN'; end if;
  select * into v_s from public.support_settings s where s.id = 1;
  if to_regclass('vault.decrypted_secrets') is not null then
    execute 'select exists (select 1 from vault.decrypted_secrets where name = $1 and coalesce(decrypted_secret, '''') <> '''')' into v_key using 'resend_api_key';
  end if;
  return jsonb_build_object('notify_email', v_s.notify_email, 'from_email', v_s.from_email, 'notify_on', v_s.notify_on,
                            'resend_key', v_key, 'pg_net', to_regnamespace('net') is not null);
end
$$;

-- ---------------------------------------------------------------------
-- Realtime: новые сообщения и статусы приходят вживую (RLS — свои / все для админа)
-- ---------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table public.support_messages;
    exception when duplicate_object then null;
    end;
    begin
      alter publication supabase_realtime add table public.support_tickets;
    exception when duplicate_object then null;
    end;
  end if;
end
$$;

-- ---------------------------------------------------------------------
-- Права
-- ---------------------------------------------------------------------
revoke all on function public._support_mail(text, text, text, text), public._support_notify(), public._html(text) from public, anon, authenticated;
revoke all on function public.support_chat_send(text, uuid, text, uuid), public.support_guest_list(uuid), public.support_guest_close(uuid, uuid),
  public.support_heartbeat(), public.support_status(), public.admin_support_settings() from public;
grant execute on function public.support_chat_send(text, uuid, text, uuid), public.support_guest_list(uuid),
  public.support_guest_close(uuid, uuid), public.support_status() to anon, authenticated;
grant execute on function public.support_heartbeat(), public.admin_support_settings() to authenticated;
