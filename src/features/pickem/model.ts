import type { PlayoffMatch, PlayoffPick, SwissBucket, SwissPick } from '../../lib/types';
import { SWISS_BUCKETS } from '../../lib/constants';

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

export type PlayoffPicks = Record<string, string>;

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

/** Выбрать победителя и каскадно сбросить ставшие недействительными исходы дальше по сетке */
export function setWinner(matches: PlayoffMatch[], picks: PlayoffPicks, matchId: string, teamId: string | null): PlayoffPicks {
  const n = { ...picks };
  if (teamId) n[matchId] = teamId;
  else delete n[matchId];
  const rounds = [...new Set(matches.map((m) => m.round))].filter((x) => x > 1).sort((a, b) => a - b);
  for (const round of rounds) {
    for (const m of matches.filter((x) => x.round === round)) {
      const [a, b] = matchTeams(matches, n, m);
      if (n[m.id] && n[m.id] !== a && n[m.id] !== b) delete n[m.id];
    }
  }
  return n;
}

export function bucketOfSlotId(id: string): SlotRef | null {
  const [kind, bucket, index] = id.split('|');
  if (kind !== 'slot') return null;
  return { bucket: bucket as SwissBucket, index: Number(index) };
}
