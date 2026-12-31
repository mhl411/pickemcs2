/*
 * Квартальный кубок: кто попадает в делёж и сходится ли касса.
 * Право на приз — подписка на момент окончания квартала, а не на момент, когда админ нажал «Рассчитать».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from './harness';

const d = await openDb();
const CLUB = await d.value<string>("select code from public.subscription_plans where level = 'base' and period_months = 1 order by sort limit 1");

/** Квартал закончился daysAgo дней назад */
async function endedDraw(daysAgo = 10, prize = 1_000_000) {
  await d.q('delete from public.quarter_draws');
  return d.value<string>(
    `insert into public.quarter_draws (title, starts_at, ends_at, prize_cents)
     values ('Q-тест', now() - make_interval(days => $1::int + 90), now() - make_interval(days => $1::int), $2) returning id`,
    [daysAgo, prize],
  );
}
/** Игрок прошёл турнир с нужным числом ошибок, расчёт — за daysAgo дней до сегодня */
async function result(players: { id: string; mistakes: number }[], daysAgo = 20) {
  const cup = await d.tournament({ format: 'single_elim', size: 4 });
  const stage = cup.stages[0];
  const truth = await d.bracketPicks(stage.id);
  const ms = await d.matches(stage.id);
  const final = ms.at(-1)!;
  const other = truth.find((x) => x.match_id === ms.find((m) => m.round === 1 && m.slot === 2)!.id)!.team_id;
  for (const p of players) {
    // одна ошибка — в финале назван второй финалист
    const picks = p.mistakes ? truth.map((x) => (x.match_id === final.id ? { ...x, team_id: other } : x)) : truth;
    await d.save(p.id, stage.id, picks);
  }
  await d.lock(stage.id);
  await d.playBracket(stage.id, truth);
  await d.settle(cup.id);
  await d.q('update public.entry_scores set settled_at = now() - make_interval(days => $2::int) where tournament_id = $1', [cup.id, daysAgo]);
  return cup;
}
/** Оплаченный период игрока: с from по to (в днях от сегодня, минус — прошлое) */
const paid = (user: string, from: number, to: number) =>
  d.q('update public.subscription_payments set period_start = now() + make_interval(days => $2::int), period_end = now() + make_interval(days => $3::int) where user_id = $1', [user, from, to]).then(() =>
    d.q("update public.memberships set current_period_start = now() + make_interval(days => $2::int), current_period_end = now() + make_interval(days => $3::int) where user_id = $1", [user, from, to]));

test('фонд делится по долям 2 : 1, касса сходится, второй расчёт ничего не меняет', d.isolated(async () => {
  const [zero, one] = [await d.player({ plan: 'club' }), await d.player({ plan: 'club' })];
  await result([{ id: zero, mistakes: 0 }, { id: one, mistakes: 1 }]);
  const mistakes = await d.q('select user_id, effective_mistakes from public.entry_scores where user_id = any ($1)', [[zero, one]]);
  assert.deepEqual(mistakes.sort((a, b) => a.effective_mistakes - b.effective_mistakes).map((x) => [x.user_id, x.effective_mistakes]), [[zero, 0], [one, 1]]);
  const draw = await endedDraw();
  const wallet = (u: string) => d.value<number>('select available_cents::int from public.wallets where user_id = $1', [u]);
  const before = [await wallet(zero), await wallet(one)]; // там уже призы за турнир
  const r = await d.rpc(d.admin, 'admin_settle_quarter_draw', { p_id: draw });
  assert.deepEqual([r.winners, r.paid_cents, r.rolled_cents], [2, 999_999, 1]);
  const again = await d.rpc(d.admin, 'admin_settle_quarter_draw', { p_id: draw });
  assert.equal(again.already_settled, true);
  assert.deepEqual([(await wallet(zero)) - before[0], (await wallet(one)) - before[1]], [666_666, 333_333]);
}));

