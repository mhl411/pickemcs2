import { swissRecords, type TeamRecord } from '../../features/pickem/live';
import type { PlayoffMatch, ResultBucket, SettlementBlocker, Stage, SwissMatch, SwissResult, Team, Tournament, TournamentBundle } from '../../lib/types';

/*
 * Правила админки турниров без React и переводов. Проверяет всё равно сервер (миграция 0025),
 * здесь — чтобы показать причину до нажатия и не отправлять лишнего.
 */

const ISO = /^\d{4}-\d\d-\d\dT/;
const same = (a: unknown, b: unknown) =>
  typeof a === 'string' && typeof b === 'string' && ISO.test(a) && ISO.test(b) ? Date.parse(a) === Date.parse(b) : JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Только то, что отличается от сохранённого: остальное могло поменяться на сервере, и возвращать старое нельзя */
export function changes<T extends object>(base: T, edit: Partial<T>): Partial<T> {
  return Object.fromEntries(Object.entries(edit).filter(([k, v]) => !same(v, base[k as keyof T]))) as Partial<T>;
}

/** Поменялось ли на сервере то, что уходит целиком (список долей, статус вместе с дедлайном): сохранить поверх — вернуть прежнее */
export const moved = <T extends object>(base: T, now: T, keys: (keyof T)[]) => keys.some((k) => !same(base[k], now[k]));

/** Список чисел поменяли с двух сторон: от своей правки остаются только свои места */
function mergeList(was: unknown, mine: unknown, now: unknown): unknown[] | null {
  if (!Array.isArray(was) || !Array.isArray(mine) || !Array.isArray(now) || was.length !== now.length || mine.length !== now.length) return null;
  return now.map((x, i) => (same(mine[i], was[i]) ? x : mine[i]));
}
/**
 * Правка mine набрана поверх was, а на сервере теперь now: что от неё остаётся.
 * Тронутое поле поменялось и там: поля drop берутся с сервера, остальные правки ложатся поверх нового.
 * locked — поля, которые теперь закрыты: их правка ушла бы вместе с другими, и сервер отказал бы во всём.
 * sent — то, что только что сохранили: такое значение на сервере не чужое. clash — поменялось то, что правили.
 */
export function rebase<T extends object>(was: T, mine: Partial<T>, now: T, { drop = [], locked = [], sent = {} }: { drop?: (keyof T)[]; locked?: (keyof T)[]; sent?: Partial<T> } = {}) {
  let clash = false;
  const left: Partial<T> = {};
  for (const k of Object.keys(mine) as (keyof T)[]) {
    if (locked.includes(k)) continue;
    const theirs = !same(was[k], now[k]) && !(k in sent && same(sent[k], now[k]));
    const list = theirs && mergeList(was[k], mine[k], now[k]);
    clash ||= theirs;
    if (list) left[k] = list as T[keyof T];
    else if (!theirs || !drop.includes(k)) left[k] = mine[k];
  }
  const v = changes(now, left);
  return { v, clash: clash && Object.keys(v).length > 0 };
}

const CYR: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p',
  р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
};
/** Адрес турнира из названия: «Кубок СНГ 2027» → kubok-sng-2027 */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[а-яё]/g, (c) => CYR[c] ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 48)
    .replace(/^-|-$/g, '');
}
export const slugOk = (slug: string) => /^[a-z0-9-]{3,48}$/.test(slug);

// ------------------------------------------------------------------ этапы
type Phased = Pick<Stage, 'status' | 'lock_at'>;
const isLocked = (s: Phased, now: number) => s.status === 'locked' || s.status === 'settled' || (s.status === 'open' && now >= Date.parse(s.lock_at));

/** Первый этап закрыт: призовые правила больше не меняются */
export const rulesLocked = (stages: Phased[], now = Date.now()) => stages.some((s) => isLocked(s, now));

