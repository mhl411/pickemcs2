/**
 * Демо-режим по тем же правилам, что и база (миграции 0023–0025): турнир каждого формата от создания до расчёта,
 * запреты, посев, суммы до цента, подписка, Кубок. Запуск: node --import tsx --test tests/unit/demo.test.ts
 */
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import type { Api } from '../../src/lib/api';
import type { BonusAnswer, PlayoffMatch, ResultBucket, Stage, SwissBucket, Tournament, TournamentBundle, TournamentFormat } from '../../src/lib/types';

const KEY = 'pickem-demo-db';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const store = new Map<string, string>();
/** Часы теста: вместо ожидания дедлайна время переводится вперёд */
let shift = 0;
const realNow = Date.now;
Date.now = () => realNow() + shift;
Object.assign(globalThis, {
  localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) },
  window: { addEventListener() {}, removeEventListener() {} },
  setTimeout: (fn: () => void) => setImmediate(fn),
});

const { createDemoApi } = await import('../../src/lib/api.demo');
const { bracketOrder, createStructure, simulateSwiss, stageAdvanced } = await import('../../src/lib/demo-world');
const { liveScore } = await import('../../src/features/pickem/live');
const { errorText } = await import('../../src/lib/errors');

let api: Api;
let slugs = 0;
beforeEach(() => {
  store.clear();
  shift = 0;
  api = createDemoApi();
});
const at = (ms: number) => new Date(Date.now() + ms).toISOString();
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const raw = (): any => JSON.parse(store.get(KEY)!);
/** Поправить сохранённую базу и открыть её заново — как после перезагрузки страницы */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const patch = (fn: (db: any) => void) => {
  const db = raw();
  fn(db);
  store.set(KEY, JSON.stringify(db));
  api = createDemoApi();
};
const fails = (p: Promise<unknown>, message: string | RegExp) => assert.rejects(p, { message: typeof message === 'string' ? new RegExp(`(^|\\W)${message}(\\W|$)`) : message });
const bundle = async (slug: string) => (await api.getBundle(slug))!;
const teamIds = async (n: number) => {
  const order = raw().teams.map((t: { id: string }) => t.id) as string[];
  return order.slice(0, n);
};

async function create(format: TournamentFormat, playoff_size: 4 | 8 | 16, extra: Partial<Tournament> = {}) {
  const t = await api.admin.saveTournament({ format, playoff_size, name: `Тест ${format}`, slug: `test-${++slugs}`, status: 'upcoming', starts_at: at(HOUR), ends_at: at(9 * DAY), ...extra });
  return bundle(t.slug);
}

/** Сетка, где в каждой паре проходит первая команда */
function bracket(matches: PlayoffMatch[], pickSecond: number[] = []) {
  const won = new Map<string, string>();
  return [...matches].sort((a, b) => a.round - b.round || a.slot - b.slot).map((m, i) => {
    const pair = m.round === 1 ? [m.team_a!, m.team_b!] : [2 * m.slot - 1, 2 * m.slot].map((s) => won.get(`${m.round - 1}:${s}`)!);
    const team_id = pair[pickSecond.includes(i) ? 1 : 0];
    won.set(`${m.round}:${m.slot}`, team_id);
    return { match_id: m.id, team_id };
  });
}

/** Исход этапа с корзинами, известный заранее: по нему ставится точный прогноз, а потом вносятся итоги */
function outcome(st: Stage, ids: string[]) {
  if (st.variant === 'swiss' && ids.length > 8) return simulateSwiss(st.id, ids, (id) => ids.indexOf(id), 7);
  const bucket = (i: number): ResultBucket => (i < st.slots_30 ? '3-0' : i < st.slots_30 + st.slots_adv ? 'advance' : i >= ids.length - st.slots_03 ? '0-3' : 'eliminated');
  return { matches: [], results: ids.map((team_id, i) => ({ stage_id: st.id, team_id, bucket: bucket(i) })) };
}

/** Провести турнир от состава до последнего матча; прогноз игрока точный. between — что проверить перед закрытием этапа */
async function playThrough(slug: string) {
  let b = await bundle(slug);
  const pool = await teamIds(37);
  for (const { id } of b.stages) {
    b = await bundle(slug);
    const st = b.stages.find((s) => s.id === id)!;
    if (st.kind === 'swiss') {
      if (st.ord === 1) await api.admin.setStageTeams(id, pool.slice(0, st.team_count));
      const ids = (await bundle(slug)).stageTeams.filter((x) => x.stage_id === id).map((x) => x.team_id);
      if (st.status !== 'open') await api.admin.setStage(id, 'open', at(HOUR));
      const plan = outcome(st, ids);
      await api.submitStage(id, plan.results.filter((r) => r.bucket !== 'eliminated').map((r) => ({ team_id: r.team_id, bucket: r.bucket as SwissBucket })));
      shift += 2 * HOUR;
      for (const { id: _id, ...m } of plan.matches) await api.admin.saveSwissMatch(m);
      if (plan.matches.length) assert.deepEqual(await api.admin.deriveSwissResults(id), { count: ids.length, complete: true, derived: ids.length, changed: 0 });
      else await api.admin.setSwissResults(id, plan.results);
      const next = b.stages.find((s) => s.ord === st.ord + 1)!;
      const invited = next.kind === 'swiss' ? pool.slice(st.team_count + 8 * (st.ord - 1), st.team_count + 8 * st.ord) : [];
      const res = await api.admin.advanceStage(id, invited, at(HOUR), true);
      assert.equal(res.next, next.id);
      if (res.pairs_needed) await fillPairs(next.id, slug, plan.results.filter((r) => r.bucket === '3-0' || r.bucket === 'advance').map((r) => r.team_id));
    } else {
      if (b.stages.length === 1) await fillPairs(id, slug, pool.slice(0, b.tournament.playoff_size));
      if ((await bundle(slug)).stages.at(-1)!.status !== 'open') await api.admin.setStage(id, 'open', at(HOUR));
      const matches = (await bundle(slug)).matches;
      const picks = bracket(matches);
      await api.submitStage(id, picks);
      shift += 2 * HOUR;
      for (const p of picks) await api.admin.setMatchWinner(p.match_id, p.team_id);
    }
  }
  return bundle(slug);
}
const fillPairs = async (stageId: string, slug: string, ids: string[]) => {
  const first = (await bundle(slug)).matches.filter((m) => m.stage_id === stageId && m.round === 1);
  return api.admin.setPlayoffPairs(stageId, first.map((m, i) => ({ slot: m.slot, team_a: ids[2 * i], team_b: ids[2 * i + 1] })));
};

/** Все деньги демо-базы: джекпоты нерассчитанных турниров, банк, сезонные остатки и начисленное */
const money = () => {
  const db = raw();
  const sum = (rows: Record<string, number>[], k: string) => rows.reduce((n, r) => n + r[k], 0);
  return sum(db.tournaments.filter((t: Tournament) => !t.settled_at), 'carryover_in_cents') + db.settings.carryover_bank_cents + sum(db.seasons, 'rollover_cents') + sum(db.ledger, 'amount_cents');
};

// ------------------------------------------------------------------ турнир целиком
const CASES: [TournamentFormat, 4 | 8 | 16, Partial<Tournament>][] = [
  ['major', 8, {}], ['swiss_playoffs', 4, { carryover_enabled: false }], ['swiss_playoffs', 8, {}], ['swiss_playoffs', 16, {}],
  ['groups_playoffs', 4, {}], ['groups_playoffs', 8, {}], ['groups_playoffs', 16, {}], ['single_elim', 4, {}], ['single_elim', 8, { rtp_bps: 8765 }], ['single_elim', 16, { tier_pcts: [33, 22, 11, 7, 3] }],
];
for (const [format, size, extra] of CASES) {
  test(`${format} на ${size}: от создания до расчёта деньги сходятся до цента`, async () => {
    const { tournament: t } = await create(format, size, { carryover_in_cents: 12_345, vip_entry_contribution_cents: 777, ...extra });
    const b = await playThrough(t.slug);
    const preview = await api.admin.previewSettlement(t.id);
    assert.deepEqual(preview.blockers, []);
    assert.ok(preview.results_complete);
    assert.equal(preview.vip_entrants, 16);

    const before = money();
    const s = await api.admin.settleTournament(t.id);
    assert.equal(s.tier_pool_cents, Math.floor((16 * 777 * b.tournament.rtp_bps) / 10_000));
    assert.equal(Number(s.paid_cents) + Number(s.carryover_out_cents) + Number(s.rollover_cents), s.pool_cents);
    assert.equal(money() - before, s.tier_pool_cents, 'добавился только банк этого турнира');
    assert.deepEqual(s.distribution, preview.distribution);
    if (!b.tournament.carryover_enabled) assert.equal(s.carryover_out_cents, 0);

    // точный прогноз — тир 0: приз, очки и место видны в аккаунте
    const { score } = await api.getMyEntry(t.id);
    assert.equal(score!.mistakes, 0);
    assert.equal(score!.pool, 'tier0');
    assert.ok(score!.prize_cents > 0);
    assert.equal(score!.season_points, Math.round(score!.raw_points * 1.1 * 100) / 100, 'надбавка ранга Veteran — 10%');
    const wallet = (await api.getClub())!.wallet;
    assert.equal(wallet.available_cents, score!.prize_cents);
    const finance = await api.getMyFinanceHistory();
    assert.deepEqual([finance.totals, finance.ledger[0].tournament], [{ prize_grand: score!.prize_cents }, t.name]);

    // повтор ничего не начисляет, а результаты заблокированы
    assert.equal((await api.admin.settleTournament(t.id)).already_settled, true);
    assert.equal(money() - before, s.tier_pool_cents);
    await fails(api.admin.setMatchWinner(b.matches[0].id, null), 'TOURNAMENT_SETTLED');
    await fails(api.admin.deleteTournament(t.id, true), 'TOURNAMENT_SETTLED');
    const pool = await api.getPool(t.id);
    assert.deepEqual([pool.vip_entrants, pool.total_cents, pool.grand_winners, pool.settled], [16, s.pool_cents, s.grand_winners, true]);
  });
}

