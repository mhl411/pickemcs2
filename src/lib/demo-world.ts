/**
 * Генерация демо-турниров для локального режима: структура по формату (зеркало серверного
 * _tournament_bootstrap), посев следующего этапа (зеркало _stage_advanced и _bracket_order)
 * и детерминированная симуляция швейцарки/плей-офф для «сыгранного» Major.
 */
import type { PlayoffMatch, PlayoffPick, ResultBucket, Stage, StageStatus, StageTeam, SwissMatch, SwissPick, SwissResult, Tournament, TournamentBundle } from './types';
import type { TeamRecord } from '../features/pickem/live';
import { uuid } from './format';

const DAY = 86_400_000;

export function roundsFor(size: number): number {
  return size === 4 ? 2 : size === 8 ? 3 : 4;
}

/** Этапы и пустая сетка плей-офф по формату турнира */
export function createStructure(t: Tournament, status: StageStatus): { stages: Stage[]; matches: PlayoffMatch[] } {
  const start = Date.parse(t.starts_at);
  const size = t.playoff_size;
  const base = { tournament_id: t.id, status, team_count: 16, slots_30: 2, slots_adv: 6, slots_03: 2 };
  const stages: Stage[] = [];
  if (t.format === 'major') {
    for (let i = 0; i < 3; i++) {
      stages.push({ ...base, id: uuid(), ord: i + 1, kind: 'swiss', variant: 'swiss', name: `Stage ${i + 1}`, lock_at: new Date(start + i * 3 * DAY).toISOString() });
    }
  } else if (t.format === 'swiss_playoffs') {
    // из швейцарки до 3 побед проходит ровно половина: 4 ← 8 команд (1/3/1), 8 ← 16 (2/6/2), 16 ← 32 (4/12/4)
    stages.push({ ...base, id: uuid(), ord: 1, kind: 'swiss', variant: 'swiss', name: 'Swiss Stage', lock_at: t.starts_at, team_count: size * 2, slots_30: size / 4, slots_adv: size - size / 4, slots_03: size / 4 });
  } else if (t.format === 'groups_playoffs') {
    stages.push({ ...base, id: uuid(), ord: 1, kind: 'swiss', variant: 'groups', name: 'Group Stage', lock_at: t.starts_at, team_count: Math.max(16, size * 2), slots_30: 0, slots_adv: size, slots_03: 0 });
  }
  const po: Stage = { ...base, id: uuid(), ord: stages.length + 1, kind: 'playoffs', variant: 'swiss', name: 'Playoffs', lock_at: new Date(start + stages.length * 3 * DAY).toISOString() };
  stages.push(po);
  const matches: PlayoffMatch[] = [];
  for (let r = 1; r <= roundsFor(size); r++) {
    for (let k = 1; k <= size >> r; k++) {
      matches.push({ id: uuid(), stage_id: po.id, round: r, slot: k, team_a: null, team_b: null, winner: null, score_a: null, score_b: null, starts_at: null });
    }
  }
  return { stages, matches };
}

/** Корзина команды по её матчам: 3 победы — проход, 3 поражения — вылет; null — судьба ещё не решена */
export function recordBucket(r: TeamRecord | undefined): ResultBucket | null {
  if (!r) return null;
  if (r.w >= 3) return r.l ? 'advance' : '3-0';
  return r.l >= 3 ? (r.w ? 'eliminated' : '0-3') : null;
}

export interface Advanced {
  id: string;
  /** группа и место в ней; null — швейцарка или группа неизвестна */
  grp: string | null;
  place: number;
}

/**
 * Прошедшие команды по порядку мест (зеркало _stage_advanced).
 * Швейцарка: 3-0 выше 3-1 и 3-2, затем сложность соперников, затем посев. Группы: победы, поражения, разница карт, посев.
 */
