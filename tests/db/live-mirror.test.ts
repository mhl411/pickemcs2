/*
 * Живой счёт и монета: база (миграция 0022) и её зеркало в браузере (src/features/pickem/live.ts)
 * обязаны совпадать на каждом шаге турнира, а в конце — с расчётом settle_tournament.
 * Прогнозы и результаты случайные, но повторяемые: меняйте SEED, чтобы проверить другой турнир.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb, type TestTournament } from './harness';
import { coinOf, liveScore } from '../../src/features/pickem/live';

const SEED = Number(process.env.SEED ?? 7);
const d = await openDb();
const players: string[] = [];
for (let i = 0; i < 8; i++) players.push(await d.player({ plan: i < 4 ? 'club' : undefined }));
if (d.teams.length < 40) {
  await d.q("insert into public.teams (name, tag) select 'Запасная ' || i, 'R' || i from generate_series(1, 24) i");
  d.teams = (await d.q('select id from public.teams order by name')).map((x) => x.id);
}

let seed = SEED >>> 0;
const rnd = () => {
  seed = (seed + 0x6d2b79f5) >>> 0;
  let t = Math.imul(seed ^ (seed >>> 15), seed | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const shuffle = <T,>(x: T[]): T[] => x.map((v) => [rnd(), v] as const).sort((a, b) => a[0] - b[0]).map((p) => p[1]);

type Any = Record<string, any>;
const closed = (s: Any) => ['locked', 'finished'].includes(s.phase);

async function bundle(id: string): Promise<any> {
  const tournament = await d.one('select * from public.tournaments where id = $1', [id]);
  const stages = await d.q('select s.*, public.stage_phase(s.id) as phase from public.stages s where tournament_id = $1 order by ord', [id]);
  const by = (table: string) => d.q(`select * from public.${table} where stage_id = any ($1)`, [stages.map((s) => s.id)]);
  return {
    tournament, stages, stageTeams: await by('stage_teams'), swissResults: await by('swiss_results'), matches: await by('playoff_matches'),
    swissMatches: await by('swiss_matches'), questions: await d.q('select * from public.bonus_questions where tournament_id = $1', [id]),
  };
}
async function entry(id: string, user: string) {
  const [e] = await d.q('select id from public.pickem_entries where tournament_id = $1 and user_id = $2', [id, user]);
  if (!e) return { swiss: [], playoffs: [], bonus: [] } as any;
  return {
    swiss: await d.q('select stage_id, team_id, bucket from public.swiss_picks where entry_id = $1', [e.id]),
    playoffs: await d.q('select match_id, team_id from public.playoff_picks where entry_id = $1', [e.id]),
    bonus: await d.q('select question_id, option_id from public.bonus_answers where entry_id = $1', [e.id]),
  } as any;
}
const season = await d.one('select * from public.seasons where id = $1', [d.season]);
const scoring: any = { ...season, stage_multipliers: season.stage_multipliers.map(Number) };
for (const k of Object.keys(scoring)) if (/^pts_|_multiplier$/.test(k)) scoring[k] = Number(scoring[k]);

/** Все игроки: счёт, место и монета сервера против зеркала */
async function compare(cup: TestTournament, step: string) {
  const b = await bundle(cup.id);
  const board = await d.rpc<Any>(players[0], 'get_live_score', { p_tournament_id: cup.id, p_limit: 200 });
  for (const user of players) {
    const e = await entry(cup.id, user);
    const mine = liveScore(b, e, scoring, closed as any);
    const row = board.rows.find((r: Any) => r.user_id === user);
    if (b.stages.some(closed)) {
      assert.equal(!!row, !!mine, `${step}: строка в таблице`);
      if (row && mine) assert.deepEqual([Number(row.points), row.correct, row.alive, row.missed], [mine.points, mine.correct, mine.alive, mine.missed], `${step}: счёт`);
    } else assert.equal(board.rows.length, 0, `${step}: до дедлайна таблица пуста`);
    const [server] = await d.rpc<Any[]>(user, 'get_coins', { p_tournament_id: cup.id });
    const coin = coinOf(b, e, scoring, closed as any);
    const brief = (c: Any) => [c.level, c.done, c.total, c.silver_at, c.gold_at, ...c.tasks.map((t: Any) => [t.key, t.stage_id, t.round, t.need, t.total, t.have, t.state].join('|'))];
    assert.deepEqual(brief(server), brief(coin), `${step}: монета`);
  }
  return board;
}

/** Случайный прогноз; каждый четвёртый заполняет не всё, а первый игрок — всегда целиком */
async function predict(stage: Any, field: string[]) {
  for (const [i, user] of players.entries()) {
    if (i === players.length - 1) continue;          // последний отвечает только на вопрос
    const partial = i > 0 && rnd() < 0.25;
    let picks: any[] = stage.kind === 'swiss' ? d.swissPicks(stage, shuffle(field)) : await d.bracketPicks(stage.id, () => (rnd() < 0.5 ? 0 : 1));
    if (partial) picks = stage.kind === 'swiss' ? picks.slice(0, 4) : picks.filter((_, k) => k < 2);
    await d.save(user, stage.id, picks);
  }
}

