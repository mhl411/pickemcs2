import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Api, Session } from './api';
import { ApiError } from './errors';
import { askedHere, heldLink, holdLink, tokenEmail, type LinkKeys } from './next';
import { checkLogo } from './upload';
import { getLang } from '../i18n';
import type {
  AccountSummary,
  AdminSignIns,
  ConfirmResult,
  PaymentAlert,
  PlayoffMatch,
  SeasonPlace,
  SignIn,
  Stage,
  TournamentBrief,
  WithdrawalQueue,
  FinanceHistory,
  PickemHistoryRow,
  SettlementPreview,
  StagePickDetail,
  UserDossier,
  BonusQuestion,
  ClubInfo,
  ClubSettings,
  Coin,
  QuarterDraw,
  QuarterInfo,
  QuarterQualifier,
  QuarterSettleSummary,
  RankingSync,
  LeaderRow,
  LiveScore,
  MyEntry,
  PayoutAccount,
  Plan,
  League,
  LeagueStandings,
  PickDistribution,
  ProLeaderboard,
  SubscriptionState,
  SupportTicket,
  SupportSettings,
  TeamForm,
  PaymentIntent,
  PaymentMethod,
  PoolInfo,
  RpcResult,
  Season,
  SettleSummary,
  StageTeam,
  Team,
  TierConfig,
  Tournament,
  TournamentBundle,
  Withdrawal,
} from './types';

/* eslint-disable @typescript-eslint/no-explicit-any */

type Res<T> = { data: T | null; error: { message: string; code?: string; details?: string | null } | null };
function must<T>(res: Res<T>): T {
  if (res.error) throw new ApiError(res.error.message, res.error.code, res.error.details);
  return res.data as T;
}

/** Коды сервиса входа Supabase → наши (тексты — в errors.ts) */
const AUTH_CODES: Record<string, string> = {
  over_email_send_rate_limit: 'AUTH_BUSY', over_request_rate_limit: 'AUTH_BUSY',
  email_address_invalid: 'AUTH_BAD_EMAIL', validation_failed: 'AUTH_BAD_EMAIL',
  email_address_not_authorized: 'AUTH_EMAIL_FAILED', unexpected_failure: 'AUTH_EMAIL_FAILED',
  otp_expired: 'AUTH_LINK_EXPIRED', user_banned: 'ACCOUNT_BANNED',
  session_not_found: 'AUTH_SESSION', session_expired: 'AUTH_SESSION', refresh_token_not_found: 'AUTH_SESSION', bad_jwt: 'AUTH_SESSION',
  mfa_verification_failed: 'MFA_BAD_CODE', mfa_challenge_expired: 'MFA_BAD_CODE',
};
function mustAuth<T>(res: { data: T; error: { message: string; code?: string } | null }): NonNullable<T> {
  if (res.error) {
    const { message, code = '' } = res.error;
    // код у двух пределов один: «…after 58 seconds» — письмо на этот адрес только что ушло, иначе исчерпан общий предел и письма не было
    throw new ApiError(code === 'over_email_send_rate_limit' && /after \d+ second/i.test(message) ? 'AUTH_TOO_OFTEN' : (AUTH_CODES[code] ?? message), code);
  }
  return res.data as NonNullable<T>;
}
/** Сеть или сервер входа не ответили. Сохранённый вход при этом цел, хотя сеанса библиотека не отдаёт */
const offline = (error: { name: string } | null) => error?.name === 'AuthRetryableFetchError';
const online = <R extends { error: { name: string } | null }>(res: R): R => {
  if (offline(res.error)) throw new ApiError('AUTH_OFFLINE');
  return res;
};
/** Запрос вызван нажатием игрока, а не таймером страницы. Старые браузеры этого не сообщают */
const tapped = () => !!navigator.userActivation?.isActive;

const nums = <T extends Record<string, any>>(row: T, keys: (keyof T)[]): T => {
  const out = { ...row };
  for (const k of keys) if (out[k] != null) (out as any)[k] = Number(out[k]);
  return out;
};

const seasonNums: (keyof Season)[] = ['prize_fund_cents', 'rollover_cents', 'bonus_multiplier', 'vip_multiplier'];
const normSeason = (s: any): Season => ({
  ...nums(s, seasonNums),
  payout_table: (s.payout_table ?? []).map(Number),
  prize_note: s.prize_note ?? '',
  stage_multipliers: (s.stage_multipliers ?? []).map(Number),
});
const normTournament = (t: any): Tournament =>
  ({
    ...nums(t, ['base_prize_cents', 'grand_pool_pct', 'master_pool_pct', 'vip_entry_contribution_cents', 'rtp_bps', 'carryover_in_cents', 'carryover_out_cents', 'five_error_bonus_points']),
    tier_pcts: (t.tier_pcts ?? [40, 25, 17, 13, 5]).map(Number),
  }) as Tournament;

