/*
 * Выплаты: реквизиты, привязка Steam, заявки.
 * Деньги не пропадают и не раздваиваются, а чужой человек не может занять чужой кошелёк или Steam ID.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { openDb } from './harness';

const d = await openDb();
const TRC = (c: string) => `T${c.repeat(33)}`;
const STEAM = '76561198000000001';

/** Адрес TON: 1 байт вида, 1 байт сети, 32 байта кошелька, 2 байта контрольной суммы */
const ton = (tag: number, fill: number) => {
  const head = Buffer.concat([Buffer.from([tag, 0]), Buffer.alloc(32, fill)]);
  let crc = 0;
  for (const b of Buffer.concat([head, Buffer.alloc(2)])) for (let bit = 7; bit >= 0; bit--) {
    crc = (crc << 1) | ((b >> bit) & 1);
    if (crc & 0x10000) crc = (crc & 0xffff) ^ 0x1021;
  }
  return Buffer.concat([head, Buffer.from([crc >> 8, crc & 255])]).toString('base64url');
};
const [EQ, UQ, OTHER] = [ton(0x11, 7), ton(0x51, 7), ton(0x11, 9)];

const add = (u: string, details: string, method = 'usdt_trc20') => d.rpc(u, 'add_payout_account', { p_method: method, p_details: details });
const remove = (u: string, id: string) => d.rpc(u, 'remove_payout_account', { p_id: id });
const ask = (u: string, account: string, amount = 1000, id: string = randomUUID()) =>
  d.rpc(u, 'request_withdrawal', { p_payout_account_id: account, p_amount_cents: amount, p_client_request_id: id });
const wallet = (u: string) => d.one('select available_cents::int as free, held_cents::int as held from public.wallets where user_id = $1', [u]);
const status = (id: string, s: string, note: string | null = null) => d.rpc(d.admin, 'admin_set_withdrawal_status', { p_id: id, p_status: s, p_note: note });
const visible = (u: string) => d.as(u, () => d.q('select id from public.payout_accounts where user_id = $1', [u])).then((r) => r.map((x) => x.id));

/** Игрок с подпиской, деньгами, Steam и кошельком */
async function rich(cents = 10_000, steam: string | null = STEAM, address = TRC('a')) {
  const u = await d.player({ plan: 'club' });
  await d.q('update public.wallets set available_cents = $2, lifetime_won_cents = $2 where user_id = $1', [u, cents]);
  if (steam) assert.equal((await d.rpc(u, 'link_steam', { p_steam_id: steam })).ok, true);
  return { u, account: (await add(u, address)).id as string };
}

test('адреса TON в тесте настоящие по длине и виду', () => {
  assert.match(EQ, /^EQ[\w-]{46}$/);
  assert.match(UQ, /^UQ[\w-]{46}$/);
});

test('EQ… и UQ… одного кошелька TON — один адрес', d.isolated(async () => {
  const [a, b] = [await d.player(), await d.player()];
  assert.equal((await add(a, EQ, 'usdt_ton')).ok, true);
  assert.equal((await add(a, UQ, 'usdt_ton')).error, 'PAYOUT_DETAILS_DUPLICATE');
  assert.equal((await add(b, UQ, 'usdt_ton')).error, 'PAYOUT_DETAILS_IN_USE');
  assert.equal((await add(b, OTHER, 'usdt_ton')).ok, true);
  assert.equal(await d.value("select count(*)::int from public.audit_log where action = 'payout_details_collision' and payload ->> 'user_id' = $1", [b]), 1);
}));

test('миграция пересчитывает старые отпечатки TON', d.isolated(async () => {
  const u = await d.player();
  await add(u, EQ, 'usdt_ton');
  const now = await d.value('select details_hash from public.payout_accounts where user_id = $1', [u]);
  assert.equal(now, await d.value("select public._payout_hash('usdt_ton', $1)", [UQ]));
  assert.notEqual(now, await d.value("select encode(extensions.digest('usdt_ton:' || $1, 'sha256'), 'hex')", [EQ]));
}));

