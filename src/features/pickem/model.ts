import type { MyEntry, PlayoffMatch, PlayoffPick, Stage, SwissBucket, SwissPick, TournamentBundle } from '../../lib/types';
import { SWISS_BUCKETS } from '../../lib/constants';
import { stagePhase, type StagePhase } from '../../lib/stage-phase';

type Lineup = Pick<TournamentBundle, 'stageTeams' | 'matches'>;
export const rosterIds = (b: Lineup, st: Stage) => new Set(b.stageTeams.filter((x) => x.stage_id === st.id).map((x) => x.team_id));
export const stageMatches = (b: Lineup, st: Stage) => b.matches.filter((m) => m.stage_id === st.id);
/** Участники известны полностью: без этого сервер прогнозы не примет (зеркало public.stage_ready) */
export function rosterReady(b: Lineup, st: Stage): boolean {
  if (st.kind === 'swiss') return rosterIds(b, st).size === st.team_count;
  const first = stageMatches(b, st).filter((m) => m.round === 1);
  return first.length > 0 && first.every((m) => m.team_a && m.team_b);
}

/** paused — этап открыт, но состав неполный: администратор меняет команду */
export type StageState = StagePhase | 'paused';
export function stageState(b: Lineup, st: Stage): StageState {
  const phase = stagePhase(st);
  return phase === 'open' && !rosterReady(b, st) ? 'paused' : phase;
}

export type SwissSlots = Record<SwissBucket, (string | null)[]>;
export interface SlotRef {
  bucket: SwissBucket;
  index: number;
}

/** Число слотов в корзинах этапа (настраивается в админке; по умолчанию швейцарка 2 / 6 / 2) */
export interface SlotConfig {
  slots_30: number;
  slots_adv: number;
  slots_03: number;
}
export const DEFAULT_CFG: SlotConfig = { slots_30: 2, slots_adv: 6, slots_03: 2 };
export const totalSlots = (c: SlotConfig) => c.slots_30 + c.slots_adv + c.slots_03;

export const emptySlots = (c: SlotConfig = DEFAULT_CFG): SwissSlots => ({
  '3-0': Array(c.slots_30).fill(null),
  advance: Array(c.slots_adv).fill(null),
  '0-3': Array(c.slots_03).fill(null),
});

export function slotsFromPicks(picks: SwissPick[], c: SlotConfig = DEFAULT_CFG): SwissSlots {
  const s = emptySlots(c);
  for (const p of picks) {
    const i = s[p.bucket].indexOf(null);
    if (i >= 0) s[p.bucket][i] = p.team_id;
  }
  return s;
}

export function slotsToPayload(s: SwissSlots): { team_id: string; bucket: SwissBucket }[] {
  return SWISS_BUCKETS.flatMap(({ key }) => s[key].filter((x): x is string => !!x).map((team_id) => ({ team_id, bucket: key })));
}

/** Подпись выбора: одинаковый прогноз — одинаковая строка, порядок внутри корзины не важен */
export const swissSign = (s: SwissSlots) => slotsToPayload(s).map((p) => `${p.bucket}:${p.team_id}`).sort().join();

export function findTeam(s: SwissSlots, teamId: string): SlotRef | null {
  for (const { key } of SWISS_BUCKETS) {
    const i = s[key].indexOf(teamId);
    if (i >= 0) return { bucket: key, index: i };
  }
  return null;
}

export function filledCount(s: SwissSlots): number {
  return SWISS_BUCKETS.reduce((n, { key }) => n + s[key].filter(Boolean).length, 0);
}

export function removeTeam(s: SwissSlots, teamId: string): SwissSlots {
  const n: SwissSlots = { '3-0': [...s['3-0']], advance: [...s.advance], '0-3': [...s['0-3']] };
  const at = findTeam(n, teamId);
  if (at) n[at.bucket][at.index] = null;
  return n;
}

