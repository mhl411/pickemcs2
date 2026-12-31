import type { BonusQuestion, PlayoffMatch, Stage } from '../../lib/types';
import { deadlineGate, questionOpen, type Gate } from '../../lib/stage-phase';
import { t as tt } from '../../i18n';
import { picksSign, prunePicks, slotsFromPicks, slotsToPayload, swissSign, type Picks, type SwissSlots } from './model';

/*
 * Несохранённый выбор в браузере: сетка не пропадает, если игрок ушёл на вход, на другую вкладку
 * или начал собирать её на главной. Это не прогноз: засчитывается только то, что принял сервер.
 *
 * Правило одно. На доске — сохранённое на сервере и правки, начатые именно от него (base).
 * Любая другая несохранённая сетка — начатая от прежнего прогноза, собранная до входа — сама не показывается
 * и не удаляется: игрок достаёт её кнопкой. Удаляется то, что уже сохранено, от чего игрок отказался
 * и что сервер наверняка больше не примет.
 */

const TTL = 30 * 86_400_000;

type Value = SwissSlots | Picks;
export interface Draft {
  at: number;
  /** подпись сохранённого прогноза, поверх которого сделаны правки; '' — сохранённого не было */
  base: string;
  /** подпись последней отправки: ответ мог потеряться, а прогноз — дойти */
  sent?: string;
  value: Value;
  /** только что сброшено: можно вернуть, пока открыта страница */
  undo?: boolean;
  /** игрок, который от этой чужой сетки отказался */
  skip?: string;
}

/** Всё несохранённое по одному этапу (или бонусным вопросам), что видно этому игроку */
export interface Stash {
  /** на доске */
  mine: Draft | null;
  /** в запасе: своё, но не к этому прогнозу */
  spare: Draft | null;
  /** собрано в этом браузере без входа */
  guest: Draft | null;
}
export const EMPTY: Stash = { mine: null, spare: null, guest: null };

/** Что сейчас известно об этапе или вопросах */
export interface Part {
  /** имя черновика в хранилище */
  key: string;
  /** подпись сохранённого прогноза */
  base: string;
  sign: (v: Value) => string;
  /** подогнать под нынешний состав; gone — команды, чьи слоты освободились; null — выбор испорчен */
  fit: (v: Value) => { value: Value; gone: string[] } | null;
  /** перенести правки на нынешний сохранённый прогноз; null — там уже другой прогноз */
  carry: (d: Draft) => Draft | null;
  /** успел ли этот выбор к сроку */
  gate: (v: Value) => Gate;
  /** убрать то, что сервер уже наверняка не примет; null — не осталось ничего */
  strip: (v: Value) => Value | null;
}

// ------------------------------------------------------------------ хранилище

const GUEST = 'guest';
const keyOf = {
  mine: (id: string, me: string | null) => `pickem.draft.${me ?? GUEST}.${id}`,
  spare: (id: string, me: string | null) => `pickem.spare.${me ?? GUEST}.${id}`,
  guest: (id: string) => `pickem.draft.${GUEST}.${id}`,
};
/** до 2027 года черновик был один на этап, без хозяина */
const oldKey = (id: string) => `pickem.draft.${id}`;
const seenKey = (id: string, me: string) => `pickem.seen.${me}.${id}`;

// запасная память: в приватном режиме и при полном хранилище черновик живёт до перезагрузки
const memory = new Map<string, string>();

function get(key: string): string | null {
  try {
    return memory.get(key) ?? localStorage.getItem(key);
  } catch {
    return null;
  }
}
function set(key: string, raw: string) {
  try {
    localStorage.setItem(key, raw);
    memory.delete(key);
  } catch {
    memory.set(key, raw);
  }
}
function drop(key: string) {
  memory.delete(key);
  try {
    localStorage.removeItem(key);
  } catch {
    /* хранилище недоступно */
  }
}

function read(key: string): Draft | null {
  const raw = get(key);
  if (!raw) return null;
  try {
    const d = JSON.parse(raw) as (Partial<Draft> & { swiss?: Value; playoff?: Value }) | null;
    const value = d?.value ?? d?.swiss ?? d?.playoff;
    if (d && value && typeof value === 'object' && typeof d.at === 'number' && Date.now() - d.at <= TTL) return { at: d.at, base: d.base ?? '', sent: d.sent, value, skip: d.skip };
  } catch {
    /* не разобрать */
  }
  drop(key);
  return null;
}