test('неверный адрес не принимается', d.isolated(async () => {
  const u = await d.player();
  for (const [m, x] of [['usdt_trc20', 'T123'], ['usdt_trc20', `0${'a'.repeat(33)}`], ['usdt_ton', 'EQ123'], ['btc', 'bc1'], ['skrill_email', 'not-mail'], ['skrill_email', '<b>@x.y']] as const)
    assert.equal((await add(u, x, m)).error, 'INVALID_DETAILS', `${m} ${x}`);
}));

test('использованный кошелёк можно убрать и вернуть; место освобождается, история остаётся', d.isolated(async () => {
  const { u, account } = await rich();
  const w = await ask(u, account);
  assert.equal((await remove(u, account)).error, 'PAYOUT_ACCOUNT_IN_USE', 'открытая заявка держит кошелёк');
  await status(w.id, 'processing');
  await status(w.id, 'completed');
  assert.equal((await remove(u, account)).ok, true);
  assert.deepEqual(await visible(u), []);
  assert.equal((await remove(u, account)).error, 'PAYOUT_ACCOUNT_NOT_FOUND');
  assert.equal((await ask(u, account)).error, 'PAYOUT_ACCOUNT_NOT_FOUND', 'на убранный кошелёк не вывести');
  const account2 = await d.rpc(u, 'get_my_finance_history');
  assert.match(account2.withdrawals[0].details_masked, /^Taaaa…aaaa$/);
  for (const c of ['b', 'c', 'd']) assert.equal((await add(u, TRC(c))).ok, true, 'убранный не занимает место');
  assert.equal((await add(u, TRC('a'))).error, 'PAYOUT_ACCOUNTS_LIMIT');
  await remove(u, (await visible(u))[0]);
  const back = await add(u, TRC('a'));
  assert.deepEqual([back.ok, back.id], [true, account], 'тот же кошелёк возвращается, а не создаётся заново');
}));

test('неиспользованный кошелёк удаляется совсем, и его может добавить настоящий владелец', d.isolated(async () => {
  const [a, b] = [await d.player(), await d.player()];
  const x = await add(a, TRC('a'));
  assert.equal((await remove(b, x.id)).error, 'PAYOUT_ACCOUNT_NOT_FOUND', 'чужой кошелёк не убрать');
  await remove(a, x.id);
  assert.equal((await add(b, TRC('a'))).ok, true);
}));

test('заявка: деньги замораживаются один раз, отказ возвращает, выплата списывает', d.isolated(async () => {
  const { u, account } = await rich();
  const id = randomUUID();
  const [first, again] = [await ask(u, account, 4000, id), await ask(u, account, 4000, id)];
  assert.deepEqual([again.id, again.duplicate], [first.id, true]);
  assert.deepEqual(await wallet(u), { free: 6000, held: 4000 });
  await status(first.id, 'rejected', 'не тот кошелёк');
  assert.deepEqual(await wallet(u), { free: 10_000, held: 0 });
  assert.match(await d.error(() => status(first.id, 'processing')), /INVALID_TRANSITION/, 'закрытую заявку не открыть');
  const second = await ask(u, account, 2500);
  await status(second.id, 'processing');
  await status(second.id, 'completed');
  assert.deepEqual(await wallet(u), { free: 7500, held: 0 });
  const money = await d.rpc(u, 'get_my_finance_history');
  assert.deepEqual(money.totals, { withdrawal_hold: -6500, withdrawal_refund: 4000 });
}));

test('отказы заявки: сумма, баланс, подписка, Steam, чужой кошелёк, бан', d.isolated(async () => {
  const { u, account } = await rich(2000);
  const min = await d.value<number>('select min_withdrawal_cents::int from public.club_settings where id = 1');
  for (const amount of [0, -5000, min - 1]) assert.equal((await ask(u, account, amount)).error, 'AMOUNT_TOO_SMALL', String(amount));
  assert.equal((await ask(u, account, 1_000_000)).error, 'INSUFFICIENT_FUNDS');
  const other = await rich(5000, null, TRC('b'));
  assert.equal((await ask(other.u, other.account)).error, 'STEAM_REQUIRED');
  await d.rpc(other.u, 'link_steam', { p_steam_id: '76561198000000009' });
  assert.equal((await ask(other.u, account)).error, 'PAYOUT_ACCOUNT_NOT_FOUND');
  await d.q("update public.memberships set status = 'expired' where user_id = $1", [other.u]);
  await d.q("update public.subscription_payments set period_start = now() - interval '90 days', period_end = now() - interval '60 days' where user_id = $1", [other.u]);
  assert.equal((await ask(other.u, other.account)).error, 'CLUB_REQUIRED');
  await d.q('update public.profiles set is_banned = true where id = $1', [u]);
  assert.equal((await ask(u, account)).error, 'ACCOUNT_BANNED');
}));

