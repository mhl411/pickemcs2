/**
 * Демо-режим: запускается, если не заданы VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY.
 * Данные живут в localStorage, чтобы можно было «пощупать» интерфейс и админку без бэкенда.
 * Денежные операции (расчёт турнира, начисления, вывод) здесь сознательно НЕ реализованы —
 * они существуют только как RPC в Postgres и возвращают DEMO_SERVER_ONLY.
 */
import type { Api, Session } from './api';
import type {
  BonusAnswer,
  BonusOption,
  BonusQuestion,
  ClubSettings,
  LeaderRow,
  MembershipStatus,
  PayoutAccount,
  PlayoffMatch,
  PlayoffPick,
  Plan,
  Region,
  Season,
  Stage,
  StageTeam,
  SwissPick,
  SwissResult,
  Team,
  TenureTier,
  TierConfig,
  Tournament,
  Withdrawal,
} from './types';
import { uuid } from './format';

type QuestionRow = Omit<BonusQuestion, 'options'>;

interface DemoDB {
  v: 4;
  teams: Team[];
  seasons: Season[];
  tournaments: Tournament[];
  stages: Stage[];
  stageTeams: StageTeam[];
  swissResults: SwissResult[];
  matches: PlayoffMatch[];
  questions: QuestionRow[];
  options: BonusOption[];
  plans: Plan[];
  tiers: TierConfig[];
  settings: ClubSettings;
  entries: Record<string, { swiss: SwissPick[]; playoffs: PlayoffPick[]; bonus: BonusAnswer[] }>;
  club: { streak: number; status: MembershipStatus; periodEnd: string | null; startedAt: string | null };
  steamId: string | null;
  payoutAccounts: PayoutAccount[];
  withdrawals: Withdrawal[];
  session: Session | null;
}

const KEY = 'pickem-demo-db';
const DAY = 86_400_000;

const TEAMS: [string, string, Region, string][] = [
  ['Vitality', 'VIT', 'EU', '#F5C400'], ['MOUZ', 'MOUZ', 'EU', '#E3001B'], ['Team Spirit', 'TS', 'CIS', '#C9C9C9'],
  ['Natus Vincere', 'NAVI', 'CIS', '#FFE600'], ['FaZe Clan', 'FAZE', 'EU', '#EF2E35'], ['G2 Esports', 'G2', 'EU', '#F4F4F4'],
  ['The MongolZ', 'MGLZ', 'ASIA', '#F59E0B'], ['Aurora', 'AUR', 'EU', '#7C3AED'], ['FURIA', 'FUR', 'SA', '#D4D4D4'],
  ['Falcons', 'FLC', 'MENA', '#10B981'], ['Astralis', 'AST', 'EU', '#E11D48'], ['Team Liquid', 'TL', 'NA', '#2563EB'],
  ['3DMAX', '3DM', 'EU', '#38BDF8'], ['paiN Gaming', 'PAIN', 'SA', '#DC2626'], ['Virtus.pro', 'VP', 'CIS', '#F97316'],
  ['HEROIC', 'HER', 'EU', '#FACC15'], ['Complexity', 'COL', 'NA', '#1D4ED8'], ['MIBR', 'MIBR', 'SA', '#60A5FA'],
  ['Legacy', 'LGC', 'SA', '#22C55E'], ['BIG', 'BIG', 'EU', '#0EA5E9'], ['GamerLegion', 'GL', 'EU', '#EAB308'],
  ['Eternal Fire', 'EF', 'EU', '#EF4444'], ['Lynn Vision', 'LVG', 'ASIA', '#A855F7'], ['TYLOO', 'TYL', 'ASIA', '#F43F5E'],
  ['NRG', 'NRG', 'NA', '#FB923C'], ['B8', 'B8', 'CIS', '#84CC16'], ['Wildcard', 'WC', 'NA', '#14B8A6'],
  ['M80', 'M80', 'NA', '#F472B6'], ['Imperial', 'IMP', 'SA', '#A3A3A3'], ['FlyQuest', 'FLY', 'OCE', '#16A34A'],
  ['OG', 'OG', 'EU', '#38BDF8'], ['SAW', 'SAW', 'EU', '#E879F9'],
];

