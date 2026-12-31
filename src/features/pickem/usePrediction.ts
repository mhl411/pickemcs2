import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { useAsync } from '../../hooks/useAsync';
import { clockMoved, clockSynced, clockZero, questionOpen, stagePhase } from '../../lib/stage-phase';
import type { MyEntry, Stage, TournamentBundle } from '../../lib/types';
import {
  bonusPart, declineOther, EMPTY, keepTeams, loadStash, markSeen, othersHave, playoffPart, review, saveStash, seenPicks, swaps, swissPart, takeOther, type Note, type Part, type Stash,
} from './draft';
import { hasStranger, picksFromList, picksSign, picksToPayload, prunePicks, rosterIds, slotsFromPicks, slotsToPayload, stageMatches, stageState, swissSign, type Picks, type SwissSlots } from './model';

/*
 * Прогноз игрока на экране: сохранённое на сервере + несохранённые правки поверх него (правило — в draft.ts).
 * Правки этого окна живут в памяти и сразу пишутся в браузер. Каждый новый ответ сервера сверяется с ними,
 * поэтому обновление данных не может ни стереть их, ни выдать за сохранённые.
 */

/** asked — когда ушёл запрос: о том, что было позже, ответ молчит. zero — по каким часам: их могли потом перевести */
type Dated<T> = T & { asked?: number; zero?: number };
async function dated<T extends object>(load: Promise<T | null>): Promise<Dated<T> | null> {
  const [asked, zero] = [Date.now(), clockZero()];
  const data = await load;
  return data && { ...data, asked, zero };
}

/** Турнир и прогноз игрока */
export function useGame(slug: string, me: string | null) {
  const bundle = useAsync(() => api.getBundle(slug), [slug]);
  const id = bundle.data?.tournament.id;
  const entry = useAsync(() => (id ? dated(api.getMyEntry(id)) : Promise.resolve(null)), [id, me]);
  const turn = useRef(0);
  /** ответы на уже ушедшие запросы не показывать: они старше того, что на экране */
  const forget = () => void turn.current++;
  useEffect(() => forget, [slug, me]);

  /**
   * Перечитать вместе и показать разом: порознь страница успела бы сказать «команду сняли», хотя сервер уже перенёс выбор на замену.
   * Прогноз — вторым, чтобы состав не оказался новее него. При ошибке на экране остаётся прежнее.
   */
  const refresh = async () => {
    const my = ++turn.current;
    let b = await api.getBundle(slug);
    const e = b && (await dated(api.getMyEntry(b.tournament.id)));
    if (b && e && hasStranger(b, e)) b = await api.getBundle(slug); // команду заменили между двумя ответами
    if (my !== turn.current) return;
    bundle.setData(b);
    if (e) entry.setData(e);
  };
  return { bundle, entry, refresh, forget };
}

/** Ключ бонусных вопросов там, где у этапов — их id */
export const BONUS = 'bonus';
const NO_ENTRY: MyEntry = { entry_id: null, swiss: [], playoffs: [], bonus: [], score: null };

interface Choice {
  swiss: Record<string, SwissSlots>;
  playoff: Record<string, Picks>;
  bonus: Picks;
}
type Value = SwissSlots | Picks;
interface Item extends Part {
  id: string;
  stage?: Stage;
  /** сохранённое, каким его показываем */
  saved: Value;
  gone: string[];
  /** приём идёт и состав полный */
  open: boolean;
  /** администратор заменил команду этой записи */
  alive: (entry: string) => boolean;
}
interface Local extends Stash {
  /** приём закрылся раньше, чем правки отправили */
  late?: boolean;
  swapped?: [string, string][];
  /** гостю: в браузере есть черновик вышедшего игрока */
  away?: boolean;
  /** о чём уже прочитали: 'maybe', 'signin' и id снятых команд */
  read?: string[];
}

type Game = Pick<TournamentBundle, 'tournament' | 'stages' | 'stageTeams' | 'matches' | 'questions'>;

