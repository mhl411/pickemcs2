/** Фаза этапа и часы сервера. Запуск: node --import tsx --test tests/unit/stage-phase.test.ts */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { BonusQuestion, PlayoffMatch, Stage } from '../../src/lib/types';
import { rosterReady, stageState } from '../../src/features/pickem/model';
import { clockSynced, currentStage, deadlineGate, phaseLabel, questionOpen, serverNow, shortCountdown, stageClosed, stagePhase, stageStarted, syncClock } from '../../src/lib/stage-phase';

const HOUR = 3_600_000;
const at = (ms: number) => new Date(serverNow() + ms).toISOString();
const stage = (o: Partial<Stage> = {}): Stage => ({
  id: 's1', tournament_id: 't1', ord: 1, kind: 'swiss', variant: 'swiss', name: 'Swiss', lock_at: at(HOUR), status: 'open', team_count: 16, slots_30: 2, slots_adv: 6, slots_03: 2, ...o,
});
const question = (o: Partial<BonusQuestion> = {}): BonusQuestion => ({ id: 'q', tournament_id: 't1', ord: 1, prompt: 'q', points: 5, lock_at: at(HOUR), correct_option_id: null, is_void: false, options: [], ...o });
const match = (round: number, slot: number, a: string | null = null, b: string | null = null): PlayoffMatch => ({
  id: `r${round}s${slot}`, stage_id: 'po', round, slot, team_a: a, team_b: b, winner: null, score_a: null, score_b: null,
});

test('фаза этапа: статус и дедлайн', () => {
  assert.equal(stagePhase(stage()), 'open');
  assert.equal(stagePhase(stage({ lock_at: at(-1) })), 'locked');
  assert.equal(stagePhase(stage({ status: 'locked' })), 'locked');
  assert.equal(stagePhase(stage({ status: 'draft', lock_at: at(-HOUR) })), 'upcoming');
  assert.equal(stagePhase(stage({ status: 'settled' })), 'finished');
  const t = Date.parse('2027-01-01T12:00:00Z');
  assert.equal(stagePhase(stage({ lock_at: '2027-01-01T12:00:00Z' }), t), 'locked', 'ровно в дедлайн приём закрыт');
  assert.equal(stagePhase(stage({ lock_at: '2027-01-01T12:00:00Z' }), t - 1), 'open');
});

test('закрыт для правки и уже начался — разные вещи', () => {
  assert.deepEqual([stageClosed(stage({ status: 'draft' })), stageStarted(stage({ status: 'draft' }))], [true, false]);
  assert.deepEqual([stageClosed(stage()), stageStarted(stage())], [false, false]);
  assert.deepEqual([stageClosed(stage({ status: 'locked' })), stageStarted(stage({ status: 'locked' }))], [true, true]);
});

test('текущий этап: открытый → последний начавшийся → первый', () => {
  const s = (...st: Stage['status'][]) => st.map((status, i) => stage({ id: `s${i + 1}`, status }));
  const id = (...st: Stage['status'][]) => currentStage(s(...st))?.id;
  assert.equal(id('settled', 'open', 'draft'), 's2');
  assert.equal(id('settled', 'locked', 'draft'), 's2', 'не последний в списке: он ещё не начался');
  assert.equal(id('settled', 'settled'), 's2');
  assert.equal(id('draft', 'draft'), 's1');
  assert.equal(currentStage([]), undefined);
});

test('первый этап ждёт состава, остальные — итогов предыдущего', () => {
  assert.notEqual(phaseLabel('upcoming', true), phaseLabel('upcoming', false));
  assert.equal(phaseLabel('open', true), phaseLabel('open', false));
});

test('приём на паузе: этап открыт, а состав неполный', () => {
  const st = stage({ team_count: 2 });
  const b = (ids: string[], matches: PlayoffMatch[] = []) => ({ stageTeams: ids.map((team_id) => ({ stage_id: 's1', team_id, seed: null })), matches }) as never;
  assert.equal(stageState(b(['a', 'b']), st), 'open');
  assert.equal(stageState(b(['a']), st), 'paused');
  assert.equal(stageState(b(['a']), { ...st, status: 'locked' }), 'locked');
  assert.deepEqual([stageState(b(['a', 'b']), { ...st, status: 'draft' }), rosterReady(b(['a', 'b']), st)], ['upcoming', true], 'состав известен, приём ещё не открыт');
  const po = stage({ id: 'po', kind: 'playoffs' });
  const [second, final] = [match(1, 2, 'c', 'd'), match(2, 1)];
  assert.equal(stageState(b([], [match(1, 1, 'a', 'b'), second, final]), po), 'open');
  assert.equal(stageState(b([], [match(1, 1, 'a', null), second, final]), po), 'paused');
  assert.equal(stageState(b([]), po), 'paused');
});