test('новый турнир: этапы и слоты зависят от числа команд плей-офф', () => {
  const shape = (format: TournamentFormat, playoff_size: 4 | 8 | 16) =>
    createStructure({ id: 't', format, playoff_size, starts_at: at(0) } as Tournament, 'draft').stages.filter((s) => s.kind === 'swiss').map((s) => [s.team_count, s.slots_30, s.slots_adv, s.slots_03]);
  assert.deepEqual(shape('major', 8), [[16, 2, 6, 2], [16, 2, 6, 2], [16, 2, 6, 2]]);
  assert.deepEqual([shape('swiss_playoffs', 4), shape('swiss_playoffs', 8), shape('swiss_playoffs', 16)], [[[8, 1, 3, 1]], [[16, 2, 6, 2]], [[32, 4, 12, 4]]]);
  assert.deepEqual([shape('groups_playoffs', 4), shape('groups_playoffs', 16)], [[[16, 0, 4, 0]], [[32, 0, 16, 0]]]);
  assert.deepEqual(shape('single_elim', 16), []);
});

test('у соперников витрины ровно столько выборов, сколько мест: в группах нет корзины 0-3', async () => {
  const { tournament: t, stages: [st] } = await create('groups_playoffs', 8);
  await api.admin.setStageTeams(st.id, await teamIds(16));
  await api.admin.setStage(st.id, 'open', at(HOUR));
  shift += 2 * HOUR;
  const live = (await api.liveScore(t.id))!;
  assert.equal(live.rows.length, 15);
  // матчей ещё не было: все 8 выборов в игре. Сумма трёх чисел тут не годится — missed считается остатком
  for (const r of live.rows) assert.deepEqual([r.correct, r.alive, r.missed], [0, 8, 0], r.username);
});
// ------------------------------------------------------------------ посев
const seeds = (n: number, grp: (i: number) => string | null = () => null, place: (i: number) => number = () => 0) => Array.from({ length: n }, (_, i) => ({ id: String(i + 1), grp: grp(i), place: place(i) }));

test('сетка из швейцарки: 1-й и 2-й номера встречаются только в финале', () => {
  assert.deepEqual(bracketOrder('swiss', seeds(4)), ['1', '4', '2', '3']);
  assert.deepEqual(bracketOrder('swiss', seeds(8)), ['1', '8', '4', '5', '2', '7', '3', '6']);
  assert.deepEqual(bracketOrder('swiss', seeds(16)), ['1', '16', '8', '9', '4', '13', '5', '12', '2', '15', '7', '10', '3', '14', '6', '11']);
});

test('сетка из групп: соседи по группе — в разных половинах, победители групп не встречаются сразу', () => {
  for (const [groups, per] of [[2, 2], [2, 4], [4, 2], [4, 4], [8, 2]]) {
    const adv = seeds(groups * per, (i) => 'ABCDEFGH'[i % groups], (i) => Math.floor(i / groups) + 1);
    const order = bracketOrder('groups', adv)!;
    const of = (id: string) => adv.find((x) => x.id === id)!;
    assert.equal(new Set(order).size, groups * per, `${groups}x${per}: каждая команда один раз`);
    for (let i = 0; i < order.length; i += 2) {
      assert.notEqual(of(order[i]).grp, of(order[i + 1]).grp, `${groups}x${per}: пара из одной группы`);
      assert.ok(!(of(order[i]).place === 1 && of(order[i + 1]).place === 1), `${groups}x${per}: два победителя групп в первом раунде`);
    }
    const half = order.slice(0, order.length / 2).map((id) => of(id).grp);
    if (per === 2) assert.equal(new Set(half).size, half.length, `${groups}x${per}: группа целиком в одной половине`);
  }
  assert.equal(bracketOrder('groups', seeds(8, (i) => (i ? 'A' : null))), null, 'группы не внесены — пары расставляет админ');
});

test('порядок прошедших: 3-0, затем поражения, сложность соперников и посев; неполные матчи не сортируют', () => {
  const st = { id: 's', kind: 'swiss', variant: 'swiss' } as Stage;
  const ids = Array.from({ length: 16 }, (_, i) => `t${String(i + 1).padStart(2, '0')}`);
  const sim = simulateSwiss('s', ids, (id) => ids.indexOf(id), 3);
  const data = { stageTeams: ids.map((team_id, i) => ({ stage_id: 's', team_id, seed: i + 1 })), swissResults: sim.results, swissMatches: sim.matches };
  const losses = (id: string) => sim.matches.filter((m) => m.winner !== id && (m.team_a === id || m.team_b === id)).length;
  const order = stageAdvanced(data, st).map((x) => x.id);
  assert.equal(order.length, 8);
  assert.deepEqual(order.map(losses), order.map(losses).sort((a, b) => a - b));
  const partial = stageAdvanced({ ...data, swissMatches: sim.matches.slice(0, 12) }, st).map((x) => x.id);
  const top = sim.results.filter((r) => r.bucket === '3-0').map((r) => r.team_id);
  assert.deepEqual(partial, [...top, ...sim.results.filter((r) => r.bucket === 'advance').map((r) => r.team_id)], 'внутри корзины — по посеву');
});

test('плей-офф из групп по матчам групп, с приглашёнными — пары расставляет админ', async () => {
  const { tournament: t, stages } = await create('groups_playoffs', 8);
  const ids = await teamIds(20);
  const groups = [0, 1, 2, 3].map((g) => ids.slice(4 * g, 4 * g + 4));
  await api.admin.setStageTeams(stages[0].id, groups.flat());
  await api.admin.setStage(stages[0].id, 'locked');
  let ord = 0;
  for (const [g, team] of groups.entries())
    for (const [a, z] of [[0, 1], [2, 3], [0, 2], [1, 3], [0, 3], [1, 2]])
      await api.admin.saveSwissMatch({ stage_id: stages[0].id, round: 1, pool: 'ABCD'[g], ord: ord++, team_a: team[a], team_b: team[z], winner: team[a], best_of: 1, score_a: 13, score_b: 5 });
  await api.admin.setSwissResults(stages[0].id, groups.flatMap((team) => team.map((team_id, i) => ({ team_id, bucket: i < 2 ? ('advance' as const) : ('eliminated' as const) }))));
  await fails(api.admin.deriveSwissResults(stages[0].id), 'DERIVE_SWISS_ONLY');
  assert.equal((await api.admin.advanceStage(stages[0].id, [], at(HOUR), true)).pairs_needed, false);
  const pairs = (b: TournamentBundle) => b.matches.filter((m) => m.round === 1).map((m) => [m.team_a, m.team_b]);
  const [A, B, C, D] = groups;
  assert.deepEqual(pairs(await bundle(t.slug)), [[A[0], B[1]], [C[0], D[1]], [B[0], A[1]], [D[0], C[1]]]);

  const major = await create('swiss_playoffs', 8);
  const [swiss, playoffs] = major.stages;
  await api.admin.saveStage(swiss.id, { slots_adv: 4 });
  await api.admin.setStageTeams(swiss.id, ids.slice(0, 16));
  await api.admin.setStage(swiss.id, 'locked');
  await api.admin.setSwissResults(swiss.id, ids.slice(0, 16).map((team_id, i) => ({ team_id, bucket: i < 2 ? '3-0' : i < 6 ? 'advance' : i < 8 ? '0-3' : 'eliminated' })));
  assert.deepEqual(await api.admin.advanceStage(swiss.id, ids.slice(16, 18), at(HOUR), true), { next: playoffs.id, advanced: 6, invited: 2, pairs_needed: true });
  const b = await bundle(major.tournament.slug);
  assert.deepEqual([b.stages[1].status, pairs(b)[0]], ['draft', [null, null]]);
});

