import clsx from 'clsx';
import { useSeo } from '../seo/useSeo';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { billingType, currentPlan, levelOf, memberRenewalNote, memberState, periodShort, renewalNote } from '../lib/billing';
import { track } from '../analytics';
import { graceText } from '../features/pro/MySubscription';
import { ProShowcase } from '../features/pro/ProShowcase';
import { useSubscription } from '../hooks/useSubscription';
import { api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { rememberNext } from '../lib/next';
import { useAsync } from '../hooks/useAsync';
import { Button, LoadError, Loader, Modal } from '../components/ui';
import { Glyph } from '../components/icons';
import { TierIcon } from '../components/club';
import { TIER_META, TIER_ORDER } from '../lib/constants';
import { dateShort, money, num, plural } from '../lib/format';
import type { TierConfig } from '../lib/types';
import { t as tt, tr } from '../i18n';

/*
 * Клубная подписка. Главное на странице — лестница стажа: ступень шире и выше, чем дольше подписка без перерыва.
 * Цена, условия продления и отмена — в панели справа; на телефоне цена и кнопка закреплены внизу.
 */

export function ClubPage() {
  useSeo({ kind: 'club' });
  const { session, ready, club, clubError, refreshClub, toast, fail } = useApp();
  const nav = useNavigate();
  const sub = useSubscription();
  const plans = useAsync(() => api.listPlans(), []);
  const tiers = useAsync(() => api.listTiers(), []);
  const settings = useAsync(() => api.getClubSettings(), []);
  const methods = useAsync(() => api.listPaymentMethods(), []);
  const [busy, setBusy] = useState<'cancel' | 'renew' | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);

  const waiting = [plans, tiers, methods].some((q) => q.loading && !q.data && !q.error);
  if (!ready || waiting || (session && !club && !clubError)) return <Loader />;

  // игрок вошёл, а его данные не загрузились: «без пропуска» и кнопку покупки показывать нельзя
  const unknown = !!session && !club;
  const graceDays = settings.data?.renewal_grace_days ?? 3;
  const { kind, until: accessUntil } = memberState(club, sub.state, graceDays);
  const blocked = kind === 'blocked';
  const grace = kind === 'grace';
  const member = kind === 'active' || grace;
  const streak = member ? club!.streak_months : 0;
  const steps = TIER_ORDER.map((k) => (tiers.data ?? []).find((t) => t.tier === k)).filter((x): x is TierConfig => !!x);
  const next = steps.find((t) => t.min_months > streak);
  // у заблокированного сервер ранг не отдаёт, а окно отмены называет и его
  const rank = club?.tier ?? steps.filter((t) => t.min_months <= (club?.streak_months ?? 0)).at(-1)?.tier;

  const activePlans = (plans.data ?? []).filter((p) => p.is_active);
  const base = activePlans.find((p) => p.level !== 'pro');
  const mainPlan = currentPlan(activePlans, club, sub) ?? base ?? activePlans[0];
  const isPro = levelOf(club, sub) === 'pro';
  const pro = activePlans.filter((p) => p.level === 'pro');
  const other = activePlans.filter((p) => p !== mainPlan && p.level !== 'pro');
  const payable = (methods.data ?? []).filter((m) => m.is_enabled);
  const payOff = !!methods.data && !payable.length;
  const autoRenew = club?.auto_renew ?? sub.state?.auto_renew ?? false;

  // оплата — на вкладке «Оплата»: там выбирается способ, сумму считает сервер
  const subscribe = (code: string) => {
    const path = `/payment?plan=${encodeURIComponent(code)}`;
    const p = activePlans.find((x) => x.code === code);
    if (p) track('select_plan', { plan_id: p.code, value: p.price_cents / 100, currency: p.currency, billing_type: billingType(p) });
    if (!session) rememberNext(path);
    nav(session ? path : '/login');
  };

  const run = async (kind: 'cancel' | 'renew', action: () => Promise<void>, done: string) => {
    setBusy(kind);
    try {
      await action();
      toast(done, 'info');
      setConfirmCancel(false);
      await refreshClub();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };
  const until = dateShort(accessUntil);
  const cancel = () => run('cancel', () => api.cancelSubscription(), blocked ? tt('Подписка отменена, стаж сброшен.') : tt('Подписка отменена, стаж сброшен. Играть за призы можно до {d}.', { d: until }));
  const stopRenew = () => run('renew', () => api.cancelAutoRenew(), blocked ? tt('Автопродление отключено, новых списаний не будет.') : tt('Автопродление отключено. Доступ сохранится до {d}.', { d: until }));

  const date = (iso: string | null) => <b className="font-semibold text-white">{dateShort(iso)}</b>;
  const status: ReactNode = !session
    ? tt('Войдите, чтобы оформить пропуск и копить стаж.')
    : blocked
      ? tr('Аккаунт заблокирован: оплата, игра за призы и вывод недоступны. <0>Напишите в поддержку</0>, если это ошибка.', {}, [<Link to="/support" className="text-white underline underline-offset-2" />])
      : grace
        ? graceText(club!.period_end, accessUntil, payOff)
        : member
          ? tr('Активен до {v}{v2}', {
              v: date(club!.period_end),
              v2: next ? tt(' · до {title} {v} мес.', { title: TIER_META[next.tier].title, v: next.min_months - streak }) : tt(' · максимальный ранг'),
            })
          : kind === 'canceled'
            ? tr('Отменён — стаж сброшен. Играть за призы можно до {v}.', { v: date(accessUntil) })
            : tt('Без пропуска сетку собрать можно, но призовые пулы, сезонный зачёт и вывод недоступны.');
  // Pro, купленный посреди обычной подписки, кончается раньше неё
  const proEnds = isPro && club?.pro_until && club.period_end && Date.parse(club.pro_until) < Date.parse(club.period_end) ? club.pro_until : null;

  const cta = (className: string, short?: boolean) =>
    !mainPlan || unknown || blocked ? null : !session ? (
      <Link to="/login" className={clsx('press flex items-center justify-center rounded-sm bg-gold font-display text-[15px] font-semibold uppercase tracking-[0.04em] text-ink hover:bg-amber-400', className)}>
        {tt('Войти')}
      </Link>
    ) : payOff ? null : (
      <Button className={clsx('!whitespace-normal text-center leading-tight', className)} onClick={() => subscribe(mainPlan.code)}>
        {member ? tt('Продлить без потери стажа') : short ? tt('Подключить пропуск') : tt('Подключить Major Club Pass')}
      </Button>
    );
  const note = !mainPlan || unknown || blocked ? null : payOff
    ? tt('Приём платежей ещё подключается — оплатить подписку пока нельзя.')
    : member
      ? memberRenewalNote(autoRenew && !grace, accessUntil)
      : renewalNote(mainPlan, payable);

  const cancelLink = (className: string) =>
    club?.status === 'active' && (member || blocked) && (
      <button type="button" className={clsx('press text-left text-[13px] text-mute', className)} onClick={() => setConfirmCancel(true)}>
        {tt('Отменить подписку (стаж сбросится)')}
      </button>
    );

  return (
    <div className="flex min-h-full flex-col lg:block">
      <div className="grid flex-1 content-start gap-x-10 gap-y-8 pb-6 lg:grid-cols-[minmax(0,1fr)_320px] lg:pb-14 lg:pt-2">
        <div className="min-w-0">
          <header className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
            <div className="min-w-0">
              <h1 className="font-display text-[28px] leading-none text-white lg:text-[40px]">Major Club Pass</h1>
              {!unknown && <p className="mt-3 max-w-[62ch] text-[15px] leading-snug text-fog">{status}</p>}
              {proEnds && <p className="mt-1.5 text-[14px] text-fog">{tt('Pro действует до {d}, дальше до конца периода — Base.', { d: dateShort(proEnds) })}</p>}
            </div>
            {session && !unknown && !blocked && (
              <p className="flex items-baseline gap-2.5">
                <span className="num text-[34px] font-bold leading-none text-white lg:text-[44px]">{streak}</span>
                <span className="text-[13px] text-mute">{plural(streak, [tt('оплаченный месяц подряд'), tt('оплаченных месяца подряд'), tt('оплаченных месяцев подряд')])}</span>
              </p>
            )}
          </header>
          {unknown && <LoadError error={clubError} retry={refreshClub} title={tt('Не удалось загрузить вашу подписку')} className="mt-4" />}
          {/* на широком экране эта же ошибка стоит в колонке с ценой */}
          {!plans.data && <LoadError error={plans.error} retry={plans.reload} title={tt('Не удалось загрузить тарифы и способы оплаты')} className="mt-4 lg:hidden" />}

          {tiers.data ? <Tenure steps={steps} streak={streak} current={club?.tier ?? null} /> : <LoadError error={tiers.error} retry={tiers.reload} className="mt-6" />}

          <dl className="mt-8 grid gap-x-10 gap-y-5 border-t border-line pt-6 text-[14px] leading-relaxed sm:grid-cols-2 lg:mt-10">
            <div>
              <dt className="font-semibold text-white">{tt('Прогресс защищён при продлении')}</dt>
              <dd className="mt-1 text-fog">{tt('Продлите в течение {grace} дн. после окончания периода — стаж, бонус к очкам и защита от ошибки сохранятся.', { grace: graceDays })}</dd>
            </div>
            <div>
              <dt className="font-semibold text-red-300">{tt('Отмена = сброс стажа')}</dt>
              <dd className="mt-1 text-fog">{tt('Отмена обнуляет счётчик месяцев сразу, пропуск продления — после льготных дней. Ранг придётся набирать с Contender.')}</dd>
            </div>
          </dl>
        </div>

        {/* ---- подключение ---- */}
        <aside className="hidden lg:block">
          <div className="panel tac-corners sticky top-0 p-5">
            {mainPlan ? (
              <>
                <div className="flex items-baseline gap-2">
                  <span className="num text-[44px] font-bold leading-none text-white">{money(mainPlan.price_cents, mainPlan.currency)}</span>
                  <span className="text-[14px] text-mute">/ {periodShort(mainPlan)}</span>
                </div>
                <div className="mt-2 text-[14px] text-fog">{mainPlan.title}</div>
                {cta('mt-5 min-h-[52px] w-full px-4 text-[16px]')}
                {note && <p className={clsx('mt-3 leading-snug', payOff ? 'text-[13px] text-fog' : 'text-[12px] text-mute')}>{note}</p>}
              </>
            ) : plans.data ? (
              <p className="text-[14px] text-mute">{tt('Тарифы не настроены.')}</p>
            ) : (
              <LoadError error={plans.error} retry={plans.reload} />
            )}
            <ul className="mt-5 space-y-3 border-t border-line pt-5 text-[14px] leading-snug text-fog">
              <Included>{tt('Призы во всех открытых турнирах, где подписка активна на первый дедлайн')}</Included>
              <Included>{tt('Очки идут в сезонный рейтинг и его фонд')}</Included>
              <Included>{tt('Вывод выигрышей на свой кошелёк')}</Included>
            </ul>
            {cancelLink('mt-5 min-h-9 underline-offset-4 hover:text-red-300 hover:underline')}
          </div>
        </aside>

        <div className="min-w-0 space-y-8 lg:col-span-2 lg:mt-6">
          {pro.map((p) => (
            <ProShowcase key={p.id} plan={p} base={base} current={isPro} payable={!payOff && !blocked && !unknown} methods={payable} onSelect={() => subscribe(p.code)} />
          ))}
          {other.length > 0 && (
            <ul className="divide-y divide-line border-y border-line">
              {other.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center gap-x-6 gap-y-2 py-4">
                  <span className="min-w-0 flex-1 text-[15px] font-semibold text-white">{p.title}</span>
                  <span className="text-right">
                    <span className="num text-[20px] font-bold text-white">{money(p.price_cents, p.currency)}</span>
                    <span className="ms-1 text-[13px] text-mute">/ {periodShort(p)}</span>
                    <span className="block text-[12px] text-mute">{renewalNote(p, payable)}</span>
                  </span>
                  {!payOff && !blocked && !unknown && <Button variant="outline" onClick={() => subscribe(p.code)}>{tt('Выбрать')}</Button>}
                </li>
              ))}
            </ul>
          )}
          {cancelLink('min-h-11 underline underline-offset-4 lg:hidden')}
        </div>
      </div>

      {/* телефон: цена и действие всегда под рукой */}
      {mainPlan && !blocked && !unknown && (
        <div className="sticky bottom-0 z-10 -mx-2.5 border-t border-line-2 bg-ink px-2.5 py-2 lg:hidden">
          <div className="flex items-center gap-3">
            <div className="shrink-0 leading-none">
              <div className="num text-[22px] font-bold text-white">{money(mainPlan.price_cents, mainPlan.currency)}</div>
              <div className="mt-1 text-[12px] text-mute">/ {periodShort(mainPlan)}</div>
            </div>
            {cta('h-12 flex-1 px-3 text-[14px]', true) ?? (note && <p className="text-[13px] leading-snug text-fog">{note}</p>)}
          </div>
          {note && (!payOff || !session) && <p className="mt-1.5 text-center text-[11px] leading-snug text-mute">{note}</p>}
        </div>
      )}

      <Modal open={confirmCancel} onClose={() => setConfirmCancel(false)} title={tt('Отменить Клубную подписку?')}>
        <div className="space-y-3 text-[15px] leading-relaxed text-fog">
          <p>
            {tr('Ваш стаж — {v} ({v2}) — обнулится сразу. Вместе с ним пропадут бонус к очкам, защита от ошибки и доступ к VIP-турнирам.', {
              v: <b className="text-white">{club?.streak_months ?? 0} {plural(club?.streak_months ?? 0, [tt('месяц'), tt('месяца'), tt('месяцев')])}</b>,
              v2: rank ? TIER_META[rank].title : '—',
            })}
          </p>
          {!blocked && <p>{tr('Играть за призы и выводить деньги можно до {v}.', { v: <b className="text-white">{until}</b> })}</p>}
          <p className="border-t border-line pt-3">
            {autoRenew
              ? tt('Если нужно только остановить списания, отключите автопродление: стаж останется, пока подписка оплачена.')
              : tt('Автопродление у вас выключено: списаний не будет и без отмены, а стаж останется, пока подписка оплачена.')}
          </p>
        </div>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={() => setConfirmCancel(false)}>{tt('Оставить')}</Button>
          {autoRenew && (
            <Button variant="outline" loading={busy === 'renew'} disabled={!!busy} onClick={stopRenew}>{tt('Отключить автопродление')}</Button>
          )}
          <Button variant="danger" loading={busy === 'cancel'} disabled={!!busy} onClick={cancel}>{tt('Отменить и сбросить стаж')}</Button>
        </div>
      </Modal>
    </div>
  );
}