function buildTournament(db: DemoDB, opts: {
  slug: string; name: string; startsIn: number; base: number; vip?: boolean; location: string;
  s1: string[]; s2: string[]; qf: [string, string][]; questions: boolean;
}) {
  const byTag = (tag: string) => db.teams.find((t) => t.tag === tag)!.id;
  const starts = Date.now() + opts.startsIn;
  const t: Tournament = {
    id: uuid(), season_id: db.seasons[0].id, slug: opts.slug, name: opts.name, logo_url: null, location: opts.location,
    status: 'upcoming', starts_at: new Date(starts).toISOString(), ends_at: new Date(starts + 11 * DAY).toISOString(),
    base_prize_cents: opts.base, grand_pool_pct: 60, master_pool_pct: 25, is_vip: !!opts.vip, settled_at: null,
  };
  db.tournaments.push(t);
  const names = ['Stage 1: Opening', 'Stage 2: Elimination', 'Stage 3: Playoffs'];
  const stages = [0, 1, 2].map((i): Stage => ({
    id: uuid(), tournament_id: t.id, ord: (i + 1) as 1 | 2 | 3, kind: i < 2 ? 'swiss' : 'playoffs',
    name: names[i], lock_at: new Date(starts + i * 4 * DAY).toISOString(), status: 'open',
  }));
  db.stages.push(...stages);
  opts.s1.forEach((tag, i) => db.stageTeams.push({ stage_id: stages[0].id, team_id: byTag(tag), seed: i + 1 }));
  opts.s2.forEach((tag, i) => db.stageTeams.push({ stage_id: stages[1].id, team_id: byTag(tag), seed: i + 1 }));
  const rounds: [1 | 2 | 3, number][] = [[1, 1], [1, 2], [1, 3], [1, 4], [2, 1], [2, 2], [3, 1]];
  for (const [round, slot] of rounds) {
    const pair = round === 1 ? opts.qf[slot - 1] : null;
    db.matches.push({
      id: uuid(), stage_id: stages[2].id, round, slot,
      team_a: pair ? byTag(pair[0]) : null, team_b: pair ? byTag(pair[1]) : null, winner: null,
    });
  }
  if (opts.questions) {
    const qs: [string, number, string[]][] = [
      ['MVP турнира', 5, ['ZywOo', 'donk', 'm0NESY', 'sh1ro', 'ropz', 'Другой игрок']],
      ['Карта с наибольшим числом раундов', 3, ['Mirage', 'Inferno', 'Nuke', 'Ancient', 'Anubis', 'Dust2', 'Train']],
      ['Будут ли овертаймы в Гранд-финале?', 2, ['Да', 'Нет']],
      ['Команда с лучшим K/D на турнире', 4, ['Vitality', 'Team Spirit', 'MOUZ', 'The MongolZ', 'Другая команда']],
    ];
    qs.forEach(([prompt, points, opts2], i) => {
      const q: QuestionRow = {
        id: uuid(), tournament_id: t.id, ord: i + 1, prompt, points, lock_at: t.starts_at, correct_option_id: null, is_void: false,
      };
      db.questions.push(q);
      opts2.forEach((label, j) => db.options.push({ id: uuid(), question_id: q.id, label, team_id: null, ord: j + 1 }));
    });
  }
}