// ------------------------------------------------------------------ запреты
test('приём прогнозов: коды ошибок те же, что в базе', async () => {
  const { tournament: t, stages: [st] } = await create('swiss_playoffs', 8);
  const ids = await teamIds(17);
  const picks = (n: number, bucket: SwissBucket) => ids.slice(0, n).map((team_id) => ({ team_id, bucket }));
  await fails(api.submitStage(st.id, []), 'STAGE_NOT_READY');
  await fails(api.admin.setStage(st.id, 'open'), 'STAGE_NOT_READY');
  await api.admin.setStageTeams(st.id, ids.slice(0, 16));
  await fails(api.admin.setStage(st.id, 'open', at(-HOUR)), 'LOCK_IN_PAST');
  assert.ok(Date.parse((await bundle(t.slug)).stages[0].lock_at) > Date.now(), 'отклонённая правка не сдвинула дедлайн');
  await api.admin.setStage(st.id, 'open');
  await fails(api.submitStage(st.id, picks(3, '3-0')), 'BUCKET_OVERFLOW');
  await fails(api.submitStage(st.id, [...picks(1, '3-0'), ...picks(1, 'advance')]), 'DUPLICATE_TEAM');
  await fails(api.submitStage(st.id, [{ team_id: ids[16], bucket: '3-0' }]), 'TEAM_NOT_IN_STAGE');
  await fails(api.submitStage(st.id, [{ team_id: ids[0], bucket: 'eliminated' as SwissBucket }]), 'INVALID_BUCKET');
  await fails(api.submitStage('нет', []), 'STAGE_NOT_FOUND');
  assert.equal((await api.getMyEntry(t.id)).entry_id, null, 'отклонённый прогноз ничего не создал');
  await fails(api.admin.setSwissResults(st.id, [{ team_id: ids[0], bucket: '3-0' }]), 'STAGE_STILL_OPEN');
  await fails(api.admin.setStageTeams(st.id, ids.slice(0, 15)), 'STAGE_ROSTER_SIZE');

  await api.submitStage(st.id, picks(2, '3-0'));
  await fails(api.admin.saveStage(st.id, { slots_adv: 5 }), 'STAGE_HAS_PICKS');
  await fails(api.admin.setStageTeams(st.id, ids.slice(1, 17)), 'TEAM_HAS_PICKS');
  shift += 2 * HOUR;
  await fails(api.submitStage(st.id, picks(2, '3-0')), 'STAGE_LOCKED');
  assert.equal((await api.listTournaments()).find((x) => x.id === t.id)!.status, 'live', 'дедлайн прошёл — турнир начался сам');
  await fails(api.admin.saveTournament({ id: t.id, rtp_bps: 100 }), 'RULES_LOCKED');
  await fails(api.admin.saveTournament({ id: t.id, playoff_size: 4 }), 'FORMAT_FIXED');
  await api.admin.saveTournament({ id: t.id, name: 'Новое имя' });

  await fails(api.admin.saveSwissMatch({ stage_id: st.id, round: 1, pool: '0:0', team_a: ids[0], team_b: ids[0] }), 'swiss_matches_check');
  await api.admin.saveSwissMatch({ stage_id: st.id, round: 1, pool: '0:0', team_a: ids[0], team_b: ids[1], winner: ids[0] });
  await fails(api.admin.saveSwissMatch({ stage_id: st.id, round: 1, pool: '0:0', team_a: ids[1], team_b: ids[2] }), 'TEAM_ALREADY_IN_ROUND');
  await fails(api.admin.saveSwissMatch({ stage_id: st.id, round: 2, pool: '1:0', team_a: ids[0], team_b: ids[2], best_of: 3, score_a: 3 }), 'BAD_SCORE');
  await fails(api.admin.setStage(st.id, 'open', at(HOUR)), 'STAGE_HAS_RESULTS');
  await api.admin.clearStageResults(st.id);
  await api.admin.setStage(st.id, 'open', at(HOUR));
  await fails(api.admin.settleTournament(t.id), 'STAGES_NOT_LOCKED');

  await api.signOut();
  await fails(api.submitStage(st.id, []), 'AUTH_REQUIRED');
  assert.deepEqual([await api.getClub(), await api.seasonPlace(t.season_id!), await api.getMySubscription()], [null, null, null]);
});

test('сетка плей-офф проверяется целиком, пары меняются только с подтверждением', async () => {
  const { tournament: t, stages: [st] } = await create('single_elim', 4);
  const ids = await teamIds(6);
  await fails(api.admin.setPlayoffPairs(st.id, [{ slot: 1, team_a: ids[0], team_b: ids[0] }]), 'DUPLICATE_TEAM');
  await fillPairs(st.id, t.slug, ids);
  await api.admin.setStage(st.id, 'open', at(HOUR));
  const { matches } = await bundle(t.slug);
  const [m1, m2, final] = matches;
  await fails(api.submitStage(st.id, [{ match_id: final.id, team_id: ids[0] }]), 'INVALID_PICK');
  await fails(api.submitStage(st.id, [{ match_id: m1.id, team_id: ids[2] }]), 'INVALID_PICK');
  await fails(api.submitStage(st.id, [{ match_id: m1.id, team_id: ids[0] }, { match_id: m1.id, team_id: ids[1] }]), 'DUPLICATE_MATCH');
  await fails(api.submitStage(st.id, [{ match_id: 'чужой', team_id: ids[0] }]), 'MATCH_NOT_IN_STAGE');
  await api.submitStage(st.id, bracket(matches));

  // замена команды: прогнозы переходят новой
  assert.deepEqual(await api.admin.replaceStageTeam(st.id, ids[0], ids[4]), { ok: false, needs_confirm: true, entries: 1 });
  assert.equal((await bundle(t.slug)).matches[0].team_a, ids[0], 'без подтверждения ничего не меняется');
  assert.deepEqual(await api.admin.replaceStageTeam(st.id, ids[0], ids[4], true), { ok: true, entries: 1, moved: 2, cleared: 0 });
  assert.deepEqual((await api.getMyEntry(t.id)).playoffs.map((p) => p.team_id), [ids[4], ids[2], ids[4]]);
  // пары перемешали: выбор, который стал невозможен, снимается
  const mixed = [{ slot: 1, team_a: ids[4], team_b: ids[2] }, { slot: 2, team_a: ids[1], team_b: ids[3] }];
  assert.deepEqual(await api.admin.setPlayoffPairs(st.id, mixed, true), { ok: true, entries: 1, moved: 0, cleared: 1 });
  assert.deepEqual((await api.getMyEntry(t.id)).playoffs, [{ match_id: m1.id, team_id: ids[4] }, { match_id: final.id, team_id: ids[4] }]);

  shift += 2 * HOUR;
  await api.admin.setMatchWinner(m1.id, ids[4]);
  await api.admin.setMatchWinner(m2.id, ids[3]);
  await api.admin.setMatchWinner(final.id, ids[3]);
  await api.admin.saveTournament({ id: t.id, third_place: true, third_score_a: 2, third_score_b: 1 });
  await api.admin.setMatchWinner(m2.id, ids[1]);
  const b = await bundle(t.slug);
  assert.deepEqual([b.matches[2].team_b, b.matches[2].winner, b.tournament.third_score_a], [ids[1], null, null], 'сменился полуфиналист — финал и матч за 3-е место сброшены');
});

test('швейцарка: замена команды, корзины по матчам и расхождение итогов', async () => {
  const { tournament: t, stages: [st] } = await create('swiss_playoffs', 8);
  const ids = await teamIds(17);
  await api.admin.setStageTeams(st.id, ids.slice(0, 16));
  await api.admin.setStage(st.id, 'open');
  await api.submitStage(st.id, [{ team_id: ids[0], bucket: '3-0' }]);
  assert.deepEqual(await api.admin.replaceStageTeam(st.id, ids[15], ids[16]), { ok: true, entries: 0, moved: 0, cleared: 0 });
  assert.deepEqual(await api.admin.replaceStageTeam(st.id, ids[0], ids[15], true), { ok: true, entries: 1, moved: 1, cleared: 0 });
  assert.deepEqual((await api.getMyEntry(t.id)).swiss, [{ stage_id: st.id, team_id: ids[15], bucket: '3-0' }]);
  assert.equal((await bundle(t.slug)).stageTeams[0].team_id, ids[15], 'место в посеве осталось');

  await api.admin.setStage(st.id, 'locked');
  const roster = (await bundle(t.slug)).stageTeams.map((x) => x.team_id);
  for (let round = 1; round <= 3; round++) await api.admin.saveSwissMatch({ stage_id: st.id, round, pool: `${round - 1}:0`, team_a: roster[0], team_b: roster[round], winner: roster[0] });
  await api.admin.setSwissResults(st.id, [{ team_id: roster[0], bucket: 'advance' }, { team_id: roster[9], bucket: '0-3' }]);
  assert.deepEqual(await api.admin.deriveSwissResults(st.id), { count: 2, complete: false, derived: 1, changed: 1 });
  assert.deepEqual((await bundle(t.slug)).swissResults.map((r) => r.bucket).sort(), ['0-3', '3-0'], 'корзина без матчей осталась как внесена');
  const { blockers } = await api.admin.previewSettlement(t.id);
  assert.deepEqual(blockers!.map((x) => x.code), ['STAGES_NOT_LOCKED', 'SWISS_RESULTS_INCOMPLETE', 'PLAYOFF_RESULTS_INCOMPLETE']);
  await api.admin.setSwissResults(st.id, [{ team_id: roster[0], bucket: 'advance' }]);
  const name = (await api.listTeams()).find((x) => x.id === roster[0])!.name;
  assert.deepEqual((await api.admin.previewSettlement(t.id)).blockers!.find((x) => x.code === 'SWISS_RESULTS_MISMATCH'), { code: 'SWISS_RESULTS_MISMATCH', detail: `Swiss Stage: ${name}` });
  await api.admin.saveSwissMatch({ stage_id: st.id, round: 4, pool: '3:0', team_a: roster[0], team_b: roster[5], winner: roster[0] });
  await assert.rejects(api.admin.deriveSwissResults(st.id), (e) => errorText(e).endsWith(`: ${name}`));
});

