/**
 * Несохранённый выбор игрока: что на доске, что в запасе, что можно удалить. Правило — в шапке draft.ts.
 * Запуск: node --import tsx --test tests/unit/draft.test.ts
 */
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { BonusQuestion, PlayoffMatch, Stage } from '../../src/lib/types';
import {
  bonusPart, declineOther, EMPTY, keepTeams, loadStash, markSeen, noteText, othersHave, playoffPart, review, saveStash, seenPicks, settle, swaps, swissPart, takeOther, type Draft, type Part, type Stash,
} from '../../src/features/pickem/draft';
import { emptySlots, hasStranger, picksSign, placeTeam, slotsFromPicks, swissSign, type SwissSlots } from '../../src/features/pickem/model';
import { serverNow, syncClock } from '../../src/lib/stage-phase';

const store = new Map<string, string>();
let broken = false;
const check = () => {
  if (broken) throw new Error('QuotaExceededError');
};
Object.assign(globalThis, {
  localStorage: {
    getItem: (k: string) => (check(), store.get(k) ?? null),
    setItem: (k: string, v: string) => (check(), void store.set(k, v)),
    removeItem: (k: string) => (check(), void store.delete(k)),
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() {
      return store.size;
    },
  },
});
beforeEach(() => {
  broken = false;
  store.clear();
});

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const at = (ms: number) => new Date(serverNow() + ms).toISOString();
const stage = (o: Partial<Stage> = {}): Stage => ({
  id: 's1', tournament_id: 't1', ord: 1, kind: 'swiss', variant: 'swiss', name: 'Swiss', lock_at: at(HOUR), status: 'open', team_count: 16, slots_30: 2, slots_adv: 6, slots_03: 2, ...o,
});
const ROSTER = 'abcdefghijklmnop';
const grid = (teams: string): SwissSlots => [...teams].reduce((s, t, i) => placeTeam(s, t, i < 2 ? '3-0' : i < 8 ? 'advance' : '0-3')!, emptySlots());
const G0 = grid('abcdefghij'); // сохранено
const G1 = grid('kbcdefghij'); // правка поверх G0
const G2 = grid('abcdefghil'); // сохранено на другом устройстве
const sign = swissSign;
/** Этап, каким его видит страница: что сохранено, кто в составе, когда спросили сервер */
const part = (saved: SwissSlots | null, o: { roster?: string; stage?: Partial<Stage>; asked?: number } = {}): Part =>
  swissPart(stage(o.stage), new Set(o.roster ?? ROSTER), saved ? sign(saved) : '', o.asked ?? Date.now());
const draft = (value: Draft['value'], base = '', o: Partial<Draft> = {}): Draft => ({ at: Date.now(), base, value, ...o });
const stash = (o: Partial<Stash>): Stash => ({ ...EMPTY, ...o });
const raw = (key: string) => JSON.parse(store.get(key) ?? 'null');
/** Открыть страницу: прочитать хранилище, разложить, записать */
const open = (me: string | null, p: Part) => {
  const was = loadStash(p.key, me);
  const now = review(was, p, true);
  saveStash(p.key, me, was, now);
  return now;
};
/** Игрок изменил сетку */
const edit = (me: string | null, p: Part, s: Stash, value: Draft['value'], o: Partial<Draft> = {}) => {
  const now = { ...s, mine: draft(value, p.base, o) };
  saveStash(p.key, me, s, now);
  return now;
};

// ------------------------------------------------------------------ правки поверх сохранённого

test('черновик от нынешнего прогноза на доске после перезагрузки', () => {
  edit('u1', part(G0), EMPTY, G1);
  const s = open('u1', part(G0));
  assert.deepEqual([s.mine?.value, s.spare, s.late], [G1, null, false]);
});

test('черновика нет — доска показывает сохранённое', () => {
  assert.deepEqual(open('u1', part(G0)), { ...EMPTY, late: false });
});

test('то же самое уже сохранено — черновик удалён; порядок в корзине не важен', () => {
  edit('u1', part(null), EMPTY, grid('bahgfedcji'));
  assert.equal(open('u1', part(G0)).mine, null);
  assert.equal(store.size, 0);
});