/**
 * Поставить команду в секцию. Если указан index и он занят —
 * команды меняются местами (если источник был слотом) либо вытесненная уходит в пул.
 * Возвращает null, если секция заполнена.
 */
export function placeTeam(s: SwissSlots, teamId: string, bucket: SwissBucket, index?: number): SwissSlots | null {
  const from = findTeam(s, teamId);
  const n = removeTeam(s, teamId);
  let target = index;
  if (target == null) {
    if (from?.bucket === bucket) return s;
    target = n[bucket].indexOf(null);
    if (target < 0) return null;
  }
  const displaced = n[bucket][target];
  n[bucket][target] = teamId;
  if (displaced && displaced !== teamId && from) n[from.bucket][from.index] = displaced;
  return n;
}

// ------------------------------------------------------------------ плей-офф

/** Матч → победитель или бонусный вопрос → ответ */
export type Picks = Record<string, string>;
export type PlayoffPicks = Picks;
export const picksSign = (p: Picks) => Object.entries(p).map(([k, v]) => `${k}:${v}`).sort().join();

export function picksFromList(list: PlayoffPick[]): PlayoffPicks {
  return Object.fromEntries(list.map((p) => [p.match_id, p.team_id]));
}

export function picksToPayload(p: PlayoffPicks): PlayoffPick[] {
  return Object.entries(p).map(([match_id, team_id]) => ({ match_id, team_id }));
}

/** Участники матча в сетке пользователя: QF — из базы, далее — выбранные победители */
export function matchTeams(matches: PlayoffMatch[], picks: PlayoffPicks, m: PlayoffMatch): [string | null, string | null] {
  if (m.round === 1) return [m.team_a, m.team_b];
  const feeders = matches.filter((x) => x.round === m.round - 1 && Math.ceil(x.slot / 2) === m.slot).sort((a, b) => a.slot - b.slot);
  return [picks[feeders[0]?.id] ?? null, picks[feeders[1]?.id] ?? null];
}

/**
 * Убрать исходы, которых уже не может быть: команду сняли с пары или она не дошла до этого раунда.
 * gone — команды, которых больше нет в парах первого раунда.
 */
export function prunePicks(matches: PlayoffMatch[], picks: PlayoffPicks): { value: PlayoffPicks; gone: string[] } {
  const value: PlayoffPicks = {};
  const gone: string[] = [];
  for (const m of [...matches].sort((a, b) => a.round - b.round)) {
    const pick = picks[m.id];
    if (!pick) continue;
    if (matchTeams(matches, value, m).includes(pick)) value[m.id] = pick;
    else if (m.round === 1) gone.push(pick);
  }
  return { value, gone };
}

/** В прогнозе есть команда, которой нет в составе этапа: между ответами о турнире и о прогнозе её заменили */
export function hasStranger(b: Lineup, e: Pick<MyEntry, 'swiss' | 'playoffs'>): boolean {
  if (e.swiss.some((p) => !b.stageTeams.some((x) => x.stage_id === p.stage_id && x.team_id === p.team_id))) return true;
  return e.playoffs.some((p) => {
    const st = b.matches.find((m) => m.id === p.match_id)?.stage_id;
    return !b.matches.some((m) => m.stage_id === st && (m.team_a === p.team_id || m.team_b === p.team_id));
  });
}

/** Выбрать победителя и каскадно сбросить ставшие недействительными исходы дальше по сетке */
export function setWinner(matches: PlayoffMatch[], picks: PlayoffPicks, matchId: string, teamId: string | null): PlayoffPicks {
  const n = { ...picks };
  if (teamId) n[matchId] = teamId;
  else delete n[matchId];
  return prunePicks(matches, n).value;
}
export function bucketOfSlotId(id: string): SlotRef | null {
  const [kind, bucket, index] = id.split('|');
  if (kind !== 'slot') return null;
  return { bucket: bucket as SwissBucket, index: Number(index) };
}