function seed(): DemoDB {
  const now = Date.now();
  const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime();
  const db: DemoDB = {
    v: 4,
    teams: TEAMS.map(([name, tag, region, color]) => ({ id: uuid(), name, tag, region, color, logo_url: null })),
    seasons: [{
      id: uuid(), name: 'Сезон 1 · Зима 2026/27', starts_at: new Date(monthStart).toISOString(),
      ends_at: new Date(monthStart + 120 * DAY).toISOString(), status: 'active', prize_fund_cents: 250000, rollover_cents: 48210,
      payout_table: [35, 20, 12, 8, 6, 5, 4, 4, 3, 3], pts_swiss_30: 5, pts_swiss_advance: 2, pts_swiss_03: 5,
      pts_playoff_qf: 3, pts_playoff_sf: 5, pts_playoff_final: 10, stage_multipliers: [1, 1.25, 1.5], bonus_multiplier: 1, vip_multiplier: 1.5,
    }],
    tournaments: [], stages: [], stageTeams: [], swissResults: [], matches: [], questions: [], options: [],
    plans: [{ id: uuid(), code: 'club-monthly', title: 'Клубная подписка · месяц', price_cents: 999, currency: 'USD', period_months: 1, is_active: true, sort: 1 }],
    tiers: [
      { tier: 'contender', title: 'Contender', min_months: 1, season_bonus_pct: 0, shields_per_season: 0, priority_payout: false, vip_access: false, gold_frame: false },
      { tier: 'veteran', title: 'Veteran', min_months: 2, season_bonus_pct: 10, shields_per_season: 0, priority_payout: true, vip_access: false, gold_frame: false },
      { tier: 'elite', title: 'Elite', min_months: 4, season_bonus_pct: 20, shields_per_season: 1, priority_payout: true, vip_access: false, gold_frame: false },
      { tier: 'legend', title: 'Legend', min_months: 7, season_bonus_pct: 30, shields_per_season: 1, priority_payout: true, vip_access: true, gold_frame: true },
    ],
    settings: { id: 1, pool_contribution_pct: 30, renewal_grace_days: 3, min_withdrawal_cents: 1000, max_open_withdrawals: 1 },
    entries: {},
    club: { streak: 3, status: 'active', periodEnd: new Date(now + 17 * DAY).toISOString(), startedAt: new Date(now - 73 * DAY).toISOString() },
    steamId: null,
    payoutAccounts: [],
    withdrawals: [],
    session: { userId: 'demo-user', email: 'demo@pickem.club' },
  };

  buildTournament(db, {
    slug: 'winter-clash-2026', name: 'Winter Clash 2026', startsIn: 3 * DAY + 5 * 3_600_000, base: 500000, location: 'LAN · Арена',
    s1: ['3DM', 'PAIN', 'VP', 'HER', 'COL', 'MIBR', 'LGC', 'BIG', 'GL', 'EF', 'LVG', 'TYL', 'NRG', 'B8', 'WC', 'M80'],
    s2: ['FUR', 'FLC', 'AST', 'TL', '3DM', 'PAIN', 'VP', 'HER', 'COL', 'MIBR', 'LGC', 'BIG', 'GL', 'EF', 'NRG', 'B8'],
    qf: [['VIT', 'FUR'], ['MGLZ', 'G2'], ['TS', 'FAZE'], ['NAVI', 'MOUZ']], questions: true,
  });
  buildTournament(db, {
    slug: 'legends-invitational', name: 'Legends Invitational', startsIn: 21 * DAY, base: 1500000, vip: true, location: 'VIP · Закрытый',
    s1: ['VIT', 'MOUZ', 'TS', 'NAVI', 'FAZE', 'G2', 'MGLZ', 'AUR', 'FUR', 'FLC', 'AST', 'TL', '3DM', 'PAIN', 'VP', 'HER'],
    s2: ['VIT', 'MOUZ', 'TS', 'NAVI', 'FAZE', 'G2', 'MGLZ', 'AUR', 'FUR', 'FLC', 'AST', 'TL', '3DM', 'PAIN', 'VP', 'HER'],
    qf: [['VIT', 'AUR'], ['MOUZ', 'MGLZ'], ['TS', 'G2'], ['NAVI', 'FAZE']], questions: false,
  });

  db.withdrawals = [
    { id: uuid(), user_id: 'u-1', payout_account_id: 'pa-1', amount_cents: 45000, status: 'new', priority: true, tier: 'legend', admin_note: null, created_at: new Date(now - 3_600_000).toISOString(), processed_at: null, username: 'aim_architect' },
    { id: uuid(), user_id: 'u-2', payout_account_id: 'pa-2', amount_cents: 12500, status: 'new', priority: false, tier: 'contender', admin_note: null, created_at: new Date(now - 7_200_000).toISOString(), processed_at: null, username: 'smoke_criminal' },
    { id: uuid(), user_id: 'u-3', payout_account_id: 'pa-3', amount_cents: 30000, status: 'processing', priority: true, tier: 'elite', admin_note: 'Проверка Steam', created_at: new Date(now - DAY).toISOString(), processed_at: null, username: 'clutch_or_kick' },
    { id: uuid(), user_id: 'u-4', payout_account_id: 'pa-4', amount_cents: 8800, status: 'completed', priority: false, tier: 'veteran', admin_note: 'tx: 0x…', created_at: new Date(now - 4 * DAY).toISOString(), processed_at: new Date(now - 3 * DAY).toISOString(), username: 'eco_round' },
  ];
  return db;
}