/** known — прогноз игрока загружен (или это гость) и время сервера выяснено: до этого показывать и сохранять нечего */
export function usePrediction(
  b: Game | null | undefined,
  entry: { data?: Dated<MyEntry> | null; setData(data: MyEntry): void },
  me: string | null,
  known: boolean,
  forget: () => void = () => {},
) {
  const [local, setLocal] = useState<Record<string, Local>>({});
  const [saving, setSaving] = useState(false);

  const describe = (): Item[] => {
    if (!b) return [];
    const { asked: at, zero } = entry.data ?? {};
    // часы с тех пор перевели: до срока спрашивали или после, уже не понять — считаем, что давно
    const asked = zero !== undefined && clockMoved(zero) ? 0 : at;
    const mine = entry.data ?? NO_ENTRY;
    const out = b.stages.map((st): Item => {
      const open = stageState(b, st) === 'open';
      // на открытом этапе снятую команду сервер уже не примет; закрытый показываем ровно как сохранён
      const trim = stagePhase(st) === 'open';
      if (st.kind === 'swiss') {
        const roster = rosterIds(b, st);
        const raw = slotsFromPicks(mine.swiss.filter((p) => p.stage_id === st.id), st);
        const fit = trim ? keepTeams(raw, roster) : { value: raw, gone: [] };
        return { ...swissPart(st, roster, swissSign(raw), asked), id: st.id, stage: st, saved: fit.value, gone: fit.gone, open, alive: (x) => [...roster].some((id) => x.endsWith(`:${id}`)) };
      }
      const ms = stageMatches(b, st);
      const raw = picksFromList(mine.playoffs.filter((p) => ms.some((m) => m.id === p.match_id)));
      const fit = trim ? prunePicks(ms, raw) : { value: raw, gone: [] };
      return { ...playoffPart(st, ms, picksSign(raw), asked), id: st.id, stage: st, saved: fit.value, gone: fit.gone, open, alive: (x) => ms.some((m) => m.round === 1 && [m.team_a, m.team_b].some((id) => id && x.endsWith(`:${id}`))) };
    });
    // без вопросов (их нет или, как на главной, о них не спрашивали) черновик ответов не трогаем: он показался бы пустым и удалился
    if (!b.questions.length) return out;
    const saved = Object.fromEntries(mine.bonus.map((a) => [a.question_id, a.option_id]));
    return [...out, { ...bonusPart(b.tournament.id, b.questions, saved, asked), id: BONUS, saved, gone: [], open: b.questions.some(questionOpen), alive: () => true }];
  };
  // пересчитать, когда закрылся этап или вопрос, прервался или продолжился приём, пришло время сервера
  const gates = b ? [clockSynced(), ...b.stages.map((s) => stageState(b, s)), ...b.questions.map(questionOpen)].join() : '';
  const items = useMemo(describe, [b, entry.data, gates]); // eslint-disable-line react-hooks/exhaustive-deps

  /** чьи правки сейчас в памяти: выйти или войти могли в соседнем окне, пока страница открыта */
  const owner = useRef(me);
  // до отрисовки: иначе доска на кадр показала бы сохранённое без правок
  useLayoutEffect(() => {
    if (!b || !known) return setLocal({}); // чей это прогноз, ещё неизвестно
    const own = owner.current === me;
    if (own && saving) return; // решим, когда придёт ответ
    owner.current = me;
    const next: Record<string, Local> = {};
    for (const p of items) {
      const was = own ? local[p.id] : undefined;
      const stored: Local = was ?? { ...loadStash(p.key, me), away: !me && othersHave(p.key) };
      const { late, ...stash } = review(stored, p, !was);
      const now: Local = { ...stored, ...stash, late: stored.late || late };
      saveStash(p.key, me, stored, now);
      if (me && p.stage) {
        const seen = seenPicks(p.key, me);
        const swap = p.open && seen !== null ? swaps(seen, p.base, p.alive) : null;
        // о замене говорим, пока игрок не закроет строку или не сохранит прогноз сам
        now.swapped = swap?.size ? [...swap] : undefined;
        if (p.gate({}) === 'closed') markSeen(p.key, me, null);
        else if (!swap?.size && seen !== p.base && p.open) markSeen(p.key, me, p.base);
      }
      next[p.id] = now;
    }
    setLocal(next);
  }, [items, known, me, saving]); // eslint-disable-line react-hooks/exhaustive-deps

  const at = (id: string): Local => local[id] ?? EMPTY;
  const item = (st?: Stage) => items.find((p) => p.id === (st?.id ?? BONUS))!;
  /** Правки, которые сейчас на доске */
  const shown = (p: Item): Value | null => {
    const d = at(p.id).mine;
    return d && !(p.stage && !saving && p.gate(d.value) === 'maybe') ? (p.fit(d.value)?.value ?? null) : null;
  };

  const choice: Choice = { swiss: {}, playoff: {}, bonus: {} };
  const notes: Record<string, Note> = {};
  let unsure = false;
  for (const p of items) {
    const v = shown(p) ?? p.saved;
    if (!p.stage) choice.bonus = v as Picks;
    else if (p.stage.kind === 'swiss') choice.swiss[p.id] = v as SwissSlots;
    else choice.playoff[p.id] = v as Picks;

    const l = at(p.id);
    const read = l.read ?? [];
    const gate = l.mine && !saving ? p.gate(l.mine.value) : 'open';
    if (gate === 'wait') unsure = true;
    const kind = l.late || (gate === 'maybe' && !read.includes(gate)) ? 'closed' : gate === 'wait' ? 'wait' : !p.open ? undefined : l.spare ? (l.spare.undo ? 'reset' : l.mine ? 'more' : 'stale') : l.guest ? 'more' : l.away && !l.mine && !read.includes('signin') ? 'signin' : undefined;
    const gone = p.open ? ((l.mine && p.fit(l.mine.value)?.gone) || p.gone).filter((id) => !read.includes(id)) : [];
    const swapped = (p.open && l.swapped) || [];
    if (kind || gone.length || swapped.length) notes[p.id] = { kind, gone, swapped };
  }

  // для ответов, которые придут позже: что на экране к тому времени
  const latest = useRef({ me, local, entry: entry.data });
  latest.current = { me, local, entry: entry.data };
  const put = (p: Item, now: Local) => {
    saveStash(p.key, me, latest.current.local[p.id] ?? EMPTY, now);
    setLocal((x) => ({ ...x, [p.id]: now }));
  };
  const edit = (p: Item, value: Value) => {
    const l = at(p.id);
    // вернул как было — правок нет; но если отправка без ответа, на сервере может быть уже другое
    const same = p.sign(value) === p.base && !l.mine?.sent;
    put(p, { ...l, late: false, mine: same ? null : { at: Date.now(), base: p.base, sent: l.mine?.sent, value } });
  };
  /** Игрок прочитал строку: предложенное больше не предлагаем, о заменах не напоминаем */
  const settled = (p: Item, l: Local): Local => {
    if (me && p.stage && l.swapped) markSeen(p.key, me, p.base);
    return { ...l, ...declineOther(p.key, me, l), late: false, swapped: undefined };
  };

  return {
    choice,
    notes,
    saving,
    /** приём закрылся, а на доске несохранённое: сервер надо спросить ещё раз, прежде чем говорить «не сохранено» */
    unsure,
    dismiss: (id: string) => {
      const p = items.find((x) => x.id === id)!;
      const gone = notes[id]?.gone ?? [];
      put(p, { ...(notes[id]?.kind === 'closed' ? { ...at(id), late: false } : settled(p, at(id))), read: [...(at(id).read ?? []), 'maybe', 'signin', ...gone] });
    },
    /** Показать предложенный прогноз; то, что было на доске, предложим взамен */
    take: (id: string) => {
      const p = items.find((x) => x.id === id)!;
      put(p, { ...at(id), ...takeOther(at(id), p.base) });
    },
    /** есть несохранённое; без этапа — бонусные вопросы */
    dirty: (st?: Stage) => {
      const p = item(st);
      const v = p && shown(p);
      return !!v && p.sign(v) !== p.sign(p.saved);
    },
    setSwiss: (st: Stage, s: SwissSlots) => edit(item(st), s),
    setPlayoff: (st: Stage, p: Picks) => edit(item(st), p),
    // в черновике только изменённые ответы: остальные мог поменять и сам игрок на другом устройстве
    setAnswer: (question: string, option: string) => edit(item(), { ...((at(BONUS).mine?.value as Picks | undefined) ?? {}), [question]: option }),
    reset: (st?: Stage) => {
      const p = item(st);
      const l = at(p.id);
      put(p, { ...l, late: false, mine: null, spare: l.mine ? { ...l.mine, undo: true } : l.spare });
    },
    /** Отправить на сервер. Ошибка уходит вызвавшему, выбор при ней остаётся на экране */
    save: async (st?: Stage) => {
      const p = item(st);
      const value = shown(p) ?? p.saved;
      const sent = p.sign(value);
      let part: (mine: MyEntry) => Partial<MyEntry>;
      let send: () => Promise<void>;
      if (!st) {
        const list = Object.entries(value as Picks).filter(([q, o]) => o !== (p.saved as Picks)[q]).map(([question_id, option_id]) => ({ question_id, option_id }));
        part = (mine) => ({ bonus: [...mine.bonus.filter((a) => !list.some((x) => x.question_id === a.question_id)), ...list] });
        send = () => api.submitBonus(b!.tournament.id, list);
      } else if (st.kind === 'swiss') {
        const list = slotsToPayload(value as SwissSlots);
        part = (mine) => ({ swiss: [...mine.swiss.filter((x) => x.stage_id !== st.id), ...list.map((x) => ({ ...x, stage_id: st.id }))] });
        send = () => api.submitStage(st.id, list);
      } else {
        const ms = stageMatches(b!, st);
        const list = picksToPayload(value as Picks);
        part = (mine) => ({ playoffs: [...mine.playoffs.filter((x) => !ms.some((m) => m.id === x.match_id)), ...list] });
        send = () => api.submitStage(st.id, list);
      }
      // ответ может потеряться: по этой подписи узнаем своё сохранение, когда перечитаем прогноз
      const { mine } = at(p.id);
      if (mine) put(p, { ...at(p.id), mine: { ...mine, sent } });
      setSaving(true);
      forget();
      try {
        await send();
      } finally {
        setSaving(false);
        forget();
      }
      const now = latest.current;
      if (now.me !== me) return; // пока ждали ответа, вошёл другой игрок
      const l = now.local[p.id] ?? EMPTY;
      // выбор мог измениться, пока шёл ответ: это уже правки поверх сохранённого
      // (ответ на вопрос, который за это время закрылся, — тоже: скажем, что он не сохранён)
      const more = l.mine && p.sign(st ? (p.fit(l.mine.value)?.value ?? value) : l.mine.value) !== sent;
      put(p, { ...settled(p, l), mine: more ? { ...l.mine!, base: sent, sent: undefined } : null });
      if (st) markSeen(p.key, me!, sent);
      const saved = now.entry ?? NO_ENTRY;
      entry.setData({ ...saved, ...part(saved) });
    },
  };
}
