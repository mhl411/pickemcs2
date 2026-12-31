/*
 * Сезон, рейтинг, лиги, профиль и ники (миграция 0025): общие места и деньги, расчёт один раз,
 * своё место за пределами первой сотни, скрытые черновики, блокировка игрока.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from './harness';

type Any = Record<string, any>;
const d = await openDb();
const it = (name: string, fn: () => Promise<void>) => test(name, d.isolated(fn));
const admin = <T extends Any = Any>(sql: string, params: unknown[] = []) => d.as(d.admin, () => d.q<T>(sql, params));
const adminFails = (sql: string, params: unknown[] = []) => d.error(() => admin(sql, params));

/** Рассчитанный турнир с готовыми очками: [игрок, очки, верных слотов] */
async function scored(rows: [string, number, number][], season = d.season) {
  const cup = await d.tournament({ format: 'single_elim', size: 8 });
  for (const [user, points, correct] of rows) {
    const entry = await d.value('insert into public.pickem_entries (user_id, tournament_id) values ($1, $2) returning id', [user, cup.id]);
    await d.q(
      `insert into public.entry_scores (entry_id, user_id, tournament_id, season_id, raw_points, season_points, correct_slots, total_slots, mistakes, effective_mistakes, is_club, tier)
       values ($1, $2, $3, $4, $5, $5, $6, 7, 7 - $6::int, 7 - $6::int, true, 'contender')`,
      [entry, user, cup.id, season, points, correct],
    );
  }
  await d.q("update public.tournaments set settled_at = now(), status = 'finished' where id = $1", [cup.id]);
  return cup;
}
async function finish(fund: number, table: number[]) {
  await d.q('update public.tournaments set season_id = null where settled_at is null');      // турниры из seed.sql ещё не сыграны
  await d.q("update public.seasons set status = 'finished', prize_fund_cents = $2, rollover_cents = 0, payout_table = $3 where id = $1", [d.season, fund, table]);
}
const prize = (user: string) => d.value<number>("select coalesce(sum(amount_cents), 0)::int from public.ledger where user_id = $1 and kind = 'prize_season'", [user]);

it('равные игроки делят место и деньги поровну', async () => {
  const [a, b, c, e] = [await d.player({ plan: 'club' }), await d.player({ plan: 'club' }), await d.player({ plan: 'club' }), await d.player({ plan: 'club' })];
  await scored([[a, 100, 5], [b, 90, 5], [c, 90, 5], [e, 90, 4]]);
  await finish(10_000, [50, 30, 10, 5]);
  const board = await d.rows(null, 'season_leaderboard', { p_season_id: d.season });
  assert.deepEqual(board.map((r) => Number(r.rank)), [1, 2, 2, 4]);
  const run = await d.rpc<Any>(d.admin, 'settle_season', { p_season_id: d.season });
  assert.deepEqual([await prize(a), await prize(b), await prize(c), await prize(e)], [5000, 2000, 2000, 500]);
  assert.deepEqual([run.paid_cents, run.unpaid_cents, run.winners], [9500, 500, 4]);
});

it('общее место на границе призов: делят только оплачиваемые места', async () => {
  const users = [];
  for (let i = 0; i < 4; i++) users.push(await d.player({ plan: 'club' }));
  await scored([[users[0], 100, 5], [users[1], 50, 3], [users[2], 50, 3], [users[3], 50, 3]]);
  await finish(9_000, [60, 40]);
  await d.rpc(d.admin, 'settle_season', { p_season_id: d.season });
  assert.deepEqual(await Promise.all(users.map(prize)), [5400, 1200, 1200, 1200]);
});

it('сезон рассчитывается один раз, даже если статус вернули', async () => {
  const a = await d.player({ plan: 'club' });
  await scored([[a, 10, 2]]);
  await finish(1_000, [100]);
  await d.rpc(d.admin, 'settle_season', { p_season_id: d.season });
  await d.q("update public.seasons set status = 'finished' where id = $1", [d.season]);
  assert.equal((await d.rpc<Any>(d.admin, 'settle_season', { p_season_id: d.season })).already_settled, true);
  assert.equal(await prize(a), 1000);
});

