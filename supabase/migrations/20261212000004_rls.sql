-- =====================================================================
-- CS2 Pick'Em Club — 0004: RLS и права доступа
-- Принцип: пользователи пишут ТОЛЬКО через RPC; прямой записи в таблицы
-- прогнозов, кошельков, леджера и заявок нет ни у кого, кроме security definer функций.
-- Админ правит справочники/конфиги напрямую (RLS: is_admin()), а результаты,
-- расчёт и выплаты — через RPC с проверкой роли.
-- =====================================================================

-- Бан/разбан (колонка is_banned не выдаётся на прямой UPDATE)
create or replace function public.admin_set_ban(p_user uuid, p_banned boolean, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  perform public._require_admin();
  update public.profiles p set is_banned = p_banned where p.id = p_user;
  perform public._audit(case when p_banned then 'user_banned' else 'user_unbanned' end, 'profiles', p_user,
                        jsonb_build_object('reason', p_reason));
  return jsonb_build_object('ok', found);
end
$$;

-- ---------------------------------------------------------------------
-- Включаем RLS на всех таблицах
-- ---------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'admins', 'profiles', 'account_links', 'subscription_plans', 'club_settings', 'tenure_tiers',
    'seasons', 'teams', 'tournaments', 'stages', 'stage_teams', 'swiss_results', 'playoff_matches',
    'bonus_questions', 'bonus_options', 'pickem_entries', 'swiss_picks', 'playoff_picks', 'bonus_answers',
    'memberships', 'subscription_payments', 'pool_contributions', 'season_shields', 'entry_scores',
    'wallets', 'ledger', 'payout_accounts', 'withdrawals', 'settlement_runs', 'audit_log'
  ] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end
$$;

-- ---------------------------------------------------------------------
-- Права на таблицы: сначала всё забираем, затем выдаём точечно
-- ---------------------------------------------------------------------
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

-- публичное чтение
grant select on
  public.profiles, public.teams, public.tournaments, public.stages, public.stage_teams,
  public.swiss_results, public.playoff_matches, public.bonus_questions, public.bonus_options,
  public.subscription_plans, public.tenure_tiers, public.club_settings, public.seasons, public.entry_scores
to anon, authenticated;

-- чтение своих данных (фильтр — RLS) и админ-чтение служебных таблиц
grant select on
  public.admins, public.account_links, public.pickem_entries, public.swiss_picks, public.playoff_picks,
  public.bonus_answers, public.memberships, public.subscription_payments, public.pool_contributions,
  public.season_shields, public.wallets, public.ledger, public.payout_accounts, public.withdrawals,
  public.settlement_runs, public.audit_log
to authenticated;

-- запись справочников и конфигов (разрешена только админу политиками ниже)
grant insert, update, delete on
  public.teams, public.tournaments, public.stages, public.stage_teams, public.playoff_matches,
  public.bonus_questions, public.bonus_options, public.subscription_plans, public.tenure_tiers,
  public.club_settings, public.seasons
to authenticated;

-- пользователь может менять только ник и аватар
grant update (username, avatar_url) on public.profiles to authenticated;

-- ---------------------------------------------------------------------
-- Политики
-- ---------------------------------------------------------------------

-- справочники: читают все, пишет админ
do $$
declare
  t text;
begin
  foreach t in array array[
    'teams', 'stage_teams', 'swiss_results', 'playoff_matches', 'bonus_options',
    'subscription_plans', 'tenure_tiers', 'club_settings', 'seasons', 'entry_scores'
  ] loop
    execute format('create policy %I on public.%I for select using (true)', t || '_read', t);
  end loop;

  foreach t in array array[
    'teams', 'tournaments', 'stages', 'stage_teams', 'playoff_matches', 'bonus_questions', 'bonus_options',
    'subscription_plans', 'tenure_tiers', 'club_settings', 'seasons'
  ] loop
    execute format(
      'create policy %I on public.%I for all to authenticated using (public.is_admin()) with check (public.is_admin())',
      t || '_admin_write', t);
  end loop;
