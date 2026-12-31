import type { BonusQuestion, Coin, CoinLevel, CoinTask, LiveMe, MyEntry, PlayoffMatch, ResultBucket, Season, Stage, SwissBucket, SwissMatch, TournamentBundle } from '../../lib/types';

/*
 * Живой счёт и монета турнира — зеркало миграции 0022 (_pick_states, _live_scores, _coins, _pickem_history).
 * На сайте цифры считает сервер; здесь та же логика для отметок на доске и для демо-режима.
 * Модуль без импорта кода: тест сверяет его с SQL напрямую.
 */

/** open — этап ещё принимает прогнозы, alive — выбор ещё может сыграть */
export type PickState = 'open' | 'hit' | 'miss' | 'alive';
export interface TeamRecord {
  w: number;
  l: number;
}

/** Победы и поражения команд швейцарки по сыгранным матчам */
export function swissRecords(matches: SwissMatch[]): Map<string, TeamRecord> {
  const out = new Map<string, TeamRecord>();
  for (const m of matches) {
    if (!m.winner) continue;
    for (const id of [m.team_a, m.team_b]) {
      const r = out.get(id) ?? { w: 0, l: 0 };
      if (m.winner === id) r.w++;
      else r.l++;
      out.set(id, r);
    }
  }
  return out;
}

/** Выбор в корзине: внесённый итог важнее матчей; после поражения 3-0 невозможно, после победы — 0-3 */
export function swissState(bucket: SwissBucket, actual: ResultBucket | undefined, r: TeamRecord = { w: 0, l: 0 }): PickState {
  const fate = actual ?? (r.w >= 3 ? (r.l ? 'advance' : '3-0') : r.l >= 3 ? (r.w ? 'eliminated' : '0-3') : undefined);
  if (fate) return fate === bucket ? 'hit' : 'miss';
  if ((bucket === '3-0' && r.l > 0) || (bucket === '0-3' && r.w > 0)) return 'miss';
  return 'alive';
}

/** Команды, проигравшие матч плей-офф: дальше по сетке они уже не сыграют */
export function playoffLosers(matches: PlayoffMatch[]): Set<string> {
  return new Set(matches.filter((m) => m.winner).flatMap((m) => [m.team_a, m.team_b].filter((x): x is string => !!x && x !== m.winner)));
}

export function playoffState(teamId: string, match: PlayoffMatch, losers: Set<string>): PickState {
  if (match.winner) return match.winner === teamId ? 'hit' : 'miss';
  return losers.has(teamId) ? 'miss' : 'alive';
}

interface StatedPick {
  stage_id: string;
  team_id: string;
  match_id: string | null;
  round: number | null;
  state: PickState;
  value: number;
}
type Entry = Pick<MyEntry, 'swiss' | 'playoffs' | 'bonus'>;
type Scoring = Pick<
  Season,
  'pts_swiss_30' | 'pts_swiss_advance' | 'pts_swiss_03' | 'pts_playoff_qf' | 'pts_playoff_sf' | 'pts_playoff_final' | 'stage_multipliers' | 'bonus_multiplier' | 'vip_multiplier'
>;
type Closed = (s: Stage) => boolean;

/** Каждый выбор игрока: состояние и сколько очков он даёт */
export function pickStates(b: TournamentBundle, e: Entry, se: Scoring, closed: Closed): StatedPick[] {
  const out: StatedPick[] = [];
  for (const st of b.stages) {
    const locked = closed(st);
    const mult = se.stage_multipliers[st.kind === 'playoffs' ? 2 : Math.min(st.ord, 3) - 1] ?? 1;
    if (st.kind === 'swiss') {
      const rec = st.variant === 'swiss' ? swissRecords(b.swissMatches.filter((m) => m.stage_id === st.id)) : new Map<string, TeamRecord>();
      const res = new Map(b.swissResults.filter((r) => r.stage_id === st.id).map((r) => [r.team_id, r.bucket]));
      for (const p of e.swiss.filter((x) => x.stage_id === st.id)) {
        const pts = p.bucket === '3-0' ? se.pts_swiss_30 : p.bucket === 'advance' ? se.pts_swiss_advance : se.pts_swiss_03;
        out.push({ stage_id: st.id, team_id: p.team_id, match_id: null, round: null, state: locked ? swissState(p.bucket, res.get(p.team_id), rec.get(p.team_id)) : 'open', value: pts * mult });
      }
    } else {
      const ms = b.matches.filter((m) => m.stage_id === st.id);
      const final = Math.max(0, ...ms.map((m) => m.round));
      const losers = playoffLosers(ms);
      for (const p of e.playoffs) {
        const m = ms.find((x) => x.id === p.match_id);
        if (!m) continue;
        const pts = m.round === final ? se.pts_playoff_final : m.round === final - 1 ? se.pts_playoff_sf : se.pts_playoff_qf;
        out.push({ stage_id: st.id, team_id: p.team_id, match_id: m.id, round: m.round, state: locked ? playoffState(p.team_id, m, losers) : 'open', value: pts * mult });
      }
    }
  }
  return out;
}

