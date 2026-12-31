/*
 * Турнир от создания до расчёта: удаление, статусы этапов, состав и пары, итоги швейцарки,
 * посев следующего этапа, страховка, заморозка правил, предпросмотр расчёта. Миграция 0025.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { MIGRATIONS, readSql, openDb, type Bucket, type TestTournament } from './harness';

type Any = Record<string, any>;
const d = await openDb();
const it = (name: string, fn: () => Promise<void>) => test(name, d.isolated(fn));
const admin = <T extends Any = Any>(sql: string, params: unknown[] = []) => d.as(d.admin, () => d.q<T>(sql, params));
const adminFails = (sql: string, params: unknown[] = []) => d.error(() => admin(sql, params));
const act = (fn: string, args: Any) => d.rpc<Any>(d.admin, fn, args);
const actFails = (fn: string, args: Any) => d.fails(d.admin, fn, args);
const soon = (hours = 24) => new Date(Date.now() + hours * 3_600_000).toISOString();
const seeds = async (stage: string) => (await d.q('select team_id from public.stage_teams where stage_id = $1 order by seed', [stage])).map((x) => x.team_id);
const pairsOf = async (stage: string) => (await d.matches(stage)).filter((m) => m.round === 1).map((m) => [m.team_a, m.team_b]);
const bank = () => d.value<string>('select carryover_bank_cents from public.club_settings where id = 1').then(Number);

if (d.teams.length < 48) {
  await d.q("insert into public.teams (name, tag) select 'Запасная ' || i, 'R' || i from generate_series(1, 40) i");
  d.teams = (await d.q('select id from public.teams order by name')).map((x) => x.id);
}

/** Итоги этапа: первые по посеву — 3-0, дальше проход, дальше 0-3 */
const bySeed = (cup: TestTournament, stage = cup.stages[0], field = cup.field) => d.swissResults(stage, field, d.swissPicks(stage, field));
/** Матч швейцарки с победителем a */
const beats = (stage: Any, round: number, a: string, b: string, pool = '0:0') =>
  d.q('insert into public.swiss_matches (stage_id, round, pool, ord, team_a, team_b, score_a, score_b, best_of, winner) values ($1, $2, $3, 0, $4, $5, 2, 0, 3, $4) returning id', [stage.id, round, pool, a, b]);

// ------------------------------------------------------------------ удаление
it('удалённый турнир возвращает джекпот в банк', async () => {
  const cup = await d.tournament();
  await d.q('update public.tournaments set carryover_in_cents = 12345 where id = $1', [cup.id]);
  const before = await bank();
  await admin('delete from public.tournaments where id = $1', [cup.id]);
  assert.equal(await bank(), before + 12345);
});

it('турнир с прогнозами не удалить без подтверждения, рассчитанный — совсем', async () => {
  const cup = await d.tournament();
  const p = await d.player({ plan: 'club' });
  await d.save(p, cup.stages[0].id, d.swissPicks(cup.stages[0], cup.field));
  assert.match(await adminFails('delete from public.tournaments where id = $1', [cup.id]), /TOURNAMENT_HAS_ENTRIES/);
  const ask = await act('admin_delete_tournament', { p_tournament_id: cup.id });
  assert.deepEqual([ask.ok, ask.needs_confirm, ask.entries], [false, true, 1]);
  assert.equal(await d.value('select count(*)::int from public.tournaments where id = $1', [cup.id]), 1);
  assert.equal((await act('admin_delete_tournament', { p_tournament_id: cup.id, p_confirm: true })).ok, true);
  assert.equal(await d.value('select count(*)::int from public.tournaments where id = $1', [cup.id]), 0);
  assert.match(await d.fails(p, 'admin_delete_tournament', { p_tournament_id: cup.id }), /FORBIDDEN/);

  const done = await d.tournament({ format: 'single_elim', size: 4 });
  await d.lock(done.stages[0].id);
  await d.playBracket(done.stages[0].id, await d.bracketPicks(done.stages[0].id));
  await d.settle(done.id);
  assert.match(await actFails('admin_delete_tournament', { p_tournament_id: done.id, p_confirm: true }), /TOURNAMENT_SETTLED/);
});

// ------------------------------------------------------------------ статусы и результаты
it('открытый этап не принимает итоги, этап с итогами не открыть заново', async () => {
  const cup = await d.tournament();
  const [stage] = cup.stages;
  assert.match(await d.error(() => bySeed(cup)), /STAGE_STILL_OPEN/);
  assert.match(await d.error(() => beats(stage, 1, cup.field[0], cup.field[1])), /STAGE_STILL_OPEN/);
  await d.lock(stage.id);
  await bySeed(cup);
  assert.match(await actFails('admin_set_stage', { p_stage_id: stage.id, p_status: 'open', p_lock_at: soon() }), /STAGE_HAS_RESULTS/);
  assert.match(await adminFails("update public.stages set status = 'open', lock_at = now() + interval '1 day' where id = $1", [stage.id]), /STAGE_HAS_RESULTS/);
  await act('admin_clear_stage_results', { p_stage_id: stage.id });
  await act('admin_set_stage', { p_stage_id: stage.id, p_status: 'open', p_lock_at: soon() });
  assert.equal(await d.value('select public.stage_phase($1)', [stage.id]), 'open');
});

it('этап, закрытый раньше срока, получает дедлайн «сейчас»', async () => {
  const cup = await d.tournament();
  await act('admin_set_stage', { p_stage_id: cup.stages[0].id, p_status: 'locked' });
  assert.equal(await d.value('select lock_at <= now() from public.stages where id = $1', [cup.stages[0].id]), true);
});

it('число слотов не меняется, когда есть прогнозы', async () => {
  const cup = await d.tournament();
  const [stage] = cup.stages;
  await admin('update public.stages set slots_30 = 1, slots_adv = 7 where id = $1', [stage.id]);
  await admin('update public.stages set slots_30 = 2, slots_adv = 6 where id = $1', [stage.id]);
  await d.save(await d.player(), stage.id, d.swissPicks(stage, cup.field));
  assert.match(await adminFails('update public.stages set slots_30 = 1, slots_adv = 7 where id = $1', [stage.id]), /STAGE_HAS_PICKS/);
  await admin("update public.stages set name = 'Новое имя' where id = $1", [stage.id]);
});

it('турнир сам становится «идёт», когда закрылся первый этап', async () => {
  const cup = await d.tournament();
  await d.lock(cup.stages[0].id);
  await d.q('select public.lock_due_stages()');
  assert.equal(await d.value('select status from public.tournaments where id = $1', [cup.id]), 'live');
});

