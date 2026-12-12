-- =====================================================================
-- Аккаунт / Профиль игрока.
-- Только чтение: сводка, история Pick'Em по этапам, детализация прогноза,
-- финансовая история. Ничего не начисляет и не меняет — все суммы, статусы
-- и очки берутся из серверных таблиц (entry_scores, ledger, withdrawals, wallets).
-- Игрок видит только свои данные (auth.uid()), админ — любого игрока (_require_admin).
-- =====================================================================

-- ---------------------------------------------------------------------
-- Статус проверки аккаунта (антимультиаккаунт)
--   verified   — Steam подтверждён, есть реквизиты, нет коллизий
--   pending    — Steam привязан, но ещё не подтверждён
--   incomplete — нет Steam или реквизитов
--   flagged    — найдены коллизии Steam / реквизитов с другими аккаунтами
-- ---------------------------------------------------------------------
create or replace function public._account_verification(p_uid uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  with l as (select al.steam_id, al.steam_verified_at from public.account_links al where al.user_id = p_uid),
       pa as (select count(*) as n from public.payout_accounts x where x.user_id = p_uid),
       fl as (select count(*) as n from public.audit_log a
               where a.action in ('payout_details_collision', 'steam_collision')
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
-- История Pick'Em: турниры игрока → этапы (верные слоты/матчи, очки этапа)
-- Очки этапа считаются по тем же правилам, что и в settle_tournament
-- (очки слота × множитель этапа), без бонуса выслуги; итог турнира —
-- из entry_scores (после расчёта сервером).
-- ---------------------------------------------------------------------
create or replace function public._pickem_history(p_uid uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(x order by (x ->> 'starts_at') desc), '[]'::jsonb) from (
    select jsonb_build_object(
      'entry_id', e.id, 'tournament_id', t.id, 'slug', t.slug, 'name', t.name, 'status', t.status,
      'format', t.format, 'is_vip', t.is_vip, 'starts_at', t.starts_at, 'ends_at', t.ends_at,
      'updated_at', e.updated_at,
      'settled', es.entry_id is not null,
      'raw_points', es.raw_points, 'season_points', es.season_points, 'multiplier', es.multiplier,
      'correct_slots', es.correct_slots, 'total_slots', es.total_slots, 'mistakes', es.mistakes,
      'effective_mistakes', es.effective_mistakes, 'shield_used', coalesce(es.shield_used, false),
      'is_club', es.is_club, 'pool', es.pool, 'prize_cents', coalesce(es.prize_cents, 0),
      'stages', (
        select coalesce(jsonb_agg(sj order by (sj ->> 'ord')::int), '[]'::jsonb) from (
          select jsonb_build_object(
            'stage_id', st.id, 'ord', st.ord, 'name', st.name, 'kind', st.kind, 'status', st.status, 'lock_at', st.lock_at,
            'slots', case when st.kind = 'swiss' then st.slots_30 + st.slots_adv + st.slots_03
                          else (select count(*) from public.playoff_matches m where m.stage_id = st.id) end,
            'picks', case when st.kind = 'swiss'
                          then (select count(*) from public.swiss_picks sp where sp.entry_id = e.id and sp.stage_id = st.id)
                          else (select count(*) from public.playoff_picks pp join public.playoff_matches m on m.id = pp.match_id
                                 where pp.entry_id = e.id and m.stage_id = st.id) end,
            'decided', case when st.kind = 'swiss'
                          then (select count(*) from public.swiss_picks sp
                                  join public.swiss_results sr on sr.stage_id = sp.stage_id and sr.team_id = sp.team_id
                                 where sp.entry_id = e.id and sp.stage_id = st.id)
                          else (select count(*) from public.playoff_picks pp join public.playoff_matches m on m.id = pp.match_id
                                 where pp.entry_id = e.id and m.stage_id = st.id and m.winner is not null) end,
            'correct', case when st.kind = 'swiss'
                          then (select count(*) from public.swiss_picks sp
                                  join public.swiss_results sr on sr.stage_id = sp.stage_id and sr.team_id = sp.team_id and sr.bucket = sp.bucket
                                 where sp.entry_id = e.id and sp.stage_id = st.id)
                          else (select count(*) from public.playoff_picks pp join public.playoff_matches m on m.id = pp.match_id
                                 where pp.entry_id = e.id and m.stage_id = st.id and m.winner = pp.team_id) end,
            'points', case when st.kind = 'swiss' then
                (select coalesce(sum(case sp.bucket when '3-0' then coalesce(se.pts_swiss_30, 5)
                                                   when 'advance' then coalesce(se.pts_swiss_advance, 2)
                                                   else coalesce(se.pts_swiss_03, 5) end
                                     * coalesce(se.stage_multipliers[least(st.ord, 3)], 1)), 0)
                   from public.swiss_picks sp
                   join public.swiss_results sr on sr.stage_id = sp.stage_id and sr.team_id = sp.team_id and sr.bucket = sp.bucket
                  where sp.entry_id = e.id and sp.stage_id = st.id)
              else
                (select coalesce(sum(case when m.round = fr.r then coalesce(se.pts_playoff_final, 10)
                                          when m.round = fr.r - 1 then coalesce(se.pts_playoff_sf, 5)
                                          else coalesce(se.pts_playoff_qf, 3) end
                                     * coalesce(se.stage_multipliers[3], 1)), 0)
                   from public.playoff_picks pp
                   join public.playoff_matches m on m.id = pp.match_id and m.winner = pp.team_id
                  where pp.entry_id = e.id and m.stage_id = st.id)
              end
          ) as sj
          from public.stages st
          left join lateral (select max(m2.round) as r from public.playoff_matches m2 where m2.stage_id = st.id) fr on true
         where st.tournament_id = t.id
        ) s
      ),
      'bonus', (
        select jsonb_build_object(
          'answered', count(*),
          'correct', count(*) filter (where not q.is_void and q.correct_option_id = ba.option_id),
          'points', coalesce(sum(q.points) filter (where not q.is_void and q.correct_option_id = ba.option_id), 0) * coalesce(se.bonus_multiplier, 1))
          from public.bonus_answers ba join public.bonus_questions q on q.id = ba.question_id
         where ba.entry_id = e.id)
    ) as x
    from public.pickem_entries e
    join public.tournaments t on t.id = e.tournament_id
    left join public.seasons se on se.id = t.season_id
    left join public.entry_scores es on es.entry_id = e.id
   where e.user_id = p_uid
  ) q
$$;

-- ---------------------------------------------------------------------
-- Детализация сохранённого прогноза на этапе: слот → команда → факт
-- ---------------------------------------------------------------------
create or replace function public._stage_picks(p_uid uuid, p_stage_id uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  with st as (select s.* from public.stages s where s.id = p_stage_id),
       e  as (select pe.id from public.pickem_entries pe join st on st.tournament_id = pe.tournament_id where pe.user_id = p_uid)
  select jsonb_build_object(
    'stage', (select jsonb_build_object('id', st.id, 'name', st.name, 'kind', st.kind, 'status', st.status, 'lock_at', st.lock_at) from st),
    'swiss', coalesce((
      select jsonb_agg(jsonb_build_object('team_id', sp.team_id, 'team', tm.name, 'tag', tm.tag, 'color', tm.color,
                                          'bucket', sp.bucket, 'actual', sr.bucket,
                                          'correct', case when sr.bucket is null then null else sr.bucket = sp.bucket end)
                       order by case sp.bucket when '3-0' then 1 when 'advance' then 2 else 3 end, tm.name)
        from public.swiss_picks sp join e on e.id = sp.entry_id
        join public.teams tm on tm.id = sp.team_id
        left join public.swiss_results sr on sr.stage_id = sp.stage_id and sr.team_id = sp.team_id
       where sp.stage_id = p_stage_id), '[]'::jsonb),
    'playoffs', coalesce((
      select jsonb_agg(jsonb_build_object('match_id', m.id, 'round', m.round, 'slot', m.slot,
                                          'team_id', pp.team_id, 'team', tm.name, 'tag', tm.tag, 'color', tm.color,
                                          'winner_id', m.winner, 'winner', wt.name, 'score_a', m.score_a, 'score_b', m.score_b,
                                          'correct', case when m.winner is null then null else m.winner = pp.team_id end)
                       order by m.round, m.slot)
        from public.playoff_picks pp join e on e.id = pp.entry_id
        join public.playoff_matches m on m.id = pp.match_id and m.stage_id = p_stage_id
        join public.teams tm on tm.id = pp.team_id
        left join public.teams wt on wt.id = m.winner), '[]'::jsonb)
  )
$$;

-- ---------------------------------------------------------------------
-- Сводка аккаунта: профиль, подписка/выслуга, баланс, сезон, проверка
-- ---------------------------------------------------------------------
create or replace function public._account_summary(p_uid uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_season uuid;
  v_lb     record;
begin
  select s.id into v_season from public.seasons s where s.status = 'active' order by s.starts_at desc limit 1;
  if v_season is null then
    select s.id into v_season from public.seasons s order by s.starts_at desc limit 1;
  end if;
  if v_season is not null then
    select * into v_lb from public.season_leaderboard(v_season, 100000) lb where lb.user_id = p_uid;
  end if;

  return jsonb_build_object(
    'user_id', p_uid,
    'username', (select p.username from public.profiles p where p.id = p_uid),
    'avatar_url', (select p.avatar_url from public.profiles p where p.id = p_uid),
    'created_at', (select p.created_at from public.profiles p where p.id = p_uid),
    'membership', (select jsonb_build_object('status', m.status, 'streak_months', m.streak_months,
                                             'period_end', m.current_period_end, 'canceled_at', m.canceled_at)
                     from public.memberships m where m.user_id = p_uid),
    'club_active', public.has_club_access(p_uid, now()),
    'tier', public.effective_tier(p_uid),
    'plan', (select jsonb_build_object('title', sp.title, 'price_cents', sp.price_cents, 'currency', sp.currency, 'period_months', sp.period_months)
               from public.subscription_plans sp where sp.is_active order by sp.sort limit 1),
    'wallet', coalesce((select jsonb_build_object('available_cents', w.available_cents, 'held_cents', w.held_cents,
                                                  'lifetime_won_cents', w.lifetime_won_cents)
                          from public.wallets w where w.user_id = p_uid),
                       jsonb_build_object('available_cents', 0, 'held_cents', 0, 'lifetime_won_cents', 0)),
    'season', case when v_season is null then null else jsonb_build_object(
                'id', v_season,
                'name', (select s.name from public.seasons s where s.id = v_season),
                'rank', v_lb.rank, 'points', v_lb.points, 'accuracy_pct', v_lb.accuracy_pct,
                'tournaments', v_lb.tournaments, 'perfect', v_lb.perfect, 'prize_cents', v_lb.prize_cents,
                'players', (select count(distinct es.user_id) from public.entry_scores es where es.season_id = v_season and es.is_club)) end,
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
                                   from public.payout_accounts pa where pa.user_id = p_uid), '[]'::jsonb)
  );
end
$$;

-- ---------------------------------------------------------------------
-- Финансовая история: заявки (с маской реквизитов) + призовые начисления
-- ---------------------------------------------------------------------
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
-- Публичные RPC: игрок — только про себя
-- ---------------------------------------------------------------------
create or replace function public.get_my_account()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED'; end if;
  return public._account_summary(auth.uid());
end
$$;

create or replace function public.get_my_pickem_history()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED'; end if;
  return public._pickem_history(auth.uid());
end
$$;

create or replace function public.get_my_stage_picks(p_stage_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED'; end if;
  return public._stage_picks(auth.uid(), p_stage_id);
end
$$;

create or replace function public.get_my_finance_history()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED'; end if;
  return public._finance_history(auth.uid());
end
$$;

-- ---------------------------------------------------------------------
-- Админ: досье игрока при проверке заявки (только чтение)
-- ---------------------------------------------------------------------
create or replace function public.admin_user_dossier(p_user_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  perform public._require_admin();
  if not exists (select 1 from public.profiles p where p.id = p_user_id) then raise exception 'USER_NOT_FOUND'; end if;
  return jsonb_build_object(
    'account', public._account_summary(p_user_id),
    'pickem',  public._pickem_history(p_user_id),
    'finance', public._finance_history(p_user_id));
end
$$;

create or replace function public.admin_user_stage_picks(p_user_id uuid, p_stage_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  perform public._require_admin();
  return public._stage_picks(p_user_id, p_stage_id);
end
$$;

-- внутренние функции недоступны напрямую из API
revoke all on function public._account_verification(uuid), public._pickem_history(uuid), public._stage_picks(uuid, uuid),
                       public._account_summary(uuid), public._finance_history(uuid) from public, anon, authenticated;

revoke all on function public.get_my_account(), public.get_my_pickem_history(), public.get_my_stage_picks(uuid),
                       public.get_my_finance_history(), public.admin_user_dossier(uuid), public.admin_user_stage_picks(uuid, uuid)
  from public, anon;
grant execute on function public.get_my_account(), public.get_my_pickem_history(), public.get_my_stage_picks(uuid),
                          public.get_my_finance_history(), public.admin_user_dossier(uuid), public.admin_user_stage_picks(uuid, uuid)
  to authenticated;