/** Результаты вносятся после дедлайна: иначе прогноз можно сделать, зная итог, а этап с итогами уже не открыть */
export const resultsAllowed = (s: Phased, now = Date.now()) => isLocked(s, now) || (s.status === 'draft' && now >= Date.parse(s.lock_at));

/** У матчей есть время начала — на сервере выполнена миграция 0025 */
export const hasMatchTime = (b: TournamentBundle) => [...b.matches, ...b.swissMatches].some((m) => m.starts_at !== undefined);

/** Сохранённый состав этапа: у швейцарки и групп по посеву, у плей-офф — по парам первого раунда */
export function stageTeamIds(b: TournamentBundle, s: Stage): string[] {
  if (s.kind === 'swiss')
    return b.stageTeams
      .filter((x) => x.stage_id === s.id)
      .sort((x, y) => (x.seed ?? 99) - (y.seed ?? 99))
      .map((x) => x.team_id);
  return firstRound(b, s).flatMap((m) => [m.team_a, m.team_b]).filter((x): x is string => !!x);
}
export const firstRound = (b: TournamentBundle, s: Stage) => b.matches.filter((m) => m.stage_id === s.id && m.round === 1).sort((x, y) => x.slot - y.slot);
/** Сколько команд играет этап */
export const stageSize = (b: TournamentBundle, s: Stage) => (s.kind === 'swiss' ? s.team_count : firstRound(b, s).length * 2);
export const nextStage = (b: TournamentBundle, s: Stage): Stage | undefined => b.stages.filter((x) => x.ord > s.ord).sort((x, y) => x.ord - y.ord)[0];

export function hasResults(b: TournamentBundle, s: Stage): boolean {
  return (
    b.swissResults.some((r) => r.stage_id === s.id) ||
    [...b.swissMatches, ...b.matches].some((m) => m.stage_id === s.id && (m.winner || m.score_a != null || m.score_b != null))
  );
}

// ------------------------------------------------------------------ итоги швейцарки и групп
export const RESULT_KEYS: ResultBucket[] = ['3-0', 'advance', '0-3', 'eliminated'];
export const resultLimits = (s: Stage): Record<ResultBucket, number> => ({
  '3-0': s.slots_30,
  advance: s.slots_adv,
  '0-3': s.slots_03,
  eliminated: s.team_count - s.slots_30 - s.slots_adv - s.slots_03,
});

/** Итог команды по её матчам: 3 победы — проход, 3 поражения — вылет */
export const bucketOf = (r: TeamRecord | undefined): ResultBucket | null =>
  !r ? null : r.w >= 3 ? (r.l ? 'advance' : '3-0') : r.l >= 3 ? (r.w ? 'eliminated' : '0-3') : null;

/** Внесённые итоги, которые противоречат матчам: с ними сервер не продвинет этап и не рассчитает турнир */
export function mismatches(s: Stage, results: Pick<SwissResult, 'team_id' | 'bucket'>[], matches: SwissMatch[]): { team_id: string; actual: ResultBucket }[] {
  if (s.kind !== 'swiss' || s.variant !== 'swiss') return [];
  const rec = swissRecords(matches.filter((m) => m.stage_id === s.id));
  return results.flatMap(({ team_id, bucket }) => {
    const actual = bucketOf(rec.get(team_id));
    return actual && actual !== bucket ? [{ team_id, actual }] : [];
  });
}

/** Все итоги внесены: у швейцарки корзины заполнены ровно, у плей-офф есть победитель в каждом матче */
export function stageComplete(b: TournamentBundle, s: Stage): boolean {
  if (s.kind === 'playoffs') {
    const ms = b.matches.filter((m) => m.stage_id === s.id);
    return ms.length > 0 && ms.every((m) => m.winner);
  }
  const res = b.swissResults.filter((r) => r.stage_id === s.id);
  const lim = resultLimits(s);
  return RESULT_KEYS.every((k) => res.filter((r) => r.bucket === k).length === lim[k]);
}

export const passedIds = (b: TournamentBundle, s: Stage) => b.swissResults.filter((r) => r.stage_id === s.id && (r.bucket === '3-0' || r.bucket === 'advance')).map((r) => r.team_id);