// ------------------------------------------------------------------ состав
it('состав сохраняется целиком: порядок — посев, неполный не принимается', async () => {
  const cup = await d.tournament();
  const [stage] = cup.stages;
  const order = [...cup.field].reverse();
  await act('admin_set_stage_teams', { p_stage_id: stage.id, p_team_ids: order });
  assert.deepEqual(await seeds(stage.id), order);
  assert.match(await actFails('admin_set_stage_teams', { p_stage_id: stage.id, p_team_ids: order.slice(1) }), /STAGE_ROSTER_SIZE/);
  assert.match(await actFails('admin_set_stage_teams', { p_stage_id: stage.id, p_team_ids: [order[1], ...order.slice(1)] }), /DUPLICATE_TEAM/);
  assert.deepEqual(await seeds(stage.id), order, 'отказ ничего не испортил');
  assert.match(await adminFails('delete from public.stage_teams where stage_id = $1', [stage.id]), /permission denied/);

  await d.save(await d.player(), stage.id, d.swissPicks(stage, order));
  const swapped = [d.teams[40], ...order.slice(1)];
  assert.match(await actFails('admin_set_stage_teams', { p_stage_id: stage.id, p_team_ids: swapped }), /TEAM_HAS_PICKS/);
  assert.deepEqual(await seeds(stage.id), order);

  const draft = await d.tournament({ open: false });
  await act('admin_set_stage_teams', { p_stage_id: draft.stages[0].id, p_team_ids: draft.field.slice(0, 5) });
  assert.equal((await seeds(draft.stages[0].id)).length, 5, 'черновик можно собирать по частям');
});

it('замена команды переносит прогнозы, матчи и посев', async () => {
  const cup = await d.tournament();
  const [stage] = cup.stages;
  const [a, b] = [await d.player(), await d.player()];
  await d.save(a, stage.id, d.swissPicks(stage, cup.field));
  await d.save(b, stage.id, d.swissPicks(stage, [...cup.field].reverse()));
  const [out, sub] = [cup.field[0], d.teams[41]];
  const args = { p_stage_id: stage.id, p_old: out, p_new: sub };
  const ask = await act('admin_replace_stage_team', args);
  assert.deepEqual([ask.ok, ask.entries], [false, 1], 'второй игрок эту команду не ставил');
  assert.deepEqual(await seeds(stage.id), cup.field);
  assert.equal((await act('admin_replace_stage_team', { ...args, p_confirm: true })).ok, true);
  assert.deepEqual(await seeds(stage.id), [sub, ...cup.field.slice(1)]);
  assert.equal((await d.rpc<Any>(a, 'get_my_entry', { p_tournament_id: cup.id })).swiss.find((x: Any) => x.team_id === sub).bucket, '3-0');
  assert.match(await actFails('admin_replace_stage_team', { ...args, p_old: sub, p_new: cup.field[3] }), /DUPLICATE_TEAM/);
  assert.match(await actFails('admin_replace_stage_team', args), /TEAM_NOT_IN_STAGE/);

  await d.lock(stage.id);
  const [m] = await beats(stage, 1, sub, cup.field[5]);
  await act('admin_replace_stage_team', { ...args, p_old: sub, p_new: out, p_confirm: true });
  assert.equal(await d.value('select winner from public.swiss_matches where id = $1', [m.id]), out, 'и после дедлайна');
});

it('пары плей-офф: замена переносит прогноз, перестановка снимает только невозможное', async () => {
  const cup = await d.tournament({ format: 'single_elim', size: 8 });
  const [stage] = cup.stages;
  const p = await d.player();
  await d.save(p, stage.id, await d.bracketPicks(stage.id));
  const f = cup.field;
  const list = (pairs: (string | null)[][]) => ({ p_stage_id: stage.id, p_pairs: JSON.stringify(pairs.map(([team_a, team_b], i) => ({ slot: i + 1, team_a, team_b }))) });
  const picks = async () => (await d.rpc<Any>(p, 'get_my_entry', { p_tournament_id: cup.id })).playoffs as Any[];
  const now = await pairsOf(stage.id);

  assert.match(await adminFails('update public.playoff_matches set team_a = $2 where stage_id = $1 and round = 1 and slot = 1', [stage.id, d.teams[40]]), /STAGE_HAS_PICKS/);
  assert.equal((await act('admin_set_playoff_pairs', list(now))).changed, false);

  const sub = d.teams[40];
  const replaced = [[sub, f[1]], ...now.slice(1)];
  assert.equal((await act('admin_set_playoff_pairs', list(replaced))).needs_confirm, true);
  const r = await act('admin_set_playoff_pairs', { ...list(replaced), p_confirm: true });
  assert.deepEqual([r.moved, r.cleared], [3, 0], 'команда дошла у игрока до финала: три матча');
  assert.equal((await picks()).filter((x) => x.team_id === sub).length, 3);
  assert.equal((await picks()).length, 7);

  // первая и вторая пары поменялись соперниками: прогнозы 1/4 остаются, 1/2 — тоже (полуфинал тот же)
  const mixed = [[sub, f[3]], [f[2], f[1]], ...now.slice(2)];
  const s = await act('admin_set_playoff_pairs', { ...list(mixed), p_confirm: true });
  assert.equal(s.cleared, 0);
  // команда из первой пары ушла в другую половину сетки: её путь дальше 1/4 рвётся
  const far = [[f[4], f[3]], [f[2], f[1]], [sub, f[5]], now[3]];
  const t = await act('admin_set_playoff_pairs', { ...list(far), p_confirm: true });
  assert.ok(t.cleared > 0);
  const left = await picks();
  const ms = await d.matches(stage.id);
  for (const x of left) {
    const m = ms.find((y) => y.id === x.match_id)!;
    if (m.round === 1) assert.ok([m.team_a, m.team_b].includes(x.team_id));
    else assert.ok(left.some((y) => y.team_id === x.team_id && ms.find((z) => z.id === y.match_id)!.round === m.round - 1 && Math.ceil(ms.find((z) => z.id === y.match_id)!.slot / 2) === m.slot));
  }
  assert.match(await actFails('admin_set_playoff_pairs', list([[null, f[3]], ...far.slice(1)])), /STAGE_NOT_READY/);
  assert.match(await actFails('admin_set_playoff_pairs', list([[f[3], f[3]], ...far.slice(1)])), /DUPLICATE_TEAM/);
});

// ------------------------------------------------------------------ матчи и итоги
it('матч швейцарки: команда играет раз за раунд, счёт возможен, обе команды из состава', async () => {
  const cup = await d.tournament();
  const [stage] = cup.stages;
  await d.lock(stage.id);
  const f = cup.field;
  await beats(stage, 1, f[0], f[1]);
  assert.match(await d.error(() => beats(stage, 1, f[0], f[2])), /TEAM_ALREADY_IN_ROUND/);
  assert.match(await d.error(() => beats(stage, 1, f[4], d.teams[40])), /TEAM_NOT_IN_STAGE/);
  assert.match(await d.error(() => d.q("insert into public.swiss_matches (stage_id, round, pool, team_a, team_b, score_a, score_b, best_of) values ($1, 1, '0:0', $2, $3, 13, 7, 3)", [stage.id, f[4], f[5]])), /BAD_SCORE/);
  await d.q("insert into public.swiss_matches (stage_id, round, pool, team_a, team_b, score_a, score_b, best_of) values ($1, 1, '0:0', $2, $3, 13, 7, 1)", [stage.id, f[4], f[5]]);
});

