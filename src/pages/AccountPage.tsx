import clsx from 'clsx';
import { useSeo } from '../seo/useSeo';
import { useMemo, useState } from 'react';
import { periodShort } from '../lib/billing';
import { useSubscription } from '../hooks/useSubscription';
import { ProBadge } from '../components/pro';
import { MySubscriptionPanel } from '../features/pro/MySubscription';
import { SupportPanel } from './SupportPage';
import { rememberNext } from '../lib/next';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { useAsync } from '../hooks/useAsync';
import { Button, Field, Loader, Tabs } from '../components/ui';
import { Avatar, TierBadge } from '../components/club';
import { CoinIcon, CoinShelf, bestCoin, coinTitle } from '../components/coin';
import { Briefing, BriefingLayout, RewardRow } from '../components/Briefing';
import { FinanceHistoryView, PickemHistory, VERIFY_META, VerificationSteps, VerifyPill } from '../components/profile';
import { ERROR_TEXT, PAYOUT_METHODS, TIER_META } from '../lib/constants';
import { dateShort, money, num } from '../lib/format';
import type { AccountSummary, Coin, PayoutMethod, RpcResult } from '../lib/types';
import { t as tt, tr } from '../i18n';

type Tab = 'history' | 'finance' | 'security' | 'subscription' | 'support';

/*
 * Аккаунт / Профиль игрока. Только отображение серверных данных:
 * сводка (get_my_account), история Pick'Em (get_my_pickem_history), финансы (get_my_finance_history).
 * Изменять здесь можно лишь привязки — через те же RPC, что и в «Выплатах» (link_steam, add/remove_payout_account).
 */
export function AccountPage() {
  useSeo({ kind: 'account' });
  const { session, ready, club, refreshClub, toast, fail } = useApp();
  const sub = useSubscription();
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = (['history', 'finance', 'security', 'subscription', 'support'].includes(params.get('tab') ?? '') ? params.get('tab') : 'history') as Tab;

  const account = useAsync(() => (session ? api.getMyAccount() : Promise.resolve(null)), [session?.userId, club?.steam_id, club?.status, sub.plan, sub.cancelAtPeriodEnd]);
  const history = useAsync(() => (session ? api.getMyPickemHistory() : Promise.resolve([])), [session?.userId]);
  // монеты — витрина: если они не загрузились, профиль работает без них
  const coins = useAsync(() => (session ? api.myCoins() : Promise.resolve([])), [session?.userId]);
  const teamsQ = useAsync(() => api.listTeams(), []);
  const teamMap = useMemo(() => new Map((teamsQ.data ?? []).map((t) => [t.id, t])), [teamsQ.data]);
  const finance = useAsync(() => (session ? api.getMyFinanceHistory() : Promise.resolve({ withdrawals: [], ledger: [] })), [session?.userId]);

  if (!ready) return <Loader />;
  if (!session) {
    rememberNext(`/account${params.get('tab') ? `?tab=${params.get('tab')}` : ''}`);
    return <Navigate to="/login" replace />;
  }
  if (account.loading && !account.data) return <Loader />;
  const a = account.data;
  if (!a) return <Loader />;

  const tier = a.tier ? TIER_META[a.tier] : null;
  const counts = {
    history: history.data?.length ?? 0,
    finance: (finance.data?.withdrawals.length ?? 0) + (finance.data?.ledger.length ?? 0),
  };

  return (
    <div className="phone-fit gap-1.5 lg:gap-3">
      <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1">
        <h1 className="font-display text-[20px] leading-tight text-white lg:text-[30px] lg:leading-none">{tt('Аккаунт игрока')}</h1>
        <span className="hidden text-[13px] text-mute sm:inline">{tt('История прогнозов, выплаты, подписка и привязки в одном месте')}</span>
        <Button variant="ghost" size="sm" className="ml-auto max-md:h-7 max-md:px-2" onClick={() => api.signOut().then(() => nav('/tournaments'))}>{tt('Выйти')}</Button>
      </div>

      <BriefingLayout fit briefing={<AccountBriefing a={a} bonusPct={club?.season_bonus_pct ?? 0} />}>
        <div className="flex min-h-0 flex-1 flex-col gap-1.5 lg:gap-3">
          <ProfileHeader a={a} tierColor={tier?.color} coin={bestCoin(coins.data ?? [])} />

          <section className="flex min-h-0 flex-1 flex-col rounded-md border border-line bg-carbon">
            <Tabs<Tab>
              className="shrink-0 px-2 max-md:[&_button]:px-2.5 max-md:[&_button]:py-2 max-md:[&_button]:text-[12px]"
              value={tab}
              onChange={(k) => setParams(k === 'history' ? {} : { tab: k }, { replace: true })}
              items={[
                { key: 'history', label: tt('История прогнозов'), badge: <Count n={counts.history} /> },
                { key: 'finance', label: tt('Финансовая история'), badge: <Count n={counts.finance} /> },
                { key: 'security', label: tt('Привязки и безопасность'), badge: <VerifyDot s={a.verification.status} /> },
                { key: 'subscription', label: tt('Моя подписка'), badge: sub.hasProBadge ? <ProBadge /> : undefined },
                { key: 'support', label: tt('Поддержка') },
              ]}
            />
            <div className="phone-scroll p-3 max-md:p-2">
              {tab === 'history' &&
                (history.loading && !history.data ? (
                  <Loader />
                ) : (
                  <>
                    <CoinShelf coins={coins.data ?? []} />
                    <PickemHistory rows={history.data ?? []} loadPicks={(id) => api.getMyStagePicks(id)} teams={teamMap} />
                  </>
                ))}
              {tab === 'finance' &&
                (finance.loading && !finance.data ? (
                  <Loader />
                ) : (
                  <FinanceHistoryView data={finance.data ?? { withdrawals: [], ledger: [] }} onCopy={(id) => toast(tt('ID заявки {slice}… скопирован', { slice: id.slice(0, 8) }), 'info')} />
                ))}
              {tab === 'subscription' && <MySubscriptionPanel />}
              {tab === 'support' && <SupportPanel />}
              {tab === 'security' && (
                <SecurityPanel
                  a={a}
                  onChanged={async () => {
                    await Promise.all([account.reload(), refreshClub()]);
                  }}
                  toast={toast}
                  fail={fail}
                />
              )}
            </div>
          </section>
        </div>
      </BriefingLayout>
    </div>
  );
}

