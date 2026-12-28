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
  League,
  LeagueRow,
  PlanLevel,
  SubscriptionState,
  SupportTicket,
  SupportSettings,
  TeamForm,
  PaymentIntent,
  PaymentMethod,
  Region,
  Season,
  Stage,
  StageTeam,
  SwissPick,
  SwissResult,
  SwissMatch,
  TournamentFormat,
  Team,
  TenureTier,
  TierConfig,
  Tournament,
  TournamentBundle,
  LiveRow,
  Withdrawal,
  QuarterDraw,
  QuarterQualifier,
} from './types';
import type { AccountSummary, PickemHistoryRow, PickemStageHistory, StagePickDetail, VerificationStatus } from './types';
import { uuid } from './format';
import { demoInfo } from './demo-catalog';
import { QUARTER_PRIZE_CENTS, quarterOf, quarterPhase, quarterShare } from './quarter';
import { DEFAULT_TIER_PCTS, tierDistribution } from './tiers';
import { stageClosed, stagePhase, stageStarted } from './stage-phase';
import { createStructure, demoSwissPicks, playPlayoffs, rivalPicks, simulateSwiss } from './demo-world';
import { coinOf, liveScore, pickStates } from '../features/pickem/live';

type QuestionRow = Omit<BonusQuestion, 'options'>;

type DemoQuarter = Omit<QuarterDraw, 'phase' | 'pool_cents' | 'zero_count' | 'one_count' | 'total_weight'> & { awards: QuarterQualifier[] | null };

interface DemoDB {
  v: 14;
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
  entries: Record<string, { swiss: SwissPick[]; playoffs: PlayoffPick[]; bonus: BonusAnswer[] }>;
  club: { streak: number; status: MembershipStatus; periodEnd: string | null; startedAt: string | null; autoRenew?: boolean };
  steamId: string | null;
  payoutAccounts: PayoutAccount[];
  withdrawals: Withdrawal[];
  session: Session | null;
  quarters: DemoQuarter[];
  /** вкладка «Оплата» (добавлено без смены версии демо-БД — заполняется при первом обращении) */
  paymentMethods?: PaymentMethod[];
  payments?: PaymentIntent[];
  /** тариф Pro (демо): уровень, журнал страховок, лиги */
  planLevel?: PlanLevel;
  insurance?: { id: string; season_id: string; tournament: string; stage: string; kind: 'swiss' | 'playoffs'; detail: Record<string, string>; used_at: string }[];
  leagues?: (Omit<League, 'is_owner' | 'owner' | 'members'> & { owner_id: string; members: string[] })[];
  /** техподдержка (демо) */
  tickets?: (SupportTicket & { guest_token?: string })[];
  operatorSeen?: number;
  supportSettings?: Pick<SupportSettings, 'notify_email' | 'notify_on' | 'from_email'>;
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
    status: o.played ? 'live' : 'upcoming', starts_at: new Date(starts).toISOString(), ends_at: new Date(starts + (o.days ?? 12) * DAY).toISOString(),
    base_prize_cents: 0, grand_pool_pct: 40, master_pool_pct: 25, tier_pcts: [...DEFAULT_TIER_PCTS], five_error_bonus_points: 250, is_vip: !!o.vip, settled_at: null, format: o.format, playoff_size: o.size,
    third_place: !!o.third, third_score_a: null, third_score_b: null,
    vip_entry_contribution_cents: o.vip ? 1000 : 400, rtp_bps: 9000, carryover_enabled: true, carryover_in_cents: Math.round(o.base / 10), carryover_out_cents: 0,
  };
  db.tournaments.push(t);
  const { stages, matches } = createStructure(t, o.played ? 'locked' : 'open');
  // поэтапный цикл: открыт только первый стейдж, следующие — UPCOMING до итогов предыдущего
  if (!o.played) stages.forEach((st, i) => i > 0 && (st.status = 'draft'));
  if (o.playoffsIn != null) stages.filter((st) => st.kind === 'playoffs').forEach((st) => (st.lock_at = new Date(starts + o.playoffsIn!).toISOString()));
  db.stages.push(...stages);
  db.matches.push(...matches);
  const bucketStages = stages.filter((s) => s.kind === 'swiss');

  if (o.played) {
    // «сыгранный» Major: 32 команды, лучшие 8 приглашены в Stage 3, следующие 8 — в Stage 2
    const ids = db.teams.map((x) => x.id);
    const entry: DemoDB['entries'][string] = { swiss: [], playoffs: [], bonus: [] };
    let carry = ids.slice(16, 32);
    const invited = [ids.slice(8, 16), ids.slice(0, 8)];
    bucketStages.forEach((st, i) => {
      const roster = i === 0 ? carry : [...invited[i - 1], ...carry];
      roster.forEach((team_id, k) => db.stageTeams.push({ stage_id: st.id, team_id, seed: k + 1 }));
      const sim = simulateSwiss(st.id, roster, strength, 77 + i * 13);
      db.swissMatches.push(...sim.matches);
      db.swissResults.push(...sim.results);
      entry.swiss.push(...demoSwissPicks(st.id, roster, strength, st));
      carry = sim.advanced;
    });
    entry.playoffs = playPlayoffs(matches, carry, strength, 311);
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
  const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime();
  const db: DemoDB = {
    v: 14,
    teams: TEAMS.map(([name, tag, region, color]) => ({ id: uuid(), name, tag, region, color, logo_url: null, vrs_name: null, world_rank: VALVE[tag]?.[0] ?? null, roster: VALVE[tag]?.[1].split(', ') ?? null, rank_date: VALVE[tag] ? VALVE_DATE : null })),
    seasons: [{
      id: uuid(), name: 'Сезон 1 · Зима 2026/27', starts_at: new Date(monthStart).toISOString(),
      ends_at: new Date(monthStart + 120 * DAY).toISOString(), status: 'active', prize_fund_cents: 250000, rollover_cents: 48210,
      payout_table: [35, 20, 12, 8, 6, 5, 4, 4, 3, 3], prize_note: 'Чемпион сезона получает 35% фонда и золотую рамку профиля. Призы топ-10 зачисляются на баланс сразу после расчёта сезона.', pts_swiss_30: 5, pts_swiss_advance: 2, pts_swiss_03: 5,
      pts_playoff_qf: 3, pts_playoff_sf: 5, pts_playoff_final: 10, stage_multipliers: [1, 1.25, 1.5], bonus_multiplier: 1, vip_multiplier: 1.5,
    }],
    tournaments: [], stages: [], stageTeams: [], swissResults: [], matches: [], swissMatches: [], questions: [], options: [],
    plans: [{ id: uuid(), code: 'club-monthly', title: 'Клубная подписка · месяц', price_cents: 1999, currency: 'USD', period_months: 1, is_active: true, sort: 1 }],
    tiers: [
      { tier: 'contender', title: 'Contender', min_months: 1, season_bonus_pct: 0, shields_per_season: 0, priority_payout: false, vip_access: false, gold_frame: false },
      { tier: 'veteran', title: 'Veteran', min_months: 2, season_bonus_pct: 10, shields_per_season: 0, priority_payout: true, vip_access: false, gold_frame: false },
      { tier: 'elite', title: 'Elite', min_months: 4, season_bonus_pct: 20, shields_per_season: 1, priority_payout: true, vip_access: false, gold_frame: false },
      { tier: 'legend', title: 'Major Legend', min_months: 7, season_bonus_pct: 30, shields_per_season: 1, priority_payout: true, vip_access: true, gold_frame: true },
    ],
    settings: { id: 1, pool_contribution_pct: 0, renewal_grace_days: 3, min_withdrawal_cents: 1000, max_open_withdrawals: 1, carryover_bank_cents: 0 },
    entries: {},
    club: { streak: 3, status: 'active', periodEnd: new Date(now + 17 * DAY).toISOString(), startedAt: new Date(now - 73 * DAY).toISOString() },
    steamId: null,
    payoutAccounts: [],
    withdrawals: [],
    session: { userId: 'demo-user', email: 'demo@pickem.club' },
    quarters: [],
  };

  // Кубок $10 000: текущий квартал идёт, прошлый уже разыгран
  const cur = quarterOf(new Date());
  const prev = quarterOf(new Date(Date.parse(cur.starts_at) - DAY));
  const draw = (q: { title: string; starts_at: string; ends_at: string }) => ({
    id: uuid(), ...q, status: 'scheduled' as const, prize_cents: QUARTER_PRIZE_CENTS, carryover_in_cents: 0, weight_zero: 2, weight_one: 1,
    carry_unclaimed: true, settled_at: null as string | null, winners: 0, paid_cents: 0, rolled_cents: 0, rolled_to: null as string | null, awards: null as QuarterQualifier[] | null,
  });
  const last = draw(prev);
  const lastAwards: [string, number, number][] = [['smoke_criminal', 0, 2], ['aim_architect', 1, 1], ['eco_round', 1, 1], ['lurk_mode', 1, 2]];
  const lw = lastAwards.reduce((a, [, e]) => a + (e === 0 ? 2 : 1), 0);
  last.awards = lastAwards.map(([username, best, results], i) => {
    const weight = best === 0 ? 2 : 1;
    return { user_id: `u-q${i}`, username, best_errors: best, results, weight, amount_cents: quarterShare(QUARTER_PRIZE_CENTS, weight, lw), credited: true };
  });
  Object.assign(last, {
    status: 'settled', settled_at: cur.starts_at, winners: last.awards.length,
    paid_cents: last.awards.reduce((a, x) => a + x.amount_cents, 0),
  });
  last.rolled_cents = QUARTER_PRIZE_CENTS - last.paid_cents;
  const current = draw(cur);
  current.carryover_in_cents = last.rolled_cents;
  last.rolled_to = last.rolled_cents ? current.id : null;
  db.quarters = [current, last];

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

  db.withdrawals = [
    { id: uuid(), user_id: 'u-1', payout_account_id: 'pa-1', amount_cents: 45000, status: 'new', priority: true, tier: 'legend', admin_note: null, created_at: new Date(now - 3_600_000).toISOString(), processed_at: null, username: 'aim_architect' },
    { id: uuid(), user_id: 'u-2', payout_account_id: 'pa-2', amount_cents: 12500, status: 'new', priority: false, tier: 'contender', admin_note: null, created_at: new Date(now - 7_200_000).toISOString(), processed_at: null, username: 'smoke_criminal' },
    { id: uuid(), user_id: 'u-3', payout_account_id: 'pa-3', amount_cents: 30000, status: 'processing', priority: true, tier: 'elite', admin_note: 'Проверка Steam', created_at: new Date(now - DAY).toISOString(), processed_at: null, username: 'clutch_or_kick' },
    { id: uuid(), user_id: 'u-4', payout_account_id: 'pa-4', amount_cents: 8800, status: 'completed', priority: false, tier: 'veteran', admin_note: 'tx: 0x…', created_at: new Date(now - 4 * DAY).toISOString(), processed_at: new Date(now - 3 * DAY).toISOString(), username: 'eco_round' },
  ];
  return db;
}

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

