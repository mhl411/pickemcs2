/**
 * Демо-режим: запускается, если не заданы VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY.
 * Данные живут в localStorage, чтобы можно было «пощупать» интерфейс и админку без бэкенда.
 * Правила и коды ошибок — зеркало миграций 0023–0025: меняя SQL, меняйте и здесь (сверяет tests/unit/demo.test.ts).
 * Турнир, сезон и Кубок рассчитываются по тем же формулам, но деньги здесь ненастоящие.
 * Чего без сервера нет (вывод, проверка Steam, блокировки, журнал входов, второй фактор) — DEMO_SERVER_ONLY или пустой ответ.
 */
import type { Api, Session } from './api';
import type {
  AccountSummary,
  BonusAnswer,
  BonusOption,
  BonusQuestion,
  ClubSettings,
  ConfirmResult,
  EntryScore,
  FinanceHistory,
  InsuranceLogItem,
  LeaderRow,
  League,
  LeagueRow,
  LedgerRow,
  LiveRow,
  MembershipStatus,
  PayoutAccount,
  PaymentIntent,
  PaymentMethod,
  PickDistribution,
  PickemHistoryRow,
  Plan,
  PlanLevel,
  PlayoffMatch,
  PlayoffPick,
  QuarterDraw,
  QuarterQualifier,
  Region,
  ResultBucket,
  Season,
  SettlementBlocker,
  SettlementPreview,
  SettleSummary,
  Stage,
  StagePickDetail,
  StageTeam,
  SupportSettings,
  SupportTicket,
  SwissMatch,
  SwissPick,
  SwissResult,
  Team,
  TeamForm,
  TenureTier,
  TierConfig,
  Tournament,
  TournamentBrief,
  TournamentBundle,
  TournamentFormat,
} from './types';
import { uuid } from './format';
import { ApiError } from './errors';
import { checkLogo } from './upload';
import { demoInfo } from './demo-catalog';
import { QUARTER_PRIZE_CENTS, quarterOf, quarterPhase, quarterShare } from './quarter';
import { DEFAULT_TIER_PCTS, tierDistribution } from './tiers';
import { stageClosed, stagePhase, stageStarted } from './stage-phase';
import { bracketOrder, createStructure, demoSwissPicks, playPlayoffs, recordBucket, rivalPicks, simulateSwiss, stageAdvanced, type Advanced } from './demo-world';
import { coinOf, liveScore, pickStates, swissRecords } from '../features/pickem/live';

type QuestionRow = Omit<BonusQuestion, 'options'>;
type DemoQuarter = Omit<QuarterDraw, 'phase' | 'pool_cents' | 'zero_count' | 'one_count' | 'total_weight'> & { awards: QuarterQualifier[] | null };
type Picks = { swiss: SwissPick[]; playoffs: PlayoffPick[]; bonus: BonusAnswer[] };
type DemoEntry = Picks & { updated_at: string; /** ранг на момент сохранения: от него зависит щит */ locked_tier: TenureTier | null };
type DemoScore = EntryScore & { user_id: string; tournament_id: string; season_id: string | null; tier_bonus_points: number; settled_at: string };
type DemoLedger = LedgerRow & { user_id: string; tournament_id: string | null; season_id: string | null };
type Distribution = SettlementPreview['distribution'];
/** Итог расчёта турнира: банк и раздача показываются из него, а не считаются заново */
type DemoRun = SettleSummary & { vip_entrants: number; gross_cents: number; pool_cents: number; carryover_in_cents: number; distribution: Distribution };

interface DemoClub {
  status: MembershipStatus;
  streak: number;
  startedAt: string | null;
  periodEnd: string | null;
  proUntil: string | null;
  canceledAt: string | null;
  autoRenew: boolean;
  planCode: string | null;
  /** оплаченные периоды: доступ на прошлую дату (первый дедлайн турнира) считается по ним */
  periods: [start: string, end: string][];
}

interface DemoDB {
  v: 15;
  teams: Team[];
  seasons: Season[];
  tournaments: Tournament[];
  stages: Stage[];
  stageTeams: StageTeam[];
  swissResults: SwissResult[];
  matches: PlayoffMatch[];
  swissMatches: SwissMatch[];
  questions: QuestionRow[];
  options: BonusOption[];
  plans: Plan[];
  tiers: TierConfig[];
  settings: ClubSettings;
  /** прогнозы демо-игрока по турнирам; прогнозы соперников не хранятся, а выводятся из составов (entrantsOf) */
  entries: Record<string, DemoEntry>;
  username: string;
  usernameAt: string | null;
  createdAt: string;
  club: DemoClub;
  steamId: string | null;
  payoutAccounts: (PayoutAccount & { key: string })[];
  session: Session | null;
  quarters: DemoQuarter[];
  /** сезон и квартал, в которых у игроков витрины уже есть очки и результаты прошлых турниров */
  showcase: { season: string; quarter: string };
  scores: DemoScore[];
  runs: Record<string, DemoRun>;
  seasonRuns: Record<string, SettleSummary>;
  ledger: DemoLedger[];
  paymentMethods: PaymentMethod[];
  payments: PaymentIntent[];
  /** номера нажатий «Выдать»: повтор не выдаёт второй период */
  grants: string[];
  insurance: (InsuranceLogItem & { season_id: string | null; tournament_id: string })[];
  leagues: (Omit<League, 'is_owner' | 'owner' | 'members'> & { owner_id: string; members: string[] })[];
  tickets: (SupportTicket & { guest_token?: string })[];
  operatorSeen: number;
  supportSettings: Pick<SupportSettings, 'notify_email' | 'notify_on' | 'from_email'>;
}

const KEY = 'pickem-demo-db';
const DAY = 86_400_000;
const ME = 'demo-user';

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
  ['FUT Esports', 'FUT', 'EU', '#E11D48'], ['BetBoom Team', 'BB', 'CIS', '#FB3B57'], ['Nemiga', 'NEM', 'CIS', '#DC2626'],
  ['BBL Esports', 'BBL', 'EU', '#7C3AED'], ['Betclic Apogee', 'BCA', 'EU', '#E30613'],
];

/** PGL Bucharest 2027: посев по VRS от 5 октября 2026, квалификанты — 15 и 16 */
const PGL_BUCHAREST_2027 = ['TS', 'LGC', 'VIT', 'MOUZ', 'G2', 'FLC', 'FUR', 'FUT', 'AUR', 'AST', 'BB', 'MIBR', 'B8', 'NEM', 'BBL', 'BCA'];

/** Рейтинг и составы Valve от 7 декабря 2026 (в рабочей базе обновляются сами, миграция 0021) */
const VALVE_DATE = '2026-12-07';
const VALVE: Record<string, [number, string]> = {
  VIT: [3, 'flameZ, jL, mezii, ropz, ZywOo'],
  MOUZ: [1, 'PR, Spinx, torzsi, xelex, xertioN'],
  TS: [5, 'donk, magixx, sh1ro, tN1R, zont1x'],
  NAVI: [7, 'Aleksib, b1t, iM, makazze, w0nderful'],
  FAZE: [31, 'frozen, JBOEN, jcobbb, Neityu, Twistzz'],
  G2: [11, 'HeavyGod, huNter-, MATYS, NertZ, r1nkle'],
  MGLZ: [9, '910, bLitz, cobrazera, nin9, Techno'],
  AUR: [6, 'Jimpphat, kyxsan, Wicadia, woxic, XANTARES'],
  FUR: [2, 'FalleN, KSCERATO, molodoy, YEKINDAR, yuurih'],
  FLC: [8, 'karrigan, kyousuke, m0NESY, NiKo, TeSeS'],
  AST: [17, 'phzy, ryu, siuhy, Staehr'],
  TL: [19, 'EliGE, Jorko, JT, malbsMd, NAF'],
  PAIN: [58, 'biguzera, Rkzinho, saffee, snow, Tatu'],
  VP: [33, 'AquaRS, b1st, mir, Patsi, tO0RO'],
  HER: [24, 'Brollan, Chr1zN, MartinezSa, nilo, susp'],
  MIBR: [21, 'insani, LNZ, nqz, tomaszin, venomzera'],
  LGC: [16, 'arT, dumau, latto, n1ssim, try'],
  BIG: [20, 'blameF, faveN, gr1ks, JDC, tabseN'],
  GL: [40, 'FL4MUS, hypex, REZ, shalfey, Tauson'],
  EF: [26, 'jottAAA, Kvem, MisteM, regali, soulfly'],
  LVG: [44, 'C4LLM3SU3, EmiliaQAQ, Starry, Westmelon, z4KR'],
  TYL: [60, 'JamYoung, Jee, Mercury, Moseyuh, Zero'],
  NRG: [56, 'Grim, hallzerk, Jeorge, nitr0, Sonic'],
  B8: [23, 'alex666, esenthial, kensizor, npl, s1zzi'],
  WC: [41, 'Cxzi, fr3nd, HexT, nEMANHA, reck'],
  M80: [28, 'JBa, Lake, s1n, slaxz-, Swisher'],
  IMP: [36, 'chelo, decenty, noway, saadzin, VINI'],
  FLY: [25, 'aliStair, INS, jks, nettik, Vexite'],
  OG: [144, 'bodyy, Chucky, Ex3rcice, nut nut, spooke'],
  SAW: [50, 'ewjerkz, Jayy2s, krazy, MUTiRiS, story'],
  FUT: [10, 'dem0n, dziugss, Krabeni, SunPayus, xfl0ud'],
  BB: [4, 'Boombl4, d1Ledez, Magnojez, S1ren, zorte'],
  NEM: [12, 'KaiR0N-, khaN, robo, syph0, Xant3r'],
  BBL: [42, 'IceBerg, leakz, MistR, NickyB, salazar'],
  BCA: [47, 'Brain47, Demho, ex1st, Prism, Qlocuu'],
};

const QUESTIONS: [string, number, string[]][] = [
  ['MVP турнира', 5, ['ZywOo', 'donk', 'm0NESY', 'sh1ro', 'ropz', 'Другой игрок']],
  ['Карта с наибольшим числом раундов', 3, ['Mirage', 'Inferno', 'Nuke', 'Ancient', 'Anubis', 'Dust2', 'Train']],
  ['Будут ли овертаймы в финале?', 2, ['Да', 'Нет']],
  ['Команда с лучшим K/D на турнире', 4, ['Vitality', 'Team Spirit', 'MOUZ', 'The MongolZ', 'Другая команда']],
];

/** Игроки витрины: ник, ранг, очки сезона, турниров, без ошибок */
const LEADERS: [string, TenureTier, number, number, number][] = [
  ['aim_architect', 'legend', 412.6, 4, 1], ['clutch_or_kick', 'elite', 398.1, 4, 1], ['smoke_criminal', 'legend', 377.4, 4, 0],
  ['awp_whisperer', 'veteran', 351.2, 4, 0], ['eco_round', 'elite', 333.9, 3, 0], ['nade_scientist', 'contender', 318.5, 4, 0],
  ['entry_frag', 'veteran', 301.0, 3, 0], ['lurk_mode', 'legend', 296.4, 4, 0], ['force_buy', 'contender', 280.2, 3, 0],
  ['ct_anchor', 'veteran', 266.7, 3, 0], ['retake_king', 'elite', 251.3, 3, 0], ['demo_player', 'veteran', 245.1, 3, 0], ['pistol_ace', 'contender', 240.8, 2, 0],
  ['b_site_hold', 'veteran', 228.0, 3, 0], ['flash_assist', 'contender', 199.5, 2, 0], ['half_buy', 'contender', 184.2, 2, 0],
];
const idOf = (username: string) => (username === 'demo_player' ? ME : `u-${LEADERS.findIndex(([u]) => u === username)}`);
const RIVALS = LEADERS.map(([username, tier], seed) => ({ id: idOf(username), username, tier, seed })).filter((p) => p.id !== ME);

// Кубок $10 000: претенденты текущего квартала в демо-мире (ник, лучший результат, турниров ≤ 1 ошибки)
const CUP_CONTENDERS: [string, number, number][] = [
  ['aim_architect', 0, 2], ['smoke_criminal', 0, 1], ['clutch_or_kick', 1, 2], ['lurk_mode', 1, 1], ['retake_king', 1, 1],
];

/** Очки и доли нового сезона — как значения по умолчанию в базе */
const SEASON_DEFAULTS = {
  prize_fund_cents: 0, rollover_cents: 0, payout_table: [35, 20, 12, 8, 6, 5, 4, 4, 3, 3], prize_note: '', pro_prize_note: null,
  pts_swiss_30: 5, pts_swiss_advance: 2, pts_swiss_03: 5, pts_playoff_qf: 3, pts_playoff_sf: 5, pts_playoff_final: 10,
  stage_multipliers: [1, 1.25, 1.5], bonus_multiplier: 1, vip_multiplier: 1.5,
};

const NO_CLUB: DemoClub = { status: 'none', streak: 0, startedAt: null, periodEnd: null, proUntil: null, canceledAt: null, autoRenew: false, planCode: null, periods: [] };
/** Подписка демо-игрока: третий месяц подряд */
const demoClub = (now = Date.now()): DemoClub => {
  const [from, to] = [iso(now - 73 * DAY), iso(now + 17 * DAY)];
  return { ...NO_CLUB, status: 'active', streak: 3, startedAt: from, periodEnd: to, autoRenew: true, planCode: 'club-monthly', periods: [[from, to]] };
};

function addTournament(
  db: DemoDB,
  o: {
    slug: string; name: string; startsIn: number; base: number; location: string; format: TournamentFormat; size: 4 | 8 | 16;
    vip?: boolean; third?: boolean; rosters?: string[][]; firstRound?: [string, string][]; questions?: boolean; played?: boolean; days?: number; playoffsIn?: number;
  },
) {
  const byTag = (tag: string) => db.teams.find((t) => t.tag === tag)!.id;
  const strength = (id: string) => db.teams.findIndex((t) => t.id === id);
  const starts = Date.now() + o.startsIn;
  const t: Tournament = {
    id: uuid(), season_id: db.seasons[0].id, slug: o.slug, name: o.name, logo_url: null, location: o.location,
    status: o.played ? 'live' : 'upcoming', starts_at: iso(starts), ends_at: iso(starts + (o.days ?? 12) * DAY),
    base_prize_cents: 0, grand_pool_pct: 40, master_pool_pct: 25, tier_pcts: [...DEFAULT_TIER_PCTS], five_error_bonus_points: 250, is_vip: !!o.vip, settled_at: null, format: o.format, playoff_size: o.size,
    third_place: !!o.third, third_score_a: null, third_score_b: null,
    vip_entry_contribution_cents: o.vip ? 1000 : 400, rtp_bps: 9000, carryover_enabled: true, carryover_in_cents: Math.round(o.base / 10), carryover_out_cents: 0,
  };
  db.tournaments.push(t);
  const { stages, matches } = createStructure(t, 'draft');
  // поэтапный цикл: открыт только первый стейдж, следующие — UPCOMING до итогов предыдущего
  if (o.played) stages.forEach((st, i) => (st.status = i < stages.length - 1 ? 'settled' : 'locked'));
  else stages[0].status = 'open';
  if (o.playoffsIn != null) stages.filter((st) => st.kind === 'playoffs').forEach((st) => (st.lock_at = iso(starts + o.playoffsIn!)));
  db.stages.push(...stages);
  db.matches.push(...matches);
  const bucketStages = stages.filter((s) => s.kind === 'swiss');

  if (o.played) {
    // «сыгранный» Major: 32 команды, лучшие 8 приглашены в Stage 3, следующие 8 — в Stage 2
    const ids = db.teams.map((x) => x.id);
    const entry: DemoEntry = { swiss: [], playoffs: [], bonus: [], updated_at: t.starts_at, locked_tier: null };
    let carry = ids.slice(16, 32);
    let adv: Advanced[] = [];
    const invited = [ids.slice(8, 16), ids.slice(0, 8)];
    bucketStages.forEach((st, i) => {
      const roster = i === 0 ? carry : [...invited[i - 1], ...carry];
      roster.forEach((team_id, k) => db.stageTeams.push({ stage_id: st.id, team_id, seed: k + 1 }));
      const sim = simulateSwiss(st.id, roster, strength, 77 + i * 13);
      db.swissMatches.push(...sim.matches);
      db.swissResults.push(...sim.results);
      entry.swiss.push(...demoSwissPicks(st.id, roster, strength, st));
      adv = stageAdvanced(db, st);
      carry = adv.map((x) => x.id);
    });
    entry.playoffs = playPlayoffs(matches, bracketOrder('swiss', adv)!, strength, 311);
    db.entries[t.id] = entry;
  } else {
    (o.rosters ?? []).forEach((tags, i) => {
      const st = bucketStages[i];
      if (st) tags.forEach((tag, k) => db.stageTeams.push({ stage_id: st.id, team_id: byTag(tag), seed: k + 1 }));
    });
    const first = matches.filter((m) => m.round === 1).sort((a, b) => a.slot - b.slot);
    (o.firstRound ?? []).forEach(([a, b], i) => {
      if (first[i]) {
        first[i].team_a = byTag(a);
        first[i].team_b = byTag(b);
      }
    });
  }

  if (o.questions) {
    QUESTIONS.forEach(([prompt, points, labels], i) => {
      const q: QuestionRow = { id: uuid(), tournament_id: t.id, ord: i + 1, prompt, points, lock_at: t.starts_at, correct_option_id: null, is_void: false };
      db.questions.push(q);
      labels.forEach((label, j) => db.options.push({ id: uuid(), question_id: q.id, label, team_id: null, ord: j + 1 }));
    });
  }
}