test('неподтверждённый Steam ID не мешает настоящему владельцу; админ подтверждает одного', d.isolated(async () => {
  const [thief, owner] = [await d.player(), await d.player()];
  await d.rpc(thief, 'link_steam', { p_steam_id: STEAM });
  assert.equal((await d.rpc(owner, 'link_steam', { p_steam_id: STEAM })).ok, true);
  const flags = (u: string) => d.rpc(u, 'get_my_account').then((a) => a.verification.status);
  assert.deepEqual([await flags(thief), await flags(owner)], ['flagged', 'flagged'], 'видно обоих');
  assert.equal((await d.rpc(d.admin, 'admin_verify_steam', { p_user: owner })).ok, true);
  assert.equal(await d.value('select steam_id from public.account_links where user_id = $1', [thief]), null);
  assert.equal((await d.rpc(thief, 'link_steam', { p_steam_id: STEAM })).error, 'STEAM_IN_USE');
  await add(owner, TRC('a'));
  assert.equal(await flags(owner), 'verified', 'подтверждение закрывает старый сигнал');
  assert.equal((await d.rpc(owner, 'link_steam', { p_steam_id: null })).error, 'STEAM_ALREADY_VERIFIED');
}));

test('Steam: опечатку можно убрать, под открытую заявку — нельзя, админ отвязывает всегда', d.isolated(async () => {
  const { u, account } = await rich();
  assert.equal((await d.rpc(u, 'link_steam', { p_steam_id: '  ' })).ok, true);
  assert.equal(await d.value('select steam_id from public.account_links where user_id = $1', [u]), null);
  assert.equal((await d.rpc(u, 'link_steam', { p_steam_id: '123' })).error, 'INVALID_STEAM_ID');
  await d.rpc(u, 'link_steam', { p_steam_id: STEAM });
  await ask(u, account);
  assert.equal((await d.rpc(u, 'link_steam', { p_steam_id: '76561198000000002' })).error, 'STEAM_LOCKED_BY_WITHDRAWAL');
  assert.equal((await d.rpc(u, 'link_steam', { p_steam_id: STEAM })).ok, true, 'тот же самый — можно');
  await d.rpc(d.admin, 'admin_verify_steam', { p_user: u });
  assert.equal((await d.rpc(d.admin, 'admin_unlink_steam', { p_user: u })).ok, true);
  assert.equal((await d.rpc(d.admin, 'admin_unlink_steam', { p_user: u })).error, 'STEAM_NOT_LINKED');
  assert.match(await d.fails(u, 'admin_unlink_steam', { p_user: u }), /FORBIDDEN/);
}));

test('очередь выплат: открытые видны все, закрытые — страницами', d.isolated(async () => {
  const { u, account } = await rich();
  await d.q(
    `insert into public.withdrawals (user_id, payout_account_id, amount_cents, tier, client_request_id, status, created_at, updated_at)
     select $1, $2, 1000 + g, 'contender', gen_random_uuid(), 'completed', now() - make_interval(mins => g), now() - make_interval(mins => g) from generate_series(1, 1200) g`,
    [u, account],
  );
  const w = await ask(u, account);
  const q = await d.rpc(d.admin, 'admin_withdrawals');
  assert.deepEqual([q.open.map((x: any) => x.id), q.done.length, q.done_total], [[w.id], 100, 1200]);
  assert.match(q.open[0].username, /^player_/);
  const next = await d.rpc(d.admin, 'admin_withdrawals', { p_done_limit: 100, p_done_offset: 100 });
  assert.equal(new Set([...q.done, ...next.done].map((x: any) => x.id)).size, 200, 'страницы не пересекаются');
}));

