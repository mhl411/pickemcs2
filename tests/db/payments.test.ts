/*
 * Оплата подписки: намерение → вебхук → период, стаж, уровень тарифа.
 * Главное правило: оплаченные дни не пропадают, а один платёж засчитывается один раз.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb, SERVICE } from './harness';

const d = await openDb();
await d.q("update public.payment_methods set provider = 'pay-a', checkout_url = 'https://pay-a.test/{intent_id}', is_enabled = true where code in ('usdt_trc20', 'card')");
const plans = await d.q('select code, level, price_cents, period_months, auto_renew from public.subscription_plans order by sort');
const CLUB = plans.find((p) => p.level === 'base' && p.period_months === 1)!;
const PRO = plans.find((p) => p.level === 'pro' && p.period_months === 1)!;
const RECURRING = await d.value<string>('select code from public.payment_methods where recurring and is_enabled limit 1');

const intent = (user: string, plan: string, method = 'usdt_trc20') => d.rpc(user, 'create_payment_intent', { p_plan_code: plan, p_method: method });
let ref = 0;
const confirm = (id: string, o: Record<string, unknown> = {}) =>
  d.as(SERVICE, async () => {
    const i = await d.one('select * from public.payment_intents where id = $1', [id]);
    const a = { p_intent: id, p_provider: i.provider, p_provider_ref: `evt-${++ref}`, p_amount_cents: i.amount_cents, p_currency: i.currency, ...o };
    return (await d.one('select public.confirm_payment_intent($1, $2, $3, $4, $5) as r', [a.p_intent, a.p_provider, a.p_provider_ref, a.p_amount_cents, a.p_currency])).r;
  });
const buy = async (user: string, plan: string, method?: string) => confirm((await intent(user, plan, method)).intent_id);
const membership = (user: string) => d.one('select *, extract(epoch from current_period_end - now()) / 86400 as days_left, extract(epoch from pro_until - now()) / 86400 as pro_left from public.memberships where user_id = $1', [user]);
const level = (user: string) => d.value('select public.plan_level($1)', [user]);
const payments = (user: string) => d.value<number>('select count(*)::int from public.subscription_payments where user_id = $1', [user]);
const event = (e: Record<string, unknown>) => d.rpc(SERVICE, 'handle_payment_event', { p_event: JSON.stringify(e) });
const alerts = (user: string) => d.q('select action from public.audit_log where payload ->> \'user_id\' = $1 order by id', [user]).then((r) => r.map((x) => x.action));
/** прошло столько-то дней: двигаем всё, что записано о подписке, назад */
const passDays = async (user: string, days: number) => {
  const back = (...cols: string[]) => cols.map((c) => `${c} = ${c} - make_interval(days => $2::int)`).join(', ');
  await d.q(`update public.subscription_payments set ${back('period_start', 'period_end', 'created_at', 'paid_at')} where user_id = $1`, [user, days]);
  await d.q(`update public.memberships set ${back('current_period_start', 'current_period_end', 'streak_started_at', 'pro_until')} where user_id = $1`, [user, days]);
};
// в месяце от 28 до 31 дня
const about = (actual: number, expected: number, message: string) => assert.ok(Math.abs(actual - expected) < 3, `${message}: ${actual}, ожидалось около ${expected}`);

test('продление заранее прибавляет месяц к оставшимся дням', d.isolated(async () => {
  const u = await d.player();
  await buy(u, CLUB.code);
  await passDays(u, 10);
  await buy(u, CLUB.code);
  const m = await membership(u);
  about(Number(m.days_left), 20 + 30, 'осталось дней');
  assert.equal(m.streak_months, 2);
}));

test('покупка после отмены не съедает уже оплаченные дни', d.isolated(async () => {
  const u = await d.player();
  await buy(u, CLUB.code);
  await passDays(u, 10);
  await d.rpc(u, 'cancel_my_subscription');
  about(Number((await membership(u)).days_left), 20, 'после отмены доступ остаётся');
  await buy(u, CLUB.code);
  const m = await membership(u);
  about(Number(m.days_left), 20 + 30, 'осталось дней');
  assert.equal(m.status, 'active');
  assert.equal(m.streak_months, 1, 'стаж после отмены начинается заново');
  assert.ok(m.streak_started_at <= new Date(), 'стаж не начинается в будущем');
}));

test('покупка после окончания начинается сегодня', d.isolated(async () => {
  const u = await d.player();
  await buy(u, CLUB.code);
  await passDays(u, 60);
  await buy(u, CLUB.code);
  about(Number((await membership(u)).days_left), 30, 'осталось дней');
}));