it('итоги из матчей не стирают внесённые вручную, невозможный счёт отклоняется', async () => {
  const cup = await d.tournament();
  const [stage] = cup.stages;
  await d.lock(stage.id);
  const f = cup.field;
  for (const r of [1, 2, 3]) await beats(stage, r, f[0], f[r]);
  await act('admin_set_swiss_results', { p_stage_id: stage.id, p_results: JSON.stringify([{ team_id: f[9], bucket: '0-3' }, { team_id: f[10], bucket: 'eliminated' }]) });
  const r = await act('admin_derive_swiss_results', { p_stage_id: stage.id });
  assert.deepEqual([r.count, r.derived, r.changed], [3, 1, 0]);
  await beats(stage, 4, f[0], f[4]);
  assert.match(await actFails('admin_derive_swiss_results', { p_stage_id: stage.id }), /SWISS_RECORD_IMPOSSIBLE/);
  assert.match(await actFails('admin_set_swiss_results', { p_stage_id: stage.id, p_results: JSON.stringify([{ team_id: d.teams[40], bucket: '3-0' }]) }), /TEAM_NOT_IN_STAGE/);
});

it('корзина, которая спорит с матчами, не даёт продвинуть этап', async () => {
  const cup = await d.tournament();
  const [stage] = cup.stages;
  await d.lock(stage.id);
  for (const r of [1, 2, 3]) await beats(stage, r, cup.field[15], cup.field[r]);     // последний номер прошёл 3-0
  await bySeed(cup);                                                                  // а в итогах он вылетел
  assert.match(await actFails('advance_tournament_stage', { p_stage_id: stage.id, p_next_lock_at: soon() }), /SWISS_RESULTS_MISMATCH/);
  assert.ok((await act('admin_preview_settlement', { p_tournament_id: cup.id })).blockers.some((b: Any) => b.code === 'SWISS_RESULTS_MISMATCH'));
});

it('смена победителя в сетке стирает счёт следующего матча и матча за 3-е место', async () => {
  const cup = await d.tournament({ format: 'single_elim', size: 4 });
  const [stage] = cup.stages;
  await d.lock(stage.id);
  await d.playBracket(stage.id, await d.bracketPicks(stage.id));
  await d.q('update public.tournaments set third_place = true, third_score_a = 2, third_score_b = 0 where id = $1', [cup.id]);
  const [sf] = await d.matches(stage.id);
  await d.winner(sf.id, sf.team_b);
  const final = (await d.matches(stage.id)).at(-1)!;
  assert.deepEqual([final.team_a, final.winner, final.score_a, final.score_b], [sf.team_b, null, null, null]);
  assert.equal(await d.value('select third_score_a from public.tournaments where id = $1', [cup.id]), null);
});

// ------------------------------------------------------------------ посев
/** Раунд, в котором встретятся места i и j сетки (1 — первый) */
const meet = (i: number, j: number) => { let r = 0; while (i !== j) { i >>= 1; j >>= 1; r++; } return r; };

for (const size of [4, 8, 16] as const)
  it(`швейцарка → плей-офф на ${size}: состав ${size * 2}, номера 1 и 2 встречаются только в финале`, async () => {
    const cup = await d.tournament({ size });
    const [stage, po] = cup.stages;
    assert.equal(stage.team_count, size * 2);
    assert.equal(stage.slots_30 + stage.slots_adv, size);
    await d.lock(stage.id);
    await bySeed(cup);
    const r = await act('advance_tournament_stage', { p_stage_id: stage.id, p_next_lock_at: soon() });
    assert.equal(r.phase, 'open');
    const line = (await pairsOf(po.id)).flat();
    const at = (seed: number) => line.indexOf(cup.field[seed - 1]);
    for (let s = 1; s <= size / 2; s++) assert.equal(at(s) >> 1, at(size + 1 - s) >> 1, `пара ${s}–${size + 1 - s}`);
    const rounds = Math.log2(size);
    assert.equal(meet(at(1), at(2)), rounds);
    if (size >= 8) for (let a = 1; a <= 4; a++) for (let b = a + 1; b <= 4; b++) assert.ok(meet(at(a), at(b)) >= rounds - 1, `${a} и ${b} — не раньше полуфинала`);
  });

it('порядок прошедших: поражения, сложность соперников, посев', async () => {
  const cup = await d.tournament({ size: 4 });          // 8 команд, 1/3/1
  const [stage, po] = cup.stages;
  await d.lock(stage.id);
  const [a, b, c, e, f, g, h, i] = cup.field;
  // 3-0: h; 3-1: b и f; 3-2: c. Посев у b выше, но f обыграла команды посильнее
  const games: [number, string, string][] = [
    [1, h, a], [1, b, i], [1, c, e], [1, f, g],
    [2, h, c], [2, f, b], [2, a, i], [2, e, g],
    [3, h, f], [3, c, a], [3, b, e], [3, g, i],
    [4, f, c], [4, b, g], [4, a, e],
    [5, c, a],
  ];
  for (const [r, w, l] of games) await beats(stage, r, w, l);
  await act('admin_derive_swiss_results', { p_stage_id: stage.id });
  const rec = await d.q('select team_id, w, l from public._swiss_records($1)', [stage.id]);
  const hard = (t: string) => games.filter((x) => x.includes(t)).map((x) => (x[1] === t ? x[2] : x[1])).reduce((n, o) => { const r = rec.find((y) => y.team_id === o)!; return n + r.w - r.l; }, 0);
  const place = (await d.q('select team_id from public._stage_advanced($1) order by place', [stage.id])).map((x) => x.team_id);
  assert.equal(place[0], h);
  assert.deepEqual(place.slice(1, 3), hard(f) > hard(b) ? [f, b] : [b, f]);
  assert.notEqual(hard(f), hard(b));
  assert.equal(place[3], c);
  await act('advance_tournament_stage', { p_stage_id: stage.id, p_next_lock_at: soon() });
  assert.deepEqual(await pairsOf(po.id), [[place[0], place[3]], [place[1], place[2]]]);
});

it('мейджор: приглашённые получают посев 1–8, прошедшие — 9–16', async () => {
  const cup = await d.tournament({ format: 'major' });
  await d.lock(cup.stages[0].id);
  await bySeed(cup);
  const invited = d.teams.slice(20, 28);
  await act('advance_tournament_stage', { p_stage_id: cup.stages[0].id, p_invited: invited, p_next_lock_at: soon() });
  assert.deepEqual(await seeds(cup.stages[1].id), [...invited, ...cup.field.slice(0, 8)]);
});

