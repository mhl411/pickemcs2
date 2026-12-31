import test from 'node:test';
import assert from 'node:assert/strict';
import type { PlayoffMatch, ResultBucket, Stage, SwissMatch, TournamentBundle } from '../../src/lib/types';
import {
  advanceDiff, badScore, bucketOf, changes, finalBestOf, hasMatchTime, laterResults, localBlockers, matchDoubts, mergeMarks, mergePairs, mergeRoster, mismatches,
  moved, pairsPending, rebase, resultsAllowed, rulesLocked, seriesWinner, slugify, slugOk, stageComplete,
} from '../../src/admin/tournaments/logic';

const HOUR = 3_600_000;
const at = (h: number) => new Date(Date.now() + h * HOUR).toISOString();
const stage = (p: Partial<Stage> = {}): Stage => ({ id: 's1', tournament_id: 't', ord: 1, kind: 'swiss', variant: 'swiss', name: 'Swiss', lock_at: at(-1), status: 'open', team_count: 8, slots_30: 1, slots_adv: 3, slots_03: 1, ...p });
const sm = (a: string, b: string, winner: string | null, p: Partial<SwissMatch> = {}): SwissMatch => ({ id: `${a}${b}${p.round ?? 1}`, stage_id: 's1', round: 1, pool: '0:0', ord: 0, team_a: a, team_b: b, score_a: null, score_b: null, best_of: 3, winner, ...p });
const pm = (round: number, slot: number, a: string | null, b: string | null, winner: string | null = null, p: Partial<PlayoffMatch> = {}): PlayoffMatch => ({ id: `r${round}s${slot}`, stage_id: 's2', round, slot, team_a: a, team_b: b, winner, score_a: null, score_b: null, ...p });
const bundle = (p: Partial<TournamentBundle> = {}): TournamentBundle => ({ tournament: { season_id: 'se' } as TournamentBundle['tournament'], stages: [], stageTeams: [], swissResults: [], matches: [], swissMatches: [], questions: [], ...p });

test('отправляется только изменённое', () => {
  const base = { name: 'A', status: 'live', starts_at: '2027-01-01T10:00:00+00:00', tier_pcts: [40, 25], logo_url: null as string | null };
  assert.deepEqual(changes(base, { name: 'A', starts_at: '2027-01-01T10:00:00.000Z', tier_pcts: [40, 25], logo_url: null }), {});
  assert.deepEqual(changes(base, { tier_pcts: [40, 20], logo_url: 'https://x' }), { tier_pcts: [40, 20], logo_url: 'https://x' });
  assert.deepEqual(changes({ logo_url: 'x' as string | null }, { logo_url: null }), { logo_url: null });
});

test('правка поверх данных, которые тем временем сменились', () => {
  type Row = { name: string; status: string; tier_pcts: number[]; rtp_bps: number };
  const was: Row = { name: 'A', status: 'upcoming', tier_pcts: [40, 25, 5], rtp_bps: 9000 };
  const stay = { v: {}, clash: false };
  // чужое изменение в другом поле правку не трогает
  assert.deepEqual(rebase(was, { name: 'B' }, { ...was, status: 'live' }), { v: { name: 'B' }, clash: false });
  // в списке — только свои места: чужая доля соседнего тира цела
  assert.deepEqual(rebase(was, { tier_pcts: [40, 25, 4] }, { ...was, tier_pcts: [30, 25, 5] }), { v: { tier_pcts: [30, 25, 4] }, clash: true });
  // то же поле: статус берётся с сервера, остальное — поверх нового
  assert.deepEqual(rebase(was, { status: 'draft', rtp_bps: 9500 }, { ...was, status: 'live', rtp_bps: 9200 }, { drop: ['status'] }), { v: { rtp_bps: 9500 }, clash: true });
  assert.deepEqual(rebase(was, { status: 'draft' }, { ...was, status: 'live' }, { drop: ['status'] }), stay);
  // на сервере уже то, что ввели
  assert.deepEqual(rebase(was, { status: 'live' }, { ...was, status: 'live' }, { drop: ['status'] }), stay);
  // поле закрылось: его правка не уходит вместе с другими
  assert.deepEqual(rebase(was, { rtp_bps: 9500, name: 'B' }, was, { locked: ['rtp_bps'] }), { v: { name: 'B' }, clash: false });
  // сохранили 9500, а пока сервер отвечал, набрали 9600
  assert.deepEqual(rebase(was, { rtp_bps: 9600 }, { ...was, rtp_bps: 9500 }, { drop: ['rtp_bps'], sent: { rtp_bps: 9500 } }), { v: { rtp_bps: 9600 }, clash: false });
  assert.equal(moved(was, { ...was, name: 'B' }, ['tier_pcts']), false);
  assert.equal(moved(was, { ...was, tier_pcts: [30, 25, 5] }, ['tier_pcts']), true);
  assert.equal(moved({ lock_at: '2027-01-01T10:00:00+00:00' }, { lock_at: '2027-01-01T10:00:00.000Z' }, ['lock_at']), false);
});

