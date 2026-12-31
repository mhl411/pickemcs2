// Подписка, оплата, вывод и Кубок: чистые правила показа. Деньги считает сервер, здесь только то, что обещает экран.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setLangSilently } from '../../src/i18n';
import { addMonths, currentPlan, graceUntil, isBlocked, isMember, memberLine, memberRenewalNote, memberState, parseAmount, paymentEffect, pickPlan, renewalNote } from '../../src/lib/billing';
import { quarterOf, quarterRowShare, quarterShare, sharesText } from '../../src/lib/quarter';
import type { Plan } from '../../src/lib/types';

setLangSilently('ru');

const NOW = Date.parse('2026-12-31T12:00:00Z');
const day = (n: number) => new Date(NOW + n * 86_400_000).toISOString();
const plan = (code: string, level: 'base' | 'pro', extra: Partial<Plan> = {}): Plan =>
  ({ id: 'id-' + code, code, title: code, level, price_cents: 1999, currency: 'USD', period_months: 1, auto_renew: true, is_active: true, sort: 0, ...extra }) as Plan;
const base = plan('club-monthly', 'base');
const pro = plan('club-pro', 'pro');
type C = NonNullable<Parameters<typeof isBlocked>[0]>;
const club = (c: Partial<C>): C => ({ status: 'active', club_active: true, period_end: day(10), streak_months: 3, level: 'base', is_banned: false, ...c }) as C;

test('сумма вывода: пробелы, запятая, знак доллара и оба порядка разделителей', () => {
  const ok: [string, number][] = [['25', 2500], ['25,5', 2550], ['25,', 2500], ['25.05', 2505], ['1 500', 150000], ['1\u00a0500,25', 150025], ['265,84 $', 26584], ['$50', 5000], ['1.234,56', 123456], ['1,234.56', 123456], ['1,234,567', 123456700], ['0', 0]];
  for (const [s, cents] of ok) assert.deepEqual(parseAmount(s), { cents, error: null }, s);
});

test('сумма вывода: «10,000» не угадывается, мусор отклоняется, пустое поле молчит', () => {
  for (const s of ['10,000', '10.000', '1,234']) {
    const r = parseAmount(s);
    assert.equal(r.cents, null, s);
    assert.match(r.error ?? '', /тысяч/, s);
  }
  for (const s of ['abc', '-5', '1e3', '12,345,6', '25,505', '1..2', '99999999999999999999']) {
    const r = parseAmount(s);
    assert.equal(r.cents, null, s);
    assert.ok(r.error, s);
  }
  assert.deepEqual(parseAmount('  '), { cents: null, error: null });
});

test('месяцы прибавляются как в Postgres: до конца короткого месяца', () => {
  const at = (s: string, n: number) => new Date(addMonths(Date.parse(s), n)).toISOString();
  assert.equal(at('2026-01-31T10:00:00Z', 1), '2026-02-28T10:00:00.000Z');
  assert.equal(at('2028-01-31T10:00:00Z', 1), '2028-02-29T10:00:00.000Z');
  assert.equal(at('2026-12-15T10:00:00Z', 1), '2027-01-15T10:00:00.000Z');
  assert.equal(at('2026-11-30T10:00:00Z', 3), '2027-02-28T10:00:00.000Z');
});

test('первая оплата и продление: когда начнётся период и что со стажем', () => {
  const first = paymentEffect(base, null, NOW)!;
  assert.deepEqual([first.streak, first.after, first.until, first.proUntil], ['starts', null, '2027-01-31T12:00:00.000Z', null]);
  const renew = paymentEffect(base, club({}), NOW)!;
  assert.equal(renew.streak, 'continues');
  assert.equal(renew.after, day(10));
  assert.equal(renew.until, new Date(addMonths(NOW + 10 * 86_400_000, 1)).toISOString());
});

test('Pro поверх Base действует с сегодняшнего дня, но не на весь срок подписки', () => {
  const e = paymentEffect(pro, club({}), NOW)!;
  assert.ok(e.proUntil && e.proUntil < e.until);
  // Pro уже оплачен до конца периода — продление прибавляет целый месяц и заканчивается вместе с подпиской
  assert.equal(paymentEffect(pro, club({ level: 'pro', pro_until: day(10) }), NOW)!.proUntil, null);
});

test('отменённая подписка: новый период после оплаченного, стаж сначала', () => {
  const e = paymentEffect(base, club({ status: 'canceled', streak_months: 0 }), NOW)!;
  assert.equal(e.streak, 'restarts');
  assert.equal(e.after, day(10));
});

test('база без миграции 0024: дату не обещаем там, где правила другие', () => {
  const old = club({ level: undefined, is_banned: undefined });
  assert.equal(paymentEffect(pro, old, NOW), null);
  assert.equal(paymentEffect(base, { ...old, status: 'canceled' }, NOW), null);
  assert.equal(paymentEffect(base, old, NOW)!.streak, 'continues');
});

test('льготный срок, конец подписки и блокировка различаются', () => {
  const grace = club({ period_end: day(-1), grace_until: day(2) });
  assert.equal(isMember(grace), true);
  assert.equal(graceUntil(grace, 3, NOW), day(2));
  assert.equal(graceUntil(club({ period_end: day(-1), grace_until: undefined }), 3, NOW), day(2));
  assert.equal(graceUntil(club({}), 3, NOW), null);
  assert.equal(paymentEffect(base, grace, NOW)!.after, null);
  // старая база оставляет «active» и после конца
  assert.equal(isMember(club({ club_active: false, period_end: day(-20) })), false);
  assert.equal(isBlocked(club({ is_banned: true, club_active: false }), NOW), true);
  assert.equal(isBlocked(club({ is_banned: undefined, club_active: false }), NOW), true);
  assert.equal(isBlocked(club({ is_banned: undefined, club_active: false, period_end: day(-20) }), NOW), false);
  assert.equal(isBlocked(null, NOW), false);
});