test('переход на Pro действует сразу и только на оплаченный срок', d.isolated(async () => {
  const u = await d.player();
  await buy(u, CLUB.code);
  await passDays(u, 10);
  assert.equal(await level(u), 'base');
  await buy(u, PRO.code);
  assert.equal(await level(u), 'pro');
  const m = await membership(u);
  about(Number(m.days_left), 20 + 30, 'осталось дней подписки');
  about(Number(m.pro_left), 30, 'из них Pro');
  await passDays(u, 34);
  assert.equal(await level(u), 'base', 'месяц Pro не превращает в Pro остаток обычной подписки');
}));

test('переход с Pro на обычную подписку не отбирает оплаченный Pro', d.isolated(async () => {
  const u = await d.player();
  await buy(u, PRO.code);
  await passDays(u, 10);
  await buy(u, CLUB.code);
  assert.equal(await level(u), 'pro', 'Pro оплачен ещё на 20 дней');
  await passDays(u, 22);
  assert.equal(await level(u), 'base', 'дальше — обычная подписка');
}));

test('льготные дни: уровень и доступ заканчиваются одновременно', d.isolated(async () => {
  const u = await d.player();
  await buy(u, PRO.code);
  await d.q("update public.memberships set current_period_end = now() - interval '1 day', pro_until = now() - interval '1 day' where user_id = $1", [u]);
  await d.q("update public.subscription_payments set period_start = now() - interval '31 days', period_end = now() - interval '1 day' where user_id = $1", [u]);
  assert.equal(await level(u), 'pro');
  const club = await d.rpc(u, 'get_my_club');
  assert.deepEqual([club.status, club.club_active, !!club.grace_until], ['active', true, true]);
  await passDays(u, 10);
  assert.equal(await level(u), 'free');
  const over = await d.rpc(u, 'get_my_club');
  assert.deepEqual([over.status, over.club_active, over.streak_months, over.auto_renew], ['expired', false, 0, false], 'плановая задача ещё не прошла, а игрок уже видит правду');
  assert.match(await d.fails(u, 'cancel_my_subscription'), /NO_ACTIVE_SUBSCRIPTION/);
}));

test('повтор вебхука не начисляет второй раз', d.isolated(async () => {
  const u = await d.player();
  const i = await intent(u, CLUB.code);
  await confirm(i.intent_id, { p_provider_ref: 'same' });
  const once = await membership(u);
  const again = await confirm(i.intent_id, { p_provider_ref: 'same' });
  assert.equal(again.duplicate, true);
  assert.deepEqual((await membership(u)).current_period_end, once.current_period_end);
  assert.equal(await payments(u), 1);
}));

test('один платёж не засчитывается по двум намерениям', d.isolated(async () => {
  const [a, b] = [await d.player(), await d.player()];
  const [first, second] = [await intent(a, CLUB.code), await intent(b, CLUB.code)];
  await confirm(first.intent_id, { p_provider_ref: 'one' });
  assert.equal((await confirm(second.intent_id, { p_provider_ref: 'one' })).duplicate, true);
  assert.equal(await payments(b), 0);
  assert.equal(await level(b), 'free');
}));

test('после смены провайдера в админке создаётся новое намерение, а старое остаётся оплачиваемым', d.isolated(async () => {
  const u = await d.player();
  const old = await intent(u, CLUB.code);
  assert.equal((await intent(u, CLUB.code)).intent_id, old.intent_id, 'повторное нажатие — то же намерение');
  await d.q("update public.payment_methods set provider = 'pay-b', checkout_url = 'https://pay-b.test/{intent_id}' where code = 'usdt_trc20'");
  const fresh = await intent(u, CLUB.code);
  assert.notEqual(fresh.intent_id, old.intent_id);
  assert.match(fresh.checkout_url, /pay-b/);
  assert.equal((await confirm(fresh.intent_id, { p_provider: 'pay-b' })).ok, true, 'новый провайдер подтверждает оплату');
  assert.equal((await confirm(old.intent_id, { p_provider: 'pay-a' })).ok, true, 'деньги, пришедшие по старому, тоже засчитаны');
}));

test('намерение, которое вот-вот истечёт, повторно не выдаётся; адрес оплаты всегда содержит номер', d.isolated(async () => {
  const u = await d.player();
  const old = await intent(u, CLUB.code);
  await d.q("update public.payment_intents set expires_at = now() + interval '5 minutes' where id = $1", [old.intent_id]);
  assert.notEqual((await intent(u, CLUB.code)).intent_id, old.intent_id);
  await d.q("update public.payment_methods set checkout_url = 'https://pay-a.test/pay?sum={amount_cents}&cur={currency}' where code = 'usdt_trc20'");
  const x = await intent(u, CLUB.code);
  assert.equal(x.checkout_url, `https://pay-a.test/pay?sum=${CLUB.price_cents}&cur=USD&intent_id=${x.intent_id}&method=usdt_trc20`);
}));

