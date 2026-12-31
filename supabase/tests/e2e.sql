-- =====================================================================
-- Сквозной тест серверной логики: прогнозы → блокировка → результаты →
-- расчёт (щит, множители, пулы) → идемпотентность → вывод → RLS.
-- Запуск: supabase/tests/run_local.sh
-- =====================================================================
\set ON_ERROR_STOP on
\pset pager off

create schema if not exists tests;
grant usage on schema tests to authenticated, anon;

-- ожидать ошибку с заданным текстом
create or replace function tests.expect_error(p_sql text, p_msg text)
returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'EXPECTED ERROR % BUT STATEMENT SUCCEEDED: %', p_msg, p_sql;
exception when others then
  if sqlerrm like 'EXPECTED ERROR%' then raise; end if;
  if position(p_msg in sqlerrm) = 0 then
    raise exception 'EXPECTED % GOT %', p_msg, sqlerrm;
  end if;
end $$;
grant execute on function tests.expect_error(text, text) to authenticated, anon;

create or replace function tests.as_user(p_uid uuid) returns void language sql as $$
  select set_config('request.jwt.claim.sub', coalesce(p_uid::text, ''), false)
$$;
grant execute on function tests.as_user(uuid) to authenticated, anon;

-- Идеальный прогноз швейцарки по сиду: 1-2 → 3-0, 3-8 → advance, 9-10 → 0-3
create or replace function tests.swiss_payload(p_stage uuid, p_swap boolean default false)
returns jsonb language sql as $$
  select jsonb_agg(jsonb_build_object('team_id', st.team_id, 'bucket',
           case
             when p_swap and st.seed = 1 then 'advance'
             when p_swap and st.seed = 3 then '3-0'
             when st.seed <= 2 then '3-0'
             when st.seed <= 8 then 'advance'
             else '0-3' end))
    from public.stage_teams st
   where st.stage_id = p_stage and st.seed <= 10
$$;
grant execute on function tests.swiss_payload(uuid, boolean) to authenticated;

-- Плей-офф: всегда побеждает team_a QF; в SF/финале — команда из верхней половины
create or replace function tests.playoff_payload(p_stage uuid)
returns jsonb language sql as $$
  with qf as (select m.slot, m.team_a from public.playoff_matches m where m.stage_id = p_stage and m.round = 1)
  select jsonb_agg(x) from (
    select jsonb_build_object('match_id', m.id, 'team_id',
             case m.round
               when 1 then m.team_a
               when 2 then (select qf.team_a from qf where qf.slot = 2 * m.slot - 1)
               else (select qf.team_a from qf where qf.slot = 1) end) as x
      from public.playoff_matches m where m.stage_id = p_stage
  ) s