test('бонусные вопросы: ответ закрывает приём, варианты с ответами не удаляются', async () => {
  const b = (await bundle('winter-clash-2026'));
  const [q, other] = b.questions;
  const answer = (o = q.options[0].id): BonusAnswer[] => [{ question_id: q.id, option_id: o }];
  await fails(api.submitBonus(b.tournament.id, answer(other.options[0].id)), 'OPTION_NOT_IN_QUESTION');
  await fails(api.submitBonus(b.tournament.id, [...answer(), ...answer()]), 'DUPLICATE_QUESTION');
  await api.submitBonus(b.tournament.id, answer());
  await fails(api.admin.deleteOption(q.options[0].id), 'OPTION_HAS_ANSWERS');
  await fails(api.admin.deleteQuestion(q.id), 'QUESTION_HAS_ANSWERS');
  await fails(api.admin.setCorrectOption(q.id, other.options[0].id), 'OPTION_NOT_IN_QUESTION');
  await api.admin.setCorrectOption(q.id, q.options[0].id);
  await fails(api.submitBonus(b.tournament.id, answer(q.options[1].id)), 'QUESTION_LOCKED');
  await api.admin.setQuestionVoid(other.id, true);
  await fails(api.submitBonus(b.tournament.id, [{ question_id: other.id, option_id: other.options[0].id }]), 'QUESTION_NOT_FOUND');
});

test('ограничения полей и сезоны', async () => {
  await fails(create('major', 8, { slug: 'Плохой адрес' }), 'tournaments_slug_check');
  await fails(create('major', 8, { slug: 'winter-clash-2026' }), 'tournaments_slug_key');
  await fails(create('major', 8, { ends_at: at(0) }), 'tournaments_check1');
  await fails(create('major', 8, { tier_pcts: [60, 25, 17, 13, 5] }), 'tournaments_tier_pcts_check');
  await fails(api.admin.saveTeam({ name: 'Vitality', tag: 'NEW' }), 'teams_name_key');
  await fails(api.admin.saveTeam({ name: 'Новая', tag: 'новая' }), 'teams_tag_check');
  const [season] = await api.listSeasons();
  await fails(api.admin.saveSeason({ name: 'Второй', status: 'active' }), 'SEASON_ALREADY_ACTIVE');
  await fails(api.admin.saveSeason({ id: season.id, pts_swiss_30: 50 }), 'RULES_LOCKED');
  const draft = await api.admin.saveSeason({ name: 'Черновик', status: 'draft', rollover_cents: 999 });
  assert.equal(draft.rollover_cents, 0);
  assert.equal((await api.admin.saveSeason({ id: season.id, status: 'settled', rollover_cents: 1 })).status, 'active');
  assert.equal((await create('major', 8)).tournament.season_id, season.id, 'новый турнир — в активном сезоне, а не в последнем созданном');
  await api.signOut();
  assert.deepEqual((await api.listSeasons()).map((s) => s.id), [season.id], 'черновик гостю не виден');
});

test('ранняя блокировка — это дедлайн, приглашённые сеются выше прошедших, расхождение не пускает дальше', async () => {
  const { tournament: t, stages: [one, two] } = await create('major', 8);
  const ids = await teamIds(25);
  await api.admin.setStageTeams(one.id, ids.slice(0, 16));
  await api.admin.setStage(one.id, 'open', at(DAY));
  await fails(api.admin.advanceStage(one.id, ids.slice(16, 24), at(DAY), false), 'STAGE_NOT_LOCKED');
  await api.admin.setStage(one.id, 'locked');
  const locked = (await bundle(t.slug)).stages[0];
  assert.ok(Date.parse(locked.lock_at) <= Date.now(), 'закрыли раньше срока — подписка, купленная позже, уже не в счёт');
  const plan = outcome(one, ids.slice(0, 16));
  for (const { id: _id, ...m } of plan.matches) await api.admin.saveSwissMatch(m);
  const by = (b: ResultBucket) => plan.results.findIndex((r) => r.bucket === b);
  const wrong = plan.results.map((r, i) => (i === by('advance') ? { ...r, bucket: 'eliminated' as const } : i === by('eliminated') ? { ...r, bucket: 'advance' as const } : r));
  await api.admin.setSwissResults(one.id, wrong);
  await fails(api.admin.advanceStage(one.id, ids.slice(16, 24), at(DAY), false), 'SWISS_RESULTS_MISMATCH');
  await api.admin.setSwissResults(one.id, plan.results);
  await fails(api.admin.advanceStage(one.id, ids.slice(16, 23), at(DAY), false), 'NEXT_STAGE_SIZE');
  const passed = plan.results.find((r) => r.bucket === '3-0')!.team_id;
  await fails(api.admin.advanceStage(one.id, [passed, ...ids.slice(16, 23)], at(DAY), false), 'INVITED_ALREADY_ADVANCED');
  await api.admin.advanceStage(one.id, ids.slice(16, 24), at(DAY), true);
  const roster = (await bundle(t.slug)).stageTeams.filter((x) => x.stage_id === two.id).sort((a, b) => a.seed! - b.seed!).map((x) => x.team_id);
  assert.deepEqual([roster.length, roster.slice(0, 8)], [16, ids.slice(16, 24)]);
  // этап открыт — неполный состав закрыл бы приём молча
  await fails(api.admin.setStageTeams(two.id, roster.slice(1)), 'STAGE_ROSTER_SIZE');
});

test('VIP-турнир: множитель одинаков в профиле и в расчёте; рассчитанный турнир не меняется', async () => {
  patch((db) => (db.club.streak = 12));
  const { tournament: t } = await create('single_elim', 4, { is_vip: true });
  const b = await playThrough(t.slug);
  const row = async () => (await api.getMyPickemHistory()).find((x) => x.tournament_id === t.id)!;
  const before = await row();
  await api.admin.settleTournament(t.id);
  const season = (await api.listSeasons())[0];
  // плей-офф считается с множителем третьего этапа
  const plain = b.matches.reduce((n, m) => n + (m.round === 1 ? season.pts_playoff_sf : season.pts_playoff_final), 0) * season.stage_multipliers[2];
  const { score } = await api.getMyEntry(t.id);
  assert.deepEqual([before.stages[0].points, (await row()).stages[0].points, score!.raw_points], Array(3).fill(Math.round(plain * season.vip_multiplier * 100) / 100));

  const kept = await api.admin.saveTournament({ id: t.id, name: 'Подпись', status: 'draft', rtp_bps: 1, vip_entry_contribution_cents: 1, season_id: null });
  assert.deepEqual([kept.name, kept.status, kept.rtp_bps, kept.vip_entry_contribution_cents, kept.season_id], ['Подпись', 'finished', t.rtp_bps, t.vip_entry_contribution_cents, t.season_id]);
  await fails(api.admin.saveStage(b.stages[0].id, { slots_adv: 1 }), 'TOURNAMENT_SETTLED');
  await fails(api.admin.setStage(b.stages[0].id, 'open', at(DAY)), 'TOURNAMENT_SETTLED');
});

test('рассчитанный сезон закрыт: турнир в нём не рассчитать, деньги и статус не изменить', async () => {
  const { tournament: t } = await create('single_elim', 4);
  await playThrough(t.slug);
  patch((db) => (db.seasons.find((s: { id: string }) => s.id === t.season_id).status = 'settled'));
  await fails(api.admin.settleTournament(t.id), 'SEASON_ALREADY_SETTLED');
  await fails(create('single_elim', 4, { season_id: t.season_id }), 'SEASON_ALREADY_SETTLED');
  const was = (await api.listSeasons()).find((s) => s.id === t.season_id)!;
  const now = await api.admin.saveSeason({ id: was.id, name: 'Имя', status: 'finished', payout_table: [50, 50], prize_fund_cents: 1 });
  assert.deepEqual(now, { ...was, name: 'Имя' });
});

