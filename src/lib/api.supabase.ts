import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Api, Session } from './api';
import type {
  AccountSummary,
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
  LedgerRow,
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

function must<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data as T;
}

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
  const sb: SupabaseClient = createClient(url, anonKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  });

  const rpc = async <T = any>(fn: string, args?: Record<string, unknown>): Promise<T> => must(await sb.rpc(fn, args)) as T;

  /** функция из более новой миграции: пока её нет на сервере, раздел просто не показывается */
  const rpcMaybe = async <T = any>(fn: string, args?: Record<string, unknown>): Promise<T | null> => {
    const res = await sb.rpc(fn, args);
    return res.error?.code === 'PGRST202' ? null : (must(res) as T);
  };

  const toSession = (s: any): Session | null =>
    s?.user ? { userId: s.user.id, email: s.user.email ?? null, createdAt: s.user.created_at, lastSignInAt: s.user.last_sign_in_at } : null;

  return {
    mode: 'supabase',

    // ------------------------------------------------------------- auth
    async getSession() {
      const { data } = await sb.auth.getSession();
      return toSession(data.session);
    },
    onAuthChange(cb) {
      const { data } = sb.auth.onAuthStateChange((_e, s) => cb(toSession(s)));
      return () => data.subscription.unsubscribe();
    },
    async signIn(email) {
      const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: window.location.origin + import.meta.env.BASE_URL } });
      if (error) throw new Error(error.message);
    },
    async signOut() {
      await sb.auth.signOut();
    },

    // ------------------------------------------------------------- публичное
    async listTournaments() {
      const rows = must(await sb.from('tournaments').select('*').order('starts_at', { ascending: false }));
      return (rows as any[]).map(normTournament);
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
      // числами приводим только скаляры: tiers и tier_pcts — массивы
      const scalar = Object.keys(p).filter((k) => typeof p[k] === 'string' && k !== 'tournament_id');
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
      return rows.map((r) => nums(r, ['rank', 'points', 'tournaments', 'perfect', 'accuracy_pct', 'prize_cents'])) as LeaderRow[];
    },
    async liveScore(tournamentId, leagueId) {
      return rpcMaybe<LiveScore>('get_live_score', { p_tournament_id: tournamentId, p_league_id: leagueId ?? null });
    },
    async getCoin(tournamentId) {
      return (await rpcMaybe<Coin[]>('get_coins', { p_tournament_id: tournamentId }))?.[0] ?? null;
    },
    async myCoins() {
      const { data } = await sb.auth.getSession();
      return data.session ? ((await rpcMaybe<Coin[]>('get_coins')) ?? []) : [];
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
      const { data } = await sb.auth.getSession();
      if (!data.session) return null;
      const [c, m] = await Promise.all([
        rpc<ClubInfo | null>('get_my_club'),
        sb.from('memberships').select('auto_renew').eq('user_id', data.session.user.id).maybeSingle(),
      ]);
      if (!c) return null;
      return {
        ...nums(c as any, ['season_bonus_pct']),
        auto_renew: !!(m.data as any)?.auto_renew,
        wallet: nums(c.wallet as any, ['available_cents', 'held_cents', 'lifetime_won_cents']),
      } as ClubInfo;
    },
    async getMyEntry(tournamentId) {
      const { data } = await sb.auth.getSession();
      if (!data.session) return { entry_id: null, swiss: [], playoffs: [], bonus: [], score: null };
      const e = await rpc<MyEntry | null>('get_my_entry', { p_tournament_id: tournamentId });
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
        await sb.from('payment_methods').select('code, kind, title, network, provider, checkout_url, is_enabled, sort, regions, recurring').order('sort'),
      ) as PaymentMethod[];
    },
    async startCheckout(planCode, methodCode) {
      const { data } = await sb.auth.getSession();
      if (!data.session) throw new Error('AUTH_REQUIRED');
      // сумму и валюту сервер берёт из тарифа; клиент передаёт только план и способ
      const res = await rpc<{ checkout_url: string }>('create_payment_intent', { p_plan_code: planCode, p_method: methodCode });
      return res.checkout_url;
    },
    async getPaymentIntent(id) {
      const row = must(
        await sb.from('payment_intents').select('id, method_code, amount_cents, currency, status, provider, provider_ref, failure, created_at').eq('id', id).maybeSingle(),
      ) as any;
      return row ? (nums(row, ['amount_cents']) as PaymentIntent) : null;
    },
    async cancelSubscription() {
      await rpc('cancel_my_subscription');
    },
    async linkSteam(steamId) {
      return rpc<RpcResult>('link_steam', { p_steam_id: steamId });
    },
    async listPayoutAccounts() {
      return must(
        await sb.from('payout_accounts').select('id, method, details_masked, created_at').order('created_at'),
      ) as PayoutAccount[];
    },
    async addPayoutAccount(method, details) {
      return rpc<RpcResult>('add_payout_account', { p_method: method, p_details: details });
    },
    async removePayoutAccount(id) {
      return rpc<RpcResult>('remove_payout_account', { p_id: id });
    },
    async listMyWithdrawals() {
      const rows = must(await sb.from('withdrawals').select('*').order('created_at', { ascending: false })) as any[];
      return rows.map((r) => nums(r, ['amount_cents'])) as Withdrawal[];
    },
    async requestWithdrawal(accountId, amountCents, clientRequestId) {
      return rpc<RpcResult>('request_withdrawal', {
        p_payout_account_id: accountId,
        p_amount_cents: amountCents,
        p_client_request_id: clientRequestId,
      });
    },
    async getQuarterDraw() {
      return rpc<QuarterInfo>('get_quarter_draw');
    },
    async listLedger() {
      const rows = must(await sb.from('ledger').select('*').order('id', { ascending: false }).limit(50)) as any[];
      return rows.map((r) => nums(r, ['amount_cents', 'balance_after_cents'])) as LedgerRow[];
    },

    // ------------------------------------------------------------- аккаунт
    async getMyAccount() {
      const { data } = await sb.auth.getSession();
      if (!data.session) return null;
      const [a, m] = await Promise.all([
        rpc<AccountSummary>('get_my_account'),
        sb.from('memberships').select('auto_renew').eq('user_id', data.session.user.id).maybeSingle(),
      ]);
      if (a?.membership) a.membership.auto_renew = !!(m.data as any)?.auto_renew;
      return a;
    },
    async getMySubscription() {
      const { data } = await sb.auth.getSession();
      if (!data.session) return null;
      return rpc<SubscriptionState | null>('get_my_subscription');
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
    async createSupportTicket(subject, body) {
      return rpc<{ id: string; priority: boolean }>('create_support_ticket', { p_subject: subject, p_body: body });
    },
    async replySupportTicket(id, body) {
      await rpc('reply_support_ticket', { p_ticket: id, p_body: body });
    },
    async closeSupportTicket(id) {
      await rpc('close_support_ticket', { p_ticket: id });
    },
    async supportChatSend(body, ticketId, guest) {
      return rpc<{ id: string; priority: boolean }>('support_chat_send', {
        p_body: body,
        p_ticket: ticketId ?? null,
        p_guest_email: guest?.email ?? null,
        p_guest_token: guest?.token ?? null,
      });
    },
    async supportGuestList(token) {
      return rpc<SupportTicket[]>('support_guest_list', { p_guest_token: token });
    },
    async supportGuestClose(token, ticketId) {
      await rpc('support_guest_close', { p_guest_token: token, p_ticket: ticketId });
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
        const q = id ? sb.from('teams').update(rest).eq('id', id) : sb.from('teams').insert(rest);
        return must(await q.select().single()) as Team;
      },
      async deleteTeam(id) {
        must(await sb.from('teams').delete().eq('id', id));
      },
      async syncRanking(start = false) {
        return rpc<RankingSync>('admin_vrs_sync', { p_start: start });
      },
      async saveTournament(t) {
        const { id, settled_at: _s, carryover_out_cents: _o, ...rest } = t as any;
        void _o;
        void _s;
        const q = id ? sb.from('tournaments').update(rest).eq('id', id) : sb.from('tournaments').insert(rest);
        return normTournament(must(await q.select().single()));
      },
      async deleteTournament(id) {
        must(await sb.from('tournaments').delete().eq('id', id));
      },
      async saveStage(id, patch) {
        must(await sb.from('stages').update(patch).eq('id', id));
      },
      async setStage(stageId, status, lockAt) {
        await rpc('admin_set_stage', { p_stage_id: stageId, p_status: status, p_lock_at: lockAt ?? null });
      },
      async advanceStage(stageId, invited, nextLockAt, openNext) {
        return rpc('advance_tournament_stage', { p_stage_id: stageId, p_invited: invited, p_next_lock_at: nextLockAt, p_open_next: openNext });
      },
      async setStageTeams(stageId, teamIds) {
        const current = (must(await sb.from('stage_teams').select('team_id').eq('stage_id', stageId)) as any[]).map(
          (r) => r.team_id as string,
        );
        const remove = current.filter((id) => !teamIds.includes(id));
        if (remove.length) must(await sb.from('stage_teams').delete().eq('stage_id', stageId).in('team_id', remove));
        const rows = teamIds.map((team_id, i) => ({ stage_id: stageId, team_id, seed: i + 1 }));
        if (rows.length) must(await sb.from('stage_teams').upsert(rows, { onConflict: 'stage_id,team_id' }));
      },
      async setMatchTeams(matchId, teamA, teamB) {
        must(await sb.from('playoff_matches').update({ team_a: teamA, team_b: teamB }).eq('id', matchId));
      },
      async setMatchWinner(matchId, teamId) {
        must(await sb.from('playoff_matches').update({ winner: teamId }).eq('id', matchId));
      },
      async setMatchScore(matchId, scoreA, scoreB) {
        must(await sb.from('playoff_matches').update({ score_a: scoreA, score_b: scoreB }).eq('id', matchId));
      },
      async saveSwissMatch(m) {
        const { id, ...rest } = m;
        must(id ? await sb.from('swiss_matches').update(rest).eq('id', id) : await sb.from('swiss_matches').insert(rest));
      },
      async deleteSwissMatch(id) {
        must(await sb.from('swiss_matches').delete().eq('id', id));
      },
      async deriveSwissResults(stageId) {
        return rpc<{ count: number; complete: boolean }>('admin_derive_swiss_results', { p_stage_id: stageId });
      },
      async setSwissResults(stageId, results) {
        await rpc('admin_set_swiss_results', { p_stage_id: stageId, p_results: results });
      },
      async saveQuestion(q) {
        const { id, ...rest } = q;
        const res = id
          ? await sb.from('bonus_questions').update(rest).eq('id', id).select('id').single()
          : await sb.from('bonus_questions').insert(rest).select('id').single();
        return (must(res) as any).id as string;
      },
      async deleteQuestion(id) {
        must(await sb.from('bonus_questions').delete().eq('id', id));
      },
      async saveOption(o) {
        const { id, ...rest } = o;
        const res = id
          ? await sb.from('bonus_options').update(rest).eq('id', id).select('id').single()
          : await sb.from('bonus_options').insert(rest).select('id').single();
        return (must(res) as any).id as string;
      },
      async deleteOption(id) {
        must(await sb.from('bonus_options').delete().eq('id', id));
      },
      async setCorrectOption(questionId, optionId, isVoid = false) {
        must(
          await sb.from('bonus_questions').update({ correct_option_id: optionId, is_void: isVoid }).eq('id', questionId),
        );
      },
      async previewSettlement(id) {
        return rpc<SettlementPreview>('admin_preview_settlement', { p_tournament_id: id });
      },
      async settleTournament(id) {
        return rpc<SettleSummary>('settle_tournament', { p_tournament_id: id });
      },
      async saveSeason(s) {
        const { id, ...rest } = s;
        const q = id ? sb.from('seasons').update(rest).eq('id', id) : sb.from('seasons').insert(rest);
        return normSeason(must(await q.select().single()));
      },
      async settleSeason(id) {
        return rpc<SettleSummary>('settle_season', { p_season_id: id });
      },
      async savePlan(p) {
        const { id, ...rest } = p;
        must(id ? await sb.from('subscription_plans').update(rest).eq('id', id) : await sb.from('subscription_plans').insert(rest));
      },
      async supportSettings() {
        return rpc<SupportSettings>('admin_support_settings');
      },
      async saveSupportSettings(s) {
        must(await sb.from('support_settings').update({ ...s, updated_at: new Date().toISOString() }).eq('id', 1));
      },
      async savePaymentMethod(m) {
        const { code, ...rest } = m;
        must(await sb.from('payment_methods').update({ ...rest, updated_at: new Date().toISOString() }).eq('code', code));
      },
      async listPaymentIntents(limit = 50) {
        const rows = must(
          await sb
            .from('payment_intents')
            .select('id, user_id, method_code, amount_cents, currency, status, provider, provider_ref, failure, created_at, subscription_plans(title)')
            .order('created_at', { ascending: false })
            .limit(limit),
        ) as any[];
        return rows.map((r) => ({ ...nums(r, ['amount_cents']), plan_title: r.subscription_plans?.title })) as PaymentIntent[];
      },
      async saveTier(t) {
        const { tier, ...rest } = t;
        must(await sb.from('tenure_tiers').update(rest).eq('tier', tier));
      },
      async saveClubSettings(s) {
        const { id: _id, ...rest } = s;
        void _id;
        must(await sb.from('club_settings').update({ ...rest, updated_at: new Date().toISOString() }).eq('id', 1));
      },
      async findUsers(query) {
        return must(
          await sb.from('profiles').select('id, username').ilike('username', `%${query}%`).limit(10),
        ) as { id: string; username: string }[];
      },
      async grantSubscription(userId, planCode) {
        return rpc<RpcResult>('admin_grant_subscription', { p_user: userId, p_plan_code: planCode });
      },
      async listWithdrawals() {
        const rows = must(
          await sb.from('withdrawals').select('*').order('priority', { ascending: false }).order('created_at'),
        ) as any[];
        const ids = [...new Set(rows.map((r) => r.user_id))];
        const profiles = ids.length
          ? (must(await sb.from('profiles').select('id, username').in('id', ids)) as any[])
          : [];
        const names = new Map(profiles.map((p) => [p.id, p.username]));
        return rows.map((r) => ({ ...nums(r, ['amount_cents']), username: names.get(r.user_id) })) as Withdrawal[];
      },
      async uploadTeamLogo(file, tag) {
        const ext = (file.name.split('.').pop() || 'png').toLowerCase().replace(/[^a-z0-9]/g, '');
        const path = `${tag.toLowerCase().replace(/[^a-z0-9]/g, '') || 'team'}-${Date.now()}.${ext}`;
        const { error } = await sb.storage.from('team-logos').upload(path, file, { upsert: false, contentType: file.type || undefined, cacheControl: '31536000' });
        if (error) throw new Error(error.message);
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
        if (!r.ok) throw new Error(r.error);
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