export function stageAdvanced(b: Pick<TournamentBundle, 'stageTeams' | 'swissResults' | 'swissMatches'>, st: Stage): Advanced[] {
  const rec = new Map<string, TeamRecord & { diff: number; pools: Set<string>; opps: string[] }>();
  const of = (id: string) => rec.get(id) ?? { w: 0, l: 0, diff: 0, pools: new Set<string>(), opps: [] };
  for (const m of b.swissMatches) {
    if (m.stage_id !== st.id || !m.winner) continue;
    const diff = m.score_a == null || m.score_b == null ? 0 : m.score_a - m.score_b;
    for (const [id, opp, d] of [[m.team_a, m.team_b, diff], [m.team_b, m.team_a, -diff]] as const) {
      const r = of(id);
      if (m.winner === id) r.w++;
      else r.l++;
      r.diff += d;
      r.pools.add(m.pool);
      r.opps.push(opp);
      rec.set(id, r);
    }
  }
  const seeds = new Map((b.stageTeams as StageTeam[]).filter((x) => x.stage_id === st.id).map((x) => [x.team_id, x.seed ?? 99]));
  const rows = b.swissResults
    .filter((r) => r.stage_id === st.id && (r.bucket === '3-0' || r.bucket === 'advance'))
    .map((r) => {
      const g = of(r.team_id);
      return { ...g, id: r.team_id, top: Number(r.bucket === '3-0'), seed: seeds.get(r.team_id) ?? 99, hard: g.opps.reduce((n, x) => n + of(x).w - of(x).l, 0), grp: g.pools.size === 1 ? [...g.pools][0] : null };
    });
  // счёт сравнивается, только если матчи внесены у всех прошедших: неполные данные перепутают порядок
  const full = rows.every((x) => x.w >= 3);
  const bySeed = (x: (typeof rows)[number], y: (typeof rows)[number]) => x.seed - y.seed || (x.id < y.id ? -1 : 1);
  rows.sort((x, y) => y.top - x.top || (full ? x.l - y.l || y.hard - x.hard : 0) || bySeed(x, y));
  if (st.variant !== 'groups') return rows.map((x) => ({ id: x.id, grp: null, place: 0 }));
  const inGroup = [...rows].sort((x, y) => y.w - x.w || x.l - y.l || y.diff - x.diff || bySeed(x, y));
  return rows.map((x) => ({ id: x.id, grp: x.grp, place: x.grp == null ? 0 : inGroup.filter((y) => y.grp === x.grp).indexOf(x) + 1 }));
}

/** 1-й и 2-й номера могут встретиться только в финале: 1–8, 4–5 | 2–7, 3–6 */
const SEED_SLOTS: Record<number, number[]> = { 4: [1, 2], 8: [1, 4, 2, 3], 16: [1, 8, 4, 5, 2, 7, 3, 6] };
/** Групп × мест → пары; 24 — группа 2, место 4. Команды одной группы стоят в разных половинах сетки */
const GROUP_SLOTS: Record<string, string> = {
  '2x2': '11 22 21 12',
  '2x4': '11 24 22 13 21 14 12 23',
  '4x2': '11 22 31 42 21 12 41 32',
  '4x4': '11 24 42 33 31 44 22 13 21 14 32 43 41 34 12 23',
  '8x2': '11 22 31 42 51 62 71 82 21 12 41 32 61 52 81 72',
};

/** Команды по местам сетки: [пара 1, пара 1, пара 2, …]; null — группы неизвестны, пары расставляет админ (зеркало _bracket_order) */
export function bracketOrder(variant: Stage['variant'], adv: Advanced[]): string[] | null {
  const n = adv.length;
  if (variant === 'groups') {
    const groups = [...new Set(adv.map((x) => x.grp))].sort();
    const per = n / groups.length;
    const map = GROUP_SLOTS[`${groups.length}x${per}`];
    if (!map || groups.includes(null) || groups.some((g) => adv.filter((x) => x.grp === g).length !== per)) return null;
    return map.split(' ').map((x) => adv.find((a) => a.grp === groups[Number(x[0]) - 1] && a.place === Number(x[1]))!.id);
  }
  return SEED_SLOTS[n]?.flatMap((k) => [adv[k - 1].id, adv[n - k].id]) ?? adv.map((x) => x.id);
}