test('адрес из названия', () => {
  assert.equal(slugify('Кубок СНГ 2027'), 'kubok-sng-2027');
  assert.equal(slugify('  IEM — Kraków #1 '), 'iem-krakow-1');
  assert.ok(slugOk(slugify('x'.repeat(47) + ' y z')));
  assert.equal(slugOk(slugify('??')), false);
});

test('победитель серии — только когда она закончена', () => {
  assert.equal(seriesWinner(1, 0, 3), null);
  assert.equal(seriesWinner(2, 1, 3), 'a');
  assert.equal(seriesWinner(0, 2, 3), 'b');
  assert.equal(seriesWinner(2, 1, 5), null);
  assert.equal(seriesWinner(2, 3, 5), 'b');
  assert.equal(seriesWinner(1, 1, 3), null);
  assert.equal(seriesWinner(2, null, 3), null);
  assert.equal(seriesWinner(1, 0, 1), 'a');
  assert.equal(seriesWinner(7, 13, 1), 'b');
  assert.equal(seriesWinner(16, 14, 1), 'a');
  assert.equal(seriesWinner(13, 12, 1), null);
  assert.equal(seriesWinner(7, 9, 1), null);
});

test('невозможный счёт', () => {
  assert.equal(badScore(3, 1, 3), true);
  assert.equal(badScore(2, 2, 3), true);
  assert.equal(badScore(3, 3, 5), true);
  assert.equal(badScore(2, 2, 5), false);
  assert.equal(badScore(13, 7, 1), false);
  assert.equal(badScore(null, null, 3), false);
});

test('формат финала виден по счёту, иначе — по формату турнира', () => {
  assert.equal(finalBestOf({ format: 'major' }, undefined), 5);
  assert.equal(finalBestOf({ format: 'single_elim' }, undefined), 3);
  assert.equal(finalBestOf({ format: 'single_elim' }, pm(3, 1, 'a', 'b', 'a', { score_a: 3, score_b: 1 })), 5);
  assert.equal(finalBestOf({ format: 'major' }, pm(3, 1, 'a', 'b', 'a', { score_a: 2, score_b: 1 })), 3);
  // 2:1 без победителя: в Bo3 он отметился бы сам
  assert.equal(finalBestOf({ format: 'single_elim' }, pm(3, 1, 'a', 'b', null, { score_a: 2, score_b: 1 })), 5);
  assert.equal(finalBestOf({ format: 'single_elim' }, pm(3, 1, 'a', 'b', null, { score_a: 1, score_b: 0 })), 3);
  // выбор админа важнее, пока его не опровергает счёт
  assert.equal(finalBestOf({ format: 'single_elim' }, pm(3, 1, 'a', 'b', null, { score_a: 1, score_b: 0 }), 5), 5);
  assert.equal(finalBestOf({ format: 'major' }, pm(3, 1, 'a', 'b', 'a', { score_a: 2, score_b: 1 }), 5), 5);
  assert.equal(finalBestOf({ format: 'major' }, pm(3, 1, 'a', 'b', 'a', { score_a: 3, score_b: 1 }), 3), 5);
});