end
$$;

-- черновики турниров видит только админ
create policy tournaments_read on public.tournaments for select
  using (status <> 'draft' or public.is_admin());
create policy stages_read on public.stages for select
  using (exists (select 1 from public.tournaments t where t.id = tournament_id and (t.status <> 'draft' or public.is_admin())));
create policy bonus_questions_read on public.bonus_questions for select
  using (exists (select 1 from public.tournaments t where t.id = tournament_id and (t.status <> 'draft' or public.is_admin())));

-- профили: публичные, правка своего ника/аватара
create policy profiles_read on public.profiles for select using (true);
create policy profiles_update_own on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

create policy admins_read_self on public.admins for select to authenticated
  using (user_id = (select auth.uid()));

-- собственные данные пользователя (+ полный доступ на чтение у админа)
do $$
declare
  t text;
begin
  foreach t in array array[
    'account_links', 'pickem_entries', 'memberships', 'subscription_payments',
    'season_shields', 'wallets', 'ledger', 'payout_accounts', 'withdrawals'
  ] loop
    execute format(
      'create policy %I on public.%I for select to authenticated using (user_id = (select auth.uid()) or public.is_admin())',
      t || '_read_own', t);
  end loop;

  foreach t in array array['swiss_picks', 'playoff_picks', 'bonus_answers'] loop
    execute format(
      'create policy %I on public.%I for select to authenticated using (
         public.is_admin() or exists (select 1 from public.pickem_entries e
                                      where e.id = entry_id and e.user_id = (select auth.uid())))',
      t || '_read_own', t);
  end loop;

  foreach t in array array['pool_contributions', 'settlement_runs', 'audit_log'] loop
    execute format('create policy %I on public.%I for select to authenticated using (public.is_admin())',
                   t || '_admin_read', t);
  end loop;
end
$$;

-- ---------------------------------------------------------------------
-- Права на функции
-- ---------------------------------------------------------------------
revoke all on all functions in schema public from public, anon, authenticated;

-- нужны политикам и check-ограничениям
grant execute on function public.is_admin() to anon, authenticated;
grant execute on function public.pct_sum(numeric[]) to anon, authenticated;

-- публичное чтение
grant execute on function public.get_tournament_pool(uuid) to anon, authenticated;
grant execute on function public.season_leaderboard(uuid, integer) to anon, authenticated;

-- пользовательские RPC
grant execute on function
  public.submit_pickem(uuid, jsonb),
  public.submit_bonus_answers(uuid, jsonb),
  public.get_my_entry(uuid),
  public.get_my_club(),
  public.cancel_my_subscription(),
  public.link_steam(text),
  public.add_payout_account(public.payout_method, text),
  public.remove_payout_account(uuid),
  public.request_withdrawal(uuid, bigint, uuid)
to authenticated;

-- админские RPC (внутри — проверка is_admin())
grant execute on function
  public.admin_set_swiss_results(uuid, jsonb),
  public.admin_grant_subscription(uuid, text, text),
  public.admin_verify_steam(uuid),
  public.admin_set_withdrawal_status(uuid, public.withdrawal_status, text),
  public.admin_withdrawal_review(uuid),
  public.admin_set_ban(uuid, boolean, text),
  public.settle_tournament(uuid),
  public.settle_season(uuid)
to authenticated;

-- только сервер (вебхук платёжного провайдера, pg_cron)
grant execute on function
  public.record_subscription_payment(uuid, text, text, text, bigint, text, timestamptz, timestamptz),
  public.record_subscription_cancel(uuid),
  public.lock_due_stages(),
  public.expire_memberships()
to service_role;

-- ---------------------------------------------------------------------
-- pg_cron (включите расширение в Supabase Dashboard → Database → Extensions)
-- ---------------------------------------------------------------------
-- select cron.schedule('lock-due-stages',    '* * * * *',  $$select public.lock_due_stages()$$);
-- select cron.schedule('expire-memberships', '15 * * * *', $$select public.expire_memberships()$$);
