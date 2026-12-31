import clsx from 'clsx';
import { useSeo } from '../seo/useSeo';
import { useEffect, useMemo, useRef, useState } from 'react';
import { memberLine, memberState, periodShort } from '../lib/billing';
import { PLAN_LABEL } from '../lib/plans';
import { useSubscription } from '../hooks/useSubscription';
import { ProBadge } from '../components/pro';
import { MySubscriptionPanel } from '../features/pro/MySubscription';
import { SupportPanel } from './SupportPage';
import { streakText } from '../components/Layout';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { useAsync } from '../hooks/useAsync';
import { Badge, Button, Field, LoadError, Loaded, Loader, Tabs } from '../components/ui';
import { Glyph } from '../components/icons';
import { Avatar, TierBadge } from '../components/club';
import { CoinIcon, CoinShelf, bestCoin, coinTitle } from '../components/coin';
import { Briefing, BriefingLayout, RewardRow } from '../components/Briefing';
import { FinanceHistoryView, PickemHistory, VERIFY_META, VerificationSteps, VerifyPill } from '../components/profile';
import { PAYOUT_METHODS, TIER_META, errorText } from '../lib/constants';
import { ask, dateShort, dateTime, money, num } from '../lib/format';
import { walletError, walletHint, walletText } from '../lib/wallets';
import type { AccountSummary, Coin, PayoutMethod, RpcResult, SubscriptionState } from '../lib/types';
import { t as tt, tr } from '../i18n';

type Tab = 'history' | 'finance' | 'security' | 'subscription' | 'support';

/*
 * Аккаунт / Профиль игрока. Только отображение серверных данных:
 * сводка (get_my_account), история Pick'Em (get_my_pickem_history), финансы (get_my_finance_history).
 * Изменять здесь можно лишь привязки — через те же RPC, что и в «Выплатах» (link_steam, add/remove_payout_account).
 */