for (const [groups, per, size] of [[4, 2, 8], [2, 4, 8], [2, 2, 4], [4, 4, 16], [8, 2, 16]] as const)
  it(`группы ${groups}×${per} → плей-офф: соседи по группе разведены`, async () => {
    const cup = await d.tournament({ format: 'groups_playoffs', size, open: false });
    const [stage, po] = cup.stages;
    const count = stage.team_count as number;
    const inGroup = count / groups;
    const name = (k: number) => 'ABCDEFGH'[k];
    const field = d.teams.slice(0, count);
    await d.lock(stage.id);
    await act('admin_set_stage_teams', { p_stage_id: stage.id, p_team_ids: field });
    // в каждой группе выигрывает тот, у кого номер меньше
    for (let g = 0; g < groups; g++)
      for (let a = 0; a < inGroup; a++) for (let b = a + 1; b < inGroup; b++) await beats(stage, 1, field[g * inGroup + a], field[g * inGroup + b], name(g));
    const group = (t: string) => Math.floor(field.indexOf(t) / inGroup);
    const rank = (t: string) => (field.indexOf(t) % inGroup) + 1;
    await act('admin_set_swiss_results', { p_stage_id: stage.id, p_results: JSON.stringify(field.map((team_id) => ({ team_id, bucket: rank(team_id) <= per ? 'advance' : 'eliminated' }))) });
    const r = await act('advance_tournament_stage', { p_stage_id: stage.id, p_next_lock_at: soon() });
    assert.equal(r.pairs_needed, false);
    const line = (await pairsOf(po.id)).flat();
    assert.equal(new Set(line).size, size);
    for (let k = 0; k < size; k += 2) {
      assert.notEqual(group(line[k]), group(line[k + 1]), 'в первом раунде — разные группы');
      assert.equal(rank(line[k]) + rank(line[k + 1]), per + 1, 'высокое место против низкого');
    }
    // первые два места одной группы — в разных половинах сетки
    for (let g = 0; g < groups; g++) assert.equal(meet(line.indexOf(field[g * inGroup]), line.indexOf(field[g * inGroup + 1])), Math.log2(size), `группа ${name(g)}`);
  });

it('группы без матчей: пары расставляет админ, этап сам не открывается', async () => {
  const cup = await d.tournament({ format: 'groups_playoffs' });
  const [stage, po] = cup.stages;
  await d.lock(stage.id);
  await d.swissResults(stage, cup.field, cup.field.slice(0, 8).map((team_id) => ({ team_id, bucket: 'advance' as Bucket })));
  const r = await act('advance_tournament_stage', { p_stage_id: stage.id, p_next_lock_at: soon() });
  assert.deepEqual([r.pairs_needed, r.phase], [true, 'upcoming']);
  assert.deepEqual((await pairsOf(po.id)).flat(), Array(8).fill(null));
  await act('admin_set_playoff_pairs', { p_stage_id: po.id, p_pairs: JSON.stringify([0, 1, 2, 3].map((i) => ({ slot: i + 1, team_a: cup.field[i], team_b: cup.field[7 - i] }))) });
  await act('admin_set_stage', { p_stage_id: po.id, p_status: 'open', p_lock_at: soon() });
  assert.equal(await d.value('select public.stage_phase($1)', [po.id]), 'open');
});

// ------------------------------------------------------------------ бонус и страховка
it('ответ на бонусный вопрос закрывает его; выбранный вариант не удалить', async () => {
  const cup = await d.tournament();
  const q = await d.value('insert into public.bonus_questions (tournament_id, ord, prompt, points, lock_at) values ($1, 1, $2, 5, now() + interval \'1 day\') returning id', [cup.id, 'Кто MVP?']);
  const o = [];
  for (const label of ['A', 'B']) o.push(await d.value('insert into public.bonus_options (question_id, label, ord) values ($1, $2, 1) returning id', [q, label]));
  const p = await d.player();
  const answer = (option_id: string) => ({ p_tournament_id: cup.id, p_answers: JSON.stringify([{ question_id: q, option_id }]) });
  await d.rpc(p, 'submit_bonus_answers', answer(o[0]));
  assert.match(await adminFails('delete from public.bonus_options where id = $1', [o[0]]), /OPTION_HAS_ANSWERS/);
  assert.match(await adminFails('delete from public.bonus_questions where id = $1', [q]), /QUESTION_HAS_ANSWERS/);
  await admin("update public.bonus_options set label = 'Новое имя' where id = $1", [o[0]]);
  await admin('delete from public.bonus_options where id = $1', [o[1]]);
  await admin('update public.bonus_questions set correct_option_id = $2 where id = $1', [q, o[0]]);
  assert.equal(await d.value('select lock_at <= now() from public.bonus_questions where id = $1', [q]), true);
  assert.match(await d.fails(p, 'submit_bonus_answers', answer(o[0])), /LOCKED/);
});

it('повторный запуск 0025 закрывает вопросы, ответ на которые внесли раньше срока; рассчитанный турнир не мешает', async () => {
  const ask = async (cup: string) => {
    const q = await d.value("insert into public.bonus_questions (tournament_id, ord, prompt, points, lock_at) values ($1, 1, 'Кто MVP?', 5, now() + interval '1 day') returning id", [cup]);
    const o = await d.value("insert into public.bonus_options (question_id, label, ord) values ($1, 'A', 1) returning id", [q]);
    await d.q('update public.bonus_questions set correct_option_id = $2 where id = $1', [q, o]);
    return q as string;
  };
  const [cup, done] = [await d.tournament(), await d.tournament()];
  const [open, old] = [await ask(cup.id), await ask(done.id)];
  // как на базе до 0025: ответ есть, а срок ещё впереди
  await d.pg.exec('alter table public.bonus_questions disable trigger user; alter table public.tournaments disable trigger user');
  await d.q("update public.bonus_questions set lock_at = now() + interval '1 day' where id = any ($1)", [[open, old]]);
  await d.q("update public.tournaments set status = 'finished', settled_at = now() where id = $1", [done.id]);
  await d.pg.exec('alter table public.bonus_questions enable trigger user; alter table public.tournaments enable trigger user');
  await d.pg.exec(readSql(`migrations/${MIGRATIONS.find((f) => f.includes('0025'))}`));
  assert.equal(await d.value('select lock_at <= now() from public.bonus_questions where id = $1', [open]), true);
  assert.equal(await d.value('select lock_at <= now() from public.bonus_questions where id = $1', [old]), false);
});