it('заблокированный игрок не занимает место и не получает приз', async () => {
  const [a, b] = [await d.player({ plan: 'club' }), await d.player({ plan: 'club' })];
  await scored([[a, 100, 5], [b, 50, 3]]);
  await finish(1_000, [70, 30]);
  await d.rpc(d.admin, 'admin_set_ban', { p_user: a, p_banned: true, p_reason: 'мультиаккаунт' });
  await d.rpc(d.admin, 'settle_season', { p_season_id: d.season });
  assert.deepEqual([await prize(a), await prize(b)], [0, 700]);
});

it('своё место видно и за пределами таблицы', async () => {
  const users: string[] = [];
  for (let i = 0; i < 12; i++) users.push(await d.player({ plan: i % 2 ? 'club' : 'pro' }));
  await scored(users.map((u, i) => [u, 1000 - i, 5]));
  const last = users.at(-1)!;
  assert.equal((await d.rows(null, 'season_leaderboard', { p_season_id: d.season, p_limit: 5 })).length, 5);
  const me = await d.rpc<Any>(last, 'season_place', { p_season_id: d.season });
  assert.deepEqual([me.rank, me.players, me.tied], [12, 12, 1]);
  assert.equal((await d.rpc<Any>(last, 'get_my_account')).season.rank, 12);
  const outsider = await d.rpc<Any>(await d.player(), 'season_place', { p_season_id: d.season });
  assert.deepEqual([outsider.rank, outsider.players], [null, 12]);
  const pro = await d.rpc<Any>(users[10], 'season_leaderboard_pro', { p_season_id: d.season, p_limit: 2 });
  assert.deepEqual([pro.rows.length, pro.me.rank, pro.preview], [2, 6, false], 'место среди Pro');
  assert.equal((await d.rpc<Any>(last, 'season_leaderboard_pro', { p_season_id: d.season })).rows.length, 3, 'остальным — первые трое');
});

it('черновик сезона игрокам не виден', async () => {
  const a = await d.player({ plan: 'club' });
  await scored([[a, 100, 5]]);
  await d.q("update public.seasons set status = 'draft' where id = $1", [d.season]);
  assert.equal((await d.rows(a, 'season_leaderboard', { p_season_id: d.season })).length, 0);
  assert.equal(await d.rpc(a, 'season_place', { p_season_id: d.season }), null);
  assert.equal((await d.rows(d.admin, 'season_leaderboard', { p_season_id: d.season })).length, 1);
});

it('активный сезон один', async () => {
  const add = "insert into public.seasons (name, starts_at, ends_at, status) values ('Второй', now(), now() + interval '90 days', $1) returning id";
  assert.match(await adminFails(add, ['active']), /SEASON_ALREADY_ACTIVE/);
  const [s] = await admin(add, ['draft']);
  assert.match(await adminFails("update public.seasons set status = 'active' where id = $1", [s.id]), /SEASON_ALREADY_ACTIVE/);
  await admin("update public.seasons set status = 'finished' where id = $1", [d.season]);
  await admin("update public.seasons set status = 'active' where id = $1", [s.id]);
  assert.match(await adminFails("update public.seasons set stage_multipliers = '{1,-2,3}' where id = $1", [s.id]), /seasons_stage_multipliers_range/);
});

// ------------------------------------------------------------------ лиги
it('лига: заблокированный не войдёт, участник войдёт и в полную', async () => {
  const owner = await d.player({ plan: 'club' });
  const { invite_code: code, id } = await d.rpc<Any>(owner, 'create_league', { p_name: 'Друзья', p_private: true, p_scoring: 'points' });
  assert.match(await d.fails(await d.player({ banned: true }), 'join_league', { p_code: code }), /ACCOUNT_BANNED/);
  const members: string[] = [];
  for (let i = 0; i < 199; i++) members.push(await d.player());
  await d.q('insert into public.league_members (league_id, user_id) select $1, unnest($2::uuid[])', [id, members]);
  assert.match(await d.fails(await d.player(), 'join_league', { p_code: code }), /LEAGUE_FULL/);
  assert.equal((await d.rpc<Any>(members[0], 'join_league', { p_code: code })).id, id);
  await d.q('update public.profiles set is_banned = true where id = $1', [members[1]]);
  const table = await d.rpc<Any>(owner, 'league_standings', { p_id: id });
  assert.equal(table.rows.length, 199);
  assert.ok(!table.rows.some((r: Any) => r.user_id === members[1]));
  assert.equal((await d.rpc<Any[]>(owner, 'my_leagues'))[0].members, 199);
});