test('цена и срок берутся с момента создания намерения, даже если тариф поменяли', d.isolated(async () => {
  const u = await d.player();
  const i = await intent(u, CLUB.code);
  await d.q('update public.subscription_plans set price_cents = price_cents * 2, period_months = 3 where code = $1', [CLUB.code]);
  const r = await confirm(i.intent_id);
  assert.equal(r.ok, true);
  about(Number((await membership(u)).days_left), 30, 'осталось дней');
  assert.notEqual((await intent(u, CLUB.code)).intent_id, i.intent_id);
}));

test('неполный вебхук не подтверждает оплату', d.isolated(async () => {
  const u = await d.player();
  const i = await intent(u, CLUB.code);
  for (const bad of [{ p_amount_cents: null }, { p_currency: null }, { p_provider: null }, { p_provider_ref: null }]) {
    assert.equal(await d.error(() => confirm(i.intent_id, bad)), 'BAD_PAYLOAD', JSON.stringify(bad));
  }
  assert.equal(await d.value('select status::text from public.payment_intents where id = $1', [i.intent_id]), 'pending');
  assert.equal((await membership(u)).status, 'none');
}));

test('чужая сумма или валюта — отказ с пометкой в намерении и сигналом админу', d.isolated(async () => {
  const u = await d.player();
  for (const bad of [{ p_amount_cents: CLUB.price_cents - 1 }, { p_currency: 'EUR' }]) {
    const i = await intent(u, CLUB.code);
    const r = await confirm(i.intent_id, bad);
    assert.deepEqual([r.ok, r.error], [false, 'AMOUNT_MISMATCH']);
  }
  assert.equal((await membership(u)).status, 'none');
  const list = await d.rpc<any[]>(d.admin, 'admin_payment_alerts');
  assert.deepEqual(list.filter((x) => x.user_id === u).map((x) => [x.kind, x.amount_cents, x.expected_cents]), [
    ['payment_amount_mismatch', CLUB.price_cents, CLUB.price_cents],
    ['payment_amount_mismatch', CLUB.price_cents - 1, CLUB.price_cents],
  ]);
}));

test('повторное списание по подписке продлевает её; слишком раннее — сигнал админу, а не второй период', d.isolated(async () => {
  const u = await d.player();
  const i = await intent(u, CLUB.code, RECURRING);
  await confirm(i.intent_id);
  assert.equal((await membership(u)).auto_renew, CLUB.auto_renew);
  assert.equal((await confirm(i.intent_id)).duplicate, true, 'второе списание в тот же день');
  assert.equal(await payments(u), 1);
  assert.ok((await alerts(u)).includes('payment_repeat'));
  await passDays(u, 29);
  const r = await confirm(i.intent_id);
  assert.deepEqual([r.ok, r.duplicate, r.renewal], [true, false, true]);
  const m = await membership(u);
  about(Number(m.days_left), 2 + 30, 'осталось дней');
  assert.equal(m.streak_months, 2);
}));

test('списание после отключения автопродления засчитано, но само продление не включает', d.isolated(async () => {
  const u = await d.player();
  const i = await intent(u, CLUB.code, RECURRING);
  await confirm(i.intent_id);
  await d.rpc(u, 'cancel_auto_renew');
  await passDays(u, 29);
  assert.equal((await confirm(i.intent_id)).ok, true);
  assert.equal((await membership(u)).auto_renew, false);
  assert.equal(await payments(u), 2);
  assert.ok((await alerts(u)).includes('charge_after_cancel'));
}));

test('разовый способ оплаты не продлевается повторным событием', d.isolated(async () => {
  const u = await d.player();
  const once = await d.value<string>('select code from public.payment_methods where not recurring and is_enabled limit 1');
  const i = await intent(u, CLUB.code, once);
  await confirm(i.intent_id);
  await passDays(u, 29);
  assert.equal((await confirm(i.intent_id)).duplicate, true);
  assert.equal(await payments(u), 1);
}));

test('оплата до дедлайна, подтверждённая после него, считается по времени оплаты', d.isolated(async () => {
  const u = await d.player();
  const i = await intent(u, CLUB.code);
  await d.q("update public.payment_intents set created_at = now() - interval '2 hours' where id = $1", [i.intent_id]);
  const access = (at: string) => d.value<boolean>(`select public.has_club_access($1, now() - interval '${at}')`, [u]);
  await event({ type: 'payment.succeeded', id: 'e-paid', intent_id: i.intent_id, amount_cents: CLUB.price_cents, currency: 'USD', paid_at: new Date(Date.now() - 90 * 60_000).toISOString() });
  assert.deepEqual([await access('1 hour'), await access('100 minutes')], [true, false]);
}));