it('страховка: только пока матч не начался и время известно', async () => {
  const cup = await d.tournament({ format: 'single_elim', size: 4 });
  const [stage] = cup.stages;
  const p = await d.player({ plan: 'pro' });
  await d.save(p, stage.id, await d.bracketPicks(stage.id));
  await d.lock(stage.id);
  const [m] = await d.matches(stage.id);
  const use = { p_match: m.id, p_team: m.team_b };
  assert.match(await d.fails(p, 'use_insurance_playoff', use), /INSURANCE_NO_TIME/);
  await admin("update public.playoff_matches set starts_at = now() - interval '1 minute' where id = $1", [m.id]);
  assert.match(await d.fails(p, 'use_insurance_playoff', use), /INSURANCE_MATCH_STARTED/);
  await admin("update public.playoff_matches set starts_at = now() + interval '1 hour' where id = $1", [m.id]);
  assert.equal((await d.rpc(p, 'use_insurance_playoff', use)).ok, true);

  const swiss = await d.tournament();
  const [s] = swiss.stages;
  const f = swiss.field;
  const p2 = await d.player({ plan: 'pro' });
  await d.save(p2, s.id, d.swissPicks(s, f));
  await d.lock(s.id);
  const swap = { p_stage: s.id, p_team_a: f[0], p_team_b: f[3] };
  assert.match(await d.fails(p2, 'use_insurance_swiss', swap), /INSURANCE_NO_TIME/);
  const next = (a: string, b: string, at: string) => d.q(`insert into public.swiss_matches (stage_id, round, pool, team_a, team_b, best_of, starts_at) values ($1, 1, '0:0', $2, $3, 3, ${at})`, [s.id, a, b]);
  await next(f[0], f[8], "now() + interval '1 hour'");
  assert.match(await d.fails(p2, 'use_insurance_swiss', swap), /INSURANCE_NO_TIME/, 'у второй команды времени ещё нет');
  await next(f[3], f[9], "now() - interval '1 minute'");
  assert.match(await d.fails(p2, 'use_insurance_swiss', swap), /INSURANCE_MATCH_STARTED/);
  await d.q("update public.swiss_matches set starts_at = now() + interval '2 hours' where stage_id = $1", [s.id]);
  assert.equal((await d.rpc(p2, 'use_insurance_swiss', swap)).ok, true);

  const groups = await d.tournament({ format: 'groups_playoffs' });
  const p3 = await d.player({ plan: 'pro' });
  await d.save(p3, groups.stages[0].id, d.swissPicks(groups.stages[0], groups.field));
  await d.lock(groups.stages[0].id);
  assert.match(await d.fails(p3, 'use_insurance_swiss', { p_stage: groups.stages[0].id, p_team_a: groups.field[0], p_team_b: groups.field[1] }), /INSURANCE_NOT_FOR_GROUPS/);
});

// ------------------------------------------------------------------ правила и расчёт
it('призовые правила замерзают с первым дедлайном', async () => {
  const cup = await d.tournament();
  const change = 'update public.tournaments set rtp_bps = 5000 where id = $1';
  await admin(change, [cup.id]);
  await admin('update public.seasons set pts_swiss_30 = pts_swiss_30 + 1 where id = $1', [d.season]);
  await d.lock(cup.stages[0].id);
  assert.match(await adminFails('update public.tournaments set rtp_bps = 9000 where id = $1', [cup.id]), /RULES_LOCKED/);
  assert.match(await adminFails('update public.tournaments set is_vip = true where id = $1', [cup.id]), /RULES_LOCKED/);
  assert.match(await adminFails('update public.seasons set pts_swiss_30 = pts_swiss_30 + 1 where id = $1', [d.season]), /RULES_LOCKED/);
  await admin("update public.tournaments set name = 'Новое имя', carryover_in_cents = 500, rtp_bps = 5000 where id = $1", [cup.id]);
  assert.match(await adminFails("update public.tournaments set format = 'major' where id = $1", [cup.id]), /FORMAT_FIXED/);
});

it('бонус за 5 ошибок — только за полностью заполненный прогноз', async () => {
  const cup = await d.tournament({ format: 'single_elim', size: 8 });
  const [stage] = cup.stages;
  const [full, half] = [await d.player({ plan: 'club' }), await d.player({ plan: 'club' })];
  const right = await d.bracketPicks(stage.id);
  const low = await d.bracketPicks(stage.id, (m) => (m.round === 1 && m.slot <= 2 ? 0 : 1));   // верны два первых матча
  await d.save(full, stage.id, low);
  await d.save(half, stage.id, right.slice(0, 2));
  await d.lock(stage.id);
  await d.playBracket(stage.id, right);
  const pre = await act('admin_preview_settlement', { p_tournament_id: cup.id });
  assert.deepEqual([pre.five_error_count, pre.five_error_partial, pre.blockers], [1, 1, []]);
  await d.settle(cup.id);
  const points = async (u: string) => d.one('select effective_mistakes, tier_bonus_points::int as bonus from public.entry_scores where user_id = $1 and tournament_id = $2', [u, cup.id]);
  assert.deepEqual(await points(full), { effective_mistakes: 5, bonus: 250 });
  assert.deepEqual(await points(half), { effective_mistakes: 5, bonus: 0 });
});

for (const carry of [true, false])
  it(`предпросмотр равен расчёту (перенос ${carry ? 'включён' : 'выключен'}), деньги сходятся до цента`, async () => {
    const cup = await d.tournament({ format: 'single_elim', size: 8 });
    const [stage] = cup.stages;
    await d.q('update public.tournaments set carryover_enabled = $2, carryover_in_cents = 777, vip_entry_contribution_cents = 333 where id = $1', [cup.id, carry]);
    const right = await d.bracketPicks(stage.id);
    for (let i = 0; i < 7; i++) {
      const u = await d.player({ plan: 'club', months: [0, 7, 13][i % 3] });
      await d.save(u, stage.id, await d.bracketPicks(stage.id, (m) => (m.round * 4 + m.slot < 5 + i ? 1 : 0)));
    }
    await d.save(await d.player(), stage.id, right);
    assert.ok((await act('admin_preview_settlement', { p_tournament_id: cup.id })).blockers.length > 0);
    await d.lock(stage.id);
    await d.playBracket(stage.id, right);
    const before = [await bank(), Number(await d.value('select rollover_cents from public.seasons where id = $1', [d.season]))];
    const pre = await act('admin_preview_settlement', { p_tournament_id: cup.id });
    const run = await d.settle(cup.id);
    assert.deepEqual(pre.distribution, run.distribution);
    assert.equal(pre.vip_entrants, 7);
    assert.equal(run.paid_cents + run.carryover_out_cents + run.rollover_cents, run.tier_pool_cents + 777);
    if (!carry) assert.equal(run.carryover_out_cents, 0);
    assert.equal(Number(await d.value('select rollover_cents from public.seasons where id = $1', [d.season])) - before[1], run.rollover_cents);
    assert.equal((await d.settle(cup.id)).already_settled, true);
    assert.equal(await d.value('select coalesce(sum(amount_cents), 0)::int from public.ledger where tournament_id = $1', [cup.id]), run.paid_cents);
  });