// ------------------------------------------------------------------ ник и блокировка
it('ник: занятый в другом регистре, служебный и слишком частая смена отклоняются', async () => {
  await d.player({ name: 'Vasya' });
  const p = await d.player();
  const set = (n: string) => d.fails(p, 'set_username', { p_username: n });
  assert.match(await set('vasya'), /USERNAME_TAKEN/);
  for (const n of ['Admin_1', 'EZ-Pick', 'sup.port', 'player_abc']) assert.match(await set(n), /USERNAME_RESERVED/, n);
  for (const n of ['ab', 'имя', 'a b c', 'x'.repeat(25), '<b>x</b>']) assert.match(await set(n), /USERNAME_INVALID/, n);
  assert.equal((await d.rpc<Any>(p, 'set_username', { p_username: ' Petya.77 ' })).username, 'Petya.77');
  assert.match(await set('Petya.78'), /USERNAME_TOO_SOON/);
  assert.equal((await d.rpc<Any>(p, 'set_username', { p_username: 'Petya.77' })).ok, true, 'тот же ник — не ошибка');
  assert.match(await d.fails(null, 'set_username', { p_username: 'Guest1' }), /permission denied|AUTH_REQUIRED/);
});

it('администратора и несуществующего игрока не заблокировать', async () => {
  assert.match(await d.fails(d.admin, 'admin_set_ban', { p_user: d.admin, p_banned: true }), /ADMIN_CANNOT_BE_BANNED/);
  assert.match(await d.fails(d.admin, 'admin_set_ban', { p_user: '00000000-0000-4000-8000-0000000fffff', p_banned: true }), /USER_NOT_FOUND/);
});

// ------------------------------------------------------------------ профиль и аналитика
it('в профиле — тариф игрока, а не первый в списке', async () => {
  const p = await d.player({ plan: 'pro' });
  assert.equal((await d.rpc<Any>(p, 'get_my_account')).plan.code, await d.value("select code from public.subscription_plans where level = 'pro' and period_months = 1 limit 1"));
});

it('история VIP-турнира: сумма этапов и бонуса равна очкам турнира', async () => {
  const cup = await d.tournament({ format: 'single_elim', size: 4, vip: true });
  const [stage] = cup.stages;
  const q = await d.value("insert into public.bonus_questions (tournament_id, ord, prompt, points, lock_at) values ($1, 1, 'Кто MVP?', 5, now() + interval '1 day') returning id", [cup.id]);
  const o = await d.value("insert into public.bonus_options (question_id, label, ord) values ($1, 'A', 1) returning id", [q]);
  const p = await d.player({ plan: 'pro', months: 30 });
  await d.save(p, stage.id, await d.bracketPicks(stage.id));
  await d.rpc(p, 'submit_bonus_answers', { p_tournament_id: cup.id, p_answers: JSON.stringify([{ question_id: q, option_id: o }]) });
  await d.lock(stage.id);
  await d.playBracket(stage.id, await d.bracketPicks(stage.id));
  await d.q('update public.bonus_questions set correct_option_id = $2 where id = $1', [q, o]);
  await d.settle(cup.id);
  const [h] = await d.rpc<Any[]>(p, 'get_my_pickem_history');
  const sum = h.stages.reduce((n: number, s: Any) => n + Number(s.points), 0) + Number(h.bonus.points);
  assert.equal(sum, Number(h.raw_points));
  assert.equal(h.stages[0].phase, 'finished');
});