export function loadStash(id: string, me: string | null): Stash {
  // чей старый черновик, неизвестно — значит, как собранный без входа
  const old = read(oldKey(id));
  if (old) {
    if (!read(keyOf.guest(id))) set(keyOf.guest(id), JSON.stringify(old));
    drop(oldKey(id));
  }
  const guest = me ? read(keyOf.guest(id)) : null;
  return { mine: read(keyOf.mine(id, me)), spare: read(keyOf.spare(id, me)), guest: guest?.skip === me ? null : guest };
}

/** Записать, что изменилось. Поверх чужого пишем только новую правку: в соседнем окне этот же черновик могли уже поправить */
export function saveStash(id: string, me: string | null, was: Stash, now: Stash) {
  for (const k of ['mine', 'spare', 'guest'] as const) {
    const [a, b] = [was[k], now[k]];
    if (a === b || b?.undo) continue;
    const key = keyOf[k](id, me);
    const there = read(key);
    if (b) {
      // та же правка с пометкой об отправке или на новой основе
      if (a?.at !== b.at || !there || there.at === b.at) set(key, JSON.stringify(b));
    } else if (there?.at === a!.at && !there.skip) drop(key);
  }
}

/** Вышедшему игроку: в этом браузере осталась чья-то несохранённая сетка */
export function othersHave(id: string): boolean {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)!;
      if (key.startsWith('pickem.draft.') && key.endsWith(`.${id}`) && key !== keyOf.guest(id) && read(key)) return true;
    }
  } catch {
    /* хранилище недоступно */
  }
  return false;
}

// ------------------------------------------------------------------ правило

/** Разложить несохранённое по местам. first — страница только открылась: сетка, собранная до входа, ложится на пустой прогноз сама */
export function settle(s: Stash, p: Part, first: boolean): Stash {
  const live = (d: Draft | null) => (d && p.sign(d.value) !== p.base && p.fit(d.value) ? d : null);
  const own = [s.mine, s.spare?.undo ? null : s.spare];
  let from: Draft | null = null;
  let mine: Draft | null = null;
  for (const d of first ? [...own, s.guest] : own) {
    mine = live(d && p.carry(d));
    if (mine) {
      from = d;
      break;
    }
  }
  const rest = (d: Draft | null) => (d !== from && live(d) && p.sign(d!.value) ? d : null);
  // то, что было на доске, новее того, что уже лежало в запасе
  return { mine, spare: (s.mine && !p.carry(s.mine) ? rest(s.mine) : null) ?? rest(s.spare), guest: rest(s.guest) };
}

/**
 * Сверить несохранённое с нынешним ответом сервера: разложить и убрать то, что он уже наверняка не примет.
 * late — среди убранного были правки с доски: игроку надо сказать, что они не сохранены
 */
export function review(s: Stash, p: Part, first: boolean): Stash & { late: boolean } {
  const now = settle(s, p, first);
  const edits = now.mine ?? (now.spare === s.mine ? now.spare : null); // начатые от другого прогноза к сроку тоже не успели
  const cut = (d: Draft | null) => {
    const value = d && p.strip(d.value);
    return value && (value === d.value ? d : { ...d, value });
  };
  return { ...settle({ mine: cut(now.mine), spare: cut(now.spare), guest: now.guest }, p, false), late: !!edits && p.gate(edits.value) === 'closed' };
}

/** Достать предложенное; то, что было на доске, уходит в запас */
export function takeOther(s: Stash, base: string): Stash {
  const d = s.spare ?? s.guest;
  if (!d) return s;
  return { mine: { at: Date.now(), base, value: d.value }, spare: s.mine, guest: s.spare ? s.guest : null };
}

/** Отказаться от предложенного. Собранное без входа остаётся в браузере для гостя: у него может быть свой хозяин */
export function declineOther(id: string, me: string | null, s: Stash): Stash {
  if (s.spare) return { ...s, spare: null };
  if (s.guest && me) set(keyOf.guest(id), JSON.stringify({ ...s.guest, skip: me }));
  return { ...s, guest: null };
}

const list = (sign: string) => sign.split(',').filter(Boolean);
/** Запись подписи: место (корзина или матч) и команда */
const entryOf = (x: string): [string, string] => [x.slice(0, x.lastIndexOf(':')), x.slice(x.lastIndexOf(':') + 1)];