test('чужие изменения и свои правки не стирают друг друга', () => {
  // состав: другой админ добавил c, свои правки — убрать b и добавить x
  assert.deepEqual(mergeRoster(['a', 'b'], ['a', 'x'], ['a', 'b', 'c']), ['a', 'c', 'x']);
  assert.deepEqual(mergeRoster([], ['x'], ['a', 'x']), ['a', 'x']);
  assert.deepEqual(mergeRoster(['a'], ['x', 'a'], ['x', 'a']), ['x', 'a']);
  // итоги: своя отметка — только у a, остальное из базы; снятая отметка остаётся снятой
  const merge = mergeMarks(['a', 'b', 'c']);
  assert.deepEqual(merge({}, { a: '3-0' }, { a: 'advance', b: '0-3' }), { a: '3-0', b: '0-3' });
  assert.deepEqual(merge({ a: '3-0', b: 'advance' }, { b: 'advance' }, { a: '3-0', b: 'eliminated', c: '0-3' }), { b: 'eliminated', c: '0-3' });
  // пары: команда из своей правки уже стоит в другой паре — меняются местами
  assert.deepEqual(mergePairs([['', ''], ['', '']], [['a', ''], ['', '']], [['', ''], ['a', 'b']]), [['a', ''], ['', 'b']]);
  assert.deepEqual(mergePairs([['a', 'b'], ['c', 'd']], [['c', 'b'], ['a', 'd']], [['c', 'b'], ['a', 'd']]), [['c', 'b'], ['a', 'd']]);
});

test('пары плей-офф расставлены не все — это не расхождение с итогами', () => {
  const next = stage({ id: 's2', kind: 'playoffs' });
  const d = { missing: ['b'], extra: [], invited: [], full: false };
  assert.equal(pairsPending(next, d), true);
  assert.equal(pairsPending(next, { ...d, extra: ['c'] }), false);
  assert.equal(pairsPending(next, { ...d, full: true }), false);
  assert.equal(pairsPending(stage(), d), false);
});

test('правила закрыты и результаты разрешены с дедлайна первого этапа', () => {
  assert.equal(rulesLocked([stage({ lock_at: at(1) })]), false);
  assert.equal(rulesLocked([stage()]), true);
  assert.equal(rulesLocked([stage({ status: 'draft' })]), false);
  assert.equal(resultsAllowed(stage({ lock_at: at(1) })), false);
  assert.equal(resultsAllowed(stage({ lock_at: at(1), status: 'locked' })), true);
  assert.equal(resultsAllowed(stage({ status: 'draft' })), true);
  assert.equal(resultsAllowed(stage({ status: 'draft', lock_at: at(1) })), false);
});

test('итог команды и расхождение с матчами', () => {
  assert.equal(bucketOf({ w: 3, l: 0 }), '3-0');
  assert.equal(bucketOf({ w: 3, l: 2 }), 'advance');
  assert.equal(bucketOf({ w: 0, l: 3 }), '0-3');
  assert.equal(bucketOf({ w: 2, l: 3 }), 'eliminated');
  assert.equal(bucketOf({ w: 2, l: 2 }), null);
  const ms = [1, 2, 3].map((round) => sm('a', `x${round}`, 'a', { round }));
  assert.deepEqual(mismatches(stage(), [{ team_id: 'a', bucket: 'advance' }, { team_id: 'x1', bucket: '3-0' }], ms), [{ team_id: 'a', actual: '3-0' }]);
  assert.deepEqual(mismatches(stage({ variant: 'groups' }), [{ team_id: 'a', bucket: 'eliminated' }], ms), []);
});

test('этап полон, только если корзины заполнены ровно', () => {
  const s = stage();
  const res = (buckets: ResultBucket[]) => bundle({ swissResults: buckets.map((bucket, i) => ({ stage_id: 's1', team_id: `t${i}`, bucket })) });
  assert.equal(stageComplete(res(['3-0', 'advance', 'advance', 'advance', '0-3', 'eliminated', 'eliminated', 'eliminated']), s), true);
  assert.equal(stageComplete(res(['3-0', '3-0', 'advance', 'advance', '0-3', 'eliminated', 'eliminated', 'eliminated']), s), false);
  assert.equal(stageComplete(res(['3-0', 'advance', 'advance', 'advance', '0-3', 'eliminated', 'eliminated']), s), false);
  assert.equal(stageComplete(bundle(), stage({ id: 's2', kind: 'playoffs' })), false);
});