export interface AdvanceDiff {
  /** прошли этот этап, а в составе следующего их нет */
  missing: string[];
  /** стоят в следующем, хотя этот этап не прошли */
  extra: string[];
  /** в следующем этапе, но этот не играли */
  invited: string[];
  /** состав следующего заполнен полностью */
  full: boolean;
}
/** Плей-офф заполнен не весь, но лишних команд в нём нет: пары просто ещё расставляют */
export const pairsPending = (next: Stage, diff: AdvanceDiff) => next.kind === 'playoffs' && !diff.full && !diff.extra.length;
/** Совпадает ли состав следующего этапа с итогами этого: итоги могли исправить уже после перехода */
export function advanceDiff(b: TournamentBundle, s: Stage, next: Stage): AdvanceDiff {
  const inNext = stageTeamIds(b, next);
  const played = new Set(stageTeamIds(b, s));
  const passed = passedIds(b, s);
  return {
    missing: passed.filter((id) => !inNext.includes(id)),
    extra: inNext.filter((id) => played.has(id) && !passed.includes(id)),
    invited: inNext.filter((id) => !played.has(id)),
    full: inNext.length === stageSize(b, next),
  };
}

// ---- правки поверх данных, которые тем временем сменились: was — что видел админ, mine — что он ввёл, now — что в базе сейчас
export const mergeRoster = (was: string[], mine: string[], now: string[]): string[] => [
  ...now.filter((id) => mine.includes(id) || !was.includes(id)),
  ...mine.filter((id) => !was.includes(id) && !now.includes(id)),
];
type Marks = Record<string, ResultBucket>;
export const mergeMarks = (roster: string[]) => (was: Marks, mine: Marks, now: Marks): Marks =>
  Object.fromEntries(
    roster.flatMap((id) => {
      const v = mine[id] === was[id] ? now[id] : mine[id];
      return v ? [[id, v]] : [];
    }),
  );
/** Поставить команду в пару. Она уже стоит в другой → места меняются, а не пустеют */
export const putTeam = (pairs: string[][], i: number, side: number, id: string): string[][] => {
  const own = pairs[i][side];
  return pairs.map((p, j) => p.map((x, s) => (j === i && s === side ? id : id && x === id ? own : x)));
};
export const mergePairs = (was: string[][], mine: string[][], now: string[][]): string[][] =>
  mine.reduce((out, p, i) => p.reduce((o, id, s) => (id === was[i][s] || !o[i] ? o : putTeam(o, i, s, id)), out), now);

/** Приглашённые сеются по рейтингу Valve; команды без места — в конце, в порядке добавления */
export const byRank = (ids: string[], teamMap: Map<string, Team>) => [...ids].sort((x, y) => (teamMap.get(x)?.world_rank ?? 999) - (teamMap.get(y)?.world_rank ?? 999));

// ------------------------------------------------------------------ матчи
export type BestOf = SwissMatch['best_of'];
const mapsToWin = (bo: BestOf) => (bo + 1) / 2;

/** Кто выиграл серию. 1:0 в Bo3 — ещё не конец; Bo1 пишут и картами (1:0), и раундами (13:7) */
export function seriesWinner(a: number | null, b: number | null, bo: BestOf): 'a' | 'b' | null {
  if (a == null || b == null || a === b) return null;
  const hi = Math.max(a, b);
  const lo = Math.min(a, b);
  const done = bo === 1 ? hi === 1 || (hi >= 13 && hi - lo >= 2) : hi >= mapsToWin(bo);
  return done ? (a > b ? 'a' : 'b') : null;
}
/** Счёта, которого в серии быть не может: 3:1 в Bo3 или 2:2 */
export const badScore = (a: number | null, b: number | null, bo: BestOf) =>
  bo > 1 && (Math.max(a ?? 0, b ?? 0) > mapsToWin(bo) || (a === mapsToWin(bo) && b === a));