function Count({ n }: { n: number }) {
  return <span className="num rounded-sm bg-white/[0.06] px-1.5 text-[11px] text-fog">{n}</span>;
}

function VerifyDot({ s }: { s: AccountSummary['verification']['status'] }) {
  const c = { verified: 'bg-emerald', pending: 'bg-gold', incomplete: 'bg-mute', flagged: 'bg-ruby' }[s];
  return <span className={clsx('h-2 w-2 rounded-full', c)} aria-label={VERIFY_META[s].label} />;
}

// ----------------------------------------------------------------- шапка / сводка профиля

function ProfileHeader({ a, tierColor, coin }: { a: AccountSummary; tierColor?: string; coin: Coin | null }) {
  const m = a.membership;
  const active = a.club_active && m?.status === 'active';
  const subText = !m || m.status === 'none' || m.status === 'expired' ? tt('не подключена') : m.status === 'canceled' ? tt('отменена · доступ до {period_end}', { period_end: dateShort(m.period_end) }) : m.auto_renew ? tt('следующий период с {period_end}', { period_end: dateShort(m.period_end) }) : tt('активна до {period_end}', { period_end: dateShort(m.period_end) });
  const kpis = [
    { k: tt('Точность Pick’Em'), v: a.career.accuracy_pct != null ? `${num(a.career.accuracy_pct, 1)}%` : '—', tone: 'text-white' },
    { k: tt('Всего выиграно'), v: money(a.wallet.lifetime_won_cents), tone: 'text-emerald' },
    { k: tt('Место в сезоне'), v: a.season?.rank ? `#${a.season.rank}` : '—', sub: a.season?.rank ? tt('{num} очк. · из {players}', { num: num(a.season.points ?? 0, 1), players: a.season.players }) : tt('нет очков'), tone: 'text-white' },
    { k: tt('Турниров / идеальных'), v: `${a.career.tournaments} / ${a.career.perfect}`, sub: a.career.shields_used ? tt('защита: {shields_used}', { shields_used: a.career.shields_used }) : undefined, tone: 'text-white' },
  ];
  return (
    <section
      className={clsx('relative shrink-0 overflow-hidden rounded-md border bg-carbon p-2.5 sm:p-4', a.tier === 'legend' ? 'border-gold/60' : 'border-line')}
      aria-label={tt('Сводка профиля')}
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 sm:gap-y-3">
        <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
          <span className="sm:hidden">
            <Avatar name={a.username} gold={a.tier === 'legend'} size={36} />
          </span>
          <span className="hidden sm:block">
            <Avatar name={a.username} gold={a.tier === 'legend'} size={52} />
          </span>
          <div className="min-w-0">
            <div className="flex min-w-0 items-center gap-2">
              <span className="truncate font-display text-[17px] font-semibold leading-none text-white sm:text-2xl">{a.username}</span>
              {coin && <CoinIcon level={coin.level} className="h-5 w-5 sm:h-7 sm:w-7" label={`${coinTitle(coin.level)} · ${coin.name}`} />}
              <ProfileProBadge />
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-1.5 sm:mt-1.5">
              <TierBadge tier={a.tier} />
              <span className="num text-[11px] text-mute">{tr('{v} мес. подряд', { v: m?.streak_months ?? 0 })}</span>
              <VerifyPill status={a.verification.status} />
            </div>
            <div className="num mt-1 hidden text-[12px] text-mute sm:block">
              ID {a.user_id.slice(0, 8).toUpperCase()}
              {a.created_at && <>{tr(' · в клубе с {created_at}', { created_at: dateShort(a.created_at) })}</>}
            </div>
          </div>
        </div>
        <div className="grid min-w-0 grid-cols-2 gap-px overflow-hidden rounded border border-line bg-line max-sm:basis-full sm:ml-auto sm:max-w-md sm:flex-1">
          <div className="bg-ink px-2.5 py-1.5 sm:px-3 sm:py-2">
            <div className="text-[12px] font-semibold text-mute">Major Club Pass</div>
            <div className={clsx('text-sm font-bold', active ? 'text-white' : 'text-fog')} style={active && tierColor ? { color: tierColor } : undefined}>
              {a.plan ? `${money(a.plan.price_cents, a.plan.currency)} / ${periodShort(a.plan)}` : tt('Подписка')}
            </div>
            <div className="truncate text-[11px] text-mute">{subText}</div>
            <Link to="/club" className="mt-0.5 inline-block text-[12px] text-fog underline-offset-2 hover:text-white hover:underline">
              {active ? tt('Управлять подпиской') : tt('Подключить')}
            </Link>
          </div>
          <Link to="/payouts" className="bg-ink px-2.5 py-1.5 transition-colors hover:bg-carbon sm:px-3 sm:py-2">
            <div className="text-[12px] font-semibold text-mute">{tt('Доступно к выводу')}</div>
            <div className="num text-[15px] font-bold leading-tight text-emerald sm:text-lg">{money(a.wallet.available_cents)}</div>
            <div className="text-[11px] text-mute">{tr('в заявках {held_cents}', { held_cents: money(a.wallet.held_cents) })}</div>
          </Link>
        </div>
      </div>
      <dl className="mt-2 grid grid-cols-4 gap-px overflow-hidden rounded border border-line bg-line sm:mt-3">
        {kpis.map((x) => (
          <div key={x.k} className="min-w-0 bg-ink px-1.5 py-1 sm:px-3 sm:py-2">
            <dt className="truncate text-[12px] text-mute">{x.k}</dt>
            <dd className={clsx('num truncate text-[13px] font-bold leading-tight sm:text-lg', x.tone)}>{x.v}</dd>
            {x.sub && <dd className="hidden truncate text-[11px] text-mute sm:block">{x.sub}</dd>}
          </div>
        ))}
      </dl>
    </section>
  );
}