export function createSupabaseApi(url: string, anonKey: string): Api {
  /** ключи своей ссылки, пока вход по ней не закончен */
  let ownHash = '';
  /** ссылка, которую запрашивали не здесь: входить ли по ней, решает игрок. Вопрос переживает перезагрузку страницы */
  let foreign = heldLink();
  const keep = (link: LinkKeys | null) => {
    foreign = link;
    holdLink(link);
  };
  /**
   * Ссылка из письма. Ключи сразу убираем из адреса: supabase-js оставил бы их в истории, и «Назад» вернул бы их в адресную строку.
   * Молча входим только по письму, которое запросили в этом браузере: иначе чужая ссылка незаметно подменила бы игроку аккаунт.
   * Ссылки с ошибкой разбирает seo/boot.
   */
  const takeLink = (_url: URL, p: Record<string, string>): boolean => {
    if (!p.access_token || !location.hash.includes('access_token=')) return false;
    const { hash } = location;
    history.replaceState(history.state, '', location.pathname + location.search);
    const email = tokenEmail(p.access_token);
    const own = askedHere(email);
    if (own) ownHash = hash;
    keep(own ? null : { email, access_token: p.access_token, refresh_token: p.refresh_token ?? '' });
    return own;
  };

  const sb: SupabaseClient = createClient(url, anonKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: takeLink },
  });

  /** Один запрос отдельным клиентом. own — с сохранённым входом, как соседняя вкладка; иначе он про него не знает и ничего не сохраняет */
  const aside = async <T>(own: boolean, ask: (auth: SupabaseClient['auth']) => Promise<T>): Promise<T> => {
    const { auth } = createClient(url, anonKey, { auth: { persistSession: own, autoRefreshToken: false, detectSessionInUrl: false } });
    try {
      return await ask(auth);
    } finally {
      void auth.dispose();
    }
  };
  /**
   * Продлить вход, не дожидаясь паузы: после неудачи supabase-js ещё минуту отвечает прежней ошибкой, не спрашивая сервер, и отменить это нельзя.
   * Новый клиент о неудаче не знает, а его удачу основной увидит в хранилище.
   */
  let renewing: ReturnType<SupabaseClient['auth']['getSession']> | null = null;
  const renew = () => (renewing ??= aside(true, (auth) => auth.getSession()).finally(() => (renewing = null)));

  /** кого узнали на этой странице: id игрока, null — гость, undefined — ещё не спрашивали */
  let player: string | null | undefined;
  /**
   * Сеанс игрока, null — гость. Если вход сохранён, но продлить его не удалось, это не гость: ответ «для гостя» стёр бы с экрана прогноз и баланс.
   * Ошибка, пришедшая сразу, — из памяти библиотеки (настоящая попытка длится полминуты): на нажатие пробуем ещё раз.
   * Таймеры страниц ждут всю паузу, чтобы не добивать лежащий сервер. since — когда начали запрос, которому отказали.
   */
  const session = async (since = Date.now()) => {
    let res = await sb.auth.getSession();
    if (offline(res.error) && Date.now() - since < 5000 && tapped()) res = await renew();
    const { data } = online(res);
    player = data.session?.user.id ?? null;
    return data.session;
  };

  /**
   * Запрос, на который сервер может ответить гостю отказом. Если игрок вошёл, причина не в правах: вход не продлился, и запрос ушёл без ключа.
   * Тогда либо связи нет до сих пор (session бросит AUTH_OFFLINE), либо она вернулась — и запрос повторяем: второй await отправляет его заново.
   * Повторяем только за того же игрока: пока шёл ответ, в соседней вкладке мог войти другой, и прогноз первого записался бы ему.
   */
  const asPlayer = async (q: PromiseLike<any>): Promise<any> => {
    const [since, who] = [Date.now(), player];
    const res = await q;
    const s = res.error && /AUTH_REQUIRED|permission denied|row-level security/.test(res.error.message) ? await session(since) : null;
    return s && (who === undefined || who === s.user.id) ? await q : res;
  };
  const call = (fn: string, args?: Record<string, unknown>) => asPlayer(sb.rpc(fn, args));
  const rpc = async <T = any>(fn: string, args?: Record<string, unknown>): Promise<T> => must(await call(fn, args)) as T;

  /** функция из более новой миграции: пока её нет на сервере, раздел просто не показывается */
  const rpcMaybe = async <T = any>(fn: string, args?: Record<string, unknown>): Promise<T | null> => {
    const res = await call(fn, args);
    return res.error?.code === 'PGRST202' ? null : (must(res) as T);
  };
  /** действие, которого без новой миграции нет */
  const rpcNew = async <T = any>(fn: string, args?: Record<string, unknown>): Promise<T> => {
    const r = await rpcMaybe<T>(fn, args);
    if (r === null) throw new ApiError('NEEDS_MIGRATION');
    return r;
  };

  /** прямая запись там, где новой функции ещё нет. Миграция 0023 её уже запрещает, а замена появляется только в 0025 */
  const direct = async (q: PromiseLike<any>): Promise<any[]> => {
    const res = await asPlayer(q);
    if (res.error?.code === '42501' && /permission denied/.test(res.error.message)) throw new ApiError('NEEDS_MIGRATION');
    return must(res) as any[];
  };

  /** id вошедшего: админу база отдаёт строки всех игроков, поэтому «свои» списки фильтруем явно */
  const myId = async (): Promise<string | null> => (await session())?.user.id ?? null;

  /**
   * Прямая запись админа. Строку, на которую нет прав, база пропускает без ошибки, и экран говорил «Сохранено», хотя ничего не изменилось.
   * gone — что ответить, если права есть, а строки уже нет; null — ничего (удаление)
   */
  const write = async <T = any>(q: PromiseLike<any>, gone: string | null = 'RECORD_GONE'): Promise<T> => {
    const [row] = must(await asPlayer(q)) as T[];
    if (!row && !(await rpc<boolean>('is_admin'))) {
      await session(); // без ключа админом не признают никого
      throw new ApiError('FORBIDDEN');
    }
    if (!row && gone) throw new ApiError(gone);
    return row;
  };
  /** Новая строка или правка существующей. Пустую правку база не выполняет и строк не возвращает — тогда просто читаем строку */
  const save = <T = any>(table: string, id: string | undefined, values: object): Promise<T> => {
    const t = sb.from(table);
    return write<T>(!id ? t.insert(values).select() : JSON.stringify(values) === '{}' ? t.select().eq('id', id) : t.update(values).eq('id', id).select());
  };
  const remove = (table: string, id: string) => write<void>(sb.from(table).delete().eq('id', id).select('id'), null);

  const toSession = (s: any): Session | null =>
    s?.user ? { userId: s.user.id, email: s.user.email ?? null, createdAt: s.user.created_at, lastSignInAt: s.user.last_sign_in_at } : null;

  return {
    mode: 'supabase',

    // ------------------------------------------------------------- auth
    async getSession() {
      const s = await session();
      if (foreign && s?.user.email?.toLowerCase() === foreign.email) keep(null); // в этот аккаунт уже вошли
      if (!s && ownHash && offline((await sb.auth.initialize()).error)) {
        // ссылка одноразовая: возвращаем ключи в адрес, чтобы «Повторить» (загрузка страницы) вошло по ней
        history.replaceState(history.state, '', location.pathname + location.search + ownHash);
        throw new ApiError('AUTH_OFFLINE');
      }
      ownHash = '';
      return toSession(s);
    },
    foreignLink: () => foreign?.email ?? null,
    async answerLink(yes) {
      if (yes && foreign) {
        // Адрес в вопросе — из ключа доступа, а написать его там мог кто угодно. В чьём аккаунте окажется игрок, решает ключ продления:
        // чей он, спрашиваем у сервера, свой вход пока не трогая. Если пропала связь, ссылка остаётся и «Войти» можно нажать ещё раз
        const link = foreign;
        const { user, session: fresh } = mustAuth(online(await aside(false, (auth) => auth.refreshSession(link))));
        if (!fresh || user?.email?.toLowerCase() !== link.email) {
          keep(null);
          throw new ApiError('AUTH_LINK_EXPIRED');
        }
        link.refresh_token = fresh.refresh_token; // прежний ключ уже обменян
        keep(link);
        mustAuth(online(await sb.auth.setSession(link)));
      }
      keep(null);
    },
    onAuthChange(cb) {
      // первое событие без сеанса ещё не значит «гость»: сервер мог не ответить, это покажет getSession. SIGNED_OUT — всегда ответ
      const { data } = sb.auth.onAuthStateChange((e, s) => {
        if (!s && e !== 'SIGNED_OUT') return;
        player = s?.user.id ?? null;
        cb(toSession(s));
      });
      return () => data.subscription.unsubscribe();
    },
    async signIn(email) {
      mustAuth(await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: window.location.origin + import.meta.env.BASE_URL } }));
    },
    async signOut(everywhere = false) {
      const { error } = await sb.auth.signOut({ scope: everywhere ? 'global' : 'local' });
      if (!error) return;
      // сервер не ответил: на этом устройстве выходим всё равно, но «все сеансы закончены» не обещаем
      if (everywhere) throw new ApiError(error.message, error.code);
      await sb.auth.signOut({ scope: 'local' });
    },
    async mySignIns() {
      return (await myId()) ? rpcMaybe<SignIn[]>('get_my_sign_ins') : [];
    },
    async mfaFactors() {
      return mustAuth(await sb.auth.mfa.listFactors()).totp.map((f) => ({ id: f.id, created_at: f.created_at }));
    },
    async mfaEnroll() {
      // незавершённое подключение (закрыли окно с QR-кодом) мешает начать новое
      const { all } = mustAuth(await sb.auth.mfa.listFactors());
      for (const f of all) if (f.factor_type === 'totp' && f.status === 'unverified') mustAuth(await sb.auth.mfa.unenroll({ factorId: f.id }));
      const f = mustAuth(await sb.auth.mfa.enroll({ factorType: 'totp', friendlyName: `ezpick ${new Date().toISOString().slice(0, 16)}` }));
      return { id: f.id, qr: f.totp.qr_code, secret: f.totp.secret };
    },
    async mfaVerify(factorId, code) {
      mustAuth(await sb.auth.mfa.challengeAndVerify({ factorId, code }));
    },
    async mfaRemove(factorId) {
      mustAuth(await sb.auth.mfa.unenroll({ factorId }));
    },

    // ------------------------------------------------------------- публичное
    async listTournaments() {
      const rows = must(await sb.from('tournaments').select('*').order('starts_at', { ascending: false }));
      return (rows as any[]).map(normTournament);
    },

    async listBriefs(ids) {
      const out: Record<string, TournamentBrief> = Object.fromEntries(ids.map((id) => [id, { stages: [], stageTeams: [], matches: [] }]));
      if (!ids.length) return out;
      const rows = must(
        await sb.from('stages').select('*, stage_teams(stage_id, team_id, seed), playoff_matches(*)').in('tournament_id', ids).eq('playoff_matches.round', 1).order('ord'),
      ) as any[];
      for (const { stage_teams, playoff_matches, ...stage } of rows) {
        const b = out[stage.tournament_id];
        b.stages.push(stage as Stage);
        b.stageTeams.push(...[...stage_teams].sort((x: any, y: any) => (x.seed ?? 99) - (y.seed ?? 99)));
        b.matches.push(...([...playoff_matches].sort((x: any, y: any) => x.slot - y.slot) as PlayoffMatch[]));
      }
      return out;
    },

    async getBundle(slug) {
      const t = must(await sb.from('tournaments').select('*').eq('slug', slug).maybeSingle());
      if (!t) return null;
      const tournament = normTournament(t);
      const stages = must(await sb.from('stages').select('*').eq('tournament_id', tournament.id).order('ord')) as any[];
      const ids = stages.map((s) => s.id);
      const [stageTeams, swissResults, matches, swissMatches, questions] = await Promise.all([
        sb.from('stage_teams').select('*').in('stage_id', ids).order('seed'),
        sb.from('swiss_results').select('*').in('stage_id', ids),
        sb.from('playoff_matches').select('*').in('stage_id', ids).order('round').order('slot'),
        sb.from('swiss_matches').select('*').in('stage_id', ids).order('round').order('ord'),
        sb.from('bonus_questions').select('*, options:bonus_options!bonus_options_question_id_fkey(*)').eq('tournament_id', tournament.id).order('ord'),
      ]);
      return {
        tournament,
        stages,
        stageTeams: must(stageTeams) as StageTeam[],
        swissResults: must(swissResults) as any[],
        matches: must(matches) as any[],
        swissMatches: must(swissMatches) as any[],
        questions: (must(questions) as any[]).map((q) => ({
          ...q,
          options: [...(q.options ?? [])].sort((a: any, b: any) => a.ord - b.ord),
        })) as BonusQuestion[],
      } satisfies TournamentBundle;
    },

    async listTeams() {
      return must(await sb.from('teams').select('*').order('name')) as Team[];
    },
    async getPool(tournamentId) {
      const p = await rpc('get_tournament_pool', { p_tournament_id: tournamentId });
      // числами приводим только суммы: tiers и tier_pcts — массивы, остальное — даты и id
      const text = ['tournament_id', 'first_lock_at', 'now'];
      const scalar = Object.keys(p).filter((k) => typeof p[k] === 'string' && !text.includes(k));
      return {
        ...nums(p, scalar),
        tier_pcts: (p.tier_pcts ?? []).map(Number),
        tiers: (p.tiers ?? []).map((x: any) => nums(x, ['pct', 'errors', 'winners', 'base_cents', 'incoming_cents', 'total_cents', 'share_cents', 'paid_cents', 'moved_cents'])),
      } as PoolInfo;
    },
    async listSeasons() {
      return (must(await sb.from('seasons').select('*').order('starts_at', { ascending: false })) as any[]).map(normSeason);
    },
    async leaderboard(seasonId, limit = 100) {
      const rows = await rpc<any[]>('season_leaderboard', { p_season_id: seasonId, p_limit: limit });
      return rows.map((r) => nums(r, ['rank', 'points', 'tournaments', 'perfect', 'accuracy_pct', 'prize_cents', 'paid_cents'])) as LeaderRow[];
    },
    async seasonPlace(seasonId) {
      return (await myId()) ? rpcMaybe<SeasonPlace>('season_place', { p_season_id: seasonId }) : null;
    },
    // Рейтинг, Кубок и таблица Pro отвечают и гостю, но иначе. Если игрока на странице уже узнали, строки гостя вместо его собственных не показываем;
    // если узнать ещё не удалось, общие данные лучше, чем ошибка. Монета у гостя не бывает: «монеты нет» было бы неправдой
    async liveScore(tournamentId, leagueId) {
      if (player) await session();
      return rpcMaybe<LiveScore>('get_live_score', { p_tournament_id: tournamentId, p_league_id: leagueId ?? null });
    },
    async getCoin(tournamentId) {
      await session();
      return (await rpcMaybe<Coin[]>('get_coins', { p_tournament_id: tournamentId }))?.[0] ?? null;
    },
    async myCoins() {
      return (await session()) ? ((await rpcMaybe<Coin[]>('get_coins')) ?? []) : [];
    },
    async listPlans() {
      return (must(await sb.from('subscription_plans').select('*').order('sort')) as any[]).map((p) =>
        nums(p, ['price_cents']),
      ) as Plan[];
    },
    async listTiers() {
      const rows = must(await sb.from('tenure_tiers').select('*').order('min_months')) as any[];
      return rows.map((r) => nums(r, ['season_bonus_pct'])) as TierConfig[];
    },
    async getClubSettings() {
      const s = must(await sb.from('club_settings').select('*').eq('id', 1).single());
      return nums(s as any, ['pool_contribution_pct', 'min_withdrawal_cents', 'carryover_bank_cents']) as ClubSettings;
    },

    // ------------------------------------------------------------- пользователь
    async getClub() {
      const uid = await myId();
      if (!uid) return null;
      const [c, m] = await Promise.all([
        rpc<ClubInfo | null>('get_my_club'),
        sb.from('memberships').select('auto_renew').eq('user_id', uid).maybeSingle(),
      ]);
      if (!c) return null;
      return {
        ...nums(c as any, ['season_bonus_pct']),
        auto_renew: c.auto_renew ?? !!(m.data as any)?.auto_renew,
        wallet: nums(c.wallet as any, ['available_cents', 'held_cents', 'lifetime_won_cents']),
      } as ClubInfo;
    },
    async setUsername(name) {
      return (await rpcNew<{ username: string }>('set_username', { p_username: name })).username;
    },
    async getMyEntry(tournamentId) {
      const e = (await session()) && (await rpc<MyEntry | null>('get_my_entry', { p_tournament_id: tournamentId }));
      return e ?? { entry_id: null, swiss: [], playoffs: [], bonus: [], score: null };
    },
    async submitStage(stageId, picks) {
      // save_stage_picks: сервер проверяет фазу стейджа (OPEN) и lock_at
      await rpc('save_stage_picks', { p_stage_id: stageId, p_picks: picks });
    },
    async submitBonus(tournamentId, answers) {
      await rpc('submit_bonus_answers', { p_tournament_id: tournamentId, p_answers: answers });
    },
    async listPaymentMethods() {
      return must(
        // адрес оплаты игроку не нужен: его возвращает create_payment_intent, когда платёж создан
        await sb.from('payment_methods').select('code, kind, title, network, is_enabled, sort, regions, recurring').order('sort'),
      ).map((m) => ({ ...m, provider: null, checkout_url: null })) as PaymentMethod[];
    },
    async startCheckout(planCode, methodCode) {
      if (!(await session())) throw new Error('AUTH_REQUIRED');
      // сумму и валюту сервер берёт из тарифа; клиент передаёт только план и способ
      const res = await rpc<{ checkout_url: string }>('create_payment_intent', { p_plan_code: planCode, p_method: methodCode });
      return res.checkout_url;
    },
    async getPaymentIntent(id) {
      await session();
      const row = must(
        await sb
          .from('payment_intents')
          .select('id, method_code, amount_cents, currency, status, provider, provider_ref, failure, created_at, subscription_plans(code)')
          .eq('id', id)
          .maybeSingle(),
      ) as any;
      return row ? ({ ...nums(row, ['amount_cents']), plan_code: row.subscription_plans?.code } as PaymentIntent) : null;
    },
    async cancelSubscription() {
      await rpc('cancel_my_subscription');
    },
    async linkSteam(steamId) {
      return rpc<RpcResult>('link_steam', { p_steam_id: steamId });
    },
    async listPayoutAccounts() {
      const uid = await myId();
      if (!uid) return [];
      return must(
        await sb.from('payout_accounts').select('id, method, details_masked, created_at').eq('user_id', uid).order('created_at'),
      ) as PayoutAccount[];
    },
    async addPayoutAccount(method, details) {
      return rpc<RpcResult>('add_payout_account', { p_method: method, p_details: details });
    },
    async removePayoutAccount(id) {
      return rpc<RpcResult>('remove_payout_account', { p_id: id });
    },
    async requestWithdrawal(accountId, amountCents, clientRequestId) {
      return rpc<RpcResult>('request_withdrawal', {
        p_payout_account_id: accountId,
        p_amount_cents: amountCents,
        p_client_request_id: clientRequestId,
      });
    },
    async getQuarterDraw() {
      if (player) await session();
      return rpc<QuarterInfo>('get_quarter_draw');
    },

    // ------------------------------------------------------------- аккаунт
    async getMyAccount() {
      const uid = await myId();
      if (!uid) return null;
      const [a, m] = await Promise.all([
        rpc<AccountSummary>('get_my_account'),
        sb.from('memberships').select('auto_renew').eq('user_id', uid).maybeSingle(),
      ]);
      if (a?.membership) a.membership.auto_renew = !!(m.data as any)?.auto_renew;
      return a;
    },
    async getMySubscription() {
      return (await session()) ? rpc<SubscriptionState | null>('get_my_subscription') : null;
    },
    async cancelAutoRenew() {
      await rpc('cancel_auto_renew');
    },
    async applyInsuranceSwiss(stageId, teamA, teamB) {
      return rpc<{ used: number; limit: number }>('use_insurance_swiss', { p_stage: stageId, p_team_a: teamA, p_team_b: teamB });
    },
    async applyInsurancePlayoff(matchId, teamId) {
      return rpc<{ used: number; limit: number }>('use_insurance_playoff', { p_match: matchId, p_team: teamId });
    },
    async teamForm(teamIds) {
      return rpc<Record<string, TeamForm>>('team_form', { p_team_ids: teamIds });
    },
    async pickDistribution(stageId) {
      return rpc<PickDistribution>('stage_pick_distribution', { p_stage: stageId });
    },
    async proFlags(userIds) {
      if (!userIds.length) return new Set<string>();
      return new Set(await rpc<string[]>('pro_flags', { p_users: userIds.slice(0, 500) }));
    },
    async proLeaderboard(seasonId) {
      if (player) await session();
      const r = await rpc<ProLeaderboard>('season_leaderboard_pro', { p_season_id: seasonId, p_limit: 100 });
      return { ...r, rows: (r.rows ?? []).map((x: any) => nums(x, ['points', 'accuracy_pct', 'prize_cents'])) as any };
    },
    async myLeagues() {
      return rpc<League[]>('my_leagues');
    },
    async createLeague(name, isPrivate, scoring) {
      return rpc<{ id: string; invite_code: string }>('create_league', { p_name: name, p_private: isPrivate, p_scoring: scoring });
    },
    async joinLeague(code) {
      return rpc<{ id: string; name: string }>('join_league', { p_code: code });
    },
    async leaveLeague(id) {
      await rpc('leave_league', { p_id: id });
    },
    async leagueStandings(id) {
      const r = await rpc<LeagueStandings>('league_standings', { p_id: id });
      return { ...r, rows: r.rows.map((x: any) => nums(x, ['points', 'accuracy_pct'])) as any };
    },
    async listSupportTickets(all = false) {
      return rpc<SupportTicket[]>('support_tickets_list', { p_all: all });
    },
    async getSupportTicket(id) {
      return rpcMaybe<SupportTicket>('admin_support_ticket', { p_ticket: id });
    },
    async createSupportTicket(subject, body) {
      const args = { p_subject: subject, p_body: body };
      return (await rpcMaybe<{ id: string; priority: boolean }>('create_support_ticket', { ...args, p_lang: getLang() })) ?? rpc('create_support_ticket', args);
    },
    async replySupportTicket(id, body) {
      await rpc('reply_support_ticket', { p_ticket: id, p_body: body });
    },
    async closeSupportTicket(id) {
      await rpc('close_support_ticket', { p_ticket: id });
    },
    async supportChatSend(body, ticketId, guest) {
      if (!guest) await session();
      const args = { p_body: body, p_ticket: ticketId ?? null, p_guest_email: guest?.email ?? null, p_guest_token: guest?.token ?? null };
      return (await rpcMaybe<{ id: string; priority: boolean }>('support_chat_send', { ...args, p_lang: getLang() })) ?? rpc('support_chat_send', args);
    },
    async supportGuestList(token) {
      return rpc<SupportTicket[]>('support_guest_list', { p_guest_token: token });
    },
    async supportGuestClose(token, ticketId) {
      await rpc('support_guest_close', { p_guest_token: token, p_ticket: ticketId });
    },
    async supportClaimGuest(token) {
      return rpcMaybe<number>('support_claim_guest', { p_guest_token: token });
    },
    async supportStatus() {
      return rpc<{ online: boolean }>('support_status');
    },
    async supportHeartbeat() {
      await rpc('support_heartbeat');
    },
    subscribeSupport(cb) {
      // RLS отдаёт игроку только его сообщения, админу — все
      const ch = sb
        .channel(`support-${Math.random().toString(36).slice(2)}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'support_messages' }, () => cb())
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'support_tickets' }, () => cb())
        .subscribe();
      return () => {
        void sb.removeChannel(ch);
      };
    },
    async getMyPickemHistory() {
      return rpc<PickemHistoryRow[]>('get_my_pickem_history');
    },
    async getMyStagePicks(stageId) {
      return rpc<StagePickDetail>('get_my_stage_picks', { p_stage_id: stageId });
    },
    async getMyFinanceHistory() {
      return rpc<FinanceHistory>('get_my_finance_history');
    },

    // ------------------------------------------------------------- админ
    admin: {
      async saveTeam(t) {
        const { id, ...rest } = t;
        return save<Team>('teams', id, rest);
      },
      deleteTeam: (id) => remove('teams', id),
      async syncRanking(start = false) {
        return rpc<RankingSync>('admin_vrs_sync', { p_start: start });
      },
      async saveTournament(t) {
        // эти поля пишет только расчёт
        const { id, settled_at: _s, carryover_out_cents: _o, carryover_to: _t, ...rest } = t as any;
        void [_s, _o, _t];
        if (id) delete rest.carryover_in_cents;     // setJackpot: форма не должна вернуть прежнюю сумму
        return normTournament(await save('tournaments', id, rest));
      },
      async setJackpot(id, expected, value) {
        if (await rpcMaybe('admin_set_jackpot', { p_tournament_id: id, p_expected: expected, p_value: value })) return;
        // база без миграции 0025
        const row = await write(sb.from('tournaments').update({ carryover_in_cents: value }).eq('id', id).eq('carryover_in_cents', expected).select('carryover_in_cents'), 'JACKPOT_CHANGED');
        // между 0023 и 0025 уменьшить перенос прямой записью нельзя: база молча оставляет прежний
        if (Number(row.carryover_in_cents) !== value) throw new ApiError('NEEDS_MIGRATION');
      },
      async deleteTournament(id, confirm = false) {
        const r = await rpcMaybe<ConfirmResult>('admin_delete_tournament', { p_tournament_id: id, p_confirm: confirm });
        if (r) return r;
        // база без миграции 0025: вернуть перенос в банк некому, поэтому удаляем только турнир без него
        const rows = await direct(sb.from('tournaments').delete().eq('id', id).eq('carryover_in_cents', 0).select('id'));
        if (!rows.length) throw new ApiError('NEEDS_MIGRATION');
        return { ok: true, entries: 0 };
      },
      async saveStage(id, patch) {
        await save('stages', id, patch);
      },
      async setStage(stageId, status, lockAt) {
        await rpc('admin_set_stage', { p_stage_id: stageId, p_status: status, p_lock_at: lockAt ?? null });
      },
      async advanceStage(stageId, invited, nextLockAt, openNext) {
        return rpc('advance_tournament_stage', { p_stage_id: stageId, p_invited: invited, p_next_lock_at: nextLockAt, p_open_next: openNext });
      },
      async setStageTeams(stageId, teamIds, expected) {
        if (await rpcMaybe('admin_set_stage_teams', { p_stage_id: stageId, p_team_ids: teamIds, p_expected: expected ?? null })) return;
        // база без миграции 0025
        const current = (must(await sb.from('stage_teams').select('team_id').eq('stage_id', stageId)) as any[]).map(
          (r) => r.team_id as string,
        );
        const remove = current.filter((id) => !teamIds.includes(id));
        if (remove.length) await direct(sb.from('stage_teams').delete().eq('stage_id', stageId).in('team_id', remove));
        const rows = teamIds.map((team_id, i) => ({ stage_id: stageId, team_id, seed: i + 1 }));
        if (rows.length) await direct(sb.from('stage_teams').upsert(rows, { onConflict: 'stage_id,team_id' }));
      },
      async replaceStageTeam(stageId, oldId, newId, confirm = false) {
        return rpcNew<ConfirmResult>('admin_replace_stage_team', { p_stage_id: stageId, p_old: oldId, p_new: newId, p_confirm: confirm });
      },
      async setPlayoffPairs(stageId, pairs, confirm = false) {
        const r = await rpcMaybe<ConfirmResult>('admin_set_playoff_pairs', { p_stage_id: stageId, p_pairs: pairs, p_confirm: confirm });
        if (r) return r;
        // база без миграции 0025
        for (const { slot, team_a, team_b } of pairs) await write(sb.from('playoff_matches').update({ team_a, team_b }).eq('stage_id', stageId).eq('round', 1).eq('slot', slot).select('id'));
        return { ok: true, entries: 0 };
      },
      async clearStageResults(stageId) {
        await rpcNew('admin_clear_stage_results', { p_stage_id: stageId });
      },
      async setMatchWinner(matchId, teamId, seen) {
        const q = sb.from('playoff_matches').update({ winner: teamId }).eq('id', matchId);
        await write((seen === undefined ? q : seen ? q.eq('winner', seen) : q.is('winner', null)).select('id'), 'DATA_CHANGED');
      },
      async setMatchScore(matchId, scoreA, scoreB) {
        await save('playoff_matches', matchId, { score_a: scoreA, score_b: scoreB });
      },
      async setMatchTime(matchId, startsAt) {
        await save('playoff_matches', matchId, { starts_at: startsAt });
      },
      async saveSwissMatch(m) {
        const { id, ...rest } = m;
        await save('swiss_matches', id, rest);
      },
      deleteSwissMatch: (id) => remove('swiss_matches', id),
      async deriveSwissResults(stageId) {
        return rpc('admin_derive_swiss_results', { p_stage_id: stageId });
      },
      async setSwissResults(stageId, results, expected) {
        const args = { p_stage_id: stageId, p_results: results };
        if (!(await rpcMaybe('admin_set_swiss_results', { ...args, p_expected: expected ?? null }))) await rpc('admin_set_swiss_results', args);   // база без миграции 0025
      },
      async saveQuestion(q) {
        const { id, ...rest } = q;
        return (await save<{ id: string }>('bonus_questions', id, rest)).id;
      },
      deleteQuestion: (id) => remove('bonus_questions', id),
      async saveOption(o) {
        const { id, ...rest } = o;
        return (await save<{ id: string }>('bonus_options', id, rest)).id;
      },
      deleteOption: (id) => remove('bonus_options', id),
      async setCorrectOption(questionId, optionId) {
        await save('bonus_questions', questionId, { correct_option_id: optionId });
      },
      async setQuestionVoid(questionId, isVoid) {
        await save('bonus_questions', questionId, { is_void: isVoid });
      },
      async previewSettlement(id) {
        return rpc<SettlementPreview>('admin_preview_settlement', { p_tournament_id: id });
      },
      async settleTournament(id) {
        return rpc<SettleSummary>('settle_tournament', { p_tournament_id: id });
      },
      async saveSeason(s) {
        const { id, rollover_cents: _r, ...rest } = s; // остаток пополняет только расчёт
        void _r;
        return normSeason(await save('seasons', id, rest));
      },
      async settleSeason(id) {
        return rpc<SettleSummary>('settle_season', { p_season_id: id });
      },
      async savePlan(p) {
        const { id, ...rest } = p;
        await save('subscription_plans', id, rest);
      },
      async supportSettings() {
        return rpc<SupportSettings>('admin_support_settings');
      },
      async saveSupportSettings(s) {
        await write(sb.from('support_settings').update({ ...s, updated_at: new Date().toISOString() }).eq('id', 1).select('id'));
      },
      async listPaymentMethods() {
        return (await rpcMaybe<PaymentMethod[]>('admin_payment_methods')) ?? (must(await sb.from('payment_methods').select('*').order('sort')) as PaymentMethod[]);
      },
      async paymentAlerts() {
        return rpcMaybe<PaymentAlert[]>('admin_payment_alerts');
      },
      async savePaymentMethod(m) {
        const { code, ...rest } = m;
        await write(sb.from('payment_methods').update({ ...rest, updated_at: new Date().toISOString() }).eq('code', code).select('code'));
      },
      async listPaymentIntents(limit = 50) {
        await session(); // гостю база отвечает пустым списком
        const rows = must(
          await sb
            .from('payment_intents')
            .select('id, user_id, method_code, amount_cents, currency, status, provider, provider_ref, failure, created_at, subscription_plans(title)')
            .order('created_at', { ascending: false })
            .limit(limit),
        ) as any[];
        const ids = [...new Set(rows.map((r) => r.user_id))];
        const names = new Map((ids.length ? (must(await sb.from('profiles').select('id, username').in('id', ids)) as any[]) : []).map((p) => [p.id, p.username]));
        return rows.map((r) => ({ ...nums(r, ['amount_cents']), plan_title: r.subscription_plans?.title, username: names.get(r.user_id) })) as PaymentIntent[];
      },
      async saveTier(t) {
        const { tier, ...rest } = t;
        await write(sb.from('tenure_tiers').update(rest).eq('tier', tier).select('tier'));
      },
      async saveClubSettings(s) {
        const { id: _id, carryover_bank_cents: _b, ...rest } = s; // банк переноса меняет только расчёт
        void [_id, _b];
        await write(sb.from('club_settings').update({ ...rest, updated_at: new Date().toISOString() }).eq('id', 1).select('id'));
      },
      async findUsers(query) {
        await session();
        return must(
          await sb.from('profiles').select('id, username').ilike('username', `%${query.replace(/[\\%_]/g, '\\$&')}%`).order('username').limit(10),
        ) as { id: string; username: string }[];
      },
      async grantSubscription(userId, planCode, requestId) {
        const args = { p_user: userId, p_plan_code: planCode };
        return (await rpcMaybe('admin_grant_subscription', { ...args, p_request_id: requestId })) ?? rpc('admin_grant_subscription', args);
      },
      async listWithdrawals(doneOffset = 0) {
        const r = await rpcMaybe<WithdrawalQueue>('admin_withdrawals', { p_done_limit: 100, p_done_offset: doneOffset });
        if (r) return r;
        await session();
        // база без миграции 0024. Два запроса: в одном завершённые заявки вытеснили бы новые — ответ не длиннее 1000 строк
        const list = (columns = '*', options?: { count: 'exact' }) => sb.from('withdrawals').select(columns, options);
        const [active, closed] = await Promise.all([
          list().not('status', 'in', '(completed,rejected)').order('priority', { ascending: false }).order('created_at'),
          list('*', { count: 'exact' }).in('status', ['completed', 'rejected']).order('updated_at', { ascending: false }).range(doneOffset, doneOffset + 99),
        ]);
        const rows = [...(must(active) as any[]), ...(must(closed) as any[])];
        const ids = [...new Set(rows.map((r) => r.user_id))];
        const profiles = ids.length
          ? (must(await sb.from('profiles').select('id, username').in('id', ids)) as any[])
          : [];
        const names = new Map(profiles.map((p) => [p.id, p.username]));
        const all = rows.map((r) => ({ ...nums(r, ['amount_cents']), username: names.get(r.user_id) })) as Withdrawal[];
        const open = all.splice(0, active.data!.length);
        return { open, done: all, done_total: closed.count ?? doneOffset + all.length };
      },
      async uploadTeamLogo(file, tag) {
        // тип — по содержимому файла, а не по имени
        const { type, ext } = await checkLogo(file);
        await session();
        const path = `${tag.toLowerCase().replace(/[^a-z0-9]/g, '') || 'team'}-${Date.now()}.${ext}`;
        const { error } = await sb.storage.from('team-logos').upload(path, file, { upsert: false, contentType: type, cacheControl: '31536000' });
        if (error) throw new ApiError(error.message);
        return sb.storage.from('team-logos').getPublicUrl(path).data.publicUrl;
      },
      async userDossier(userId) {
        return rpc<UserDossier>('admin_user_dossier', { p_user_id: userId });
      },
      async userStagePicks(userId, stageId) {
        return rpc<StagePickDetail>('admin_user_stage_picks', { p_user_id: userId, p_stage_id: stageId });
      },
      async review(id) {
        return rpc<Record<string, unknown>>('admin_withdrawal_review', { p_id: id });
      },
      async setWithdrawalStatus(id, status, note) {
        await rpc('admin_set_withdrawal_status', { p_id: id, p_status: status, p_note: note ?? null });
      },
      async verifySteam(userId) {
        const r = await rpc<RpcResult>('admin_verify_steam', { p_user: userId });
        if (!r.ok) throw new ApiError(r.error ?? 'STEAM_NOT_LINKED');
      },
      async unlinkSteam(userId) {
        const r = await rpcNew<RpcResult>('admin_unlink_steam', { p_user: userId });
        if (!r.ok) throw new ApiError(r.error ?? 'STEAM_NOT_LINKED');
      },
      async releasePayoutDetails(method, details) {
        const r = await rpcNew<RpcResult & { user_id?: string }>('admin_release_payout_details', { p_method: method, p_details: details });
        if (!r.ok) throw new ApiError(r.error === 'PAYOUT_ACCOUNT_NOT_FOUND' ? 'PAYOUT_DETAILS_NOT_FOUND' : (r.error ?? 'BAD_PAYLOAD'));
        return { user_id: r.user_id };
      },
      async signIns(all = false) {
        return rpcMaybe<AdminSignIns>('admin_sign_ins', { p_all: all });
      },
      async setBan(userId, banned, reason) {
        await rpc('admin_set_ban', { p_user: userId, p_banned: banned, p_reason: reason ?? null });
      },
      async listQuarterDraws() {
        return rpc<QuarterDraw[]>('admin_list_quarter_draws');
      },
      async saveQuarterDraw(d) {
        return rpc<string>('admin_save_quarter_draw', { p: d });
      },
      async quarterQualifiers(id) {
        return rpc<QuarterQualifier[]>('admin_quarter_qualifiers', { p_id: id });
      },
      async settleQuarterDraw(id) {
        return rpc<QuarterSettleSummary>('admin_settle_quarter_draw', { p_id: id });
      },
    },
  };
}