test('время оплаты нельзя назвать раньше создания намерения', d.isolated(async () => {
  const u = await d.player();
  const i = await intent(u, CLUB.code);
  await event({ type: 'payment.succeeded', id: 'e-early', intent_id: i.intent_id, amount_cents: CLUB.price_cents, currency: 'USD', paid_at: '2020-01-01T00:00:00Z' });
  assert.equal(await d.value("select public.has_club_access($1, now() - interval '1 minute')", [u]), false);
  about(Number((await membership(u)).days_left), 30, 'осталось дней');
}));

test('событие провайдера обрабатывается один раз, повтор возвращает прежний ответ', d.isolated(async () => {
  const u = await d.player();
  const i = await intent(u, CLUB.code);
  const e = { type: 'payment.succeeded', id: 'evt-x', intent_id: i.intent_id, payment_id: 'pay-1', amount_cents: CLUB.price_cents, currency: 'usd' };
  const first = await event(e);
  assert.deepEqual([first.ok, first.duplicate], [true, false]);
  const again = await event(e);
  assert.deepEqual([again.ok, again.duplicate, again.payment_id], [true, true, first.payment_id]);
  // тот же платёж в другом событии — тоже повтор
  assert.equal((await event({ ...e, id: 'evt-y' })).duplicate, true);
  assert.equal(await payments(u), 1);
}));

test('чужой провайдер, неизвестное намерение, мусор — отказ без следов', d.isolated(async () => {
  const u = await d.player();
  const i = await intent(u, CLUB.code);
  const ok = { type: 'payment.succeeded', id: 'evt-1', intent_id: i.intent_id, amount_cents: CLUB.price_cents, currency: 'USD' };
  const cases: [Record<string, unknown>, string][] = [
    [{ ...ok, provider: 'pay-z' }, 'PROVIDER_MISMATCH'],
    [{ ...ok, intent_id: '00000000-0000-4000-8000-0000000fffff' }, 'PAYMENT_INTENT_NOT_FOUND'],
    [{ ...ok, intent_id: 'не номер' }, 'BAD_PAYLOAD'],
    [{ ...ok, id: '' }, 'BAD_PAYLOAD'],
    [{ ...ok, amount_cents: 'много' }, 'BAD_PAYLOAD'],
    [{ ...ok, amount_cents: undefined }, 'BAD_PAYLOAD'],
    [{ ...ok, intent_id: undefined }, 'BAD_PAYLOAD'],
    [{}, 'BAD_PAYLOAD'],
  ];
  for (const [e, code] of cases) {
    if (code === 'BAD_PAYLOAD') assert.equal(await d.error(() => event(e)), code, JSON.stringify(e));
    else assert.deepEqual([(await event(e)).error, (await event(e)).unmatched], [code, true], 'деньги без адресата: отказ и сигнал админу');
  }
  assert.deepEqual((await d.rpc<any[]>(d.admin, 'admin_payment_alerts')).map((x) => x.kind), ['payment_unmatched', 'payment_unmatched'], 'два чужих платежа, каждый прислан дважды, — два сигнала');
  assert.equal(await d.value('select count(*)::int from public.payment_events'), 0, 'ошибочное событие не записано: провайдер сможет повторить');
  assert.equal((await event({ type: 'customer.updated', id: 'z' })).ignored, true);
  assert.equal((await event(ok)).ok, true);
}));

test('отмена у провайдера: старая не гасит новую оплату, новая гасит, повтор безвреден', d.isolated(async () => {
  const u = await d.player();
  await buy(u, CLUB.code, RECURRING);
  const at = (min: number) => new Date(Date.now() + min * 60_000).toISOString();
  assert.equal((await event({ type: 'subscription.canceled', id: 'c-old', provider: 'pay-a', user_id: u, created_at: at(-600) })).ignored, true);
  assert.equal((await membership(u)).status, 'active');
  assert.equal((await event({ type: 'subscription.canceled', id: 'c-new', provider: 'pay-a', user_id: u, created_at: at(5) })).canceled, true);
  assert.equal((await membership(u)).status, 'canceled');
  assert.equal((await event({ type: 'subscription.canceled', id: 'c-new2', provider: 'pay-a', user_id: u, created_at: at(6) })).reason, 'NO_ACTIVE_SUBSCRIPTION');
  assert.equal(await d.error(() => event({ type: 'subscription.canceled', id: 'c-x', provider: 'pay-a', user_id: u })), 'BAD_PAYLOAD');
}));