async function playSwiss(cup: TestTournament, stage: Any, field: string[]): Promise<string[]> {
  const rec = new Map(field.map((t) => [t, { w: 0, l: 0 }]));
  for (let round = 1; round <= 5; round++) {
    const pools = new Map<string, string[]>();
    for (const [team, r] of rec) if (r.w < 3 && r.l < 3) pools.set(`${r.w}:${r.l}`, [...(pools.get(`${r.w}:${r.l}`) ?? []), team]);
    for (const [pool, list] of pools)
      for (let i = 0, s = shuffle(list); i + 1 < s.length; i += 2) {
        const winner = rnd() < 0.5 ? s[i] : s[i + 1];
        await d.q('insert into public.swiss_matches (stage_id, round, pool, ord, team_a, team_b, score_a, score_b, winner) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
          [stage.id, round, pool, i / 2, s[i], s[i + 1], winner === s[i] ? 13 : 5, winner === s[i] ? 5 : 13, winner]);
        for (const team of [s[i], s[i + 1]]) rec.get(team)![team === winner ? 'w' : 'l']++;
      }
    await compare(cup, `${stage.name}, раунд ${round}`);
  }
  await d.rpc(d.admin, 'admin_derive_swiss_results', { p_stage_id: stage.id });
  return field.filter((t) => rec.get(t)!.w === 3);
}

for (const [format, size, tasks] of [['swiss_playoffs', 8, 7], ['major', 8, 11], ['groups_playoffs', 8, 7], ['single_elim', 16, 6]] as const)
  test(`${format}, ${size}: живой счёт и монета совпадают с базой до самого расчёта`, async () => {
    const cup = await d.tournament({ format, size });
    const question = await d.value('insert into public.bonus_questions (tournament_id, ord, prompt, points, lock_at) values ($1, 1, $2, 5, now() + interval \'1 day\') returning id', [cup.id, 'MVP']);
    const options = [];
    for (const label of ['A', 'B']) options.push(await d.value('insert into public.bonus_options (question_id, label, ord) values ($1, $2, 1) returning id', [question, label]));

    let field = cup.field;
    for (const [i, stage] of cup.stages.entries()) {
      await predict(stage, field);
      if (!i) for (const user of players) await d.rpc(user, 'submit_bonus_answers', { p_tournament_id: cup.id, p_answers: JSON.stringify([{ question_id: question, option_id: options[rnd() < 0.5 ? 0 : 1] }]) });
      const before = await compare(cup, `${stage.name} открыт`);
      if (!i) assert.equal(before.phase, 'before');
      await d.lock(stage.id);
      await d.q("update public.bonus_questions set lock_at = now() - interval '1 hour' where id = $1", [question]);
      if (stage.kind === 'playoffs') {
        for (const m of await d.matches(stage.id)) {
          const now = await d.one('select * from public.playoff_matches where id = $1', [m.id]);
          await d.winner(m.id, rnd() < 0.5 ? now.team_a : now.team_b);
          await compare(cup, `${stage.name}, раунд ${m.round}, пара ${m.slot}`);
        }
        continue;
      }
      let through: string[];
      if (stage.variant === 'swiss') through = await playSwiss(cup, stage, field);
      else {
        // 4 группы по 4: каждый с каждым, проходят двое. Из матчей база узнаёт группы и расставляет пары плей-офф
        const wins = new Map(field.map((x) => [x, 0]));
        for (let g = 0; g < 4; g++)
          for (let a = 0; a < 4; a++)
            for (let b = a + 1; b < 4; b++) {
              const [x, y] = [field[g * 4 + a], field[g * 4 + b]];
              await d.q('insert into public.swiss_matches (stage_id, round, pool, ord, team_a, team_b, score_a, score_b, winner) values ($1, 1, $2, $3, $4, $5, 13, 5, $4)', [stage.id, 'ABCD'[g], a * 4 + b, x, y]);
              wins.set(x, wins.get(x)! + 1);
            }
        through = shuffle(field.filter((x) => wins.get(x)! >= 2));
        await d.swissResults(stage, field, through.map((team_id) => ({ team_id, bucket: 'advance' })));
      }
      await compare(cup, `${stage.name}, итоги внесены`);
      const next = cup.stages[i + 1];
      const need = next.kind === 'playoffs' ? size : 16;
      const invited = shuffle(d.teams.filter((t) => !field.includes(t))).slice(0, need - through.length);
      await d.rpc(d.admin, 'advance_tournament_stage', { p_stage_id: stage.id, p_invited: invited, p_next_lock_at: new Date(Date.now() + 86_400_000).toISOString(), p_open_next: true });
      field = [...through, ...invited];
    }

    await d.q('update public.bonus_questions set correct_option_id = $2 where id = $1', [question, options[0]]);
    const last = await compare(cup, 'бонус подведён');
    await d.settle(cup.id);
    const scores = await d.q('select * from public.entry_scores where tournament_id = $1', [cup.id]);
    const final = await d.rpc<Any>(null, 'get_live_score', { p_tournament_id: cup.id, p_limit: 200 });
    assert.equal(final.phase, 'final');
    assert.deepEqual(final.rows, last.rows, 'после расчёта таблица та же');
    for (const r of final.rows) {
      const s = scores.find((x) => x.user_id === r.user_id)!;
      assert.deepEqual([Number(r.points), r.correct, r.missed], [Number(s.raw_points), s.correct_slots, s.mistakes], 'живой счёт равен расчёту турнира');
    }
    const [coin] = await d.rpc<Any[]>(players[0], 'get_coins', { p_tournament_id: cup.id });
    assert.equal(coin.total, tasks, 'число заданий монеты');
  });