function load(): DemoDB {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const db = JSON.parse(raw) as DemoDB;
      if (db.v === 4) return db;
    }
  } catch {
    /* повреждённые данные — пересоздаём */
  }
  const db = seed();
  save(db);
  return db;
}

function save(db: DemoDB) {
  try {
    localStorage.setItem(KEY, JSON.stringify(db));
  } catch {
    /* приватный режим — работаем в памяти */
  }
}

const LEADERS: [string, TenureTier, number, number, number][] = [
  ['aim_architect', 'legend', 412.6, 4, 1], ['clutch_or_kick', 'elite', 398.1, 4, 1], ['smoke_criminal', 'legend', 377.4, 4, 0],
  ['awp_whisperer', 'veteran', 351.2, 4, 0], ['eco_round', 'elite', 333.9, 3, 0], ['nade_scientist', 'contender', 318.5, 4, 0],
  ['entry_frag', 'veteran', 301.0, 3, 0], ['lurk_mode', 'legend', 296.4, 4, 0], ['force_buy', 'contender', 280.2, 3, 0],
  ['ct_anchor', 'veteran', 266.7, 3, 0], ['retake_king', 'elite', 251.3, 3, 0], ['demo_player', 'veteran', 245.1, 3, 0], ['pistol_ace', 'contender', 240.8, 2, 0],
  ['b_site_hold', 'veteran', 228.0, 3, 0], ['flash_assist', 'contender', 199.5, 2, 0], ['half_buy', 'contender', 184.2, 2, 0],
];

const delay = <T,>(v: T, ms = 120) => new Promise<T>((r) => setTimeout(() => r(v), ms));
const serverOnly = () => Promise.reject(new Error('DEMO_SERVER_ONLY'));