test('подписка без намерения: сумма сверяется с тарифом, период считает сервер', d.isolated(async () => {
  const u = await d.player();
  const e = { type: 'payment.succeeded', id: 'd-1', provider: 'pay-d', user_id: u, plan: CLUB.code, amount_cents: 1, currency: 'USD', period_end: '2099-01-01T00:00:00Z' };
  assert.equal((await event(e)).error, 'AMOUNT_MISMATCH');
  assert.equal(await level(u), 'free');
  assert.equal((await event({ ...e, id: 'd-2', amount_cents: CLUB.price_cents })).ok, true);
  about(Number((await membership(u)).days_left), 30, 'осталось дней');
}));

test('выдача подписки админом: двойное нажатие — одна выдача, в призовой фонд деньги не идут', d.isolated(async () => {
  const u = await d.player();
  await d.q('update public.club_settings set pool_contribution_pct = 10 where id = 1');
  const before = await d.value('select count(*)::int from public.pool_contributions');
  const a = { p_user: u, p_plan_code: CLUB.code, p_note: 'тест', p_request_id: '11111111-1111-4111-8111-111111111111' };
  assert.equal((await d.rpc(d.admin, 'admin_grant_subscription', a)).duplicate, false);
  assert.equal((await d.rpc(d.admin, 'admin_grant_subscription', a)).duplicate, true);
  about(Number((await membership(u)).days_left), 30, 'осталось дней');
  assert.equal(await d.value('select count(*)::int from public.pool_contributions'), before);
  assert.equal(await d.fails(d.admin, 'admin_grant_subscription', { ...a, p_user: '00000000-0000-4000-8000-0000000fffff', p_request_id: null }), 'USER_NOT_FOUND');
  assert.match(await d.fails(u, 'admin_grant_subscription', a), /ADMIN_ONLY|FORBIDDEN/);
}));

test('просроченные подписки закрываются задачей, действующие — нет', d.isolated(async () => {
  const [old, live] = [await d.player(), await d.player()];
  await buy(old, CLUB.code);
  await buy(live, CLUB.code);
  await passDays(old, 60);
  await d.rpc(SERVICE, 'expire_memberships');
  assert.deepEqual([(await membership(old)).status, (await d.rpc(old, 'get_my_club')).streak_months, (await membership(live)).status], ['expired', 0, 'active']);
}));

// ------------------------------------------------------------------ крайние случаи
const paidEvent = (i: any, id: string, o: Record<string, unknown> = {}) => ({ type: 'payment.succeeded', id, intent_id: i.intent_id, amount_cents: CLUB.price_cents, currency: 'USD', ...o });
const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
await d.q("update public.payment_methods set provider = 'pay-b', checkout_url = 'https://pay-b.test/{intent_id}', is_enabled = true where code = (select code from public.payment_methods where recurring and code <> $1 limit 1)", [RECURRING]);
const RECURRING_B = await d.value<string>("select code from public.payment_methods where provider = 'pay-b'");
const kinds = async () => (await d.rpc<any[]>(d.admin, 'admin_payment_alerts')).map((x) => x.kind);

test('событие без времени оплаты: срок идёт с сегодняшнего дня, а не с создания намерения', d.isolated(async () => {
  const u = await d.player();
  const i = await intent(u, CLUB.code, RECURRING);
  await d.q("update public.payment_intents set created_at = now() - interval '9 days' where id = $1", [i.intent_id]);
  assert.equal((await event(paidEvent(i, 't-1'))).ok, true);
  assert.equal(await d.value("select public.has_club_access($1, now() - interval '1 day')", [u]), false, 'право на приз задним числом не появляется');
  about(Number((await membership(u)).days_left), 30, 'осталось дней');
  await passDays(u, 36);
  assert.equal((await event(paidEvent(i, 't-2', { payment_id: 'p-2' }))).ok, true);
  about(Number((await membership(u)).days_left), 30, 'списание после перерыва открывает доступ с сегодняшнего дня');
}));

test('две подписки с карты: списание по каждой засчитывается, второе по одной — нет', d.isolated(async () => {
  const u = await d.player();
  const base = await intent(u, CLUB.code, RECURRING);
  await confirm(base.intent_id);
  await passDays(u, 20);
  await confirm((await intent(u, PRO.code, RECURRING)).intent_id);
  await passDays(u, 10);
  assert.deepEqual([(await confirm(base.intent_id)).ok, await payments(u)], [true, 3]);
  assert.equal((await confirm(base.intent_id)).duplicate, true);
  assert.equal(await payments(u), 3);
}));