test('другое устройство сохранило другой прогноз: на доске сохранённое, правки — в запасе, не потеряны', () => {
  edit('u1', part(G0), EMPTY, G1);
  const s = open('u1', part(G2));
  assert.deepEqual([s.mine, s.spare?.value], [null, G1]);
  assert.deepEqual(open('u1', part(G2)).spare?.value, G1, 'и после перезагрузки');
  const back = takeOther(s, sign(G2));
  assert.deepEqual([back.mine?.value, back.mine?.base, back.spare], [G1, sign(G2), null]);
  assert.deepEqual(settle(back, part(G2), false).mine?.value, G1, 'теперь это правки поверх нового прогноза');
});

test('на сервере снова прежний прогноз — правки возвращаются на доску сами', () => {
  assert.deepEqual(settle(stash({ spare: draft(G1, sign(G0)) }), part(G0), false).mine?.value, G1);
});

test('ответ на сохранение потерян: своё сохранение узнаём и правки после него не прячем', () => {
  const p = part(G0);
  const s = edit('u1', p, EMPTY, G2, { sent: sign(G1) }); // отправили G1, ответа нет, поправили до G2
  const now = review(s, part(G1), false);
  assert.deepEqual([now.mine?.value, now.mine?.base, now.spare], [G2, sign(G1), null]);
  assert.equal(review(stash({ mine: draft(G1, sign(G0), { sent: sign(G1) }) }), part(G1), false).mine, null, 'дошло ровно то, что на доске');
});

test('соседнее окно уже переписало черновик — его правки не стираем', () => {
  const p = part(G0);
  const mine = edit('u1', p, EMPTY, G1, { at: 1_000_000_000_000 });
  store.set('pickem.draft.u1.s1', JSON.stringify(draft(G2, sign(G0))));
  const sent = { ...mine, mine: { ...mine.mine!, sent: sign(G1) } };
  saveStash('s1', 'u1', mine, sent); // это окно своё отправило
  assert.deepEqual(raw('pickem.draft.u1.s1').value, G2);
  saveStash('s1', 'u1', sent, EMPTY); // и сохранило
  assert.deepEqual(raw('pickem.draft.u1.s1').value, G2);
});

// ------------------------------------------------------------------ чей черновик

test('у каждого свой черновик: гость и другой игрок его не видят и не перезаписывают', () => {
  edit('u1', part(null), EMPTY, G0);
  assert.equal(open('u2', part(null)).mine, null);
  const guest = open(null, part(null));
  assert.equal(guest.mine, null);
  assert.equal(othersHave('s1'), true, 'гостю есть что сказать');
  edit(null, part(null), guest, grid('p'));
  const s = open('u1', part(null));
  assert.deepEqual([s.mine?.value, s.guest?.value], [G0, grid('p')], 'своё на доске, гостевое предложено');
});

test('собранное до входа ложится на пустой прогноз и становится своим', () => {
  edit(null, part(null), EMPTY, grid('abc'));
  assert.equal(othersHave('s1'), false);
  assert.deepEqual(open('u1', part(null)).mine?.value, grid('abc'));
  assert.deepEqual([...store.keys()], ['pickem.draft.u1.s1']);
  assert.equal(open(null, part(null)).mine, null, 'после выхода гостю его не показываем');
});

test('прогноз уже есть: собранное до входа только предлагаем', () => {
  edit(null, part(null), EMPTY, grid('abc'));
  const s = open('u1', part(G0));
  assert.deepEqual([s.mine, s.guest?.value], [null, grid('abc')]);
  const own = edit('u1', part(G0), s, G1);
  const took = takeOther(own, sign(G0));
  assert.deepEqual([took.mine?.value, took.spare?.value, took.guest], [grid('abc'), G1, null], 'то, что было на доске, не пропало');
  assert.deepEqual(takeOther(took, sign(G0)).mine?.value, G1, 'и его можно вернуть');
});

test('от гостевого черновика отказались: этому игроку не предлагаем, гость его находит', () => {
  edit(null, part(null), EMPTY, grid('abc'));
  const s = open('u1', part(G0));
  saveStash('s1', 'u1', s, declineOther('s1', 'u1', s));
  assert.equal(open('u1', part(G0)).guest, null);
  assert.deepEqual(open(null, part(null)).mine?.value, grid('abc'));
});