$$;
grant execute on function tests.playoff_payload(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Пользователи
-- ---------------------------------------------------------------------
\set admin '00000000-0000-0000-0000-0000000000a1'
\set u2    '00000000-0000-0000-0000-0000000000b2'
\set u3    '00000000-0000-0000-0000-0000000000c3'
\set u4    '00000000-0000-0000-0000-0000000000d4'
\set u5    '00000000-0000-0000-0000-0000000000e5'

insert into auth.users (id, email) values
  (:'admin', 'admin@example.test'), (:'u2', 'perfect@example.test'), (:'u3', 'elite@example.test'),
  (:'u4', 'free@example.test'), (:'u5', 'contender@example.test');
insert into public.admins (user_id) values (:'admin');

select count(*) = 5 as profiles_created from public.profiles \gset
\if :profiles_created
\else
  \echo 'FAIL: profiles trigger' \quit
\endif

create temp table ids as
select (select s.id from public.stages s join public.tournaments t on t.id = s.tournament_id
         where t.slug = 'winter-clash-2026' and s.ord = 1) as s1,
       (select s.id from public.stages s join public.tournaments t on t.id = s.tournament_id
         where t.slug = 'winter-clash-2026' and s.ord = 2) as s2,
       (select s.id from public.stages s join public.tournaments t on t.id = s.tournament_id
         where t.slug = 'winter-clash-2026' and s.ord = 3) as s3,
       (select s.id from public.stages s join public.tournaments t on t.id = s.tournament_id
         where t.slug = 'winter-clash-2026' and s.ord = 4) as s4,
       (select id from public.tournaments where slug = 'winter-clash-2026') as t;
grant select on ids to authenticated;
select s1, s2, s3, s4, t from ids \gset

-- ---------------------------------------------------------------------
-- Сценарий «полная сетка»: составы Stage II / III и пары плей-офф заданы заранее
-- (в сиде они UPCOMING — формируются по ходу турнира через advance_tournament_stage)
-- ---------------------------------------------------------------------
-- Stage 2 — 16 команд (демо-состав)
insert into public.stage_teams (stage_id, team_id, seed)
select s.id, tm.id, x.seed
  from public.stages s
  join public.tournaments t on t.id = s.tournament_id and t.slug = 'winter-clash-2026' and s.ord = 2
  join (values ('FUR',1),('FLC',2),('AST',3),('TL',4),('3DM',5),('PAIN',6),('VP',7),('HER',8),
               ('COL',9),('MIBR',10),('LGC',11),('BIG',12),('GL',13),('EF',14),('NRG',15),('B8',16)) as x(tag, seed)
    on true
  join public.teams tm on tm.tag = x.tag
on conflict do nothing;

-- Stage 3 — 16 команд (демо-состав)
insert into public.stage_teams (stage_id, team_id, seed)
select s.id, tm.id, x.seed
  from public.stages s
  join public.tournaments t on t.id = s.tournament_id and t.slug = 'winter-clash-2026' and s.ord = 3
  join (values ('VIT',1),('MOUZ',2),('TS',3),('NAVI',4),('FAZE',5),('G2',6),('MGLZ',7),('AUR',8),
               ('FUR',9),('FLC',10),('AST',11),('TL',12),('3DM',13),('PAIN',14),('VP',15),('HER',16)) as x(tag, seed)
    on true
  join public.teams tm on tm.tag = x.tag
on conflict do nothing;

-- Playoffs — пары четвертьфиналов (демо)
update public.playoff_matches m
   set team_a = ta.id, team_b = tb.id
  from public.stages s
  join public.tournaments t on t.id = s.tournament_id and t.slug = 'winter-clash-2026',
       (values (1,'VIT','FUR'),(2,'MGLZ','G2'),(3,'TS','FAZE'),(4,'NAVI','MOUZ')) as x(slot, a, b),
       public.teams ta, public.teams tb
 where m.stage_id = s.id and s.ord = 4 and m.round = 1 and m.slot = x.slot
   and ta.tag = x.a and tb.tag = x.b;

update public.stages set status = 'open' where tournament_id = :'t';

-- ---------------------------------------------------------------------
-- Подписки: u2 — Veteran (2 мес.), u3 — Elite (4 мес., 1 щит), u5 — Contender, u4 — без подписки
-- ---------------------------------------------------------------------
set role authenticated;
select tests.as_user(:'u2');
select tests.expect_error($$select public.admin_grant_subscription('00000000-0000-0000-0000-0000000000b2', 'club-monthly')$$, 'FORBIDDEN');

select tests.as_user(:'admin');
select public.admin_grant_subscription(:'u2', 'club-monthly');
select public.admin_grant_subscription(:'u2', 'club-monthly');
select public.admin_grant_subscription(:'u3', 'club-monthly') from generate_series(1, 4);
select public.admin_grant_subscription(:'u5', 'club-monthly');
reset role;

do $$ begin
  assert public.effective_tier('00000000-0000-0000-0000-0000000000b2') = 'veteran', 'u2 должен быть veteran';
  assert public.effective_tier('00000000-0000-0000-0000-0000000000c3') = 'elite', 'u3 должен быть elite';
  assert public.effective_tier('00000000-0000-0000-0000-0000000000e5') = 'contender', 'u5 должен быть contender';
  assert public.effective_tier('00000000-0000-0000-0000-0000000000d4') is null, 'u4 без подписки';
  assert (select count(*) from public.pool_contributions) = 0, 'процентное отчисление с оплат выключено (модель VIP-пула)';
  assert (select price_cents from public.subscription_plans where code = 'club-monthly') = 1999, 'подписка $19.99';
end $$;

-- ---------------------------------------------------------------------
-- Прогнозы и валидация
-- ---------------------------------------------------------------------
set role authenticated;

-- аноним не может сохранять
select tests.as_user(null);
select tests.expect_error(format('select public.submit_pickem(%L, %L)', :'s1', '[]'), 'AUTH_REQUIRED');

select tests.as_user(:'u2');
select tests.expect_error(format($q$select public.submit_pickem(%L, (select jsonb_agg(jsonb_build_object('team_id', team_id, 'bucket', '3-0')) from public.stage_teams where stage_id = %L and seed <= 3))$q$, :'s1', :'s1'), 'BUCKET_OVERFLOW');
select tests.expect_error(format($q$select public.submit_pickem(%L, (select jsonb_agg(jsonb_build_object('team_id', team_id, 'bucket', '3-0')) from public.stage_teams where stage_id = %L and seed <= 1))$q$, :'s1', :'s2'), 'TEAM_NOT_IN_STAGE');
select tests.expect_error(format($q$select public.submit_pickem(%L, '[{"team_id":"00000000-0000-0000-0000-000000000001","bucket":"eliminated"}]')$q$, :'s1'), 'INVALID_BUCKET');

-- недопустимая сетка: полуфиналист, не выбранный в своём QF
select tests.expect_error(format($q$
  select public.submit_pickem(%L, (
    select jsonb_build_array(
      jsonb_build_object('match_id', q1.id, 'team_id', q1.team_a),
      jsonb_build_object('match_id', sf.id, 'team_id', q1.team_b))
      from public.playoff_matches q1, public.playoff_matches sf
     where q1.stage_id = %L and q1.round = 1 and q1.slot = 1
       and sf.stage_id = %L and sf.round = 2 and sf.slot = 1))$q$, :'s4', :'s4', :'s4'), 'INVALID_PICK');

select public.submit_pickem(:'s1', tests.swiss_payload(:'s1'));
select public.submit_pickem(:'s2', tests.swiss_payload(:'s2'));
select public.submit_pickem(:'s3', tests.swiss_payload(:'s3'));
select public.submit_pickem(:'s4', tests.playoff_payload(:'s4'));
select public.submit_bonus_answers(:'t', (select jsonb_agg(jsonb_build_object('question_id', q.id, 'option_id', o.id))
  from public.bonus_questions q join public.bonus_options o on o.question_id = q.id and o.ord = 1 where q.tournament_id = :'t'));

-- u3: 2 ошибки на Stage 1 (щит переведёт в Master Pool)
select tests.as_user(:'u3');
select public.submit_pickem(:'s1', tests.swiss_payload(:'s1', true));
select public.submit_pickem(:'s2', tests.swiss_payload(:'s2'));
select public.submit_pickem(:'s3', tests.swiss_payload(:'s3'));
select public.submit_pickem(:'s4', tests.playoff_payload(:'s4'));

-- u4 (без подписки) и u5 (contender): идеальные сетки
select tests.as_user(:'u4');
select public.submit_pickem(:'s1', tests.swiss_payload(:'s1'));
select public.submit_pickem(:'s2', tests.swiss_payload(:'s2'));
select public.submit_pickem(:'s3', tests.swiss_payload(:'s3'));
select public.submit_pickem(:'s4', tests.playoff_payload(:'s4'));
select tests.as_user(:'u5');
select public.submit_pickem(:'s1', tests.swiss_payload(:'s1'));
select public.submit_pickem(:'s2', tests.swiss_payload(:'s2'));
select public.submit_pickem(:'s3', tests.swiss_payload(:'s3'));
select public.submit_pickem(:'s4', tests.playoff_payload(:'s4'));

-- RLS: прямой записи нет, чужие прогнозы не видны
select tests.expect_error(format($q$insert into public.swiss_picks (entry_id, stage_id, team_id, bucket) select id, %L, %L, '3-0' from public.pickem_entries limit 1$q$, :'s1', :'s1'), 'permission denied');
select tests.expect_error($q$update public.wallets set available_cents = 999999$q$, 'permission denied');
select tests.expect_error($q$update public.profiles set is_banned = false$q$, 'permission denied');
select tests.expect_error($q$insert into public.teams (name, tag) values ('Hack', 'HACK')$q$, 'row-level security');
select tests.expect_error('select 1 from public.pickem_entries', 'permission denied');
select jsonb_array_length(public.get_my_entry(:'t') -> 'swiss') = 30 as only_own_entry \gset
reset role;
\if :only_own_entry
\else
  \echo 'FAIL: RLS pickem_entries' \quit
\endif

-- ---------------------------------------------------------------------
-- Блокировка: дедлайн прошёл → редактирование запрещено
-- ---------------------------------------------------------------------
-- вклад VIP-участника в тесте — $100, чтобы хватило на вывод
update public.tournaments set vip_entry_contribution_cents = 10000 where id = :'t';
-- подписки оформлены «до» дедлайна: участие в пуле проверяется на момент первой блокировки
update public.subscription_payments set period_start = period_start - interval '1 day';
update public.stages set lock_at = now() - interval '1 minute' where tournament_id = :'t';
update public.bonus_questions set lock_at = now() - interval '1 minute' where tournament_id = :'t';

set role authenticated;
select tests.as_user(:'u2');
select tests.expect_error(format('select public.submit_pickem(%L, tests.swiss_payload(%L))', :'s1', :'s1'), 'STAGE_LOCKED');

-- ---------------------------------------------------------------------
-- Результаты (админ) и расчёт
-- ---------------------------------------------------------------------
select tests.as_user(:'admin');
-- корзины из матчей: сид 1 обыгрывает 2,3,4 (3-0); сид 9 проигрывает 10,11,12 (0-3)
insert into public.swiss_matches (stage_id, round, pool, team_a, team_b, score_a, score_b, winner)
select :'s1', x.rnd, x.pool, a.team_id, b.team_id, 13, x.sb, a.team_id
  from (values (1, '0:0', 1, 2, 7), (2, '1:0', 1, 3, 10), (3, '2:0', 1, 4, 11),
               (1, '0:0', 10, 9, 5), (2, '0:1', 11, 9, 9), (3, '0:2', 12, 9, 3)) as x(rnd, pool, sa, sb2, sb)
  join public.stage_teams a on a.stage_id = :'s1' and a.seed = x.sa
  join public.stage_teams b on b.stage_id = :'s1' and b.seed = x.sb2;
select (public.admin_derive_swiss_results(:'s1') ->> 'count')::int = 2 as derive_ok \gset
select public.admin_set_swiss_results(st.stage_id, jsonb_agg(jsonb_build_object('team_id', st.team_id, 'bucket',
         case when st.seed <= 2 then '3-0' when st.seed <= 8 then 'advance' when st.seed <= 10 then '0-3' else 'eliminated' end)))
  from public.stage_teams st where st.stage_id in (:'s1', :'s2', :'s3') group by st.stage_id;

select tests.expect_error(format('select public.settle_tournament(%L)', :'t'), 'PLAYOFF_RESULTS_INCOMPLETE');

update public.playoff_matches set winner = team_a where stage_id = :'s4' and round = 1;
update public.playoff_matches set winner = team_a where stage_id = :'s4' and round = 2;
update public.playoff_matches set winner = team_a where stage_id = :'s4' and round = 3;
update public.bonus_questions q set correct_option_id = o.id
  from public.bonus_options o where o.question_id = q.id and o.ord = 1 and q.tournament_id = :'t';

-- предпросмотр перед расчётом: те же тиры, что и у расчёта
select (public.admin_preview_settlement(:'t') -> 'distribution' ->> 'paid_cents')::bigint as preview_paid \gset
select public.settle_tournament(:'t') as summary \gset
\echo :summary
select (public.settle_tournament(:'t') ->> 'already_settled')::boolean as idem \gset
reset role;

do $$
declare
  v_t uuid := (select id from public.tournaments where slug = 'winter-clash-2026');
  v_pool bigint := (select (public.get_tournament_pool(v_t) ->> 'total_cents')::bigint);
  v_grand bigint := floor(v_pool * 40 / 100.0);     -- тир 0 ошибок: 40% (+ перенос, здесь 0)
  v_master bigint := floor(v_pool * 25 / 100.0);    -- тир 1 ошибка: 25%
  v_carry bigint := floor(v_pool * 17 / 100.0) + floor(v_pool * 13 / 100.0) + floor(v_pool * 5 / 100.0);
  r record;
begin
  -- u2 и u5 — идеальные сетки, делят тир 0; u4 без подписки — ничего
  select * into r from public.entry_scores where user_id = '00000000-0000-0000-0000-0000000000b2';
  assert r.mistakes = 0 and r.error_tier = 0 and r.pool = 'tier0' and r.prize_cents = v_grand / 2, 'u2 tier0: ' || row_to_json(r);
  assert r.multiplier = 1.10 and r.season_points = round(r.raw_points * 1.1, 2), 'u2 veteran x1.10';
  assert r.total_slots = 37, 'слотов 37 (3×10 + 7)';

  select * into r from public.entry_scores where user_id = '00000000-0000-0000-0000-0000000000c3';
  assert r.mistakes = 2 and r.shield_used and r.effective_mistakes = 1 and r.error_tier = 1 and r.pool = 'tier1', 'u3 щит → тир 1: ' || row_to_json(r);
  assert r.prize_cents = v_master, 'u3 забирает весь тир 1';
  assert r.multiplier = 1.20, 'u3 elite x1.20';

  select * into r from public.entry_scores where user_id = '00000000-0000-0000-0000-0000000000d4';
  assert not r.is_club and r.pool is null and r.prize_cents = 0 and r.season_points = 0, 'u4 вне клуба';

  assert (select available_cents from public.wallets where user_id = '00000000-0000-0000-0000-0000000000e5') = v_grand / 2, 'u5 wallet';
  assert (select used from public.season_shields where user_id = '00000000-0000-0000-0000-0000000000c3') = 1, 'щит списан';
  assert (select count(*) from public.ledger where kind in ('prize_grand', 'prize_tier')) = 3, 'ровно 3 начисления';
  -- тиры 2–4 без победителей: каскад 17% → 13% → 5% и в перенос следующего турнира
  assert (select carryover_out_cents from public.tournaments where id = v_t) = v_carry, 'каскад тиров 2–4 в перенос: ' || v_carry;
  assert (select sum(prize_cents) from public.entry_scores where tournament_id = v_t) + v_carry <= v_pool, 'выплаты + перенос ≤ банка';
  assert (select settled_at is not null from public.tournaments where id = v_t), 'турнир закрыт';
  -- 3 VIP-участника с прогнозом (u2, u3, u5), u4 без подписки не считается: floor(3 × $100 × 90%) = $270
  assert v_pool = 27000, 'distributable_pool = floor(3 × 10000 × 0.9): ' || v_pool;
  assert (select (summary ->> 'vip_entrants')::int from public.settlement_runs where ref_id = v_t) = 3, 'VIP-участников 3';
  assert (select sum(prize_cents) from public.entry_scores where tournament_id = v_t) <= v_pool, 'выплаты ≤ банка';
end $$;

select (:'summary'::jsonb -> 'distribution' ->> 'paid_cents')::bigint = :preview_paid as preview_match \gset
\if :preview_match \else \echo 'FAIL: предпросмотр не совпал с расчётом' \quit \endif
\if :idem
\else
  \echo 'FAIL: settle_tournament не идемпотентен' \quit
\endif

-- результаты после расчёта менять нельзя
set role authenticated;
select tests.as_user(:'admin');
select tests.expect_error(format('update public.playoff_matches set winner = team_b where stage_id = %L and round = 3', :'s4'), 'TOURNAMENT_SETTLED');

-- ---------------------------------------------------------------------
-- Рейтинг сезона
-- ---------------------------------------------------------------------
select tests.as_user(null);
select rank, username, tier, points, accuracy_pct, prize_cents from public.season_leaderboard((select id from public.seasons limit 1), 10);
do $$ begin
  assert (select accuracy_pct from public.season_leaderboard((select id from public.seasons limit 1), 1)) = 100.0, 'точность идеальной сетки 100%';
  assert (select prize_cents from public.season_leaderboard((select id from public.seasons limit 1), 1)) > 0, 'призовые в лидерборде';
end $$;

-- ---------------------------------------------------------------------
-- Вывод призов: Steam, реквизиты (уникальность), заявка, идемпотентность, статусы
-- ---------------------------------------------------------------------
select tests.as_user(:'u2');
select (public.request_withdrawal(gen_random_uuid(), 2000, gen_random_uuid()) ->> 'error') = 'STEAM_REQUIRED' as steam_gate \gset
select public.link_steam('76561198000000001');
select (public.add_payout_account('usdt_trc20', 'TQrY8tryqsYVCYS3MFbtffiPp2ccyn4STm') ->> 'ok')::boolean as acc_ok \gset
select (public.add_payout_account('usdt_trc20', 'not-an-address') ->> 'error') = 'INVALID_DETAILS' as acc_invalid \gset

select tests.as_user(:'u5');
select (public.add_payout_account('usdt_trc20', ' TQrY8tryqsYVCYS3MFbtffiPp2ccyn4STm ') ->> 'error') = 'PAYOUT_DETAILS_IN_USE' as acc_dupe \gset
-- чужой Steam ID без подтверждения не запирает настоящего владельца: оба аккаунта получают отметку, решает админ
select (public.link_steam('76561198000000001') ->> 'ok')::boolean as steam_dupe \gset

select tests.as_user(:'u2');
select id as acc from public.payout_accounts limit 1 \gset
select public.request_withdrawal(:'acc', 2000, '11111111-1111-1111-1111-111111111111') ->> 'id' as wd \gset
select (public.request_withdrawal(:'acc', 2000, '11111111-1111-1111-1111-111111111111') ->> 'duplicate')::boolean as wd_idem \gset
select (public.request_withdrawal(:'acc', 2000, gen_random_uuid()) ->> 'error') = 'TOO_MANY_OPEN_WITHDRAWALS' as wd_limit \gset
select tests.expect_error(format('select public.admin_set_withdrawal_status(%L, %L)', :'wd', 'completed'), 'FORBIDDEN');

select tests.as_user(:'admin');
select tests.expect_error(format('select public.admin_set_withdrawal_status(%L, %L)', :'wd', 'completed'), 'INVALID_TRANSITION');
select public.admin_withdrawal_review(:'wd') ? 'abuse_signals' as review_ok \gset
select public.admin_set_withdrawal_status(:'wd', 'processing');
select public.admin_set_withdrawal_status(:'wd', 'completed', 'tx: demo');
reset role;

\if :derive_ok \else \echo 'FAIL derive' \quit \endif
\if :steam_gate \else \echo 'FAIL steam_gate' \quit \endif
\if :acc_ok \else \echo 'FAIL acc_ok' \quit \endif
\if :acc_invalid \else \echo 'FAIL acc_invalid' \quit \endif
\if :acc_dupe \else \echo 'FAIL acc_dupe' \quit \endif
\if :steam_dupe \else \echo 'FAIL steam_dupe' \quit \endif
\if :wd_idem \else \echo 'FAIL wd_idem' \quit \endif
\if :wd_limit \else \echo 'FAIL wd_limit' \quit \endif
\if :review_ok \else \echo 'FAIL review' \quit \endif

do $$
declare
  v_t uuid := (select id from public.tournaments where slug = 'winter-clash-2026');
  v_pool bigint := (select (public.get_tournament_pool(v_t) ->> 'total_cents')::bigint);
  w record;
begin
  select * into w from public.wallets where user_id = '00000000-0000-0000-0000-0000000000b2';
  assert w.held_cents = 0 and w.available_cents = floor(v_pool * 40 / 100.0)::bigint / 2 - 2000, 'кошелёк после выплаты: ' || row_to_json(w);
  assert (select status from public.withdrawals) = 'completed', 'заявка завершена';
  assert (select count(*) from public.audit_log where action = 'payout_details_collision') = 1, 'сигнал: общие реквизиты';
  assert (select count(distinct entity_id) from public.audit_log where action = 'steam_collision') = 2, 'сигнал: общий Steam у обоих аккаунтов';
end $$;

-- ---------------------------------------------------------------------
-- Отмена подписки сбрасывает выслугу
-- ---------------------------------------------------------------------
set role authenticated;
select tests.as_user(:'u3');
select public.cancel_my_subscription();
reset role;
do $$ begin
  assert (select streak_months from public.memberships where user_id = '00000000-0000-0000-0000-0000000000c3') = 0, 'выслуга сброшена';
  assert public.effective_tier('00000000-0000-0000-0000-0000000000c3') = 'contender', 'доступ до конца периода как contender';
end $$;

-- ---------------------------------------------------------------------
-- Универсальные форматы
-- ---------------------------------------------------------------------
insert into public.tournaments (season_id, slug, name, status, starts_at, ends_at, format, playoff_size)
select id, 'cup-16', 'Cup 16', 'upcoming', now() + interval '2 days', now() + interval '5 days', 'single_elim', 16 from public.seasons limit 1;
insert into public.tournaments (season_id, slug, name, status, starts_at, ends_at, format, playoff_size)
select id, 'league-groups', 'League', 'upcoming', now() + interval '2 days', now() + interval '9 days', 'groups_playoffs', 8 from public.seasons limit 1;
do $$
declare
  v_cup uuid := (select id from public.tournaments where slug = 'cup-16');
  v_lg  uuid := (select id from public.tournaments where slug = 'league-groups');
begin
  assert (select count(*) from public.stages where tournament_id = v_cup) = 1, 'single_elim: 1 этап';
  assert (select count(*) from public.playoff_matches m join public.stages s on s.id = m.stage_id where s.tournament_id = v_cup) = 15, '16 команд → 15 матчей';
  assert (select max(round) from public.playoff_matches m join public.stages s on s.id = m.stage_id where s.tournament_id = v_cup) = 4, '4 раунда';
  assert (select count(*) from public.stages where tournament_id = v_lg) = 2, 'groups_playoffs: 2 этапа';
  assert (select variant = 'groups' and slots_adv = 8 and slots_30 = 0 from public.stages where tournament_id = v_lg and ord = 1), 'групповой этап: 8 проходят';
end $$;

-- 16-командная сетка: согласованность через 4 раунда, игрок без подписки может сохранять
with m as (select pm.id, row_number() over (order by pm.slot) as k
             from public.playoff_matches pm join public.stages s on s.id = pm.stage_id
             join public.tournaments t on t.id = s.tournament_id and t.slug = 'cup-16' where pm.round = 1),
     tm as (select id, row_number() over (order by name) as k from public.teams)
update public.playoff_matches pm set team_a = (select id from tm where tm.k = m.k * 2 - 1), team_b = (select id from tm where tm.k = m.k * 2)
  from m where m.id = pm.id;
update public.stages set status = 'open' where tournament_id = (select id from public.tournaments where slug = 'cup-16');
set role authenticated;
select tests.as_user(:'u4');
select (public.submit_pickem(s.id, (
  select jsonb_agg(jsonb_build_object('match_id', pm.id, 'team_id',
    (select q.team_a from public.playoff_matches q where q.stage_id = s.id and q.round = 1 and q.slot = ((pm.slot - 1) * (1 << (pm.round - 1)::int)) + 1)))
  from public.playoff_matches pm where pm.stage_id = s.id)) ->> 'saved')::int = 15 as cup_ok
  from public.stages s join public.tournaments t on t.id = s.tournament_id and t.slug = 'cup-16' \gset
reset role;
\if :cup_ok \else \echo 'FAIL cup' \quit \endif

-- ---------------------------------------------------------------------
-- Перенос: никто не угадал → банк уходит в следующий открытый турнир
-- ---------------------------------------------------------------------
insert into public.tournaments (season_id, slug, name, status, starts_at, ends_at, format, playoff_size, vip_entry_contribution_cents)
select id, 'carry-a', 'Carry A', 'upcoming', now() + interval '1 hour', now() + interval '2 days', 'single_elim', 4, 1000 from public.seasons limit 1;
with m as (select pm.id, pm.slot from public.playoff_matches pm join public.stages s on s.id = pm.stage_id
             join public.tournaments t on t.id = s.tournament_id and t.slug = 'carry-a' where pm.round = 1),
     tm as (select id, row_number() over (order by name) as k from public.teams)
update public.playoff_matches pm set team_a = (select id from tm where tm.k = m.slot * 2 - 1), team_b = (select id from tm where tm.k = m.slot * 2)
  from m where m.id = pm.id;
update public.stages set status = 'open' where tournament_id = (select id from public.tournaments where slug = 'carry-a');
set role authenticated;
select tests.as_user(:'u5');
select public.submit_pickem(s.id, (
  select jsonb_agg(jsonb_build_object('match_id', pm.id, 'team_id',
    (select q.team_a from public.playoff_matches q where q.stage_id = s.id and q.round = 1 and q.slot = case when pm.round = 1 then pm.slot else 1 end)))
  from public.playoff_matches pm where pm.stage_id = s.id))
  from public.stages s join public.tournaments t on t.id = s.tournament_id and t.slug = 'carry-a';
reset role;
update public.stages set lock_at = now() - interval '1 minute' where tournament_id = (select id from public.tournaments where slug = 'carry-a');
update public.subscription_payments set period_start = period_start - interval '1 day';
-- в реальности побеждают team_b — у участника все 3 исхода мимо
update public.playoff_matches pm set winner = pm.team_b from public.stages s join public.tournaments t on t.id = s.tournament_id and t.slug = 'carry-a'
 where pm.stage_id = s.id and pm.round = 1;
update public.playoff_matches pm set winner = pm.team_a from public.stages s join public.tournaments t on t.id = s.tournament_id and t.slug = 'carry-a'
 where pm.stage_id = s.id and pm.round = 2;
set role authenticated;
select tests.as_user(:'admin');
select public.settle_tournament((select id from public.tournaments where slug = 'carry-a')) as carry_summary \gset
reset role;
\echo :carry_summary
do $$
declare
  v_a public.tournaments%rowtype;
begin
  select * into v_a from public.tournaments where slug = 'carry-a';
  -- 1 VIP × $10 × 90% = $9; у участника 3 ошибки из 3 (contender, без щита):
  --   тир 0 (40% = $3.60) без победителей → перенос; тиры 1 и 2 ($2.25 + $1.53) каскадом в тир 3 ($1.17) → $4.95 участнику;
  --   тир 4 ($0.45) без победителей → перенос. Итого перенос $4.05
  assert v_a.carryover_out_cents = 405, 'перенос 405: ' || v_a.carryover_out_cents;
  assert v_a.carryover_to is not null, 'есть турнир-получатель';
  assert (select carryover_in_cents from public.tournaments where id = v_a.carryover_to) >= 405, 'получатель увеличил банк';
  assert (select sum(prize_cents) from public.entry_scores where tournament_id = v_a.id) = 495, 'тир 3 с каскадом = 495';
  assert (select error_tier from public.entry_scores where tournament_id = v_a.id) = 3, 'тир 3 ошибки';
  assert (select sum(prize_cents) from public.entry_scores where tournament_id = v_a.id) + v_a.carryover_out_cents <= 900, 'инвариант';
end $$;

-- ---------------------------------------------------------------- жизненный цикл стейджей
-- Stage I → (lock, итоги) → advance → Stage II открыт; будущие стейджи закрыты до итогов
insert into public.tournaments (season_id, slug, name, status, starts_at, ends_at, format, playoff_size)
select id, 'life-major', 'Life Major', 'upcoming', now() + interval '1 hour', now() + interval '10 days', 'major', 8 from public.seasons limit 1;
select (select s.id from public.stages s join public.tournaments t on t.id = s.tournament_id where t.slug = 'life-major' and s.ord = 1) as l1,
       (select s.id from public.stages s join public.tournaments t on t.id = s.tournament_id where t.slug = 'life-major' and s.ord = 2) as l2,
       (select s.id from public.stages s join public.tournaments t on t.id = s.tournament_id where t.slug = 'life-major' and s.ord = 4) as l4
\gset
-- Stage I: 16 команд, открыть без состава нельзя
select tests.expect_error(format($q$update public.stages set status = 'open' where id = %L$q$, :'l1'), 'STAGE_NOT_READY');
insert into public.stage_teams (stage_id, team_id, seed)
select :'l1', id, row_number() over (order by name) from public.teams order by name limit 16;
update public.stages set status = 'open', lock_at = now() + interval '1 hour' where id = :'l1';
do $$ begin
  assert public.stage_phase((select s.id from public.stages s join public.tournaments t on t.id = s.tournament_id where t.slug = 'life-major' and s.ord = 1)) = 'open', 'Stage I OPEN';
  assert public.stage_phase((select s.id from public.stages s join public.tournaments t on t.id = s.tournament_id where t.slug = 'life-major' and s.ord = 2)) = 'upcoming', 'Stage II UPCOMING';
end $$;

set role authenticated;
select tests.as_user(:'u2');
select public.save_stage_picks(:'l1', tests.swiss_payload(:'l1'));
-- будущий стейдж заранее не заполнить
select tests.expect_error(format($q$select public.save_stage_picks(%L, '[]')$q$, :'l2'), 'STAGE_NOT_READY');
select tests.expect_error(format($q$select public.submit_pickem(%L, '[]')$q$, :'l2'), 'STAGE_LOCKED');
-- админ не может протолкнуть стейдж, пока он принимает прогнозы
select tests.as_user(:'admin');
select tests.expect_error(format($q$select public.advance_tournament_stage(%L)$q$, :'l1'), 'STAGE_NOT_LOCKED');
reset role;

-- дедлайн Stage I: заморожен только Stage I
update public.stages set lock_at = now() - interval '1 minute' where id = :'l1';
set role authenticated;
select tests.as_user(:'u2');
select tests.expect_error(format('select public.save_stage_picks(%L, tests.swiss_payload(%L))', :'l1', :'l1'), 'STAGE_LOCKED');
-- обход RPC тоже закрыт триггером таблицы прогнозов
reset role;
select tests.expect_error(format($q$insert into public.swiss_picks (entry_id, stage_id, team_id, bucket)
  select e.id, %L, st.team_id, 'advance' from public.pickem_entries e, public.stage_teams st
   where e.user_id = %L and st.stage_id = %L limit 1$q$, :'l1', :'u2', :'l1'), 'STAGE_LOCKED');

-- итоги Stage I: сиды 1–2 → 3-0, 3–8 → 3-1/3-2, 9–10 → 0-3, 11–16 → вылет
set role authenticated;
select tests.as_user(:'admin');
select tests.expect_error(format($q$select public.advance_tournament_stage(%L)$q$, :'l1'), 'STAGE_RESULTS_INCOMPLETE');
select public.admin_set_swiss_results(:'l1', (select jsonb_agg(jsonb_build_object('team_id', team_id, 'bucket',
  case when seed <= 2 then '3-0' when seed <= 8 then 'advance' when seed <= 10 then '0-3' else 'eliminated' end))
  from public.stage_teams where stage_id = :'l1'));
-- 8 прошли, а Stage II на 16 — без приглашённых нельзя
select tests.expect_error(format($q$select public.advance_tournament_stage(%L, '{}', now() + interval '2 days')$q$, :'l1'), 'NEXT_STAGE_SIZE');
-- + 8 приглашённых команд этапа (не из Stage I)
select public.advance_tournament_stage(:'l1',
  (select array_agg(id order by name) from (select id, name from public.teams
     where id not in (select team_id from public.stage_teams where stage_id = :'l1') order by name limit 8) x),
  now() + interval '2 days') as adv \gset
reset role;
\echo :adv
do $$
declare
  v1 uuid := (select s.id from public.stages s join public.tournaments t on t.id = s.tournament_id where t.slug = 'life-major' and s.ord = 1);
  v2 uuid := (select s.id from public.stages s join public.tournaments t on t.id = s.tournament_id where t.slug = 'life-major' and s.ord = 2);
begin
  assert public.stage_phase(v1) = 'finished', 'Stage I FINISHED';
  assert public.stage_phase(v2) = 'open', 'Stage II OPEN после проталкивания';
  assert (select count(*) from public.stage_teams where stage_id = v2) = 16, 'в Stage II 16 команд';
  assert (select seed from public.stage_teams st join public.swiss_results sr on sr.team_id = st.team_id and sr.stage_id = v1
           where st.stage_id = v2 and sr.bucket = '3-0' order by seed limit 1) = 9, 'приглашённые — посев 1–8, за ними прошедшие, 3-0 первыми';
  assert (select count(*) from public.stage_teams st where st.stage_id = v2
           and st.team_id in (select team_id from public.swiss_results where stage_id = v1 and bucket in ('3-0', 'advance'))) = 8, '8 прошедших';
end $$;
-- Stage II принимает прогнозы; пропущенный Stage I у u3 не мешает
set role authenticated;
select tests.as_user(:'u3');
select (public.save_stage_picks(:'l2', tests.swiss_payload(:'l2')) ->> 'saved')::int = 10 as l2_ok \gset
reset role;
\if :l2_ok \else \echo 'FAIL: Stage II после проталкивания' \quit \endif

-- ---------------------------------------------------------------- аккаунт / профиль
set role authenticated;
select tests.as_user(:'u2');
select public.get_my_account() as acc \gset
select public.get_my_pickem_history() as hist \gset
select public.get_my_finance_history() as fin \gset
select tests.expect_error($q$select public.admin_user_dossier('$q$ || :'u3' || $q$'::uuid)$q$, 'FORBIDDEN');
select tests.as_user(null);
select tests.expect_error('select public.get_my_account()', 'AUTH_REQUIRED');
select tests.as_user(:'admin');
select public.admin_user_dossier(:'u2') as dossier \gset
reset role;
select (:'acc'::jsonb ->> 'username') is not null as acc_ok,
       (:'acc'::jsonb -> 'season' ->> 'rank')::int = 1 as acc_rank1,
       (:'acc'::jsonb -> 'career' ->> 'accuracy_pct')::numeric = 100.0 as acc_accuracy,
       jsonb_array_length(:'hist'::jsonb) >= 1 as hist_ok,
       (select bool_and((st ->> 'correct')::int = (st ->> 'decided')::int)
          from jsonb_array_elements(:'hist'::jsonb -> 0 -> 'stages') st) as hist_all_correct,
       (select sum((st ->> 'points')::numeric) from jsonb_array_elements(:'hist'::jsonb -> 0 -> 'stages') st)
         + (:'hist'::jsonb -> 0 -> 'bonus' ->> 'points')::numeric = (:'hist'::jsonb -> 0 ->> 'raw_points')::numeric as hist_points_match,
       jsonb_array_length(:'fin'::jsonb -> 'ledger') >= 1 as fin_ok,
       (:'dossier'::jsonb -> 'account' ->> 'user_id') = :'u2' as dossier_ok
\gset
\echo acc_ok=:acc_ok rank1=:acc_rank1 accuracy=:acc_accuracy hist=:hist_ok all_correct=:hist_all_correct points_match=:hist_points_match fin=:fin_ok dossier=:dossier_ok
-- проверки аккаунта/профиля: при провале — деление на ноль останавливает тест
select 1 / (case when :'acc_ok'::boolean and :'acc_rank1'::boolean and :'acc_accuracy'::boolean and :'hist_ok'::boolean
                  and :'hist_all_correct'::boolean and :'hist_points_match'::boolean and :'fin_ok'::boolean and :'dossier_ok'::boolean
                 then 1 else 0 end) as account_checks;

-- ---------------------------------------------------------------- лестница тиров (чистая функция)
do $$
declare d jsonb;
begin
  -- все тиры с победителями: 40/25/17/13/5 от $1000 + перенос $50 в тир 0
  d := public._tier_distribution(100000, 5000, '{40,25,17,13,5}', '{1,2,1,1,1}');
  assert (d -> 'tiers' -> 0 ->> 'share_cents')::bigint = 45000, 'тир0 = 40% + перенос';
  assert (d -> 'tiers' -> 1 ->> 'share_cents')::bigint = 12500, 'тир1 делится поровну';
  assert (d ->> 'carryover_out_cents')::bigint = 0 and (d ->> 'paid_cents')::bigint = 105000, 'всё выплачено';
  -- нет победителя за 0 ошибок: джекпот целиком переносится, ниже не раздаётся
  d := public._tier_distribution(100000, 5000, '{40,25,17,13,5}', '{0,1,0,0,0}');
  assert (d ->> 'carryover_out_cents')::bigint = 45000 + 17000 + 13000 + 5000, 'тир0 + каскад 2→3→4 в перенос';
  assert (d -> 'tiers' -> 1 ->> 'paid_cents')::bigint = 25000, 'тир1 не получает джекпот';
  -- каскад: тир 1 пуст → его доля уходит в тир 2
  d := public._tier_distribution(100000, 0, '{40,25,17,13,5}', '{1,0,1,0,0}');
  assert (d -> 'tiers' -> 2 ->> 'paid_cents')::bigint = 42000, 'тир2 = 17% + 25% каскад';
  -- деление с остатком: копейки уходят в перенос, инвариант соблюдён
  d := public._tier_distribution(1001, 0, '{40,25,17,13,5}', '{3,0,0,0,7}');
  assert (d ->> 'paid_cents')::bigint + (d ->> 'carryover_out_cents')::bigint + (d ->> 'remainder_cents')::bigint = 1001, 'весь банк учтён';
end $$;


-- ---------------------------------------------------------------- Кубок $10 000 (квартальный розыгрыш)
-- после winter-clash: u2 и u5 — 0 ошибок (вес 2), u3 — 1 ошибка после щита (вес 1), u4 без подписки — нет
select id as qd from public.quarter_draws order by starts_at limit 1 \gset
select tests.as_user(:'u2');
set role authenticated;
select public.get_quarter_draw() as qinfo \gset
select tests.expect_error(format('select public.admin_settle_quarter_draw(%L)', :'qd'), 'FORBIDDEN');
select tests.expect_error('select public.admin_list_quarter_draws()', 'FORBIDDEN');
select tests.as_user(:'u4');
select (public.get_quarter_draw() -> 'me' ->> 'qualified')::boolean as u4_qualified \gset
select tests.as_user(:'admin');
select tests.expect_error(format('select public.admin_settle_quarter_draw(%L)', :'qd'), 'QUARTER_NOT_FINISHED');
select tests.expect_error($q$select public.admin_save_quarter_draw('{"title":"X","starts_at":"2000-01-01","ends_at":"2100-01-01"}')$q$, 'QUARTER_OVERLAP');
select tests.expect_error($q$select public.admin_save_quarter_draw('{"title":"X","starts_at":"2001-02-01","ends_at":"2001-01-01"}')$q$, 'INVALID_INPUT');
select jsonb_array_length(public.admin_quarter_qualifiers(:'qd')) as q_count \gset
reset role;

select (:'qinfo'::jsonb -> 'draw' ->> 'zero_count')::int = 2 and (:'qinfo'::jsonb -> 'draw' ->> 'one_count')::int = 1
   and (:'qinfo'::jsonb -> 'draw' ->> 'pool_cents')::bigint = 1000000
   and (:'qinfo'::jsonb -> 'me' ->> 'qualified')::boolean and (:'qinfo'::jsonb -> 'me' ->> 'best_errors')::int = 0
   and (:'qinfo'::jsonb -> 'me' ->> 'est_share_cents')::bigint = 400000
   and not :'u4_qualified'::boolean and :q_count = 3 as quarter_live_ok \gset
\echo quarter_live=:quarter_live_ok info=:qinfo
select 1 / (case when :'quarter_live_ok'::boolean then 1 else 0 end) as quarter_live_check;

-- квартал закончился → фиксация розыгрыша
update public.quarter_draws set ends_at = now() where id = :'qd';
select coalesce((select available_cents from public.wallets where user_id = :'u3'), 0) as u3_before \gset
select tests.as_user(:'admin');
set role authenticated;
select public.admin_settle_quarter_draw(:'qd') as qsettle \gset
select (public.admin_settle_quarter_draw(:'qd') ->> 'already_settled')::boolean as q_idem \gset
-- прошлый квартал без претендентов: весь фонд переносится дальше
select public.admin_save_quarter_draw('{"title":"Q1 2020","starts_at":"2020-01-01","ends_at":"2020-04-01","prize_cents":1000000}') as qd_empty \gset
select public.admin_settle_quarter_draw(:'qd_empty') as qempty \gset
reset role;

do $$
declare
  v_qd uuid := (select id from public.quarter_draws where title not in ('Q1 2020') and status = 'settled' order by settled_at limit 1);
  v_next public.quarter_draws;
begin
  assert (select status from public.quarter_draws where id = v_qd) = 'settled', 'квартал рассчитан';
  assert (select count(*) from public.quarter_awards where draw_id = v_qd) = 3, '3 победителя';
  assert (select amount_cents from public.quarter_awards where draw_id = v_qd and user_id = '00000000-0000-0000-0000-0000000000b2') = 400000, 'u2: 2/5 фонда';
  assert (select amount_cents from public.quarter_awards where draw_id = v_qd and user_id = '00000000-0000-0000-0000-0000000000c3') = 200000, 'u3: 1/5 фонда';
  assert (select count(*) from public.ledger where kind = 'prize_quarter') = 3, 'ровно 3 начисления (повтор не начисляет)';
  assert (select sum(amount_cents) from public.ledger where kind = 'prize_quarter') <= 1000000, 'выплаты ≤ фонда';
  assert (select paid_cents + rolled_cents from public.quarter_draws where id = v_qd) <= 1000000, 'выплачено + перенос ≤ фонда';
  -- пустой квартал: всё в перенос, следующий создан без пересечений
  select n.* into v_next from public.quarter_draws q join public.quarter_draws n on n.id = q.rolled_to where q.title = 'Q1 2020';
  assert v_next.id is not null and v_next.carryover_in_cents = 1000000, 'перенос $10 000 в следующий квартал';
  assert (select winners = 0 and paid_cents = 0 and rolled_cents = 1000000 from public.quarter_draws where title = 'Q1 2020'), 'без победителей';
  assert not exists (select 1 from public.quarter_draws a join public.quarter_draws b on a.id < b.id
                      where a.starts_at < b.ends_at and b.starts_at < a.ends_at), 'окна кварталов не пересекаются';
end $$;
select (select available_cents from public.wallets where user_id = :'u3') - :u3_before = 200000 and :'q_idem'::boolean as quarter_paid_ok \gset
\echo quarter_settle=:qsettle empty=:qempty paid_ok=:quarter_paid_ok
select 1 / (case when :'quarter_paid_ok'::boolean then 1 else 0 end) as quarter_paid_check;


-- =====================================================================
-- Оплата: намерения, сверка суммы, идемпотентность вебхука
-- =====================================================================
\set u9 '00000000-0000-0000-0000-0000000000d9'
insert into auth.users (id, email) values (:'u9', 'pay@test.local');
-- провайдер не подключён → способ недоступен
set role authenticated;
select tests.as_user(:'u9');
select tests.expect_error($$select public.create_payment_intent('club-monthly', 'card')$$, 'PAYMENT_METHOD_UNAVAILABLE');
reset role;
-- включить без провайдера нельзя (CHECK)
select tests.expect_error($$update public.payment_methods set is_enabled = true where code = 'btc'$$, 'payment_methods_check');
update public.payment_methods set provider = 'testpay', checkout_url = 'https://pay.example/c/{intent_id}?a={amount}&cur={currency}', is_enabled = true where code = 'card';
set role authenticated;
select tests.as_user(:'u9');
select public.create_payment_intent('club-monthly', 'card') as pi1 \gset
select (:'pi1'::jsonb ->> 'intent_id') as i1, (:'pi1'::jsonb ->> 'checkout_url') as url1 \gset
select public.create_payment_intent('club-monthly', 'card') ->> 'intent_id' as i1b \gset
\echo intent=:i1 url=:url1
select tests.expect_error($$select public.create_payment_intent('no-such-plan', 'card')$$, 'PLAN_NOT_FOUND');
select tests.expect_error(format($$insert into public.payment_intents (user_id, plan_id, method_code, amount_cents, currency, provider) select %L, id, 'card', 1, 'USD', 'x' from public.subscription_plans limit 1$$, :'u9'), 'permission denied');
select tests.expect_error(format($$update public.payment_intents set amount_cents = 1 where id = %L$$, :'i1'), 'permission denied');
select tests.expect_error(format($$select public.confirm_payment_intent(%L, 'testpay', 'x', 1999, 'USD')$$, :'i1'), 'permission denied');
update public.payment_methods set is_enabled = false where code = 'card';  -- RLS: не админ — 0 строк
select is_enabled as still_enabled from public.payment_methods where code = 'card' \gset
-- чужой пользователь не видит намерение
select tests.as_user(:'u2');
select count(*) = 0 as hidden from public.payment_intents where id = :'i1' \gset
reset role;
select (pi.amount_cents = sp.price_cents and pi.currency = sp.currency) as amount_ok, sp.price_cents as price
  from public.payment_intents pi join public.subscription_plans sp on sp.id = pi.plan_id where pi.id = :'i1' \gset
select 1 / (case when :'amount_ok'::boolean and :'i1' = :'i1b' and :'hidden'::boolean and :'still_enabled'::boolean
                  and :'url1' like 'https://pay.example/c/' || :'i1' || '?a=%&cur=USD' then 1 else 0 end) as intent_check;
-- вебхук: неверная сумма → failed, без начисления
set role service_role;
select public.confirm_payment_intent(:'i1', 'testpay', 'ev-bad', 1, 'USD') ->> 'error' as bad \gset
reset role;
select status = 'failed' as failed_ok from public.payment_intents where id = :'i1' \gset
-- новое намерение → верная сумма → подписка активна; повтор вебхука — без дубля
set role authenticated;
select tests.as_user(:'u9');
select public.create_payment_intent('club-monthly', 'card') ->> 'intent_id' as i2 \gset
reset role;
set role service_role;
select public.confirm_payment_intent(:'i2', 'testpay', 'ev-ok', :price, 'usd') ->> 'ok' as ok1 \gset
select public.confirm_payment_intent(:'i2', 'testpay', 'ev-ok', :price, 'USD') ->> 'duplicate' as dup \gset
reset role;
select (select count(*) from public.subscription_payments where user_id = :'u9') = 1
   and (select status = 'active' and streak_months >= 1 from public.memberships where user_id = :'u9')
   and (select status = 'paid' and payment_id is not null from public.payment_intents where id = :'i2') as paid_ok \gset
\echo payments: bad=:bad failed=:failed_ok ok=:ok1 dup=:dup paid=:paid_ok
select 1 / (case when :'bad' = 'AMOUNT_MISMATCH' and :'failed_ok'::boolean and :'ok1'::boolean and :'dup'::boolean and :'paid_ok'::boolean then 1 else 0 end) as payment_check;
select auto_renew as ar_card from public.memberships where user_id = :'u9' \gset
-- отмена выключает автопродление
set role authenticated;
select tests.as_user(:'u9');
select public.cancel_my_subscription();
reset role;
select (select not auto_renew and status = 'canceled' from public.memberships where user_id = :'u9') as ar_off \gset
\echo auto_renew: card=:ar_card after_cancel_off=:ar_off
select 1 / (case when :'ar_card'::boolean and :'ar_off'::boolean then 1 else 0 end) as auto_renew_check;
update public.payment_methods set is_enabled = false, provider = null, checkout_url = null where code = 'card';


-- =====================================================================
-- Тариф Pro: уровни, страховка, лиги, аналитика, лидерборд Pro (в транзакции — без следов)
-- =====================================================================
begin;
update public.memberships set status = 'active', current_period_end = now() + interval '30 days', pro_until = now() + interval '30 days',
       plan_id = (select id from public.subscription_plans where code = 'club-pro') where user_id = :'u9';
insert into public.memberships (user_id, status, plan_id, current_period_start, current_period_end)
values (:'u2', 'active', (select id from public.subscription_plans where code = 'club-monthly'), now(), now() + interval '30 days')
on conflict (user_id) do update set status = 'active', current_period_end = now() + interval '30 days',
       plan_id = (select id from public.subscription_plans where code = 'club-monthly');
select public.plan_level(:'u9') = 'pro' and public.plan_level(:'u2') = 'base' and public.plan_level(:'u3') in ('base', 'free', 'pro') as levels_ok \gset

-- этап s1 «идёт»: закрыт, итогов нет; у Pro-игрока есть прогноз (подготовка данных — без триггеров)
set session_replication_role = replica;
update public.stages set status = 'locked' where id = :'s1';
delete from public.swiss_results where stage_id = :'s1';
update public.swiss_matches set winner = null, score_a = null, score_b = null, starts_at = now() + interval '2 hours' where stage_id = :'s1';
insert into public.pickem_entries (user_id, tournament_id) values (:'u9', :'t') on conflict do nothing;
insert into public.swiss_picks (entry_id, stage_id, team_id, bucket)
select (select id from public.pickem_entries where user_id = :'u9' and tournament_id = :'t'), :'s1', st.team_id,
       (case when st.seed <= 2 then '3-0' when st.seed <= 8 then 'advance' else '0-3' end)::public.swiss_bucket
  from public.stage_teams st where st.stage_id = :'s1'
on conflict (entry_id, stage_id, team_id) do update set bucket = excluded.bucket;
set session_replication_role = origin;
select (select team_id from public.stage_teams where stage_id = :'s1' and seed = 1) as ta,
       (select team_id from public.stage_teams where stage_id = :'s1' and seed = 9) as tb \gset

set role authenticated;
select tests.as_user(:'u2');
select tests.expect_error(format($$select public.use_insurance_swiss(%L, %L, %L)$$, :'s1', :'ta', :'tb'), 'PRO_REQUIRED');
select tests.expect_error($$select public.team_form(array[gen_random_uuid()])$$, 'PRO_REQUIRED');
select tests.expect_error($$select public.create_league('Своя лига', true, 'accuracy')$$, 'PRO_REQUIRED');
select public.create_league('Друзья', true, 'points') ->> 'invite_code' as code_b \gset
select tests.expect_error($$select public.create_league('Вторая', true, 'points')$$, 'LEAGUE_LIMIT_BASE');
select (public.season_leaderboard_pro(gen_random_uuid(), 100) ->> 'preview')::boolean as base_preview \gset

select tests.as_user(:'u9');
select (public.use_insurance_swiss(:'s1', :'ta', :'tb') ->> 'used')::int as ins_used \gset
select tests.expect_error(format($$select public.use_insurance_swiss(%L, %L, %L)$$, :'s1', :'ta', :'tb'), 'INSURANCE_LIMIT');
select public.create_league('Pro 1', false, 'accuracy') is not null and public.create_league('Pro 2', true, 'perfect') is not null as pro_leagues \gset
select public.join_league(:'code_b') ->> 'name' = 'Друзья' as joined \gset
select jsonb_array_length(public.my_leagues()) = 3 as my3 \gset
select (public.get_my_subscription() ->> 'plan') = 'pro' and (public.get_my_subscription() ->> 'insurance_used')::int = 1 as sub_ok \gset
select jsonb_typeof(public.stage_pick_distribution(:'s1') -> 'teams') = 'object' as dist_ok \gset
select jsonb_typeof(public.team_form(array[:'ta'::uuid])) = 'object' as form_ok \gset
select array_length(public.pro_flags(array[:'u9'::uuid, :'u2'::uuid]), 1) = 1 as flags_ok \gset
reset role;
select (select bucket from public.swiss_picks sp join public.pickem_entries e on e.id = sp.entry_id
         where e.user_id = :'u9' and sp.stage_id = :'s1' and sp.team_id = :'ta') = '0-3' as swapped \gset
\echo pro: levels=:levels_ok ins=:ins_used swapped=:swapped leagues=:pro_leagues joined=:joined my3=:my3 sub=:sub_ok dist=:dist_ok form=:form_ok flags=:flags_ok preview=:base_preview
select 1 / (case when :'levels_ok'::boolean and :ins_used = 1 and :'swapped'::boolean and :'pro_leagues'::boolean and :'joined'::boolean
                  and :'my3'::boolean and :'sub_ok'::boolean and :'dist_ok'::boolean and :'form_ok'::boolean and :'flags_ok'::boolean
                  and :'base_preview'::boolean then 1 else 0 end) as pro_check;
rollback;


-- =====================================================================
-- Техподдержка: обращение, ответ админа, чужие не видны, очередь админа
-- =====================================================================
set role authenticated;
select tests.as_user(:'u2');
select public.create_support_ticket('Не приходит письмо', 'Здравствуйте, не приходит ссылка для входа') ->> 'id' as tk \gset
select tests.as_user(:'u3');
select jsonb_array_length(public.support_tickets_list(false)) = 0 as foreign_hidden \gset
select tests.expect_error(format($$select public.reply_support_ticket(%L, 'чужое')$$, :'tk'), 'SUPPORT_NOT_FOUND');
select tests.expect_error($$select public.support_tickets_list(true)$$, 'FORBIDDEN');
select tests.as_user(:'admin');
select public.reply_support_ticket(:'tk', 'Проверьте папку «Спам»') ->> 'ok' as replied \gset
select jsonb_array_length(public.support_tickets_list(true)) >= 1 as queue_ok \gset
select tests.as_user(:'u2');
select (public.support_tickets_list(false) -> 0 ->> 'status') = 'answered'
   and jsonb_array_length(public.support_tickets_list(false) -> 0 -> 'messages') = 2 as thread_ok \gset
select tests.expect_error(format($$insert into public.support_messages (ticket_id, body) values (%L, 'x')$$, :'tk'), 'permission denied');
reset role;
\echo support: hidden=:foreign_hidden replied=:replied queue=:queue_ok thread=:thread_ok
select 1 / (case when :'foreign_hidden'::boolean and :'replied'::boolean and :'queue_ok'::boolean and :'thread_ok'::boolean then 1 else 0 end) as support_check;


-- =====================================================================
-- Онлайн-чат: гость, игрок, оператор, статус «онлайн»
-- =====================================================================
set role anon;
select tests.as_user(null);
select tests.expect_error($$select public.support_chat_send('привет')$$, 'GUEST_EMAIL_REQUIRED');
select public.support_chat_send('Как вывести деньги?', null, 'guest@mail.test', '00000000-0000-0000-0000-00000000aaaa') ->> 'id' as gt \gset
select public.support_chat_send('Ещё вопрос', :'gt', 'guest@mail.test', '00000000-0000-0000-0000-00000000aaaa') ->> 'id' = :'gt' as g_reply \gset
select jsonb_array_length(public.support_guest_list('00000000-0000-0000-0000-00000000aaaa') -> 0 -> 'messages') = 2 as g_list \gset
select jsonb_array_length(public.support_guest_list('00000000-0000-0000-0000-00000000bbbb')) = 0 as g_hidden \gset
select tests.expect_error(format($$select public.support_chat_send('чужое', %L, 'x@mail.test', '00000000-0000-0000-0000-00000000bbbb')$$, :'gt'), 'SUPPORT_NOT_FOUND');
select (public.support_status() ->> 'online')::boolean as online_before \gset
reset role;
set role authenticated;
select tests.as_user(:'u3');
select tests.expect_error(format($$select public.reply_support_ticket(%L, 'взлом')$$, :'gt'), 'SUPPORT_NOT_FOUND');
select public.support_chat_send('Вопрос из чата') ->> 'id' is not null as u_chat \gset
select tests.as_user(:'admin');
select public.reply_support_ticket(:'gt', 'Ответ гостю') ->> 'ok' as staff_ok \gset
select (public.support_status() ->> 'online')::boolean as online_after \gset
select (public.admin_support_settings() ->> 'resend_key')::boolean = false as no_key \gset
reset role;
select (select status from public.support_tickets where id = :'gt') = 'answered' as g_answered \gset
\echo chat: guest=:g_reply list=:g_list hidden=:g_hidden user=:u_chat staff=:staff_ok answered=:g_answered online=:online_before->:online_after nokey=:no_key
select 1 / (case when :'g_reply'::boolean and :'g_list'::boolean and :'g_hidden'::boolean and :'u_chat'::boolean and :'staff_ok'::boolean
                  and :'g_answered'::boolean and :'online_after'::boolean and :'no_key'::boolean then 1 else 0 end) as chat_check;

\echo '=============================='
\echo 'ALL SERVER TESTS PASSED'
\echo '=============================='