/** Детерминированный ГПСЧ, чтобы демо выглядело одинаково при каждом сбросе */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Раунды за серию Bo3 для демо: карта до 13, проигравшему — от 4 до 11 на карте */
function seriesRounds(aWins: boolean, loserMaps: number, k: number): { rounds_a: number; rounds_b: number } {
  const win = 26 + loserMaps * (5 + (k % 7));
  const lose = 9 + (k % 13) + loserMaps * 13;
  return aWins ? { rounds_a: win, rounds_b: lose } : { rounds_a: lose, rounds_b: win };
}

/**
 * Симуляция швейцарки на 16 команд до 3 побед/3 поражений.
 * strength: меньше — сильнее. Матчи на вылет/проход — Bo3 (счёт 2:x), остальные — Bo1 (13:x).
 */
export function simulateSwiss(stageId: string, teamIds: string[], strength: (id: string) => number, seed: number): { matches: SwissMatch[]; results: SwissResult[] } {
  const rand = rng(seed);
  const rec = new Map(teamIds.map((id) => [id, { w: 0, l: 0 }]));
  const matches: SwissMatch[] = [];
  for (let round = 1; round <= 5; round++) {
    const alive = teamIds.filter((id) => rec.get(id)!.w < 3 && rec.get(id)!.l < 3);
    if (!alive.length) break;
    const pools = new Map<string, string[]>();
    for (const id of alive) {
      const r = rec.get(id)!;
      const key = `${r.w}:${r.l}`;
      pools.set(key, [...(pools.get(key) ?? []), id]);
    }
    let ord = 0;
    for (const [pool, ids] of [...pools.entries()].sort((a, b) => Number(b[0][0]) - Number(a[0][0]))) {
      const list = [...ids].sort((x, y) => strength(x) - strength(y));
      const half = list.length / 2;
      for (let i = 0; i < half; i++) {
        const a = list[i];
        const b = list[list.length - 1 - i];
        const pA = 0.5 + Math.max(-0.3, Math.min(0.3, (strength(b) - strength(a)) / 40));
        const aWins = rand() < pA;
        const winner = aWins ? a : b;
        const ra = rec.get(a)!;
        const decisive = ra.w === 2 || ra.l === 2;
        const loserScore = decisive ? (rand() < 0.5 ? 0 : 1) : Math.floor(rand() * 9) + 3;
        const winScore = decisive ? 2 : 13;
        matches.push({
          id: uuid(), stage_id: stageId, round, pool, ord: ord++, team_a: a, team_b: b,
          score_a: aWins ? winScore : loserScore, score_b: aWins ? loserScore : winScore, best_of: decisive ? 3 : 1, winner,
          ...(decisive ? seriesRounds(aWins, loserScore, round * 7 + ord * 5) : {}),
        });
        rec.get(winner)!.w++;
        rec.get(winner === a ? b : a)!.l++;
      }
    }
  }
  return { matches, results: teamIds.map((id) => ({ stage_id: stageId, team_id: id, bucket: recordBucket(rec.get(id))! })) };
}