/**
 * Прогноз на сервере изменил администратор: заменил команду, и выбор перешёл новой, или снял то, что стало невозможным.
 * Ответ — кого на кого. null — прогноз заново сохранил сам игрок: ушла запись, которая и сейчас возможна, или появилась лишняя.
 */
export function swaps(was: string, now: string, alive: (entry: string) => boolean): Map<string, string> | null {
  const [a, b] = [list(was), list(now)];
  const come = b.filter((x) => !a.includes(x));
  const out = new Map<string, string>();
  for (const x of a) {
    if (b.includes(x)) continue;
    if (alive(x)) return null;
    const [place, team] = entryOf(x);
    const i = come.findIndex((y) => entryOf(y)[0] === place);
    if (i < 0) continue;
    const [, to] = entryOf(come.splice(i, 1)[0]);
    if ((out.get(team) ?? to) !== to) return null;
    out.set(team, to);
  }
  return come.length ? null : out;
}

/** Правки этапа — на нынешний сохранённый прогноз. Заменённую команду меняем и в них, как это сделал сервер */
function carryStage(d: Draft, base: string, alive: (entry: string) => boolean, swap: (v: Value, to: (id: string) => string) => Value): Draft | null {
  if (d.base === base) return d;
  if (d.sent === base) return { ...d, base };
  const m = swaps(d.base, base, alive);
  return m && { ...d, base, value: m.size ? swap(d.value, (id) => m.get(id) ?? id) : d.value };
}

/** Прогноз, который игрок уже видел. По нему ясно, что администратор с тех пор заменил команду */
export const seenPicks = (id: string, me: string) => get(seenKey(id, me));
export const markSeen = (id: string, me: string, base: string | null) => (base === null ? drop(seenKey(id, me)) : set(seenKey(id, me), base));

// ------------------------------------------------------------------ этапы и вопросы

/** asked — когда страница спросила сервер о прогнозе */
const stageGate = (st: Stage, asked?: number): Gate => (st.status === 'draft' ? 'open' : deadlineGate(st.lock_at, st.status !== 'open', asked));

/** Освободить слоты команд, которых больше нет в этапе */
export function keepTeams(s: SwissSlots, roster: ReadonlySet<string>): { value: SwissSlots; gone: string[] } {
  const gone = slotsToPayload(s).map((p) => p.team_id).filter((id) => !roster.has(id));
  return gone.length ? { value: mapTeams(s, (id) => (roster.has(id) ? id : null)), gone } : { value: s, gone };
}
const mapTeams = (s: SwissSlots, to: (id: string) => string | null): SwissSlots => {
  const m = (l: (string | null)[]) => l.map((id) => id && to(id));
  return { '3-0': m(s['3-0']), advance: m(s.advance), '0-3': m(s['0-3']) };
};

/** Швейцарка и группы. Команда, которую сняли с этапа, освобождает слот, остальной выбор остаётся */
export function swissPart(st: Stage, roster: ReadonlySet<string>, base: string, asked?: number): Part {
  const alive = (x: string) => roster.has(entryOf(x)[1]);
  const gate = stageGate(st, asked);
  return {
    key: st.id,
    base,
    sign: (v) => {
      try {
        return swissSign(v as SwissSlots);
      } catch {
        return ''; // испорчен: дальше его отсеет fit
      }
    },
    fit: (v) => {
      const s = v as SwissSlots;
      const lists = [s['3-0'], s.advance, s['0-3']];
      if (!lists.every(Array.isArray)) return null;
      const picks = slotsToPayload(s);
      if (new Set(picks.map((p) => p.team_id)).size !== picks.length) return null;
      // администратор изменил число слотов: команды остаются в своих корзинах, пока хватает места
      const same = [st.slots_30, st.slots_adv, st.slots_03].every((n, i) => lists[i].length === n);
      return keepTeams(same ? s : slotsFromPicks(picks.map((p) => ({ ...p, stage_id: st.id })), st), roster);
    },
    carry: (d) =>
      carryStage(d, base, alive, (v, to) => {
        const has = new Set(slotsToPayload(v as SwissSlots).map((p) => p.team_id));
        return mapTeams(v as SwissSlots, (id) => (has.has(to(id)) ? id : to(id))); // новую команду игрок уже поставил сам
      }),
    gate: () => gate,
    strip: (v) => (gate === 'closed' ? null : v),
  };
}