it('пока приём открыт, проценты по одному-двум прогнозам не показываются', async () => {
  const cup = await d.tournament();
  const [stage] = cup.stages;
  const pro = await d.player({ plan: 'pro' });
  const seen = () => d.rpc<Any>(pro, 'stage_pick_distribution', { p_stage: stage.id });
  for (let i = 0; i < 4; i++) await d.save(await d.player(), stage.id, d.swissPicks(stage, cup.field));
  assert.deepEqual((await seen()).teams, {});
  await d.save(await d.player(), stage.id, d.swissPicks(stage, cup.field));
  const open = (await seen()).teams[cup.field[0]];
  assert.equal(open.community['3-0'], 100);
  assert.deepEqual(open.top, {}, 'по лучшим игрокам данных ещё мало; страница, открытая до обновления сайта, читает top без проверки');
});

it('комментарий к выплате: null оставляет, пустой стирает, отказ — только с причиной', async () => {
  const p = await d.player({ plan: 'club' });
  await d.rpc(p, 'add_payout_account', { p_method: 'usdt_trc20', p_details: 'TQrY8tryqsYVCYS3MFbtffiPp2ccyn4STm' });
  const w = await d.value('insert into public.withdrawals (user_id, payout_account_id, amount_cents, client_request_id) select user_id, id, 2000, gen_random_uuid() from public.payout_accounts where user_id = $1 returning id', [p]);
  await d.q('insert into public.wallets (user_id, available_cents, held_cents) values ($1, 0, 2000) on conflict (user_id) do update set held_cents = 2000', [p]);
  const set = (p_status: string, p_note: string | null) => d.rpc(d.admin, 'admin_set_withdrawal_status', { p_id: w, p_status, p_note });
  const note = () => d.value('select admin_note from public.withdrawals where id = $1', [w]);
  assert.match(await d.fails(d.admin, 'admin_set_withdrawal_status', { p_id: w, p_status: 'rejected', p_note: ' ' }), /REASON_REQUIRED/);
  await set('processing', 'проверяю');
  await set('failed', null);
  assert.equal(await note(), 'проверяю');
  await set('processing', '');
  assert.equal(await note(), null);
});

// ------------------------------------------------------------------ крайние случаи
it('сезон не закрыть, пока турнир с прогнозами спрятан черновиком; пустой черновик не мешает', async () => {
  const cup = await d.tournament({ format: 'single_elim', size: 4 });
  await d.save(await d.player(), cup.stages[0].id, await d.bracketPicks(cup.stages[0].id));
  const empty = await d.tournament({ open: false });
  await d.q("update public.tournaments set status = 'draft' where id = any ($1)", [[cup.id, empty.id]]);
  await d.q('update public.tournaments set season_id = null where settled_at is null and id <> all ($1)', [[cup.id, empty.id]]);
  await d.q("update public.seasons set status = 'finished' where id = $1", [d.season]);
  assert.match(await d.fails(d.admin, 'settle_season', { p_season_id: d.season }), /TOURNAMENTS_NOT_SETTLED/);
  await d.q('update public.tournaments set season_id = null where id = $1', [cup.id]);
  assert.equal((await d.rpc<Any>(d.admin, 'settle_season', { p_season_id: d.season })).ok ?? true, true);
});

it('лига: при равных очках выше тот, кто угадал больше, — как в сезоне', async () => {
  const [a, b] = [await d.player({ plan: 'club' }), await d.player({ plan: 'club' })];
  await scored([[a, 12, 3], [b, 12, 4]]);
  const league = await d.value("insert into public.leagues (name, owner_id, scoring) values ('Своя', $1, 'points') returning id", [a]);
  for (const u of [a, b]) await d.q('insert into public.league_members (league_id, user_id) values ($1, $2) on conflict do nothing', [league, u]);
  const table = await d.rpc<Any>(a, 'league_standings', { p_id: league });
  assert.deepEqual(table.rows.map((r: Any) => [r.rank, r.user_id]), [[1, b], [2, a]]);
});