test('состав следующего этапа против итогов', () => {
  const s = stage({ status: 'settled' });
  const next = stage({ id: 's2', ord: 2, team_count: 4, status: 'draft' });
  const b = bundle({
    stages: [s, next],
    stageTeams: [...['a', 'b', 'c', 'd'].map((team_id, i) => ({ stage_id: 's1', team_id, seed: i + 1 })), ...['inv', 'a', 'c'].map((team_id, i) => ({ stage_id: 's2', team_id, seed: i + 1 }))],
    swissResults: [{ stage_id: 's1', team_id: 'a', bucket: '3-0' }, { stage_id: 's1', team_id: 'b', bucket: 'advance' }, { stage_id: 's1', team_id: 'c', bucket: 'eliminated' }],
  });
  assert.deepEqual(advanceDiff(b, s, next), { missing: ['b'], extra: ['c'], invited: ['inv'], full: false });
});

test('сколько результатов сбросит смена победителя', () => {
  const ms = [pm(1, 1, 'a', 'b', 'a'), pm(1, 2, 'c', 'd', 'c'), pm(2, 1, 'a', 'c', 'a'), pm(3, 1, 'a', null, null, { score_a: 1, score_b: 0 })];
  assert.deepEqual(laterResults(ms, ms[0]).map((m) => m.id), ['r2s1', 'r3s1']);
  assert.deepEqual(laterResults(ms, ms[2]).map((m) => m.id), ['r3s1']);
  assert.deepEqual(laterResults([pm(1, 1, 'a', 'b', 'a'), pm(2, 1, 'a', null)], pm(1, 1, 'a', 'b', 'a')), []);
});

test('подозрительный матч: повтор пары, занятая команда, чужой пул', () => {
  const list = [sm('a', 'b', 'a'), sm('c', 'd', 'c')];
  assert.deepEqual(matchDoubts(stage(), list, { round: 1, pool: '0:0', team_a: 'a', team_b: 'e' }).busy, ['a']);
  assert.deepEqual(matchDoubts(stage(), list, { round: 2, pool: '1:0', team_a: 'a', team_b: 'c' }), { busy: [], repeat: false, pool: [] });
  assert.deepEqual(matchDoubts(stage(), list, { round: 2, pool: '1:0', team_a: 'b', team_b: 'a' }), { busy: [], repeat: true, pool: [{ team_id: 'b', record: '0:1' }] });
  assert.deepEqual(matchDoubts(stage(), list, { id: list[0].id, round: 1, pool: '0:0', team_a: 'a', team_b: 'b' }), { busy: [], repeat: false, pool: [] });
  assert.deepEqual(matchDoubts(stage({ variant: 'groups' }), list, { round: 1, pool: 'A', team_a: 'a', team_b: 'c' }), { busy: [], repeat: false, pool: [] });
});

test('база без миграции 0025: время матчей и свои препятствия расчёта', () => {
  assert.equal(hasMatchTime(bundle({ matches: [pm(1, 1, null, null)] })), false);
  assert.equal(hasMatchTime(bundle({ matches: [pm(1, 1, null, null, null, { starts_at: null })] })), true);
  const b = bundle({ tournament: { season_id: null } as TournamentBundle['tournament'], stages: [stage(), stage({ id: 's2', ord: 2, kind: 'playoffs', name: 'Playoffs', lock_at: at(2) })], matches: [pm(1, 1, 'a', 'b')] });
  assert.deepEqual(localBlockers(b), [
    { code: 'SEASON_REQUIRED', detail: null },
    { code: 'STAGES_NOT_LOCKED', detail: 'Playoffs' },
    { code: 'SWISS_RESULTS_INCOMPLETE', detail: 'Swiss' },
    { code: 'PLAYOFF_RESULTS_INCOMPLETE', detail: 'Playoffs' },
  ]);
});