test('сбросил своё — гостевая сетка сама на доску не прыгает', () => {
  const s = settle(stash({ guest: draft(grid('abc')) }), part(null), false);
  assert.deepEqual([s.mine, s.guest?.value], [null, grid('abc')]);
});

test('старый формат (один ключ на этап, без хозяина) находится один раз', () => {
  const old = () => store.set('pickem.draft.s1', JSON.stringify({ at: Date.now(), swiss: grid('abc') }));
  old();
  assert.deepEqual(open('u1', part(null)).mine?.value, grid('abc'));
  assert.deepEqual([...store.keys()], ['pickem.draft.u1.s1']);
  store.clear();
  old();
  assert.deepEqual(open(null, part(null)).mine?.value, grid('abc'), 'и гостю');
  store.clear();
  old();
  assert.deepEqual(open('u1', part(G0)).guest?.value, grid('abc'), 'есть сохранённый прогноз — предлагаем, а не удаляем');
  store.clear();
  store.set('pickem.draft.po', JSON.stringify({ at: Date.now(), playoff: { r1s1: 'a' } }));
  assert.deepEqual(open('u1', playoffPart(stage({ id: 'po', kind: 'playoffs' }), four, '', Date.now())).mine?.value, { r1s1: 'a' });
});

test('сброшенное можно вернуть, но в хранилище оно не остаётся', () => {
  const s = edit('u1', part(G0), EMPTY, G1);
  const reset = stash({ spare: { ...s.mine!, undo: true } });
  saveStash('s1', 'u1', s, reset);
  assert.equal(store.size, 0);
  const now = review(reset, part(G0), false);
  assert.deepEqual([now.mine, now.spare?.value], [null, G1], 'опрос не возвращает его сам');
  assert.deepEqual(takeOther(now, sign(G0)).mine?.value, G1);
});

// ------------------------------------------------------------------ срок

const NOW = () => Date.now();
const late = (o: Partial<Stage> = {}) => ({ lock_at: at(-HOUR), ...o });

test('часы спешат, а сервер своего времени не назвал: ничего не удаляем', () => {
  edit('u1', part(null), EMPTY, G0);
  const p = part(null, { stage: late() });
  assert.equal(p.gate({}), 'maybe');
  assert.deepEqual([open('u1', p).mine?.value, open('u1', p).late], [G0, false]);
  assert.deepEqual(open('u1', part(null)).mine?.value, G0, 'часы поправили — сетка на месте');
});

test('статус «закрыт» не зависит от часов: правки не успели, об этом сказано', () => {
  edit('u1', part(G0), EMPTY, G1);
  const s = open('u1', part(G0, { stage: { status: 'locked' } }));
  assert.deepEqual(s, { ...EMPTY, late: true });
  assert.equal(store.size, 0);
});

// отсюда время сервера известно
test('срок вышел: пока сервер не переспросили, не говорим «не сохранено»', () => {
  syncClock(new Date().toISOString(), NOW());
  const s = stash({ mine: draft(G1, sign(G0), { sent: sign(G1) }) });
  const before = part(G0, { stage: late(), asked: NOW() - 2 * HOUR });
  assert.equal(before.gate({}), 'wait');
  assert.deepEqual([review(s, before, false).mine?.value, review(s, before, false).late], [G1, false]);
  assert.deepEqual(review(s, part(G1, { stage: late() }), false), { ...EMPTY, late: false }, 'сохранение дошло');
  assert.deepEqual(review(s, part(G0, { stage: late() }), false), { ...EMPTY, late: true }, 'не дошло');
  assert.deepEqual(review(s, part(G2, { stage: late() }), false), { ...EMPTY, late: true }, 'сохранён другой прогноз — эти правки тоже не успели');
});

test('срок сдвинули — правки остаются', () => {
  assert.deepEqual(review(stash({ mine: draft(G1, sign(G0)) }), part(G0, { asked: NOW() - DAY }), false).mine?.value, G1);
});

// ------------------------------------------------------------------ состав