export function createDemoApi(): Api {
  let db = load();
  const listeners = new Set<(s: Session | null) => void>();
  const commit = () => save(db);

  const tierFor = (streak: number): TenureTier | null => {
    if (db.club.status === 'none' || db.club.status === 'expired') return null;
    if (db.club.status === 'canceled') return 'contender';
    const sorted = [...db.tiers].sort((a, b) => b.min_months - a.min_months);
    return sorted.find((t) => t.min_months <= Math.max(streak, 1))?.tier ?? 'contender';
  };
  const needSession = () => {
    if (!db.session) throw new Error('AUTH_REQUIRED');
  };
  const entryFor = (tid: string) => (db.entries[tid] ??= { swiss: [], playoffs: [], bonus: [] });
  const stageLocked = (s: Stage) => s.status === 'locked' || s.status === 'settled' || Date.now() >= Date.parse(s.lock_at);

  const api: Api = {
    mode: 'demo',

    async getSession() {
      return delay(db.session, 30);
    },
    onAuthChange(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    async signIn(email) {
      db.session = { userId: 'demo-user', email };
      commit();
      listeners.forEach((l) => l(db.session));
    },
    async signOut() {
      db.session = null;
      commit();
      listeners.forEach((l) => l(null));
    },

    async listTournaments() {
      return delay([...db.tournaments].sort((a, b) => a.starts_at.localeCompare(b.starts_at)));
    },
    async getBundle(slug) {
      const tournament = db.tournaments.find((t) => t.slug === slug);
      if (!tournament) return delay(null);
      const stages = db.stages.filter((s) => s.tournament_id === tournament.id).sort((a, b) => a.ord - b.ord);
      const ids = stages.map((s) => s.id);
      return delay({
        tournament,
        stages,
        stageTeams: db.stageTeams.filter((st) => ids.includes(st.stage_id)).sort((a, b) => (a.seed ?? 0) - (b.seed ?? 0)),
        swissResults: db.swissResults.filter((r) => ids.includes(r.stage_id)),
        matches: db.matches.filter((m) => ids.includes(m.stage_id)).sort((a, b) => a.round - b.round || a.slot - b.slot),
        questions: db.questions
          .filter((q) => q.tournament_id === tournament.id)
          .sort((a, b) => a.ord - b.ord)
          .map((q) => ({ ...q, options: db.options.filter((o) => o.question_id === q.id).sort((a, b) => a.ord - b.ord) })),
      });
    },
    async listTeams() {
      return delay([...db.teams].sort((a, b) => a.name.localeCompare(b.name)));
    },
    async getPool(tid) {
      const t = db.tournaments.find((x) => x.id === tid)!;
      // демо-витрина: «отчисления» — фиксированная иллюстрация, а не расчёт
      const contrib = t.is_vip ? 0 : 1_237_00 + 412 * 299;
      const total = t.base_prize_cents + contrib;
      const grand = Math.floor((total * t.grand_pool_pct) / 100);
      const master = Math.floor((total * t.master_pool_pct) / 100);
      return delay({
        base_cents: t.base_prize_cents, contributions_cents: contrib, total_cents: total, grand_cents: grand, master_cents: master,
        season_share_cents: total - grand - master, grand_pct: t.grand_pool_pct, master_pct: t.master_pool_pct,
        entries: t.is_vip ? 37 : 1284, settled: !!t.settled_at, grand_winners: 0, master_winners: 0,
      });
    },
    async listSeasons() {
      return delay([...db.seasons]);
    },
    async leaderboard() {
      const rows: LeaderRow[] = LEADERS.map(([username, tier, points, tournaments, perfect], i) => ({
        rank: i + 1, user_id: username === 'demo_player' ? 'demo-user' : `u-${i}`, username, avatar_url: null, tier, gold_frame: tier === 'legend', points, tournaments, perfect,
      }));
      return delay(rows);
    },
    async listPlans() {
      return delay([...db.plans].sort((a, b) => a.sort - b.sort));
    },
    async listTiers() {
      return delay([...db.tiers].sort((a, b) => a.min_months - b.min_months));
    },
    async getClubSettings() {
      return delay({ ...db.settings });
    },

    async getClub() {
      if (!db.session) return delay(null);
      const tier = tierFor(db.club.streak);
      const cfg = db.tiers.find((t) => t.tier === tier);
      return delay({
        user_id: db.session.userId, username: 'demo_player', is_admin: true,
        club_active: db.club.status === 'active' || db.club.status === 'canceled',
        status: db.club.status, streak_months: db.club.streak, streak_started_at: db.club.startedAt, period_end: db.club.periodEnd,
        canceled_at: null, tier, season_bonus_pct: cfg?.season_bonus_pct ?? 0, shields_total: cfg?.shields_per_season ?? 0,
        shields_used: 0, vip_access: cfg?.vip_access ?? false, priority_payout: cfg?.priority_payout ?? false,
        gold_frame: cfg?.gold_frame ?? false, wallet: { available_cents: 0, held_cents: 0, lifetime_won_cents: 0 },
        steam_id: db.steamId, steam_verified: false,
      });
    },
    async getMyEntry(tid) {
      const e = db.session ? db.entries[tid] : undefined;
      return delay({ entry_id: e ? 'demo-entry' : null, swiss: e?.swiss ?? [], playoffs: e?.playoffs ?? [], bonus: e?.bonus ?? [], score: null });
    },
    async submitStage(stageId, picks) {
      needSession();
      const stage = db.stages.find((s) => s.id === stageId);
      if (!stage) throw new Error('STAGE_NOT_FOUND');
      if (stageLocked(stage)) throw new Error('STAGE_LOCKED');
      const t = db.tournaments.find((x) => x.id === stage.tournament_id)!;
      if (t.is_vip && tierFor(db.club.streak) !== 'legend') throw new Error('VIP_ONLY');
      const e = entryFor(t.id);
      if (stage.kind === 'swiss') {
        e.swiss = [...e.swiss.filter((p) => p.stage_id !== stageId), ...(picks as SwissPick[]).map((p) => ({ ...p, stage_id: stageId }))];
      } else {
        const ids = db.matches.filter((m) => m.stage_id === stageId).map((m) => m.id);
        e.playoffs = [...e.playoffs.filter((p) => !ids.includes(p.match_id)), ...(picks as PlayoffPick[])];
      }
      commit();
      await delay(null, 250);
    },
    async submitBonus(tid, answers) {
      needSession();
      const e = entryFor(tid);
      for (const a of answers) {
        const q = db.questions.find((x) => x.id === a.question_id);
        if (!q) throw new Error('QUESTION_NOT_FOUND');
        if (Date.now() >= Date.parse(q.lock_at)) throw new Error('QUESTION_LOCKED');
      }
      e.bonus = [...e.bonus.filter((b) => !answers.some((a) => a.question_id === b.question_id)), ...answers];
      commit();
      await delay(null, 250);
    },
    async startCheckout() {
      needSession();
      // демо-«оплата»: продлевает выслугу на месяц, без денег
      const continuous = db.club.status === 'active';
      db.club = {
        status: 'active', streak: continuous ? db.club.streak + 1 : 1,
        periodEnd: new Date(Date.now() + 30 * DAY).toISOString(), startedAt: continuous ? db.club.startedAt : new Date().toISOString(),
      };
      commit();
      return delay(null);
    },
    async cancelSubscription() {
      needSession();
      if (db.club.status !== 'active') throw new Error('NO_ACTIVE_SUBSCRIPTION');
      db.club = { ...db.club, status: 'canceled', streak: 0, startedAt: null };
      commit();
    },
    async linkSteam(steamId) {
      if (!/^7656119\d{10}$/.test(steamId.trim())) return { ok: false, error: 'INVALID_STEAM_ID' };
      db.steamId = steamId.trim();
      commit();
      return { ok: true };
    },
    async listPayoutAccounts() {
      return delay([...db.payoutAccounts]);
    },
    async addPayoutAccount(method, details) {
      const d = details.replace(/\s/g, '');
      if (d.length < 6) return { ok: false, error: 'INVALID_DETAILS' };
      if (db.payoutAccounts.length >= 3) return { ok: false, error: 'PAYOUT_ACCOUNTS_LIMIT' };
      db.payoutAccounts.push({ id: uuid(), method, details_masked: `${d.slice(0, 5)}…${d.slice(-4)}`, created_at: new Date().toISOString() });
      commit();
      return { ok: true };
    },
    async removePayoutAccount(id) {
      db.payoutAccounts = db.payoutAccounts.filter((a) => a.id !== id);
      commit();
      return { ok: true };
    },
    async listMyWithdrawals() {
      return delay([]);
    },
    requestWithdrawal: serverOnly,
    async listLedger() {
      return delay([]);
    },

    admin: {
      async saveTeam(t) {
        if (t.id) {
          const i = db.teams.findIndex((x) => x.id === t.id);
          db.teams[i] = { ...db.teams[i], ...t } as Team;
          commit();
          return db.teams[i];
        }
        if (db.teams.some((x) => x.tag === t.tag || x.name === t.name)) throw new Error('Команда с таким именем или тегом уже есть');
        const team = { id: uuid(), logo_url: null, region: 'EU', color: '#F59E0B', ...t } as Team;
        db.teams.push(team);
        commit();
        return team;
      },
      async deleteTeam(id) {
        if (db.stageTeams.some((s) => s.team_id === id)) throw new Error('Команда участвует в турнире');
        db.teams = db.teams.filter((t) => t.id !== id);
        commit();
      },
      async saveTournament(t) {
        if (t.id) {
          const i = db.tournaments.findIndex((x) => x.id === t.id);
          db.tournaments[i] = { ...db.tournaments[i], ...t } as Tournament;
          commit();
          return db.tournaments[i];
        }
        const starts = Date.parse(t.starts_at ?? new Date().toISOString());
        const row: Tournament = {
          id: uuid(), season_id: db.seasons[0]?.id ?? null, logo_url: null, location: null, status: 'draft',
          ends_at: new Date(starts + 11 * DAY).toISOString(), base_prize_cents: 0, grand_pool_pct: 60, master_pool_pct: 25,
          is_vip: false, settled_at: null, slug: `t-${Date.now()}`, name: 'Новый турнир', starts_at: new Date(starts).toISOString(), ...t,
        } as Tournament;
        db.tournaments.push(row);
        const names = ['Stage 1: Opening', 'Stage 2: Elimination', 'Stage 3: Playoffs'];
        const stages = [0, 1, 2].map((i): Stage => ({
          id: uuid(), tournament_id: row.id, ord: (i + 1) as 1 | 2 | 3, kind: i < 2 ? 'swiss' : 'playoffs',
          name: names[i], lock_at: new Date(starts + i * 4 * DAY).toISOString(), status: 'draft',
        }));
        db.stages.push(...stages);
        ([[1, 1], [1, 2], [1, 3], [1, 4], [2, 1], [2, 2], [3, 1]] as [1 | 2 | 3, number][]).forEach(([round, slot]) =>
          db.matches.push({ id: uuid(), stage_id: stages[2].id, round, slot, team_a: null, team_b: null, winner: null }));
        commit();
        return row;
      },
      async deleteTournament(id) {
        const sids = db.stages.filter((s) => s.tournament_id === id).map((s) => s.id);
        db.tournaments = db.tournaments.filter((t) => t.id !== id);
        db.stages = db.stages.filter((s) => s.tournament_id !== id);
        db.stageTeams = db.stageTeams.filter((s) => !sids.includes(s.stage_id));
        db.matches = db.matches.filter((m) => !sids.includes(m.stage_id));
        const qids = db.questions.filter((q) => q.tournament_id === id).map((q) => q.id);
        db.questions = db.questions.filter((q) => q.tournament_id !== id);
        db.options = db.options.filter((o) => !qids.includes(o.question_id));
        delete db.entries[id];
        commit();
      },
      async saveStage(id, patch) {
        const s = db.stages.find((x) => x.id === id)!;
        Object.assign(s, patch);
        commit();
      },
      async setStageTeams(stageId, teamIds) {
        db.stageTeams = [
          ...db.stageTeams.filter((s) => s.stage_id !== stageId),
          ...teamIds.map((team_id, i) => ({ stage_id: stageId, team_id, seed: i + 1 })),
        ];
        commit();
      },
      async setMatchTeams(matchId, a, b) {
        const m = db.matches.find((x) => x.id === matchId)!;
        m.team_a = a;
        m.team_b = b;
        if (m.winner && m.winner !== a && m.winner !== b) await api.admin.setMatchWinner(matchId, null);
        commit();
      },
      async setMatchWinner(matchId, teamId) {
        // зеркало серверного триггера propagate
        let m = db.matches.find((x) => x.id === matchId)!;
        m.winner = teamId;
        while (m.round < 3) {
          const next = db.matches.find((x) => x.stage_id === m.stage_id && x.round === m.round + 1 && x.slot === Math.ceil(m.slot / 2))!;
          if (m.slot % 2 === 1) next.team_a = m.winner;
          else next.team_b = m.winner;
          if (next.winner && next.winner !== next.team_a && next.winner !== next.team_b) next.winner = null;
          m = next;
        }
        commit();
      },
      async setSwissResults(stageId, results) {
        db.swissResults = [...db.swissResults.filter((r) => r.stage_id !== stageId), ...results.map((r) => ({ ...r, stage_id: stageId }))];
        commit();
      },
      async saveQuestion(q) {
        if (q.id) {
          Object.assign(db.questions.find((x) => x.id === q.id)!, q);
          commit();
          return q.id;
        }
        const row = { id: uuid(), ord: 99, points: 3, correct_option_id: null, is_void: false, prompt: 'Новый вопрос', lock_at: new Date().toISOString(), tournament_id: '', ...q } as QuestionRow;
        db.questions.push(row);
        commit();
        return row.id;
      },
      async deleteQuestion(id) {
        db.questions = db.questions.filter((q) => q.id !== id);
        db.options = db.options.filter((o) => o.question_id !== id);
        commit();
      },
      async saveOption(o) {
        if (o.id) {
          Object.assign(db.options.find((x) => x.id === o.id)!, o);
          commit();
          return o.id;
        }
        const row = { id: uuid(), team_id: null, ord: 99, label: 'Вариант', question_id: '', ...o } as BonusOption;
        db.options.push(row);
        commit();
        return row.id;
      },
      async deleteOption(id) {
        db.options = db.options.filter((o) => o.id !== id);
        db.questions.forEach((q) => {
          if (q.correct_option_id === id) q.correct_option_id = null;
        });
        commit();
      },
      async setCorrectOption(qid, optionId, isVoid = false) {
        const q = db.questions.find((x) => x.id === qid)!;
        q.correct_option_id = optionId;
        q.is_void = isVoid;
        commit();
      },
      settleTournament: serverOnly,
      async saveSeason(s) {
        if (s.id) {
          const i = db.seasons.findIndex((x) => x.id === s.id);
          db.seasons[i] = { ...db.seasons[i], ...s } as Season;
          commit();
          return db.seasons[i];
        }
        const row = { ...db.seasons[0], rollover_cents: 0, status: 'draft', ...s, id: uuid() } as Season;
        db.seasons.unshift(row);
        commit();
        return row;
      },
      settleSeason: serverOnly,
      async savePlan(p) {
        if (p.id) Object.assign(db.plans.find((x) => x.id === p.id)!, p);
        else db.plans.push({ id: uuid(), code: 'plan', title: 'Тариф', price_cents: 999, currency: 'USD', period_months: 1, is_active: true, sort: 9, ...p } as Plan);
        commit();
      },
      async saveTier(t) {
        const i = db.tiers.findIndex((x) => x.tier === t.tier);
        db.tiers[i] = t;
        commit();
      },
      async saveClubSettings(s) {
        db.settings = { ...db.settings, ...s, id: 1 };
        commit();
      },
      async findUsers(q) {
        return delay(LEADERS.filter(([u]) => u.includes(q)).map(([username], i) => ({ id: `u-${i}`, username })));
      },
      grantSubscription: serverOnly,
      async listWithdrawals() {
        return delay([...db.withdrawals].sort((a, b) => Number(b.priority) - Number(a.priority) || a.created_at.localeCompare(b.created_at)));
      },
      review: serverOnly,
      async setWithdrawalStatus(id, status, note) {
        // демо: меняется только статус (без движения средств) по той же машине состояний
        const w = db.withdrawals.find((x) => x.id === id)!;
        const allowed: Record<string, string[]> = { new: ['processing', 'rejected'], processing: ['completed', 'failed'], failed: ['processing', 'rejected'] };
        if (!allowed[w.status]?.includes(status)) throw new Error('INVALID_TRANSITION');
        w.status = status;
        if (note) w.admin_note = note;
        if (status === 'completed' || status === 'rejected') w.processed_at = new Date().toISOString();
        commit();
      },
      verifySteam: serverOnly,
      setBan: serverOnly,
    },
  };

  // сброс демо-данных из консоли: window.__resetDemo()
  (window as unknown as { __resetDemo: () => void }).__resetDemo = () => {
    db = seed();
    commit();
    location.reload();
  };

  return api;
}
