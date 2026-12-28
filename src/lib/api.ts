import type {
  AccountSummary,
  FinanceHistory,
  PickemHistoryRow,
  SettlementPreview,
  StagePickDetail,
  UserDossier,
  BonusAnswer,
  BonusOption,
  BonusQuestion,
  ClubInfo,
  ClubSettings,
  Coin,
  LeaderRow,
  LedgerRow,
  LiveScore,
  MyEntry,
  PayoutAccount,
  PayoutMethod,
  Plan,
  League,
  LeagueScoring,
  LeagueStandings,
  PickDistribution,
  PlanLevel,
  ProLeaderboard,
  SubscriptionState,
  SupportTicket,
  SupportGuest,
  SupportSettings,
  TeamForm,
  PaymentIntent,
  PaymentMethod,
  PlayoffPick,
  PoolInfo,
  QuarterDraw,
  QuarterInfo,
  QuarterQualifier,
  QuarterSettleSummary,
  RankingSync,
  ResultBucket,
  RpcResult,
  Season,
  SettleSummary,
  Stage,
  StageStatus,
  SwissBucket,
  SwissMatch,
  Team,
  TierConfig,
  Tournament,
  TournamentBundle,
  Withdrawal,
  WithdrawalStatus,
} from './types';

export interface Session {
  userId: string;
  email: string | null;
  /** для событий sign_up / login: время создания пользователя и последнего входа (Supabase) */
  createdAt?: string;
  lastSignInAt?: string;
}

export type SwissPayload = { team_id: string; bucket: SwissBucket }[];
export type PlayoffPayload = PlayoffPick[];

export interface AdminApi {
  saveTeam(t: Partial<Team>): Promise<Team>;
  deleteTeam(id: string): Promise<void>;
  /** состояние рейтинга Valve; start — проверить сейчас. Пока phase не idle, повторный вызов двигает загрузку */
  syncRanking(start?: boolean): Promise<RankingSync>;
  saveTournament(t: Partial<Tournament>): Promise<Tournament>;
  deleteTournament(id: string): Promise<void>;
  saveStage(id: string, patch: Partial<Pick<Stage, 'name' | 'lock_at' | 'status' | 'team_count' | 'slots_30' | 'slots_adv' | 'slots_03'>>): Promise<void>;
  setStageTeams(stageId: string, teamIds: string[]): Promise<void>;
  /** дедлайн и статус стейджа (UPCOMING=draft / OPEN / LOCKED / FINISHED=settled), RPC admin_set_stage */
  setStage(stageId: string, status: StageStatus, lockAt?: string | null): Promise<void>;
  /** завершить стейдж и протолкнуть прошедшие команды (+ приглашённые) в следующий, RPC advance_tournament_stage */
  advanceStage(stageId: string, invited: string[], nextLockAt: string | null, openNext: boolean): Promise<{ next: string | null; advanced: number; invited: number }>;
  setMatchTeams(matchId: string, teamA: string | null, teamB: string | null): Promise<void>;
  setMatchWinner(matchId: string, teamId: string | null): Promise<void>;
  setMatchScore(matchId: string, scoreA: number | null, scoreB: number | null): Promise<void>;
  saveSwissMatch(m: Partial<SwissMatch>): Promise<void>;
  deleteSwissMatch(id: string): Promise<void>;
  deriveSwissResults(stageId: string): Promise<{ count: number; complete: boolean }>;
  setSwissResults(stageId: string, results: { team_id: string; bucket: ResultBucket }[]): Promise<void>;
  saveQuestion(q: Partial<Omit<BonusQuestion, 'options'>>): Promise<string>;
  deleteQuestion(id: string): Promise<void>;
  saveOption(o: Partial<BonusOption>): Promise<string>;
  deleteOption(id: string): Promise<void>;
  setCorrectOption(questionId: string, optionId: string | null, isVoid?: boolean): Promise<void>;
  settleTournament(id: string): Promise<SettleSummary>;
  /** предпросмотр расчёта по тирам (ничего не начисляет) */
  previewSettlement(id: string): Promise<SettlementPreview>;
  saveSeason(s: Partial<Season>): Promise<Season>;
  settleSeason(id: string): Promise<SettleSummary>;
  savePlan(p: Partial<Plan>): Promise<void>;
  /** каталог способов оплаты: провайдер, адрес оплаты, вкл/выкл, порядок (таблица payment_methods, RLS is_admin) */
  savePaymentMethod(m: Partial<PaymentMethod> & { code: string }): Promise<void>;
  /** последние платёжные намерения игроков (только чтение) */
  listPaymentIntents(limit?: number): Promise<PaymentIntent[]>;
  /** почта для уведомлений поддержки и статус ключа Resend */
  supportSettings(): Promise<SupportSettings>;
  saveSupportSettings(s: Partial<Pick<SupportSettings, 'notify_email' | 'notify_on' | 'from_email'>>): Promise<void>;
  saveTier(t: TierConfig): Promise<void>;
  saveClubSettings(s: Partial<ClubSettings>): Promise<void>;
  findUsers(query: string): Promise<{ id: string; username: string }[]>;
  /** загрузка эмблемы команды: возвращает URL для teams.logo_url */
  uploadTeamLogo(file: File, tag: string): Promise<string>;
  /** досье игрока: сводка, история Pick'Em, финансы (только чтение, RPC admin_user_dossier) */
  userDossier(userId: string): Promise<UserDossier>;
  userStagePicks(userId: string, stageId: string): Promise<StagePickDetail>;
  grantSubscription(userId: string, planCode: string): Promise<RpcResult>;
  listWithdrawals(): Promise<Withdrawal[]>;
  review(id: string): Promise<Record<string, unknown>>;
  setWithdrawalStatus(id: string, status: WithdrawalStatus, note?: string): Promise<void>;
  verifySteam(userId: string): Promise<void>;
  setBan(userId: string, banned: boolean, reason?: string): Promise<void>;
  // --- Кубок $10 000 (квартальные розыгрыши)
  listQuarterDraws(): Promise<QuarterDraw[]>;
  saveQuarterDraw(d: Partial<Pick<QuarterDraw, 'id' | 'title' | 'starts_at' | 'ends_at' | 'prize_cents' | 'weight_zero' | 'weight_one' | 'carry_unclaimed'>>): Promise<string>;
  /** до расчёта — претенденты с ожидаемой долей, после — победители с начислением */
  quarterQualifiers(id: string): Promise<QuarterQualifier[]>;
  /** фиксация розыгрыша: начисление долей + перенос остатка (идемпотентно, RPC admin_settle_quarter_draw) */
  settleQuarterDraw(id: string): Promise<QuarterSettleSummary>;
}