test('команду заменили: и сохранённый выбор, и правки переходят новой', () => {
  const roster = ROSTER.replace('b', 'z');
  const moved = grid('azcdefghij');
  assert.deepEqual([...swaps(sign(G0), sign(moved), (x) => !x.endsWith(':b'))!], [['b', 'z']]);
  const s = review(stash({ mine: draft(G1, sign(G0)) }), part(moved, { roster }), false);
  assert.deepEqual([s.mine?.value, s.mine?.base, s.spare], [grid('kzcdefghij'), sign(moved), null]);
  assert.equal(review(stash({ mine: draft(grid('acdefghijb'), sign(G0)) }), part(moved, { roster }), false).mine?.value['0-3' as never][1], 'z', 'новая команда — там, куда игрок переставил прежнюю');
});

test('новую команду игрок уже поставил сам: дубля нет, слот прежней свободен', () => {
  const p = part(grid('azcdefghij'), { roster: ROSTER.replace('b', 'z') });
  const s = review(stash({ mine: draft(grid('zbcdefghij'), sign(G0)) }), p, false);
  assert.deepEqual(p.fit(s.mine!.value)!.gone, ['b']);
  assert.deepEqual((p.fit(s.mine!.value)!.value as SwissSlots)['3-0'], ['z', null]);
});

test('замена или новое сохранение: различаем по снятым командам', () => {
  const gone = (t: string) => (x: string) => !x.endsWith(`:${t}`);
  assert.equal(swaps(sign(G0), sign(G2), () => true), null, 'все команды на месте — сохранил игрок');
  assert.equal(swaps('', sign(G0), () => true), null, 'первое сохранение');
  assert.equal(swaps(sign(G0), sign(grid('azcdefghil')), gone('b')), null, 'вместе с заменой изменилось и другое');
  assert.equal(swaps(sign(G0), sign(grid('acdefghizj')), gone('b')), null, 'новая команда в другой корзине');
  assert.equal(swaps(sign(G0), sign(G0), () => true)!.size, 0);
  assert.equal(swaps('advance:c,advance:d', 'advance:d', gone('c'))!.size, 0, 'сняли без замены');
});

test('снятая команда освобождает слот, остальные девять остаются', () => {
  edit('u1', part(null), EMPTY, G0);
  const p = part(null, { roster: 'bcdefghijklmnopq' });
  const fit = p.fit(open('u1', p).mine!.value)!;
  assert.deepEqual([fit.gone, (fit.value as SwissSlots)['3-0'], (fit.value as SwissSlots).advance], [['a'], [null, 'b'], [...'cdefgh']]);
  assert.equal(raw('pickem.draft.u1.s1').value['3-0'][0], 'a', 'в хранилище черновик цел: команду могли снять по ошибке');
  assert.equal(keepTeams(G0, new Set(ROSTER)).value, G0);
});

test('число слотов изменили: команды остаются в своих корзинах, пока хватает места', () => {
  edit('u1', part(null), EMPTY, G0);
  const p = part(null, { stage: { slots_adv: 4, slots_03: 3 } });
  const v = p.fit(open('u1', p).mine!.value)!.value as SwissSlots;
  assert.deepEqual([v['3-0'], v.advance, v['0-3']], [['a', 'b'], [...'cdef'], ['i', 'j', null]]);
});

test('замену помним, пока игрок о ней не прочитал', () => {
  assert.equal(seenPicks('s1', 'u1'), null);
  markSeen('s1', 'u1', 'x');
  assert.equal(seenPicks('s1', 'u1'), 'x');
  assert.equal(seenPicks('s1', 'u2'), null);
  markSeen('s1', 'u1', null);
  assert.equal(store.size, 0);
});

test('ответы о турнире и о прогнозе разошлись из-за замены', () => {
  const b = { stageTeams: [{ stage_id: 's1', team_id: 'a', seed: 1 }], matches: [match(1, 1, 'a', 'b'), match(2, 1)] };
  const e = (team: string, m = 'r2s1') => ({ swiss: [{ stage_id: 's1', team_id: team, bucket: 'advance' as const }], playoffs: [{ match_id: m, team_id: team }] });
  assert.equal(hasStranger(b, e('a')), false);
  assert.equal(hasStranger(b, { ...e('z'), playoffs: [] }), true);
  assert.equal(hasStranger(b, { ...e('z'), swiss: [] }), true);
});

// ------------------------------------------------------------------ хранилище