test('аннулированный вопрос помнит верный ответ, черновики не попадают в форму команд', async () => {
  const b = await bundle('winter-clash-2026');
  const [q] = b.questions;
  await api.admin.setCorrectOption(q.id, q.options[0].id);
  await api.admin.setQuestionVoid(q.id, true);
  let saved = (await bundle(b.tournament.slug)).questions[0];
  assert.deepEqual([saved.is_void, saved.correct_option_id], [true, q.options[0].id]);
  await api.admin.setQuestionVoid(q.id, false);
  saved = (await bundle(b.tournament.slug)).questions[0];
  assert.deepEqual([saved.is_void, saved.correct_option_id], [false, q.options[0].id]);

  const { tournament: t } = await create('single_elim', 4);
  await playThrough(t.slug);
  await api.devSetPlan!('pro');
  const [id] = await teamIds(1);
  const form = JSON.stringify(await api.teamForm([id]));
  await api.admin.saveTournament({ id: t.id, status: 'draft' });
  assert.notEqual(JSON.stringify(await api.teamForm([id])), form);
});
// ------------------------------------------------------------------ деньги турнира и сезона
test('удаление турнира: сначала счёт прогнозов, джекпот — в банк, банк — следующему турниру', async () => {
  const { tournament: t } = await bundle('winter-clash-2026');
  const before = money();
  assert.deepEqual(await api.admin.deleteTournament(t.id), { ok: false, needs_confirm: true, entries: 15, returned_cents: 50_000 });
  assert.ok(await api.getBundle(t.slug));
  assert.equal((await api.admin.deleteTournament(t.id, true)).ok, true);
  assert.equal(await api.getBundle(t.slug), null);
  assert.equal((await api.getClubSettings()).carryover_bank_cents, 50_000);
  assert.equal(raw().stageTeams.length, raw().stageTeams.filter((x: { stage_id: string }) => raw().stages.some((s: Stage) => s.id === x.stage_id)).length);
  const vip = await create('single_elim', 4, { is_vip: true });
  assert.equal(vip.tournament.carryover_in_cents, 0, 'VIP-турнир банк не забирает');
  const next = await create('single_elim', 4);
  assert.deepEqual([next.tournament.carryover_in_cents, (await api.getClubSettings()).carryover_bank_cents, money()], [50_000, 0, before]);
});

test('следующего турнира нет — джекпот ждёт в банке', async () => {
  const { tournament: t } = await create('single_elim', 16, { carryover_in_cents: 70_000, tier_pcts: [100, 0, 0, 0, 0] });
  await playThrough(t.slug);
  // свой прогноз убираем: все 15 матчей не угадал никто, значит джекпот не забран
  patch((db) => delete db.entries[t.id]);
  for (const x of await api.listTournaments()) if (x.id !== t.id && !x.settled_at) await api.admin.deleteTournament(x.id, true);
  const bank = (await api.getClubSettings()).carryover_bank_cents;
  const s = await api.admin.settleTournament(t.id);
  assert.deepEqual([s.grand_winners, s.carryover_to], [0, null]);
  assert.ok(Number(s.carryover_out_cents) >= 70_000);
  assert.equal((await api.getClubSettings()).carryover_bank_cents, bank + Number(s.carryover_out_cents));
});

test('отклонённая правка не остаётся ни в памяти, ни в хранилище', async () => {
  const { tournament: t } = await create('single_elim', 4);
  await fails(api.admin.saveTournament({ id: t.id, name: 'Испорчено', slug: 'Плохой адрес' }), 'tournaments_slug_check');
  const b = await bundle(t.slug);
  assert.deepEqual([b.tournament.name, raw().tournaments.find((x: Tournament) => x.id === t.id).name], [t.name, t.name]);
});

test('витринный турнир: перенос получает следующий турнир, счёт в рейтинге совпадает с расчётом', async () => {
  const { tournament: t } = await bundle('autumn-major-2026');
  patch((db) => (db.tournaments.find((x: Tournament) => x.id === t.id).tier_pcts = [100, 0, 0, 0, 0]));       // весь пул — за прогноз без ошибок, такого в витрине нет
  await create('single_elim', 4, { starts_at: at(-90 * DAY), ends_at: at(-80 * DAY) });
  const live = await api.liveScore(t.id);
  const pool = await api.getPool(t.id);
  assert.deepEqual([live!.players, pool.entries, pool.vip_entrants, live!.phase], [16, 16, 16, 'live']);
  const s = await api.admin.settleTournament(t.id);
  const after = await api.liveScore(t.id);
  assert.equal(after!.phase, 'final');
  const { score } = await api.getMyEntry(t.id);
  assert.deepEqual([live!.me!.points, after!.me!.points], [score!.raw_points, score!.raw_points]);
  // ближайший из тех, что начинаются позже, а не самый ранний из всех
  assert.ok(Number(s.carryover_out_cents) > 0);
  const next = (await api.listTournaments()).filter((x) => !x.settled_at && !x.is_vip && x.starts_at > t.starts_at).sort((a, b) => a.starts_at.localeCompare(b.starts_at))[0];
  assert.equal(s.carryover_to, next.id);
  const [row] = (await api.getMyPickemHistory()).filter((x) => x.tournament_id === t.id);
  assert.equal(Math.round(row.stages.reduce((n, x) => n + x.points, row.bonus.points) * 100) / 100, row.raw_points);
  assert.deepEqual(row.stages.map((x) => x.phase), ['finished', 'finished', 'finished', 'finished']);
});

test('бонус за 5 ошибок — только за полностью заполненный прогноз', async () => {
  const run = async (full: boolean) => {
    const { tournament: t, stages: [st] } = await create('single_elim', 8, { five_error_bonus_points: 250 });
    await fillPairs(st.id, t.slug, await teamIds(8));
    await api.admin.setStage(st.id, 'open', at(HOUR));
    const { matches } = await bundle(t.slug);
    // угаданы 2 матча из 7: две четверти верны, остальное — мимо или пусто
    const picks = bracket(matches, [2, 3, 4, 5, 6]);
    await api.submitStage(st.id, full ? picks : picks.slice(0, 4));
    shift += 2 * HOUR;
    for (const p of bracket(matches)) await api.admin.setMatchWinner(p.match_id, p.team_id);
    const preview = await api.admin.previewSettlement(t.id);
    await api.admin.settleTournament(t.id);
    return { preview, score: (await api.getMyEntry(t.id)).score! };
  };
  const full = await run(true);
  assert.deepEqual([full.score.effective_mistakes, full.score.tier_bonus_points], [5, 250]);
  assert.equal(full.score.season_points, Math.round((full.score.raw_points + 250) * 110) / 100);
  const partial = await run(false);
  assert.deepEqual([partial.score.effective_mistakes, partial.score.tier_bonus_points], [5, 0]);
  assert.equal(partial.preview.five_error_partial, 1);
});

test('щит снимает одну ошибку и действует по рангу на момент прогноза', async () => {
  patch((db) => (db.club.streak = 5));
  const { tournament: t, stages: [st] } = await create('single_elim', 4);
  await fillPairs(st.id, t.slug, await teamIds(4));
  await api.admin.setStage(st.id, 'open', at(HOUR));
  const { matches } = await bundle(t.slug);
  await api.submitStage(st.id, bracket(matches, [2]));
  shift += 2 * HOUR;
  for (const p of bracket(matches)) await api.admin.setMatchWinner(p.match_id, p.team_id);
  await api.cancelSubscription();          // щит уже заработан, ранг после отмены — Contender
  await api.admin.settleTournament(t.id);
  const { score } = await api.getMyEntry(t.id);
  assert.deepEqual([score!.mistakes, score!.effective_mistakes, score!.shield_used, score!.multiplier, score!.pool], [1, 0, true, 1, 'tier0']);
  assert.equal((await api.getMyAccount())!.career.shields_used, 1);
});

test('сезон: равные места делят деньги своих мест поровну, фонд не превышен', async () => {
  const [season] = await api.listSeasons();
  await fails(api.admin.settleSeason(season.id), 'SEASON_NOT_FINISHED');
  const own = await api.admin.saveSeason({ name: 'Ничья', starts_at: at(-2 * DAY), ends_at: at(-DAY), status: 'finished', prize_fund_cents: 100_001, payout_table: [50, 30, 10] });
  patch((db) => {
    const row = (user_id: string, season_points: number, correct_slots = 5) => ({
      user_id, season_points, correct_slots, total_slots: 10, season_id: own.id, tournament_id: 'x', is_club: true, effective_mistakes: 3, mistakes: 3, shield_used: false,
      prize_cents: 0, raw_points: 1, multiplier: 1, tier_bonus_points: 0, pool: null, settled_at: at(-DAY),
    });
    db.scores.push(row('u-0', 90), row('u-1', 50), row('demo-user', 50), row('u-2', 50), row('u-3', 50, 4), row('u-4', 10));
  });
  const place = await api.seasonPlace(own.id);
  assert.deepEqual([place!.rank, place!.tied, place!.players], [2, 3, 6]);
  const s = await api.admin.settleSeason(own.id);
  // первое место — 50%, второе и третье делят трое: (30 + 10) / 3
  assert.deepEqual([s.fund_cents, s.winners, s.paid_cents], [100_001, 4, 50_000 + 3 * Math.floor((100_001 * 40) / 300)]);
  assert.equal(Number(s.paid_cents) + Number(s.unpaid_cents), s.fund_cents);
  const board = await api.leaderboard(own.id);
  assert.deepEqual(board.map((r) => [r.rank, r.prize_cents]), [[1, 50_000], [2, 13_333], [2, 13_333], [2, 13_333], [5, 0], [6, 0]]);
  assert.equal((await api.getClub())!.wallet.available_cents, 13_333);
  assert.equal((await api.admin.settleSeason(own.id)).already_settled, true);
  assert.equal((await api.getClub())!.wallet.available_cents, 13_333);
  assert.deepEqual((await api.leaderboard(own.id, 2)).length, 2);
  assert.deepEqual([place!.paid_cents, (await api.seasonPlace(own.id))!.paid_cents, board.map((r) => r.paid_cents)], [null, 13_333, [50_000, 13_333, 13_333, 13_333, 0, 0]]);
});