test('закрытие прежней подписки не гасит нынешнюю: стаж и ранг остаются', d.isolated(async () => {
  const u = await d.player();
  const base = await intent(u, CLUB.code, RECURRING);
  await confirm(base.intent_id);
  await d.q('update public.memberships set streak_months = 8 where user_id = $1', [u]);
  await passDays(u, 20);
  const pro = await intent(u, PRO.code, RECURRING);
  await confirm(pro.intent_id);
  const cancel = (id: string, intent_id: string | null, provider = 'pay-a') => event({ type: 'subscription.canceled', id, provider, user_id: u, intent_id: intent_id ?? undefined, created_at: ago(-0.01) });
  assert.equal((await cancel('x-1', base.intent_id)).reason, 'OTHER_SUBSCRIPTION');
  assert.deepEqual([(await membership(u)).status, (await membership(u)).streak_months, (await membership(u)).auto_renew], ['active', 9, true]);
  // другой провайдер закрывает давно брошенную подписку
  assert.equal((await cancel('x-2', null, 'pay-b')).reason, 'OTHER_SUBSCRIPTION');
  assert.equal((await membership(u)).status, 'active');
  assert.equal((await cancel('x-3', pro.intent_id)).canceled, true, 'нынешняя закрывается по-прежнему');
  assert.equal((await membership(u)).status, 'canceled');
}));

test('карта давно не платит, подписку выдал админ: закрытие карты её не трогает', d.isolated(async () => {
  const u = await d.player();
  const i = await intent(u, CLUB.code, RECURRING_B);
  await confirm(i.intent_id);
  await passDays(u, 50);
  await d.rpc(d.admin, 'admin_grant_subscription', { p_user: u, p_plan_code: CLUB.code });
  await event({ type: 'subscription.canceled', id: 'g-1', provider: 'pay-b', user_id: u, intent_id: i.intent_id, created_at: ago(-0.01) });
  assert.deepEqual([(await membership(u)).status, await level(u), (await membership(u)).auto_renew], ['active', 'base', false]);
}));

test('оплачено вовремя, вебхук пришёл после ежечасной задачи: дни и стаж на месте', d.isolated(async () => {
  const u = await d.player();
  const i = await intent(u, CLUB.code, RECURRING);
  await confirm(i.intent_id);
  await d.q('update public.memberships set streak_months = 5 where user_id = $1', [u]);
  await passDays(u, 36);
  await d.q("update public.payment_intents set created_at = created_at - interval '36 days' where id = $1", [i.intent_id]);
  await d.rpc(SERVICE, 'expire_memberships');
  assert.deepEqual([(await membership(u)).status, (await d.rpc(u, 'get_my_club')).streak_months, (await d.rpc(u, 'get_my_club')).auto_renew], ['expired', 0, false]);
  assert.equal((await event(paidEvent(i, 'late', { paid_at: ago(7) }))).ok, true);     // оплатил на 29-й день, событие дошло на 36-й
  const m = await membership(u);
  assert.equal(m.streak_months, 6);
  about(Number(m.days_left), 60 - 36, 'второй месяц продолжает первый');
}));

test('перерыв дольше льготного срока начинает стаж заново', d.isolated(async () => {
  const u = await d.player();
  await buy(u, CLUB.code);
  await d.q('update public.memberships set streak_months = 5 where user_id = $1', [u]);
  await passDays(u, 40);
  await d.rpc(SERVICE, 'expire_memberships');
  await buy(u, CLUB.code);
  assert.equal((await membership(u)).streak_months, 1);
}));

test('оформил 31-го: списания 28 февраля и 31 марта не обрывают стаж', d.isolated(async () => {
  const u = await d.player();
  const start = "'2027-01-31 12:00+00'::timestamptz";
  await d.q(`select public._apply_subscription_payment($1, $2, 'pay-a', 'm-1', ${CLUB.price_cents}, 'USD', ${start}, ${start} + interval '1 month')`, [u, CLUB.code]);
  await d.q(`select public._apply_subscription_payment($1, $2, 'pay-a', 'm-2', ${CLUB.price_cents}, 'USD', '2027-02-28 12:05+00', '2027-03-28 12:05+00')`, [u, CLUB.code]);
  await d.q("update public.memberships set status = 'expired' where user_id = $1", [u]);        // задача прошла в последний час
  await d.q(`select public._apply_subscription_payment($1, $2, 'pay-a', 'm-3', ${CLUB.price_cents}, 'USD', '2027-03-31 13:00+00', '2027-04-30 13:00+00')`, [u, CLUB.code]);
  assert.equal((await membership(u)).streak_months, 3);
}));

