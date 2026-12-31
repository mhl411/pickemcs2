import test from 'node:test';
import assert from 'node:assert/strict';
import type { PlayoffMatch } from '../../src/lib/types';
import { bucketOfSlotId, emptySlots, filledCount, findTeam, matchTeams, picksFromList, picksToPayload, placeTeam, removeTeam, setWinner, slotsFromPicks, slotsToPayload, totalSlots, DEFAULT_CFG, type SwissSlots, picksSign, prunePicks, swissSign } from '../../src/features/pickem/model';

const fill = (...teams: string[]): SwissSlots => teams.reduce((s, t, i) => placeTeam(s, t, i < 2 ? '3-0' : i < 8 ? 'advance' : '0-3')!, emptySlots());

test('пустая швейцарка — 2 / 6 / 2', () => {
  const s = emptySlots();
  assert.deepEqual([s['3-0'].length, s.advance.length, s['0-3'].length], [2, 6, 2]);
  assert.equal(totalSlots(DEFAULT_CFG), 10);
  assert.equal(filledCount(s), 0);
});

test('команда встаёт в первый свободный слот, исходная сетка не меняется', () => {
  const a = emptySlots();
  const b = placeTeam(a, 'navi', 'advance')!;
  assert.equal(filledCount(a), 0);
  assert.deepEqual(findTeam(b, 'navi'), { bucket: 'advance', index: 0 });
});

test('в полную корзину без указания слота поставить нельзя', () => {
  const s = fill('a', 'b');
  assert.equal(placeTeam(s, 'c', '3-0'), null);
});

test('перенос на занятый слот меняет команды местами, из пула — вытесняет', () => {
  const s = fill('a', 'b', 'c');
  const swapped = placeTeam(s, 'c', '3-0', 0)!;
  assert.deepEqual(findTeam(swapped, 'c'), { bucket: '3-0', index: 0 });
  assert.deepEqual(findTeam(swapped, 'a'), { bucket: 'advance', index: 0 });
  const pushed = placeTeam(s, 'new', '3-0', 1)!;
  assert.equal(findTeam(pushed, 'b'), null);
  assert.equal(filledCount(pushed), 3);
});

test('команда никогда не стоит в двух слотах', () => {
  let s = fill('a', 'b', 'c', 'd');
  for (const [team, bucket, index] of [['a', 'advance', 3], ['a', '0-3', 1], ['b', '0-3', 1], ['c', '3-0', 0], ['a', '3-0', 0]] as const) {
    s = placeTeam(s, team, bucket, index)!;
    const all = slotsToPayload(s).map((p) => p.team_id);
    assert.equal(new Set(all).size, all.length);
  }
});

test('повторная постановка в ту же корзину ничего не двигает', () => {
  const s = fill('a', 'b', 'c');
  assert.equal(placeTeam(s, 'c', 'advance'), s);
});

test('удаление и обратное преобразование прогноза', () => {
  const s = fill('a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j');
  assert.equal(filledCount(s), 10);
  const back = slotsFromPicks(slotsToPayload(s).map((p) => ({ ...p, stage_id: 's' })));
  assert.deepEqual(back, s);
  assert.equal(filledCount(removeTeam(s, 'e')), 9);
  assert.deepEqual(removeTeam(s, 'нет такой'), s);
});

test('лишние команды из базы не ломают корзину', () => {
  const s = slotsFromPicks(['a', 'b', 'c'].map((team_id) => ({ team_id, bucket: '3-0', stage_id: 's' })));
  assert.deepEqual(s['3-0'], ['a', 'b']);
});

test('id слота для перетаскивания', () => {
  assert.deepEqual(bucketOfSlotId('slot|3-0|1'), { bucket: '3-0', index: 1 });
  assert.equal(bucketOfSlotId('pool'), null);
});

// ------------------------------------------------------------------ плей-офф

const bracket = (size: 4 | 8 | 16): PlayoffMatch[] => {
  const out: PlayoffMatch[] = [];
  for (let round = 1; size >> round >= 1; round++)
    for (let slot = 1; slot <= size >> round; slot++)
      out.push({
        id: `r${round}s${slot}`, stage_id: 'po', round, slot, winner: null, score_a: null, score_b: null,
        team_a: round === 1 ? `t${2 * slot - 1}` : null, team_b: round === 1 ? `t${2 * slot}` : null,
      });
  return out;
};