test('старая вкладка админки не стирает внесённое с другого устройства', async () => {
  const { tournament } = await create('swiss_playoffs', 8);
  const st = (await bundle(tournament.slug)).stages[0];
  const ids = await teamIds(16);
  await api.admin.setStageTeams(st.id, ids, []);
  await fails(api.admin.setStageTeams(st.id, ids.slice(0, 1), []), 'DATA_CHANGED');
  await api.admin.setStage(st.id, 'open', at(HOUR));
  shift += 2 * HOUR;
  const out = (n: number) => ids.slice(0, n).map((team_id) => ({ team_id, bucket: 'eliminated' as const }));
  await api.admin.setSwissResults(st.id, out(3), []);
  await fails(api.admin.setSwissResults(st.id, out(1), []), 'DATA_CHANGED');
  await api.admin.setSwissResults(st.id, out(4), out(3).reverse());
  await api.admin.setSwissResults(st.id, out(2));
  assert.equal((await bundle(tournament.slug)).swissResults.filter((r) => r.stage_id === st.id).length, 2);

  const cup = await create('single_elim', 4);
  const playoff = (await bundle(cup.tournament.slug)).stages[0];
  await fillPairs(playoff.id, cup.tournament.slug, ids);
  await api.admin.setStage(playoff.id, 'open', at(HOUR));
  shift += 2 * HOUR;
  const m = (await bundle(cup.tournament.slug)).matches.find((x) => x.round === 1 && x.slot === 1)!;
  await api.admin.setMatchWinner(m.id, m.team_a, null);
  await fails(api.admin.setMatchWinner(m.id, m.team_b, null), 'DATA_CHANGED');
  await api.admin.setMatchWinner(m.id, m.team_b, m.team_a);
});

test('место в сезоне одинаково в таблице, профиле и лиге', async () => {
  const [season] = await api.listSeasons();
  const board = await api.leaderboard(season.id);
  const mine = board.find((r) => r.user_id === 'demo-user')!;
  const account = (await api.getMyAccount())!;
  assert.deepEqual([account.season!.rank, account.season!.points, account.season!.accuracy_pct], [mine.rank, mine.points, mine.accuracy_pct]);
  assert.equal((await api.seasonPlace(season.id))!.rank, mine.rank);
  assert.equal(mine.prize_cents, (await api.getClub())!.wallet.lifetime_won_cents, 'призы в таблице совпадают с кошельком');
  const { id } = await api.createLeague('Моя лига', true, 'points');
  const { rows } = await api.leagueStandings(id);
  assert.deepEqual(rows.find((r) => r.is_me)!.points, mine.points);
  await fails(api.createLeague('Вторая', true, 'points'), 'LEAGUE_LIMIT_BASE');
  await api.admin.saveClubSettings({ base_max_leagues: 2 });
  await fails(api.createLeague('Вторая', false, 'points'), 'PRO_REQUIRED');
  await fails(api.createLeague('Ой', true, 'points'), 'leagues_name_check');
  await api.createLeague('Вторая', true, 'points');
  assert.equal((await api.getMySubscription())!.max_leagues, 2);
});

// ------------------------------------------------------------------ подписка
test('оплата: дни и стаж не теряются, отмена обнуляет стаж, но не доступ', async () => {
  const start = (await api.getClub())!;
  await api.startCheckout('club-monthly', 'card');
  let c = (await api.getClub())!;
  assert.ok(Date.parse(c.period_end!) - Date.parse(start.period_end!) > 27 * DAY, 'раннее продление прибавилось к оплаченным дням');
  assert.deepEqual([c.streak_months, c.auto_renew], [4, true]);
  await api.startCheckout('club-monthly', 'btc');
  assert.equal((await api.getClub())!.auto_renew, false, 'крипта — разовый платёж');

  await api.admin.savePlan({ code: 'club-3', title: 'Три месяца', price_cents: 5000, period_months: 3 });
  await api.startCheckout('club-3', 'card');
  c = (await api.getClub())!;
  assert.equal(c.streak_months, 8);
  await api.cancelSubscription();
  c = (await api.getClub())!;
  assert.deepEqual([c.status, c.streak_months, c.club_active, c.tier, c.level], ['canceled', 0, true, 'contender', 'base']);
  await fails(api.cancelSubscription(), 'NO_ACTIVE_SUBSCRIPTION');
  const end = c.period_end!;
  await api.startCheckout('club-monthly', 'card');
  c = (await api.getClub())!;
  assert.deepEqual([c.status, c.streak_months, c.canceled_at], ['active', 1, null]);
  assert.ok(Date.parse(c.period_end!) > Date.parse(end), 'покупка после отмены не съела оставшиеся дни');
  await fails(api.startCheckout('нет', 'card'), 'PLAN_NOT_FOUND');
  await api.admin.savePaymentMethod({ code: 'card', is_enabled: false });
  await fails(api.startCheckout('club-monthly', 'card'), 'PAYMENT_METHOD_UNAVAILABLE');
  assert.ok((await api.listPaymentMethods()).every((m) => m.provider === null && m.checkout_url === null), 'адрес оплаты игроку не отдаётся');
});

test('Pro поверх Base начинается сразу, потом доживают дни Base', async () => {
  await api.startCheckout('club-pro', 'card');
  let s = (await api.getMySubscription())!;
  assert.equal(s.plan, 'pro');
  assert.ok(Date.parse(s.pro_until!) < Date.parse(s.renews_at!));
  shift = Date.parse(s.pro_until!) - realNow() + 4 * DAY;
  s = (await api.getMySubscription())!;
  assert.deepEqual([s.plan, s.pro_until, s.status], ['base', null, 'active']);
});

test('льготный срок сохраняет стаж, после него подписка закончилась', async () => {
  const end = Date.parse((await api.getClub())!.period_end!);
  shift = end - realNow() + DAY;
  let c = (await api.getClub())!;
  assert.deepEqual([c.status, c.club_active, c.streak_months], ['active', true, 3]);
  assert.equal(Date.parse(c.grace_until!), end + 3 * DAY);
  shift += 3 * DAY;
  c = (await api.getClub())!;
  assert.deepEqual([c.status, c.club_active, c.streak_months, c.tier, c.level], ['expired', false, 0, null, 'free']);
  assert.deepEqual([(await api.getMyAccount())!.membership!.status, (await api.getMySubscription())!.status], ['expired', 'none']);
  await api.startCheckout('club-monthly', 'card');
  assert.equal((await api.getClub())!.streak_months, 1);
});

test('без подписки к первому дедлайну прогноз идёт без приза и очков сезона', async () => {
  const { tournament: t, stages: [st] } = await create('single_elim', 4);
  await fillPairs(st.id, t.slug, await teamIds(4));
  await api.admin.setStage(st.id, 'open', at(HOUR));
  assert.equal((await api.getPool(t.id)).prize_eligible, true);
  await api.devSetPlan!('free');
  assert.equal((await api.getPool(t.id)).prize_eligible, false);
  const { matches } = await bundle(t.slug);
  await api.submitStage(st.id, bracket(matches));
  assert.deepEqual([(await api.getPool(t.id)).entries, (await api.getPool(t.id)).vip_entrants], [16, 15]);
  shift += 2 * HOUR;
  await api.startCheckout('club-monthly', 'card');             // после дедлайна — уже поздно
  for (const p of bracket(matches)) await api.admin.setMatchWinner(p.match_id, p.team_id);
  assert.equal((await api.admin.previewSettlement(t.id)).non_club, 1);
  await api.admin.settleTournament(t.id);
  const { score } = await api.getMyEntry(t.id);
  assert.deepEqual([score!.is_club, score!.season_points, score!.prize_cents, score!.pool], [false, 0, 0, null]);
  assert.ok(score!.raw_points > 0);
});

test('выдача подписки: повтор того же нажатия не выдаёт второй месяц', async () => {
  const first = await api.admin.grantSubscription('demo-user', 'club-monthly', 'r1');
  assert.deepEqual([first.duplicate, first.streak_months], [false, 4]);
  assert.equal((await api.admin.grantSubscription('demo-user', 'club-monthly', 'r1')).duplicate, true);
  assert.equal((await api.getClub())!.period_end, first.period_end);
  await fails(api.admin.grantSubscription('u-0', 'club-monthly', 'r2'), 'DEMO_SERVER_ONLY');
  await fails(api.admin.grantSubscription('нет', 'club-monthly', 'r3'), 'USER_NOT_FOUND');
});