test('тариф: у Pro-игрока — Pro, неизвестный код назван неизвестным', () => {
  const plans = [base, pro];
  const mine = currentPlan(plans, club({ level: 'pro' }), null);
  assert.equal(mine, pro);
  assert.equal(currentPlan(plans, club({ level: undefined }), { plan: 'pro' }), pro);
  assert.equal(currentPlan(plans, club({ club_active: false }), null), undefined);
  assert.deepEqual(pickPlan(plans, null, mine), { plan: pro, unknown: false });
  assert.deepEqual(pickPlan(plans, 'club-yearly'), { plan: base, unknown: true });
  // коды переименованы в админке: ссылки сайта всё равно ведут на нужный уровень
  assert.deepEqual(pickPlan([plan('b2', 'base'), plan('p2', 'pro')], 'club-pro').plan?.code, 'p2');
});

test('подпись о продлении не обещает автосписаний, которых не будет', () => {
  assert.match(renewalNote(base), /автоматически/);
  assert.match(renewalNote(base, [{ recurring: false }]), /Разовая оплата/);
  assert.match(renewalNote(base, [{ recurring: true }, { recurring: false }]), /зависит от способа/);
  assert.match(renewalNote({ auto_renew: false }, [{ recurring: true }]), /Разовая оплата/);
  assert.match(memberRenewalNote(false, day(10)), /Само не продлится/);
});

test('Кубок: сумма долей никогда не больше фонда', () => {
  const POOL = 1_000_000;
  for (const [n0, n1] of [[0, 0], [1, 0], [0, 1], [3, 5], [7, 11]]) {
    const total = n0 * 2 + n1;
    const zero = quarterRowShare(POOL, 2, n0, total);
    const one = quarterRowShare(POOL, 1, n1, total);
    assert.ok(zero <= POOL && one <= POOL, `${n0}/${n1}`);
    if (n0 + n1) assert.ok(zero * n0 + one * n1 <= POOL, `${n0}/${n1}`);
  }
  assert.equal(quarterShare(POOL, 2, 0), 0);
  assert.deepEqual([1, 2, 5, 21].map(sharesText), ['1 доля', '2 доли', '5 долей', '21 доля']);
});

test('квартал считается по UTC, а не по часам устройства', () => {
  assert.deepEqual(quarterOf(new Date('2026-12-31T23:30:00Z')), { title: 'Q4 2026', starts_at: '2026-10-01T00:00:00.000Z', ends_at: '2027-01-01T00:00:00.000Z' });
  assert.equal(quarterOf(new Date('2027-01-01T00:00:00Z')).title, 'Q1 2027');
});

test('состояние подписки: одно правило для клуба, профиля и «Моей подписки»', () => {
  const at = (c: C | null, grace?: string | null) => memberState(c, { grace_until: grace }, 3, NOW);
  assert.deepEqual(at(null), { kind: 'none', until: null });
  assert.deepEqual(at(club({})), { kind: 'active', until: day(10) });
  assert.deepEqual(at(club({ period_end: day(-1), grace_until: day(2) })), { kind: 'grace', until: day(2) });
  assert.deepEqual(at(club({ status: 'canceled' })), { kind: 'canceled', until: day(10) });
  // отменил в льготные дни: get_my_club дату не называет, её даёт get_my_subscription, на старой базе — расчёт
  assert.deepEqual(at(club({ status: 'canceled', period_end: day(-1), grace_until: null }), day(2)), { kind: 'canceled', until: day(2) });
  assert.deepEqual(at(club({ status: 'canceled', period_end: day(-1), grace_until: undefined, is_banned: undefined })), { kind: 'canceled', until: day(2) });
  // льготных дней не 3: дату называет сервер (в данных профиля — только get_my_subscription), на старой базе — расчёт по настройке
  const late = club({ period_end: day(-5), grace_until: undefined });
  assert.deepEqual(at(late, day(2)), { kind: 'grace', until: day(2) });
  assert.deepEqual(memberState(late, null, 7, NOW), { kind: 'grace', until: day(2) });
  // льготные дни увеличили, когда плановая задача уже закрыла подписку: игрок её не отменял, и сервер продолжит стаж
  const closed = club({ status: 'expired', period_end: day(-5), grace_until: null });
  assert.deepEqual(at(closed, day(2)), { kind: 'grace', until: day(2) });
  assert.equal(paymentEffect(base, closed, NOW)!.streak, 'continues');
  // а отменённую так же закрытую выдаёт обнулённый стаж
  const left = { ...closed, streak_months: 0 };
  assert.deepEqual(at(left, day(2)), { kind: 'canceled', until: day(2) });
  assert.equal(paymentEffect(base, left, NOW)!.streak, 'restarts');
  // срок вышел совсем: статус в базе ещё «active» или «canceled», доступа нет
  for (const status of ['active', 'canceled', 'expired'] as const) assert.deepEqual(at(club({ status, club_active: false, period_end: day(-20) })), { kind: 'none', until: null });
  assert.deepEqual(at(club({ is_banned: true, club_active: false })), { kind: 'blocked', until: null });
  assert.equal(memberLine(at(club({ is_banned: true, club_active: false })), true), 'аккаунт заблокирован');
  assert.match(memberLine(at(club({})), true), /^следующий период с 10 янв/);
  assert.match(memberLine(at(club({})), false), /^активна до 10 янв/);
});