export function AccountPage() {
  useSeo({ kind: 'account' });
  const { session, ready, club, authError, retryAuth, refreshClub, toast, fail } = useApp();
  const sub = useSubscription();
  const [params, setParams] = useSearchParams();
  const leaving = useRef(false);
  /** сколько раз нажали «Сменить ник» в шапке: каждый раз ставим курсор в поле */
  const [rename, setRename] = useState(0);
  const tab = (['history', 'finance', 'security', 'subscription', 'support'].includes(params.get('tab') ?? '') ? params.get('tab') : 'history') as Tab;

  const account = useAsync(() => (session ? api.getMyAccount() : Promise.resolve(null)), [session?.userId], [club?.username, club?.steam_id, club?.status, club?.is_banned, sub.plan, sub.cancelAtPeriodEnd]);
  const history = useAsync(() => (session ? api.getMyPickemHistory() : Promise.resolve([])), [session?.userId]);
  // монеты — витрина: если они не загрузились, профиль работает без них
  const coins = useAsync(() => (session ? api.myCoins() : Promise.resolve([])), [session?.userId]);
  const teamsQ = useAsync(() => api.listTeams(), []);
  const teamMap = useMemo(() => new Map((teamsQ.data ?? []).map((t) => [t.id, t])), [teamsQ.data]);
  const finance = useAsync(() => (session ? api.getMyFinanceHistory() : Promise.resolve({ withdrawals: [], ledger: [] })), [session?.userId]);

  // дату конца льготных дней старая база не называет: считаем сами по настройке
  const graceDays = useAsync(() => api.getClubSettings(), []).data?.renewal_grace_days;

  // лента вкладок на телефоне шире экрана: по ссылке ?tab=security и по «Сменить ник» нужная была за краем
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    const on = panel.current?.querySelector('[role="tab"][aria-selected="true"]');
    const strip = on?.parentElement;
    if (!on || !strip) return;
    const a = on.getBoundingClientRect();
    const b = strip.getBoundingClientRect();
    strip.scrollLeft += a.left + a.width / 2 - (b.left + b.width / 2);
  }, [tab, !account.data, !history.data, !finance.data]);
  // на низком экране страница листается целиком: по ссылке на вкладку сразу показываем её, а не шапку профиля.
  // Чат показываем так же и по нажатию: он высотой с экран, и поле ввода осталось бы за нижним краем
  const linked = useRef(params.has('tab'));
  useEffect(() => {
    if (!account.data || !linked.current) return;
    linked.current = false;
    panel.current?.scrollIntoView({ block: 'start' });
  }, [account.data, tab]);

  if (!session && authError) return <LoadError title={tt('Не удалось проверить вход')} error={authError} retry={retryAuth} />;
  if (!ready) return <Loader />;
  if (!session) return <Navigate to={leaving.current ? '/tournaments' : '/login'} replace />;

  const signOut = () => {
    leaving.current = true; // вышел сам — на турниры, а не на страницу входа
    api.signOut().catch((e) => {
      leaving.current = false;
      fail(e);
    });
  };
  const openRename = () => {
    setParams({ tab: 'security' }, { replace: true });
    setRename((n) => n + 1);
  };
  const title = (
    <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1">
      <h1 className="font-display text-[20px] leading-tight text-white lg:text-[30px] lg:leading-none">{tt('Аккаунт игрока')}</h1>
      <span className="hidden text-[13px] text-mute sm:inline">{tt('История прогнозов, выплаты, подписка и привязки в одном месте')}</span>
      <Button variant="ghost" size="sm" className="ml-auto max-md:px-2" onClick={signOut}>{tt('Выйти')}</Button>
    </div>
  );
  const a = account.data;
  if (!a)
    return (
      <div className="space-y-3">
        {title}
        {account.loading ? <Loader /> : <LoadError title={tt('Профиль не загрузился')} error={account.error} retry={account.reload} />}
      </div>
    );

  const tier = a.tier ? TIER_META[a.tier] : null;

  return (
    <div className="phone-fit account-fit gap-1.5 lg:gap-3">
      {title}

      <BriefingLayout fit briefing={<AccountBriefing a={a} bonusPct={club?.season_bonus_pct ?? 0} />}>
        <div className="flex min-h-0 flex-1 flex-col gap-1.5 lg:gap-3">
          <ProfileHeader a={a} graceDays={graceDays} tierColor={tier?.color} coin={bestCoin(coins.data ?? [])} onRename={canRename(a) ? openRename : undefined} />

          <section ref={panel} className="flex min-h-0 flex-1 flex-col rounded-md border border-line bg-carbon">
            <Tabs<Tab>
              className="shrink-0 overflow-y-hidden px-2 max-md:[&_button]:px-2.5 max-md:[&_button]:py-2 max-md:[&_button]:text-[12px]"
              value={tab}
              onChange={(k) => {
                setRename(0);
                linked.current = k === 'support' && k !== tab;
                setParams(k === 'history' ? {} : { tab: k }, { replace: true });
              }}
              items={[
                { key: 'history', label: tt('История прогнозов'), badge: history.data && <Count n={history.data.length} /> },
                { key: 'finance', label: tt('Финансовая история'), badge: finance.data && <Count n={finance.data.withdrawals.length + finance.data.ledger.length} /> },
                { key: 'security', label: tt('Привязки и безопасность'), badge: <VerifyDot s={a.verification.status} /> },
                { key: 'subscription', label: tt('Моя подписка'), badge: sub.hasProBadge ? <ProBadge /> : undefined },
                { key: 'support', label: tt('Поддержка') },
              ]}
            />
            {/* снизу место под кнопку чата: иначе она закрывала последние суммы */}
            <div className={clsx('phone-scroll p-3 max-md:px-2 max-md:pt-2', tab !== 'support' && 'max-lg:pb-16')}>
              {tab === 'history' && (
                <Loaded of={history} title={tt('История прогнозов не загрузилась')}>
                  {(rows) => (
                    <>
                      <CoinShelf coins={coins.data ?? []} />
                      <PickemHistory rows={rows} loadPicks={(id) => api.getMyStagePicks(id)} teams={teamMap} />
                    </>
                  )}
                </Loaded>
              )}
              {tab === 'finance' && (
                <Loaded of={finance} title={tt('Финансовая история не загрузилась')}>
                  {(data) => <FinanceHistoryView data={data} onCopy={(id) => toast(tt('ID заявки {slice}… скопирован', { slice: id.slice(0, 8) }), 'info')} />}
                </Loaded>
              )}
              {tab === 'subscription' && <MySubscriptionPanel graceDays={graceDays} />}
              {tab === 'support' && <SupportPanel tab />}
              {tab === 'security' && (
                <SecurityPanel
                  a={a}
                  rename={rename}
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

/** Состояние подписки по данным профиля: на старой базе они приходят без is_banned и льготной даты */
const accountState = (a: AccountSummary, sub: SubscriptionState | null, graceDays?: number) =>
  memberState({ status: a.membership?.status ?? 'none', club_active: a.club_active, period_end: a.membership?.period_end ?? null, streak_months: a.membership?.streak_months, is_banned: a.is_banned }, sub, graceDays);

// ----------------------------------------------------------------- шапка / сводка профиля

function ProfileHeader({ a, graceDays, tierColor, coin, onRename }: { a: AccountSummary; graceDays?: number; tierColor?: string; coin: Coin | null; onRename?: () => void }) {
  const { state: sub, plan: level } = useSubscription();
  const m = a.membership;
  const active = a.club_active && m?.status === 'active';
  const state = accountState(a, sub, graceDays);
  // без миграции 0025 сервер отдаёт первый тариф из списка, а не свой: для Pro это чужое название и цена
  const plan = a.plan?.code || level !== 'pro' ? a.plan : null;
  const subText =
    state.kind === 'active' && sub?.pro_until && state.until && Date.parse(sub.pro_until) < Date.parse(state.until)
      ? tt('Pro до {d}, подписка до {d2}', { d: dateShort(sub.pro_until), d2: dateShort(state.until) })
      : memberLine(state, !!m?.auto_renew);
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
              <span className="truncate font-display text-[17px] font-semibold normal-case leading-tight text-white sm:text-2xl">{a.username}</span>
              {onRename && (
                <button type="button" onClick={onRename} className="press -m-2 grid h-9 w-9 shrink-0 place-items-center rounded-sm text-mute hover:text-white" title={tt('Сменить ник')} aria-label={tt('Сменить ник')}>
                  <Glyph name="edit" className="h-4 w-4" />
                </button>
              )}
              {coin && <CoinIcon level={coin.level} className="h-5 w-5 sm:h-7 sm:w-7" label={`${coinTitle(coin.level)} · ${coin.name}`} />}
              <ProfileProBadge />
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-1.5 sm:mt-1.5">
              <TierBadge tier={a.tier} />
              <span className="text-[11px] text-mute">{streakText(m?.streak_months ?? 0)}</span>
              <VerifyPill status={a.verification.status} />
            </div>
            <div className="num mt-1 hidden text-[12px] text-mute sm:block">
              ID {a.user_id.slice(0, 8).toUpperCase()}
              {a.created_at && <>{tr(' · на сайте с {created_at}', { created_at: dateShort(a.created_at) })}</>}
            </div>
          </div>
        </div>
        <div className="grid min-w-0 grid-cols-2 gap-px overflow-hidden rounded border border-line bg-line max-sm:basis-full sm:ml-auto sm:max-w-md sm:flex-1">
          <div className="bg-ink px-2.5 py-1.5 sm:px-3 sm:py-2">
            <div className="text-[12px] font-semibold text-mute">{plan?.title ?? PLAN_LABEL[level]()}</div>
            <div className={clsx('text-sm font-bold', active ? 'text-white' : 'text-fog')} style={active && tierColor ? { color: tierColor } : undefined}>
              {plan ? `${money(plan.price_cents, plan.currency)} / ${periodShort(plan)}` : tt('Подписка')}
            </div>
            <div className="text-[11px] leading-snug text-mute">{subText}</div>
            {state.kind !== 'blocked' && (
              <Link to="/club" className="mt-0.5 inline-block text-[12px] text-fog underline-offset-2 hover:text-white hover:underline">
                {active ? tt('Управлять подпиской') : tt('Подключить')}
              </Link>
            )}
          </div>
          <Link to="/payouts" className="bg-ink px-2.5 py-1.5 transition-colors hover:bg-carbon sm:px-3 sm:py-2">
            <div className="text-[12px] font-semibold text-mute">{tt('Доступно к выводу')}</div>
            <div className="num text-[15px] font-bold leading-tight text-emerald sm:text-lg">{money(a.wallet.available_cents)}</div>
            <div className="text-[11px] text-mute">{tr('в заявках {held_cents}', { held_cents: money(a.wallet.held_cents) })}</div>
          </Link>
        </div>
      </div>
      <dl className="mt-2 grid grid-cols-2 gap-px overflow-hidden rounded border border-line bg-line sm:mt-3 sm:grid-cols-4">
        {kpis.map((x) => (
          <div key={x.k} className="min-w-0 bg-ink px-2.5 py-1 max-sm:flex max-sm:flex-wrap max-sm:items-baseline max-sm:justify-between max-sm:gap-x-2 sm:px-3 sm:py-2">
            <dt className="text-[12px] leading-tight text-mute">{x.k}</dt>
            <dd className={clsx('num text-[13px] font-bold leading-tight max-sm:ml-auto sm:text-lg', x.tone)}>{x.v}</dd>
            {x.sub && <dd className="hidden text-[11px] leading-snug text-mute sm:block">{x.sub}</dd>}
          </div>
        ))}
      </dl>
    </section>
  );
}

// ----------------------------------------------------------------- привязки и безопасность

/** Смена ника есть с миграции 0025, вместе с ней в профиле появляется is_banned */
const canRename = (a: AccountSummary) => a.is_banned === false;
const NAME = /^[A-Za-z0-9_.-]{3,24}$/;

function NameField({ a, focus, onChanged }: { a: AccountSummary; focus: number; onChanged: () => Promise<void> }) {
  const { toast } = useApp();
  const [name, setName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (focus) input.current?.focus();
  }, [focus]);
  const next = (name ?? '').trim();

  const save = async () => {
    if (busy || !next || next === a.username) return;
    if (!NAME.test(next)) return setError(errorText('USERNAME_INVALID'));
    if (!ask(tt('Сменить ник на {name}? Поменять его ещё раз можно будет через 30 дней.', { name: next }))) return;
    setBusy(true);
    setError(null);
    try {
      const saved = await api.setUsername(next);
      setName(null);
      toast(tt('Ник изменён: {name}', { name: saved }), 'success');
      await onChanged();
    } catch (e) {
      setError(errorText(e).replace(/\d{4}-\d\d-\d\d$/, (d) => dateShort(d))); // «раз в 30 дней: 2027-01-29»
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <Field label={tt('Ник')} hint={error ? undefined : tt('Виден в рейтингах и лигах. 3–24 символа: латинские буквы, цифры, точка, дефис и подчёркивание. Менять можно раз в 30 дней.')}>
        <div className="flex gap-2">
          <input
            ref={input}
            className={clsx('field', error && 'border-ruby/70')}
            value={name ?? a.username}
            onChange={(e) => {
              setName(e.target.value);
              setError(null);
            }}
            maxLength={24}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            aria-invalid={!!error}
            aria-describedby="name-error"
          />
          <Button type="submit" variant="outline" disabled={!next || next === a.username} loading={busy}>
            {tt('Сменить')}
          </Button>
        </div>
      </Field>
      <p id="name-error" role="alert" className="mt-1 text-xs text-red-300">
        {error}
      </p>
    </form>
  );
}

/** «Chrome · Windows»; чего сервер не распознал, пишет словами Unknown и Other */
const deviceText = (d: string) => (/^(Unknown|Other( · Other)?)$/.test(d) ? tt('Неизвестное устройство') : d.split(' · ').map((x) => (x === 'Other' ? tt('другое') : x)).join(' · '));

/** Входы в аккаунт: где и когда входили, что делать, если это был кто-то другой, и выход на всех устройствах */
function SignInsPanel() {
  const { session, toast, fail } = useApp();
  const rows = useAsync(() => api.mySignIns(), [session?.userId]);
  const [busy, setBusy] = useState(false);
  // свой текущий вход подозрительным не помечаем: это тот, кто сейчас смотрит на экран
  const strange = (rows.data ?? []).filter((r) => r.suspicious && !r.current);

  const leaveAll = async () => {
    if (!ask(tt('Выйти на всех устройствах? На этом тоже придётся войти заново — по новой ссылке из письма.'))) return;
    setBusy(true);
    try {
      await api.signOut(true);
      toast(tt('Все сеансы закончены. На других устройствах доступ пропадёт в течение часа.'), 'success');
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="sign-ins">
      <h2 id="sign-ins" className="label mb-1.5 normal-case">{tt('Входы в аккаунт')}</h2>
      {rows.data === undefined ? (
        rows.error ? <LoadError error={rows.error} retry={rows.reload} /> : <Loader />
      ) : (
        !!rows.data?.length && (
          <ul className="divide-y divide-line rounded border border-line bg-ink/60">
            {rows.data.map((r) => (
              <li key={r.at + r.device} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2">
                <span className="min-w-0">
                  <span className="block text-sm text-white">{deviceText(r.device)}</span>
                  <span className="num block break-all text-[11px] text-mute">
                    {dateTime(r.at)}
                    {r.ip && ` · IP ${r.ip}`}
                  </span>
                </span>
                {r.current ? (
                  <Badge className="border-emerald/40 bg-emerald/10 text-emerald">{tt('этот вход')}</Badge>
                ) : (
                  r.suspicious && (
                    <Badge className="border-ruby/50 bg-ruby/10 text-red-300">
                      <Glyph name="warn" className="h-3.5 w-3.5" />
                      {tt('новое устройство')}
                    </Badge>
                  )
                )}
              </li>
            ))}
          </ul>
        )
      )}
      {strange.length > 0 && (
        <p className="mt-2 rounded border border-ruby/40 bg-ruby/10 px-3 py-2 text-[13px] leading-snug text-red-200">
          {tt('Был вход с нового устройства из новой сети. Если это не вы: выйдите на всех устройствах и смените пароль от своей почты — войти сюда можно только по письму.')}
        </p>
      )}
      <Button variant={strange.length ? 'danger' : 'outline'} size="sm" className="mt-2 max-md:h-10" loading={busy} onClick={() => void leaveAll()}>
        {tt('Выйти на всех устройствах')}
      </Button>
      <p className="mt-1.5 text-[11px] leading-snug text-mute">{tt('Паролей на сайте нет: каждый вход — по одноразовой ссылке из письма. Никому её не пересылайте.')}</p>
    </section>
  );
}

function SecurityPanel({
  a,
  rename,
  onChanged,
  toast,
  fail,
}: {
  a: AccountSummary;
  rename: number;
  onChanged: () => Promise<void>;
  toast: (m: string, t?: 'success' | 'error' | 'info') => void;
  fail: (e: unknown) => void;
}) {
  const v = a.verification;
  const [steam, setSteam] = useState<string | null>(null);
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
      } else fail(new Error(r.error ?? 'BAD_PAYLOAD'));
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

        {canRename(a) && <NameField a={a} focus={rename} onChanged={onChanged} />}

        <Field label="Steam ID (SteamID64)" hint={tt('Один Steam — один аккаунт. После подтверждения администратором поле блокируется.')}>
          <div className="flex gap-2">
            <input
              className="field font-mono"
              inputMode="numeric"
              value={steam ?? v.steam_id ?? ''}
              onChange={(e) => setSteam(e.target.value)}
              placeholder="7656119XXXXXXXXXX"
              disabled={v.steam_verified}
              aria-label="Steam ID"
            />
            <Button variant="outline" disabled={!steam?.trim() || steam.trim() === v.steam_id || v.steam_verified} loading={busy === 'steam'} onClick={() => run('steam', () => api.linkSteam((steam ?? '').trim()), tt('Steam привязан'), () => setSteam(null))}>
              {v.steam_id ? tt('Изменить') : tt('Привязать')}
            </Button>
          </div>
        </Field>
      </div>

      <div className="space-y-4">
        <SignInsPanel />
        <div>
          <div className="label mb-1.5">{tt('Реквизиты для вывода')}</div>
          <div className="space-y-1.5">
            {a.payout_accounts.length === 0 && <div className="rounded border border-dashed border-line px-3 py-3 text-sm text-mute">{tt('Реквизиты ещё не добавлены.')}</div>}
            {a.payout_accounts.map((p) => (
              <div key={p.id} className="flex items-center gap-3 rounded border border-line bg-ink px-3 py-2 text-sm">
                <span className="whitespace-nowrap font-bold text-white">{PAYOUT_METHODS.find((m) => m.key === p.method)?.label}</span>
                <span className="truncate font-mono text-fog">{p.details_masked}</span>
                <button
                  type="button"
                  className="-my-2 ml-auto min-h-10 shrink-0 px-1 text-xs text-mute hover:text-red-300"
                  disabled={busy === 'rm'}
                  onClick={() => ask(tt('Удалить {name}?', { name: p.details_masked })) && run('rm', () => api.removePayoutAccount(p.id), tt('Реквизиты удалены'))}
                >{tt('удалить')}</button>
              </div>
            ))}
          </div>
          <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-[190px_minmax(0,1fr)]">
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
              onClick={() => run('acc', async () => (await walletError(method, details)) ?? api.addPayoutAccount(method, walletText(method, details)), tt('Реквизиты добавлены'), () => setDetails(''))}
            >{tt('Добавить реквизиты')}</Button>
          </div>
          {walletHint(method) && <p className="mt-2 text-[13px] leading-snug text-fog">{walletHint(method)}</p>}
          <p className="mt-2 text-[11px] text-mute">{tt('Полный адрес видите только вы и администратор при проверке заявки. Уникальность проверяется по хешу: один кошелёк нельзя привязать к нескольким аккаунтам.')}</p>
        </div>
      </div>
    </div>
  );
}

// ----------------------------------------------------------------- брифинг

function AccountBriefing({ a, bonusPct }: { a: AccountSummary; bonusPct: number }) {
  const blocked = accountState(a, null).kind === 'blocked';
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
            <span className="num text-xs text-mute">{streakText(a.membership?.streak_months ?? 0)}</span>
          </div>
          <div className="mt-2">
            <RewardRow label={tt('Призовые турниры')} value={blocked ? tt('недоступны') : a.club_active ? tt('открыты') : tt('нужна подписка')} accent={a.club_active} />
            <RewardRow label={tt('Бонус к сезонным очкам')} value={a.tier ? `+${bonusPct}%` : '—'} />
            <RewardRow label={tt('Выиграно за сезон')} value={money(a.season?.prize_cents ?? 0)} accent />
            <RewardRow label={tt('Проверка для вывода')} value={tt('{length} из {length2}', { length: steps.filter(Boolean).length, length2: steps.length })} />
          </div>
          {!a.club_active && !blocked && (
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