// ------------------------------------------------------------------ Pro
test('страховка пика: только до начала матча и не больше лимита из настроек', async () => {
  const { tournament: t, stages: [st] } = await create('swiss_playoffs', 8);
  const ids = await teamIds(16);
  await api.admin.setStageTeams(st.id, ids);
  await api.admin.setStage(st.id, 'open');
  await api.submitStage(st.id, [{ team_id: ids[0], bucket: '3-0' }, { team_id: ids[1], bucket: 'advance' }]);
  await fails(api.applyInsuranceSwiss(st.id, ids[0], ids[1]), 'PRO_REQUIRED');
  await api.devSetPlan!('pro');
  await fails(api.applyInsuranceSwiss(st.id, ids[0], ids[1]), 'INSURANCE_STAGE_OPEN');
  await api.admin.setStage(st.id, 'locked');
  await fails(api.applyInsuranceSwiss(st.id, ids[0], ids[1]), 'INSURANCE_NO_TIME');
  await api.admin.saveSwissMatch({ stage_id: st.id, round: 1, pool: '0:0', team_a: ids[0], team_b: ids[1], starts_at: at(-HOUR) });
  await fails(api.applyInsuranceSwiss(st.id, ids[0], ids[1]), 'INSURANCE_MATCH_STARTED');
  const [m] = (await bundle(t.slug)).swissMatches;
  await api.admin.saveSwissMatch({ id: m.id, starts_at: at(HOUR) });
  await fails(api.applyInsuranceSwiss(st.id, ids[0], ids[2]), 'INSURANCE_BAD_PICK');
  assert.deepEqual(await api.applyInsuranceSwiss(st.id, ids[0], ids[1]), { used: 1, limit: 1 });
  assert.deepEqual((await api.getMyEntry(t.id)).swiss.map((p) => p.bucket), ['advance', '3-0']);
  await fails(api.applyInsuranceSwiss(st.id, ids[0], ids[1]), 'INSURANCE_LIMIT');
  await api.admin.saveClubSettings({ pro_insurance_per_season: 2 });
  assert.equal((await api.getMySubscription())!.insurance_limit, 2);
  await api.applyInsuranceSwiss(st.id, ids[0], ids[1]);
  assert.equal((await api.getMySubscription())!.insurance_log.length, 2);
});

test('аналитика Pro: проценты — из прогнозов участников, форма — по времени матчей', async () => {
  await fails(api.pickDistribution('x'), 'PRO_REQUIRED');
  await api.devSetPlan!('pro');
  const winter = await bundle('winter-clash-2026');
  const d = await api.pickDistribution(winter.stages[0].id);
  assert.ok(d.kind === 'swiss');
  assert.deepEqual([d.community_n, d.min_n, (await api.getPool(winter.tournament.id)).entries], [15, 5, 15]);
  const sum = Object.values(d.teams).reduce((n, x) => n + x.community['3-0']!, 0);
  assert.ok(Math.abs(sum - 200) <= 8, 'две команды 3-0 у каждого прогноза');
  // VIP-турнир видят немногие: пока приём открыт, трёх прогнозов мало, чтобы показывать проценты
  const vip = await bundle('legends-invitational');
  const few = await api.pickDistribution(vip.stages[0].id);
  assert.deepEqual([few.community_n, few.kind === 'swiss' && few.teams], [3, {}]);

  const { matches } = await bundle('autumn-major-2026');
  const final = matches.at(-1)!;
  const form = await api.teamForm([final.winner!, final.team_a!, final.team_b!]);
  const loser = final.winner === final.team_a ? final.team_b! : final.team_a!;
  assert.deepEqual([form[final.winner!].last![0], form[loser].last![0], form[loser].last![1]], ['W', 'L', 'W'], 'финал — последний матч, перед ним выигранный полуфинал');
  const board = await api.proLeaderboard((await api.listSeasons())[0].id);
  assert.equal(board.me!.rank, board.rows.find((r) => r.user_id === 'demo-user')!.rank);
});

// ------------------------------------------------------------------ Кубок
test('Кубок: результаты турниров квартала, срок подписки и расчёт с переносом', async () => {
  const info = await api.getQuarterDraw();
  assert.deepEqual([info.me!.best_errors, info.me!.qualified, info.me!.is_vip, info.me!.paid_until], [2, false, true, (await api.getClub())!.period_end]);
  assert.equal(info.me!.covered, Date.parse(info.me!.paid_until!) + 3 * DAY > Date.parse(info.draw!.ends_at));
  const { tournament: t, stages: [st] } = await create('single_elim', 4);
  await fillPairs(st.id, t.slug, await teamIds(4));
  await api.admin.setStage(st.id, 'open', at(1000));
  const { matches } = await bundle(t.slug);
  await api.submitStage(st.id, bracket(matches));
  shift += 1001;
  for (const p of bracket(matches)) await api.admin.setMatchWinner(p.match_id, p.team_id);
  await api.admin.settleTournament(t.id);
  // конец квартала мог наступить прямо во время теста — тогда проверять нечего
  if (Date.now() >= Date.parse(info.draw!.ends_at)) return;
  const me = (await api.getQuarterDraw()).me!;
  assert.deepEqual([me.best_errors, me.results, me.qualified], [0, 2, true]);
  await fails(api.admin.settleQuarterDraw(info.draw!.id), 'QUARTER_NOT_FINISHED');

  patch((db) => {
    db.club.periods[0][1] = new Date(Date.parse(info.draw!.ends_at) + 1).toISOString();
  });
  shift = Date.parse(info.draw!.ends_at) - realNow() + 1000;
  const rows = await api.admin.quarterQualifiers(info.draw!.id);
  const own = rows.find((r) => r.user_id === 'demo-user')!;
  const res = await api.admin.settleQuarterDraw(info.draw!.id);
  assert.deepEqual([res.already_settled, res.winners, res.paid_cents + res.rolled_cents], [false, rows.length, info.draw!.pool_cents]);
  assert.equal((await api.getMyFinanceHistory()).totals!.prize_quarter, own.amount_cents);
  const next = await api.getQuarterDraw();
  assert.deepEqual([next.draw!.starts_at, next.draw!.carryover_in_cents, next.me!.award_cents, next.last!.id], [info.draw!.ends_at, res.rolled_cents, own.amount_cents, info.draw!.id]);
  assert.match(next.draw!.title, /^Q[1-4] \d{4}$/);
  assert.equal((await api.admin.settleQuarterDraw(info.draw!.id)).already_settled, true);
});

// ------------------------------------------------------------------ аккаунт
test('ник: формат, запретные имена, занятость и раз в 30 дней', async () => {
  for (const [name, code] of [['ab', 'USERNAME_INVALID'], ['Имя', 'USERNAME_INVALID'], ['EZ-Pick', 'USERNAME_RESERVED'], ['player_77', 'USERNAME_RESERVED'], ['Aim_Architect', 'USERNAME_TAKEN']])
    await fails(api.setUsername(name), code);
  assert.equal(await api.setUsername('demo_player'), 'demo_player');
  assert.equal(await api.setUsername(' Vasya '), 'Vasya');
  assert.equal((await api.getClub())!.username, 'Vasya');
  assert.ok((await api.leaderboard((await api.listSeasons())[0].id)).some((r) => r.username === 'Vasya' && r.user_id === 'demo-user'));
  await assert.rejects(api.setUsername('Petya'), { message: 'USERNAME_TOO_SOON', details: at(30 * DAY).slice(0, 10) });
  shift += 30 * DAY + 1000;
  assert.equal(await api.setUsername('Petya'), 'Petya');
});

test('реквизиты: формат, маска, дубль TON и предел', async () => {
  const body = 'BvW8Z5huBkMJYdnfAEM5JqTNkuWX3diqYENkWsIL0XggGG'.slice(0, 44);
  assert.deepEqual(await api.addPayoutAccount('btc', '123456789'), { ok: false, error: 'INVALID_DETAILS' });
  const mail = await api.addPayoutAccount('skrill_email', ' Me@Mail.com ');
  assert.deepEqual([mail.ok, mail.masked], [true, 'me***@mail.com']);
  assert.equal((await api.addPayoutAccount('skrill_email', 'me@mail.com')).error, 'PAYOUT_DETAILS_DUPLICATE');
  // первые 6 бит после EQ/UQ одинаковы у одного кошелька, контрольная сумма — последние два символа с хвостом
  assert.equal((await api.addPayoutAccount('usdt_ton', `EQ${body}AB`)).ok, true);
  assert.equal((await api.addPayoutAccount('usdt_ton', `UQ${body}AC`)).error, 'PAYOUT_DETAILS_DUPLICATE');
  assert.equal((await api.addPayoutAccount('usdt_trc20', `T${'a'.repeat(33)}`)).ok, true);
  assert.equal((await api.addPayoutAccount('usdt_trc20', `T${'b'.repeat(33)}`)).error, 'PAYOUT_ACCOUNTS_LIMIT');
  assert.deepEqual(Object.keys((await api.listPayoutAccounts())[0]).sort(), ['created_at', 'details_masked', 'id', 'method']);
  assert.equal((await api.removePayoutAccount('нет')).error, 'PAYOUT_ACCOUNT_NOT_FOUND');
  assert.equal((await api.linkSteam('123')).error, 'INVALID_STEAM_ID');
  assert.equal((await api.linkSteam('76561198000000000')).ok, true);
  assert.equal((await api.getMyAccount())!.verification.status, 'pending');
  await api.linkSteam('');
  assert.equal((await api.getClub())!.steam_id, null);
});