test('непригодный черновик удаляется без ошибок', () => {
  const bad: unknown[] = [
    '{не json', 'null', '[]', '5', '{"at":"вчера"}',
    draft({ '3-0': [null] } as never),
    draft({ ...grid('ab'), '3-0': ['a', 'a'] }),
    draft('x' as never),
    draft(grid('abc'), '', { at: Date.now() - 31 * DAY }),
  ];
  for (const v of bad) {
    store.set('pickem.draft.u1.s1', typeof v === 'string' ? v : JSON.stringify(v));
    assert.equal(open('u1', part(null)).mine, null, JSON.stringify(v));
    assert.equal(store.size, 0, JSON.stringify(v));
  }
});

test('хранилище недоступно: черновик живёт до перезагрузки', () => {
  broken = true;
  const s = edit('u1', part(null), EMPTY, grid('abc'));
  assert.deepEqual(open('u1', part(null)).mine?.value, grid('abc'));
  saveStash('s1', 'u1', s, EMPTY);
  assert.equal(open('u1', part(null)).mine, null);
});

test('хранилище заполнилось посреди правки: показываем последний выбор, а не записанный раньше', () => {
  const s = edit('u1', part(null), EMPTY, grid('abc'));
  const set = localStorage.setItem;
  localStorage.setItem = () => {
    throw new Error('QuotaExceededError');
  };
  const next = edit('u1', part(null), s, grid('abcd'));
  localStorage.setItem = set;
  assert.deepEqual(open('u1', part(null)).mine?.value, grid('abcd'));
  edit('u1', part(null), next, grid('abcde'));
  assert.deepEqual(open('u1', part(null)).mine?.value, grid('abcde'));
});

// ------------------------------------------------------------------ плей-офф

const match = (round: number, slot: number, a: string | null = null, b: string | null = null): PlayoffMatch => ({
  id: `r${round}s${slot}`, stage_id: 'po', round, slot, team_a: a, team_b: b, winner: null, score_a: null, score_b: null,
});
const four = [match(1, 1, 'a', 'b'), match(1, 2, 'c', 'd'), match(2, 1)];
const po = (saved: Record<string, string>, ms = four) => playoffPart(stage({ id: 'po', kind: 'playoffs' }), ms, picksSign(saved), Date.now());

test('плей-офф: черновик на доске, сетка с чужими матчами — нет', () => {
  const p = { r1s1: 'a', r1s2: 'd', r2s1: 'd' };
  assert.deepEqual(settle(stash({ mine: draft(p) }), po({}), false).mine?.value, p);
  assert.equal(settle(stash({ mine: draft({ ...p, чужой: 'a' }) }), po({}), false).mine, null);
});

test('плей-офф: команду в паре заменили — весь её путь переходит новой', () => {
  const ms = [match(1, 1, 'x', 'b'), four[1], four[2]];
  const was = { r1s1: 'a', r1s2: 'c', r2s1: 'a' };
  const p = po({ r1s1: 'x', r1s2: 'c', r2s1: 'x' }, ms);
  const s = settle(stash({ mine: draft({ ...was, r1s2: 'd' }, picksSign(was)) }), p, false);
  assert.deepEqual(s.mine?.value, { r1s1: 'x', r1s2: 'd', r2s1: 'x' });
  // сохранённого не было — на кого заменили, неизвестно: освобождаем её путь
  assert.deepEqual(po({}, ms).fit({ r1s1: 'a', r1s2: 'd', r2s1: 'a' }), { value: { r1s2: 'd' }, gone: ['a'] });
});

test('плей-офф: пары перемешали, сервер снял невозможное — правки остаются', () => {
  const ms = [match(1, 1, 'a', 'c'), match(1, 2, 'b', 'd'), four[2]];
  const was = { r1s1: 'b', r1s2: 'd', r2s1: 'd' };
  const s = settle(stash({ mine: draft({ ...was, r2s1: 'b' }, picksSign(was)) }), po({ r1s2: 'd', r2s1: 'd' }, ms), false);
  assert.ok(s.mine);
  assert.equal(s.spare, null);
});

