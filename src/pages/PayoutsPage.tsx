import clsx from 'clsx';
import { useSeo } from '../seo/useSeo';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { useAsync } from '../hooks/useAsync';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { Button, Empty, Field, LoadError, Loader, Panel } from '../components/ui';
import { CheckMark } from '../components/icons';
import { Briefing, BriefingLayout, RewardRow } from '../components/Briefing';
import { LEDGER_LABEL, StatusPill } from '../components/profile';
import { ERROR_TEXT, PAYOUT_METHODS } from '../lib/constants';
import { isBlocked, parseAmount } from '../lib/billing';
import { ask, dateTime, money, uuid } from '../lib/format';
import { walletError, walletHint, walletText } from '../lib/wallets';
import type { FinanceHistory, PayoutMethod, RpcResult } from '../lib/types';
import { t as tt, tr } from '../i18n';

export function PayoutsPage() {
  useSeo({ kind: 'payouts' });
  const { session, ready, club, clubError, refreshClub, toast, fail } = useApp();
  const accounts = useAsync(() => (session ? api.listPayoutAccounts() : Promise.resolve([])), [session?.userId]);
  const finance = useAsync(() => (session ? api.getMyFinanceHistory() : Promise.resolve({ withdrawals: [], ledger: [] } as FinanceHistory)), [session?.userId]);
  const settings = useAsync(() => api.getClubSettings(), []);

  /** null — поле не трогали, показываем сохранённый ID; пустая строка — игрок его стёр */
  const [steam, setSteam] = useState<string | null>(null);
  const [method, setMethod] = useState<PayoutMethod>('usdt_trc20');
  const [details, setDetails] = useState('');
  const [accountId, setAccountId] = useState('');
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const phone = useMediaQuery('(max-width: 1023px)');
  const [ptab, setPtab] = useState<'form' | 'history'>('form');
  // идемпотентность: один ключ на одну попытку заявки (повторный клик не создаст дубль)
  const [requestKey, setRequestKey] = useState(uuid);

  const check = (r: RpcResult, ok: string) => {
    if (r.ok) toast(ok, 'success');
    else toast(ERROR_TEXT[r.error ?? ''] ?? r.error ?? tt('Ошибка'), 'error');
    return r.ok;
  };

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    try {
      await fn();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };

  const heading = <h1 className="font-display text-[20px] leading-tight text-white lg:text-[30px] lg:leading-none">{tt('Выплаты и заявки')}</h1>;
  const points = [
    <>{tt('Сюда сервер зачисляет призовые за точные турнирные сетки и призовые места в сезонном рейтинге.')}</>,
    <>{tt('Каждое начисление — запись в леджере с защитой от повторов: дважды одну награду не получить.')}</>,
    <>{tt('Вывод — по заявке: проверка аккаунта и условий, затем статусы Новая → В работе → Завершена.')}</>,
    <>{tt('Выводить можно при активной подписке. Если она закончилась, баланс сохраняется.')}</>,
  ];

  if (!ready) return <Loader />;
  if (!session) {
    return (
      <div className="space-y-6">
        {heading}
        <Empty title={tt('Войдите, чтобы увидеть баланс')}>
          <Link to="/login" className="inline-flex min-h-10 items-center text-gold underline-offset-2 hover:underline">{tt('Войти')}</Link>
        </Empty>
        <section className="max-w-[72ch] space-y-3 text-[14px] leading-relaxed text-fog" aria-label={tt('Как устроены начисления и вывод')}>
          <h2 className="font-display text-[17px] leading-tight text-white">{tt('Как устроены начисления и вывод')}</h2>
          <ul className="space-y-2">
            {points.map((p, i) => (
              <li key={i}>{p}</li>
            ))}
          </ul>
          {settings.data && <p className="flex gap-3 border-t border-line pt-3">{tt('Минимальная сумма заявки')} <b className="num text-white">{money(settings.data.min_withdrawal_cents)}</b></p>}
        </section>
      </div>
    );
  }
  // без этих данных страница показала бы «0 $» и «осталось оформить подписку» тому, у кого всё есть
  const missing = !club ? { error: clubError, reload: refreshClub } : !accounts.data ? accounts : !finance.data ? finance : null;
  if (missing || !club || !accounts.data || !finance.data) {
    return (
      <div className="space-y-4">
        {heading}
        {missing?.error ? <LoadError error={missing.error} retry={missing.reload} title={tt('Не удалось загрузить баланс')} /> : <Loader />}
      </div>
    );
  }

  const min = settings.data?.min_withdrawal_cents ?? 1000;
  const maxOpen = settings.data?.max_open_withdrawals ?? 1;
  const { withdrawals, ledger: allRows, totals } = finance.data;
  const ledger = allRows.slice(0, 50);
  // без totals (база до 0024) сервер отдаёт только 200 последних строк: неполную сумму не показываем
  const sumKinds = (kinds: string[]) =>
    totals ? kinds.reduce((n, k) => n + Number(totals[k] ?? 0), 0) : allRows.length < 200 ? allRows.reduce((n, l) => n + (kinds.includes(l.kind) ? l.amount_cents : 0), 0) : null;
  const available = club.wallet.available_cents;
  const sums = [
    { label: tt('Турниры'), cents: sumKinds(['prize_grand', 'prize_master', 'prize_tier']), tone: 'text-white' },
    { label: tt('Сезон и Кубок'), cents: sumKinds(['prize_season', 'prize_quarter']), tone: 'text-white' },
    { label: tt('В заявках'), cents: club.wallet.held_cents, tone: 'text-fog' },
  ].filter((x) => x.cents !== null);
  const blocked = isBlocked(club);
  // те же условия и в том же составе проверяет request_withdrawal
  const open = withdrawals.filter((w) => w.status === 'new' || w.status === 'processing' || w.status === 'failed').length;
  const checklist = [
    { ok: club.club_active, label: tt('Активная Клубная подписка'), todo: tt('оформить подписку'), link: '/club' },
    { ok: !!club.steam_id, label: tt('Привязан Steam'), todo: tt('привязать Steam') },
    { ok: accounts.data.length > 0, label: tt('Добавлены реквизиты'), todo: tt('добавить реквизиты') },
    { ok: available >= min, label: tt('Баланс от {min}', { min: money(min) }), todo: tt('накопить {min}', { min: money(min) }) },
    { ok: open < maxOpen, label: maxOpen === 1 ? tt('Нет открытой заявки') : tt('Открытых заявок: {n} из {max}', { n: open, max: maxOpen }), todo: tt('дождаться текущей заявки') },
  ];
  const left = checklist.filter((c) => !c.ok);
  const todo = left.length > 0 && tt('Осталось: {join}.', { join: left.map((c) => c.todo).join(', ') });
  const account = accounts.data.find((x) => x.id === accountId) ?? (accounts.data.length === 1 ? accounts.data[0] : undefined);
  const { cents, error: badAmount } = parseAmount(amount);
  const wrong = badAmount ?? (cents == null ? null : cents < min ? tt('Минимум {min}', { min: money(min) }) : cents > available ? ERROR_TEXT.INSUFFICIENT_FUNDS : null);
  const problem = wrong ?? (todo || (!account ? tt('Выберите реквизиты') : cents == null ? tt('Введите сумму') : null));
  const methodLabel = (m: PayoutMethod) => PAYOUT_METHODS.find((x) => x.key === m)?.label;
  const verdict = (
    <p role="status" className={clsx('text-[12px] leading-snug', wrong ? 'text-red-300' : problem ? 'text-fog' : 'text-emerald')}>
      {problem ?? tt('К выводу: {sum} · {to}', { sum: money(cents), to: `${methodLabel(account!.method)} ${account!.details_masked}` })}
    </p>
  );
  const limit = maxOpen === 1 ? tt('Одна открытая заявка') : tt('До {n} открытых заявок', { n: maxOpen });
  const blockedNote = blocked && (
    <p className="text-[13px] leading-snug text-fog">
      {tr('Аккаунт заблокирован: оплата, игра за призы и вывод недоступны. <0>Напишите в поддержку</0>, если это ошибка.', {}, [<Link to="/support" className="text-white underline underline-offset-2" />])}
    </p>
  );

  const briefing = (
          <Briefing
            title={tt('Как устроены начисления и вывод')}
            headline={<>{tr('Доступно к выводу {v} · минимум {min}', { v: <b className="num text-emerald">{money(available)}</b>, min: money(min) })}</>}
            points={points}
            rewardLabel={tt('Можно вывести сейчас')}
            reward={
              <>
                <div className="num text-[28px] font-bold leading-none text-emerald">{money(available)}</div>
                <div className="mt-2">
                  <RewardRow label={tt('Минимальная сумма заявки')} value={money(min)} />
                  <RewardRow label={tt('Условий выполнено')} value={tt('{length} из {length2}', { length: checklist.filter((c) => c.ok).length, length2: checklist.length })} accent />
                  <RewardRow label={tt('Очередь')} value={club.priority_payout ? tt('приоритетная') : tt('обычная')} />
                </div>
                <p className="mt-2 text-[11px] leading-snug text-fog">
                  {blockedNote || todo || tt('Все условия выполнены — заявку можно отправить прямо сейчас.')}
                </p>
              </>
            }
          />
  );

  const submit = () =>
    run('wd', async () => {
      if (problem || cents == null || !account) return;
      const r = await api.requestWithdrawal(account.id, cents, requestKey);
      if (check(r, r.duplicate ? tt('Заявка уже создана') : tt('Заявка создана и поставлена в очередь'))) {
        setAmount('');
        setRequestKey(uuid());
        await Promise.all([finance.reload(), refreshClub()]);
      }
    });

  if (phone) {
    return (
      <div className="phone-fit gap-1.5">
        <div className="flex shrink-0 items-center gap-2">
          {heading}
          <Link to="/account?tab=security" className="ml-auto flex min-h-10 items-center whitespace-nowrap text-[13px] font-semibold text-sky">{tt('Привязки')}</Link>
        </div>
        <div className="shrink-0">{briefing}</div>
        <section
          className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-line bg-carbon px-3 py-2.5"
          aria-label={tt('Призовой баланс')}
        >
          <div className="leading-none">
            <div className="text-[12px] font-semibold text-emerald">{tt('К выводу')}</div>
            <div className="num mt-0.5 text-[22px] font-bold text-white">{money(available)}</div>
          </div>
          <dl className="grid min-w-min flex-1 auto-cols-auto grid-flow-col justify-end gap-3 text-right text-[11px]">
            {sums.map((x) => (
              <div key={x.label}>
                <dt className="text-mute">{x.label}</dt>
                <dd className={clsx('num text-[12px] font-bold', x.tone)}>{money(x.cents)}</dd>
              </div>
            ))}
          </dl>
        </section>
        <div className="flex shrink-0 rounded-sm border border-line bg-carbon p-0.5" role="tablist">
          {(
            [
              ['form', tt('Вывод')],
              ['history', tt('История · {v}', { v: withdrawals.length + ledger.length })],
            ] as const
          ).map(([k, l]) => (
            <button
              key={k}
              role="tab"
              aria-selected={ptab === k}
              onClick={() => setPtab(k)}
              className={clsx('press h-10 flex-1 whitespace-nowrap rounded-sm text-[13px] font-semibold', ptab === k ? 'bg-steel text-white' : 'text-mute')}
            >
              {l}
            </button>
          ))}
        </div>
        <div className="phone-scroll space-y-2 max-lg:pb-16">
          {ptab === 'form' ? (
            <>
              <ul className="grid grid-cols-2 gap-x-3 px-1 text-[13px] leading-tight">
                {checklist.map((c) => (
                  <li key={c.label} className={clsx('flex min-h-10 items-center gap-2', c.ok ? 'text-emerald' : 'text-fog')}>
                    <CheckMark ok={c.ok} />
                    {c.link && !c.ok ? (
                      <Link to={c.link} className="flex min-h-10 items-center underline decoration-line-2 underline-offset-4">
                        {c.label}
                      </Link>
                    ) : (
                      <span>{c.label}</span>
                    )}
                  </li>
                ))}
              </ul>
              <div className="space-y-1.5 rounded-md border border-line bg-carbon p-2.5">
                <div className="text-[15px] font-semibold text-white">{tt('Новая заявка на вывод')}</div>
                <select className="field h-11 py-0" value={account?.id ?? ''} onChange={(e) => setAccountId(e.target.value)} aria-label={tt('Реквизиты')}>
                  <option value="">{tt('— реквизиты —')}</option>
                  {accounts.data.map((a) => (
                    <option key={a.id} value={a.id}>
                      {methodLabel(a.method)} · {a.details_masked}
                    </option>
                  ))}
                </select>
                <div className="flex gap-1.5">
                  <input className="field h-11 min-w-0 flex-1 py-0" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={tt('Сумма, от {min}', { min: money(min) })} aria-label={tt('Сумма, USD')} aria-invalid={!!wrong} />
                  {!blocked && <Button className="h-11 shrink-0 px-3 text-[13px]" disabled={!!problem} loading={busy === 'wd'} onClick={submit}>{tt('Отправить')}</Button>}
                </div>
                {blockedNote || verdict}
                <div className="text-[11px] text-mute">{limit} · {club.priority_payout ? <span className="text-sky">{tt('приоритетная очередь')}</span> : tt('приоритет — с ранга Veteran')}</div>
              </div>
              {!accounts.data.length && (
                <Link to="/account?tab=security" className="block rounded-sm border border-dashed border-sky/40 px-2.5 py-2 text-[12px] text-sky">{tt('Добавьте Steam ID и кошелёк в профиле → Привязки и безопасность')}</Link>
              )}
            </>
          ) : (
            <>
              <div className="text-[15px] font-semibold text-white">{tt('Заявки')}</div>
              {!withdrawals.length && <div className="text-[12px] text-mute">{tt('Заявок пока нет.')}</div>}
              {withdrawals.map((w) => (
                <div key={w.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-sm border border-line bg-ink px-2.5 py-1.5 text-[12px]">
                  <span className="num font-bold text-white">{money(w.amount_cents)}</span>
                  <StatusPill status={w.status} />
                  <span className="ml-auto text-[11px] text-mute">{dateTime(w.created_at)}</span>
                  {w.admin_note && <div className="w-full break-words text-fog">{w.admin_note}</div>}
                </div>
              ))}
              <div className="pt-1 text-[15px] font-semibold text-white">{tt('Начисления')}</div>
              {!ledger.length && <div className="text-[12px] text-mute">{tt('Движений по балансу пока нет.')}</div>}
              {ledger.map((l) => (
                <div key={l.id} className="flex items-center gap-2 border-b border-line/50 py-1.5 text-[12px]">
                  <span className="truncate text-fog">{LEDGER_LABEL[l.kind] ?? l.kind}</span>
                  <span className="shrink-0 text-[11px] text-mute">{dateTime(l.created_at)}</span>
                  <span className={clsx('num ml-auto shrink-0 font-bold', l.amount_cents >= 0 ? 'text-emerald' : 'text-fog')}>
                    {l.amount_cents >= 0 ? '+' : ''}
                    {money(l.amount_cents)}
                  </span>
                </div>
              ))}
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="pb-1">
        {heading}
        <span className="mt-2 flex items-center gap-1.5 text-[13px] text-mute">{tr('{v}Все начисления проводятся сервером · леджер с защитой от повторов', { v: <span className="h-1.5 w-1.5 rounded-full bg-emerald" /> })}</span>
      </div>

      <BriefingLayout briefing={briefing}>
      <div className="space-y-3">
      <div className="grid gap-3 lg:grid-cols-[300px_minmax(0,1fr)_minmax(0,1fr)]">
        {/* ---- Баланс и условия вывода ---- */}
        <section
          className="panel p-4"
          aria-label={tt('Призовой баланс')}
        >
          <div className="text-[13px] text-mute">{tt('Доступно к выводу')}</div>
          <div className="num mt-1 text-4xl font-bold leading-none text-emerald">{money(available)}</div>
          <dl className="mt-4 space-y-1.5 text-[13px]">
            {sums.map((x) => (
              <div key={x.label} className="flex items-baseline justify-between gap-3">
                <dt className="text-mute">{x.label}</dt>
                <dd className={clsx('num font-bold', x.tone)}>{money(x.cents)}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-2 text-[12px] text-mute">{tr('Всего выиграно: {v}', { v: <b className="num text-fog">{money(club.wallet.lifetime_won_cents)}</b> })}</div>
          <h2 className="mb-2 mt-5 border-t border-line pt-4 text-[15px] font-semibold text-white tracking-normal">{tt('Верификация и условия')}</h2>
            <ul className="grid grid-cols-2 gap-x-3 text-[13px] lg:grid-cols-1">
                {checklist.map((c) => (
                  <li key={c.label} className={clsx('flex min-h-7 items-center gap-2', c.ok ? 'text-emerald' : 'text-fog')}>
                    <CheckMark ok={c.ok} />
                    {c.link && !c.ok ? (
                      <Link to={c.link} className="underline-offset-2 hover:underline">
                        {c.label}
                      </Link>
                    ) : (
                      c.label
                    )}
                  </li>
                ))}
              </ul>
          <div className="mt-2 text-[11px] text-mute">
            {limit} · {club.priority_payout ? <span className="text-sky">{tt('приоритетная очередь по рангу')}</span> : tt('приоритет — с ранга Veteran')}
            {club.steam_id && <span className={clsx('ml-1', club.steam_verified ? 'text-emerald' : 'text-gold')}>· Steam {club.steam_verified ? tt('подтверждён') : tt('на проверке')}</span>}
          </div>
        </section>

        {/* ---- Заявка ---- */}
        <Panel className="p-4">
          <div className="mb-3 text-[15px] font-semibold text-white">{tt('Новая заявка на вывод')}</div>
          <div className="grid gap-3">
            <Field label={tt('Реквизиты')}>
              <select className="field" value={account?.id ?? ''} onChange={(e) => setAccountId(e.target.value)}>
                <option value="">{tt('— выберите —')}</option>
                {accounts.data.map((a) => (
                  <option key={a.id} value={a.id}>
                    {methodLabel(a.method)} · {a.details_masked}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={tt('Сумма, USD')} hint={tt('Минимум {min}', { min: money(min) })}>
              <input className="field" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" aria-invalid={!!wrong} />
            </Field>
          </div>
          {club.priority_payout && <div className="mt-3 text-xs text-sky">{tt('Ваш ранг даёт приоритет: заявка встанет в начало очереди.')}</div>}
          <div className="mt-3">{blockedNote || verdict}</div>
          {!blocked && <Button className="mt-3 w-full" disabled={!!problem} loading={busy === 'wd'} onClick={submit}>{tt('Отправить заявку')}</Button>}
        </Panel>

        {/* ---- Привязки ---- */}
        <Panel className="p-4">
          <div className="mb-3 text-[15px] font-semibold text-white">{tt('Привязки аккаунта')}</div>
          <Field label="Steam ID (SteamID64)" hint={club.steam_id ? (club.steam_verified ? tt('Подтверждён администратором') : tt('Ожидает проверки')) : tt('Один Steam — один аккаунт')}>
            <div className="flex gap-2">
              <input
                className="field font-mono"
                inputMode="numeric"
                value={steam ?? club.steam_id ?? ''}
                onChange={(e) => setSteam(e.target.value)}
                placeholder="7656119XXXXXXXXXX"
                disabled={club.steam_verified}
              />
              <Button
                variant="outline"
                disabled={!steam?.trim() || steam.trim() === club.steam_id || club.steam_verified}
                loading={busy === 'steam'}
                onClick={() =>
                  run('steam', async () => {
                    if (steam && check(await api.linkSteam(steam), tt('Steam привязан'))) {
                      setSteam(null);
                      await refreshClub();
                    }
                  })
                }
              >{tt('Сохранить')}</Button>
            </div>
          </Field>

          <div className="label mb-2 mt-5">{tt('Реквизиты для вывода')}</div>
          <div className="space-y-2">
            {accounts.data.map((a) => (
              <div key={a.id} className="flex items-center gap-3 rounded-md border border-line bg-ink px-3 py-2 text-sm">
                <span className="font-bold text-white">{methodLabel(a.method)}</span>
                <span className="truncate font-mono text-fog">{a.details_masked}</span>
                <button
                  type="button"
                  className="ml-auto text-xs text-mute hover:text-red-300"
                  disabled={busy === 'rm'}
                  onClick={() => ask(tt('Удалить {name}?', { name: a.details_masked })) && run('rm', async () => void (check(await api.removePayoutAccount(a.id), tt('Реквизиты удалены')) && (await accounts.reload())))}
                >{tt('удалить')}</button>
              </div>
            ))}
          </div>
          <div className="mt-3 grid gap-2 sm:grid-cols-[140px_minmax(0,1fr)_auto] xl:grid-cols-[140px_minmax(0,1fr)] 2xl:grid-cols-[140px_minmax(0,1fr)_auto]">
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
              className="xl:col-span-2 2xl:col-span-1"
              disabled={!details}
              loading={busy === 'acc'}
              onClick={() =>
                run('acc', async () => {
                  if (check((await walletError(method, details)) ?? (await api.addPayoutAccount(method, walletText(method, details))), tt('Реквизиты добавлены'))) {
                    setDetails('');
                    await accounts.reload();
                  }
                })
              }
            >{tt('Добавить')}</Button>
          </div>
          {walletHint(method) && <p className="mt-2 text-[13px] leading-snug text-fog">{walletHint(method)}</p>}
          <p className="mt-2 text-[11px] text-mute">{tt('Реквизиты уникальны: один кошелёк нельзя привязать к нескольким аккаунтам.')}</p>
        </Panel>
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <Panel className="p-4 xl:p-5">
          <div className="mb-2 text-[15px] font-semibold text-white xl:mb-3">{tt('Мои заявки')}</div>
          {!withdrawals.length ? (
            <div className="text-sm text-mute">{tt('Заявок пока нет.')}</div>
          ) : (
            <div className="space-y-2">
              {withdrawals.map((w) => (
                <div key={w.id} className="flex flex-wrap items-center gap-3 rounded-md border border-line bg-ink px-3 py-2.5 text-sm">
                  <span className="num font-bold text-white">{money(w.amount_cents)}</span>
                  <StatusPill status={w.status} />
                  {w.priority && <span className="text-[11px] text-sky">{tt('приоритет')}</span>}
                  <span className="ml-auto text-xs text-mute">{dateTime(w.created_at)}</span>
                  {w.admin_note && <div className="w-full break-words text-xs text-fog">{w.admin_note}</div>}
                </div>
              ))}
            </div>
          )}
        </Panel>
        <Panel className="p-4 xl:p-5">
          <div className="mb-2 text-[15px] font-semibold text-white xl:mb-3">{tt('История начислений')}</div>
          {!ledger.length ? (
            <div className="text-sm text-mute">{tt('Движений по балансу пока нет.')}</div>
          ) : (
            <div className="divide-y divide-line/60">
              {ledger.map((l) => (
                <div key={l.id} className="flex items-center gap-3 py-2 text-sm">
                  <span className="text-fog">{LEDGER_LABEL[l.kind] ?? l.kind}</span>
                  <span className="text-xs text-mute">{dateTime(l.created_at)}</span>
                  <span className={clsx('ml-auto font-mono font-bold', l.amount_cents >= 0 ? 'text-emerald' : 'text-fog')}>
                    {l.amount_cents >= 0 ? '+' : ''}
                    {money(l.amount_cents)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Panel>
      </div>
      </div>
      </BriefingLayout>
    </div>
  );
}