it('рассчитанный сезон не принимает новый расчёт турнира', async () => {
  const cup = await d.tournament({ format: 'single_elim', size: 4 });
  await d.lock(cup.stages[0].id);
  await d.playBracket(cup.stages[0].id, await d.bracketPicks(cup.stages[0].id));
  await d.q("update public.seasons set status = 'settled' where id = $1", [d.season]);
  assert.match(await d.error(() => d.settle(cup.id)), /SEASON_ALREADY_SETTLED/);
  const other = await d.tournament({ open: false });
  await d.q('update public.tournaments set season_id = null where id = $1', [other.id]);
  assert.match(await adminFails('update public.tournaments set season_id = $2 where id = $1', [other.id, d.season]), /SEASON_ALREADY_SETTLED/);
});

it('банк турнира: черновик скрыт, право на приз — по первому дедлайну', async () => {
  const cup = await d.tournament();
  const [vip, free] = [await d.player({ plan: 'club' }), await d.player()];
  const pool = (who: string | null) => d.rpc<Any>(who, 'get_tournament_pool', { p_tournament_id: cup.id });
  assert.deepEqual([(await pool(vip)).prize_eligible, (await pool(free)).prize_eligible, (await pool(null)).prize_eligible], [true, false, null]);
  await d.lock(cup.stages[0].id);
  const code = await d.value<string>("select code from public.subscription_plans where level = 'base' and period_months = 1 limit 1");
  await act('admin_grant_subscription', { p_user: free, p_plan_code: code });
  assert.equal((await pool(free)).prize_eligible, false, 'подписка после дедлайна приза не даёт');
  assert.equal((await pool(vip)).prize_eligible, true);
  await d.q("update public.tournaments set status = 'draft' where id = $1", [cup.id]);
  assert.match(await d.fails(null, 'get_tournament_pool', { p_tournament_id: cup.id }), /TOURNAMENT_NOT_FOUND/);
  assert.ok(await act('get_tournament_pool', { p_tournament_id: cup.id }));
});

// ------------------------------------------------------------------ крайние случаи
/** Полная швейцарка на 8 команд: 3-0 — h, проходят b, f, c */
const eight = (field: string[]): [number, string, string][] => {
  const [a, b, c, e, f, g, h, i] = field;
  return [
    [1, h, a], [1, b, i], [1, c, e], [1, f, g], [2, h, c], [2, f, b], [2, a, i], [2, e, g],
    [3, h, f], [3, c, a], [3, b, e], [3, g, i], [4, f, c], [4, b, g], [4, a, e], [5, c, a],
  ];
};
const pairsArg = (stage: string, pairs: (string | null)[][]) => ({ p_stage_id: stage, p_pairs: JSON.stringify(pairs.map(([team_a, team_b], i) => ({ slot: i + 1, team_a, team_b }))) });

it('закрытый этап: старая дата из формы не возвращает дедлайн в будущее', async () => {
  const cup = await d.tournament();
  const [stage] = cup.stages;
  const late = await d.player();
  await d.save(late, stage.id, d.swissPicks(stage, cup.field));
  const form = { p_stage_id: stage.id, p_status: 'locked', p_lock_at: soon(48) };
  await act('admin_set_stage', form);
  await act('admin_set_stage', form);           // «Сохранить» ещё раз на той же карточке
  assert.equal(await d.value('select lock_at <= now() from public.stages where id = $1', [stage.id]), true);
  await d.q("update public.stages set lock_at = lock_at - interval '1 minute' where id = $1", [stage.id]);      // в тесте время стоит
  await act('admin_grant_subscription', { p_user: late, p_plan_code: await d.value<string>("select code from public.subscription_plans where level = 'base' and period_months = 1 limit 1") });
  assert.equal((await d.rpc<Any>(late, 'get_tournament_pool', { p_tournament_id: cup.id })).prize_eligible, false, 'подписка после результатов приза не даёт');
  await act('admin_set_stage', { ...form, p_status: 'open' });
  assert.equal(await d.value('select public.stage_phase($1)', [stage.id]), 'open', 'открыть заново по-прежнему можно');
});

it('старая форма не стирает пришедший джекпот; уменьшить его можно только осознанно', async () => {
  const cup = await d.tournament();
  await d.q('update public.tournaments set carryover_in_cents = 25000 where id = $1', [cup.id]);
  await admin("update public.tournaments set name = 'Новое имя', carryover_in_cents = 0 where id = $1", [cup.id]);
  const jackpot = () => d.value('select carryover_in_cents::int from public.tournaments where id = $1', [cup.id]);
  assert.equal(await jackpot(), 25000);
  const set = (p_expected: number, p_value: number) => ({ p_tournament_id: cup.id, p_expected, p_value });
  assert.match(await actFails('admin_set_jackpot', set(0, 100)), /JACKPOT_CHANGED/);
  assert.match(await actFails('admin_set_jackpot', set(25000, -1)), /BAD_PAYLOAD/);
  assert.match(await d.fails(await d.player(), 'admin_set_jackpot', set(25000, 0)), /FORBIDDEN/);
  await act('admin_set_jackpot', set(25000, 100));
  assert.equal(await jackpot(), 100);
  assert.equal(await d.value("select payload ->> 'from' from public.audit_log where action = 'jackpot_set'"), '25000');
});

it('плей-офф не открывали для прогнозов: расчёт предупреждает, а не считает всё ошибками', async () => {
  const cup = await d.tournament();
  const [stage, po] = cup.stages;
  await d.save(await d.player({ plan: 'club' }), stage.id, d.swissPicks(stage, cup.field));
  await d.lock(stage.id);
  await bySeed(cup);
  await act('advance_tournament_stage', { p_stage_id: stage.id, p_next_lock_at: soon(), p_open_next: false });
  await d.lock(po.id);
  await d.playBracket(po.id, await d.bracketPicks(po.id));
  assert.deepEqual((await act('admin_preview_settlement', { p_tournament_id: cup.id })).blockers.map((b: Any) => [b.code, b.detail]), [['STAGE_NOT_OPENED', po.name]]);
  assert.match(await d.error(() => d.settle(cup.id)), /STAGE_NOT_OPENED/);
  await act('admin_set_stage', { p_stage_id: po.id, p_status: 'locked' });      // осознанно без прогнозов
  assert.equal((await d.settle(cup.id)).ok ?? true, true);
});

it('забытый матч швейцарки не даёт продвинуть этап с неверным посевом', async () => {
  const cup = await d.tournament({ size: 4 });
  const [stage] = cup.stages;
  await d.lock(stage.id);
  const ids = [];
  for (const [r, w, l] of eight(cup.field)) ids.push((await beats(stage, r, w, l))[0].id);
  await act('admin_derive_swiss_results', { p_stage_id: stage.id });
  const next = { p_stage_id: stage.id, p_next_lock_at: soon() };
  const codes = new Set<string>();
  for (const id of ids) codes.add(await d.error(async () => { await d.q('delete from public.swiss_matches where id = $1', [id]); await act('advance_tournament_stage', next); }));
  assert.deepEqual([...codes].sort(), ['SWISS_MATCHES_INCOMPLETE', 'SWISS_RESULTS_MISMATCH'], 'любой пропуск — отказ: либо не хватает матча, либо итог спорит с матчами');
  assert.equal((await act('advance_tournament_stage', next)).phase, 'open');
});