const slotsOf = (b: TournamentBundle, st: Stage) => (st.kind === 'swiss' ? st.slots_30 + st.slots_adv + st.slots_03 : b.matches.filter((m) => m.stage_id === st.id).length);

/** Счёт игрока по закрытым этапам; null — закрытых этапов нет или игрок ничего не выбрал: ни команд в них, ни ответов на вопросы */
export function liveScore(b: TournamentBundle, e: Entry, se: Scoring, closed: Closed): Omit<LiveMe, 'rank'> | null {
  const ps = pickStates(b, e, se, closed).filter((p) => p.state !== 'open');
  const answered = e.bonus.some((a) => b.questions.some((q) => q.id === a.question_id));
  if (!b.stages.some(closed) || (!ps.length && !answered)) return null;
  const sum = (s: PickState) => ps.reduce((n, p) => (p.state === s ? n + p.value : n), 0);
  const count = (s: PickState) => ps.filter((p) => p.state === s).length;
  const byId = new Map<string, BonusQuestion>(b.questions.map((q) => [q.id, q]));
  const bonus = e.bonus.reduce((n, a) => {
    const q = byId.get(a.question_id);
    return q && !q.is_void && q.correct_option_id === a.option_id ? n + q.points : n;
  }, 0) * se.bonus_multiplier;
  const vip = b.tournament.is_vip ? se.vip_multiplier : 1;
  const round = (x: number) => Math.round(x * vip * 100) / 100;
  const correct = count('hit');
  const alive = count('alive');
  const slots = b.stages.filter(closed).reduce((n, st) => n + slotsOf(b, st), 0);
  return { correct, alive, missed: slots - correct - alive, points: round(sum('hit') + bonus), max_points: round(sum('hit') + sum('alive') + bonus) };
}

/** Монета турнира с заданиями */
export function coinOf(b: TournamentBundle, e: Entry, se: Scoring, closed: Closed): Coin {
  const ps = pickStates(b, e, se, closed);
  const stages = [...b.stages].sort((x, y) => x.ord - y.ord);
  const tasks: CoinTask[] = [];
  const add = (key: CoinTask['key'], stage_id: string | null, round: number | null, need: number, total: number, have: number, alive: number, shut: boolean) =>
    tasks.push({ key, stage_id, round, need, total, have, state: have >= need ? 'done' : shut && have + alive < need ? 'failed' : 'todo' });

  add('start', null, null, 1, 1, ps.length ? 1 : 0, 0, stages.every(closed));
  for (const st of stages) {
    const mine = ps.filter((p) => p.stage_id === st.id);
    const n = slotsOf(b, st);
    const of = (list: StatedPick[], s: PickState) => list.filter((p) => p.state === s).length;
    add('fill', st.id, null, n, n, mine.length, 0, closed(st));
    if (st.kind === 'swiss') add('hit', st.id, null, Math.ceil(n * (st.variant === 'groups' ? 0.75 : 0.5)), n, of(mine, 'hit'), of(mine, 'alive'), closed(st));
    else
      for (const r of [...new Set(b.matches.filter((m) => m.stage_id === st.id).map((m) => m.round))].sort((x, y) => x - y)) {
        const pairs = b.matches.filter((m) => m.stage_id === st.id && m.round === r).length;
        const own = mine.filter((p) => p.round === r);
        add('round', st.id, r, Math.ceil(pairs / 2), pairs, of(own, 'hit'), of(own, 'alive'), closed(st));
      }
  }
  const total = tasks.length;
  const done = tasks.filter((x) => x.state === 'done').length;
  const silver_at = Math.max(2, Math.round((total * 4) / 11));
  const gold_at = Math.max(3, Math.round((total * 8) / 11));
  const level: CoinLevel | null = !done ? null : done >= total ? 'diamond' : done >= gold_at ? 'gold' : done >= silver_at ? 'silver' : 'bronze';
  const t = b.tournament;
  return { tournament_id: t.id, slug: t.slug, name: t.name, starts_at: t.starts_at, settled: !!t.settled_at, level, done, total, silver_at, gold_at, tasks };
}
