-- =====================================================================
-- CS2 Pick'Em Club — 0017: техподдержка на сайте
-- Игрок пишет обращение в профиле, админ отвечает в админке («Выплаты и заявки»).
-- Обращения игроков Pro помечаются приоритетными (priority) и стоят первыми.
-- Запись — только через RPC; чтение — свои обращения (админ — все).
-- =====================================================================

create table public.support_tickets (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  subject    text not null check (length(btrim(subject)) between 3 and 120),
  status     text not null default 'open' check (status in ('open', 'answered', 'closed')),
  priority   boolean not null default false,
  plan       text not null default 'free',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index support_tickets_user_idx on public.support_tickets (user_id, updated_at desc);
create index support_tickets_queue_idx on public.support_tickets (status, priority desc, updated_at);

create table public.support_messages (
  id         uuid primary key default gen_random_uuid(),
  ticket_id  uuid not null references public.support_tickets (id) on delete cascade,
  author_id  uuid references auth.users (id) on delete set null,
  is_staff   boolean not null default false,
  body       text not null check (length(btrim(body)) between 1 and 4000),
  created_at timestamptz not null default now()
);
create index support_messages_ticket_idx on public.support_messages (ticket_id, created_at);

alter table public.support_tickets enable row level security;
alter table public.support_messages enable row level security;
grant select on public.support_tickets, public.support_messages to authenticated;
create policy support_tickets_read on public.support_tickets for select to authenticated
  using (user_id = (select auth.uid()) or public.is_admin());
create policy support_messages_read on public.support_messages for select to authenticated
  using (public.is_admin() or exists (select 1 from public.support_tickets t where t.id = ticket_id and t.user_id = (select auth.uid())));

-- новое обращение (защита от спама: ≤ 5 открытых и ≤ 10 за сутки)
create or replace function public.create_support_ticket(p_subject text, p_body text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid   uuid := auth.uid();
  v_level text;
  v_id    uuid;
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode = '28000'; end if;
  if length(btrim(coalesce(p_subject, ''))) < 3 or length(btrim(coalesce(p_body, ''))) < 1 then raise exception 'BAD_PAYLOAD'; end if;
  perform pg_advisory_xact_lock(hashtextextended('support:' || v_uid::text, 0));
  if (select count(*) from public.support_tickets t where t.user_id = v_uid and t.status <> 'closed') >= 5
     or (select count(*) from public.support_tickets t where t.user_id = v_uid and t.created_at > now() - interval '1 day') >= 10 then
    raise exception 'SUPPORT_LIMIT';
  end if;
  v_level := public.plan_level(v_uid);
  insert into public.support_tickets (user_id, subject, priority, plan)
  values (v_uid, left(btrim(p_subject), 120), v_level = 'pro', v_level)
  returning id into v_id;
  insert into public.support_messages (ticket_id, author_id, is_staff, body)
  values (v_id, v_uid, false, left(btrim(p_body), 4000));
  return jsonb_build_object('id', v_id, 'priority', v_level = 'pro');
end
$$;

-- ответ: игрок — в своё обращение (переоткрывает), админ — в любое (статус «есть ответ»)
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
  if not found or (v_t.user_id <> v_uid and not v_staff) then raise exception 'SUPPORT_NOT_FOUND'; end if;
  if (select count(*) from public.support_messages m where m.ticket_id = p_ticket) >= 200 then raise exception 'SUPPORT_LIMIT'; end if;
  -- админ, пишущий в своё же обращение, отвечает как игрок
  v_staff := v_staff and v_t.user_id <> v_uid;
  insert into public.support_messages (ticket_id, author_id, is_staff, body)
  values (p_ticket, v_uid, v_staff, left(btrim(p_body), 4000));
  update public.support_tickets t set status = case when v_staff then 'answered' else 'open' end, updated_at = now()
   where t.id = p_ticket;
  return jsonb_build_object('ok', true);
end
$$;

create or replace function public.close_support_ticket(p_ticket uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED' using errcode = '28000'; end if;
  update public.support_tickets t set status = 'closed', updated_at = now()
   where t.id = p_ticket and (t.user_id = auth.uid() or public.is_admin());
  if not found then raise exception 'SUPPORT_NOT_FOUND'; end if;
  return jsonb_build_object('ok', true);
end
$$;

-- переписка: свои обращения (игрок) или очередь (админ: открытые и приоритетные — первыми)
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
             'id', t.id, 'subject', t.subject, 'status', t.status, 'priority', t.priority, 'plan', t.plan,
             'created_at', t.created_at, 'updated_at', t.updated_at,
             'user_id', t.user_id, 'username', (select p.username from public.profiles p where p.id = t.user_id),
             'messages', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'is_staff', m.is_staff, 'body', m.body, 'created_at', m.created_at) order by m.created_at), '[]'::jsonb)
                            from public.support_messages m where m.ticket_id = t.id))
           order by case when p_all then (t.status = 'closed')::int else 0 end, case when p_all then (not t.priority)::int else 0 end, t.updated_at desc)
      from (select * from public.support_tickets x
             where (p_all or x.user_id = v_uid)
             order by x.updated_at desc limit 200) t
  ), '[]'::jsonb);
end
$$;

revoke all on function public.create_support_ticket(text, text), public.reply_support_ticket(uuid, text),
  public.close_support_ticket(uuid), public.support_tickets_list(boolean) from public, anon;
grant execute on function public.create_support_ticket(text, text), public.reply_support_ticket(uuid, text),
  public.close_support_ticket(uuid), public.support_tickets_list(boolean) to authenticated;