it('забытый сезон можно указать после дедлайна, сменить действующий — нет', async () => {
  const cup = await d.tournament({ format: 'single_elim', size: 4 });
  await d.q('update public.tournaments set season_id = null where id = $1', [cup.id]);
  await d.lock(cup.stages[0].id);
  await d.playBracket(cup.stages[0].id, await d.bracketPicks(cup.stages[0].id));
  assert.match(await d.error(() => d.settle(cup.id)), /SEASON_REQUIRED/);
  await admin('update public.tournaments set season_id = $2 where id = $1', [cup.id, d.season]);
  assert.match(await adminFails('update public.tournaments set season_id = null where id = $1', [cup.id]), /RULES_LOCKED/);
  await d.settle(cup.id);
});

it('замена команды после дедлайна не трогает прогнозы игрока со страховкой в других парах', async () => {
  const cup = await d.tournament({ format: 'single_elim', size: 8 });
  const [stage] = cup.stages;
  const p = await d.player({ plan: 'pro' });
  await d.save(p, stage.id, await d.bracketPicks(stage.id));
  await d.lock(stage.id);
  const [m] = await d.matches(stage.id);
  await d.q("update public.playoff_matches set starts_at = now() + interval '1 hour' where stage_id = $1", [stage.id]);
  await d.rpc(p, 'use_insurance_playoff', { p_match: m.id, p_team: m.team_b });      // только 1/4: дальше прежняя команда
  const pairs = await pairsOf(stage.id);
  const r = await act('admin_set_playoff_pairs', { ...pairsArg(stage.id, [...pairs.slice(0, 3), [pairs[3][0], d.teams[40]]]), p_confirm: true });
  assert.equal(r.cleared, 0);
  assert.equal(await d.value('select count(*)::int from public.playoff_picks pp join public.pickem_entries e on e.id = pp.entry_id where e.user_id = $1', [p]), 7);
});

it('повторное продвижение: ручные пары остаются, сыгранный этап не стирается', async () => {
  const cup = await d.tournament({ format: 'groups_playoffs', size: 4 });
  const [stage, po] = cup.stages;
  await d.lock(stage.id);
  const adv = cup.field.slice(0, 4);
  await d.swissResults(stage, cup.field, adv.map((team_id) => ({ team_id, bucket: 'advance' as Bucket })));
  const next = { p_stage_id: stage.id, p_next_lock_at: soon() };
  assert.equal((await act('advance_tournament_stage', next)).pairs_needed, true);
  const mine = [[adv[0], adv[3]], [adv[1], adv[2]]];
  await act('admin_set_playoff_pairs', pairsArg(po.id, mine));
  await act('advance_tournament_stage', { ...next, p_open_next: false });
  assert.deepEqual(await pairsOf(po.id), mine);
  await act('admin_set_stage', { p_stage_id: po.id, p_status: 'locked' });
  await d.playBracket(po.id, await d.bracketPicks(po.id));
  assert.match(await actFails('advance_tournament_stage', next), /NEXT_STAGE_HAS_RESULTS/);
  assert.ok((await d.matches(po.id)).every((m) => m.winner));
});

it('первый дедлайн — у первого этапа: черновая дата плей-офф права на приз не отнимает', async () => {
  const cup = await d.tournament();
  await d.q("update public.stages set lock_at = now() + interval '9 days' where id = $1", [cup.stages[0].id]);
  await d.q("update public.stages set lock_at = now() - interval '1 day' where id = $1", [cup.stages[1].id]);
  const p = await d.player();
  await act('admin_grant_subscription', { p_user: p, p_plan_code: await d.value<string>("select code from public.subscription_plans where level = 'base' and period_months = 1 limit 1") });
  await d.save(p, cup.stages[0].id, d.swissPicks(cup.stages[0], cup.field));
  const pool = await d.rpc<Any>(p, 'get_tournament_pool', { p_tournament_id: cup.id });
  assert.deepEqual([pool.prize_eligible, pool.vip_entrants], [true, 1]);
});

it('команды в паре поменяли местами: счёт переворачивается, дальше ничего не стирается', async () => {
  const cup = await d.tournament({ format: 'single_elim', size: 4 });
  const [stage] = cup.stages;
  await d.lock(stage.id);
  await d.playBracket(stage.id, await d.bracketPicks(stage.id));
  const [a, b] = await pairsOf(stage.id);
  await act('admin_set_playoff_pairs', { ...pairsArg(stage.id, [[a[1], a[0]], b]), p_confirm: true });
  const ms = await d.matches(stage.id);
  assert.deepEqual([ms[0].winner, ms[0].score_a, ms[0].score_b, ms[2].winner], [a[0], 1, 2, a[0]]);
  // а замена проигравшей команды — это уже другой матч
  await act('admin_set_playoff_pairs', { ...pairsArg(stage.id, [[d.teams[40], a[0]], b]), p_confirm: true });
  assert.equal((await d.matches(stage.id))[0].winner, null);
});

it('мейджор с плей-офф на 4 команды не создать: из третьего этапа выходят 8', async () => {
  const create = (size: number) => admin("insert into public.tournaments (season_id, slug, name, starts_at, ends_at, format, playoff_size) values ($1, $2, $2, now(), now() + interval '9 days', 'major', $3) returning id", [d.season, `major-${size}`, size]);
  assert.match(await d.error(() => create(4)), /MAJOR_PLAYOFF_SIZE/);
  for (const size of [8, 16]) assert.equal((await create(size)).length, 1);
});

it('вопрос в рассчитанный турнир не добавить', async () => {
  const cup = await d.tournament({ format: 'single_elim', size: 4 });
  await d.lock(cup.stages[0].id);
  await d.playBracket(cup.stages[0].id, await d.bracketPicks(cup.stages[0].id));
  await d.settle(cup.id);
  assert.match(await adminFails("insert into public.bonus_questions (tournament_id, prompt, points, lock_at) values ($1, 'Поздно', 5, now() + interval '1 day')", [cup.id]), /TOURNAMENT_SETTLED/);
});