test('плей-офф: на сервере другой прогноз — правки в запасе', () => {
  const s = settle(stash({ mine: draft({ r1s1: 'b' }, picksSign({ r1s1: 'a' })) }), po({ r1s1: 'a', r1s2: 'c' }), false);
  assert.deepEqual([s.mine, s.spare?.value], [null, { r1s1: 'b' }]);
});

// ------------------------------------------------------------------ бонусные вопросы

const question = (id: string, o: Partial<BonusQuestion> = {}): BonusQuestion => ({
  id, tournament_id: 't1', ord: 1, prompt: id, points: 5, lock_at: at(HOUR), correct_option_id: null, is_void: false,
  options: ['да', 'нет'].map((x, i) => ({ id: `${id}-${x}`, question_id: id, label: x, team_id: null, ord: i })), ...o,
});

test('бонусы: несохранённые ответы ложатся поверх сохранённых, даже если с другого устройства ответили на другой вопрос', () => {
  const qs = [question('q1'), question('q2'), question('q3')];
  const d = draft({ q2: 'q2-нет' }, picksSign({ q1: 'q1-да' }));
  const p = bonusPart('t1', qs, { q1: 'q1-да', q3: 'q3-да' }, Date.now());
  const s = settle(stash({ mine: d }), p, false);
  assert.deepEqual(p.fit(s.mine!.value)!.value, { q1: 'q1-да', q2: 'q2-нет', q3: 'q3-да' });
  assert.ok(settle(stash({ mine: d }), bonusPart('t1', qs, { q1: 'q1-да', q2: 'q2-да' }, Date.now()), false).spare, 'на тот же вопрос ответили иначе');
  assert.equal(settle(stash({ mine: d }), bonusPart('t1', qs, { q1: 'q1-да', q2: 'q2-нет' }, Date.now()), false).mine, null, 'уже сохранено');
});

for (const [why, o] of [['срок вышел', { lock_at: at(-HOUR) }], ['отменён', { is_void: true }], ['внесён верный ответ', { correct_option_id: 'q2-да' }]] as const)
  test(`бонусы: вопрос закрылся (${why}) — остаётся сохранённый ответ, и об этом сказано один раз`, () => {
    const p = bonusPart('t1', [question('q1'), question('q2', o)], { q2: 'q2-да' }, Date.now());
    const s = review(stash({ mine: draft({ q1: 'q1-нет', q2: 'q2-нет' }, 'q2:q2-да') }), p, false);
    assert.deepEqual([s.late, p.fit(s.mine!.value)!.value], [true, { q1: 'q1-нет', q2: 'q2-да' }]);
    assert.equal(review(s, p, false).late, false);
  });

test('бонусы: закрылось всё — черновика больше нет', () => {
  const s = review(stash({ mine: draft({ q1: 'q1-нет' }) }), bonusPart('t1', [question('q1', { lock_at: at(-1000) })], {}, Date.now()), false);
  assert.deepEqual(s, { ...EMPTY, late: true });
});

test('бонусы: удалённый вариант ответа не возвращается', () => {
  const p = bonusPart('t1', [question('q1'), question('q2')], {}, Date.now());
  assert.deepEqual(p.fit({ q1: 'нет такого', q2: 'q2-да' })!.value, { q2: 'q2-да' });
  assert.equal(settle(stash({ mine: draft({ q1: 'нет такого' }) }), p, false).mine, null);
});

// ------------------------------------------------------------------ тексты

test('строка для игрока: замена, снятые команды, предложение', () => {
  const text = (o: Partial<Parameters<typeof noteText>[0]>) => noteText({ gone: [], swapped: [], ...o }, (id) => id.toUpperCase());
  assert.match(text({ swapped: [['a', 'b'], ['c', 'd']] }), /A → B, C → D/);
  assert.match(text({ gone: ['a'] }), /Команда A/);
  assert.match(text({ kind: 'closed', gone: ['a', 'b'] }), /закрыт\. .*A, B/);
});

test('сохранённый прогноз и его черновик подписываются одинаково', () => {
  const fromServer = slotsFromPicks([...'jihgfedcba'].map((team_id) => ({ stage_id: 's1', team_id, bucket: 'ab'.includes(team_id) ? '3-0' : 'ij'.includes(team_id) ? '0-3' : 'advance' })));
  assert.equal(sign(fromServer), sign(G0));
});
