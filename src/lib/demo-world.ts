/**
 * Генерация демо-турниров для локального режима: структура по формату (зеркало серверного
 * _tournament_bootstrap) и детерминированная симуляция швейцарки/плей-офф для «сыгранного» Major.
 */
import type { PlayoffMatch, PlayoffPick, ResultBucket, Stage, StageStatus, SwissMatch, SwissPick, SwissResult, Tournament, TournamentBundle } from './types';
import { uuid } from './format';

const DAY = 86_400_000;

export function roundsFor(size: number): number {
  return size === 4 ? 2 : size === 8 ? 3 : 4;
}

/** Этапы и пустая сетка плей-офф по формату турнира */
export function createStructure(t: Tournament, status: StageStatus): { stages: Stage[]; matches: PlayoffMatch[] } {
  const start = Date.parse(t.starts_at);
  const base = { tournament_id: t.id, status, team_count: 16, slots_30: 2, slots_adv: 6, slots_03: 2 };
  const stages: Stage[] = [];
  if (t.format === 'major') {
    for (let i = 0; i < 3; i++) {
      stages.push({ ...base, id: uuid(), ord: i + 1, kind: 'swiss', variant: 'swiss', name: `Stage ${i + 1}`, lock_at: new Date(start + i * 3 * DAY).toISOString() });
    }
  } else if (t.format === 'swiss_playoffs') {
    stages.push({ ...base, id: uuid(), ord: 1, kind: 'swiss', variant: 'swiss', name: 'Swiss Stage', lock_at: t.starts_at });
  } else if (t.format === 'groups_playoffs') {
    stages.push({ ...base, id: uuid(), ord: 1, kind: 'swiss', variant: 'groups', name: 'Group Stage', lock_at: t.starts_at, slots_30: 0, slots_adv: t.playoff_size, slots_03: 0 });
  }
  const po: Stage = { ...base, id: uuid(), ord: stages.length + 1, kind: 'playoffs', variant: 'swiss', name: 'Playoffs', lock_at: new Date(start + stages.length * 3 * DAY).toISOString() };
  stages.push(po);
  const matches: PlayoffMatch[] = [];
  for (let r = 1; r <= roundsFor(t.playoff_size); r++) {
    for (let k = 1; k <= t.playoff_size >> r; k++) {
      matches.push({ id: uuid(), stage_id: po.id, round: r, slot: k, team_a: null, team_b: null, winner: null, score_a: null, score_b: null });
    }
  }
  return { stages, matches };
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

export interface SwissSim {
  matches: SwissMatch[];
  results: SwissResult[];
  /** прошедшие дальше, отсортированные по силе записи (3-0 первыми) */
  advanced: string[];
}

/**
 * Симуляция швейцарки на 16 команд до 3 побед/3 поражений.
 * strength: меньше — сильнее. Матчи на вылет/проход — Bo3 (счёт 2:x), остальные — Bo1 (13:x).
 */
export function simulateSwiss(stageId: string, teamIds: string[], strength: (id: string) => number, seed: number): SwissSim {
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
  const bucket = (r: { w: number; l: number }): ResultBucket =>
    r.w >= 3 && r.l === 0 ? '3-0' : r.w >= 3 ? 'advance' : r.w === 0 ? '0-3' : 'eliminated';
  const results = teamIds.map((id) => ({ stage_id: stageId, team_id: id, bucket: bucket(rec.get(id)!) }));
  const advanced = teamIds
    .filter((id) => rec.get(id)!.w >= 3)
    .sort((x, y) => rec.get(x)!.l - rec.get(y)!.l || strength(x) - strength(y));
  return { matches, results, advanced };
}

/** Прогноз «по силе», с намеренными ошибками — чтобы показать попадания и промахи */
export function demoSwissPicks(stageId: string, teamIds: string[], strength: (id: string) => number, cfg: Stage): SwissPick[] {
  const sorted = [...teamIds].sort((a, b) => strength(a) - strength(b));
  // небольшая «интуиция» игрока: переставляем пару соседей
  [sorted[1], sorted[3]] = [sorted[3], sorted[1]];
  const picks: SwissPick[] = [];
  sorted.slice(0, cfg.slots_30).forEach((team_id) => picks.push({ stage_id: stageId, team_id, bucket: '3-0' }));
  sorted.slice(cfg.slots_30, cfg.slots_30 + cfg.slots_adv).forEach((team_id) => picks.push({ stage_id: stageId, team_id, bucket: 'advance' }));
  sorted.slice(-cfg.slots_03).forEach((team_id) => picks.push({ stage_id: stageId, team_id, bucket: '0-3' }));
  return picks;
}

/** Сыгранный плей-офф: Bo3, сильнейший чаще выигрывает; возвращает прогноз игрока «по силе» */
export function playPlayoffs(matches: PlayoffMatch[], seeds: string[], strength: (id: string) => number, seed: number): PlayoffPick[] {
  const rand = rng(seed);
  const rounds = Math.max(...matches.map((m) => m.round));
  const first = matches.filter((m) => m.round === 1).sort((a, b) => a.slot - b.slot);
  const n = first.length * 2;
  // классический посев: 1–8, 4–5, 2–7, 3–6
  const order = n === 8 ? [[0, 7], [3, 4], [1, 6], [2, 5]] : first.map((_, i) => [i, n - 1 - i]);
  first.forEach((m, i) => {
    m.team_a = seeds[order[i][0]] ?? null;
    m.team_b = seeds[order[i][1]] ?? null;
  });
  const picks: PlayoffPick[] = [];
  const pickMap = new Map<string, string>();
  for (let r = 1; r <= rounds; r++) {
    for (const m of matches.filter((x) => x.round === r).sort((a, b) => a.slot - b.slot)) {
      if (r > 1) {
        const feeders = matches.filter((x) => x.round === r - 1 && Math.ceil(x.slot / 2) === m.slot).sort((a, b) => a.slot - b.slot);
        m.team_a = feeders[0].winner;
        m.team_b = feeders[1].winner;
      }
      const a = m.team_a!;
      const b = m.team_b!;
      const aWins = rand() < 0.5 + Math.max(-0.3, Math.min(0.3, (strength(b) - strength(a)) / 30));
      m.winner = aWins ? a : b;
      const lose = rand() < 0.5 ? 0 : 1;
      m.score_a = aWins ? 2 : lose;
      m.score_b = aWins ? lose : 2;
      // прогноз игрока: сильнейший из пары в его собственной сетке
      const [pa, pb] =
        r === 1
          ? [a, b]
          : (() => {
              const f = matches.filter((x) => x.round === r - 1 && Math.ceil(x.slot / 2) === m.slot).sort((x, y) => x.slot - y.slot);
              return [pickMap.get(f[0].id)!, pickMap.get(f[1].id)!];
            })();
      const pick = strength(pa) <= strength(pb) ? pa : pb;
      pickMap.set(m.id, pick);
      picks.push({ match_id: m.id, team_id: pick });
    }
  }
  return picks;
}

/** Прогноз игрока витрины на закрытые этапы: «по силе» с собственным разбросом, одинаковый при каждом открытии */
export function rivalPicks(b: TournamentBundle, stages: Stage[], strength: (id: string) => number, seed: number): { swiss: SwissPick[]; playoffs: PlayoffPick[] } {
  const rand = rng(1009 * (seed + 1));
  const swiss: SwissPick[] = [];
  const playoffs: PlayoffPick[] = [];
  for (const st of stages) {
    if (st.kind === 'swiss') {
      const own = new Map(b.stageTeams.filter((x) => x.stage_id === st.id).map((x) => [x.team_id, strength(x.team_id) + rand() * 9]));
      swiss.push(...demoSwissPicks(st.id, [...own.keys()], (id) => own.get(id)!, st));
      continue;
    }
    const picked = new Map<string, string>();
    for (const m of b.matches.filter((x) => x.stage_id === st.id).sort((x, y) => x.round - y.round || x.slot - y.slot)) {
      const from = b.matches.filter((x) => x.stage_id === st.id && x.round === m.round - 1 && Math.ceil(x.slot / 2) === m.slot).sort((x, y) => x.slot - y.slot);
      const [a, z] = m.round === 1 ? [m.team_a, m.team_b] : from.map((x) => picked.get(x.id) ?? null);
      if (!a || !z) continue;
      const pick = strength(a) + rand() * 6 <= strength(z) + rand() * 6 ? a : z;
      picked.set(m.id, pick);
      playoffs.push({ match_id: m.id, team_id: pick });
    }
  }
  return { swiss, playoffs };
}
