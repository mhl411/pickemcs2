import clsx from 'clsx';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { useAsync } from '../hooks/useAsync';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { Button, Empty, Field, Panel, SectionTitle } from '../components/ui';
import { SectionIcon } from '../components/icons';
import { Briefing, BriefingLayout, RewardRow } from '../components/Briefing';
import { LEDGER_LABEL, StatusPill } from '../components/profile';
import { ERROR_TEXT, PAYOUT_METHODS } from '../lib/constants';
import { dateTime, money, uuid } from '../lib/format';
import type { PayoutMethod, RpcResult } from '../lib/types';

export function PayoutsPage() {
  const { session, club, refreshClub, toast, fail } = useApp();
  const accounts = useAsync(() => (session ? api.listPayoutAccounts() : Promise.resolve([])), [session?.userId]);
  const withdrawals = useAsync(() => (session ? api.listMyWithdrawals() : Promise.resolve([])), [session?.userId]);
  const ledger = useAsync(() => (session ? api.listLedger() : Promise.resolve([])), [session?.userId]);
  const settings = useAsync(() => api.getClubSettings(), []);

  const [steam, setSteam] = useState('');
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
    else toast(ERROR_TEXT[r.error ?? ''] ?? r.error ?? 'Ошибка', 'error');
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

  const min = settings.data?.min_withdrawal_cents ?? 1000;
  const sumKinds = (kinds: string[]) => (ledger.data ?? []).filter((l) => kinds.includes(l.kind)).reduce((n, l) => n + l.amount_cents, 0);
  const wonTournaments = sumKinds(['prize_grand', 'prize_master', 'prize_tier']);
  const wonSeason = sumKinds(['prize_season']);
  const available = club?.wallet.available_cents ?? 0;
  const cents = Math.round(Number(amount.replace(',', '.')) * 100) || 0;
  const checklist = useMemo(
    () => [
      { ok: !!club?.club_active, label: 'Активная Клубная подписка', link: '/club' },
      { ok: !!club?.steam_id, label: 'Привязан Steam' },
      { ok: (accounts.data?.length ?? 0) > 0, label: 'Добавлены реквизиты' },
      { ok: available >= min, label: `Баланс от ${money(min)}` },
    ],
    [club, accounts.data, available, min],
  );

  const briefing = (
          <Briefing
            title="Как устроены начисления и вывод"
            headline={<>Доступно к выводу <b className="num text-emerald">{money(available)}</b> · минимум {money(min)}</>}
            points={[
              <>Сюда сервер зачисляет призовые за точные турнирные сетки и призовые места в сезонном рейтинге.</>,
              <>Каждое начисление — запись в леджере с защитой от повторов: дважды одну награду не получить.</>,
              <>Вывод — по заявке: проверка аккаунта и условий, затем статусы Новая → В работе → Завершена.</>,
            ]}
            rewardLabel="Можно вывести сейчас"
            reward={
              <>
                <div className="num text-[28px] font-bold leading-none text-emerald">{money(available)}</div>
                <div className="mt-2">
                  <RewardRow label="Минимальная сумма заявки" value={money(min)} />
                  <RewardRow label="Условий выполнено" value={`${checklist.filter((c) => c.ok).length} из ${checklist.length}`} accent />
                  <RewardRow label="Очередь" value={club?.priority_payout ? 'приоритетная' : 'обычная'} />
                </div>
                <p className="mt-2 text-[11px] leading-snug text-fog">
                  {checklist.every((c) => c.ok)
                    ? 'Все условия выполнены — заявку можно отправить прямо сейчас.'
                    : `Осталось: ${checklist.filter((c) => !c.ok).map((c) => c.label.toLowerCase()).join(', ')}.`}
                </p>
              </>
            }
          />
  );

  if (!session) {
    return (
      <div className="space-y-6">
        <SectionTitle kicker="Payouts" title="Выплаты и заявки" />
        <Empty title="Войдите, чтобы увидеть баланс">
          <Link to="/login" className="text-gold">
            Войти
          </Link>
        </Empty>
      </div>
    );
  }

  const submit = () =>
    run('wd', async () => {
      const r = await api.requestWithdrawal(accountId, cents, requestKey);
      if (check(r, r.duplicate ? 'Заявка уже создана' : 'Заявка создана и поставлена в очередь')) {
        setAmount('');
        setRequestKey(uuid());
        await Promise.all([withdrawals.reload(), ledger.reload(), refreshClub()]);
      }
    });

  if (phone) {
    const wds = withdrawals.data ?? [];
    const led = ledger.data ?? [];
    return (
      <div className="phone-fit gap-1.5">
        <div className="flex shrink-0 items-center gap-2">
          <SectionIcon name="payouts" className="h-4 w-4 text-gold" />
          <h1 className="font-display text-[15px] font-semibold uppercase leading-none tracking-[0.03em] text-white">Выплаты и заявки</h1>
          <Link to="/account?tab=security" className="ml-auto whitespace-nowrap text-[11px] font-semibold text-sky">
            Привязки →
          </Link>
        </div>
        <div className="shrink-0">{briefing}</div>
        <section
          className="flex shrink-0 items-center gap-3 rounded-md border border-[#2a3446] px-2.5 py-2"
          style={{ background: 'linear-gradient(160deg, rgb(16 185 129 / 0.08), transparent 50%), #121824' }}
          aria-label="Призовой баланс"
        >
          <div className="leading-none">
            <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-emerald">К выводу</div>
            <div className="num mt-0.5 text-[22px] font-bold text-white">{money(available)}</div>
          </div>
          <dl className="ml-auto grid grid-cols-3 gap-2 text-right text-[10px]">
            {[
              ['Турниры', money(wonTournaments), 'text-gold'],
              ['Сезон', money(wonSeason), 'text-sky'],
              ['В заявках', money(club?.wallet.held_cents ?? 0), 'text-fog'],
            ].map(([k, v, c]) => (
              <div key={k} className="min-w-0">
                <dt className="uppercase tracking-[0.06em] text-mute">{k}</dt>
                <dd className={clsx('num text-[12px] font-bold', c)}>{v}</dd>
              </div>
            ))}
          </dl>
        </section>
        <div className="flex shrink-0 gap-1" role="tablist">
          {(
            [
              ['form', 'Вывод'],
              ['history', `История · ${wds.length + led.length}`],
            ] as const
          ).map(([k, l]) => (
            <button
              key={k}
              role="tab"
              aria-selected={ptab === k}
              onClick={() => setPtab(k)}
              className={clsx('h-8 flex-1 whitespace-nowrap rounded-sm border text-[12px] font-semibold', ptab === k ? 'border-gold/60 bg-gold/10 text-gold' : 'border-line text-mute')}
            >
              {l}
            </button>
          ))}
        </div>
        <div className="phone-scroll space-y-2">
          {ptab === 'form' ? (
            <>
              <ul className="grid grid-cols-2 gap-1 text-[11px]">
                {checklist.map((c) => (
                  <li key={c.label} className={clsx('flex items-center gap-1.5 rounded-sm border px-2 py-1', c.ok ? 'border-emerald/30 text-emerald' : 'border-line text-mute')}>
                    <span>{c.ok ? '✓' : '○'}</span>
                    {c.link && !c.ok ? (
                      <Link to={c.link} className="truncate underline-offset-2">
                        {c.label}
                      </Link>
                    ) : (
                      <span className="truncate">{c.label}</span>
                    )}
                  </li>
                ))}
              </ul>
              <div className="space-y-1.5 rounded-md border border-line bg-carbon p-2.5">
                <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-gold">Новая заявка на вывод</div>
                <select className="field h-11 py-0" value={accountId} onChange={(e) => setAccountId(e.target.value)} aria-label="Реквизиты">
                  <option value="">— реквизиты —</option>
                  {accounts.data?.map((a) => (
                    <option key={a.id} value={a.id}>
                      {PAYOUT_METHODS.find((m) => m.key === a.method)?.label} · {a.details_masked}
                    </option>
                  ))}
                </select>
                <div className="flex gap-1.5">
                  <input className="field h-11 min-w-0 flex-1 py-0" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={`Сумма, от ${money(min)}`} aria-label="Сумма, USD" />
                  <Button className="h-11 shrink-0 px-3 text-[13px]" disabled={!accountId || cents <= 0 || !checklist.every((c) => c.ok)} loading={busy === 'wd'} onClick={submit}>
                    Отправить
                  </Button>
                </div>
                <div className="text-[11px] text-mute">
                  Одна открытая заявка · {club?.priority_payout ? <span className="text-sky">приоритетная очередь</span> : 'приоритет — с ранга Veteran'}
                </div>
              </div>
              {!accounts.data?.length && (
                <Link to="/account?tab=security" className="block rounded-sm border border-dashed border-sky/40 px-2.5 py-2 text-[12px] text-sky">
                  Добавьте Steam ID и кошелёк в профиле → Привязки и безопасность
                </Link>
              )}
            </>
          ) : (
            <>
              <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-gold">Заявки</div>
              {!wds.length && <div className="text-[12px] text-mute">Заявок пока нет.</div>}
              {wds.map((w) => (
                <div key={w.id} className="flex items-center gap-2 rounded-sm border border-line bg-ink px-2.5 py-1.5 text-[12px]">
                  <span className="num font-bold text-white">{money(w.amount_cents)}</span>
                  <StatusPill status={w.status} />
                  <span className="ml-auto text-[11px] text-mute">{dateTime(w.created_at)}</span>
                </div>
              ))}
              <div className="pt-1 text-[10px] font-bold uppercase tracking-[0.12em] text-gold">Начисления</div>
              {!led.length && <div className="text-[12px] text-mute">Движений по балансу пока нет.</div>}
              {led.map((l) => (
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
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <div className="flex items-center gap-2">
          <SectionIcon name="payouts" className="h-5 w-5 text-gold" />
          <h1 className="font-display text-xl leading-none text-white sm:text-2xl">Выплаты и заявки</h1>
        </div>
        <span className="flex items-center gap-1.5 text-xs text-mute">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald" />
          Все начисления проводятся сервером · леджер с защитой от повторов
        </span>
      </div>

      <BriefingLayout briefing={briefing}>
      <div className="space-y-3">
      <div className="grid gap-3 lg:grid-cols-[300px_minmax(0,1fr)_minmax(0,1fr)]">
        {/* ---- Баланс и условия вывода ---- */}
        <section
          className="relative overflow-hidden rounded-md border border-[#2a3446] p-4"
          style={{ background: 'linear-gradient(160deg, rgb(16 185 129 / 0.08), transparent 50%), #121824' }}
          aria-label="Призовой баланс"
        >
          <span className="pointer-events-none absolute right-3 top-2.5 font-mono text-[9px] tracking-[0.16em] text-[#56637a]" aria-hidden>
            WALLET · USD
          </span>
          <div className="label text-emerald">Доступно к выводу</div>
          <div className="num mt-1 text-4xl font-bold leading-none text-white sm:text-[44px]">{money(available)}</div>
          <dl className="mt-3 grid grid-cols-3 gap-px overflow-hidden rounded border border-line bg-line text-[11px]">
            {[
              ['Турниры', money(wonTournaments), 'text-gold'],
              ['Сезон', money(wonSeason), 'text-sky'],
              ['В заявках', money(club?.wallet.held_cents ?? 0), 'text-fog'],
            ].map(([k, v, c]) => (
              <div key={k} className="bg-[#0b0f17] px-2 py-1.5">
                <dt className="text-mute">{k}</dt>
                <dd className={clsx('num font-bold', c)}>{v}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-1 text-[11px] text-mute">
            Всего выиграно: <b className="num text-fog">{money(club?.wallet.lifetime_won_cents ?? 0)}</b>
          </div>
          <div className="label mb-1.5 mt-3">Верификация и условия</div>
            <ul className="grid grid-cols-2 gap-1.5 text-xs lg:grid-cols-1">
                {checklist.map((c) => (
                  <li key={c.label} className={clsx('flex items-center gap-2 rounded border px-2.5 py-1.5', c.ok ? 'border-emerald/30 text-emerald' : 'border-line text-mute')}>
                    <span>{c.ok ? '✓' : '○'}</span>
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
            Одна открытая заявка · {club?.priority_payout ? <span className="text-sky">приоритетная очередь по рангу</span> : 'приоритет — с ранга Veteran'}
            {club?.steam_id && (
              <span className={clsx('ml-1', club.steam_verified ? 'text-emerald' : 'text-gold')}>· Steam {club.steam_verified ? 'подтверждён' : 'на проверке'}</span>
            )}
          </div>
        </section>

        {/* ---- Заявка ---- */}
        <Panel className="p-4">
          <div className="label mb-3 text-gold">Новая заявка на вывод</div>
          <div className="grid gap-3">
            <Field label="Реквизиты">
              <select className="field" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                <option value="">— выберите —</option>
                {accounts.data?.map((a) => (
                  <option key={a.id} value={a.id}>
                    {PAYOUT_METHODS.find((m) => m.key === a.method)?.label} · {a.details_masked}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Сумма, USD" hint={`Минимум ${money(min)}`}>
              <input className="field" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" />
            </Field>
          </div>
          {club?.priority_payout && <div className="mt-3 text-xs text-sky">Ваш ранг даёт приоритет: заявка встанет в начало очереди.</div>}
          <Button
            className="mt-4 w-full"
            disabled={!accountId || cents <= 0 || !checklist.every((c) => c.ok)}
            loading={busy === 'wd'}
            onClick={submit}
          >
            Отправить заявку
          </Button>
        </Panel>

        {/* ---- Привязки ---- */}
        <Panel className="p-4">
          <div className="label mb-3 text-gold">Привязки аккаунта</div>
          <Field label="Steam ID (SteamID64)" hint={club?.steam_id ? (club.steam_verified ? 'Подтверждён администратором' : 'Ожидает проверки') : 'Один Steam — один аккаунт'}>
            <div className="flex gap-2">
              <input
                className="field font-mono"
                inputMode="numeric"
                value={steam || club?.steam_id || ''}
                onChange={(e) => setSteam(e.target.value)}
                placeholder="7656119XXXXXXXXXX"
                disabled={club?.steam_verified}
              />
              <Button
                variant="outline"
                disabled={!steam || club?.steam_verified}
                loading={busy === 'steam'}
                onClick={() =>
                  run('steam', async () => {
                    if (check(await api.linkSteam(steam), 'Steam привязан')) {
                      setSteam('');
                      await refreshClub();
                    }
                  })
                }
              >
                Сохранить
              </Button>
            </div>
          </Field>

          <div className="label mb-2 mt-5">Реквизиты для вывода</div>
          <div className="space-y-2">
            {accounts.data?.map((a) => (
              <div key={a.id} className="flex items-center gap-3 rounded-md border border-line bg-ink px-3 py-2 text-sm">
                <span className="font-bold text-white">{PAYOUT_METHODS.find((m) => m.key === a.method)?.label}</span>
                <span className="truncate font-mono text-fog">{a.details_masked}</span>
                <button
                  className="ml-auto text-xs text-mute hover:text-ruby"
                  onClick={() => run('rm', async () => void (check(await api.removePayoutAccount(a.id), 'Реквизиты удалены') && (await accounts.reload())))}
                >
                  удалить
                </button>
              </div>
            ))}
          </div>
          <div className="mt-3 grid gap-2 sm:grid-cols-[140px_minmax(0,1fr)_auto] xl:grid-cols-[140px_minmax(0,1fr)] 2xl:grid-cols-[140px_minmax(0,1fr)_auto]">
            <select className="field" value={method} onChange={(e) => setMethod(e.target.value as PayoutMethod)} aria-label="Способ вывода">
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
              aria-label="Реквизиты"
            />
            <Button
              variant="outline"
              className="xl:col-span-2 2xl:col-span-1"
              disabled={!details}
              loading={busy === 'acc'}
              onClick={() =>
                run('acc', async () => {
                  if (check(await api.addPayoutAccount(method, details), 'Реквизиты добавлены')) {
                    setDetails('');
                    await accounts.reload();
                  }
                })
              }
            >
              Добавить
            </Button>
          </div>
          <p className="mt-2 text-[11px] text-mute">Реквизиты уникальны: один кошелёк нельзя привязать к нескольким аккаунтам.</p>
        </Panel>
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <Panel className="p-5">
          <div className="label mb-3 text-gold">Мои заявки</div>
          {!withdrawals.data?.length ? (
            <div className="text-sm text-mute">Заявок пока нет.</div>
          ) : (
            <div className="space-y-2">
              {withdrawals.data.map((w) => (
                <div key={w.id} className="flex flex-wrap items-center gap-3 rounded-md border border-line bg-ink px-3 py-2.5 text-sm">
                  <span className="num font-bold text-white">{money(w.amount_cents)}</span>
                  <StatusPill status={w.status} />
                  {w.priority && <span className="text-[11px] text-sky">приоритет</span>}
                  <span className="ml-auto text-xs text-mute">{dateTime(w.created_at)}</span>
                  {w.admin_note && <div className="w-full text-xs text-mute">{w.admin_note}</div>}
                </div>
              ))}
            </div>
          )}
        </Panel>
        <Panel className="p-5">
          <div className="label mb-3 text-gold">История начислений</div>
          {!ledger.data?.length ? (
            <div className="text-sm text-mute">Движений по балансу пока нет.</div>
          ) : (
            <div className="divide-y divide-line/60">
              {ledger.data.map((l) => (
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
