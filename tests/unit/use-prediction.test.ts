/**
 * Черновик и страница: кто вправе судить о несохранённом выборе и чей он. Правила самого черновика — в draft.test.ts.
 * Запуск: node --import tsx --test tests/unit/use-prediction.test.ts
 */
import { registerHooks } from 'node:module';
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { page } from './page';
import type { Api } from '../../src/lib/api';
import type { BonusQuestion, MyEntry, PoolInfo, Stage, Tournament } from '../../src/lib/types';

const store = new Map<string, string>();
Object.assign(globalThis, {
  localStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() {
      return store.size;
    },
  },
});
beforeEach(() => store.clear());

// вместо настоящего api (ему нужны настройки сборки) — методы, которые задаёт сам тест
const api: Partial<Api> = Object.assign(globalThis, { testApi: {} }).testApi;
registerHooks({ load: (url, context, next) => (/\/src\/lib\/api\.ts/.test(url) ? { format: 'module', source: 'export const api = globalThis.testApi;', shortCircuit: true } : next(url, context)) });
const { usePrediction } = await import('../../src/features/pickem/usePrediction');
const { emptySlots, filledCount, placeTeam } = await import('../../src/features/pickem/model');
const { loadPool } = await import('../../src/features/pickem/clock');
const { clockSynced, clockZero, serverNow, syncClock } = await import('../../src/lib/stage-phase');

const HOUR = 3_600_000;
const at = (ms: number) => new Date(Date.now() + ms).toISOString();
const stage: Stage = { id: 's1', tournament_id: 't1', ord: 1, kind: 'swiss', variant: 'swiss', name: 'Swiss', lock_at: at(HOUR), status: 'open', team_count: 4, slots_30: 1, slots_adv: 1, slots_03: 1 };
const question = (id: string, lock = HOUR): BonusQuestion => ({
  id, tournament_id: 't1', ord: 1, prompt: id, points: 5, lock_at: at(lock), correct_option_id: null, is_void: false,
  options: ['да', 'нет'].map((x, i) => ({ id: `${id}-${x}`, question_id: id, label: x, team_id: null, ord: i })),
});
const game = { tournament: { id: 't1' } as Tournament, stages: [stage], stageTeams: [...'abcd'].map((team_id, seed) => ({ stage_id: 's1', team_id, seed })), matches: [], questions: [question('q1'), question('q2')] };
const entry = (o: Partial<MyEntry> = {}) => ({ data: { entry_id: null, swiss: [], playoffs: [], bonus: [], score: null, asked: Date.now(), zero: clockZero(), ...o } as MyEntry, setData(d: MyEntry) { this.data = d; } });
const open = (o: { game?: typeof game; entry?: ReturnType<typeof entry>; me?: string | null; known?: boolean }) => {
  const props = { game, entry: entry(), me: 'u1' as string | null, known: true, ...o };
  const p = page((x: typeof props) => usePrediction(x.game, x.entry, x.me, x.known), props);
  return Object.assign(p, {
    as: (me: string | null, known = true) => p({ ...props, me, known, entry: entry() }),
    /** время идёт, а данные прежние */
    later: () => p({ ...props }),
  });
};
const keys = () => [...store.keys()].filter((k) => !k.includes('seen'));

test('главная не знает вопросов — черновик ответов остаётся целым и у игрока, и у гостя', () => {
  for (const [me, bonus] of [['u1', [{ question_id: 'q1', option_id: 'q1-нет' }]], [null, []]] as const) {
    const e = () => entry({ bonus: [...bonus] });
    open({ me, entry: e() })().setAnswer('q1', 'q1-да');
    const was = [...store];
    const home = open({ me, entry: e(), game: { ...game, questions: [] } });
    const my = home();
    assert.deepEqual([my.choice.bonus, my.notes, my.dirty()], [{}, {}, false]);
    my.setSwiss(stage, placeTeam(emptySlots(stage), 'a', '3-0')!);
    home();
    assert.deepEqual(was.filter(([k, v]) => store.get(k) !== v), [], 'ни удалить, ни переписать');
    assert.equal(open({ me, entry: e() })().choice.bonus.q1, 'q1-да', 'страница турнира его находит');
    store.clear();
  }
});