test('подписка кончилась между концом квартала и расчётом — приз не пропадает', d.isolated(async () => {
  const u = await d.player({ plan: 'club' });
  await result([{ id: u, mistakes: 0 }]);
  const draw = await endedDraw(10);
  await paid(u, -35, -5); // на конец квартала (10 дней назад) подписка действовала
  await d.q('select public.expire_memberships()');
  assert.equal(await d.value('select status::text from public.memberships where user_id = $1', [u]), 'expired');
  const list = await d.rpc<any[]>(d.admin, 'admin_quarter_qualifiers', { p_id: draw });
  assert.deepEqual(list.map((x) => x.user_id), [u]);
}));

test('подписка куплена уже после конца квартала — права на приз нет', d.isolated(async () => {
  const u = await d.player({ plan: 'club' });
  await result([{ id: u, mistakes: 0 }], 40);
  const draw = await endedDraw(10);
  await paid(u, -65, -35); // на турнире была, к концу квартала закончилась
  await d.q('select public.expire_memberships()');
  await d.rpc(d.admin, 'admin_grant_subscription', { p_user: u, p_plan_code: CLUB });
  const list = await d.rpc<any[]>(d.admin, 'admin_quarter_qualifiers', { p_id: draw });
  assert.deepEqual(list, []);
}));

test('отменённая, но оплаченная до конца квартала подписка даёт право на приз; бан — нет', d.isolated(async () => {
  const [canceled, banned] = [await d.player({ plan: 'club' }), await d.player({ plan: 'club' })];
  await result([{ id: canceled, mistakes: 0 }, { id: banned, mistakes: 0 }]);
  const draw = await endedDraw(10);
  await d.rpc(canceled, 'cancel_my_subscription');
  await d.q('update public.profiles set is_banned = true where id = $1', [banned]);
  const list = await d.rpc<any[]>(d.admin, 'admin_quarter_qualifiers', { p_id: draw });
  assert.deepEqual(list.map((x) => x.user_id), [canceled]);
}));

test('нет претендентов — фонд целиком переходит в следующий квартал', d.isolated(async () => {
  const draw = await endedDraw(10);
  const r = await d.rpc(d.admin, 'admin_settle_quarter_draw', { p_id: draw });
  assert.deepEqual([r.winners, r.paid_cents, r.rolled_cents], [0, 0, 1_000_000]);
  assert.equal(await d.value('select carryover_in_cents::int from public.quarter_draws where id = $1', [r.rolled_to]), 1_000_000);
}));

test('следующий квартал создаётся всегда — и когда фонд разделился без остатка; название — по середине квартала', d.isolated(async () => {
  const u = await d.player({ plan: 'club' });
  await result([{ id: u, mistakes: 0 }]);
  await d.q('delete from public.quarter_draws');
  // граница квартала не в UTC: начинается в последний вечер прошлого
  const draw = await d.value<string>("insert into public.quarter_draws (title, starts_at, ends_at, prize_cents) values ('Q3 2026', '2026-06-30 21:00+00', now() - interval '1 day', 1000) returning id");
  const r = await d.rpc(d.admin, 'admin_settle_quarter_draw', { p_id: draw });
  assert.deepEqual([r.winners, r.rolled_cents, r.rolled_to], [1, 0, null]);
  const next = await d.one('select title, starts_at, status::text, carryover_in_cents::int as carry from public.quarter_draws where id = $1', [r.next_id]);
  assert.deepEqual([next.status, next.carry], ['scheduled', 0]);
  const mid = new Date(next.starts_at.getTime() + 45 * 86_400_000);
  assert.equal(next.title, `Q${Math.floor(mid.getUTCMonth() / 3) + 1} ${mid.getUTCFullYear()}`);
}));

test('границы кварталов вне UTC не сползают: каждый кончается перед первым днём месяца', d.isolated(async () => {
  await d.q('delete from public.quarter_draws');
  let id = await d.value<string>("insert into public.quarter_draws (title, starts_at, ends_at, prize_cents) values ('Q3', '2025-06-30 21:00+00', '2025-09-30 21:00+00', 1000) returning id");
  const ends: string[] = [];
  for (let i = 0; i < 2; i++) { id = (await d.rpc(d.admin, 'admin_settle_quarter_draw', { p_id: id })).next_id; ends.push(await d.value("select to_char(ends_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') from public.quarter_draws where id = $1", [id])); }
  assert.deepEqual(ends, ['2025-12-31 21:00', '2026-03-31 21:00']);
}));