/** Плей-офф: только матчи этого этапа и только команды, которые ещё могут их выиграть */
export function playoffPart(st: Stage, matches: PlayoffMatch[], base: string, asked?: number): Part {
  const possible = (sign: string) => new Set(list(picksSign(prunePicks(matches, Object.fromEntries(list(sign).map(entryOf))).value)));
  const gate = stageGate(st, asked);
  return {
    key: st.id,
    base,
    sign: (v) => picksSign(v as Picks),
    fit: (v) => (Object.keys(v).every((id) => matches.some((m) => m.id === id)) ? prunePicks(matches, v as Picks) : null),
    carry: (d) => {
      const alive = possible(d.base);
      return carryStage(d, base, (x) => alive.has(x), (v, to) => Object.fromEntries(Object.entries(v as Picks).map(([m, id]) => [m, to(id)])));
    },
    gate: () => gate,
    strip: (v) => (gate === 'closed' ? null : v),
  };
}

/** Бонусные вопросы. В черновике только изменённые ответы: они ложатся поверх сохранённых, у каждого вопроса свой срок */
export function bonusPart(tournamentId: string, questions: BonusQuestion[], saved: Picks, asked?: number): Part {
  const gates = new Map(questions.map((q) => [q.id, deadlineGate(q.lock_at, q.is_void || !!q.correct_option_id, asked)]));
  const base = picksSign(saved);
  const news = (v: Value) => Object.entries(v as Picks).filter(([q, o]) => o !== saved[q] && questions.some((x) => x.id === q && x.options.some((y) => y.id === o)));
  return {
    key: `bonus.${tournamentId}`,
    base,
    sign: (v) => picksSign({ ...saved, ...Object.fromEntries(news(v)) }),
    fit: (v) => ({ value: { ...saved, ...Object.fromEntries(news(v).filter(([q]) => questionOpen(questions.find((x) => x.id === q)!))) }, gone: [] }),
    carry: (d) => {
      if (d.base === base) return d;
      const before = Object.fromEntries(list(d.base).map(entryOf));
      // на другом устройстве иначе ответили на тот же вопрос
      return d.sent !== base && news(d.value).some(([q]) => before[q] !== saved[q]) ? null : { ...d, base };
    },
    gate: (v) => {
      const g = news(v).map(([q]) => gates.get(q)!);
      return (['closed', 'wait', 'maybe'] as const).find((x) => g.includes(x)) ?? 'open';
    },
    strip: (v) => {
      const all = Object.entries(v as Picks);
      const left = all.filter(([q]) => gates.get(q) !== 'closed');
      return left.length === all.length ? v : left.length ? Object.fromEntries(left) : null;
    },
  };
}

// ------------------------------------------------------------------ что сказать игроку

export type NoteKind = 'stale' | 'more' | 'reset' | 'closed' | 'wait' | 'signin';
export const NOTE_TEXT: Record<NoteKind, string> = {
  get stale() { return tt('На сервере сохранён другой прогноз — показываем его. Несохранённый остался в этом браузере.'); },
  get more() { return tt('В этом браузере есть ещё один несохранённый прогноз.'); },
  get reset() { return tt('Изменения сброшены.'); },
  get closed() { return tt('Изменения не сохранены: приём закрыт.'); },
  get wait() { return tt('Приём закрыт. Проверяем, что сохранено на сервере.'); },
  get signin() { return tt('Несохранённый прогноз остался в этом браузере — войди, чтобы его увидеть.'); },
};

export interface Note {
  kind?: NoteKind;
  /** снятые команды: их слоты освободились */
  gone: string[];
  /** кого на кого заменил администратор: сохранённый выбор перешёл новой команде */
  swapped: [string, string][];
}

export function noteText(n: Note, name: (id: string) => string): string {
  return [
    n.kind && NOTE_TEXT[n.kind],
    n.swapped.length > 0 && tt('Замена в составе: {teams}. Твой выбор перенесён.', { teams: n.swapped.map(([a, b]) => `${name(a)} → ${name(b)}`).join(', ') }),
    n.gone.length === 1 && tt('Команда {team} снята с этапа — выбери замену.', { team: name(n.gone[0]) }),
    n.gone.length > 1 && tt('Команды сняты с этапа: {teams}. Выбери замену.', { teams: n.gone.map(name).join(', ') }),
  ].filter(Boolean).join(' ');
}