test('участники следующего раунда — выбранные победители пар 1+2, 3+4', () => {
  const ms = bracket(8);
  const p = setWinner(ms, setWinner(ms, {}, 'r1s1', 't1'), 'r1s2', 't4');
  assert.deepEqual(matchTeams(ms, p, ms.find((m) => m.id === 'r2s1')!), ['t1', 't4']);
  assert.deepEqual(matchTeams(ms, p, ms.find((m) => m.id === 'r2s2')!), [null, null]);
});

for (const size of [4, 8, 16] as const)
  test(`смена раннего победителя сбрасывает его дальше по сетке: ${size} команд`, () => {
    const ms = bracket(size);
    let p = {};
    for (const m of ms) p = setWinner(ms, p, m.id, matchTeams(ms, p, m)[0]);
    assert.equal(Object.keys(p).length, size - 1);
    const changed = setWinner(ms, p, 'r1s1', 't2');
    assert.ok(!Object.values(changed).includes('t1'), 't1 вылетела и нигде не осталась');
    assert.equal(changed['r1s1' as keyof typeof changed], 't2');
    // соседняя половина сетки не тронута
    if (size > 4) assert.equal(changed['r1s3' as keyof typeof changed], 't5');
  });

test('снятие победителя убирает и его путь', () => {
  const ms = bracket(4);
  let p = {};
  for (const m of ms) p = setWinner(ms, p, m.id, matchTeams(ms, p, m)[0]);
  assert.deepEqual(setWinner(ms, p, 'r1s1', null), { r1s2: 't3' });
});

test('прогноз плей-офф туда и обратно', () => {
  const list = [{ match_id: 'm1', team_id: 'a' }, { match_id: 'm2', team_id: 'b' }];
  assert.deepEqual(picksToPayload(picksFromList(list)), list);
});

test('подпись швейцарки не зависит от порядка внутри корзины, но различает корзины', () => {
  const put = (...x: [string, '3-0' | 'advance' | '0-3'][]) => x.reduce((s, [team, b]) => placeTeam(s, team, b)!, emptySlots());
  assert.equal(swissSign(emptySlots()), '');
  assert.equal(swissSign(put(['a', '3-0'], ['b', '3-0'])), swissSign(put(['b', '3-0'], ['a', '3-0'])));
  assert.notEqual(swissSign(put(['a', '3-0'])), swissSign(put(['a', '0-3'])));
});

test('подпись плей-офф не зависит от порядка матчей', () => {
  assert.equal(picksSign({}), '');
  assert.equal(picksSign({ m1: 'a', m2: 'b' }), picksSign({ m2: 'b', m1: 'a' }));
  assert.notEqual(picksSign({ m1: 'a' }), picksSign({ m1: 'b' }));
});

test('в паре сменилась команда: её путь убран, остальная сетка цела', () => {
  const pair = (id: string, round: number, slot: number, team_a: string | null = null, team_b: string | null = null) => ({ id, stage_id: 'po', round, slot, team_a, team_b, winner: null, score_a: null, score_b: null });
  const ms = [pair('q1', 1, 1, 'новая', 'b'), pair('q2', 1, 2, 'c', 'd'), pair('q3', 1, 3, 'e', 'f'), pair('q4', 1, 4, 'g', 'h'), pair('s1', 2, 1), pair('s2', 2, 2), pair('f', 3, 1)];
  const own = { q1: 'a', q2: 'c', q3: 'e', q4: 'h', s1: 'a', s2: 'e', f: 'a' };
  const { value, gone } = prunePicks(ms, own);
  assert.deepEqual(value, { q2: 'c', q3: 'e', q4: 'h', s2: 'e' });
  assert.deepEqual(gone, ['a'], 'команда названа один раз');
  const same = { q1: 'b', q2: 'c', s1: 'c' };
  assert.deepEqual(prunePicks(ms, same), { value: same, gone: [] });
});
