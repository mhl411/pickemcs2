/*
 * Доступ: кто что может вызвать, прочитать и записать.
 * Права по умолчанию в стенде — как в Supabase (всё новое открыто), поэтому забытый revoke роняет тест.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb, SERVICE } from './harness';

const d = await openDb();
const player = await d.player({ name: 'reader', plan: 'club' });
const other = await d.player({ name: 'other', plan: 'club' });

/** Функции только для сервера: ими начисляют деньги, подписку и выслугу */
const SERVER_ONLY = [
  'confirm_payment_intent', 'fail_payment_intent', 'record_subscription_payment', 'record_subscription_cancel',
  'lock_due_stages', 'expire_memberships', '_apply_subscription_payment', '_cancel_membership', '_wallet_credit',
];

test('служебные функции закрыты для гостей и игроков', async () => {
  const open = await d.q<{ name: string; role: string }>(
    `select p.proname as name, r.role from pg_proc p cross join (values ('anon'), ('authenticated')) r(role)
      where p.pronamespace = 'public'::regnamespace and p.prorettype <> 'trigger'::regtype
        and (p.proname = any ($1) or p.proname like '\\_%') and has_function_privilege(r.role, p.oid, 'execute')`,
    [SERVER_ONLY],
  );
  // _team_norm — чистая функция над строкой, данных не читает
  assert.deepEqual(open.filter((x) => x.name !== '_team_norm'), []);
});

test('каждая функция с правами владельца закрепляет search_path', async () => {
  const bad = await d.q(`select p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef
    and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')`);
  assert.deepEqual(bad, []);
});

test('RLS включён на всех таблицах', async () => {
  const bad = await d.q("select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and not c.relrowsecurity");
  assert.deepEqual(bad, []);
});

test('каждая admin-функция отказывает гостю и игроку', async () => {
  const fns = await d.q<{ name: string; args: string }>(
    `select p.proname as name, coalesce((select string_agg('null::' || format_type(a, null), ', ' order by i) from unnest(p.proargtypes) with ordinality x(a, i)), '') as args
       from pg_proc p where p.pronamespace = 'public'::regnamespace
        and (p.proname like 'admin\\_%' or p.proname in ('settle_tournament', 'settle_season', 'advance_tournament_stage', 'support_heartbeat'))`,
  );
  assert.ok(fns.length > 20, `найдено функций: ${fns.length}`);
  for (const who of [null, player])
    for (const f of fns) {
      const message = await d.error(() => d.as(who, () => d.q(`select public.${f.name}(${f.args})`)));
      assert.match(message, /ADMIN_ONLY|FORBIDDEN|permission denied/, `${f.name} от имени ${who ?? 'гостя'}: ${message}`);
    }
});

test('игрок не пишет напрямую в прогнозы, деньги, заявки и турниры', d.isolated(async () => {
  const cup = await d.tournament();
  await d.save(other, cup.stages[0].id, d.swissPicks(cup.stages[0], cup.field));
  await d.rpc(null, 'support_status');
  const entry = await d.value('select id from public.pickem_entries where user_id = $1', [other]);
  const attempts: [string, string, unknown[]][] = [
    ['прогноз', 'insert into public.swiss_picks (entry_id, stage_id, team_id, bucket) values ($1, $2, $3, $4)', [entry, cup.stages[0].id, cup.field[15], '3-0']],
    ['кошелёк', 'update public.wallets set available_cents = 100000 where user_id = $1', [player]],
    ['журнал', "insert into public.ledger (user_id, kind, amount_cents, balance_after_cents, idempotency_key) values ($1, 'adjustment', 1, 1, 'x')", [player]],
    ['подписка', "update public.memberships set current_period_end = now() + interval '10 years' where user_id = $1", [player]],
    ['турнир', "update public.tournaments set status = 'finished' where id = $1", [cup.id]],
    ['итоги', "insert into public.swiss_results (stage_id, team_id, bucket) values ($1, $2, '3-0')", [cup.stages[0].id, cup.field[0]]],
    ['админы', 'insert into public.admins (user_id) values ($1)', [player]],
  ];
  const before = JSON.stringify(await d.q('select * from public.wallets order by user_id')) + JSON.stringify(await d.q('select * from public.memberships order by user_id')) + JSON.stringify(await d.q('select * from public.tournaments order by id'));
  for (const who of [null, player])
    for (const [name, sql, params] of attempts) {
      let changed = 0;
      await d.pg.exec('savepoint attempt');
      try {
        changed = await d.as(who, async () => (await d.pg.query(sql, params)).affectedRows ?? 0);
      } catch {
        /* отказ — то, что нужно */
      }
      await d.pg.exec('rollback to savepoint attempt; reset role');
      assert.equal(changed, 0, `${name}: запись прошла от имени ${who ?? 'гостя'}`);
    }
  const after = JSON.stringify(await d.q('select * from public.wallets order by user_id')) + JSON.stringify(await d.q('select * from public.memberships order by user_id')) + JSON.stringify(await d.q('select * from public.tournaments order by id'));
  assert.equal(after, before);
}));

test('чужие прогнозы, кошельки и заявки не читаются', d.isolated(async () => {
  const cup = await d.tournament();
  await d.save(other, cup.stages[0].id, d.swissPicks(cup.stages[0], cup.field));
  for (const who of [null, player])
    for (const table of ['swiss_picks', 'pickem_entries', 'wallets', 'ledger', 'memberships', 'payout_accounts', 'withdrawals', 'payment_intents', 'subscription_payments']) {
      const own = table === 'swiss_picks' ? 'select sp.entry_id from public.swiss_picks sp' : `select user_id from public.${table}`;
      let rows: Record<string, unknown>[] = [];
      await d.pg.exec('savepoint attempt');
      try {
        rows = await d.as(who, () => d.q(own));
      } catch {
        /* отказ — то, что нужно */
      }
      await d.pg.exec('rollback to savepoint attempt; reset role');
      assert.ok(rows.every((r) => r.user_id === who), `${table}: чужие строки видны ${who ?? 'гостю'}`);
      if (table === 'swiss_picks') assert.equal(rows.length, 0, 'чужие пики видны до дедлайна');
    }
}));

test('вебхук работает от service_role', d.isolated(async () => {
  assert.match(await d.fails(SERVICE, 'confirm_payment_intent', { p_intent: other, p_provider: 'test', p_provider_ref: 'r1', p_amount_cents: 100, p_currency: 'USD' }), /PAYMENT_INTENT_NOT_FOUND/);
}));