/**
 * До скольких побед финал: в базе этого нет. picked — выбор админа. Иначе видно по счёту: в Bo3 две победы отмечают победителя сами,
 * поэтому 2:1 без победителя — это Bo5. Счёта нет — финал мейджора Bo5, остальных — Bo3
 */
export function finalBestOf(t: Pick<Tournament, 'format'>, final: PlayoffMatch | undefined, picked: BestOf | null = null): BestOf {
  const hi = Math.max(final?.score_a ?? 0, final?.score_b ?? 0);
  if (hi >= 3) return 5;
  if (picked) return picked;
  if (hi === 2) return final?.winner ? 3 : 5;
  return t.format === 'major' ? 5 : 3;
}

/** Матчи дальше по сетке, результаты которых сбросит смена победителя в m */
export function laterResults(matches: PlayoffMatch[], m: PlayoffMatch): PlayoffMatch[] {
  const out: PlayoffMatch[] = [];
  let at: PlayoffMatch | undefined = m;
  for (;;) {
    const prev: PlayoffMatch = at;
    at = matches.find((x) => x.stage_id === prev.stage_id && x.round === prev.round + 1 && x.slot === Math.ceil(prev.slot / 2));
    if (!at || !(at.winner || at.score_a != null || at.score_b != null)) return out;
    out.push(at);
    if (!at.winner) return out;
  }
}

export interface MatchDoubts {
  /** в этом раунде команда уже играет — сервер не примет */
  busy: string[];
  /** эта пара в этапе уже была */
  repeat: boolean;
  /** счёт команды по прошлым раундам не совпадает с выбранным пулом */
  pool: { team_id: string; record: string }[];
}
/** Что подозрительно в матче, который вносит админ */
export function matchDoubts(s: Stage, list: SwissMatch[], m: Pick<SwissMatch, 'round' | 'pool' | 'team_a' | 'team_b'> & { id?: string }): MatchDoubts {
  const others = list.filter((x) => x.id !== m.id);
  const pair = [m.team_a, m.team_b];
  const plays = (x: SwissMatch, id: string) => x.team_a === id || x.team_b === id;
  const repeat = others.some((x) => pair.every((id) => plays(x, id)));
  if (s.variant !== 'swiss') return { busy: [], repeat, pool: [] };
  const rec = swissRecords(others.filter((x) => x.round < m.round));
  return {
    busy: pair.filter((id) => others.some((x) => x.round === m.round && plays(x, id))),
    repeat,
    pool: pair.flatMap((team_id) => {
      const r = rec.get(team_id) ?? { w: 0, l: 0 };
      const record = `${r.w}:${r.l}`;
      return record === m.pool ? [] : [{ team_id, record }];
    }),
  };
}

// ------------------------------------------------------------------ расчёт
/** Что мешает рассчитать турнир — для базы без миграции 0025: новая отвечает сама (SettlementPreview.blockers) */
export function localBlockers(b: TournamentBundle, now = Date.now()): SettlementBlocker[] {
  const out: SettlementBlocker[] = [];
  const add = (code: string, detail: string | null = null) => out.push({ code, detail });
  if (!b.tournament.season_id) add('SEASON_REQUIRED');
  const open = b.stages.find((s) => now < Date.parse(s.lock_at));
  if (open) add('STAGES_NOT_LOCKED', open.name);
  for (const s of b.stages) {
    if (stageComplete(b, s)) continue;
    add(s.kind === 'swiss' ? 'SWISS_RESULTS_INCOMPLETE' : 'PLAYOFF_RESULTS_INCOMPLETE', s.name);
  }
  for (const s of b.stages) {
    if (mismatches(s, b.swissResults.filter((r) => r.stage_id === s.id), b.swissMatches).length) add('SWISS_RESULTS_MISMATCH', s.name);
  }
  const q = b.questions.find((x) => !x.is_void && !x.correct_option_id);
  if (q) add('BONUS_RESULTS_INCOMPLETE', q.prompt);
  return out;
}