test('игрок вышел в соседнем окне: у гостя пустая доска и строка «войди», сетка остаётся игроку', () => {
  for (const swiss of [[], [{ stage_id: 's1', team_id: 'd', bucket: '3-0' as const }]]) {
    const tab = open({ entry: entry({ swiss }) });
    tab().setSwiss(stage, placeTeam(emptySlots(stage), 'a', '3-0')!);
    assert.equal(filledCount(tab().choice.swiss.s1), 1);
    const guest = tab.as(null);
    assert.deepEqual([filledCount(guest.choice.swiss.s1), guest.notes.s1?.kind], [0, 'signin']);
    assert.deepEqual(keys(), ['pickem.draft.u1.s1']);
    // гость собрал своё, вошёл другой игрок: чужого он не видит
    guest.setSwiss(stage, placeTeam(emptySlots(stage), 'b', 'advance')!);
    tab();
    tab.as('u2', false);
    assert.deepEqual(tab.as('u2').choice.swiss.s1, placeTeam(emptySlots(stage), 'b', 'advance'));
    assert.equal(open({ entry: entry({ swiss }) })().choice.swiss.s1['3-0'][0], 'a', 'а первый находит свою сетку');
    store.clear();
  }
});

test('игрок вышел, пока шёл ответ на сохранение: гость сразу видит свою доску', async () => {
  let answer = () => {};
  api.submitStage = () => new Promise<void>((ok) => (answer = ok));
  const tab = open({});
  tab().setSwiss(stage, placeTeam(emptySlots(stage), 'a', '3-0')!);
  const saved = tab().save(stage);
  assert.equal(tab().saving, true);
  assert.equal(filledCount(tab.as(null).choice.swiss.s1), 0);
  answer();
  await saved;
  assert.equal(filledCount(tab().choice.swiss.s1), 0);
});

test('пока сохранялись ответы, закрылся другой вопрос: ответ на него не пропадает молча', async () => {
  const now = Date.now;
  let answer = () => {};
  api.submitBonus = () => new Promise<void>((ok) => (answer = ok));
  syncClock(new Date().toISOString(), Date.now());
  const tab = open({ game: { ...game, questions: [question('q1', 1000), question('q2')] } });
  tab().setAnswer('q2', 'q2-да');
  const saved = tab().save();
  tab().setAnswer('q1', 'q1-да');
  tab();
  Date.now = () => now() + 2000;
  try {
    answer();
    await saved;
    assert.equal(tab().notes.bonus?.kind, 'wait', 'сначала спросим сервер');
  } finally {
    Date.now = now;
  }
});

test('часы устройства перевели, пока шёл ответ о времени: по нему не сверяемся', async () => {
  const now = Date.now;
  syncClock(new Date().toISOString(), Date.now());
  api.getPool = async () => {
    Date.now = () => now() + 2 * HOUR;
    return { now: new Date(now()).toISOString() } as PoolInfo;
  };
  try {
    await loadPool('t1');
    assert.equal(clockSynced(), false);
  } finally {
    Date.now = now;
  }
  assert.ok(Math.abs(serverNow() - now()) < 50, 'прежняя поправка цела');
});

test('часы перевели назад, а срок тем временем вышел: прогноз спрашивали до него — сначала переспросим', () => {
  const now = Date.now;
  syncClock(new Date().toISOString(), Date.now());
  const tab = open({});
  tab().setSwiss(stage, placeTeam(emptySlots(stage), 'a', '3-0')!);
  tab();
  try {
    Date.now = () => now() - 2 * HOUR + HOUR + 1000; // прошёл час, часы отстали на два
    syncClock(new Date(now() + HOUR + 1000).toISOString(), Date.now());
    assert.equal(tab.later().notes.s1?.kind, 'wait');
    assert.deepEqual(keys(), ['pickem.draft.u1.s1']);
    assert.equal(tab.as('u1').notes.s1?.kind, 'closed', 'прогноз перечитали — теперь ясно');
  } finally {
    Date.now = now;
  }
});