it('турнир со взносом подписки удаляется, взнос остаётся за сезоном', async () => {
  await d.q('update public.club_settings set pool_contribution_pct = 30 where id = 1');
  const cup = await d.tournament();
  const payment = await d.value("insert into public.subscription_payments (user_id, plan_id, provider, provider_ref, amount_cents, currency, period_start, period_end) select $1, id, 'pay-a', 'c-1', 1000, 'USD', now(), now() + interval '1 month' from public.subscription_plans limit 1 returning id", [await d.player()]);
  await d.q('delete from public.pool_contributions');
  await d.q('insert into public.pool_contributions (payment_id, tournament_id, season_id, amount_cents) values ($1, $2, null, 300)', [payment, cup.id]);
  assert.equal((await act('admin_delete_tournament', { p_tournament_id: cup.id })).ok, true);
  assert.deepEqual(await d.q('select tournament_id, season_id, amount_cents::int as cents from public.pool_contributions'), [{ tournament_id: null, season_id: d.season, cents: 300 }]);
});

it('итоги швейцарки изменили после сборки плей-офф: предпросмотр просит проверить состав', async () => {
  const cup = await d.tournament();
  const [stage, po] = cup.stages;
  await d.lock(stage.id);
  await bySeed(cup);
  await act('advance_tournament_stage', { p_stage_id: stage.id, p_next_lock_at: soon() });
  const warnings = async () => (await act('admin_preview_settlement', { p_tournament_id: cup.id })).warnings;
  assert.deepEqual(await warnings(), []);
  await d.save(await d.player(), po.id, await d.bracketPicks(po.id));
  await d.swissResults(stage, cup.field, d.swissPicks(stage, [...cup.field].reverse()));
  assert.deepEqual(await warnings(), [{ code: 'NEXT_STAGE_TEAMS_DIFFER', detail: po.name }]);
});

// ------------------------------------------------------------------ две вкладки админки
it('старая вкладка не стирает итоги и состав, внесённые с другого устройства', async () => {
  const cup = await d.tournament();
  const [stage] = cup.stages;
  const roster = [...cup.field];
  const swapped = [roster[1], roster[0], ...roster.slice(2)];
  await act('admin_set_stage_teams', { p_stage_id: stage.id, p_team_ids: swapped, p_expected: roster });
  assert.deepEqual(await seeds(stage.id), swapped);
  assert.match(await actFails('admin_set_stage_teams', { p_stage_id: stage.id, p_team_ids: roster, p_expected: roster }), /DATA_CHANGED/);
  assert.match(await actFails('admin_set_stage_teams', { p_stage_id: stage.id, p_team_ids: roster, p_expected: roster.slice(1) }), /DATA_CHANGED/);
  await act('admin_set_stage_teams', { p_stage_id: stage.id, p_team_ids: roster });      // без проверки — как раньше

  await d.lock(stage.id);
  const result = (n: number) => cup.field.slice(0, n).map((team_id) => ({ team_id, bucket: 'eliminated' }));
  const put = (now: Any[], seen?: Any[]) => ({ p_stage_id: stage.id, p_results: JSON.stringify(now), ...(seen ? { p_expected: JSON.stringify(seen) } : {}) });
  await act('admin_set_swiss_results', put(result(3), []));
  assert.match(await actFails('admin_set_swiss_results', put(result(1), [])), /DATA_CHANGED/);
  assert.match(await actFails('admin_set_swiss_results', put(result(1), [...result(2), { team_id: cup.field[2], bucket: 'advance' }])), /DATA_CHANGED/);
  assert.equal(await d.value('select count(*)::int from public.swiss_results where stage_id = $1', [stage.id]), 3);
  await act('admin_set_swiss_results', put(result(4), result(3).reverse()));
  await act('admin_set_swiss_results', put(result(2)));
  assert.equal(await d.value('select count(*)::int from public.swiss_results where stage_id = $1', [stage.id]), 2);
});

it('предпросмотр рассчитанного турнира показывает начисленное, даже если защиту ранга выключили', async () => {
  const cup = await d.tournament({ format: 'single_elim', size: 4 });
  const [stage] = cup.stages;
  const best = await d.bracketPicks(stage.id);
  const other = await d.bracketPicks(stage.id, (m) => (m.round === 2 ? 1 : 0));
  const users = [await d.player({ plan: 'club' }), await d.player({ plan: 'club', months: 9 }), await d.player({ plan: 'club' }), await d.player()];
  for (const [i, u] of users.entries()) await d.save(u, stage.id, i === 1 || i === 2 ? other : best);
  await d.lock(stage.id);
  await d.playBracket(stage.id, best);
  const view = async () => { const p = await act('admin_preview_settlement', { p_tournament_id: cup.id }); return { d: p.distribution, v: p.vip_entrants, pool: p.tier_pool_cents, s: p.shields, n: p.non_club, b: p.beyond_five, f: p.five_error_count }; };
  const before = await view();
  assert.ok(before.s >= 1, 'щит ранга сработает');
  await d.settle(cup.id);
  assert.deepEqual(await view(), before, 'расчёт ничего не меняет');
  await d.q('update public.tenure_tiers set shields_per_season = 0');
  assert.deepEqual(await view(), before, 'настройка рангов прошлое не переписывает');
});

it('ответил только на вопрос: в живом рейтинге есть, как и в расчёте', async () => {
  const cup = await d.tournament({ format: 'single_elim', size: 4 });
  const [stage] = cup.stages;
  const q = await d.value<string>("insert into public.bonus_questions (tournament_id, prompt, points, lock_at) values ($1, 'Кто станет MVP?', 5, now() + interval '1 day') returning id", [cup.id]);
  const option = await d.value<string>("insert into public.bonus_options (question_id, label) values ($1, 'Он') returning id", [q]);
  const [full, onlyBonus, other] = [await d.player({ plan: 'club' }), await d.player(), await d.player()];
  await d.save(full, stage.id, await d.bracketPicks(stage.id));
  await d.rpc(onlyBonus, 'submit_bonus_answers', { p_tournament_id: cup.id, p_answers: JSON.stringify([{ question_id: q, option_id: option }]) });
  const league = (await d.rpc<Any>(full, 'create_league', { p_name: 'Своя лига', p_private: true, p_scoring: 'points' })).id;
  const live = async (who: string, p_league_id: string | null = null) => (await d.rpc<Any>(who, 'get_live_score', { p_tournament_id: cup.id, p_league_id }));
  assert.equal((await live(onlyBonus)).rows.length, 0, 'до дедлайна таблица пуста');
  await d.lock(stage.id);
  await d.playBracket(stage.id, await d.bracketPicks(stage.id));
  await act('admin_clear_stage_results', { p_stage_id: stage.id }).catch(() => undefined);
  await d.q("update public.bonus_questions set correct_option_id = $2, lock_at = now() - interval '1 hour' where id = $1", [q, option]);
  const me = (await live(onlyBonus)).me;
  assert.deepEqual([me.correct, me.alive, me.missed, Number(me.points) > 0], [0, 0, (await d.matches(stage.id)).length, true]);
  assert.equal((await live(other)).me, null);
  assert.deepEqual((await live(full, league)).rows.map((r: Any) => r.user_id), [full], 'в лиге — только её участники');
});