function Included({ children }: { children: ReactNode }) {
  return (
    <li className="flex gap-2.5">
      <Glyph name="check" className="mt-0.5 h-4 w-4 shrink-0 text-emerald" />
      {children}
    </li>
  );
}

const perksOf = (t: TierConfig) =>
  [
    !t.season_bonus_pct && tt('Все открытые призовые турниры'),
    t.priority_payout && tt('Приоритетный вывод'),
    t.shields_per_season > 0 && tt('«Защита от 1 ошибки» в каждом турнире'),
    t.vip_access && tt('Закрытые VIP-пулы'),
    t.gold_frame && tt('Золотая рамка'),
  ].filter((x): x is string => !!x);

const rangeOf = (steps: TierConfig[], i: number) => {
  const a = steps[i].min_months;
  const b = steps[i + 1]?.min_months;
  if (!b) return tt('{min_months}+ мес.', { min_months: a });
  return b - 1 === a ? tt('{min_months} мес.', { min_months: a }) : tt('{min_months}–{v} мес.', { min_months: a, v: b - 1 });
};

/** Лестница стажа: ширина ступени — её месяцы, высота растёт вместе с бонусом. На телефоне — список сверху вниз */
function Tenure({ steps, streak, current }: { steps: TierConfig[]; streak: number; current: TierConfig['tier'] | null }) {
  const LAST = 4;
  const span = (i: number) => (steps[i + 1] ? steps[i + 1].min_months - steps[i].min_months : LAST);
  const months = steps.reduce((n, _, i) => n + span(i), 0);
  const first = steps[0]?.min_months ?? 1;
  const at = current ? Math.min(streak, first + months - 1) : 0;
  return (
    <>
      <ol className="mt-8 hidden items-end gap-1 lg:flex" aria-label={tt('Шкала стажа')}>
        {steps.map((t, i) => {
          const m = TIER_META[t.tier];
          const on = t.tier === current;
          const reached = streak >= t.min_months && !!current;
          return (
            <li key={t.tier} className="min-w-[136px]" style={{ flex: `${span(i)} 1 0%` }}>
              <div
                className={clsx('flex flex-col rounded-t-md border border-b-0 p-3', !on && 'border-line', reached ? 'bg-carbon-2' : 'bg-carbon')}
                style={{ height: 156 + i * 38, borderColor: on ? m.color : undefined }}
              >
                <div className="flex items-center gap-2">
                  <TierIcon tier={t.tier} className="h-6 w-6 shrink-0" />
                  <span className="truncate text-[14px] font-semibold" style={{ color: m.color }}>{m.title}</span>
                </div>
                {!!t.season_bonus_pct && (
                  <>
                    <div className="num mt-3 text-[26px] font-bold leading-none text-white xl:text-[32px]">+{num(t.season_bonus_pct)}%</div>
                    <div className="mt-1.5 text-[12px] leading-tight text-mute">{tt('к сезонным очкам')}</div>
                  </>
                )}
                <ul className="mt-3 space-y-1 text-[13px] leading-snug text-fog">
                  {perksOf(t).map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
              </div>
              {/* шкала месяцев под ступенью */}
              <div className="flex gap-px">
                {Array.from({ length: span(i) }, (_, k) => {
                  const month = t.min_months + k;
                  const here = month === at;
                  return (
                    <span key={k} className="min-w-0 flex-1">
                      <span className="block h-1.5" style={{ background: month <= at ? m.color : 'var(--color-line-2)' }} />
                      <span className={clsx('num mt-1.5 block text-center text-[12px] leading-none', here ? 'font-bold text-white' : 'text-mute')}>
                        {month}{!steps[i + 1] && k === LAST - 1 ? '+' : ''}
                      </span>
                      <span className="mt-1 block h-3 whitespace-nowrap text-center text-[12px] leading-none text-white">{here && tt('сейчас')}</span>
                    </span>
                  );
                })}
              </div>
            </li>
          );
        })}
      </ol>

      <ol className="mt-6 divide-y divide-line border-y border-line lg:hidden" aria-label={tt('Шкала стажа')}>
        {steps.map((t, i) => {
          const m = TIER_META[t.tier];
          const on = t.tier === current;
          return (
            <li key={t.tier} className={clsx('grid grid-cols-[28px_minmax(0,1fr)_auto] gap-x-3 py-3', on && '-mx-2.5 bg-carbon-2 px-2.5')} aria-current={on ? 'step' : undefined}>
              <TierIcon tier={t.tier} className="h-7 w-7" />
              <div className="min-w-0">
                <div className="flex items-baseline gap-2">
                  <span className="text-[15px] font-semibold" style={{ color: m.color }}>{m.title}</span>
                  <span className="text-[12px] text-mute">{rangeOf(steps, i)}</span>
                  {on && <span className="text-[12px] font-semibold text-white">{tt('сейчас')}</span>}
                </div>
                <p className="mt-0.5 text-[13px] leading-snug text-fog">{perksOf(t).join(' · ')}</p>
              </div>
              <span className={clsx('num text-[20px] font-bold leading-none', t.season_bonus_pct ? 'text-white' : 'text-mute')}>+{num(t.season_bonus_pct)}%</span>
            </li>
          );
        })}
      </ol>
      <p className="mt-2 text-[12px] text-mute lg:hidden">{tt('Процент — бонус к сезонным очкам.')}</p>
    </>
  );
}