/** Прогноз «по силе», с намеренными ошибками — чтобы показать попадания и промахи. Состав ещё не полный — прогноза нет */
export function demoSwissPicks(stageId: string, teamIds: string[], strength: (id: string) => number, cfg: Stage): SwissPick[] {
  if (teamIds.length < Math.max(4, cfg.slots_30 + cfg.slots_adv + cfg.slots_03)) return [];
  const sorted = [...teamIds].sort((a, b) => strength(a) - strength(b));
  // небольшая «интуиция» игрока: переставляем пару соседей
  [sorted[1], sorted[3]] = [sorted[3], sorted[1]];
  return [
    ...sorted.slice(0, cfg.slots_30).map((team_id) => ({ stage_id: stageId, team_id, bucket: '3-0' as const })),
    ...sorted.slice(cfg.slots_30, cfg.slots_30 + cfg.slots_adv).map((team_id) => ({ stage_id: stageId, team_id, bucket: 'advance' as const })),
    // не slice(-slots_03): при нуле он вернул бы весь список
    ...sorted.slice(sorted.length - cfg.slots_03).map((team_id) => ({ stage_id: stageId, team_id, bucket: '0-3' as const })),
  ];
}

const feeders = (matches: PlayoffMatch[], m: PlayoffMatch) => matches.filter((x) => x.stage_id === m.stage_id && x.round === m.round - 1 && Math.ceil(x.slot / 2) === m.slot).sort((x, y) => x.slot - y.slot);
const inOrder = (x: PlayoffMatch, y: PlayoffMatch) => x.round - y.round || x.slot - y.slot;

/** Сыгранный плей-офф: Bo3, сильнейший чаще выигрывает; order — команды по местам сетки. Возвращает прогноз игрока «по силе» */
export function playPlayoffs(matches: PlayoffMatch[], order: string[], strength: (id: string) => number, seed: number): PlayoffPick[] {
  const rand = rng(seed);
  const picked = new Map<string, string>();
  for (const m of [...matches].sort(inOrder)) {
    const from = feeders(matches, m);
    [m.team_a, m.team_b] = m.round === 1 ? [order[2 * m.slot - 2], order[2 * m.slot - 1]] : [from[0].winner, from[1].winner];
    const a = m.team_a!;
    const b = m.team_b!;
    const aWins = rand() < 0.5 + Math.max(-0.3, Math.min(0.3, (strength(b) - strength(a)) / 30));
    const lose = rand() < 0.5 ? 0 : 1;
    Object.assign(m, { winner: aWins ? a : b, score_a: aWins ? 2 : lose, score_b: aWins ? lose : 2 });
    // прогноз игрока: сильнейший из пары в его собственной сетке
    const [pa, pb] = m.round === 1 ? [a, b] : from.map((x) => picked.get(x.id)!);
    picked.set(m.id, strength(pa) <= strength(pb) ? pa : pb);
  }
  return [...picked].map(([match_id, team_id]) => ({ match_id, team_id }));
}

/** Прогноз игрока витрины на начатые этапы: «по силе» с собственным разбросом, одинаковый при каждом открытии */
export function rivalPicks(b: TournamentBundle, stages: Stage[], strength: (id: string) => number, seed: number): { swiss: SwissPick[]; playoffs: PlayoffPick[] } {
  const swiss: SwissPick[] = [];
  const playoffs: PlayoffPick[] = [];
  for (const st of stages) {
    // свой разброс у каждого этапа: прогноз не меняется, когда открываются следующие
    const rand = rng(1009 * (seed + 1) + 7919 * st.ord);
    if (st.kind === 'swiss') {
      const own = new Map(b.stageTeams.filter((x) => x.stage_id === st.id).map((x) => [x.team_id, strength(x.team_id) + rand() * 9]));
      swiss.push(...demoSwissPicks(st.id, [...own.keys()], (id) => own.get(id)!, st));
      continue;
    }
    const picked = new Map<string, string>();
    for (const m of b.matches.filter((x) => x.stage_id === st.id).sort(inOrder)) {
      const [a, z] = m.round === 1 ? [m.team_a, m.team_b] : feeders(b.matches, m).map((x) => picked.get(x.id) ?? null);
      if (!a || !z) continue;
      const pick = strength(a) + rand() * 6 <= strength(z) + rand() * 6 ? a : z;
      picked.set(m.id, pick);
      playoffs.push({ match_id: m.id, team_id: pick });
    }
  }
  return { swiss, playoffs };
}