function load(): DemoDB {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const db = JSON.parse(raw) as DemoDB;
      if (db.v === 14) return db;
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

// Кубок $10 000: претенденты текущего квартала в демо-мире (ник, лучший результат, турниров ≤ 1 ошибки)
const CUP_CONTENDERS: [string, number, number][] = [
  ['aim_architect', 0, 2], ['smoke_criminal', 0, 1], ['clutch_or_kick', 1, 2], ['lurk_mode', 1, 1], ['retake_king', 1, 1],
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
  // претенденты действуют в нерассчитанном квартале, который уже начался (не для архивных окон)
  const cupLive = (q: DemoQuarter) => q.status === 'scheduled' && Date.parse(q.starts_at) <= Date.now() && Date.parse(q.starts_at) > Date.now() - 200 * DAY;
  const cupQualifiers = (q: DemoQuarter): QuarterQualifier[] => {
    if (q.awards) return q.awards;
    if (!cupLive(q)) return [];
    const rows = CUP_CONTENDERS.map(([username, best, results], i) => ({ user_id: `u-c${i}`, username, best_errors: best, results, weight: best === 0 ? q.weight_zero : q.weight_one, amount_cents: 0, credited: false }));
    const total = rows.reduce((a, r) => a + r.weight, 0);
    return rows.map((r) => ({ ...r, amount_cents: quarterShare(q.prize_cents + q.carryover_in_cents, r.weight, total) }));
  };
  const quarterView = (q: DemoQuarter): QuarterDraw => {
    const rows = cupQualifiers(q);
    const { awards: _a, ...rest } = q;
    void _a;
    return {
      ...rest,
      phase: quarterPhase(q.status, q.starts_at, q.ends_at),
      pool_cents: q.prize_cents + q.carryover_in_cents,
      zero_count: rows.filter((r) => r.best_errors === 0).length,
      one_count: rows.filter((r) => r.best_errors === 1).length,
      total_weight: rows.reduce((a, r) => a + r.weight, 0),
    };
  };
  const needSession = () => {
    if (!db.session) throw new Error('AUTH_REQUIRED');
  };
  /** уровень тарифа демо-игрока: без активной подписки — free; иначе выбранный в переключателе (по умолчанию base) */
  const demoLevel = (): PlanLevel => {
    if (!db.session) return 'free';
    const active = (db.club.status === 'active' || db.club.status === 'canceled') && !!db.club.periodEnd && Date.parse(db.club.periodEnd) > Date.now();
    return active ? (db.planLevel === 'pro' ? 'pro' : 'base') : 'free';
  };
  const insuranceGuard = (stageId: string) => {
    needSession();
    if (demoLevel() !== 'pro') throw new Error('PRO_REQUIRED');
    const stage = db.stages.find((s) => s.id === stageId);
    if (!stage) throw new Error('STAGE_NOT_FOUND');
    const phase = stagePhase(stage);
    if (phase === 'open') throw new Error('INSURANCE_STAGE_OPEN');
    if (phase !== 'locked') throw new Error('INSURANCE_TOO_LATE');
    const t = db.tournaments.find((x) => x.id === stage.tournament_id)!;
    if (!db.entries[t.id]) throw new Error('INSURANCE_NO_PICKS');
    const used = (db.insurance ?? []).filter((x) => x.season_id === (t.season_id ?? '')).length;
    if (used >= 1) throw new Error('INSURANCE_LIMIT');
    return { stage, t, used };
  };
  const entryFor = (tid: string) => (db.entries[tid] ??= { swiss: [], playoffs: [], bonus: [] });
  const stageLocked = stageClosed;

  const demoStageReady = (s: Stage) =>
    s.kind === 'swiss'
      ? db.stageTeams.filter((x) => x.stage_id === s.id).length === s.team_count
      : db.matches.filter((m) => m.stage_id === s.id && m.round === 1).every((m) => m.team_a && m.team_b);
  const demoResultsComplete = (s: Stage) =>
    s.kind === 'swiss'
      ? db.swissResults.filter((r) => r.stage_id === s.id).length === s.team_count
      : db.matches.filter((m) => m.stage_id === s.id).every((m) => m.winner);

  // ----------------------------------------------------------- демо-расчёты профиля
  const teamById = (id: string) => db.teams.find((t) => t.id === id);
  const seasonOf = (t: Tournament) => db.seasons.find((x) => x.id === t.season_id) ?? db.seasons[0];

  const bundleOf = (tournament: Tournament): TournamentBundle => {
    const stages = db.stages.filter((s) => s.tournament_id === tournament.id).sort((a, b) => a.ord - b.ord);
    const ids = stages.map((s) => s.id);
    return {
      tournament,
      stages,
      stageTeams: db.stageTeams.filter((st) => ids.includes(st.stage_id)).sort((a, b) => (a.seed ?? 0) - (b.seed ?? 0)),
      swissResults: db.swissResults.filter((r) => ids.includes(r.stage_id)),
      matches: db.matches.filter((m) => ids.includes(m.stage_id)).sort((a, b) => a.round - b.round || a.slot - b.slot),
      swissMatches: db.swissMatches.filter((m) => ids.includes(m.stage_id)).sort((a, b) => a.round - b.round || a.ord - b.ord),
      questions: db.questions
        .filter((q) => q.tournament_id === tournament.id)
        .sort((a, b) => a.ord - b.ord)
        .map((q) => ({ ...q, options: db.options.filter((o) => o.question_id === q.id).sort((a, b) => a.ord - b.ord) })),
    };
  };
  const NO_PICKS = { swiss: [], playoffs: [], bonus: [] };
  const coinFor = (t: Tournament) => coinOf(bundleOf(t), (db.session && db.entries[t.id]) || NO_PICKS, seasonOf(t), stageStarted);

  const demoHistory = (): PickemHistoryRow[] =>
    Object.entries(db.entries)
      .map(([tid, e]) => {
        const t = db.tournaments.find((x) => x.id === tid);
        if (!t) return null;
        const se = seasonOf(t);
        const stages = db.stages.filter((st) => st.tournament_id === tid).sort((a, b) => a.ord - b.ord);
        const states = pickStates(bundleOf(t), e, se, stageStarted);
        const hist: PickemStageHistory[] = stages.map((st) => {
          const mine = states.filter((p) => p.stage_id === st.id);
          const ok = mine.filter((p) => p.state === 'hit');
          return { stage_id: st.id, ord: st.ord, name: st.name, kind: st.kind, status: st.status, lock_at: st.lock_at,
            slots: st.kind === 'swiss' ? st.slots_30 + st.slots_adv + st.slots_03 : db.matches.filter((m) => m.stage_id === st.id).length,
            picks: mine.length, decided: ok.length + mine.filter((p) => p.state === 'miss').length, correct: ok.length, points: ok.reduce((n, p) => n + p.value, 0) };
        });
        const qs = e.bonus.map((b) => ({ b, q: db.questions.find((q) => q.id === b.question_id) }));
        const bOk = qs.filter(({ b, q }) => q && !q.is_void && q.correct_option_id === b.option_id);
        const row: PickemHistoryRow = {
          entry_id: `demo-${tid}`, tournament_id: tid, slug: t.slug, name: t.name, status: t.status, format: t.format, is_vip: t.is_vip,
          starts_at: t.starts_at, ends_at: t.ends_at, updated_at: t.starts_at, settled: false,
          raw_points: null, season_points: null, multiplier: null, correct_slots: null, total_slots: null, mistakes: null, effective_mistakes: null,
          shield_used: false, is_club: null, pool: null, prize_cents: 0, stages: hist,
          bonus: { answered: e.bonus.length, correct: bOk.length, points: bOk.reduce((n, { q }) => n + (q?.points ?? 0), 0) * se.bonus_multiplier },
        };
        return row;
      })
      .filter((x): x is PickemHistoryRow => !!x && (x.stages.some((s) => s.picks > 0) || x.bonus.answered > 0))
      .sort((a, b) => b.starts_at.localeCompare(a.starts_at));

  const demoStagePicks = (stageId: string): StagePickDetail => {
    const st = db.stages.find((x) => x.id === stageId);
    if (!st) throw new Error('STAGE_NOT_FOUND');
    const e = db.entries[st.tournament_id] ?? { swiss: [], playoffs: [], bonus: [] };
    const tm = (id: string) => teamById(id) ?? { name: '?', tag: '?', color: '#888' };
    const order = { '3-0': 1, advance: 2, '0-3': 3 } as const;
    const tour = db.tournaments.find((x) => x.id === st.tournament_id)!;
    const states = pickStates(bundleOf(tour), e, seasonOf(tour), stageStarted).filter((p) => p.stage_id === stageId);
    const verdict = (own?: { state: string }) => (own?.state === 'hit' ? true : own?.state === 'miss' ? false : null);
    return {
      stage: { id: st.id, name: st.name, kind: st.kind, status: st.status, lock_at: st.lock_at },
      swiss: e.swiss
        .filter((p) => p.stage_id === stageId)
        .map((p) => {
          const actual = db.swissResults.find((r) => r.stage_id === stageId && r.team_id === p.team_id)?.bucket ?? null;
          const t = tm(p.team_id);
          return { team_id: p.team_id, team: t.name, tag: t.tag, color: t.color, bucket: p.bucket, actual, correct: verdict(states.find((x) => x.team_id === p.team_id)) };
        })
        .sort((a, b) => order[a.bucket] - order[b.bucket] || a.team.localeCompare(b.team)),
      playoffs: e.playoffs
        .map((p) => ({ p, m: db.matches.find((m) => m.id === p.match_id && m.stage_id === stageId) }))
        .filter((x): x is { p: PlayoffPick; m: PlayoffMatch } => !!x.m)
        .map(({ p, m }) => {
          const t = tm(p.team_id);
          return { match_id: m.id, round: m.round, slot: m.slot, team_id: p.team_id, team: t.name, tag: t.tag, color: t.color,
            winner_id: m.winner, winner: m.winner ? tm(m.winner).name : null, score_a: m.score_a, score_b: m.score_b,
            correct: verdict(states.find((x) => x.match_id === m.id)) };
        })
        .sort((a, b) => a.round - b.round || a.slot - b.slot),
    };
  };

  const demoAccount = (): AccountSummary => {
    const tier = tierFor(db.club.streak);
    const me = LEADERS.findIndex(([u]) => u === 'demo_player');
    const [, , points, tournaments, perfect] = LEADERS[me];
    const accuracy = Math.round((52 + points / 13 + perfect * 3) * 10) / 10;
    const plan = [...db.plans].sort((a, b) => a.sort - b.sort).find((p) => p.is_active && (p.level === 'pro') === (db.planLevel === 'pro'));
    const flagged = false;
    const status: VerificationStatus = flagged ? 'flagged' : !db.steamId || !db.payoutAccounts.length ? 'incomplete' : 'pending';
    return {
      user_id: 'demo-user', username: 'demo_player', avatar_url: null, created_at: db.club.startedAt,
      membership: { status: db.club.status, streak_months: db.club.streak, period_end: db.club.periodEnd, canceled_at: null, auto_renew: db.club.autoRenew ?? db.club.status === 'active' },
      club_active: db.club.status === 'active' || db.club.status === 'canceled', tier,
      plan: plan ? { title: plan.title, price_cents: plan.price_cents, currency: plan.currency, period_months: plan.period_months } : null,
      wallet: { available_cents: 0, held_cents: 0, lifetime_won_cents: 0 },
      season: { id: db.seasons[0].id, name: db.seasons[0].name, rank: me + 1, points, accuracy_pct: accuracy, tournaments, perfect, prize_cents: 0, players: LEADERS.length },
      career: { tournaments, accuracy_pct: accuracy, perfect, shields_used: 0, prize_cents: 0 },
      verification: { steam_id: db.steamId, steam_verified: false, payout_accounts: db.payoutAccounts.length, flags: 0, status },
      payout_accounts: [...db.payoutAccounts],
    };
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
      return delay(bundleOf(tournament));
    },
    async listTeams() {
      return delay([...db.teams].sort((a, b) => a.name.localeCompare(b.name)));
    },
    async getPool(tid) {
      // демо-витрина той же формулы, что и сервер: floor(N × вклад × RTP) + перенос
      const t = db.tournaments.find((x) => x.id === tid)!;
      const e = db.entries[tid];
      const me = db.session && e && (e.swiss.length || e.playoffs.length) && (db.club.status === 'active' || db.club.status === 'canceled') ? 1 : 0;
      const vip = (t.is_vip ? 36 : 1183) + me;
      const gross = vip * t.vip_entry_contribution_cents;
      const pool = Math.floor((gross * t.rtp_bps) / 10000);
      const total = pool + t.carryover_in_cents;
      const pcts = t.tier_pcts ?? DEFAULT_TIER_PCTS;
      const dist = tierDistribution(pool, t.carryover_in_cents, pcts);
      const grand = dist.tiers[0].total_cents;
      const master = dist.tiers[1].total_cents;
      return delay({
        tier_pool_cents: pool, jackpot_cents: grand, tiers: dist.tiers, tier_pcts: pcts, five_error_bonus_points: t.five_error_bonus_points ?? 250,
        vip_entrants: vip, entry_contribution_cents: t.vip_entry_contribution_cents, gross_cents: gross, rtp_bps: t.rtp_bps,
        carryover_cents: t.carryover_in_cents, carryover_enabled: t.carryover_enabled, carryover_out_cents: t.carryover_out_cents,
        base_cents: t.carryover_in_cents, contributions_cents: total - t.carryover_in_cents, total_cents: total, grand_cents: grand, master_cents: master,
        season_share_cents: dist.remainder_cents, grand_pct: pcts[0], master_pct: pcts[1],
        entries: vip + 101, settled: !!t.settled_at, grand_winners: 0, master_winners: 0,
      });
    },
    async listSeasons() {
      return delay([...db.seasons]);
    },
    async leaderboard() {
      const rows: LeaderRow[] = LEADERS.map(([username, tier, points, tournaments, perfect], i) => ({
        rank: i + 1, user_id: username === 'demo_player' ? 'demo-user' : `u-${i}`, username, avatar_url: null, tier, gold_frame: tier === 'legend', points, tournaments, perfect,
        accuracy_pct: Math.round((52 + points / 13 + perfect * 3) * 10) / 10, prize_cents: Math.max(0, Math.round(points * 14 + perfect * 4200 - 2600)) * 10,
      }));
      return delay(rows);
    },
    async liveScore(tid, leagueId) {
      const t = db.tournaments.find((x) => x.id === tid);
      if (!t) throw new Error('TOURNAMENT_NOT_FOUND');
      const league = leagueId ? (db.leagues ?? []).find((l) => l.id === leagueId) : null;
      if (leagueId && !league?.members.includes(db.session?.userId ?? '')) throw new Error('LEAGUE_NOT_FOUND');
      const b = bundleOf(t);
      const started = b.stages.filter(stageStarted);
      if (!started.length) return delay({ phase: 'before' as const, players: 0, rows: [], me: null });
      const strength = (id: string) => db.teams.findIndex((x) => x.id === id);
      // соперники витрины: в реальной базе это прогнозы игроков
      const all = LEADERS.map(([username], i) => {
        const user_id = username === 'demo_player' ? 'demo-user' : `u-${i}`;
        const entry = user_id === 'demo-user' ? (db.entries[tid] ?? NO_PICKS) : { ...rivalPicks(b, started, strength, i), bonus: [] };
        return { user_id, username, score: liveScore(b, entry, seasonOf(t), stageStarted), coin: coinOf(b, entry, seasonOf(t), stageStarted).level };
      }).filter((x) => x.score && (!league || league.members.includes(x.user_id)));
      const rows: LiveRow[] = all.map(({ user_id, username, score, coin }) => ({
        rank: 1 + all.filter((x) => x.score!.points > score!.points || (x.score!.points === score!.points && x.score!.correct > score!.correct)).length,
        user_id, username, avatar_url: null, points: score!.points, correct: score!.correct, alive: score!.alive, missed: score!.missed, coin,
      }));
      rows.sort((x, y) => x.rank - y.rank || y.alive - x.alive || x.username.localeCompare(y.username));
      const mine = db.session ? rows.find((r) => r.user_id === 'demo-user') : undefined;
      const max = all.find((x) => x.user_id === 'demo-user')?.score?.max_points ?? 0;
      return delay({
        phase: t.settled_at ? ('final' as const) : ('live' as const), players: rows.length, rows,
        me: mine ? { rank: mine.rank, points: mine.points, max_points: max, correct: mine.correct, alive: mine.alive, missed: mine.missed } : null,
      });
    },
    async getCoin(tid) {
      const t = db.tournaments.find((x) => x.id === tid);
      if (!t) throw new Error('TOURNAMENT_NOT_FOUND');
      return delay(coinFor(t));
    },
    async myCoins() {
      if (!db.session) return delay([]);
      return delay(
        db.tournaments.filter((t) => db.entries[t.id]).sort((a, b) => b.starts_at.localeCompare(a.starts_at)).map(coinFor).filter((x) => x.level),
      );
    },
    async listPlans() {
      // тариф Pro (миграция 0016) — добавляется и в уже сохранённую демо-базу
      if (!db.plans.some((p) => p.code === 'club-pro')) {
        db.plans.push({ id: uuid(), code: 'club-pro', title: 'Pro · месяц', price_cents: 5000, currency: 'USD', period_months: 1, is_active: true, sort: 2, level: 'pro', auto_renew: true });
        commit();
      }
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
        steam_id: db.steamId, steam_verified: false, auto_renew: db.club.autoRenew ?? db.club.status === 'active',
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
      if (stagePhase(stage) === 'upcoming') throw new Error('STAGE_NOT_READY');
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
    async listPaymentMethods() {
      db.paymentMethods ??= demoPaymentMethods();
      return delay([...db.paymentMethods].sort((a, b) => a.sort - b.sort));
    },
    async getPaymentIntent(id) {
      return delay((db.payments ?? []).find((p) => p.id === id) ?? null);
    },
    async startCheckout(planCode, methodCode) {
      needSession();
      db.paymentMethods ??= demoPaymentMethods();
      const plan = db.plans.find((p) => p.code === planCode && p.is_active);
      if (!plan) throw new Error('PLAN_NOT_FOUND');
      const method = db.paymentMethods.find((m) => m.code === methodCode);
      if (!method?.is_enabled) throw new Error('PAYMENT_METHOD_UNAVAILABLE');
      (db.payments ??= []).unshift({
        id: uuid(), method_code: method.code, amount_cents: plan.price_cents, currency: plan.currency, status: 'paid',
        provider: 'demo', provider_ref: null, failure: null, created_at: new Date().toISOString(), plan_title: plan.title, username: 'demo',
      });
      db.payments = db.payments.slice(0, 50);
      // демо-«оплата»: продлевает выслугу на месяц, без денег
      const continuous = db.club.status === 'active';
      db.club = {
        status: 'active', streak: continuous ? db.club.streak + 1 : 1,
        periodEnd: new Date(Date.now() + 30 * DAY).toISOString(), startedAt: continuous ? db.club.startedAt : new Date().toISOString(),
        autoRenew: plan.auto_renew !== false && !!method.recurring,
      };
      db.planLevel = plan.level === 'pro' ? 'pro' : 'base';
      commit();
      return delay(null);
    },
    async cancelSubscription() {
      needSession();
      if (db.club.status !== 'active') throw new Error('NO_ACTIVE_SUBSCRIPTION');
      db.club = { ...db.club, status: 'canceled', streak: 0, startedAt: null, autoRenew: false };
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
    async getQuarterDraw() {
      const cur = [...db.quarters].filter((q) => q.status === 'scheduled').sort((a, b) => a.starts_at.localeCompare(b.starts_at))[0];
      const last = [...db.quarters].filter((q) => q.status === 'settled').sort((a, b) => b.ends_at.localeCompare(a.ends_at))[0];
      const d = cur ?? last;
      if (!d) return delay({ draw: null, me: null, last: null });
      const live = !!cur && cupLive(cur);
      const vip = db.club.status === 'active' || db.club.status === 'canceled';
      return delay({
        draw: quarterView(d),
        // демо-игрок: лучший результат квартала — 2 ошибки, до Кубка не хватает одной
        me: db.session ? { is_vip: vip, best_errors: live && vip ? 2 : null, results: live && vip ? 1 : 0, qualified: false, est_share_cents: 0, award_cents: null } : null,
        last: last && last.id !== d.id ? { id: last.id, title: last.title, winners: last.winners, paid_cents: last.paid_cents, rolled_cents: last.rolled_cents, settled_at: last.settled_at! } : null,
      });
    },

    // ----------------------------------------------------------- аккаунт (демо повторяет серверные _account_summary/_pickem_history)
    async getMyAccount() {
      if (!db.session) return delay(null);
      return delay(demoAccount());
    },
    // ---- тариф Pro (демо: та же логика проверок, что в RPC 0016)
    async getMySubscription() {
      if (!db.session) return delay(null);
      const level = demoLevel();
      const season = db.seasons[0]?.id ?? null;
      const used = (db.insurance ?? []).filter((x) => x.season_id === season);
      const state: SubscriptionState = {
        plan: level,
        status: level === 'free' ? 'none' : db.club.status === 'active' ? 'active' : 'canceled',
        renews_at: db.club.periodEnd,
        auto_renew: level !== 'free' && (db.club.autoRenew ?? db.club.status === 'active'),
        cancel_at_period_end: level !== 'free' && !(db.club.autoRenew ?? db.club.status === 'active'),
        season_id: season,
        insurance_limit: level === 'pro' ? 1 : 0,
        insurance_used: used.length,
        insurance_log: used.map(({ id, tournament, stage, kind, detail, used_at }) => ({ id, tournament, stage, kind, detail, used_at })),
        leagues_owned: (db.leagues ?? []).filter((l) => l.owner_id === db.session!.userId).length,
        max_leagues: level === 'pro' ? null : level === 'base' ? 1 : 0,
      };
      return delay(state);
    },
    async cancelAutoRenew() {
      needSession();
      if (db.club.status !== 'active') throw new Error('NO_ACTIVE_SUBSCRIPTION');
      db.club = { ...db.club, autoRenew: false };
      commit();
    },
    async applyInsuranceSwiss(stageId, teamA, teamB) {
      const { stage, t, used } = insuranceGuard(stageId);
      const e = db.entries[t.id];
      const a = e?.swiss.find((p) => p.stage_id === stageId && p.team_id === teamA);
      const b2 = e?.swiss.find((p) => p.stage_id === stageId && p.team_id === teamB);
      if (!a || !b2 || a.bucket === b2.bucket) throw new Error('INSURANCE_BAD_PICK');
      for (const team of [teamA, teamB]) {
        const ms = db.swissMatches.filter((m) => m.stage_id === stageId && m.winner && (m.team_a === team || m.team_b === team));
        const w = ms.filter((m) => m.winner === team).length;
        if (w >= 3 || ms.length - w >= 3) throw new Error('INSURANCE_TEAM_DECIDED');
      }
      const tmp = a.bucket;
      a.bucket = b2.bucket;
      b2.bucket = tmp;
      (db.insurance ??= []).push({ id: uuid(), season_id: t.season_id ?? '', tournament: t.name, stage: stage.name, kind: 'swiss', detail: { team_a: teamA, team_b: teamB }, used_at: new Date().toISOString() });
      commit();
      return delay({ used: used + 1, limit: 1 });
    },
    async applyInsurancePlayoff(matchId, teamId) {
      const m = db.matches.find((x) => x.id === matchId);
      if (!m) throw new Error('BAD_PAYLOAD');
      const { stage, t, used } = insuranceGuard(m.stage_id);
      if (m.winner) throw new Error('INSURANCE_TEAM_DECIDED');
      if (!m.team_a || !m.team_b || ![m.team_a, m.team_b].includes(teamId)) throw new Error('INSURANCE_BAD_PICK');
      const pick = db.entries[t.id]?.playoffs.find((p) => p.match_id === matchId);
      if (!pick || pick.team_id === teamId) throw new Error('INSURANCE_BAD_PICK');
      const from = pick.team_id;
      pick.team_id = teamId;
      (db.insurance ??= []).push({ id: uuid(), season_id: t.season_id ?? '', tournament: t.name, stage: stage.name, kind: 'playoffs', detail: { match: matchId, from, to: teamId }, used_at: new Date().toISOString() });
      commit();
      return delay({ used: used + 1, limit: 1 });
    },
    async teamForm(teamIds) {
      if (demoLevel() !== 'pro') throw new Error('PRO_REQUIRED');
      const games = [
        ...db.swissMatches.filter((m) => m.winner).map((m) => ({ a: m.team_a, b: m.team_b, w: m.winner!, at: `${db.stages.find((s) => s.id === m.stage_id)?.lock_at ?? ''}#${String(m.round).padStart(2, '0')}` })),
        ...db.matches.filter((m) => m.winner && m.team_a && m.team_b).map((m) => ({ a: m.team_a!, b: m.team_b!, w: m.winner!, at: db.stages.find((s) => s.id === m.stage_id)?.lock_at ?? '' })),
      ];
      const out: Record<string, TeamForm> = {};
      for (const id of teamIds) {
        const g = games.filter((x) => x.a === id || x.b === id).sort((x, y) => (y.at > x.at ? 1 : -1));
        const wins = g.filter((x) => x.w === id).length;
        out[id] = { played: g.length, wins, winrate: g.length ? Math.round((100 * wins) / g.length) : null, last: g.length ? g.slice(0, 5).map((x) => (x.w === id ? 'W' : 'L')) : null };
      }
      return delay(out);
    },
    async pickDistribution(stageId) {
      if (demoLevel() !== 'pro') throw new Error('PRO_REQUIRED');
      const stage = db.stages.find((s) => s.id === stageId);
      if (!stage) throw new Error('STAGE_NOT_FOUND');
      // демо-витрина: доли выводятся из посева команды (в реальной базе — из прогнозов игроков)
      const hash = (s: string) => [...s].reduce((h, c) => (h * 33 + c.charCodeAt(0)) >>> 0, 7);
      if (stage.kind === 'swiss') {
        const teams: Record<string, any> = {};
        for (const st of db.stageTeams.filter((x) => x.stage_id === stageId)) {
          const seed = st.seed ?? 8;
          const j = hash(st.team_id + stageId) % 9;
          const c30 = Math.max(1, Math.min(70, 52 - seed * 4 + j));
          const c03 = Math.max(1, Math.min(70, seed * 4 - 20 + j));
          const t30 = Math.max(0, Math.min(80, c30 + (seed <= 4 ? 8 : -6)));
          const t03 = Math.max(0, Math.min(80, c03 + (seed >= 12 ? 8 : -6)));
          teams[st.team_id] = { community: { '3-0': c30, advance: Math.max(0, 100 - c30 - c03), '0-3': c03 }, top: { '3-0': t30, advance: Math.max(0, 100 - t30 - t03), '0-3': t03 } };
        }
        return delay({ kind: 'swiss' as const, community_n: 1183, top_n: 100, teams });
      }
      const matches: Record<string, Record<string, { community: number; top: number }>> = {};
      for (const m of db.matches.filter((x) => x.stage_id === stageId && x.team_a && x.team_b)) {
        const c = 35 + (hash(m.id) % 31);
        const tp = Math.max(5, Math.min(95, c + ((hash(m.id + 'top') % 21) - 10)));
        matches[m.id] = { [m.team_a!]: { community: c, top: tp }, [m.team_b!]: { community: 100 - c, top: 100 - tp } };
      }
      return delay({ kind: 'playoffs' as const, community_n: 1183, top_n: 100, matches });
    },
    async proFlags(userIds) {
      return delay(new Set(userIds.filter((u) => (u === 'demo-user' ? demoLevel() === 'pro' : demoIsPro(u)))));
    },
    async proLeaderboard(seasonId) {
      const all = await api.leaderboard(seasonId);
      const pros = all.filter((r) => (r.user_id === 'demo-user' ? demoLevel() === 'pro' : demoIsPro(r.user_id))).map((r, i) => ({ ...r, rank: i + 1 }));
      const isPro = demoLevel() === 'pro';
      const me = pros.find((r) => r.user_id === 'demo-user');
      return delay({ rows: isPro ? pros : pros.slice(0, 3), preview: !isPro, prize_note: null, me: isPro && me ? { rank: me.rank, user_id: me.user_id, points: me.points } : null });
    },
    async myLeagues() {
      if (!db.session) return delay([]);
      const uid = db.session.userId;
      return delay(
        (db.leagues ?? []).filter((l) => l.members.includes(uid)).map((l) => ({
          id: l.id, name: l.name, is_private: l.is_private, scoring: l.scoring, invite_code: l.invite_code, created_at: l.created_at,
          is_owner: l.owner_id === uid, owner: l.owner_id === uid ? 'demo_player' : l.owner_id, members: l.members.length,
        })),
      );
    },
    async createLeague(name, isPrivate, scoring) {
      needSession();
      const uid = db.session!.userId;
      const level = demoLevel();
      if (level === 'free') throw new Error('LEAGUES_NEED_SUBSCRIPTION');
      const owned = (db.leagues ?? []).filter((l) => l.owner_id === uid).length;
      if (level === 'base' && owned >= 1) throw new Error('LEAGUE_LIMIT_BASE');
      if (level === 'base' && (scoring !== 'points' || !isPrivate)) throw new Error('PRO_REQUIRED');
      if (name.trim().length < 3) throw new Error('BAD_PAYLOAD');
      const code = uuid().replace(/-/g, '').slice(0, 8).toUpperCase();
      // демо: в лигу сразу «вступают» несколько игроков витрины
      const l = { id: uuid(), owner_id: uid, name: name.trim(), is_private: isPrivate, scoring, invite_code: code, created_at: new Date().toISOString(), members: [uid, 'u-0', 'u-3', 'u-5', 'u-8'] };
      (db.leagues ??= []).push(l);
      commit();
      return delay({ id: l.id, invite_code: code });
    },
    async joinLeague(code) {
      needSession();
      const l = (db.leagues ?? []).find((x) => x.invite_code === code.trim().toUpperCase());
      if (!l) throw new Error('LEAGUE_NOT_FOUND');
      if (!l.members.includes(db.session!.userId)) l.members.push(db.session!.userId);
      commit();
      return delay({ id: l.id, name: l.name });
    },
    async leaveLeague(id) {
      needSession();
      const uid = db.session!.userId;
      const l = (db.leagues ?? []).find((x) => x.id === id);
      if (!l) return;
      if (l.owner_id === uid) db.leagues = (db.leagues ?? []).filter((x) => x.id !== id);
      else l.members = l.members.filter((m) => m !== uid);
      commit();
    },
    async leagueStandings(id) {
      const l = (db.leagues ?? []).find((x) => x.id === id);
      if (!l) throw new Error('LEAGUE_NOT_FOUND');
      const all = await api.leaderboard(db.seasons[0]?.id ?? '');
      const rows: LeagueRow[] = l.members.map((uid) => {
        const r = all.find((x) => x.user_id === uid);
        return {
          rank: 0, user_id: uid, username: r?.username ?? 'demo_player', points: r?.points ?? 0, accuracy_pct: r?.accuracy_pct ?? null,
          perfect: r?.perfect ?? 0, tournaments: r?.tournaments ?? 0, is_pro: uid === 'demo-user' ? demoLevel() === 'pro' : demoIsPro(uid), is_me: uid === db.session?.userId,
        };
      });
      const key = (r: LeagueRow) => (l.scoring === 'accuracy' ? r.accuracy_pct ?? 0 : l.scoring === 'perfect' ? r.perfect : r.points);
      rows.sort((a, b) => key(b) - key(a) || b.points - a.points).forEach((r, i) => (r.rank = i + 1));
      return delay({ league: { id: l.id, name: l.name, scoring: l.scoring, is_private: l.is_private }, rows });
    },
    async listSupportTickets(all = false) {
      db = load(); // демо: оператор мог ответить из другой вкладки
      if (!db.session) return delay([]);
      const rows = (db.tickets ?? []).filter((t) => all || t.user_id === db.session!.userId);
      return delay([...rows].sort((a, b) => (all ? Number(a.status === 'closed') - Number(b.status === 'closed') || Number(b.priority) - Number(a.priority) : 0) || (b.updated_at > a.updated_at ? 1 : -1)));
    },
    async createSupportTicket(subject, body) {
      needSession();
      if (subject.trim().length < 3 || !body.trim()) throw new Error('BAD_PAYLOAD');
      const mine = (db.tickets ?? []).filter((t) => t.user_id === db.session!.userId);
      if (mine.filter((t) => t.status !== 'closed').length >= 5) throw new Error('SUPPORT_LIMIT');
      const now = new Date().toISOString();
      const priority = demoLevel() === 'pro';
      const t: SupportTicket = {
        id: uuid(), subject: subject.trim().slice(0, 120), status: 'open', priority, plan: demoLevel(), created_at: now, updated_at: now,
        user_id: db.session!.userId, username: 'demo_player', messages: [{ id: uuid(), is_staff: false, body: body.trim().slice(0, 4000), created_at: now }],
      };
      (db.tickets ??= []).unshift(t);
      commit();
      return delay({ id: t.id, priority });
    },
    async replySupportTicket(id, body, asStaff) {
      needSession();
      const t = (db.tickets ?? []).find((x) => x.id === id);
      if (!t || !body.trim()) throw new Error('SUPPORT_NOT_FOUND');
      // демо-игрок одновременно админ: ответ из админки помечается как ответ поддержки
      const staff = !!asStaff;
      if (staff) db.operatorSeen = Date.now();
      const now = new Date().toISOString();
      t.messages.push({ id: uuid(), is_staff: staff, body: body.trim().slice(0, 4000), created_at: now });
      t.status = staff ? 'answered' : 'open';
      t.updated_at = now;
      commit();
    },
    async closeSupportTicket(id) {
      const t = (db.tickets ?? []).find((x) => x.id === id);
      if (!t) throw new Error('SUPPORT_NOT_FOUND');
      t.status = 'closed';
      t.updated_at = new Date().toISOString();
      commit();
    },
    async supportChatSend(body, ticketId, guest) {
      const text = body.trim().slice(0, 4000);
      if (!text) throw new Error('BAD_PAYLOAD');
      const uid = db.session?.userId ?? null;
      if (!uid && !(guest?.email && guest.token)) throw new Error('GUEST_EMAIL_REQUIRED');
      const now = new Date().toISOString();
      if (ticketId) {
        const t = (db.tickets ?? []).find((x) => x.id === ticketId && (uid ? x.user_id === uid : x.guest_token === guest?.token));
        if (!t) throw new Error('SUPPORT_NOT_FOUND');
        if (t.status === 'closed') throw new Error('SUPPORT_CLOSED');
        t.messages.push({ id: uuid(), is_staff: false, body: text, created_at: now });
        t.status = 'open';
        t.updated_at = now;
        commit();
        return delay({ id: t.id, priority: t.priority });
      }
      const priority = !!uid && demoLevel() === 'pro';
      const t = {
        id: uuid(), subject: text.replace(/\s+/g, ' ').slice(0, 80), status: 'open' as const, priority, plan: uid ? demoLevel() : 'free',
        created_at: now, updated_at: now, user_id: uid, username: uid ? 'demo_player' : guest!.email, guest: !uid, email: uid ? db.session!.email : guest!.email,
        source: 'chat' as const, guest_token: uid ? undefined : guest!.token, messages: [{ id: uuid(), is_staff: false, body: text, created_at: now }],
      };
      (db.tickets ??= []).unshift(t);
      commit();
      return delay({ id: t.id, priority });
    },
    async supportGuestList(token) {
      db = load(); // демо: оператор мог ответить из другой вкладки
      return delay((db.tickets ?? []).filter((t) => t.guest_token === token));
    },
    async supportGuestClose(token, ticketId) {
      const t = (db.tickets ?? []).find((x) => x.id === ticketId && x.guest_token === token);
      if (!t) throw new Error('SUPPORT_NOT_FOUND');
      t.status = 'closed';
      commit();
    },
    async supportStatus() {
      return delay({ online: !!db.operatorSeen && Date.now() - db.operatorSeen < 120_000 });
    },
    async supportHeartbeat() {
      db.operatorSeen = Date.now();
      commit();
    },
    subscribeSupport(cb) {
      // демо: другая вкладка (админка) пишет в localStorage — ловим событие storage
      const on = (e: StorageEvent) => {
        if (e.key === KEY) {
          db = load();
          cb();
        }
      };
      window.addEventListener('storage', on);
      return () => window.removeEventListener('storage', on);
    },
    async devSetPlan(level) {
      needSession();
      db.planLevel = level;
      if (level === 'free') db.club = { ...db.club, status: 'expired', autoRenew: false };
      else if (db.club.status !== 'active') db.club = { ...db.club, status: 'active', streak: Math.max(1, db.club.streak), periodEnd: new Date(Date.now() + 30 * DAY).toISOString(), autoRenew: true };
      commit();
    },
    async getMyPickemHistory() {
      needSession();
      return delay(demoHistory());
    },
    async getMyStagePicks(stageId) {
      needSession();
      return delay(demoStagePicks(stageId));
    },
    async getMyFinanceHistory() {
      needSession();
      // в демо деньги не начисляются — история пуста, как и баланс
      return delay({ withdrawals: [], ledger: [] });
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
      async syncRanking() {
        // в демо рейтинг не скачивается: показываем снимок
        const now = new Date().toISOString();
        return delay({
          phase: 'idle' as const, file_date: VALVE_DATE, checked_at: now, updated_at: now, error: null, auto: true,
          missing: db.teams.filter((t) => t.world_rank == null).map((t) => t.name).sort(), names: db.teams.filter((t) => t.world_rank != null).map((t) => t.name).sort(),
        });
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
          ends_at: new Date(starts + 11 * DAY).toISOString(), base_prize_cents: 0, grand_pool_pct: 40, master_pool_pct: 25, tier_pcts: [...DEFAULT_TIER_PCTS], five_error_bonus_points: 250,
          is_vip: false, settled_at: null, slug: `t-${Date.now()}`, name: 'Новый турнир', starts_at: new Date(starts).toISOString(),
          third_place: false, format: 'major', playoff_size: 8, vip_entry_contribution_cents: 400, rtp_bps: 9000, carryover_enabled: true,
          carryover_in_cents: 0, carryover_out_cents: 0, ...t,
        } as Tournament;
        db.tournaments.push(row);
        const { stages, matches } = createStructure(row, 'draft');
        db.stages.push(...stages);
        db.matches.push(...matches);
        commit();
        return row;
      },
      async deleteTournament(id) {
        const sids = db.stages.filter((s) => s.tournament_id === id).map((s) => s.id);
        db.tournaments = db.tournaments.filter((t) => t.id !== id);
        db.stages = db.stages.filter((s) => s.tournament_id !== id);
        db.stageTeams = db.stageTeams.filter((s) => !sids.includes(s.stage_id));
        db.matches = db.matches.filter((m) => !sids.includes(m.stage_id));
        db.swissMatches = db.swissMatches.filter((m) => !sids.includes(m.stage_id));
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
      async setStage(stageId, status, lockAt) {
        // зеркало admin_set_stage
        const s = db.stages.find((x) => x.id === stageId);
        if (!s) throw new Error('STAGE_NOT_FOUND');
        if (lockAt) s.lock_at = lockAt;
        if (status === 'open' && !demoStageReady(s)) throw new Error('STAGE_NOT_READY');
        if (status === 'open' && Date.parse(s.lock_at) <= Date.now()) throw new Error('LOCK_IN_PAST');
        if (status === 'settled' && !demoResultsComplete(s)) throw new Error('STAGE_RESULTS_INCOMPLETE');
        s.status = status;
        commit();
      },
      async advanceStage(stageId, invited, nextLockAt, openNext) {
        // зеркало advance_tournament_stage
        const s = db.stages.find((x) => x.id === stageId);
        if (!s) throw new Error('STAGE_NOT_FOUND');
        if (Date.now() < Date.parse(s.lock_at) && s.status !== 'locked') throw new Error('STAGE_NOT_LOCKED');
        if (!demoResultsComplete(s)) throw new Error('STAGE_RESULTS_INCOMPLETE');
        const next = db.stages.filter((x) => x.tournament_id === s.tournament_id && x.ord > s.ord).sort((a, b) => a.ord - b.ord)[0];
        if (next && s.kind !== 'swiss') throw new Error('ADVANCE_FROM_PLAYOFFS');
        const seedOf = (id: string) => db.stageTeams.find((x) => x.stage_id === s.id && x.team_id === id)?.seed ?? 99;
        const adv = db.swissResults
          .filter((r) => r.stage_id === s.id && (r.bucket === '3-0' || r.bucket === 'advance'))
          .sort((a, b) => Number(b.bucket === '3-0') - Number(a.bucket === '3-0') || seedOf(a.team_id) - seedOf(b.team_id))
          .map((r) => r.team_id);
        if (invited.some((x) => adv.includes(x))) throw new Error('INVITED_ALREADY_ADVANCED');
        const ids = [...adv, ...invited];
        if (next) {
          if (next.kind === 'swiss') {
            if (ids.length !== next.team_count) throw new Error('NEXT_STAGE_SIZE');
            db.stageTeams = [...db.stageTeams.filter((x) => x.stage_id !== next.id), ...ids.map((team_id, i) => ({ stage_id: next.id, team_id, seed: i + 1 }))];
          } else {
            const first = db.matches.filter((m) => m.stage_id === next.id && m.round === 1).sort((a, b) => a.slot - b.slot);
            if (ids.length !== first.length * 2) throw new Error('NEXT_STAGE_SIZE');
            first.forEach((m, k) => Object.assign(m, { team_a: ids[k], team_b: ids[ids.length - 1 - k], winner: null, score_a: null, score_b: null }));
          }
          if (nextLockAt) next.lock_at = nextLockAt;
          if (openNext) {
            if (Date.parse(next.lock_at) <= Date.now()) throw new Error('LOCK_IN_PAST');
            next.status = 'open';
          }
        }
        s.status = 'settled';
        commit();
        return { next: next?.id ?? null, advanced: adv.length, invited: invited.length };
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
        for (;;) {
          const next = db.matches.find((x) => x.stage_id === m.stage_id && x.round === m.round + 1 && x.slot === Math.ceil(m.slot / 2));
          if (!next) break;
          if (m.slot % 2 === 1) next.team_a = m.winner;
          else next.team_b = m.winner;
          if (next.winner && next.winner !== next.team_a && next.winner !== next.team_b) next.winner = null;
          m = next;
        }
        commit();
      },
      async setMatchScore(matchId, a, b) {
        const m = db.matches.find((x) => x.id === matchId)!;
        m.score_a = a;
        m.score_b = b;
        commit();
      },
      async saveSwissMatch(m) {
        if (m.id) Object.assign(db.swissMatches.find((x) => x.id === m.id)!, m);
        else db.swissMatches.push({ id: uuid(), ord: 0, best_of: 1, score_a: null, score_b: null, winner: null, ...m } as SwissMatch);
        commit();
      },
      async deleteSwissMatch(id) {
        db.swissMatches = db.swissMatches.filter((m) => m.id !== id);
        commit();
      },
      async deriveSwissResults(stageId) {
        // зеркало серверного admin_derive_swiss_results (не денежная операция)
        const rec = new Map<string, { w: number; l: number }>();
        for (const st of db.stageTeams.filter((x) => x.stage_id === stageId)) rec.set(st.team_id, { w: 0, l: 0 });
        for (const m of db.swissMatches.filter((x) => x.stage_id === stageId && x.winner)) {
          const loser = m.winner === m.team_a ? m.team_b : m.team_a;
          if (rec.has(m.winner!)) rec.get(m.winner!)!.w++;
          if (rec.has(loser)) rec.get(loser)!.l++;
        }
        const res = [...rec.entries()]
          .filter(([, r]) => r.w >= 3 || r.l >= 3)
          .map(([team_id, r]) => ({ stage_id: stageId, team_id, bucket: (r.w >= 3 && r.l === 0 ? '3-0' : r.w >= 3 ? 'advance' : r.w === 0 ? '0-3' : 'eliminated') as SwissResult['bucket'] }));
        db.swissResults = [...db.swissResults.filter((r) => r.stage_id !== stageId), ...res];
        commit();
        return { count: res.length, complete: res.length === rec.size };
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
      previewSettlement: serverOnly,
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
      async listQuarterDraws() {
        return delay([...db.quarters].sort((a, b) => b.starts_at.localeCompare(a.starts_at)).map(quarterView));
      },
      async saveQuarterDraw(d) {
        const starts = Date.parse(d.starts_at ?? '');
        const ends = Date.parse(d.ends_at ?? '');
        if (!d.title || d.title.length > 60 || !(ends > starts) || (d.prize_cents ?? 0) < 0) throw new Error('INVALID_INPUT');
        if (db.quarters.some((q) => q.id !== d.id && Date.parse(q.starts_at) < ends && starts < Date.parse(q.ends_at))) throw new Error('QUARTER_OVERLAP');
        if (d.id) {
          const q = db.quarters.find((x) => x.id === d.id);
          if (!q) throw new Error('QUARTER_NOT_FOUND');
          if (q.status === 'settled') throw new Error('QUARTER_SETTLED');
          Object.assign(q, d);
          commit();
          return delay(q.id);
        }
        const q: DemoQuarter = {
          id: uuid(), title: d.title, starts_at: d.starts_at!, ends_at: d.ends_at!, status: 'scheduled', prize_cents: d.prize_cents ?? QUARTER_PRIZE_CENTS,
          carryover_in_cents: 0, weight_zero: d.weight_zero ?? 2, weight_one: d.weight_one ?? 1, carry_unclaimed: d.carry_unclaimed ?? true,
          settled_at: null, winners: 0, paid_cents: 0, rolled_cents: 0, rolled_to: null, awards: null,
        };
        db.quarters.push(q);
        commit();
        return delay(q.id);
      },
      async quarterQualifiers(id) {
        const q = db.quarters.find((x) => x.id === id);
        if (!q) throw new Error('QUARTER_NOT_FOUND');
        return delay(cupQualifiers(q));
      },
      async settleQuarterDraw(id) {
        // демо повторяет admin_settle_quarter_draw; деньги в демо на баланс не зачисляются
        const q = db.quarters.find((x) => x.id === id);
        if (!q) throw new Error('QUARTER_NOT_FOUND');
        if (q.status === 'settled') return delay({ already_settled: true, winners: q.winners, paid_cents: q.paid_cents, rolled_cents: q.rolled_cents, rolled_to: q.rolled_to });
        if (Date.now() < Date.parse(q.ends_at)) throw new Error('QUARTER_NOT_FINISHED');
        const pool = q.prize_cents + q.carryover_in_cents;
        const awards = cupQualifiers(q).map((r) => ({ ...r, credited: false }));
        const paid = awards.reduce((a, r) => a + r.amount_cents, 0);
        let rest = pool - paid;
        let next: DemoQuarter | undefined;
        if (rest > 0 && q.carry_unclaimed) {
          next = [...db.quarters].filter((x) => x.status === 'scheduled' && x.id !== q.id && Date.parse(x.starts_at) >= Date.parse(q.ends_at) - DAY).sort((a, b) => a.starts_at.localeCompare(b.starts_at))[0];
          if (!next) {
            const start = new Date(Math.max(Date.parse(q.ends_at), ...db.quarters.map((x) => Date.parse(x.ends_at))));
            const nq = quarterOf(start);
            const end = new Date(start);
            end.setMonth(end.getMonth() + 3);
            next = { ...q, id: uuid(), title: nq.title, starts_at: start.toISOString(), ends_at: end.toISOString(), status: 'scheduled', carryover_in_cents: 0, settled_at: null, winners: 0, paid_cents: 0, rolled_cents: 0, rolled_to: null, awards: null };
            db.quarters.push(next);
          }
          next.carryover_in_cents += rest;
        } else rest = 0;
        Object.assign(q, { status: 'settled', settled_at: new Date().toISOString(), winners: awards.length, paid_cents: paid, rolled_cents: rest, rolled_to: next?.id ?? null, awards });
        commit();
        return delay({ already_settled: false, winners: awards.length, paid_cents: paid, rolled_cents: rest, rolled_to: next?.id ?? null, pool_cents: pool });
      },
      async savePlan(p) {
        if (p.id) Object.assign(db.plans.find((x) => x.id === p.id)!, p);
        else db.plans.push({ id: uuid(), code: 'plan', title: 'Тариф', price_cents: 999, currency: 'USD', period_months: 1, is_active: true, sort: 9, ...p } as Plan);
        commit();
      },
      async supportSettings() {
        return delay({ notify_email: null, from_email: 'EZPick Support <noreply@ezpick.pro>', notify_on: 'all' as const, ...db.supportSettings, resend_key: false, pg_net: false });
      },
      async saveSupportSettings(s) {
        db.supportSettings = { notify_email: null, from_email: 'EZPick Support <noreply@ezpick.pro>', notify_on: 'all', ...db.supportSettings, ...s };
        commit();
      },
      async savePaymentMethod(m) {
        db.paymentMethods ??= demoPaymentMethods();
        const row = db.paymentMethods.find((x) => x.code === m.code);
        if (!row) throw new Error('BAD_PAYLOAD');
        Object.assign(row, m);
        commit();
      },
      async listPaymentIntents(limit = 50) {
        return delay((db.payments ?? []).slice(0, limit));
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
        return delay(
          LEADERS.map(([username], i) => ({ id: username === 'demo_player' ? 'demo-user' : `u-${i}`, username })).filter((u) => u.username.includes(q)),
        );
      },
      grantSubscription: serverOnly,
      async listWithdrawals() {
        return delay([...db.withdrawals].sort((a, b) => Number(b.priority) - Number(a.priority) || a.created_at.localeCompare(b.created_at)));
      },
      review: serverOnly,
      async uploadTeamLogo(file) {
        // демо: файл встраивается в браузерную базу как data:URL (без сервера)
        if (file.size > 150 * 1024) throw new Error('LOGO_TOO_LARGE');
        if (!/^image\/(png|webp|svg\+xml|jpeg|avif)$/.test(file.type)) throw new Error('LOGO_BAD_TYPE');
        return await new Promise<string>((res, rej) => {
          const r = new FileReader();
          r.onload = () => res(String(r.result));
          r.onerror = () => rej(new Error('LOGO_READ_FAILED'));
          r.readAsDataURL(file);
        });
      },
      async userDossier(userId) {
        if (userId !== 'demo-user') throw new Error('DEMO_SERVER_ONLY');
        return delay({ account: demoAccount(), pickem: demoHistory(), finance: { withdrawals: [], ledger: [] } });
      },
      async userStagePicks(userId, stageId) {
        if (userId !== 'demo-user') throw new Error('DEMO_SERVER_ONLY');
        return delay(demoStagePicks(stageId));
      },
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