function seed(): DemoDB {
  const now = Date.now();
  const d = new Date(now);
  const monthStart = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
  const season: Season = {
    ...SEASON_DEFAULTS, id: uuid(), name: 'Сезон 1 · Зима 2026/27', starts_at: iso(monthStart), ends_at: iso(monthStart + 120 * DAY), status: 'active',
    prize_fund_cents: 250000, rollover_cents: 48210, prize_note: 'Чемпион сезона получает 35% фонда. Призы топ-10 зачисляются на баланс сразу после расчёта сезона.',
  };
  const db: DemoDB = {
    v: 15,
    teams: TEAMS.map(([name, tag, region, color]) => ({ id: uuid(), name, tag, region, color, logo_url: null, vrs_name: null, world_rank: VALVE[tag]?.[0] ?? null, roster: VALVE[tag]?.[1].split(', ') ?? null, rank_date: VALVE[tag] ? VALVE_DATE : null })),
    seasons: [season],
    showcase: { season: season.id, quarter: '' },
    tournaments: [], stages: [], stageTeams: [], swissResults: [], matches: [], swissMatches: [], questions: [], options: [],
    plans: [
      { id: uuid(), code: 'club-monthly', title: 'Клубная подписка · месяц', price_cents: 1999, currency: 'USD', period_months: 1, is_active: true, sort: 1, level: 'base', auto_renew: true },
      { id: uuid(), code: 'club-pro', title: 'Pro · месяц', price_cents: 5000, currency: 'USD', period_months: 1, is_active: true, sort: 2, level: 'pro', auto_renew: true },
    ],
    tiers: [
      { tier: 'contender', title: 'Contender', min_months: 1, season_bonus_pct: 0, shields_per_season: 0, priority_payout: false, vip_access: false, gold_frame: false },
      { tier: 'veteran', title: 'Veteran', min_months: 2, season_bonus_pct: 10, shields_per_season: 0, priority_payout: true, vip_access: false, gold_frame: false },
      { tier: 'elite', title: 'Elite', min_months: 4, season_bonus_pct: 20, shields_per_season: 1, priority_payout: true, vip_access: false, gold_frame: false },
      { tier: 'legend', title: 'Major Legend', min_months: 7, season_bonus_pct: 30, shields_per_season: 1, priority_payout: true, vip_access: true, gold_frame: true },
    ],
    settings: { id: 1, pool_contribution_pct: 0, renewal_grace_days: 3, min_withdrawal_cents: 1000, max_open_withdrawals: 1, carryover_bank_cents: 0, pro_insurance_per_season: 1, base_max_leagues: 1 },
    entries: {},
    username: 'demo_player',
    usernameAt: null,
    createdAt: iso(now - 73 * DAY),
    club: demoClub(now),
    steamId: null,
    payoutAccounts: [],
    session: { userId: ME, email: 'demo@pickem.club' },
    quarters: [],
    scores: [], runs: {}, seasonRuns: {}, ledger: [],
    paymentMethods: demoPaymentMethods(), payments: [], grants: [],
    insurance: [], leagues: [], tickets: [], operatorSeen: 0,
    supportSettings: { notify_email: null, from_email: 'EZPick Support <noreply@ezpick.pro>', notify_on: 'all' },
  };

  // Кубок $10 000: текущий квартал идёт, прошлый уже разыгран
  const cur = quarterOf(d);
  const prev = quarterOf(new Date(Date.parse(cur.starts_at) - DAY));
  const last = newQuarter(prev);
  const lastAwards: [string, number, number][] = [['smoke_criminal', 0, 2], ['aim_architect', 1, 1], ['eco_round', 1, 1], ['lurk_mode', 1, 2]];
  const weightOf = (errors: number) => (errors === 0 ? last.weight_zero : last.weight_one);
  const lw = lastAwards.reduce((a, [, e]) => a + weightOf(e), 0);
  last.awards = lastAwards.map(([username, best, results]) => ({
    user_id: idOf(username), username, best_errors: best, results, weight: weightOf(best), amount_cents: quarterShare(QUARTER_PRIZE_CENTS, weightOf(best), lw), credited: true,
  }));
  Object.assign(last, {
    status: 'settled', settled_at: cur.starts_at, winners: last.awards.length,
    paid_cents: last.awards.reduce((a, x) => a + x.amount_cents, 0),
  });
  last.rolled_cents = QUARTER_PRIZE_CENTS - last.paid_cents;
  const current = newQuarter(cur);
  current.carryover_in_cents = last.rolled_cents;
  last.rolled_to = last.rolled_cents ? current.id : null;
  db.quarters = [current, last];
  db.showcase.quarter = current.id;

  const S1 = ['3DM', 'PAIN', 'VP', 'HER', 'COL', 'MIBR', 'LGC', 'BIG', 'GL', 'EF', 'LVG', 'TYL', 'NRG', 'B8', 'WC', 'M80'];
  const S3 = ['VIT', 'MOUZ', 'TS', 'NAVI', 'FAZE', 'G2', 'MGLZ', 'AUR', 'FUR', 'FLC', 'AST', 'TL', '3DM', 'PAIN', 'VP', 'HER'];

  addTournament(db, {
    ...demoInfo('autumn-major-2026'), played: true,
  });
  addTournament(db, {
    ...demoInfo('pgl-bucharest-2027'), third: true, rosters: [PGL_BUCHAREST_2027], days: 7 + 10 / 24, playoffsIn: 4 * DAY,
  });
  addTournament(db, {
    ...demoInfo('winter-clash-2026'), rosters: [S1], questions: true,
  });
  addTournament(db, {
    ...demoInfo('spring-league-2027'), rosters: [S3],
  });
  addTournament(db, {
    ...demoInfo('community-cup-16'),
    firstRound: [['VIT', 'B8'], ['AUR', 'EF'], ['NAVI', 'COL'], ['FAZE', 'LGC'], ['MOUZ', 'GL'], ['G2', 'BIG'], ['TS', 'NRG'], ['MGLZ', 'HER']],
  });
  addTournament(db, {
    ...demoInfo('legends-invitational'), rosters: [S3],
  });
  return db;
}

const newQuarter = (q: Pick<DemoQuarter, 'title' | 'starts_at' | 'ends_at'> & Partial<DemoQuarter>): DemoQuarter => ({
  prize_cents: QUARTER_PRIZE_CENTS, weight_zero: 2, weight_one: 1, carry_unclaimed: true, ...q,
  id: uuid(), status: 'scheduled', carryover_in_cents: 0, settled_at: null, winners: 0, paid_cents: 0, rolled_cents: 0, rolled_to: null, awards: null,
});

/** Демо-каталог способов оплаты: тот же состав, что в миграции 0014; в демо все «подключены» */
function demoPaymentMethods(): PaymentMethod[] {
  const rows: [string, PaymentMethod['kind'], string, string | null, string[]][] = [
    ['card', 'card', 'Visa / Mastercard', null, ['GLOBAL']],
    ['apple_pay', 'card', 'Apple Pay', null, ['GLOBAL']],
    ['google_pay', 'card', 'Google Pay', null, ['GLOBAL']],
    ['usdt_trc20', 'crypto', 'USDT', 'TRC-20', ['GLOBAL']],
    ['usdt_erc20', 'crypto', 'USDT', 'ERC-20', ['GLOBAL']],
    ['usdc', 'crypto', 'USDC', 'ERC-20', ['GLOBAL']],
    ['btc', 'crypto', 'Bitcoin', 'BTC', ['GLOBAL']],
    ['eth', 'crypto', 'Ethereum', 'ETH', ['GLOBAL']],
    ['ton', 'crypto', 'Toncoin', 'TON', ['GLOBAL']],
    ['ltc', 'crypto', 'Litecoin', 'LTC', ['GLOBAL']],
    ['sol', 'crypto', 'Solana', 'SOL', ['GLOBAL']],
    ['paypal', 'wallet', 'PayPal', null, ['GLOBAL']],
    ['skrill', 'wallet', 'Skrill', null, ['GLOBAL', 'EU']],
    ['neteller', 'wallet', 'Neteller', null, ['GLOBAL', 'EU']],
    ['pix', 'local', 'PIX', null, ['BR']],
    ['blik', 'local', 'BLIK', null, ['PL']],
    ['alipay', 'local', 'Alipay', null, ['CN']],
    ['wechat_pay', 'local', 'WeChat Pay', null, ['CN']],
    ['sepa', 'bank', 'SEPA', null, ['EU']],
  ];
  return rows.map(([code, kind, title, network, regions], i) => ({
    code, kind, title, network, regions, sort: (i + 1) * 10,
    provider: 'demo', checkout_url: 'https://example.com/pay/{intent_id}', is_enabled: true,
    recurring: ['card', 'apple_pay', 'google_pay', 'paypal'].includes(code),
  }));
}

/** Демо: детерминированно ~каждый третий игрок витрины — Pro */
function demoIsPro(userId: string): boolean {
  let h = 0;
  for (const c of userId) h = (h * 31 + c.charCodeAt(0)) | 0;
  return Math.abs(h) % 3 === 0;
}

const iso = (t: number) => new Date(t).toISOString();
const ms = (x: string | null | undefined) => (x ? Date.parse(x) : 0);
/** Как round(numeric, 2) в базе: 1.005 → 1.01, хотя в памяти это 1.00499… */
const round2 = (x: number) => Math.round(Number((x * 100).toPrecision(12))) / 100;
const within = (v: number | null | undefined, min: number, max: number) => v != null && v >= min && v <= max;

/** Календарные месяцы, как interval в базе: 31 января + 1 месяц = 28 февраля */
function addMonths(at: number, n: number): number {
  const d = new Date(at);
  const day = d.getUTCDate();
  d.setUTCMonth(d.getUTCMonth() + n);
  if (d.getUTCDate() !== day) d.setUTCDate(0);
  return d.getTime();
}

function fail(code: string, detail?: string): never {
  throw new ApiError(code, undefined, detail);
}
/** Ограничение таблицы: по его имени errors.ts подбирает текст */
function check(ok: boolean, constraint: string) {
  if (!ok) fail(`check constraint "${constraint}"`);
}

/** Сохранённая база; null — её нет, она прошлой версии или повреждена */
function read(): DemoDB | null {
  try {
    const db = JSON.parse(localStorage.getItem(KEY) ?? 'null') as DemoDB | null;
    return db?.v === 15 ? db : null;
  } catch {
    return null;
  }
}

/** Все дедлайны прошли: прогноз поставить уже некуда, поэтому витрина собирается заново. Пока открыт хоть один этап, данные не трогаем */
const outdated = (db: DemoDB) => db.stages.length > 0 && db.stages.every((s) => ms(s.lock_at) <= Date.now());

/** false — не записалось (приватный режим или нет места): работаем в памяти */
function save(db: DemoDB): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(db));
    return true;
  } catch {
    return false;
  }
}