test('возврат и спор по платежу попадают в сигналы админу, доступ решает он', d.isolated(async () => {
  const u = await d.player();
  const i = await intent(u, CLUB.code, RECURRING);
  await confirm(i.intent_id);
  for (const type of ['payment.refunded', 'payment.disputed']) assert.equal((await event({ type, id: type, provider: 'pay-a', intent_id: i.intent_id, amount_cents: CLUB.price_cents, currency: 'USD' })).ok, true);
  assert.deepEqual((await kinds()).sort(), ['payment_disputed', 'payment_refunded']);
  assert.equal(await level(u), 'base');
}));

test('один номер события на «не прошло» и «оплачено»: оплата не теряется', d.isolated(async () => {
  const u = await d.player();
  const i = await intent(u, CLUB.code, RECURRING);
  await event({ type: 'payment.failed', id: '555', provider: 'pay-a', intent_id: i.intent_id });
  const r = await event(paidEvent(i, '555', { provider: 'pay-a', payment_id: '555' }));
  assert.deepEqual([r.ok, r.duplicate, await level(u)], [true, false, 'base']);
  assert.equal((await event(paidEvent(i, '555', { provider: 'pay-a', payment_id: '555' }))).duplicate, true);
}));

test('цена тарифа выросла: прежняя подписка у провайдера продлевается по своей цене, новая — нет', d.isolated(async () => {
  const [u, fresh] = [await d.player(), await d.player()];
  const e = (user_id: string, id: string, amount_cents = CLUB.price_cents) => event({ type: 'payment.succeeded', id, provider: 'pay-d', user_id, plan: CLUB.code, amount_cents, currency: 'USD' });
  await e(u, 'q-1');
  await d.q('update public.subscription_plans set price_cents = price_cents + 500 where code = $1', [CLUB.code]);
  await passDays(u, 29);
  assert.equal((await e(u, 'q-2')).ok, true);
  assert.equal((await e(u, 'q-3', CLUB.price_cents - 1)).error, 'AMOUNT_MISMATCH');
  assert.equal((await e(fresh, 'q-4')).error, 'AMOUNT_MISMATCH');
}));

test('разовый месяц поверх карты не выключает её продление', d.isolated(async () => {
  const u = await d.player();
  const card = await intent(u, CLUB.code, RECURRING);
  await confirm(card.intent_id);
  await passDays(u, 10);
  await buy(u, CLUB.code, 'usdt_trc20');
  assert.equal((await membership(u)).auto_renew, true);
  await passDays(u, 20);
  assert.equal((await confirm(card.intent_id)).ok, true);
  assert.deepEqual(await kinds(), []);
}));

// ------------------------------------------------------------- закрытие автоплатежа у провайдера
const closeAt = (u: string, intent_id: string | null, id: string, days = -0.01, provider = 'pay-a') =>
  event({ type: 'subscription.canceled', id, provider, user_id: u, intent_id: intent_id ?? undefined, created_at: ago(days) });
/** Подписка с карты и стаж */
const seasoned = async (streak = 8) => {
  const u = await d.player();
  const base = await intent(u, CLUB.code, RECURRING);
  await confirm(base.intent_id);
  await d.q('update public.memberships set streak_months = $2 where user_id = $1', [u, streak]);
  return { u, base: base.intent_id as string };
};
const state = async (u: string) => { const m = await membership(u); return [m.status, m.streak_months, m.auto_renew]; };

test('два автоплатежа: закрыли один — второй платит дальше, стаж и продление остаются', d.isolated(async () => {
  // сменил тариф на Pro, прежняя подписка успела списать ещё месяц, и её закрыли: последний платёж — по ней
  const { u, base } = await seasoned();
  await passDays(u, 20);
  const pro = await intent(u, PRO.code, RECURRING);
  await confirm(pro.intent_id);
  await passDays(u, 10);
  await confirm(base);
  const before = await state(u);
  assert.equal((await closeAt(u, base, 't-1')).reason, 'OTHER_SUBSCRIPTION');
  assert.deepEqual(await state(u), before);
  // закрыли и вторую: подписок больше нет
  assert.equal((await closeAt(u, pro.intent_id, 't-2')).canceled, true);
  assert.deepEqual(await state(u), ['canceled', 0, false]);
}));

test('закрыли новую подписку, а прежняя продолжает списывать: игрок не теряет стаж', d.isolated(async () => {
  const { u, base } = await seasoned();
  await passDays(u, 20);
  const pro = await intent(u, PRO.code, RECURRING);
  await confirm(pro.intent_id);
  await passDays(u, 5);
  assert.equal((await closeAt(u, pro.intent_id, 'n-1')).reason, 'OTHER_SUBSCRIPTION');
  assert.deepEqual(await state(u), ['active', 9, true]);
  await passDays(u, 5);
  assert.equal((await confirm(base)).ok, true);
  assert.deepEqual(await state(u), ['active', 10, true]);
  assert.equal((await closeAt(u, base, 'n-2')).canceled, true, 'последняя закрывается по-настоящему');
}));