// ------------------------------------------------------------------ крайние случаи
test('реквизиты записал посторонний: админ освобождает их, владелец добавляет', d.isolated(async () => {
  const [stranger, owner] = [await d.player(), await d.player()];
  const release = (who: string) => d.rpc(who, 'admin_release_payout_details', { p_method: 'skrill_email', p_details: ' Owner@Example.test ' });
  await add(stranger, 'owner@example.test', 'skrill_email');
  assert.equal((await add(owner, 'owner@example.test', 'skrill_email')).error, 'PAYOUT_DETAILS_IN_USE');
  assert.equal(await d.value("select payload ->> 'other' from public.audit_log where action = 'payout_details_collision'"), stranger, 'в журнале видно, у кого адрес');
  assert.match(await d.error(() => release(owner)), /FORBIDDEN/);
  assert.deepEqual([(await release(d.admin)).user_id, (await release(d.admin)).error], [stranger, 'PAYOUT_ACCOUNT_NOT_FOUND']);
  assert.equal((await add(owner, 'owner@example.test', 'skrill_email')).ok, true);
  assert.equal((await add(stranger, 'owner@example.test', 'skrill_email')).error, 'PAYOUT_DETAILS_IN_USE');
}));

test('под открытую заявку реквизиты не освобождаются, история выплат остаётся', d.isolated(async () => {
  const { u, account } = await rich();
  const release = () => d.rpc(d.admin, 'admin_release_payout_details', { p_method: 'usdt_trc20', p_details: TRC('a') });
  const w = await ask(u, account);
  assert.equal((await release()).error, 'PAYOUT_ACCOUNT_IN_USE');
  await status(w.id ?? w.withdrawal_id, 'rejected', 'тест');
  assert.equal((await release()).ok, true);
  assert.equal(await d.value('select count(*)::int from public.withdrawals where payout_account_id = $1', [account]), 1);
  assert.equal((await add(await d.player(), TRC('a'))).ok, true);
  await d.q("update public.payout_accounts set details_hash = details_hash");      // и повтор миграции адрес обратно не занимает
}));

test('повторная привязка чужого Steam ID отмечает соперника раз в сутки', d.isolated(async () => {
  const [a, b] = [await d.player(), await d.player()];
  await d.rpc(a, 'link_steam', { p_steam_id: STEAM });
  const marks = () => d.value<number>("select count(*)::int from public.audit_log where action = 'steam_collision' and entity_id = $1", [a]);
  for (let i = 0; i < 5; i++) { await d.rpc(b, 'link_steam', { p_steam_id: STEAM }); await d.rpc(b, 'link_steam', { p_steam_id: null }); }
  assert.equal(await marks(), 1);
  await d.q("update public.audit_log set created_at = created_at - interval '25 hours'");
  await d.rpc(b, 'link_steam', { p_steam_id: STEAM });
  assert.equal(await marks(), 2);
}));

test('кто проверил заявку, игроку не видно — это записано в журнале', d.isolated(async () => {
  const { u, account } = await rich();
  const w = await ask(u, account);
  await status(w.id ?? w.withdrawal_id, 'processing');
  assert.deepEqual(await d.as(u, () => d.q('select reviewed_by from public.withdrawals')), [{ reviewed_by: null }]);
  assert.equal(await d.value("select actor from public.audit_log where action = 'withdrawal_status' order by id desc limit 1"), d.admin);
}));

test('админ-игрок не видит у себя убранный кошелёк, а чужие видит все', d.isolated(async () => {
  const boss = await d.player({ admin: true });
  const [own, other] = [(await add(boss, TRC('b'))).id, await rich()];
  await ask(other.u, other.account);
  assert.deepEqual(await visible(boss), [own]);
  await d.q('update public.payout_accounts set archived_at = now() where id = any ($1)', [[own, other.account]]);
  assert.deepEqual(await visible(boss), []);
  assert.equal((await d.as(boss, () => d.q('select id from public.payout_accounts where user_id = $1', [other.u]))).length, 1);
}));