/** Ответ — копия: страница не держит в руках строки самой базы */
const delay = <T,>(v: T, wait = 120) => {
  const copy = structuredClone(v);
  return new Promise<T>((r) => setTimeout(() => r(copy), wait));
};
const serverOnly = () => Promise.reject(new ApiError('DEMO_SERVER_ONLY'));
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export function createDemoApi(): Api {
  const stored = read();
  let db = stored && !outdated(stored) ? stored : seed();
  let saved = save(db);
  const commit = () => {
    saved = save(db);
  };
  /** Базу могла изменить другая вкладка: без этого запись из этой стёрла бы её правки */
  const refresh = () => {
    if (saved) db = read() ?? db;
  };
  const listeners = new Set<(s: Session | null) => void>();

  /** Как транзакция в базе: ошибка посреди операции не оставляет половину изменений */
  const tx = <T,>(fn: () => T): T => {
    refresh();
    const before = JSON.stringify(db);
    try {
      const out = fn();
      commit();
      return out;
    } catch (e) {
      db = JSON.parse(before) as DemoDB;
      throw e;
    }
  };
  const needSession = () => {
    if (!db.session) fail('AUTH_REQUIRED');
  };

  // ----------------------------------------------------------- подписка (зеркало миграции 0024)
  const grace = () => db.settings.renewal_grace_days * DAY;
  const tierCfg = (tier: TenureTier | null | undefined) => db.tiers.find((x) => x.tier === tier);
  /** Подписка действовала в этот момент: оплаченный период и льготный срок после него */
  const access = (at = Date.now()) => db.club.periods.some(([from, to]) => ms(from) <= at && at < ms(to) + grace());
  const myTier = (): TierConfig | null => {
    if (!access()) return null;
    const sorted = [...db.tiers].sort((a, b) => b.min_months - a.min_months);
    const own = db.club.status === 'canceled' ? null : sorted.find((x) => x.min_months <= Math.max(db.club.streak, 1));
    return own ?? tierCfg('contender') ?? null;
  };
  const running = () => db.club.status === 'active' || db.club.status === 'canceled';
  const myLevel = (): PlanLevel => {
    if (!db.session || !running()) return 'free';
    const now = Date.now();
    const [end, pro] = [ms(db.club.periodEnd), ms(db.club.proUntil)];
    if (pro > now || (pro > 0 && pro >= end && pro + grace() > now)) return 'pro';
    return end + grace() > now ? 'base' : 'free';
  };
  const isPro = (uid: string) => (uid === ME ? myLevel() === 'pro' : demoIsPro(uid));
  const planOf = (code: string) => db.plans.find((p) => p.code === code) ?? fail('PLAN_NOT_FOUND');
  /** Оплаченный период встаёт после текущего: раннее продление не съедает дни, Pro начинается сразу */
  const payPeriod = (plan: Plan) => {
    const c = db.club;
    const now = Date.now();
    const paid = running() && ms(c.periodEnd) > now;
    const start = paid ? ms(c.periodEnd) : now;
    const end = addMonths(start, plan.period_months);
    const from = Math.min(start, now);
    const continuous = c.status === 'active' && !!c.periodEnd && ms(c.periodEnd) + grace() >= start;
    const months = Math.max(1, Math.round((end - start) / 2_629_746_000));
    db.club = {
      ...c, status: 'active', streak: continuous ? c.streak + months : months, startedAt: continuous ? c.startedAt : iso(from),
      periodEnd: iso(end), canceledAt: null, planCode: plan.code, periods: [...c.periods, [iso(start), iso(end)]],
      proUntil: plan.level === 'pro' ? iso(Math.min(Math.max(ms(c.proUntil), from) + (end - start), end)) : c.proUntil,
    };
  };

  // ----------------------------------------------------------- игроки, кошелёк
  const nameOf = (uid: string) => (uid === ME ? db.username : (RIVALS.find((p) => p.id === uid)?.username ?? '?'));
  const tierOf = (uid: string): TenureTier | null => (uid === ME ? (myTier()?.tier ?? null) : (RIVALS.find((p) => p.id === uid)?.tier ?? null));
  const wallet = () => {
    const sum = db.ledger.reduce((n, x) => (x.user_id === ME ? n + x.amount_cents : n), 0);
    return { available_cents: sum, held_cents: 0, lifetime_won_cents: sum };
  };
  const credit = (user_id: string, kind: string, amount_cents: number, meta: Record<string, unknown>, ref: { tournament_id?: string; season_id?: string | null } = {}): boolean => {
    if (amount_cents <= 0) return false;
    const balance = db.ledger.reduce((n, x) => (x.user_id === user_id ? n + x.amount_cents : n), 0);
    db.ledger.push({
      id: db.ledger.length + 1, user_id, kind, amount_cents, balance_after_cents: balance + amount_cents, created_at: iso(Date.now()), meta,
      tournament_id: ref.tournament_id ?? null, season_id: ref.season_id ?? null,
    });
    return true;
  };

  // ----------------------------------------------------------- турнир и этапы
  const tourById = (id: string) => db.tournaments.find((t) => t.id === id) ?? fail('TOURNAMENT_NOT_FOUND');
  const stageById = (id: string) => db.stages.find((s) => s.id === id) ?? fail('STAGE_NOT_FOUND');
  const stagesOf = (tid: string) => db.stages.filter((s) => s.tournament_id === tid).sort((a, b) => a.ord - b.ord);
  const matchesOf = (sid: string) => db.matches.filter((m) => m.stage_id === sid).sort((a, b) => a.round - b.round || a.slot - b.slot);
  const swissOf = (sid: string) => db.swissMatches.filter((m) => m.stage_id === sid);
  const resultsOf = (sid: string) => db.swissResults.filter((r) => r.stage_id === sid);
  const rosterOf = (sid: string) => db.stageTeams.filter((x) => x.stage_id === sid).sort((a, b) => (a.seed ?? 99) - (b.seed ?? 99));
  const firstLock = (tid: string) => {
    const first = stagesOf(tid)[0] as Stage | undefined;      // первый этап по порядку, а не самая ранняя дата
    return first ? ms(first.lock_at) : null;
  };
  const teamName = (id: string) => db.teams.find((t) => t.id === id)?.name ?? '?';
  const strength = (id: string) => db.teams.findIndex((t) => t.id === id);
  const seasonOf = (t: Tournament) => db.seasons.find((x) => x.id === t.season_id) ?? SEASON_DEFAULTS;
  /** Текущий сезон: активный, иначе последний начавшийся. Черновик игрокам не показывается */
  const currentSeason = () =>
    db.seasons.filter((s) => s.status !== 'draft').sort((a, b) => Number(b.status === 'active') - Number(a.status === 'active') || ms(b.starts_at) - ms(a.starts_at))[0] as Season | undefined;

  const stageReady = (s: Stage) => (s.kind === 'swiss' ? rosterOf(s.id).length === s.team_count : matchesOf(s.id).every((m) => m.round > 1 || (m.team_a && m.team_b)));
  const resultsComplete = (s: Stage) => {
    if (s.kind === 'playoffs') return matchesOf(s.id).length > 0 && matchesOf(s.id).every((m) => m.winner);
    const count = (b?: ResultBucket) => resultsOf(s.id).filter((r) => !b || r.bucket === b).length;
    return count() === s.team_count && count('3-0') === s.slots_30 && count('advance') === s.slots_adv && count('0-3') === s.slots_03;
  };
  /** Первая команда, чей внесённый итог расходится с её матчами */
  const mismatchOf = (s: Stage): string | undefined => {
    if (s.kind !== 'swiss' || s.variant !== 'swiss') return undefined;
    const rec = swissRecords(swissOf(s.id));
    return resultsOf(s.id).filter((r) => (recordBucket(rec.get(r.team_id)) ?? r.bucket) !== r.bucket).map((r) => teamName(r.team_id)).sort()[0];
  };
  /** Матчи внесены не все: у команды нет трёх побед или поражений либо пропущен раунд. Без матчей вовсе посев идёт по номерам */
  const incompleteOf = (s: Stage): string | undefined => {
    if (s.kind !== 'swiss' || s.variant !== 'swiss') return undefined;
    const played = swissOf(s.id).filter((m) => m.winner);
    const last = (id: string) => Math.max(...played.filter((m) => m.team_a === id || m.team_b === id).map((m) => m.round));
    return [...swissRecords(played)].filter(([id, r]) => !recordBucket(r) || r.w + r.l !== last(id)).map(([id]) => teamName(id)).sort()[0];
  };
  /** Зеркало lock_due_stages: на сервере её запускает расписание */
  const tick = () => {
    const due = db.stages.filter((s) => s.status === 'open' && ms(s.lock_at) <= Date.now());
    due.forEach((s) => (s.status = 'locked'));
    const started = db.tournaments.filter((t) => t.status === 'upcoming' && stagesOf(t.id).some((s) => s.status === 'locked' || s.status === 'settled'));
    started.forEach((t) => (t.status = 'live'));
    if (due.length || started.length) commit();
  };
  tick();
  /** Черновик виден только админу; демо-игрок — админ, гость — нет */
  const visible = (t: { status: string }) => t.status !== 'draft' || !!db.session;

  const bundleOf = (tournament: Tournament): TournamentBundle => {
    const stages = stagesOf(tournament.id);
    return {
      tournament, stages,
      stageTeams: stages.flatMap((s) => rosterOf(s.id)),
      swissResults: stages.flatMap((s) => resultsOf(s.id)),
      matches: stages.flatMap((s) => matchesOf(s.id)),
      swissMatches: stages.flatMap((s) => swissOf(s.id)).sort((a, b) => a.round - b.round || a.ord - b.ord),
      questions: db.questions
        .filter((q) => q.tournament_id === tournament.id)
        .sort((a, b) => a.ord - b.ord)
        .map((q) => ({ ...q, options: db.options.filter((o) => o.question_id === q.id).sort((a, b) => a.ord - b.ord) })),
    };
  };

  // ----------------------------------------------------------- участники и очки
  const NO_PICKS: Picks = { swiss: [], playoffs: [], bonus: [] };
  interface Entrant { user_id: string; tier: TenureTier | null; shieldTier: TenureTier | null; paid: boolean; entry: Picks }
  /**
   * Все, кто играет в турнире: демо-игрок со своим прогнозом и игроки витрины. Их прогнозы выводятся из текущих составов,
   * поэтому банк, проценты выбора, живой счёт и расчёт считаются по одним и тем же людям.
   */
  const entrantsOf = (b: TournamentBundle): Entrant[] => {
    const t = b.tournament;
    const shown = t.status === 'draft' ? [] : b.stages.filter((s) => stagePhase(s) !== 'upcoming');
    const out: Entrant[] = RIVALS.filter((p) => !t.is_vip || tierCfg(p.tier)?.vip_access)
      .map((p) => ({ user_id: p.id, tier: p.tier, shieldTier: p.tier, paid: true, entry: { ...rivalPicks(b, shown, strength, p.seed), bonus: [] } }))
      .filter((x) => x.entry.swiss.length + x.entry.playoffs.length > 0);
    const mine = db.entries[t.id];
    if (mine) {
      const tier = myTier()?.tier ?? null;
      out.push({ user_id: ME, tier, shieldTier: mine.locked_tier ?? tier, paid: access(Math.min(Date.now(), firstLock(t.id) ?? Infinity)), entry: mine });
    }
    return out;
  };
  const picksIn = (e: Picks) => e.swiss.length + e.playoffs.length;
  const bonusPoints = (t: Tournament, e: Picks) => {
    const right = e.bonus.map((a) => db.questions.find((q) => q.id === a.question_id && !q.is_void && q.correct_option_id === a.option_id)).filter((q) => !!q);
    const se = seasonOf(t);
    return { correct: right.length, points: round2(right.reduce((n, q) => n + q.points, 0) * se.bonus_multiplier * (t.is_vip ? se.vip_multiplier : 1)) };
  };
  /** Итог каждого участника: ошибки — все слоты турнира минус угаданные, щит снимает одну */
  const errorsOf = (b: TournamentBundle) => {
    const bucket = new Map(b.swissResults.map((r) => [r.stage_id + r.team_id, r.bucket]));
    const winner = new Map(b.matches.map((m) => [m.id, m.winner]));
    const total = b.stages.reduce((n, s) => n + (s.kind === 'swiss' ? s.slots_30 + s.slots_adv + s.slots_03 : 0), b.matches.length);
    return entrantsOf(b).map((x) => {
      const picks = picksIn(x.entry);
      const correct = x.entry.swiss.filter((p) => bucket.get(p.stage_id + p.team_id) === p.bucket).length + x.entry.playoffs.filter((p) => winner.get(p.match_id) === p.team_id).length;
      const is_club = picks > 0 && x.paid;
      const shield = is_club && total > correct && (tierCfg(x.shieldTier)?.shields_per_season ?? 0) > 0;
      return { ...x, picks, correct, total, is_club, shield, effective: total - correct - Number(shield) };
    });
  };
  const settlementOf = (t: Tournament) => {
    const b = bundleOf(t);
    const people = errorsOf(b);
    const club = people.filter((x) => x.is_club);
    const gross = club.length * t.vip_entry_contribution_cents;
    const pool = Math.floor((gross * t.rtp_bps) / 10000);
    const dist = tierDistribution(pool, t.carryover_in_cents, t.tier_pcts, [0, 1, 2, 3, 4].map((k) => club.filter((x) => x.effective === k).length));
    if (!t.carryover_enabled) {                     // перенос выключен: невыплаченное уходит в сезонный фонд
      dist.remainder_cents += dist.carryover_out_cents;
      dist.carryover_out_cents = 0;
    }
    return { b, people, club, gross, pool, dist, fives: club.filter((x) => x.effective === 5) };
  };
  const blockersOf = (t: Tournament): SettlementBlocker[] => {
    const out: SettlementBlocker[] = [];
    const add = (code: string, detail: string | null = null) => out.push({ code, detail });
    const season = db.seasons.find((s) => s.id === t.season_id);
    const stages = stagesOf(t.id);
    const swiss = stages.filter((s) => s.kind === 'swiss').sort((a, b) => a.name.localeCompare(b.name));
    const first = (names: string[]) => [...names].sort()[0] as string | undefined;
    if (!season) add('SEASON_REQUIRED');
    else if (season.status === 'settled') add('SEASON_ALREADY_SETTLED', season.name);
    const open = first(stages.filter((s) => Date.now() < ms(s.lock_at)).map((s) => s.name));
    if (open) add('STAGES_NOT_LOCKED', open);
    if (entrantsOf(bundleOf(t)).length) stages.filter((s) => s.status === 'draft' && Date.now() >= ms(s.lock_at)).forEach((s) => add('STAGE_NOT_OPENED', s.name));
    swiss.filter((s) => rosterOf(s.id).length !== s.team_count || !resultsComplete(s)).forEach((s) => add('SWISS_RESULTS_INCOMPLETE', s.name));
    swiss.forEach((s) => mismatchOf(s) && add('SWISS_RESULTS_MISMATCH', `${s.name}: ${mismatchOf(s)}`));
    const playoffs = first(stages.filter((s) => matchesOf(s.id).some((m) => !m.winner)).map((s) => s.name));
    if (playoffs) add('PLAYOFF_RESULTS_INCOMPLETE', playoffs);
    const question = first(db.questions.filter((q) => q.tournament_id === t.id && !q.is_void && !q.correct_option_id).map((q) => q.prompt));
    if (question) add('BONUS_RESULTS_INCOMPLETE', question);
    return out;
  };

  // ----------------------------------------------------------- сезон
  interface SeasonRow { user_id: string; points: number; tournaments: number; perfect: number; correct: number; total: number; prize: number; first: string; shields: number }
  const emptyRow = (user_id: string): SeasonRow => ({ user_id, points: 0, tournaments: 0, perfect: 0, correct: 0, total: 0, prize: 0, first: '', shields: 0 });
  /** Очки витрины за прошлые турниры сезона. У демо-игрока призовых за них нет: иначе они не сошлись бы с пустым кошельком */
  const showcaseRow = ([username, , points, tournaments, perfect]: (typeof LEADERS)[number]): SeasonRow => {
    const user_id = idOf(username);
    const total = tournaments * 37;
    return {
      ...emptyRow(user_id), points, tournaments, perfect, total, correct: Math.round((total * (52 + points / 13 + perfect * 3)) / 100),
      prize: user_id === ME ? 0 : Math.max(0, Math.round(points * 14 + perfect * 4200 - 2600)) * 10,
    };
  };
  const addScore = (r: SeasonRow, s: DemoScore) => {
    r.points = round2(r.points + s.season_points);
    r.tournaments++;
    r.perfect += Number(s.effective_mistakes === 0);
    r.correct += s.correct_slots;
    r.total += s.total_slots;
    r.prize += s.prize_cents;
    r.shields += Number(s.shield_used);
    r.first ||= s.settled_at;
  };
  const accuracyOf = (r: Pick<SeasonRow, 'correct' | 'total'>) => (r.total ? Math.round((1000 * r.correct) / r.total) / 10 : null);
  /** Все места сезона: равные очки и число верных слотов — общее место */
  const seasonRows = (sid: string | undefined) => {
    const rows = new Map((sid === db.showcase.season ? LEADERS : []).map((x) => [idOf(x[0]), showcaseRow(x)]));
    for (const s of db.scores) {
      if (s.season_id !== sid || !s.is_club) continue;
      const r = rows.get(s.user_id) ?? emptyRow(s.user_id);
      addScore(r, s);
      rows.set(s.user_id, r);
    }
    const list = [...rows.values()];
    const above = (x: SeasonRow, r: SeasonRow) => x.points > r.points || (x.points === r.points && x.correct > r.correct);
    return list
      .map((r) => ({
        ...r, place: 1 + list.filter((x) => above(x, r)).length, tied: list.filter((x) => x.points === r.points && x.correct === r.correct).length,
        prize: r.prize + db.ledger.reduce((n, l) => (l.user_id === r.user_id && l.season_id === sid && l.kind === 'prize_season' ? n + l.amount_cents : n), 0),
      }))
      .sort((a, b) => a.place - b.place || a.first.localeCompare(b.first) || a.user_id.localeCompare(b.user_id));
  };
  /** начислено из фонда сезона; null — сезон ещё не рассчитан */
  const seasonPaid = (sid: string, uid: string) => (db.seasonRuns[sid] ? db.ledger.reduce((n, l) => (l.user_id === uid && l.season_id === sid && l.kind === 'prize_season' ? n + l.amount_cents : n), 0) : null);
  const leaderRow = (r: ReturnType<typeof seasonRows>[number], rank = r.place): LeaderRow => {
    const tier = tierOf(r.user_id);
    return {
      rank, user_id: r.user_id, username: nameOf(r.user_id), avatar_url: null, tier, gold_frame: tierCfg(tier)?.gold_frame ?? false,
      points: r.points, tournaments: r.tournaments, perfect: r.perfect, accuracy_pct: accuracyOf(r), prize_cents: r.prize,
    };
  };
  const shownSeason = (sid: string) => db.seasons.some((s) => s.id === sid && visible(s));

  // ----------------------------------------------------------- Кубок $10 000
  const cupShowcase = (q: DemoQuarter) => q.id === db.showcase.quarter && !q.awards;
  const cupQualifiers = (q: DemoQuarter): QuarterQualifier[] => {
    if (q.awards) return q.awards;
    const found = new Map(cupShowcase(q) ? CUP_CONTENDERS.map(([name, best, n]) => [idOf(name), { best, n }]) : []);
    for (const s of db.scores) {
      if (!s.is_club || s.effective_mistakes > 1 || s.settled_at < q.starts_at || s.settled_at >= q.ends_at) continue;
      if (s.user_id === ME && !access(Math.min(Date.now(), ms(q.ends_at)))) continue;
      const x = found.get(s.user_id);
      found.set(s.user_id, { best: Math.min(x?.best ?? 9, s.effective_mistakes), n: (x?.n ?? 0) + 1 });
    }
    const rows = [...found].map(([user_id, x]) => ({ user_id, username: nameOf(user_id), best_errors: x.best, results: x.n, weight: x.best === 0 ? q.weight_zero : q.weight_one, amount_cents: 0, credited: false }));
    const total = rows.reduce((n, r) => n + r.weight, 0);
    return rows
      .map((r) => ({ ...r, amount_cents: quarterShare(q.prize_cents + q.carryover_in_cents, r.weight, total) }))
      .sort((a, b) => a.best_errors - b.best_errors || a.username.localeCompare(b.username));
  };
  const quarterView = ({ awards, ...q }: DemoQuarter): QuarterDraw => {
    const rows = cupQualifiers({ ...q, awards });
    return {
      ...q, phase: quarterPhase(q.status, q.starts_at, q.ends_at), pool_cents: q.prize_cents + q.carryover_in_cents,
      zero_count: rows.filter((r) => r.best_errors === 0).length, one_count: rows.filter((r) => r.best_errors === 1).length,
      total_weight: rows.reduce((n, r) => n + r.weight, 0),
    };
  };

  // ----------------------------------------------------------- профиль
  const historyOf = (): PickemHistoryRow[] =>
    db.tournaments
      .filter((t) => db.entries[t.id] && t.status !== 'draft')
      .sort((a, b) => ms(b.starts_at) - ms(a.starts_at))
      .map((t) => {
        const e = db.entries[t.id];
        const states = pickStates(bundleOf(t), e, seasonOf(t), stageStarted);
        const mult = t.is_vip ? seasonOf(t).vip_multiplier : 1;
        const s = db.scores.find((x) => x.user_id === ME && x.tournament_id === t.id);
        return {
          entry_id: `demo-${t.id}`, tournament_id: t.id, slug: t.slug, name: t.name, status: t.status, format: t.format, is_vip: t.is_vip,
          starts_at: t.starts_at, ends_at: t.ends_at, updated_at: e.updated_at, settled: !!s,
          raw_points: s?.raw_points ?? null, season_points: s?.season_points ?? null, multiplier: s?.multiplier ?? null, tier_bonus_points: s?.tier_bonus_points ?? 0,
          correct_slots: s?.correct_slots ?? null, total_slots: s?.total_slots ?? null, mistakes: s?.mistakes ?? null, effective_mistakes: s?.effective_mistakes ?? null,
          shield_used: s?.shield_used ?? false, is_club: s?.is_club ?? null, pool: s?.pool ?? null, prize_cents: s?.prize_cents ?? 0,
          stages: stagesOf(t.id).map((st) => {
            const mine = states.filter((p) => p.stage_id === st.id);
            const hits = mine.filter((p) => p.state === 'hit');
            return {
              stage_id: st.id, ord: st.ord, name: st.name, kind: st.kind, status: st.status, phase: stagePhase(st), lock_at: st.lock_at,
              slots: st.kind === 'swiss' ? st.slots_30 + st.slots_adv + st.slots_03 : matchesOf(st.id).length,
              picks: mine.length, decided: hits.length + mine.filter((p) => p.state === 'miss').length, correct: hits.length, points: round2(hits.reduce((n, p) => n + p.value, 0) * mult),
            };
          }),
          bonus: { answered: e.bonus.length, ...bonusPoints(t, e) },
        };
      });

  const stagePicksOf = (stageId: string): StagePickDetail => {
    const st = stageById(stageId);
    const t = tourById(st.tournament_id);
    const e = db.entries[t.id] ?? NO_PICKS;
    const states = pickStates(bundleOf(t), e, seasonOf(t), stageStarted).filter((p) => p.stage_id === stageId);
    const verdict = (p?: { state: string }) => (p?.state === 'hit' ? true : p?.state === 'miss' ? false : null);
    const team = (id: string) => {
      const x = db.teams.find((y) => y.id === id);
      return { team_id: id, team: x?.name ?? '?', tag: x?.tag ?? '?', color: x?.color ?? '#888888' };
    };
    const order = { '3-0': 1, advance: 2, '0-3': 3 } as const;
    return {
      stage: { id: st.id, name: st.name, kind: st.kind, status: st.status, lock_at: st.lock_at },
      swiss: e.swiss
        .filter((p) => p.stage_id === stageId)
        .map((p) => ({
          ...team(p.team_id), bucket: p.bucket, actual: resultsOf(stageId).find((r) => r.team_id === p.team_id)?.bucket ?? null,
          correct: verdict(states.find((x) => x.team_id === p.team_id)),
        }))
        .sort((a, b) => order[a.bucket] - order[b.bucket] || a.team.localeCompare(b.team)),
      playoffs: matchesOf(stageId).flatMap((m) => {
        const p = e.playoffs.find((x) => x.match_id === m.id);
        if (!p) return [];
        return [{ match_id: m.id, round: m.round, slot: m.slot, ...team(p.team_id), winner_id: m.winner, winner: m.winner ? teamName(m.winner) : null, score_a: m.score_a, score_b: m.score_b, correct: verdict(states.find((x) => x.match_id === m.id)) }];
      }),
    };
  };

  const accountsOf = (): PayoutAccount[] => db.payoutAccounts.map(({ id, method, details_masked, created_at }) => ({ id, method, details_masked, created_at }));
  const accountOf = (): AccountSummary => {
    const c = db.club;
    const season = currentSeason();
    const rows = seasonRows(season?.id);
    const me = rows.find((r) => r.user_id === ME);
    const career = showcaseRow(LEADERS.find(([u]) => idOf(u) === ME)!);
    db.scores.filter((s) => s.user_id === ME).forEach((s) => addScore(career, s));
    const level = myLevel();
    const plan = (level !== 'free' && db.plans.find((p) => p.code === c.planCode)) || db.plans.filter((p) => p.is_active).sort((a, b) => a.sort - b.sort)[0];
    return {
      user_id: ME, username: db.username, avatar_url: null, created_at: db.createdAt, is_banned: false, level,
      membership: { status: c.status === 'active' && !access() ? 'expired' : c.status, streak_months: c.streak, period_end: c.periodEnd, canceled_at: c.canceledAt, auto_renew: c.autoRenew },
      club_active: access(), tier: myTier()?.tier ?? null,
      plan: plan ? { title: plan.title, code: plan.code, price_cents: plan.price_cents, currency: plan.currency, period_months: plan.period_months } : null,
      wallet: wallet(),
      season: season ? {
        id: season.id, name: season.name, rank: me?.place ?? null, tied: me?.tied ?? null, points: me?.points ?? null, accuracy_pct: me ? accuracyOf(me) : null,
        tournaments: me?.tournaments ?? null, perfect: me?.perfect ?? null, prize_cents: me?.prize ?? null, players: rows.length,
      } : null,
      career: { tournaments: career.tournaments, accuracy_pct: accuracyOf(career), perfect: career.perfect, shields_used: career.shields, prize_cents: career.prize },
      verification: { steam_id: db.steamId, steam_verified: false, payout_accounts: db.payoutAccounts.length, flags: 0, status: db.steamId && db.payoutAccounts.length ? 'pending' : 'incomplete' },
      payout_accounts: accountsOf(),
    };
  };
  const financeOf = (): FinanceHistory => {
    const mine = db.ledger.filter((x) => x.user_id === ME);
    const totals: Record<string, number> = {};
    for (const x of mine) totals[x.kind] = (totals[x.kind] ?? 0) + x.amount_cents;
    return {
      withdrawals: [], totals,
      ledger: mine.reverse().slice(0, 200).map(({ user_id: _uid, tournament_id, season_id, ...x }) => ({
        ...x, tournament: db.tournaments.find((t) => t.id === tournament_id)?.name ?? null, season: db.seasons.find((s) => s.id === season_id)?.name ?? null, withdrawal_id: null,
      })),
    };
  };

  // ----------------------------------------------------------- правки админа (зеркало триггеров миграции 0025)
  /**
   * Запреты и подтверждения «уже есть прогнозы» смотрят на сохранённый прогноз демо-игрока:
   * прогнозы витрины выводятся из составов и сами подстраиваются под замену.
   */
  const bracketPicks = (s: Stage) => {
    const ids = new Set(matchesOf(s.id).map((m) => m.id));
    return (db.entries[s.tournament_id]?.playoffs ?? []).filter((p) => ids.has(p.match_id));
  };
  const swissPicks = (s: Stage) => (db.entries[s.tournament_id]?.swiss ?? []).filter((p) => p.stage_id === s.id);
  const hasPicks = (s: Stage) => swissPicks(s).length + bracketPicks(s).length > 0;
  const hasResults = (s: Stage) => resultsOf(s.id).length > 0 || [...swissOf(s.id), ...matchesOf(s.id)].some((m) => m.winner);
  /** Результаты рассчитанного турнира заблокированы */
  const unsettled = (tid: string) => {
    if (db.tournaments.find((t) => t.id === tid)?.settled_at) fail('TOURNAMENT_SETTLED');
  };
  const openForResults = (s: Stage) => {
    if (stagePhase(s) === 'open') fail('STAGE_STILL_OPEN');
  };

  const updateStage = (s: Stage, patch: Partial<Stage>) => {
    const was = { ...s };
    const now = Date.now();
    Object.assign(s, patch);
    const changed = (...keys: (keyof Stage)[]) => keys.some((k) => s[k] !== was[k]);
    const slots = changed('slots_30', 'slots_adv', 'slots_03', 'team_count');
    if (slots || ms(s.lock_at) !== ms(was.lock_at) || (changed('status') && s.status !== 'settled')) unsettled(s.tournament_id);
    if (slots && hasPicks(s)) fail('STAGE_HAS_PICKS');
    if (s.status === 'open' && changed('status') && !stageReady(s)) fail('STAGE_NOT_READY');
    const accepts = (x: Stage) => x.status === 'open' && ms(x.lock_at) > now;
    if (accepts(s) && !accepts(was) && hasResults(s)) fail('STAGE_HAS_RESULTS');
    // закрыли раньше срока → дедлайн наступил сейчас: от него считается право на приз
    if (changed('status') && (s.status === 'locked' || s.status === 'settled') && ms(s.lock_at) > now) s.lock_at = iso(now);
    check(within(s.team_count, 4, 32), 'stages_team_count_check');
    check(within(s.slots_30, 0, 16) && within(s.slots_adv, 0, 32) && within(s.slots_03, 0, 16), 'stages_slots_check');
    check(s.slots_30 + s.slots_adv + s.slots_03 <= s.team_count, 'stages_slots_fit');
  };

  /** Смена пары сбрасывает счёт и победителя, победитель проходит дальше по сетке */
  const updateMatch = (m: PlayoffMatch, patch: Partial<PlayoffMatch>) => {
    const s = stageById(m.stage_id);
    unsettled(s.tournament_id);
    const was = { ...m };
    Object.assign(m, patch);
    if (was.team_a && was.team_b && m.team_a === was.team_b && m.team_b === was.team_a) {
      // поменялись сторонами: матч тот же, счёт переворачивается
      if (m.score_a === was.score_a && m.score_b === was.score_b) [m.score_a, m.score_b] = [was.score_b, was.score_a];
    } else if ((was.team_a && m.team_a !== was.team_a) || (was.team_b && m.team_b !== was.team_b)) {
      if (m.winner === was.winner) m.winner = null;
      if (m.score_a === was.score_a && m.score_b === was.score_b) m.score_a = m.score_b = null;
    }
    if (m.winner !== m.team_a && m.winner !== m.team_b) m.winner = null;
    check(!m.team_a || m.team_a !== m.team_b, 'playoff_matches_check1');
    check([m.score_a, m.score_b].every((x) => x == null || within(x, 0, 99)), 'playoff_matches_score_check');
    if (m.winner === was.winner) return;
    if (m.winner) openForResults(s);
    const all = matchesOf(s.id);
    // сменился победитель полуфинала → сменился и состав матча за 3-е место
    if (was.winner && m.round === Math.max(...all.map((x) => x.round)) - 1) Object.assign(tourById(s.tournament_id), { third_score_a: null, third_score_b: null });
    const next = all.find((x) => x.round === m.round + 1 && x.slot === Math.ceil(m.slot / 2));
    if (next) updateMatch(next, m.slot % 2 ? { team_a: m.winner } : { team_b: m.winner });
  };

  const setRoster = (s: Stage, ids: string[]) => {
    unsettled(s.tournament_id);
    if (ids.some((id) => !db.teams.some((t) => t.id === id))) fail('TEAM_NOT_FOUND');
    const gone = rosterOf(s.id).map((x) => x.team_id).filter((id) => !ids.includes(id));
    if (swissPicks(s).some((p) => gone.includes(p.team_id))) fail('TEAM_HAS_PICKS');
    if (swissOf(s.id).some((m) => gone.includes(m.team_a) || gone.includes(m.team_b))) fail('TEAM_HAS_MATCHES');
    db.stageTeams = [...db.stageTeams.filter((x) => x.stage_id !== s.id), ...ids.map((team_id, i) => ({ stage_id: s.id, team_id, seed: i + 1 }))];
    db.swissResults = db.swissResults.filter((r) => r.stage_id !== s.id || !gone.includes(r.team_id));
  };

  const setResults = (s: Stage, rows: { team_id: string; bucket: ResultBucket }[]) => {
    const roster = rosterOf(s.id);
    const count = (b: ResultBucket) => rows.filter((r) => r.bucket === b).length;
    const slots: Record<ResultBucket, number> = { '3-0': s.slots_30, advance: s.slots_adv, '0-3': s.slots_03, eliminated: s.team_count - s.slots_30 - s.slots_adv - s.slots_03 };
    if (new Set(rows.map((r) => r.team_id)).size !== rows.length) fail('DUPLICATE_TEAM');
    if (rows.some((r) => !Object.hasOwn(slots, r.bucket))) fail('INVALID_BUCKET');
    if (rows.some((r) => !roster.some((x) => x.team_id === r.team_id))) fail('TEAM_NOT_IN_STAGE');
    if ((Object.keys(slots) as ResultBucket[]).some((b) => count(b) > slots[b])) fail('BUCKET_OVERFLOW');
    unsettled(s.tournament_id);
    if (rows.length) openForResults(s);
    db.swissResults = [...db.swissResults.filter((r) => r.stage_id !== s.id), ...rows.map(({ team_id, bucket }) => ({ stage_id: s.id, team_id, bucket }))];
  };

  /** Пары первого раунда. Команду заменили → её прогнозы переходят новой; пары перемешали → невозможные выборы снимаются */
  const setPairs = (s: Stage, pairs: { slot: number; team_a: string | null; team_b: string | null }[], confirm: boolean): ConfirmResult => {
    if (!Array.isArray(pairs)) fail('BAD_PAYLOAD');
    const first = matchesOf(s.id).filter((m) => m.round === 1);
    const was = first.flatMap((m) => [m.team_a, m.team_b]);
    const want = first.flatMap((m) => {
      const p = pairs.find((x) => x.slot === m.slot) ?? m;
      return [p.team_a, p.team_b];
    });
    const teams = want.filter((x) => !!x);
    if (new Set(teams).size !== teams.length) fail('DUPLICATE_TEAM');
    if (want.every((x, i) => x === was[i])) return { ok: true, entries: 0, cleared: 0 };
    if (teams.length < want.length && stagePhase(s) === 'open') fail('STAGE_NOT_READY');
    const entries = Number(bracketPicks(s).length > 0);
    if (entries && !confirm) return { ok: false, needs_confirm: true, entries };
    first.forEach((m, i) => updateMatch(m, { team_a: want[2 * i], team_b: want[2 * i + 1] }));

    let moved = 0;
    for (const p of bracketPicks(s)) {
      const i = was.indexOf(p.team_id);
      const next = want[i];
      if (i < 0 || !next || want.includes(p.team_id) || was.includes(next)) continue;
      p.team_id = next;
      moved++;
    }
    const before = bracketPicks(s).length;
    const kept = new Map<string, string>();
    for (const m of matchesOf(s.id)) {
      const p = bracketPicks(s).find((x) => x.match_id === m.id);
      // после дедлайна снимается только невозможное: застрахованный выбор мог законно разойтись со следующим раундом
      const from = m.round === 1 ? [m.team_a, m.team_b]
        : stagePhase(s) === 'open' ? [2 * m.slot - 1, 2 * m.slot].map((slot) => kept.get(`${m.round - 1}:${slot}`))
        : first.filter((x) => (x.slot - 1) >> (m.round - 1) === m.slot - 1).flatMap((x) => [x.team_a, x.team_b]);
      if (p && from.includes(p.team_id)) kept.set(`${m.round}:${m.slot}`, p.team_id);
      else if (p) db.entries[s.tournament_id].playoffs = db.entries[s.tournament_id].playoffs.filter((x) => x !== p);
    }
    return { ok: true, entries, moved, cleared: before - kept.size };
  };

  const checkSwissMatch = (m: SwissMatch, was?: SwissMatch) => {
    const s = stageById(m.stage_id);
    unsettled(s.tournament_id);
    check(m.team_a !== m.team_b, 'swiss_matches_check');
    check(within(m.round, 1, 9) && [m.score_a, m.score_b].every((x) => x == null || within(x, 0, 99)), 'swiss_matches_round_check');
    check(!m.winner || m.winner === m.team_a || m.winner === m.team_b, 'swiss_matches_winner_check');
    if (!was || m.team_a !== was.team_a || m.team_b !== was.team_b || m.round !== was.round) {
      const roster = rosterOf(s.id).map((x) => x.team_id);
      if (!roster.includes(m.team_a) || !roster.includes(m.team_b)) fail('TEAM_NOT_IN_STAGE');
      const plays = (x: SwissMatch, id: string) => x.team_a === id || x.team_b === id;
      const clash = swissOf(s.id).some((x) => x.id !== m.id && (s.variant === 'swiss'
        ? x.round === m.round && (plays(x, m.team_a) || plays(x, m.team_b))
        : x.pool === m.pool && plays(x, m.team_a) && plays(x, m.team_b) && !x.winner && !m.winner));
      if (clash) fail('TEAM_ALREADY_IN_ROUND');
    }
    // Bo1 записывают и картами (1:0), и раундами (13:7), поэтому предел только у Bo3 и Bo5
    if (m.best_of > 1 && Math.max(m.score_a ?? 0, m.score_b ?? 0) > (m.best_of + 1) / 2) fail('BAD_SCORE');
    if (m.winner && m.winner !== was?.winner) openForResults(s);
  };

  /** Правка строки таблицы: id не меняется, пропущенные поля остаются */
  const merge = <T extends { id: string }>(row: T, patch: Partial<T>): T => Object.assign(row, patch, { id: row.id });
  const changedKeys = <T extends object>(a: T, b: T, keys: (keyof T)[]) => keys.some((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
  /** Правила фиксируются, когда закрылся первый этап: люди уже сделали прогноз на этих условиях */
  const anyStarted = (tid: string) => stagesOf(tid).some(stageStarted);

  // ----------------------------------------------------------- прогнозы и страховка
  const saveEntry = (tid: string, patch: Partial<Picks>) => {
    db.entries[tid] = { ...(db.entries[tid] ?? NO_PICKS), ...patch, updated_at: iso(Date.now()), locked_tier: myTier()?.tier ?? null };
  };
  const needRunning = (tid: string): Tournament => {
    const t = db.tournaments.find((x) => x.id === tid);
    return t && (t.status === 'upcoming' || t.status === 'live') && !t.settled_at ? t : fail('TOURNAMENT_CLOSED');
  };
  const needVip = (t: Tournament) => {
    if (t.is_vip && !myTier()?.vip_access) fail('VIP_ONLY');
  };
  /** Сетка согласована: дальше проходит только тот, кто выбран победителем в предыдущем раунде */
  const checkBracket = (sid: string, picks: PlayoffPick[]) => {
    const byMatch = new Map(picks.map((p) => [p.match_id, p.team_id]));
    if (byMatch.size !== picks.length || picks.length > 15) fail('DUPLICATE_MATCH');
    const matches = matchesOf(sid);
    const chosen = new Map<string, string>();
    let known = 0;
    for (const m of matches) {
      if (!byMatch.has(m.id)) continue;
      known++;
      const pick = byMatch.get(m.id);
      if (!pick) fail('INVALID_PICK');
      if (m.round === 1 && (!m.team_a || !m.team_b)) fail('PLAYOFF_TEAMS_NOT_SET');
      const pair = m.round === 1 ? [m.team_a, m.team_b] : [2 * m.slot - 1, 2 * m.slot].map((slot) => chosen.get(`${m.round - 1}:${slot}`));
      if (!pair.includes(pick)) fail('INVALID_PICK');
      chosen.set(`${m.round}:${m.slot}`, pick);
    }
    if (known !== picks.length) fail('MATCH_NOT_IN_STAGE');
  };
  const insuranceGuard = (stageId: string) => {
    needSession();
    if (myLevel() !== 'pro') fail('PRO_REQUIRED');
    const stage = stageById(stageId);
    const t = tourById(stage.tournament_id);
    if (stage.kind === 'swiss' && stage.variant === 'groups') fail('INSURANCE_NOT_FOR_GROUPS');
    const phase = stagePhase(stage);
    if (phase === 'open') fail('INSURANCE_STAGE_OPEN');
    if (phase !== 'locked') fail('INSURANCE_TOO_LATE');
    const entry = db.entries[t.id] ?? fail('INSURANCE_NO_PICKS');
    const limit = db.settings.pro_insurance_per_season ?? 1;
    const used = db.insurance.filter((x) => x.season_id === t.season_id).length;
    if (used >= limit) fail('INSURANCE_LIMIT');
    const log = (detail: Record<string, string>) => {
      db.insurance.push({ id: uuid(), season_id: t.season_id, tournament_id: t.id, tournament: t.name, stage: stage.name, kind: stage.kind, detail, used_at: iso(Date.now()) });
      return { used: used + 1, limit };
    };
    return { stage, entry, log };
  };
  /** Страховка действует до начала матча: время не указано — закрыта, пока админ его не внесёт */
  const insuranceTime = (times: (string | null | undefined)[]) => {
    const set = times.filter((x) => !!x).map(ms);
    if (!set.length) fail('INSURANCE_NO_TIME');
    if (Math.min(...set) <= Date.now()) fail('INSURANCE_MATCH_STARTED');
    if (set.length < times.length) fail('INSURANCE_NO_TIME');
  };

  // ----------------------------------------------------------- поддержка
  type DemoTicket = DemoDB['tickets'][number];
  const clip = (s: string, n: number) => s.trim().slice(0, n);
  const message = (is_staff: boolean, body: string) => ({ id: uuid(), is_staff, body, created_at: iso(Date.now()) });
  const openTicket = (o: Pick<DemoTicket, 'subject' | 'source'> & Partial<DemoTicket>, body: string) => {
    const level = o.user_id ? myLevel() : 'free';
    const now = iso(Date.now());
    const t: DemoTicket = { id: uuid(), status: 'open', priority: level === 'pro', plan: level, created_at: now, updated_at: now, user_id: null, username: null, messages: [message(false, body)], ...o };
    db.tickets.unshift(t);
    return { id: t.id, priority: t.priority };
  };
  const ticketLimit = (mine: DemoTicket[], open: number, day: number, sameDay = mine) => {
    if (mine.filter((t) => t.status !== 'closed').length >= open || sameDay.filter((t) => ms(t.created_at) > Date.now() - DAY).length >= day) fail('SUPPORT_LIMIT');
  };
  /** тариф мог смениться после начала диалога */
  const touchTicket = (t: DemoTicket) => {
    if (t.user_id === ME) { t.plan = myLevel(); t.priority ||= t.plan === 'pro'; }
    t.status = 'open';
    t.updated_at = iso(Date.now());
  };
  const ticketView = ({ guest_token: _token, ...t }: DemoTicket, all = false, full = true): SupportTicket => ({ ...t, messages: full ? t.messages : t.messages.slice(-1), messages_count: t.messages.length, username: t.user_id ? nameOf(t.user_id) : (t.email ?? null), guest: !t.user_id, email: all ? t.email : null });
  const closeTicket = (t: DemoTicket | undefined) => {
    if (!t) fail('SUPPORT_NOT_FOUND');
    t.status = 'closed';
    t.updated_at = iso(Date.now());
  };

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
      tx(() => (db.session = { userId: ME, email }));
      listeners.forEach((l) => l(db.session));
    },
    async signOut() {
      tx(() => (db.session = null));
      listeners.forEach((l) => l(null));
    },
    // журнала входов и второго фактора без сервера нет
    async mySignIns() {
      return delay([]);
    },
    async mfaFactors() {
      return delay([]);
    },
    mfaEnroll: serverOnly,
    mfaVerify: serverOnly,
    mfaRemove: serverOnly,

    async listTournaments() {
      tick();
      return delay(db.tournaments.filter(visible).sort((a, b) => ms(b.starts_at) - ms(a.starts_at)));
    },
    async listBriefs(ids) {
      tick();
      const brief = (id: string): TournamentBrief => {
        const stages = db.tournaments.some((t) => t.id === id && visible(t)) ? stagesOf(id) : [];
        return { stages, stageTeams: stages.flatMap((s) => rosterOf(s.id)), matches: stages.flatMap((s) => matchesOf(s.id).filter((m) => m.round === 1)) };
      };
      return delay(Object.fromEntries(ids.map((id) => [id, brief(id)])));
    },
    async getBundle(slug) {
      tick();
      const t = db.tournaments.find((x) => x.slug === slug && visible(x));
      return delay(t ? bundleOf(t) : null);
    },
    async listTeams() {
      return delay([...db.teams].sort((a, b) => a.name.localeCompare(b.name)));
    },
    async getPool(tid) {
      const t = tourById(tid);
      if (!visible(t)) fail('TOURNAMENT_NOT_FOUND');
      const run = t.settled_at ? db.runs[tid] : undefined;
      const people = entrantsOf(bundleOf(t));
      const vip = run?.vip_entrants ?? people.filter((x) => x.paid && picksIn(x.entry) > 0).length;
      const gross = run?.gross_cents ?? vip * t.vip_entry_contribution_cents;
      const carry = run?.carryover_in_cents ?? t.carryover_in_cents;
      const pool = run ? run.pool_cents - carry : Math.floor((gross * t.rtp_bps) / 10000);
      const dist = run?.distribution ?? tierDistribution(pool, carry, t.tier_pcts);
      const winners = (tier: string) => db.scores.filter((s) => s.tournament_id === tid && s.pool === tier).length;
      const first = firstLock(tid);
      const now = Date.now();
      return delay({
        tier_pool_cents: pool, jackpot_cents: dist.tiers[0].total_cents, tiers: dist.tiers, tier_pcts: t.tier_pcts, five_error_bonus_points: t.five_error_bonus_points,
        vip_entrants: vip, entry_contribution_cents: t.vip_entry_contribution_cents, gross_cents: gross, rtp_bps: t.rtp_bps,
        carryover_cents: carry, carryover_enabled: t.carryover_enabled, carryover_out_cents: t.carryover_out_cents,
        base_cents: carry, contributions_cents: pool, total_cents: pool + carry, grand_cents: dist.tiers[0].total_cents, master_cents: dist.tiers[1].total_cents,
        season_share_cents: dist.remainder_cents, grand_pct: t.tier_pcts[0], master_pct: t.tier_pcts[1],
        entries: people.length, settled: !!t.settled_at, grand_winners: winners('tier0'), master_winners: winners('tier1'),
        first_lock_at: first == null ? null : iso(first), prize_eligible: db.session ? access(Math.min(now, first ?? now)) : null, now: iso(now),
      });
    },
    async listSeasons() {
      return delay(db.seasons.filter(visible).sort((a, b) => ms(b.starts_at) - ms(a.starts_at)));
    },
    async leaderboard(seasonId, limit = 100) {
      return delay(shownSeason(seasonId) ? seasonRows(seasonId).slice(0, Math.min(Math.max(limit, 1), 500)).map((r) => ({ ...leaderRow(r), paid_cents: seasonPaid(seasonId, r.user_id) })) : []);
    },
    async seasonPlace(seasonId) {
      if (!db.session || !shownSeason(seasonId)) return delay(null);
      const rows = seasonRows(seasonId);
      const me = rows.find((r) => r.user_id === ME);
      return delay({
        players: rows.length, rank: me?.place ?? null, tied: me?.tied ?? null, points: me?.points ?? null, accuracy_pct: me ? accuracyOf(me) : null,
        tournaments: me?.tournaments ?? null, perfect: me?.perfect ?? null, paid_cents: seasonPaid(seasonId, ME),
      });
    },
    async liveScore(tid, leagueId) {
      const t = tourById(tid);
      if (!visible(t)) fail('TOURNAMENT_NOT_FOUND');
      const league = leagueId ? (db.leagues.find((l) => l.id === leagueId) ?? fail('LEAGUE_NOT_FOUND')) : null;
      if (league?.is_private && !(db.session && league.members.includes(ME))) fail('LEAGUE_NOT_FOUND');
      const b = bundleOf(t);
      if (!t.settled_at && !b.stages.some(stageStarted)) return delay({ phase: 'before' as const, players: 0, rows: [], me: null });
      const se = seasonOf(t);
      const all = entrantsOf(b).flatMap((x) => {
        const score = !league || league.members.includes(x.user_id) ? liveScore(b, x.entry, se, stageStarted) : null;
        return score ? [{ ...x, score }] : [];
      });
      const rows = all.map(({ user_id, entry, score: { max_points, ...score } }) => ({
        ...score, max_points, user_id, username: nameOf(user_id), avatar_url: null, coin: coinOf(b, entry, se, stageStarted).level,
        rank: 1 + all.filter((x) => x.score.points > score.points || (x.score.points === score.points && x.score.correct > score.correct)).length,
      }));
      rows.sort((x, y) => x.rank - y.rank || y.alive - x.alive || x.username.localeCompare(y.username));
      const mine = db.session ? rows.find((r) => r.user_id === ME) : undefined;
      return delay({
        phase: t.settled_at ? ('final' as const) : ('live' as const), players: rows.length,
        rows: rows.slice(0, 50).map(({ max_points: _max, ...r }): LiveRow => r),
        me: mine ? { rank: mine.rank, points: mine.points, max_points: mine.max_points, correct: mine.correct, alive: mine.alive, missed: mine.missed } : null,
      });
    },
    async getCoin(tid) {
      const t = tourById(tid);
      if (!visible(t)) fail('TOURNAMENT_NOT_FOUND');
      return delay(coinOf(bundleOf(t), (db.session && db.entries[tid]) || NO_PICKS, seasonOf(t), stageStarted));
    },
    async myCoins() {
      const played = db.session ? db.tournaments.filter((t) => db.entries[t.id] && t.status !== 'draft') : [];
      return delay(played.sort((a, b) => ms(b.starts_at) - ms(a.starts_at)).map((t) => coinOf(bundleOf(t), db.entries[t.id], seasonOf(t), stageStarted)).filter((x) => x.level));
    },
    async listPlans() {
      return delay([...db.plans].sort((a, b) => a.sort - b.sort));
    },
    async listTiers() {
      return delay([...db.tiers].sort((a, b) => a.min_months - b.min_months));
    },
    async getClubSettings() {
      return delay(db.settings);
    },
    async getQuarterDraw() {
      const by = (status: DemoQuarter['status']) => db.quarters.filter((q) => q.status === status);
      const cur = by('scheduled').sort((a, b) => ms(a.starts_at) - ms(b.starts_at))[0] as DemoQuarter | undefined;
      const last = by('settled').sort((a, b) => ms(b.ends_at) - ms(a.ends_at))[0] as DemoQuarter | undefined;
      const d = cur ?? last;
      if (!d) return delay({ draw: null, me: null, last: null });
      const vip = access(Math.min(Date.now(), ms(d.ends_at)));
      const own = db.scores.filter((s) => s.user_id === ME && s.is_club && s.settled_at >= d.starts_at && s.settled_at < d.ends_at).map((s) => s.effective_mistakes);
      if (cupShowcase(d) && vip) own.push(2);         // показательный результат: до Кубка не хватает одной ошибки
      const claim = cupQualifiers(d).find((r) => r.user_id === ME);
      return delay({
        draw: quarterView(d),
        me: db.session ? {
          is_vip: vip, covered: access(ms(d.ends_at)), paid_until: db.club.periodEnd, best_errors: own.length ? Math.min(...own) : null, results: own.length,
          qualified: !!claim, est_share_cents: claim?.amount_cents ?? 0, award_cents: (last ?? d).awards?.find((a) => a.user_id === ME)?.amount_cents ?? null,
        } : null,
        last: last && last !== d ? { id: last.id, title: last.title, winners: last.winners, paid_cents: last.paid_cents, rolled_cents: last.rolled_cents, settled_at: last.settled_at! } : null,
      });
    },

    // ----------------------------------------------------------- игрок
    async getClub() {
      if (!db.session) return delay(null);
      const c = db.club;
      const now = Date.now();
      const end = ms(c.periodEnd);
      const over = running() && end + grace() <= now;
      const status = over ? 'expired' : c.status;
      const cfg = myTier();
      const season = currentSeason();
      return delay({
        user_id: ME, username: db.username, is_admin: true, second_factor: null, is_banned: false, club_active: access(), status, level: myLevel(),
        streak_months: over ? 0 : c.streak, streak_started_at: over ? null : c.startedAt, period_end: c.periodEnd, canceled_at: c.canceledAt, pro_until: c.proUntil,
        grace_until: status === 'active' && end <= now ? iso(end + grace()) : null, auto_renew: c.autoRenew && !over,
        tier: cfg?.tier ?? null, season_bonus_pct: cfg?.season_bonus_pct ?? 0, shields_total: cfg?.shields_per_season ?? 0,
        shields_used: season?.status === 'active' ? db.scores.filter((s) => s.user_id === ME && s.season_id === season.id && s.shield_used).length : 0,
        vip_access: cfg?.vip_access ?? false, priority_payout: cfg?.priority_payout ?? false, gold_frame: cfg?.gold_frame ?? false,
        wallet: wallet(), steam_id: db.steamId, steam_verified: false,
      });
    },
    async setUsername(value) {
      const name = value.trim();
      tx(() => {
        needSession();
        if (name === db.username) return;
        if (!/^[A-Za-z0-9_.-]{3,24}$/.test(name)) fail('USERNAME_INVALID');
        const low = name.toLowerCase();
        // нельзя выдать себя за сайт или занять имя вида player_…, которое база даёт новичкам
        if (/ezpick|admin|moderator|support|official/.test(low.replace(/[^a-z0-9]/g, '')) || low.startsWith('player_')) fail('USERNAME_RESERVED');
        const next = ms(db.usernameAt) + 30 * DAY;
        if (db.usernameAt && next > Date.now()) fail('USERNAME_TOO_SOON', iso(next).slice(0, 10));
        if (RIVALS.some((p) => p.username.toLowerCase() === low)) fail('USERNAME_TAKEN');
        db.username = name;
        db.usernameAt = iso(Date.now());
      });
      return delay(name);
    },
    async getMyEntry(tid) {
      const e = db.session ? db.entries[tid] : undefined;
      const s = e && db.scores.find((x) => x.user_id === ME && x.tournament_id === tid);
      const score = (x: DemoScore): EntryScore => {
        const { user_id: _uid, tournament_id: _tid, season_id: _sid, settled_at: _at, ...rest } = x;
        return rest;
      };
      return delay({ entry_id: e ? `demo-${tid}` : null, swiss: e?.swiss ?? [], playoffs: e?.playoffs ?? [], bonus: e?.bonus ?? [], score: s ? score(s) : null });
    },
    async submitStage(stageId, picks) {
      tx(() => {
        needSession();
        const found = db.stages.find((s) => s.id === stageId);
        if (found && stagePhase(found) === 'upcoming') fail('STAGE_NOT_READY');
        if (!Array.isArray(picks) || picks.length > 32) fail('BAD_PAYLOAD');
        const stage = found ?? fail('STAGE_NOT_FOUND');
        const t = needRunning(stage.tournament_id);
        if (stageClosed(stage)) fail('STAGE_LOCKED');
        needVip(t);
        const e = db.entries[stage.tournament_id] ?? NO_PICKS;
        if (stage.kind === 'swiss') {
          const own = picks as Omit<SwissPick, 'stage_id'>[];
          const slots: Record<string, number> = { '3-0': stage.slots_30, advance: stage.slots_adv, '0-3': stage.slots_03 };
          if (own.some((p) => !Object.hasOwn(slots, p.bucket))) fail('INVALID_BUCKET');
          if (new Set(own.map((p) => p.team_id)).size !== own.length) fail('DUPLICATE_TEAM');
          if (Object.keys(slots).some((b) => own.filter((p) => p.bucket === b).length > slots[b])) fail('BUCKET_OVERFLOW');
          const roster = rosterOf(stageId);
          if (own.some((p) => !roster.some((x) => x.team_id === p.team_id))) fail('TEAM_NOT_IN_STAGE');
          saveEntry(stage.tournament_id, { swiss: [...e.swiss.filter((p) => p.stage_id !== stageId), ...own.map(({ team_id, bucket }) => ({ stage_id: stageId, team_id, bucket }))] });
        } else {
          const own = (picks as PlayoffPick[]).map(({ match_id, team_id }) => ({ match_id, team_id }));
          checkBracket(stageId, own);
          const ids = new Set(matchesOf(stageId).map((m) => m.id));
          saveEntry(stage.tournament_id, { playoffs: [...e.playoffs.filter((p) => !ids.has(p.match_id)), ...own] });
        }
      });
      await delay(null, 250);
    },
    async submitBonus(tid, answers) {
      tx(() => {
        needSession();
        if (!Array.isArray(answers) || answers.length > 10) fail('BAD_PAYLOAD');
        needVip(needRunning(tid));
        if (new Set(answers.map((a) => a.question_id)).size !== answers.length) fail('DUPLICATE_QUESTION');
        for (const a of answers) {
          const q = db.questions.find((x) => x.id === a.question_id && x.tournament_id === tid && !x.is_void) ?? fail('QUESTION_NOT_FOUND');
          if (Date.now() >= ms(q.lock_at)) fail('QUESTION_LOCKED');
          if (!db.options.some((o) => o.id === a.option_id && o.question_id === q.id)) fail('OPTION_NOT_IN_QUESTION');
        }
        const kept = (db.entries[tid]?.bonus ?? []).filter((b) => !answers.some((a) => a.question_id === b.question_id));
        saveEntry(tid, { bonus: [...kept, ...answers.map(({ question_id, option_id }) => ({ question_id, option_id }))] });
      });
      await delay(null, 250);
    },
    async listPaymentMethods() {
      return delay(db.paymentMethods.map((m) => ({ ...m, provider: null, checkout_url: null })).sort((a, b) => a.sort - b.sort));
    },
    async getPaymentIntent(id) {
      return delay((db.session && db.payments.find((p) => p.id === id)) || null);
    },
    async startCheckout(planCode, methodCode) {
      // демо-«оплата»: сразу продлевает подписку по правилам сервера, денег не берёт
      tx(() => {
        needSession();
        const plan = planOf(planCode);
        if (!plan.is_active) fail('PLAN_NOT_FOUND');
        const method = db.paymentMethods.find((m) => m.code === methodCode);
        if (!method?.is_enabled || !method.provider || !method.checkout_url) fail('PAYMENT_METHOD_UNAVAILABLE');
        db.payments.unshift({
          id: uuid(), user_id: ME, method_code: method.code, amount_cents: plan.price_cents, currency: plan.currency, status: 'paid', provider: method.provider,
          provider_ref: null, failure: null, created_at: iso(Date.now()), plan_code: plan.code, plan_title: plan.title, username: db.username,
        });
        db.payments.splice(50);
        payPeriod(plan);
        db.club.autoRenew = plan.auto_renew !== false && !!method.recurring;
      });
      return delay(null);
    },
    async cancelSubscription() {
      tx(() => {
        needSession();
        if (db.club.status !== 'active' || ms(db.club.periodEnd) + grace() <= Date.now()) fail('NO_ACTIVE_SUBSCRIPTION');
        Object.assign(db.club, { status: 'canceled', streak: 0, startedAt: null, canceledAt: iso(Date.now()), autoRenew: false });
      });
    },
    async linkSteam(steamId) {
      const id = steamId.trim();
      if (id && !/^7656119\d{10}$/.test(id)) return { ok: false, error: 'INVALID_STEAM_ID' };
      tx(() => {
        needSession();
        db.steamId = id || null;
      });
      return { ok: true };
    },
    async listPayoutAccounts() {
      return delay(db.session ? accountsOf() : []);
    },
    async addPayoutAccount(method, details) {
      needSession();
      const raw = details.replace(/\s/g, '');
      const d = method === 'skrill_email' ? raw.toLowerCase() : raw;
      const format = {
        skrill_email: /^(?=.{1,200}$)[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/, usdt_trc20: /^T[1-9A-HJ-NP-Za-km-z]{33}$/,
        usdt_ton: /^(EQ|UQ)[A-Za-z0-9_-]{46}$/, btc: /^(bc1[a-z0-9]{25,62}|[13][a-km-zA-HJ-NP-Z1-9]{25,34})$/,
      }[method];
      if (!format?.test(d)) return { ok: false, error: 'INVALID_DETAILS' };
      // у TON адреса EQ… и UQ… — один и тот же кошелёк: отличаются первый байт и контрольная сумма
      const key = `${method}:${method === 'usdt_ton' ? btoa(atob(d.replace(/-/g, '+').replace(/_/g, '/')).slice(1, 34)) : d}`;
      if (db.payoutAccounts.some((a) => a.key === key)) return { ok: false, error: 'PAYOUT_DETAILS_DUPLICATE' };
      if (db.payoutAccounts.length >= 3) return { ok: false, error: 'PAYOUT_ACCOUNTS_LIMIT' };
      const row = { id: uuid(), method, key, details_masked: method === 'skrill_email' ? `${d.slice(0, 2)}***${d.slice(d.indexOf('@'))}` : `${d.slice(0, 5)}…${d.slice(-4)}`, created_at: iso(Date.now()) };
      tx(() => db.payoutAccounts.push(row));
      return { ok: true, id: row.id, masked: row.details_masked };
    },
    async removePayoutAccount(id) {
      needSession();
      if (!db.payoutAccounts.some((a) => a.id === id)) return { ok: false, error: 'PAYOUT_ACCOUNT_NOT_FOUND' };
      tx(() => (db.payoutAccounts = db.payoutAccounts.filter((a) => a.id !== id)));
      return { ok: true };
    },
    requestWithdrawal: serverOnly,

    // ----------------------------------------------------------- тариф Pro
    async getMySubscription() {
      if (!db.session) return delay(null);
      const c = db.club;
      const level = myLevel();
      const season = currentSeason()?.id ?? null;
      const used = db.insurance.filter((x) => x.season_id === season).reverse();
      const end = ms(c.periodEnd);
      return delay({
        plan: level, status: level === 'free' ? ('none' as const) : c.status === 'active' ? ('active' as const) : ('canceled' as const),
        renews_at: c.periodEnd, pro_until: level === 'pro' ? c.proUntil : null, grace_until: level !== 'free' && end <= Date.now() ? iso(end + grace()) : null,
        auto_renew: c.autoRenew, cancel_at_period_end: level !== 'free' && !c.autoRenew, season_id: season,
        insurance_limit: level === 'pro' ? (db.settings.pro_insurance_per_season ?? 1) : 0, insurance_used: used.length,
        insurance_log: used.map(({ season_id: _sid, tournament_id: _tid, ...x }): InsuranceLogItem => x),
        leagues_owned: db.leagues.filter((l) => l.owner_id === ME).length, max_leagues: level === 'pro' ? null : level === 'base' ? (db.settings.base_max_leagues ?? 1) : 0,
      });
    },
    async cancelAutoRenew() {
      tx(() => {
        needSession();
        if (db.club.status !== 'active') fail('NO_ACTIVE_SUBSCRIPTION');
        db.club.autoRenew = false;
      });
    },
    async applyInsuranceSwiss(stageId, teamA, teamB) {
      return delay(tx(() => {
        const { stage, entry, log } = insuranceGuard(stageId);
        if (stage.kind !== 'swiss') fail('BAD_PAYLOAD');
        const pick = (id: string) => entry.swiss.find((p) => p.stage_id === stageId && p.team_id === id);
        const [a, b] = [pick(teamA), pick(teamB)];
        if (!a || !b || a.bucket === b.bucket) fail('INSURANCE_BAD_PICK');
        const rec = swissRecords(swissOf(stageId));
        if ([teamA, teamB].some((id) => resultsOf(stageId).some((r) => r.team_id === id) || recordBucket(rec.get(id)))) fail('INSURANCE_TEAM_DECIDED');
        // у обеих команд впереди матч, который ещё не начался
        for (const id of [teamA, teamB]) insuranceTime(swissOf(stageId).filter((m) => !m.winner && (m.team_a === id || m.team_b === id)).map((m) => m.starts_at));
        const detail = { team_a: teamA, from_a: a.bucket, team_b: teamB, from_b: b.bucket };
        [a.bucket, b.bucket] = [b.bucket, a.bucket];
        return log(detail);
      }));
    },
    async applyInsurancePlayoff(matchId, teamId) {
      return delay(tx(() => {
        const m = db.matches.find((x) => x.id === matchId) ?? fail('BAD_PAYLOAD');
        const { entry, log } = insuranceGuard(m.stage_id);
        if (m.winner) fail('INSURANCE_TEAM_DECIDED');
        const pick = entry.playoffs.find((p) => p.match_id === matchId);
        if (!m.team_a || !m.team_b || ![m.team_a, m.team_b].includes(teamId) || !pick || pick.team_id === teamId) fail('INSURANCE_BAD_PICK');
        insuranceTime([m.starts_at]);
        const detail = { match: matchId, from: pick.team_id, to: teamId };
        pick.team_id = teamId;
        return log(detail);
      }));
    },
    async teamForm(teamIds) {
      if (myLevel() !== 'pro') fail('PRO_REQUIRED');
      const lockOf = new Map(db.tournaments.filter((t) => t.status !== 'draft').flatMap((t) => stagesOf(t.id)).map((s) => [s.id, ms(s.lock_at)]));
      const games = [...db.swissMatches, ...db.matches]
        .filter((m) => m.winner && lockOf.has(m.stage_id))
        .map((m) => ({ id: m.id, teams: [m.team_a, m.team_b], winner: m.winner, at: ms(m.starts_at) || lockOf.get(m.stage_id)! + m.round * 3_600_000 }))
        .sort((x, y) => y.at - x.at || (x.id < y.id ? -1 : 1));
      const out: Record<string, TeamForm> = {};
      for (const id of [...new Set(teamIds.slice(0, 64))]) {
        const own = games.filter((g) => g.teams.includes(id));
        if (!own.length) continue;
        const wins = own.filter((g) => g.winner === id).length;
        out[id] = { played: own.length, wins, winrate: Math.round((100 * wins) / own.length), last: own.slice(0, 5).map((g) => (g.winner === id ? 'W' : 'L')) };
      }
      return delay(out);
    },
    async pickDistribution(stageId) {
      if (myLevel() !== 'pro') fail('PRO_REQUIRED');
      const stage = stageById(stageId);
      const b = bundleOf(tourById(stage.tournament_id));
      const leaders = new Set(seasonRows(b.tournament.season_id ?? undefined).filter((r) => r.place <= 100).map((r) => r.user_id));
      const ids = new Set(matchesOf(stageId).map((m) => m.id));
      const people = entrantsOf(b)
        .map((x) => ({ top: leaders.has(x.user_id), swiss: x.entry.swiss.filter((p) => p.stage_id === stageId), playoffs: x.entry.playoffs.filter((p) => ids.has(p.match_id)) }))
        .filter((x) => (stage.kind === 'swiss' ? x.swiss : x.playoffs).length > 0);
      const top = people.filter((x) => x.top);
      // пока приём открыт, проценты по двум-трём прогнозам — это чужие прогнозы: меньше пяти не показываем
      const min_n = stagePhase(stage) === 'open' ? 5 : 1;
      const pct = (n: number, of: number) => (of ? Math.round((100 * n) / of) : null);
      const head = { community_n: people.length, top_n: top.length, min_n };
      const enough = people.length >= min_n;
      if (stage.kind === 'swiss') {
        const share = (list: typeof people, id: string) => {
          const part = (bucket: SwissPick['bucket']) => pct(list.filter((x) => x.swiss.some((p) => p.team_id === id && p.bucket === bucket)).length, list.length);
          return { '3-0': part('3-0'), advance: part('advance'), '0-3': part('0-3') };
        };
        const picked = enough ? new Set(people.flatMap((x) => x.swiss.map((p) => p.team_id))) : [];
        const dist: PickDistribution = { kind: 'swiss', ...head, teams: Object.fromEntries([...picked].map((id) => [id, { community: share(people, id), top: top.length >= min_n ? share(top, id) : null }])) };
        return delay(dist);
      }
      const share = (list: typeof people, match: string, team: string) => {
        const votes = list.flatMap((x) => x.playoffs.filter((p) => p.match_id === match));
        return pct(votes.filter((p) => p.team_id === team).length, votes.length);
      };
      const matches: Extract<PickDistribution, { kind: 'playoffs' }>['matches'] = {};
      for (const p of enough ? people.flatMap((x) => x.playoffs) : [])
        (matches[p.match_id] ??= {})[p.team_id] ??= { community: share(people, p.match_id, p.team_id), top: top.length >= min_n ? share(top, p.match_id, p.team_id) : null };
      return delay({ kind: 'playoffs' as const, ...head, matches });
    },
    async proFlags(userIds) {
      return delay(new Set(userIds.filter(isPro)));
    },
    async proLeaderboard(seasonId) {
      const shown = shownSeason(seasonId);
      const pros = shown ? seasonRows(seasonId).filter((r) => isPro(r.user_id)) : [];
      const rows = pros.map((r) => leaderRow(r, 1 + pros.filter((x) => x.place < r.place).length));
      const pro = myLevel() === 'pro';
      const me = pro ? rows.find((r) => r.user_id === ME) : undefined;
      return delay({
        rows: rows.slice(0, pro ? 100 : 3), preview: !pro, prize_note: (shown && db.seasons.find((s) => s.id === seasonId)?.pro_prize_note) || null,
        me: me ? { rank: me.rank, user_id: ME, points: me.points } : null,
      });
    },
    async myLeagues() {
      const mine = db.session ? db.leagues.filter((l) => l.members.includes(ME)) : [];
      return delay(mine.map(({ owner_id, members, ...l }): League => ({ ...l, is_owner: owner_id === ME, owner: nameOf(owner_id), members: members.length })));
    },
    async createLeague(title, isPrivate, scoring) {
      return delay(tx(() => {
        needSession();
        const level = myLevel();
        if (level === 'free') fail('LEAGUES_NEED_SUBSCRIPTION');
        const owned = db.leagues.filter((l) => l.owner_id === ME).length;
        if (owned >= (level === 'base' ? (db.settings.base_max_leagues ?? 1) : 100)) fail('LEAGUE_LIMIT_BASE');
        // свои правила (публичная лига, другая система очков) — только Pro
        if (level === 'base' && (scoring !== 'points' || !isPrivate)) fail('PRO_REQUIRED');
        const name = title.trim();
        check(within(name.length, 3, 40), 'leagues_name_check');
        // демо: в лигу сразу «вступают» несколько игроков витрины
        const l = { id: uuid(), owner_id: ME, name, is_private: isPrivate, scoring, invite_code: uuid().replace(/-/g, '').slice(0, 8).toUpperCase(), created_at: iso(Date.now()), members: [ME, 'u-0', 'u-3', 'u-5', 'u-8'] };
        db.leagues.push(l);
        return { id: l.id, invite_code: l.invite_code };
      }));
    },
    async joinLeague(code) {
      return delay(tx(() => {
        needSession();
        const l = db.leagues.find((x) => x.invite_code === code.trim().toUpperCase()) ?? fail('LEAGUE_NOT_FOUND');
        if (!l.members.includes(ME)) {
          if (l.members.length >= 200) fail('LEAGUE_FULL');
          l.members.push(ME);
        }
        return { id: l.id, name: l.name };
      }));
    },
    async leaveLeague(id) {
      tx(() => {
        needSession();
        const l = db.leagues.find((x) => x.id === id);
        if (l?.owner_id === ME) db.leagues = db.leagues.filter((x) => x !== l);
        else if (l) l.members = l.members.filter((m) => m !== ME);
      });
    },
    async leagueStandings(id) {
      needSession();
      const l = db.leagues.find((x) => x.id === id);
      if (!l || (l.is_private && !l.members.includes(ME))) fail('LEAGUE_NOT_FOUND');
      const season = new Map(seasonRows(currentSeason()?.id).map((r) => [r.user_id, r]));
      const rows = l.members.map((uid): LeagueRow => {
        const r = season.get(uid);
        return { rank: 0, user_id: uid, username: nameOf(uid), points: r?.points ?? 0, accuracy_pct: r ? accuracyOf(r) : null, perfect: r?.perfect ?? 0, tournaments: r?.tournaments ?? 0, is_pro: isPro(uid), is_me: uid === ME };
      });
      const key = (r: LeagueRow) => (l.scoring === 'accuracy' ? (r.accuracy_pct ?? 0) : l.scoring === 'perfect' ? r.perfect : r.points);
      for (const r of rows) r.rank = 1 + rows.filter((x) => key(x) > key(r) || (key(x) === key(r) && x.points > r.points)).length;
      rows.sort((a, b) => a.rank - b.rank || a.username.localeCompare(b.username));
      return delay({ league: { id: l.id, name: l.name, scoring: l.scoring, is_private: l.is_private }, rows });
    },

    // ----------------------------------------------------------- поддержка
    async listSupportTickets(all = false) {
      needSession();
      refresh();
      const rows = db.tickets.filter((t) => all || t.user_id === ME);
      rows.sort((a, b) => (all ? Number(a.status === 'closed') - Number(b.status === 'closed') || Number(b.priority) - Number(a.priority) : 0) || ms(b.updated_at) - ms(a.updated_at));
      return delay(rows.map((t) => ticketView(t, all, !all || t.status !== 'closed')));
    },
    async getSupportTicket(id) {
      needSession();
      return delay(ticketView(db.tickets.find((x) => x.id === id) ?? fail('SUPPORT_NOT_FOUND'), true));
    },
    async createSupportTicket(subject, body) {
      return delay(tx(() => {
        needSession();
        const [title, text] = [clip(subject, 120), clip(body, 4000)];
        if (!title || !text) fail('BAD_PAYLOAD');
        ticketLimit(db.tickets.filter((t) => t.user_id === ME), 5, 10);
        return openTicket({ subject: title, source: 'page', user_id: ME, email: db.session!.email }, text);
      }));
    },
    async replySupportTicket(id, body, asStaff) {
      tx(() => {
        needSession();
        const text = clip(body, 4000);
        if (!text) fail('BAD_PAYLOAD');
        const t = db.tickets.find((x) => x.id === id) ?? fail('SUPPORT_NOT_FOUND');
        // демо-игрок одновременно админ: ответ из админки помечается как ответ поддержки
        if (!asStaff && t.user_id !== ME) fail('SUPPORT_NOT_FOUND');
        if (!asStaff && t.messages.filter((m) => !m.is_staff).length >= 200) fail('SUPPORT_DIALOG_FULL');
        t.messages.push(message(!!asStaff, text));
        touchTicket(t);
        if (asStaff) t.status = 'answered';
        if (asStaff) db.operatorSeen = Date.now();
      });
    },
    async closeSupportTicket(id) {
      tx(() => {
        needSession();
        closeTicket(db.tickets.find((x) => x.id === id));
      });
    },
    async supportChatSend(body, ticketId, guest) {
      return delay(tx(() => {
        const text = clip(body, 4000);
        if (!text) fail('BAD_PAYLOAD');
        const email = guest?.email.trim().toLowerCase() ?? '';
        if (!db.session && (!guest?.token || !EMAIL.test(email) || email.length > 200)) fail('GUEST_EMAIL_REQUIRED');
        const own = (t: DemoTicket) => (db.session ? t.user_id === ME : !t.user_id && t.guest_token === guest!.token);
        if (ticketId) {
          const t = db.tickets.find((x) => x.id === ticketId && own(x)) ?? fail('SUPPORT_NOT_FOUND');
          if (t.status === 'closed') fail('SUPPORT_CLOSED');
          if (t.messages.filter((m) => !m.is_staff && ms(m.created_at) > Date.now() - 60_000).length >= 10) fail('SUPPORT_TOO_FAST');
          if (t.messages.filter((m) => !m.is_staff).length >= 200) fail('SUPPORT_DIALOG_FULL');
          t.messages.push(message(false, text));
          touchTicket(t);
          return { id: t.id, priority: t.priority };
        }
        const mine = db.tickets.filter(own);
        if (db.session) ticketLimit(mine, 5, 10);
        else ticketLimit(mine, 3, 5, db.tickets.filter((t) => !t.user_id && t.email === email));
        const subject = text.replace(/\s+/g, ' ').slice(0, 80).trim();       // тема — начало сообщения
        return openTicket(db.session ? { subject, source: 'chat', user_id: ME, email: db.session.email } : { subject, source: 'chat', email, guest_token: guest!.token }, text);
      }));
    },
    async supportGuestList(token) {
      refresh();
      return delay(db.tickets.filter((t) => t.guest_token === token).sort((a, b) => ms(b.updated_at) - ms(a.updated_at)).map((t) => ticketView(t)));
    },
    async supportGuestClose(token, ticketId) {
      tx(() => closeTicket(db.tickets.find((x) => x.id === ticketId && x.guest_token === token)));
    },
    async supportClaimGuest() {
      return delay(0);
    },
    async supportStatus() {
      refresh();
      return delay({ online: Date.now() - db.operatorSeen < 120_000 });
    },
    async supportHeartbeat() {
      tx(() => (db.operatorSeen = Date.now()));
    },
    subscribeSupport(cb) {
      // демо: другая вкладка (админка) пишет в localStorage — ловим событие storage
      const on = (e: StorageEvent) => {
        if (e.key === KEY) cb();
      };
      window.addEventListener('storage', on);
      return () => window.removeEventListener('storage', on);
    },
    async devSetPlan(level) {
      tx(() => {
        needSession();
        if (level === 'free') {
          db.club = { ...NO_CLUB };
          return;
        }
        if (myLevel() === 'free' || db.club.status !== 'active') db.club = demoClub();
        Object.assign(db.club, { proUntil: level === 'pro' ? db.club.periodEnd : null, planCode: db.plans.find((p) => (p.level ?? 'base') === level)?.code ?? null });
      });
    },

    // ----------------------------------------------------------- профиль
    async getMyAccount() {
      return delay(db.session ? accountOf() : null);
    },
    async getMyPickemHistory() {
      needSession();
      return delay(historyOf());
    },
    async getMyStagePicks(stageId) {
      needSession();
      return delay(stagePicksOf(stageId));
    },
    async getMyFinanceHistory() {
      needSession();
      return delay(financeOf());
    },

    admin: {
      async saveTeam(t) {
        return delay(tx(() => {
          const row: Team = t.id ? (db.teams.find((x) => x.id === t.id) ?? fail('TEAM_NOT_FOUND')) : { id: uuid(), name: '', tag: '', logo_url: null, region: 'EU', color: '#F59E0B' };
          merge(row, t);
          check(within(row.name.length, 2, 40), 'teams_name_check');
          check(/^[A-Z0-9]{2,6}$/.test(row.tag), 'teams_tag_check');
          check(!row.logo_url || (/^(https:\/\/|\/|\.\/|data:image\/(png|webp|svg\+xml|jpeg|avif);base64,)/.test(row.logo_url) && row.logo_url.length <= 300_000), 'teams_logo_url_check');
          if (db.teams.some((x) => x !== row && x.tag === row.tag)) fail('teams_tag_key');
          if (db.teams.some((x) => x !== row && x.name === row.name)) fail('teams_name_key');
          if (!t.id) db.teams.push(row);
          return row;
        }));
      },
      async deleteTeam(id) {
        tx(() => {
          if (db.stageTeams.some((s) => s.team_id === id) || db.matches.some((m) => m.team_a === id || m.team_b === id)) throw new Error('Команда участвует в турнире');
          db.teams = db.teams.filter((t) => t.id !== id);
        });
      },
      async syncRanking() {
        // в демо рейтинг не скачивается: показываем снимок
        const now = iso(Date.now());
        const names = (ranked: boolean) => db.teams.filter((t) => (t.world_rank != null) === ranked).map((t) => t.name).sort();
        return delay({ phase: 'idle' as const, file_date: VALVE_DATE, checked_at: now, updated_at: now, error: null, auto: true, missing: names(false), names: names(true) });
      },
      async saveTournament(t) {
        return delay(tx(() => {
          const old = t.id ? { ...tourById(t.id) } : null;
          const starts = ms(t.starts_at) || Date.now();
          const row: Tournament = t.id ? tourById(t.id) : {
            id: uuid(), season_id: db.seasons.find((s) => s.status === 'active')?.id ?? null, slug: `t-${Date.now()}`, name: 'Новый турнир', logo_url: null, location: null, status: 'draft',
            starts_at: iso(starts), ends_at: iso(starts + 11 * DAY), base_prize_cents: 0, grand_pool_pct: 40, master_pool_pct: 25, tier_pcts: [...DEFAULT_TIER_PCTS], five_error_bonus_points: 250,
            is_vip: false, settled_at: null, format: 'major', playoff_size: 8, third_place: false, third_score_a: null, third_score_b: null,
            vip_entry_contribution_cents: 400, rtp_bps: 9000, carryover_enabled: true, carryover_in_cents: 0, carryover_out_cents: 0,
          };
          merge(row, t);
          // отметку о расчёте и перенос пишет только расчёт; у рассчитанного турнира правятся подписи и картинка
          Object.assign(row, { settled_at: old?.settled_at ?? null, carryover_out_cents: old?.carryover_out_cents ?? 0, carryover_in_cents: old?.carryover_in_cents ?? row.carryover_in_cents });
          if (old?.settled_at) {
            const { status, season_id, format, playoff_size, is_vip, starts_at, ends_at, carryover_in_cents, carryover_enabled, vip_entry_contribution_cents, rtp_bps, tier_pcts, five_error_bonus_points } = old;
            Object.assign(row, { status, season_id, format, playoff_size, is_vip, starts_at, ends_at, carryover_in_cents, carryover_enabled, vip_entry_contribution_cents, rtp_bps, tier_pcts, five_error_bonus_points });
          } else {
            if (old && changedKeys(row, old, ['format', 'playoff_size'])) fail('FORMAT_FIXED');
            if (row.season_id !== old?.season_id && db.seasons.find((s) => s.id === row.season_id)?.status === 'settled') fail('SEASON_ALREADY_SETTLED');
            if (!old && row.format === 'major' && row.playoff_size === 4) fail('MAJOR_PLAYOFF_SIZE');
            // забытый или уже рассчитанный сезон можно заменить и после дедлайна
            const seasonFree = !!old && !!row.season_id && (!old.season_id || db.seasons.find((s) => s.id === old.season_id)?.status === 'settled');
            if (old && anyStarted(row.id) && changedKeys(row, seasonFree ? { ...old, season_id: row.season_id } : old, ['season_id', 'is_vip', 'vip_entry_contribution_cents', 'rtp_bps', 'tier_pcts', 'five_error_bonus_points', 'carryover_enabled'])) fail('RULES_LOCKED');
          }
          check(/^[a-z0-9-]{3,48}$/.test(row.slug), 'tournaments_slug_check');
          check(ms(row.ends_at) >= ms(row.starts_at), 'tournaments_check1');
          check(row.tier_pcts.length === 5 && row.tier_pcts.every((x) => x >= 0) && row.tier_pcts.reduce((a, x) => a + x, 0) <= 100, 'tournaments_tier_pcts_check');
          check(within(row.rtp_bps, 0, 10_000) && within(row.five_error_bonus_points, 0, 10_000) && within(row.vip_entry_contribution_cents, 0, 100_000) && row.carryover_in_cents >= 0, 'tournaments_range_check');
          check([4, 8, 16].includes(row.playoff_size), 'tournaments_playoff_size_check');
          check([row.third_score_a, row.third_score_b].every((x) => x == null || within(x, 0, 9)), 'tournaments_third_score_check');
          if (db.tournaments.some((x) => x !== row && x.slug === row.slug)) fail('tournaments_slug_key');
          if (!old) {
            // невыплаченный джекпот, который ждал в банке, забирает первый же обычный турнир
            if (!row.is_vip) {
              row.carryover_in_cents += db.settings.carryover_bank_cents;
              db.settings.carryover_bank_cents = 0;
            }
            db.tournaments.push(row);
            const { stages, matches } = createStructure(row, 'draft');
            db.stages.push(...stages);
            db.matches.push(...matches);
          }
          return row;
        }));
      },
      async setJackpot(id, expected, value) {
        tx(() => {
          const t = tourById(id);
          unsettled(id);
          if (!(value >= 0)) fail('BAD_PAYLOAD');
          if (t.carryover_in_cents !== expected) fail('JACKPOT_CHANGED');
          t.carryover_in_cents = value;
        });
      },
      async deleteTournament(id, confirm = false) {
        return delay(tx((): ConfirmResult => {
          const t = tourById(id);
          const entries = entrantsOf(bundleOf(t)).length;
          const returned_cents = t.carryover_in_cents;
          if (!t.settled_at && entries && !confirm) return { ok: false, needs_confirm: true, entries, returned_cents };
          unsettled(id);
          const sids = new Set(stagesOf(id).map((s) => s.id));
          const qids = new Set(db.questions.filter((q) => q.tournament_id === id).map((q) => q.id));
          const rest = <T extends { stage_id: string }>(rows: T[]) => rows.filter((x) => !sids.has(x.stage_id));
          Object.assign(db, {
            tournaments: db.tournaments.filter((x) => x !== t), stages: db.stages.filter((s) => !sids.has(s.id)), stageTeams: rest(db.stageTeams), swissResults: rest(db.swissResults),
            swissMatches: rest(db.swissMatches), matches: rest(db.matches), questions: db.questions.filter((q) => !qids.has(q.id)), options: db.options.filter((o) => !qids.has(o.question_id)),
            insurance: db.insurance.filter((x) => x.tournament_id !== id),
          });
          delete db.entries[id];
          db.settings.carryover_bank_cents += returned_cents;
          return { ok: true, entries, returned_cents };
        }));
      },
      async saveStage(id, patch) {
        tx(() => updateStage(stageById(id), patch));
      },
      async setStageTeams(stageId, teamIds, expected) {
        tx(() => {
          const s = stageById(stageId);
          if (s.kind !== 'swiss') fail('STAGE_NOT_FOUND');
          if (new Set(teamIds).size !== teamIds.length) fail('DUPLICATE_TEAM');
          const now = rosterOf(stageId).map((x) => x.team_id);
          if (expected && (now.length !== expected.length || now.some((id) => !expected.includes(id)))) fail('DATA_CHANGED');
          if (teamIds.length > s.team_count || (s.status !== 'draft' && teamIds.length !== s.team_count)) fail('STAGE_ROSTER_SIZE');
          setRoster(s, teamIds);
        });
      },
      async replaceStageTeam(stageId, oldId, newId, confirm = false) {
        return delay(tx((): ConfirmResult => {
          const s = stageById(stageId);
          unsettled(s.tournament_id);
          if (!oldId || !newId || oldId === newId) fail('BAD_PAYLOAD');
          if (!db.teams.some((t) => t.id === newId)) fail('TEAM_NOT_FOUND');
          const first = matchesOf(stageId).filter((m) => m.round === 1);
          const teams = s.kind === 'swiss' ? rosterOf(stageId).map((x) => x.team_id) : first.flatMap((m) => [m.team_a, m.team_b]);
          if (!teams.includes(oldId)) fail('TEAM_NOT_IN_STAGE');
          if (teams.includes(newId)) fail('DUPLICATE_TEAM');
          const swap = <T extends string | null>(id: T) => (id === oldId ? newId : id);
          if (s.kind === 'playoffs') return setPairs(s, first.map((m) => ({ slot: m.slot, team_a: swap(m.team_a), team_b: swap(m.team_b) })), confirm);
          const mine = swissPicks(s).filter((p) => p.team_id === oldId);
          if (mine.length && !confirm) return { ok: false, needs_confirm: true, entries: 1 };
          for (const x of [...rosterOf(stageId), ...resultsOf(stageId), ...mine]) x.team_id = swap(x.team_id);
          for (const m of swissOf(stageId)) Object.assign(m, { team_a: swap(m.team_a), team_b: swap(m.team_b), winner: swap(m.winner) });
          return { ok: true, entries: mine.length, moved: mine.length, cleared: 0 };
        }));
      },
      async setPlayoffPairs(stageId, pairs, confirm = false) {
        return delay(tx(() => {
          const s = stageById(stageId);
          if (s.kind !== 'playoffs') fail('STAGE_NOT_FOUND');
          unsettled(s.tournament_id);
          return setPairs(s, pairs, confirm);
        }));
      },
      async clearStageResults(stageId) {
        tx(() => {
          const s = stageById(stageId);
          unsettled(s.tournament_id);
          db.swissResults = db.swissResults.filter((r) => r.stage_id !== stageId);
          swissOf(stageId).forEach((m) => Object.assign(m, { winner: null, score_a: null, score_b: null, rounds_a: null, rounds_b: null }));
          matchesOf(stageId).forEach((m) => updateMatch(m, { winner: null, score_a: null, score_b: null }));
          if (s.status === 'settled') updateStage(s, { status: 'locked' });
        });
      },
      async setStage(stageId, status, lockAt) {
        tx(() => {
          const s = stageById(stageId);
          unsettled(s.tournament_id);
          // закрытый этап: дедлайн, который уже наступил, вперёд не двигается
          const lock_at = status === 'locked' || status === 'settled' ? iso(Math.min(ms(lockAt) || Infinity, ms(s.lock_at), Date.now())) : lockAt || s.lock_at;
          if (status === 'open' && ms(lock_at) <= Date.now()) fail('LOCK_IN_PAST');
          if (status === 'settled' && !resultsComplete(s)) fail('STAGE_RESULTS_INCOMPLETE');
          updateStage(s, { status, lock_at });
        });
      },
      async advanceStage(stageId, invited, nextLockAt, openNext) {
        return delay(tx(() => {
          const s = stageById(stageId);
          unsettled(s.tournament_id);
          if (Date.now() < ms(s.lock_at) && s.status !== 'locked') fail('STAGE_NOT_LOCKED');
          if (!resultsComplete(s)) fail('STAGE_RESULTS_INCOMPLETE');
          const wrong = mismatchOf(s);
          if (wrong) fail('SWISS_RESULTS_MISMATCH', wrong);
          const missing = incompleteOf(s);
          if (missing) fail('SWISS_MATCHES_INCOMPLETE', missing);
          updateStage(s, { status: 'settled' });
          const next = stagesOf(s.tournament_id).find((x) => x.ord > s.ord);
          if (!next) return { next: null, advanced: 0, invited: 0 };
          if (s.kind !== 'swiss') fail('ADVANCE_FROM_PLAYOFFS');

          const adv = stageAdvanced(db, s);
          if (adv.some((x) => invited.includes(x.id))) fail('INVITED_ALREADY_ADVANCED');
          if (new Set(invited).size !== invited.length) fail('DUPLICATE_TEAM');
          if (invited.some((id) => !db.teams.some((t) => t.id === id))) fail('TEAM_NOT_FOUND');
          if (hasPicks(next)) fail('NEXT_STAGE_HAS_PICKS');
          if (hasResults(next)) fail('NEXT_STAGE_HAS_RESULTS');
          const total = adv.length + invited.length;
          let pairs_needed = false;
          if (next.kind === 'swiss') {
            if (total !== next.team_count) fail('NEXT_STAGE_SIZE');
            // приглашённые сеются выше прошедших: на мейджоре номера 1–8 — команды, которые начинают с этого этапа
            db.swissMatches = db.swissMatches.filter((m) => m.stage_id !== next.id);
            setRoster(next, [...invited, ...adv.map((x) => x.id)]);
          } else {
            const first = matchesOf(next.id).filter((m) => m.round === 1);
            if (total !== first.length * 2) fail('NEXT_STAGE_SIZE');
            // группы не внесены или есть приглашённые: кто с кем играет, решает админ
            let order = invited.length ? null : bracketOrder(s.variant, adv);
            pairs_needed = !order;
            // пары уже расставлены вручную из этих же команд (повторный вызов) → остаются
            const teams = first.flatMap((m) => [m.team_a, m.team_b]);
            if (!order && [...adv.map((x) => x.id), ...invited].every((id) => teams.includes(id))) order = teams as string[];
            first.forEach((m, i) => updateMatch(m, { team_a: order?.[2 * i] ?? null, team_b: order?.[2 * i + 1] ?? null, winner: null, score_a: null, score_b: null }));
          }
          if (nextLockAt) updateStage(next, { lock_at: nextLockAt });
          if (openNext && !pairs_needed) {
            if (ms(next.lock_at) <= Date.now()) fail('LOCK_IN_PAST');
            updateStage(next, { status: 'open' });
          }
          const t = tourById(s.tournament_id);
          if (t.status === 'upcoming') t.status = 'live';
          return { next: next.id, advanced: adv.length, invited: invited.length, pairs_needed };
        }));
      },
      async setMatchWinner(matchId, teamId, seen) {
        tx(() => {
          const m = db.matches.find((x) => x.id === matchId) ?? fail('MATCH_NOT_IN_STAGE');
          if (seen !== undefined && m.winner !== seen) fail('DATA_CHANGED');
          updateMatch(m, { winner: teamId });
        });
      },
      async setMatchScore(matchId, score_a, score_b) {
        tx(() => updateMatch(db.matches.find((x) => x.id === matchId) ?? fail('MATCH_NOT_IN_STAGE'), { score_a, score_b }));
      },
      async setMatchTime(matchId, starts_at) {
        tx(() => updateMatch(db.matches.find((x) => x.id === matchId) ?? fail('MATCH_NOT_IN_STAGE'), { starts_at }));
      },
      async saveSwissMatch(m) {
        tx(() => {
          const old = m.id ? (db.swissMatches.find((x) => x.id === m.id) ?? fail('MATCH_NOT_IN_STAGE')) : undefined;
          const row = old ?? ({ id: uuid(), stage_id: '', round: 1, pool: '0:0', ord: 0, best_of: 1, team_a: '', team_b: '', score_a: null, score_b: null, winner: null } satisfies SwissMatch);
          const was = old && { ...old };
          merge(row, m);
          checkSwissMatch(row, was);
          if (!old) db.swissMatches.push(row);
        });
      },
      async deleteSwissMatch(id) {
        tx(() => {
          const m = db.swissMatches.find((x) => x.id === id);
          if (m) unsettled(stageById(m.stage_id).tournament_id);
          db.swissMatches = db.swissMatches.filter((x) => x !== m);
        });
      },
      async deriveSwissResults(stageId) {
        return delay(tx(() => {
          const s = stageById(stageId);
          if (s.kind !== 'swiss') fail('STAGE_NOT_FOUND');
          if (s.variant !== 'swiss') fail('DERIVE_SWISS_ONLY');
          const rec = swissRecords(swissOf(stageId));
          const bad = [...rec].filter(([, r]) => r.w > 3 || r.l > 3 || (r.w === 3 && r.l === 3)).map(([id]) => teamName(id)).sort()[0];
          if (bad) fail('SWISS_RECORD_IMPOSSIBLE', bad);
          // команды, чья судьба по матчам ещё не решена, сохраняют внесённую вручную корзину
          const rows = rosterOf(stageId).map(({ team_id }) => ({ team_id, played: recordBucket(rec.get(team_id)), manual: resultsOf(stageId).find((r) => r.team_id === team_id)?.bucket }));
          setResults(s, rows.flatMap((r) => (r.played ?? r.manual ? [{ team_id: r.team_id, bucket: (r.played ?? r.manual)! }] : [])));
          const count = resultsOf(stageId).length;
          return { count, complete: count === s.team_count, derived: rows.filter((r) => r.played).length, changed: rows.filter((r) => r.played && r.manual && r.played !== r.manual).length };
        }));
      },
      async setSwissResults(stageId, results, expected) {
        tx(() => {
          const s = stageById(stageId);
          if (s.kind !== 'swiss') fail('STAGE_NOT_FOUND');
          const now = resultsOf(stageId);
          if (expected && (now.length !== expected.length || now.some((r) => !expected.some((x) => x.team_id === r.team_id && x.bucket === r.bucket)))) fail('DATA_CHANGED');
          setResults(s, results);
        });
      },
      async saveQuestion(q) {
        return delay(tx(() => {
          const old = q.id ? (db.questions.find((x) => x.id === q.id) ?? fail('QUESTION_NOT_FOUND')) : undefined;
          const row: QuestionRow = old ?? { id: uuid(), tournament_id: '', ord: 99, prompt: 'Новый вопрос', points: 3, lock_at: iso(Date.now()), correct_option_id: null, is_void: false };
          merge(row, q);
          unsettled(row.tournament_id);
          check(within(row.prompt.length, 3, 160), 'bonus_questions_prompt_check');
          check(within(row.points, 0, 100), 'bonus_questions_points_check');
          if (!old) db.questions.push(row);
          return row.id;
        }));
      },
      async deleteQuestion(id) {
        tx(() => {
          const q = db.questions.find((x) => x.id === id);
          if (!q) return;
          unsettled(q.tournament_id);
          if (db.entries[q.tournament_id]?.bonus.some((a) => a.question_id === id)) fail('QUESTION_HAS_ANSWERS');
          db.questions = db.questions.filter((x) => x !== q);
          db.options = db.options.filter((o) => o.question_id !== id);
        });
      },
      async saveOption(o) {
        return delay(tx(() => {
          const old = o.id ? (db.options.find((x) => x.id === o.id) ?? fail('OPTION_NOT_IN_QUESTION')) : undefined;
          const row: BonusOption = old ?? { id: uuid(), question_id: '', label: 'Вариант', team_id: null, ord: 99 };
          merge(row, o);
          unsettled((db.questions.find((q) => q.id === row.question_id) ?? fail('QUESTION_NOT_FOUND')).tournament_id);
          check(within(row.label.length, 1, 60), 'bonus_options_label_check');
          if (!old) db.options.push(row);
          return row.id;
        }));
      },
      async deleteOption(id) {
        tx(() => {
          const q = db.questions.find((x) => x.id === db.options.find((o) => o.id === id)?.question_id);
          if (!q) return;
          unsettled(q.tournament_id);
          if (db.entries[q.tournament_id]?.bonus.some((a) => a.option_id === id)) fail('OPTION_HAS_ANSWERS');
          db.options = db.options.filter((o) => o.id !== id);
          if (q.correct_option_id === id) q.correct_option_id = null;
        });
      },
      async setQuestionVoid(qid, isVoid) {
        tx(() => {
          const q = db.questions.find((x) => x.id === qid) ?? fail('QUESTION_NOT_FOUND');
          unsettled(q.tournament_id);
          q.is_void = isVoid;
        });
      },
      async setCorrectOption(qid, optionId) {
        tx(() => {
          const q = db.questions.find((x) => x.id === qid) ?? fail('QUESTION_NOT_FOUND');
          unsettled(q.tournament_id);
          q.correct_option_id = optionId;
          if (!optionId) return;
          if (!db.options.some((o) => o.id === optionId && o.question_id === qid)) fail('OPTION_NOT_IN_QUESTION');
          q.lock_at = iso(Math.min(ms(q.lock_at), Date.now()));       // ответ известен — приём ответов закрыт
        });
      },

      // ----------------------------------------------------------- расчёт
      async previewSettlement(id) {
        const t = tourById(id);
        const { people, club, pool, dist, fives } = settlementOf(t);
        const blockers = blockersOf(t);
        const full = fives.filter((x) => x.picks === x.total).length;
        // состав следующего этапа расходится с итогами этого: итоги правили позже или команду заменили
        const stages = stagesOf(id);
        const warnings = stages.flatMap((s): SettlementBlocker[] => {
          const next = stages.find((x) => x.ord === s.ord + 1);
          if (s.kind !== 'swiss' || !next || next.status === 'draft') return [];
          const teams = next.kind === 'swiss' ? rosterOf(next.id).map((x) => x.team_id) : matchesOf(next.id).filter((m) => m.round === 1).flatMap((m) => [m.team_a, m.team_b]);
          return resultsOf(s.id).some((r) => (r.bucket === '3-0' || r.bucket === 'advance') && !teams.includes(r.team_id)) ? [{ code: 'NEXT_STAGE_TEAMS_DIFFER', detail: next.name }] : [];
        });
        return delay({
          warnings,
          results_complete: !blockers.some((x) => x.code.includes('RESULTS')), blockers, settled: !!t.settled_at, vip_entrants: club.length, tier_pool_cents: pool,
          carryover_in_cents: t.carryover_in_cents, carryover_enabled: t.carryover_enabled, distribution: dist, five_error_count: full, five_error_partial: fives.length - full,
          five_error_bonus_points: t.five_error_bonus_points, shields: people.filter((x) => x.shield).length, beyond_five: club.filter((x) => x.effective > 5).length, non_club: people.length - club.length,
        });
      },
      async settleTournament(id) {
        return delay(tx((): SettleSummary => {
          const t = tourById(id);
          if (t.settled_at) return { ...db.runs[id], already_settled: true };
          const stop = blockersOf(t)[0];
          if (stop) fail(stop.code, stop.detail ?? undefined);
          const season = db.seasons.find((s) => s.id === t.season_id)!;
          const { b, people, club, gross, pool, dist } = settlementOf(t);
          const now = iso(Date.now());
          const scores = people.map((x): DemoScore => {
            const raw = liveScore(b, x.entry, season, () => true)?.points ?? bonusPoints(t, x.entry).points;
            const multiplier = 1 + (x.is_club ? (tierCfg(x.tier ?? 'contender')?.season_bonus_pct ?? 0) : 0) / 100;
            // бонус за 5 ошибок — утешение для полного прогноза, а не награда за пустые слоты
            const tier_bonus_points = x.is_club && x.effective === 5 && x.picks === x.total ? t.five_error_bonus_points : 0;
            const prize_cents = x.is_club ? (dist.tiers[x.effective]?.share_cents ?? 0) : 0;
            const pool = prize_cents ? `tier${x.effective}` : null;
            credit(x.user_id, x.effective === 0 ? 'prize_grand' : 'prize_tier', prize_cents, { entry_id: `${x.user_id}-${id}`, errors: x.effective }, { tournament_id: id, season_id: season.id });
            return {
              user_id: x.user_id, tournament_id: id, season_id: season.id, settled_at: now, raw_points: raw, multiplier, tier_bonus_points,
              season_points: x.is_club ? round2((raw + tier_bonus_points) * multiplier) : 0, correct_slots: x.correct, total_slots: x.total, mistakes: x.total - x.correct,
              effective_mistakes: x.effective, shield_used: x.shield, is_club: x.is_club, pool, prize_cents,
            };
          });
          const paid = scores.reduce((n, s) => n + s.prize_cents, 0);
          const [carry, rest] = [dist.carryover_out_cents, dist.remainder_cents];
          if (paid !== dist.paid_cents || paid + carry + rest !== pool + t.carryover_in_cents) fail('POOL_INVARIANT_VIOLATED');
          season.rollover_cents += rest;
          // джекпот переходит в ближайший следующий обычный турнир, а если его нет — ждёт в банке
          const next = db.tournaments
            .filter((x) => x !== t && !x.settled_at && !x.is_vip && x.status !== 'finished')
            .sort((x, y) => Number(ms(x.starts_at) < ms(t.starts_at)) - Number(ms(y.starts_at) < ms(t.starts_at)) || ms(x.starts_at) - ms(y.starts_at))[0] as Tournament | undefined;
          if (next) next.carryover_in_cents += carry;
          else db.settings.carryover_bank_cents += carry;
          const run: DemoRun = {
            tournament_id: id, entries: people.length, club_entries: club.length, total_slots: people[0]?.total ?? 0, vip_entrants: club.length, gross_cents: gross, rtp_bps: t.rtp_bps,
            tier_pool_cents: pool, carryover_in_cents: t.carryover_in_cents, pool_cents: pool + t.carryover_in_cents, paid_cents: paid, carryover_out_cents: carry, carryover_to: carry ? (next?.id ?? null) : null,
            rollover_cents: rest, distribution: dist, grand_winners: dist.tiers[0].winners, master_winners: dist.tiers[1].winners,
            five_error_entries: scores.filter((s) => s.tier_bonus_points > 0).length, shields_used: scores.filter((s) => s.shield_used).length, settled_at: now,
          };
          db.scores.push(...scores);
          db.runs[id] = run;
          Object.assign(t, { carryover_out_cents: carry, settled_at: now, status: 'finished' });
          stagesOf(id).forEach((s) => (s.status = 'settled'));
          return run;
        }));
      },
      async saveSeason(s) {
        return delay(tx(() => {
          const old = s.id ? { ...(db.seasons.find((x) => x.id === s.id) ?? fail('SEASON_NOT_FOUND')) } : null;
          const now = Date.now();
          const row: Season = s.id ? db.seasons.find((x) => x.id === s.id)! : { ...SEASON_DEFAULTS, id: uuid(), name: '', starts_at: iso(now), ends_at: iso(now + 120 * DAY), status: 'draft' };
          merge(row, s);
          row.rollover_cents = old?.rollover_cents ?? 0;                // остатки пулов пишет только расчёт
          if (old?.status === 'settled') Object.assign(row, { ...old, name: row.name, prize_note: row.prize_note, pro_prize_note: row.pro_prize_note });
          else if (row.status === 'settled') row.status = old?.status ?? 'finished';     // рассчитать сезон можно только кнопкой
          if (row.status === 'active' && old?.status !== 'active' && db.seasons.some((x) => x !== row && x.status === 'active')) fail('SEASON_ALREADY_ACTIVE');
          const rules: (keyof Season)[] = ['pts_swiss_30', 'pts_swiss_advance', 'pts_swiss_03', 'pts_playoff_qf', 'pts_playoff_sf', 'pts_playoff_final', 'stage_multipliers', 'bonus_multiplier', 'vip_multiplier'];
          if (old && changedKeys(row, old, rules) && db.tournaments.some((t) => t.season_id === row.id && t.status !== 'draft' && anyStarted(t.id))) fail('RULES_LOCKED');
          check(ms(row.ends_at) > ms(row.starts_at), 'seasons_check');
          check(row.payout_table.reduce((a, x) => a + x, 0) <= 100, 'seasons_payout_table_check');
          check(row.stage_multipliers.length === 3 && row.stage_multipliers.every((x) => within(x, 0, 10)) && within(row.bonus_multiplier, 0, 10) && within(row.vip_multiplier, 1, 10), 'seasons_multiplier_check');
          check(row.prize_fund_cents >= 0 && row.prize_note.length <= 280, 'seasons_range_check');
          if (!old) db.seasons.push(row);
          return row;
        }));
      },
      async settleSeason(id) {
        return delay(tx((): SettleSummary => {
          const s = db.seasons.find((x) => x.id === id) ?? fail('SEASON_NOT_FOUND');
          if (s.status === 'settled') return { ...db.seasonRuns[id], already_settled: true };
          if (s.status !== 'finished' && Date.now() < ms(s.ends_at)) fail('SEASON_NOT_FINISHED');
          if (db.tournaments.some((t) => t.season_id === id && t.status !== 'draft' && !t.settled_at)) fail('TOURNAMENTS_NOT_SETTLED');
          const fund = s.prize_fund_cents + s.rollover_cents;
          let [paid, winners] = [0, 0];
          for (const r of seasonRows(id)) {
            // общее место: игроки делят поровну деньги всех мест, которые занимают вместе
            const pct = s.payout_table.slice(r.place - 1, r.place - 1 + r.tied).reduce((a, x) => a + x, 0);
            const amount = Math.floor((fund * pct) / (100 * r.tied));
            if (!credit(r.user_id, 'prize_season', amount, { rank: r.place, tied: r.tied }, { season_id: id })) continue;
            paid += amount;
            winners++;
          }
          if (paid > fund) fail('POOL_INVARIANT_VIOLATED');
          s.status = 'settled';
          return (db.seasonRuns[id] = { season_id: id, fund_cents: fund, paid_cents: paid, winners, unpaid_cents: fund - paid, settled_at: iso(Date.now()) });
        }));
      },

      // ----------------------------------------------------------- Кубок $10 000
      async listQuarterDraws() {
        return delay([...db.quarters].sort((a, b) => ms(b.starts_at) - ms(a.starts_at)).map(quarterView));
      },
      async saveQuarterDraw(d) {
        return delay(tx(() => {
          const [starts, ends] = [ms(d.starts_at), ms(d.ends_at)];
          if (!d.title || d.title.length > 60 || !starts || !(ends > starts) || (d.prize_cents ?? 0) < 0 || ![d.weight_zero ?? 2, d.weight_one ?? 1].every((w) => within(w, 1, 10))) fail('INVALID_INPUT');
          if (db.quarters.some((q) => q.id !== d.id && ms(q.starts_at) < ends && starts < ms(q.ends_at))) fail('QUARTER_OVERLAP');
          if (!d.id) {
            const q = newQuarter({ ...d, title: d.title, starts_at: d.starts_at!, ends_at: d.ends_at! });
            db.quarters.push(q);
            return q.id;
          }
          const q = db.quarters.find((x) => x.id === d.id) ?? fail('QUARTER_NOT_FOUND');
          if (q.status === 'settled') fail('QUARTER_SETTLED');
          return merge(q, d).id;
        }));
      },
      async quarterQualifiers(id) {
        const rows = cupQualifiers(db.quarters.find((x) => x.id === id) ?? fail('QUARTER_NOT_FOUND'));
        return delay([...rows].sort((a, b) => a.best_errors - b.best_errors || b.amount_cents - a.amount_cents || a.username.localeCompare(b.username)));
      },
      async settleQuarterDraw(id) {
        return delay(tx(() => {
          const q = db.quarters.find((x) => x.id === id) ?? fail('QUARTER_NOT_FOUND');
          if (q.status === 'settled') return { already_settled: true, winners: q.winners, paid_cents: q.paid_cents, rolled_cents: q.rolled_cents, rolled_to: q.rolled_to };
          if (Date.now() < ms(q.ends_at)) fail('QUARTER_NOT_FINISHED');
          const pool = q.prize_cents + q.carryover_in_cents;
          const awards = cupQualifiers(q).map((r) => ({ ...r, credited: credit(r.user_id, 'prize_quarter', r.amount_cents, { draw_id: id, title: q.title, best_errors: r.best_errors }) }));
          const paid = awards.reduce((n, r) => n + r.amount_cents, 0);
          const rest = q.carry_unclaimed ? pool - paid : 0;
          // кубок разыгрывается каждый квартал, даже если фонд разделился без остатка
          let next = db.quarters.filter((x) => x.status === 'scheduled' && x !== q && ms(x.starts_at) >= ms(q.ends_at) - DAY).sort((a, b) => ms(a.starts_at) - ms(b.starts_at))[0] as DemoQuarter | undefined;
          if (!next) {
            const start = Math.max(...db.quarters.map((x) => ms(x.ends_at)));
            // название — по середине квартала: границы бывают не в UTC
            next = newQuarter({ title: quarterOf(new Date(start + 45 * DAY)).title, starts_at: iso(start), ends_at: iso(addMonths(start, 3)), prize_cents: q.prize_cents, weight_zero: q.weight_zero, weight_one: q.weight_one, carry_unclaimed: q.carry_unclaimed });
            db.quarters.push(next);
          }
          next.carryover_in_cents += rest;
          const total = { winners: awards.length, paid_cents: paid, rolled_cents: rest, rolled_to: rest ? next.id : null };
          Object.assign(q, { ...total, status: 'settled', settled_at: iso(Date.now()), awards });
          return { ...total, already_settled: false, pool_cents: pool };
        }));
      },

      // ----------------------------------------------------------- тарифы, оплата, настройки
      async savePlan(p) {
        tx(() => {
          const old = p.id ? (db.plans.find((x) => x.id === p.id) ?? fail('PLAN_NOT_FOUND')) : undefined;
          const row: Plan = old ?? { id: uuid(), code: 'plan', title: 'Тариф', price_cents: 999, currency: 'USD', period_months: 1, is_active: true, sort: 9, level: 'base', auto_renew: true };
          merge(row, p);
          check(row.price_cents > 0, 'subscription_plans_price_cents_check');
          check(within(row.period_months, 1, 12), 'subscription_plans_period_months_check');
          check(/^[a-z0-9_-]{2,32}$/.test(row.code), 'subscription_plans_code_check');
          if (db.plans.some((x) => x !== row && x.code === row.code)) fail('duplicate key subscription_plans_code_key');
          if (!old) db.plans.push(row);
        });
      },
      async listPaymentMethods() {
        return delay([...db.paymentMethods].sort((a, b) => a.sort - b.sort));
      },
      async paymentAlerts() {
        return delay([]);
      },
      async savePaymentMethod(m) {
        tx(() => {
          const row = db.paymentMethods.find((x) => x.code === m.code) ?? fail('BAD_PAYLOAD');
          Object.assign(row, m);
          check(!row.checkout_url || /^https:\/\/\S+$/.test(row.checkout_url), 'payment_methods_checkout_url_check');
          check(!row.is_enabled || (!!row.provider && !!row.checkout_url), 'payment_methods_check');
        });
      },
      async listPaymentIntents(limit = 50) {
        return delay(db.payments.slice(0, limit).map((p) => ({ ...p, user_id: ME, username: db.username })));
      },
      async supportSettings() {
        return delay({ ...db.supportSettings, resend_key: false, pg_net: false });
      },
      async saveSupportSettings(s) {
        tx(() => {
          Object.assign(db.supportSettings, s);
          check(!db.supportSettings.notify_email || EMAIL.test(db.supportSettings.notify_email), 'support_settings_notify_email_check');
        });
      },
      async saveTier(t) {
        tx(() => {
          const row = { ...db.tiers.find((x) => x.tier === t.tier)!, ...t };
          check(row.min_months >= 1 && within(row.season_bonus_pct, 0, 200) && within(row.shields_per_season, 0, 10), 'tenure_tiers_range_check');
          db.tiers = db.tiers.map((x) => (x.tier === t.tier ? row : x));
        });
      },
      async saveClubSettings(s) {
        tx(() => {
          const row = { ...db.settings, ...s, id: 1 as const, carryover_bank_cents: db.settings.carryover_bank_cents };   // банк джекпотов пишет только расчёт
          check(within(row.renewal_grace_days, 0, 14) && within(row.pool_contribution_pct, 0, 100) && within(row.max_open_withdrawals, 1, 5) && row.min_withdrawal_cents > 0
            && within(row.pro_insurance_per_season, 0, 10) && within(row.base_max_leagues, 0, 50), 'club_settings_range_check');
          db.settings = row;
        });
      },

      // ----------------------------------------------------------- игроки, выплаты
      async findUsers(query) {
        const q = query.toLowerCase();
        return delay([ME, ...RIVALS.map((p) => p.id)].map((id) => ({ id, username: nameOf(id) })).filter((u) => u.username.toLowerCase().includes(q)).sort((a, b) => a.username.localeCompare(b.username)).slice(0, 10));
      },
      async grantSubscription(userId, planCode, requestId) {
        return delay(tx(() => {
          const plan = planOf(planCode);
          if (userId !== ME) fail(RIVALS.some((p) => p.id === userId) ? 'DEMO_SERVER_ONLY' : 'USER_NOT_FOUND');
          if (db.grants.includes(requestId)) return { payment_id: requestId, duplicate: true };
          db.grants.push(requestId);
          payPeriod(plan);
          return { payment_id: requestId, duplicate: false, streak_months: db.club.streak, period_end: db.club.periodEnd! };
        }));
      },
      async listWithdrawals() {
        return delay({ open: [], done: [], done_total: 0 });
      },
      review: serverOnly,
      setWithdrawalStatus: serverOnly,
      verifySteam: serverOnly,
      unlinkSteam: serverOnly,
      releasePayoutDetails: serverOnly,
      setBan: serverOnly,
      async signIns() {
        return delay(null);
      },
      async uploadTeamLogo(file) {
        // демо: файл встраивается в браузерную базу как data:URL (без сервера)
        const { type } = await checkLogo(file);
        const bytes = new Uint8Array(await file.arrayBuffer());
        return `data:${type};base64,${btoa(bytes.reduce((s, x) => s + String.fromCharCode(x), ''))}`;
      },
      async userDossier(userId) {
        if (userId !== ME) fail('DEMO_SERVER_ONLY');
        return delay({ account: accountOf(), pickem: historyOf(), finance: financeOf() });
      },
      async userStagePicks(userId, stageId) {
        if (userId !== ME) fail('DEMO_SERVER_ONLY');
        return delay(stagePicksOf(stageId));
      },
    },
  };

  // другая вкладка (например, админка) изменила базу — читаем её версию
  window.addEventListener('storage', (e) => {
    if (e.key === KEY) refresh();
  });
  // сброс демо-данных из консоли: window.__resetDemo()
  (window as unknown as { __resetDemo: () => void }).__resetDemo = () => {
    db = seed();
    commit();
    location.reload();
  };

  return api;
}