test('закрытую подписку провайдер списал снова: она опять считается живой', d.isolated(async () => {
  const { u, base } = await seasoned();
  await passDays(u, 10);
  const pro = await intent(u, PRO.code, RECURRING);
  await confirm(pro.intent_id);
  await closeAt(u, base, 'a-1');
  assert.ok(await d.value('select closed_at from public.payment_intents where id = $1', [base]));
  await passDays(u, 21);
  await d.q("update public.payment_intents set closed_at = closed_at - interval '21 days' where id = $1", [base]);
  await confirm(base);
  assert.equal(await d.value('select closed_at from public.payment_intents where id = $1', [base]), null);
}));

test('порядок событий — по времени оплаты, а не по приходу вебхука', d.isolated(async () => {
  const { u, base } = await seasoned();
  await passDays(u, 30);
  await d.q("update public.payment_intents set created_at = created_at - interval '30 days' where id = $1", [base]);
  const paid = (id: string, days: number) => event({ type: 'payment.succeeded', id, intent_id: base, provider: 'pay-a', amount_cents: CLUB.price_cents, currency: 'USD', paid_at: ago(days) });
  assert.equal((await paid('o-1', 0.05)).ok, true);
  assert.equal((await closeAt(u, base, 'o-2', 0.09)).reason, 'NEWER_PAYMENT', 'отменил до списания');
  assert.equal((await closeAt(u, base, 'o-3', 0.02)).canceled, true, 'списали, потом отменил; оба события пришли сейчас');
  // без намерения — то же самое
  const v = await d.player();
  const direct = (id: string, days: number) => event({ type: 'payment.succeeded', id, provider: 'pay-d', user_id: v, plan: CLUB.code, amount_cents: CLUB.price_cents, currency: 'USD', paid_at: ago(days) });
  await direct('o-4', 0.05);
  assert.equal((await closeAt(v, null, 'o-5', 0.09, 'pay-d')).reason, 'NEWER_PAYMENT');
  assert.equal((await closeAt(v, null, 'o-6', 0.02, 'pay-d')).canceled, true);
}));

test('игрок отключил автопродление — закрытие у провайдера стаж не сбрасывает', d.isolated(async () => {
  const { u, base } = await seasoned();
  await d.rpc(u, 'cancel_auto_renew');
  assert.equal((await closeAt(u, base, 'r-1')).reason, 'AUTO_RENEW_OFF');
  assert.deepEqual(await state(u), ['active', 8, false]);
}));

test('подписка без намерения: списание после отмены — сигнал админу, продление и новая покупка — нет', d.isolated(async () => {
  const u = await d.player();
  const direct = (id: string) => event({ type: 'payment.succeeded', id, provider: 'pay-d', user_id: u, plan: CLUB.code, amount_cents: CLUB.price_cents, currency: 'USD' });
  await direct('s-1');
  await passDays(u, 29);
  await direct('s-2');
  assert.deepEqual(await alerts(u), [], 'обычное продление');
  await d.rpc(u, 'cancel_auto_renew');
  await passDays(u, 30);
  await direct('s-3');
  assert.deepEqual([await alerts(u), (await membership(u)).auto_renew], [['charge_after_cancel'], false]);
  await direct('s-3');
  assert.equal((await alerts(u)).length, 1, 'повтор события второй сигнал не создаёт');
  await passDays(u, 120);
  await direct('s-4');
  assert.equal((await alerts(u)).length, 1, 'вернулся через несколько месяцев — это новая подписка');
}));

test('платёж без получателя уходит из сигналов, когда его засчитали', d.isolated(async () => {
  const u = await d.player();
  const e = { type: 'payment.succeeded', id: 'm-1', provider: 'pay-d', user_id: u, plan: 'no-such-plan', payment_id: 'm-pay', amount_cents: CLUB.price_cents, currency: 'USD' };
  const unmatched = async () => (await d.rpc<any[]>(d.admin, 'admin_payment_alerts')).filter((a) => a.ref === 'm-pay').map((a) => a.kind);
  assert.equal((await event(e)).unmatched, true);
  assert.deepEqual(await unmatched(), ['payment_unmatched']);
  assert.equal((await event({ ...e, plan: CLUB.code })).ok, true);
  assert.deepEqual(await unmatched(), []);
}));