it('дробные множители в VIP-турнире: живой счёт и расчёт совпадают до сотых', async () => {
  await d.q("update public.seasons set stage_multipliers = '{1.333,1.255,1.335}', vip_multiplier = 1.5 where id = $1", [d.season]);
  const cup = await d.tournament({ vip: true, size: 4 });
  const [stage, po] = cup.stages;
  const users = [];
  for (let i = 0; i < 6; i++) users.push(await d.player({ plan: 'club', months: 12 }));
  for (const [i, u] of users.entries()) await d.save(u, stage.id, d.swissPicks(stage, [...cup.field.slice(i % 4), ...cup.field.slice(0, i % 4)]));
  await d.lock(stage.id);
  await d.swissResults(stage, cup.field, d.swissPicks(stage, cup.field));
  await d.rpc(d.admin, 'advance_tournament_stage', { p_stage_id: stage.id, p_next_lock_at: new Date(Date.now() + 86_400_000).toISOString() });
  for (const [i, u] of users.entries()) await d.save(u, po.id, await d.bracketPicks(po.id, (m) => (i + m.slot) % 2));
  await d.lock(po.id);
  await d.playBracket(po.id, await d.bracketPicks(po.id));
  const board = async () => (await d.rpc<Any>(null, 'get_live_score', { p_tournament_id: cup.id })).rows.map((r: Any) => [r.user_id, Number(r.points)]).sort();
  const before = await board();
  await d.settle(cup.id);
  const after = (await d.q('select user_id, raw_points from public.entry_scores where tournament_id = $1', [cup.id])).map((x) => [x.user_id, Number(x.raw_points)]).sort();
  assert.ok(before.some((r: Any) => r[1] % 1 !== 0), 'есть дробные очки');
  assert.deepEqual(before, after);
});

it('сезон рассчитан: блокировка победителя не сдвигает места и деньги остальных', async () => {
  const users: string[] = [];
  for (let i = 0; i < 4; i++) users.push(await d.player({ plan: 'club' }));
  await scored(users.map((u, i) => [u, 100 - i * 10, 5]));
  await finish(10_000, [50, 30, 10]);
  const board = async () => (await d.rows(null, 'season_leaderboard', { p_season_id: d.season })).map((r) => [r.user_id, Number(r.rank), r.paid_cents == null ? null : Number(r.paid_cents)]);
  const place = async (u: string) => { const p = await d.rpc<Any>(u, 'season_place', { p_season_id: d.season }); return [p.rank, p.paid_cents]; };
  assert.deepEqual((await board()).map((x) => x[2]), [null, null, null, null], 'до расчёта начислений нет');
  assert.deepEqual(await place(users[1]), [2, null]);
  await d.rpc(d.admin, 'settle_season', { p_season_id: d.season });
  await d.rpc(d.admin, 'admin_set_ban', { p_user: users[0], p_banned: true, p_reason: 'мультиаккаунт' });
  assert.deepEqual(await board(), [[users[1], 2, 3000], [users[2], 3, 1000], [users[3], 4, 0]]);
  assert.deepEqual(await place(users[1]), [2, 3000]);
  assert.deepEqual(await place(users[3]), [4, 0]);
  const pro = await d.rpc<Any>(users[1], 'season_leaderboard_pro', { p_season_id: d.season });
  assert.ok(!pro.rows.some((r: Any) => r.user_id === users[0]));
});

it('профиль показывает тариф, который действует сейчас, а не последний купленный', async () => {
  const titles = Object.fromEntries((await d.q("select level, (array_agg(code order by sort))[1] as code from public.subscription_plans where is_active group by level")).map((r) => [r.level, r.code]));
  const plan = async (u: string) => (await d.rpc<Any>(u, 'get_my_account')).plan.code;
  const pro = await d.player({ plan: 'pro' });
  await d.rpc(d.admin, 'admin_grant_subscription', { p_user: pro, p_plan_code: titles.base });      // следующий период — обычный
  assert.deepEqual([await d.value('select public.plan_level($1)', [pro]), await plan(pro)], ['pro', titles.pro]);
  const base = await d.player({ plan: 'club' });
  await d.rpc(d.admin, 'admin_grant_subscription', { p_user: base, p_plan_code: titles.pro });
  await d.q("update public.memberships set pro_until = now() - interval '10 days' where user_id = $1", [base]);      // Pro-часть кончилась раньше
  assert.deepEqual([await d.value('select public.plan_level($1)', [base]), await plan(base)], ['base', titles.base]);
  assert.equal(typeof (await plan(await d.player())), 'string', 'без подписки — тариф, который можно купить');
});