test('ответить можно, пока вопрос открыт', () => {
  assert.equal(questionOpen(question()), true);
  assert.equal(questionOpen(question({ lock_at: at(-1) })), false);
  assert.equal(questionOpen(question({ is_void: true })), false);
  assert.equal(questionOpen(question({ correct_option_id: 'q-да' })), false);
});

test('остаток до дедлайна', () => {
  const t = Date.parse('2027-01-01T00:00:00Z');
  assert.equal(shortCountdown('2027-01-01T01:02:03Z', t), '01:02:03');
  assert.equal(shortCountdown('2026-12-31T00:00:00Z', t), '00:00:00');
  assert.match(shortCountdown('2027-01-03T04:05:06Z', t), /^2\D+04:05$/);
});

test('пока сервер не назвал время, «приём закрыт» — только догадка', () => {
  syncClock(undefined, Date.now());
  syncClock('не дата', Date.now());
  assert.equal(clockSynced(), false);
  assert.equal(deadlineGate(at(HOUR), false, Date.now()), 'open');
  assert.equal(deadlineGate(at(-HOUR), false, Date.now()), 'maybe');
  assert.equal(deadlineGate(at(-HOUR), false, Date.now() - 2 * HOUR), 'wait', 'срок вышел, пока страница была открыта');
  assert.equal(deadlineGate(at(HOUR), true, Date.now()), 'closed', 'статус верен и без часов');
  assert.equal(deadlineGate(at(-HOUR), false), 'maybe', 'прогноз не перечитывают — судить нельзя');
});

test('часы сервера: сбитые часы устройства поправляются, верные не дёргаются', () => {
  const off = () => serverNow() - Date.now();
  const near = (want: number) => assert.ok(Math.abs(off() - want) < 50, `поправка ${off()}, ждали ${want}`);
  const now = Date.now();
  near(0);
  // ответ шёл 400 мс, время сервера — внутри этого промежутка: всё сходится
  syncClock(new Date(now - 350).toISOString(), now - 400, now);
  near(0);
  assert.equal(clockSynced(), true);
  assert.equal(deadlineGate(at(-HOUR), false, Date.now()), 'closed');
  assert.equal(deadlineGate(at(-HOUR), false, Date.now() - 2 * HOUR), 'wait');
  // часы спешат на 15 минут
  syncClock(new Date(now - 200 - 15 * 60_000).toISOString(), now - 400, now);
  near(-15 * 60_000);
  const lock = new Date(now - 10 * 60_000).toISOString();
  assert.equal(stagePhase(stage({ lock_at: lock })), 'open', 'по часам сервера до дедлайна ещё 5 минут');
  assert.equal(deadlineGate(lock, false, now), 'open');
  assert.equal(deadlineGate(new Date(now - 16 * 60_000).toISOString(), false, now), 'closed', 'время запроса тоже переводим на часы сервера');
  // следующий ответ подтверждает поправку
  syncClock(new Date(now - 100 - 15 * 60_000).toISOString(), now - 400, now);
  near(-15 * 60_000);
  // игрок поправил часы
  syncClock(new Date(now - 200).toISOString(), now - 400, now);
  near(0);
});

test('часы устройства перевели на открытой странице: пока сервер не назвал время снова, «закрыто» не говорим', () => {
  const real = Date.now;
  syncClock(new Date().toISOString(), Date.now());
  const lock = at(HOUR);
  try {
    for (const jump of [2 * HOUR, -2 * HOUR]) {
      Date.now = () => real() + jump;
      assert.equal(clockSynced(), false);
      assert.equal(deadlineGate(lock, false, Date.now()), jump > 0 ? 'wait' : 'open', 'даже если прогноз уже перечитали');
      assert.equal(deadlineGate(lock, true, Date.now()), 'closed', 'статус верен при любых часах');
      syncClock(new Date(real()).toISOString(), Date.now());
      assert.deepEqual([clockSynced(), deadlineGate(lock, false, Date.now())], [true, 'open']);
      assert.ok(Math.abs(serverNow() - real()) < 50);
      Date.now = real;
      syncClock(new Date().toISOString(), Date.now());
    }
    Date.now = () => real() + 3000;
    assert.equal(clockSynced(), true, 'обычную подводку часов не замечаем');
  } finally {
    Date.now = real;
  }
});