// ----------------------------------------------------------------- привязки и безопасность

function SecurityPanel({
  a,
  onChanged,
  toast,
  fail,
}: {
  a: AccountSummary;
  onChanged: () => Promise<void>;
  toast: (m: string, t?: 'success' | 'error' | 'info') => void;
  fail: (e: unknown) => void;
}) {
  const v = a.verification;
  const [steam, setSteam] = useState('');
  const [method, setMethod] = useState<PayoutMethod>('usdt_trc20');
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const run = async (key: string, fn: () => Promise<RpcResult>, ok: string, after?: () => void) => {
    setBusy(key);
    try {
      const r = await fn();
      if (r.ok) {
        toast(ok, 'success');
        after?.();
        await onChanged();
      } else toast(ERROR_TEXT[r.error ?? ''] ?? r.error ?? tt('Ошибка'), 'error');
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-3 2xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="space-y-3">
        <div className="rounded border border-line bg-ink/60 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-[15px] font-semibold text-white">{tt('Проверка аккаунта')}</div>
            <VerifyPill status={v.status} />
          </div>
          <p className="mt-1 text-xs text-mute">{VERIFY_META[v.status].hint}</p>
          <div className="mt-2">
            <VerificationSteps v={v} clubActive={a.club_active} />
          </div>
        </div>

        <Field label="Steam ID (SteamID64)" hint={tt('Один Steam — один аккаунт. После подтверждения администратором поле блокируется.')}>
          <div className="flex gap-2">
            <input
              className="field font-mono"
              inputMode="numeric"
              value={steam || v.steam_id || ''}
              onChange={(e) => setSteam(e.target.value)}
              placeholder="7656119XXXXXXXXXX"
              disabled={v.steam_verified}
              aria-label="Steam ID"
            />
            <Button variant="outline" disabled={!steam || v.steam_verified} loading={busy === 'steam'} onClick={() => run('steam', () => api.linkSteam(steam.trim()), tt('Steam привязан'), () => setSteam(''))}>
              {v.steam_id ? tt('Изменить') : tt('Привязать')}
            </Button>
          </div>
        </Field>
      </div>

      <div>
        <div className="label mb-1.5">{tt('Реквизиты для вывода')}</div>
        <div className="space-y-1.5">
          {a.payout_accounts.length === 0 && <div className="rounded border border-dashed border-line px-3 py-3 text-sm text-mute">{tt('Реквизиты ещё не добавлены.')}</div>}
          {a.payout_accounts.map((p) => (
            <div key={p.id} className="flex items-center gap-3 rounded border border-line bg-ink px-3 py-2 text-sm">
              <span className="whitespace-nowrap font-bold text-white">{PAYOUT_METHODS.find((m) => m.key === p.method)?.label}</span>
              <span className="truncate font-mono text-fog">{p.details_masked}</span>
              <button
                className="ml-auto text-xs text-mute hover:text-ruby"
                disabled={busy === 'rm'}
                onClick={() => run('rm', () => api.removePayoutAccount(p.id), tt('Реквизиты удалены'))}
              >{tt('удалить')}</button>
            </div>
          ))}
        </div>
        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-[150px_minmax(0,1fr)]">
          <select className="field" value={method} onChange={(e) => setMethod(e.target.value as PayoutMethod)} aria-label={tt('Способ вывода')}>
            {PAYOUT_METHODS.map((m) => (
              <option key={m.key} value={m.key}>
                {m.label}
              </option>
            ))}
          </select>
          <input
            className="field font-mono"
            value={details}
            onChange={(e) => setDetails(e.target.value)}
            placeholder={PAYOUT_METHODS.find((m) => m.key === method)?.placeholder}
            aria-label={tt('Реквизиты')}
          />
          <Button
            variant="outline"
            className="sm:col-span-2"
            disabled={!details}
            loading={busy === 'acc'}
            onClick={() => run('acc', () => api.addPayoutAccount(method, details), tt('Реквизиты добавлены'), () => setDetails(''))}
          >{tt('Добавить реквизиты')}</Button>
        </div>
        <p className="mt-2 text-[11px] text-mute">{tt('Полный адрес видите только вы и администратор при проверке заявки. Уникальность проверяется по хешу: один кошелёк нельзя привязать к нескольким аккаунтам.')}</p>
      </div>
    </div>
  );
}

// ----------------------------------------------------------------- брифинг

function AccountBriefing({ a, bonusPct }: { a: AccountSummary; bonusPct: number }) {
  const steps = [a.club_active, !!a.verification.steam_id, a.verification.steam_verified, a.verification.payout_accounts > 0, a.verification.flags === 0];
  return (
    <Briefing
      title={tt('Зачем нужен профиль')}
      headline={
        <>{tr('{v}к выводу {v2}', { v: a.season?.rank ? <>{tr('#{rank} в сезоне · ', { rank: a.season.rank })}</> : null, v2: <b className="num text-emerald">{money(a.wallet.available_cents)}</b> })}</>
      }
      points={[
        <>{tt('Вся ваша карьера прогнозиста: каждая сетка по этапам, верные слоты, очки, «Защита от ошибки» и выигрыш.')}</>,
        <>{tt('По истории видно, где теряются очки и как растёт место в сезонной таблице.')}</>,
        <>{tt('Финансовая история и привязки — прозрачный путь от начисления приза до вывода на кошелёк.')}</>,
      ]}
      rewardLabel={tt('Привилегии аккаунта')}
      reward={
        <>
          <div className="flex items-center gap-2">
            <TierBadge tier={a.tier} size="md" />
            <span className="num text-xs text-mute">{tr('{v} мес. стажа', { v: a.membership?.streak_months ?? 0 })}</span>
          </div>
          <div className="mt-2">
            <RewardRow label={tt('Призовые турниры')} value={a.club_active ? tt('открыты · 90% — игрокам') : tt('нужна подписка')} accent={a.club_active} />
            <RewardRow label={tt('Бонус к сезонным очкам')} value={a.tier ? `+${bonusPct}%` : '—'} />
            <RewardRow label={tt('Выиграно за сезон')} value={money(a.season?.prize_cents ?? 0)} accent />
            <RewardRow label={tt('Проверка для вывода')} value={tt('{length} из {length2}', { length: steps.filter(Boolean).length, length2: steps.length })} />
          </div>
          {!a.club_active && (
            <Link to="/club" className="mt-2.5 flex h-10 items-center justify-center rounded bg-gold font-display text-sm font-semibold uppercase tracking-[0.06em] text-ink hover:bg-amber-400">{tt('Подключить Major Club Pass')}</Link>
          )}
        </>
      }
    />
  );
}

function ProfileProBadge() {
  const { hasProBadge } = useSubscription();
  return hasProBadge ? <ProBadge /> : null;
}