export interface Api {
  mode: 'supabase' | 'demo';
  // --- auth
  getSession(): Promise<Session | null>;
  onAuthChange(cb: (s: Session | null) => void): () => void;
  signIn(email: string): Promise<void>;
  signOut(): Promise<void>;
  // --- публичное
  listTournaments(): Promise<Tournament[]>;
  getBundle(slug: string): Promise<TournamentBundle | null>;
  listTeams(): Promise<Team[]>;
  getPool(tournamentId: string): Promise<PoolInfo>;
  listSeasons(): Promise<Season[]>;
  leaderboard(seasonId: string, limit?: number): Promise<LeaderRow[]>;
  /** рейтинг турнира по ходу матчей, весь или одной лиги; null — на сервере нет миграции 0022 */
  liveScore(tournamentId: string, leagueId?: string | null): Promise<LiveScore | null>;
  /** монета турнира с заданиями (гостю — пустая); null — на сервере нет миграции 0022 */
  getCoin(tournamentId: string): Promise<Coin | null>;
  /** все свои монеты, новые турниры первыми */
  myCoins(): Promise<Coin[]>;
  listPlans(): Promise<Plan[]>;
  listTiers(): Promise<TierConfig[]>;
  getClubSettings(): Promise<ClubSettings>;
  /** Кубок $10 000: текущий квартал, личный статус и итог прошлого (RPC get_quarter_draw) */
  getQuarterDraw(): Promise<QuarterInfo>;
  // --- пользователь
  getClub(): Promise<ClubInfo | null>;
  getMyEntry(tournamentId: string): Promise<MyEntry>;
  submitStage(stageId: string, picks: SwissPayload | PlayoffPayload): Promise<void>;
  submitBonus(tournamentId: string, answers: BonusAnswer[]): Promise<void>;
  /** каталог способов оплаты (вкладка «Оплата») */
  listPaymentMethods(): Promise<PaymentMethod[]>;
  /** создать платёж на сервере (сумма — из тарифа) и получить адрес оплаты провайдера; null — оплачено сразу (демо) */
  startCheckout(planCode: string, methodCode: string): Promise<string | null>;
  /** статус своего платежа после возврата от провайдера */
  getPaymentIntent(id: string): Promise<PaymentIntent | null>;
  cancelSubscription(): Promise<void>;
  linkSteam(steamId: string): Promise<RpcResult>;
  listPayoutAccounts(): Promise<PayoutAccount[]>;
  addPayoutAccount(method: PayoutMethod, details: string): Promise<RpcResult>;
  removePayoutAccount(id: string): Promise<RpcResult>;
  listMyWithdrawals(): Promise<Withdrawal[]>;
  requestWithdrawal(accountId: string, amountCents: number, clientRequestId: string): Promise<RpcResult>;
  listLedger(): Promise<LedgerRow[]>;
  // --- тариф Pro (все проверки прав — на сервере, клиент только отображает)
  /** состояние подписки: уровень, продление, страховки, лимит лиг (RPC get_my_subscription) */
  getMySubscription(): Promise<SubscriptionState | null>;
  /** отключить автопродление, доступ — до конца периода (RPC cancel_auto_renew) */
  cancelAutoRenew(): Promise<void>;
  /** страховка пика: поменять корзины двух команд закрытого этапа швейцарки */
  applyInsuranceSwiss(stageId: string, teamA: string, teamB: string): Promise<{ used: number; limit: number }>;
  /** страховка пика: сменить победителя несыгранного матча плей-офф */
  applyInsurancePlayoff(matchId: string, teamId: string): Promise<{ used: number; limit: number }>;
  teamForm(teamIds: string[]): Promise<Record<string, TeamForm>>;
  pickDistribution(stageId: string): Promise<PickDistribution>;
  /** кто из списка — Pro (для бейджа) */
  proFlags(userIds: string[]): Promise<Set<string>>;
  proLeaderboard(seasonId: string): Promise<ProLeaderboard>;
  myLeagues(): Promise<League[]>;
  createLeague(name: string, isPrivate: boolean, scoring: LeagueScoring): Promise<{ id: string; invite_code: string }>;
  joinLeague(code: string): Promise<{ id: string; name: string }>;
  leaveLeague(id: string): Promise<void>;
  leagueStandings(id: string): Promise<LeagueStandings>;
  // --- техподдержка (переписка на сайте; админ отвечает в «Выплаты и заявки»)
  /** all — очередь всех обращений (только админ) */
  listSupportTickets(all?: boolean): Promise<SupportTicket[]>;
  createSupportTicket(subject: string, body: string): Promise<{ id: string; priority: boolean }>;
  /** asStaff — только для демо (в реальной базе роль определяет сервер по is_admin) */
  replySupportTicket(id: string, body: string, asStaff?: boolean): Promise<void>;
  closeSupportTicket(id: string): Promise<void>;
  // --- онлайн-чат поддержки
  /** сообщение в чат: без ticketId — новый диалог; гостю нужен e-mail и токен браузера */
  supportChatSend(body: string, ticketId?: string | null, guest?: SupportGuest | null): Promise<{ id: string; priority: boolean }>;
  supportGuestList(token: string): Promise<SupportTicket[]>;
  supportGuestClose(token: string, ticketId: string): Promise<void>;
  /** оператор онлайн (админка открыта последние 2 минуты) */
  supportStatus(): Promise<{ online: boolean }>;
  /** админка: «я на линии» */
  supportHeartbeat(): Promise<void>;
  /** живые обновления чата (Realtime); возвращает отписку */
  subscribeSupport(cb: () => void): () => void;
  /** только демо: переключатель тарифа для проверки сценариев */
  devSetPlan?(level: PlanLevel): Promise<void>;
  // --- аккаунт / профиль (только чтение, все цифры — с сервера)
  getMyAccount(): Promise<AccountSummary | null>;
  getMyPickemHistory(): Promise<PickemHistoryRow[]>;
  getMyStagePicks(stageId: string): Promise<StagePickDetail>;
  getMyFinanceHistory(): Promise<FinanceHistory>;
  // --- админ
  admin: AdminApi;
}

import { createSupabaseApi } from './api.supabase';
import { createDemoApi } from './api.demo';
import { localizeApi } from '../i18n';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

// localizeApi: известные строки контента (демо-сид, тексты ошибок) переводятся на текущий язык при чтении
export const api: Api = localizeApi(url && key ? createSupabaseApi(url, key) : createDemoApi());