test('поддержка: пределы как на сервере, гость видит только своё', async () => {
  const guest = { email: 'Guest@Mail.com', token: 'tok' };
  await api.signOut();
  await fails(api.supportChatSend('привет', null, { email: 'нет', token: 'tok' }), 'GUEST_EMAIL_REQUIRED');
  const { id } = await api.supportChatSend('привет', null, guest);
  for (let i = 0; i < 9; i++) await api.supportChatSend('ещё', id, guest);
  await fails(api.supportChatSend('ещё', id, guest), 'SUPPORT_TOO_FAST');
  await fails(api.supportChatSend('чужой', id, { ...guest, token: 'другой' }), 'SUPPORT_NOT_FOUND');
  await api.supportGuestClose('tok', id);
  await fails(api.supportChatSend('ещё', id, guest), 'SUPPORT_CLOSED');
  await api.signIn('demo@pickem.club');
  await api.createSupportTicket('Тема', 'Текст');
  const all = await api.listSupportTickets(true);
  assert.deepEqual(all.map((t) => [t.status, t.username, t.messages.length, t.messages_count]), [['open', 'demo_player', 1, 1], ['closed', 'guest@mail.com', 1, 10]]);
  assert.equal((await api.getSupportTicket(id))!.messages.length, 10, 'переписка закрытого — отдельным запросом');
  await api.replySupportTicket(all[0].id, 'Ответ', true);
  assert.deepEqual([(await api.listSupportTickets())[0].status, (await api.supportStatus()).online], ['answered', true]);
  await fails(api.createSupportTicket('Тема', ' '), 'BAD_PAYLOAD');
  assert.equal(await api.supportClaimGuest('tok'), 0);
});

test('без сервера ответ честный: пусто или «только на сервере»', async () => {
  assert.deepEqual([await api.mySignIns(), await api.mfaFactors(), await api.admin.paymentAlerts(), await api.admin.signIns()], [[], [], [], null]);
  assert.deepEqual(await api.admin.listWithdrawals(), { open: [], done: [], done_total: 0 });
  for (const p of [() => api.mfaEnroll(), () => api.mfaVerify('a', '1'), () => api.mfaRemove('a'), () => api.requestWithdrawal('a', 1, 'b'), () => api.admin.review('a'), () => api.admin.setWithdrawalStatus('a', 'processing'),
    () => api.admin.verifySteam('demo-user'), () => api.admin.unlinkSteam('demo-user'), () => api.admin.setBan('u-0', true), () => api.admin.userDossier('u-0')])
    await fails(p(), 'DEMO_SERVER_ONLY');
});

test('карточки списка: этапы, составы и первый раунд для каждого запрошенного турнира', async () => {
  const cup = await bundle('community-cup-16');
  const briefs = await api.listBriefs([cup.tournament.id, 'нет']);
  assert.deepEqual(briefs[cup.tournament.id].matches.length, 8);
  assert.deepEqual(briefs['нет'], { stages: [], stageTeams: [], matches: [] });
});

// ------------------------------------------------------------------ хранение
test('витрина пересобирается, только когда прошли все дедлайны', async () => {
  const { tournament } = await create('single_elim', 4);
  const last = Math.max(...raw().stages.map((s: Stage) => Date.parse(s.lock_at)));
  shift = last - realNow() - HOUR;
  api = createDemoApi();
  assert.ok(await api.getBundle(tournament.slug), 'пока открыт хоть один этап, свои турниры на месте');
  shift += 2 * HOUR;
  await api.listSupportTickets();
  assert.ok(await api.getBundle(tournament.slug), 'посреди работы база не сбрасывается');
  api = createDemoApi();
  assert.equal(await api.getBundle(tournament.slug), null);
  assert.ok((await api.listTournaments()).some((t) => t.status === 'upcoming'));
});

test('правка из другой вкладки не теряется, ответ страницы не связан с базой', async () => {
  const other = createDemoApi();
  await other.setUsername('Second_tab');
  await api.supportHeartbeat();
  assert.equal((await api.getClub())!.username, 'Second_tab');
  const list = await api.listTournaments();
  list[0].name = 'испорчено';
  assert.ok((await api.listTournaments()).every((t) => t.name !== 'испорчено'));
});

test('живой счёт считается тем же модулем, что и отметки на доске', async () => {
  const b = await bundle('autumn-major-2026');
  const season = (await api.listSeasons()).find((s) => s.id === b.tournament.season_id)!;
  const entry = await api.getMyEntry(b.tournament.id);
  const me = (await api.liveScore(b.tournament.id))!.me!;
  assert.equal(liveScore(b, entry, season, () => true)!.points, me.points);
});

// ------------------------------------------------------------------ правила после проверки сервера
/** Швейцарка на 8 команд до 3 побед: все матчи внесены */
const EIGHT: [number, number, number][] = [
  [1, 6, 0], [1, 1, 7], [1, 2, 3], [1, 4, 5], [2, 6, 2], [2, 4, 1], [2, 0, 7], [2, 3, 5],
  [3, 6, 4], [3, 2, 0], [3, 1, 3], [3, 5, 7], [4, 4, 2], [4, 1, 5], [4, 0, 3], [5, 2, 0],
];

test('перенос меняется отдельно: форма его не стирает, чужое изменение не затирается', async () => {
  const b = await create('single_elim', 4);
  await api.admin.setJackpot(b.tournament.id, b.tournament.carryover_in_cents, 25_000);
  await api.admin.saveTournament({ id: b.tournament.id, name: 'Новое имя', carryover_in_cents: 0 });
  assert.equal((await bundle(b.tournament.slug)).tournament.carryover_in_cents, 25_000);
  await fails(api.admin.setJackpot(b.tournament.id, 0, 100), 'JACKPOT_CHANGED');
  await fails(api.admin.setJackpot(b.tournament.id, 25_000, -1), 'BAD_PAYLOAD');
});

test('мейджор с плей-офф на 4 команды не создаётся', async () => {
  await fails(create('major', 4), 'MAJOR_PLAYOFF_SIZE');
});

test('закрытый этап: старая дата из формы не возвращает дедлайн в будущее', async () => {
  const b = await create('swiss_playoffs', 4);
  const [st] = b.stages;
  await api.admin.setStage(st.id, 'locked', at(3 * DAY));
  await api.admin.setStage(st.id, 'locked', at(3 * DAY));
  assert.ok(Date.parse((await bundle(b.tournament.slug)).stages[0].lock_at) <= Date.now());
});

test('забытый матч и готовые итоги не дают собрать следующий этап; этап без приёма прогнозов виден в расчёте', async () => {
  const b = await create('swiss_playoffs', 4);
  const slug = b.tournament.slug;
  const [st, po] = b.stages;
  const ids = await teamIds(8);
  await api.admin.setStageTeams(st.id, ids);
  await api.admin.setStage(st.id, 'open', at(HOUR));
  await api.submitStage(st.id, [{ team_id: ids[6], bucket: '3-0' }]);
  shift += 2 * HOUR;
  for (const [round, w, l] of EIGHT) await api.admin.saveSwissMatch({ stage_id: st.id, round, pool: '0:0', team_a: ids[w], team_b: ids[l], winner: ids[w], best_of: 3 });
  await api.admin.deriveSwissResults(st.id);
  const last = (await bundle(slug)).swissMatches.find((m) => m.round === 1 && m.team_a === ids[6])!;
  await api.admin.deleteSwissMatch(last.id);
  await fails(api.admin.advanceStage(st.id, [], at(DAY), false), 'SWISS_MATCHES_INCOMPLETE');
  const { id: _id, ...again } = last;
  await api.admin.saveSwissMatch(again);
  await api.admin.advanceStage(st.id, [], at(DAY), false);

  shift += 2 * DAY;                                     // приём так и не открыли
  const codes = async () => (await api.admin.previewSettlement(b.tournament.id)).blockers!.map((x) => x.code);
  assert.ok((await codes()).includes('STAGE_NOT_OPENED'));
  await api.admin.setStage(po.id, 'locked');
  assert.ok(!(await codes()).includes('STAGE_NOT_OPENED'));
  for (const m of [0, 1, 2]) { const row = (await bundle(slug)).matches.sort((x, y) => x.round - y.round || x.slot - y.slot)[m]; await api.admin.setMatchWinner(row.id, row.team_a); }
  await fails(api.admin.advanceStage(st.id, [], at(DAY), false), 'NEXT_STAGE_HAS_RESULTS');
  assert.deepEqual((await api.admin.previewSettlement(b.tournament.id)).warnings, []);
});

test('команды в паре поменяли местами: счёт переворачивается, дальше ничего не стирается', async () => {
  const b = await create('single_elim', 4);
  const [st] = b.stages;
  const ids = await teamIds(4);
  const pairs = (a: string[]) => [{ slot: 1, team_a: a[0], team_b: a[1] }, { slot: 2, team_a: a[2], team_b: a[3] }];
  await api.admin.setPlayoffPairs(st.id, pairs(ids));
  await api.admin.setStage(st.id, 'locked');
  const first = async () => (await bundle(b.tournament.slug)).matches.find((m) => m.round === 1 && m.slot === 1)!;
  const m = await first();
  await api.admin.setMatchScore(m.id, 2, 1);
  await api.admin.setMatchWinner(m.id, ids[0]);
  await api.admin.setPlayoffPairs(st.id, pairs([ids[1], ids[0], ids[2], ids[3]]), true);
  const now = await first();
  assert.deepEqual([now.team_a, now.winner, now.score_a, now.score_b], [ids[1], ids[0], 1, 2]);
  assert.equal((await bundle(b.tournament.slug)).matches.find((x) => x.round === 2)!.team_a, ids[0]);
});
