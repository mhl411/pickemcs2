import clsx from 'clsx';
import { useSeo } from '../seo/useSeo';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { billingType, periodShort, renewalNote } from '../lib/billing';
import { track } from '../analytics';
import { ProBadge } from '../components/pro';
import { proFeatures } from '../lib/plans';
import { api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { useAsync } from '../hooks/useAsync';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { Briefing, BriefingLayout, RewardRow } from '../components/Briefing';
import { Button, Loader, Modal, Panel } from '../components/ui';
import { SectionIcon } from '../components/icons';
import { TierBadge, TierIcon } from '../components/club';
import { TIER_META, TIER_ORDER } from '../lib/constants';
import { dateShort, money, num, plural } from '../lib/format';
import { t as tt, tr } from '../i18n';

export function ClubPage() {
  useSeo({ kind: 'club' });
  const { session, club, refreshClub, toast, fail } = useApp();
  const nav = useNavigate();
  const plans = useAsync(() => api.listPlans(), []);
  const tiers = useAsync(() => api.listTiers(), []);
  const phone = useMediaQuery('(max-width: 1023px)');
  const settings = useAsync(() => api.getClubSettings(), []);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);

  if (tiers.loading && !tiers.data) return <Loader />;
  const cfg = tiers.data ?? [];
  const streak = club?.streak_months ?? 0;

  // оплата — на вкладке «Оплата»: там выбирается способ, сумму считает сервер
  const subscribe = (code: string) => {
    if (!session) return toast(tt('Сначала войдите в аккаунт'), 'info');
    const p = activePlans.find((x) => x.code === code);
    if (p) track('select_plan', { plan_id: p.code, value: p.price_cents / 100, currency: p.currency, billing_type: billingType(p) });
    nav(`/payment?plan=${encodeURIComponent(code)}`);
  };

  const cancel = async () => {
    setBusy('cancel');
    try {
      await api.cancelSubscription();
      toast(tt('Подписка отменена. Доступ сохранится до конца оплаченного периода.'), 'info');
      setConfirmCancel(false);
      await refreshClub();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };

  const activePlans = (plans.data ?? []).filter((p) => p.is_active);
  const mainPlan = activePlans[0];
  const nextTier = cfg.find((t) => t.min_months > streak);
  const currentIdx = club?.tier ? TIER_ORDER.indexOf(club.tier) : -1;
  const grace = settings.data?.renewal_grace_days ?? 3;
  const maxBonus = Math.max(0, ...cfg.map((t) => t.season_bonus_pct));
  const tierOf = (k: string) => cfg.find((t) => t.tier === k);

  const briefing = (
    <Briefing
      title={tt('Зачем нужна подписка')}
      headline={<>{tr('Все призовые турниры + до <0>+{maxBonus}%</0> к очкам', { maxBonus }, [<b className="text-gold" />])}</>}
      points={[
        <>{tt('Играешь за деньги во всех турнирах месяца.')}</>,
        <>{tr('Каждый месяц подряд повышает ранг: <0>Contender → Veteran → Elite → Legend</0>.', {}, [<span className="text-white" />])}</>,
        <>{tr('Отмена <0>сбрасывает</0> стаж — продлевай без перерыва.', {}, [<b className="text-red-300" />])}</>,
      ]}
      reward={
        <>
          <div className="flex items-baseline gap-2">
            <span className="num text-[28px] font-bold leading-none text-white">+{maxBonus}%</span>
            <span className="text-xs text-mute">{tt('к сезонным очкам на максимуме')}</span>
          </div>
          <div className="mt-2">
            <RewardRow label={tt('Призовые турниры месяца')} value={tt('все · 90% — игрокам')} accent />
            <RewardRow label={tt('Veteran · {v}+ мес.', { v: tierOf('veteran')?.min_months ?? 2 })} value={`+${tierOf('veteran')?.season_bonus_pct ?? 10}%`} />
            <RewardRow label={tt('Elite · {v}+ мес.', { v: tierOf('elite')?.min_months ?? 4 })} value={tt('+{v}% · защита', { v: tierOf('elite')?.season_bonus_pct ?? 20 })} />
            <RewardRow label={tt('Major Legend · {v}+ мес.', { v: tierOf('legend')?.min_months ?? 7 })} value={tt('+{v}% · VIP-турниры', { v: tierOf('legend')?.season_bonus_pct ?? 30 })} />
          </div>
          <p className="mt-2 text-[11px] leading-snug text-fog">{tr('<0>«Защита от 1 ошибки»</0> прощает одну ошибку в каждом турнире (с ранга Elite); закрытые VIP-турниры — для Legend.', {}, [<b className="text-gold" />])}</p>
        </>
      }
    />
  );

  const cancelModal = (
      <Modal open={confirmCancel} onClose={() => setConfirmCancel(false)} title={tt('Отменить Клубную подписку?')}>
      <p className="text-sm leading-relaxed text-fog">{tr('Текущий стаж — {v} ({v2}). После отмены счётчик сбросится до нуля, бонус к очкам и защита от ошибки пропадут. Доступ к пулам сохранится до конца оплаченного периода.', { v: <b className="text-white">{streak} {plural(streak, [tt('месяц'), tt('месяца'), tt('месяцев')])}</b>, v2: club?.tier ? TIER_META[club.tier].title : '—' })}</p>
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="ghost" onClick={() => setConfirmCancel(false)}>{tt('Оставить')}</Button>
        <Button variant="danger" loading={busy === 'cancel'} onClick={cancel}>{tt('Отменить и сбросить стаж')}</Button>
      </div>
    </Modal>
  );

  if (phone) {
    const statusLine = !session
      ? tt('Войдите, чтобы оформить пропуск и копить стаж.')
      : club?.status === 'active'
        ? tt('Активен до {period_end}{v}', { period_end: dateShort(club.period_end), v: nextTier ? tt(' · до {title} {v} мес.', { title: TIER_META[nextTier.tier].title, v: nextTier.min_months - streak }) : tt(' · максимальный ранг') })
        : club?.status === 'canceled'
          ? tt('Отменён — стаж сброшен · доступ до {period_end}', { period_end: dateShort(club.period_end) })
          : tt('Без пропуска призы, сезонный рейтинг и вывод недоступны.');
    const benefits = [
      { icon: 'tournaments' as const, t: tt('Все призовые турниры месяца — 90% банка игрокам'), warn: false },
      { icon: 'club' as const, t: tt('Продление в течение {grace} дн. сохраняет стаж, бонус и защиту от ошибки', { grace }), warn: false },
      { icon: 'payouts' as const, t: tt('Отмена или пропуск продления — сброс стажа до Contender'), warn: true },
    ];
    return (
      <div className="phone-fit gap-1.5">
        <div className="shrink-0">{briefing}</div>
        <section
          className={clsx('shrink-0 rounded-md border p-2.5', club?.gold_frame ? 'border-gold/70' : 'border-[#2a3446]')}
          style={{ background: 'linear-gradient(120deg, rgb(245 158 11 / 0.08), transparent 45%), #121824' }}
          aria-label="Major Club Pass"
        >
          <div className="flex items-center gap-2">
            <SectionIcon name="club" className="h-4 w-4 shrink-0 text-gold" />
            <h1 className="font-display text-[15px] font-semibold uppercase leading-none tracking-[0.03em] text-white">Major Club Pass</h1>
            <span className="ml-auto num text-[13px] font-bold text-white">
              {streak}
              <span className="ml-0.5 text-[10px] font-normal text-mute">{tt('мес.')}</span>
            </span>
            <TierBadge tier={club?.tier} />
          </div>
          <p className="mt-1 truncate text-[11px] text-mute">{statusLine}</p>
          <ol className="mt-2 grid grid-cols-4 gap-1" aria-label={tt('Шкала стажа')}>
            {TIER_ORDER.map((key, i) => {
              const t = cfg.find((x) => x.tier === key);
              if (!t) return null;
              const m = TIER_META[key];
              const isCurrent = i === currentIdx;
              const isNext = nextTier?.tier === key;
              const reached = streak >= t.min_months && currentIdx >= i;
              return (
                <li
                  key={key}
                  className={clsx('relative min-w-0 rounded-sm border px-1 py-1 text-center', isNext && 'border-dashed', !reached && !isNext && 'opacity-55')}
                  style={{ borderColor: isCurrent ? m.color : isNext ? `${m.color}99` : '#232d3d', background: isCurrent ? 'rgb(0 0 0 / 0.3)' : undefined }}
                >
                  <span className="absolute -top-px left-0 h-0.5" style={{ width: reached ? '100%' : isNext ? `${Math.min(100, (streak / t.min_months) * 100)}%` : '0%', background: m.color }} />
                  <TierIcon tier={key} className="mx-auto h-4 w-4" />
                  <div className="truncate text-[10px] font-bold uppercase leading-tight" style={{ color: m.color }}>
                    {key === 'legend' ? 'Legend' : m.title}
                  </div>
                  <div className="num text-[12px] font-bold leading-tight" style={{ color: t.season_bonus_pct ? '#10B981' : '#7d8899' }}>
                    {t.season_bonus_pct ? `+${num(t.season_bonus_pct)}%` : '×1.0'}
                  </div>
                  <div className="num text-[10px] text-mute">{tr('{min_months}+ мес.', { min_months: t.min_months })}</div>
                </li>
              );
            })}
          </ol>
        </section>
        <ul className="phone-scroll space-y-1">
          {benefits.map((b) => (
            <li key={b.t} className={clsx('flex items-center gap-2 rounded border bg-[#121824] px-2.5 py-2 text-[12px] leading-snug', b.warn ? 'border-ruby/40 text-red-200' : 'border-line text-fog')}>
              <SectionIcon name={b.icon} className={clsx('h-4 w-4 shrink-0', b.warn ? 'text-ruby' : 'text-gold')} />
              {b.t}
            </li>
          ))}
          {club?.club_active && (
            <li className="flex flex-wrap gap-1 pt-0.5 text-[11px]">
              <Perk on>{tr('+{season_bonus_pct}% к очкам', { season_bonus_pct: num(club.season_bonus_pct) })}</Perk>
              <Perk on={club.shields_total > 0}>{tt('Защита от 1 ошибки')}</Perk>
              <Perk on={club.vip_access}>{tt('VIP-пулы')}</Perk>
            </li>
          )}
        </ul>
        <div className="shrink-0 rounded-md border border-gold/40 bg-[#121824] p-2.5">
          {mainPlan ? (
            <div className="flex items-center gap-3">
              <div className="leading-none">
                <div className="num text-[22px] font-bold text-white">{money(mainPlan.price_cents, mainPlan.currency)}</div>
                <div className="mt-0.5 text-[10px] uppercase tracking-[0.1em] text-mute">/ {periodShort(mainPlan)}</div>
              </div>
              {session ? (
                <Button className="h-11 flex-1 !whitespace-normal px-2 text-center text-[13px] leading-tight" loading={busy === mainPlan.code} onClick={() => subscribe(mainPlan.code)}>
                  {club?.status === 'active' ? tt('Продлить без потери стажа') : tt('Подключить пропуск')}
                </Button>
              ) : (
                <Link to="/login" className="flex h-11 flex-1 items-center justify-center rounded bg-gold font-display text-[13px] font-semibold uppercase text-ink">{tt('Войти')}</Link>
              )}
            </div>
          ) : null}
          {mainPlan && <p className="renew-note mt-1.5">{renewalNote(mainPlan)}</p>}
          {activePlans.filter((p) => p.level === 'pro').map((p) => (
            <button key={p.id} type="button" onClick={() => subscribe(p.code)} className="mt-2 flex w-full items-center gap-2 rounded-sm border border-[#10B981]/40 px-2.5 py-1.5 text-start text-[12px]">
              <ProBadge />
              <span className="min-w-0 flex-1 truncate text-fog">{tt('Страховка пика, аналитика, лиги без лимита')}</span>
              <span className="num shrink-0 font-bold text-[#10B981]">{money(p.price_cents, p.currency)}</span>
            </button>
          ))}
          {!mainPlan && (
            <div className="text-[12px] text-mute">{tt('Тарифы не настроены.')}</div>
          )}
          {club?.status === 'active' && (
            <button className="mt-1.5 w-full text-center text-[11px] text-mute underline-offset-2 active:text-ruby" onClick={() => setConfirmCancel(true)}>{tt('Отменить подписку (стаж сбросится)')}</button>
          )}
        </div>
        {cancelModal}
      </div>
    );
  }

  return (
    <BriefingLayout briefing={briefing}>
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_340px]">
        {/* ---- пропуск: статус + шкала стажа ---- */}
        <section
          className={clsx('relative min-w-0 overflow-hidden rounded-md border p-4 sm:p-5', club?.gold_frame ? 'border-gold/70' : 'border-[#2a3446]')}
          style={{ background: 'linear-gradient(120deg, rgb(245 158 11 / 0.08), transparent 45%), repeating-linear-gradient(135deg, rgb(255 255 255 / 0.015) 0 2px, transparent 2px 9px), #121824' }}
          aria-label="Major Club Pass"
        >
          <div className="pointer-events-none absolute right-4 top-3 font-mono text-[9px] tracking-[0.18em] text-[#56637a]" aria-hidden>
            PASS · {String(streak).padStart(2, '0')}M
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <div className="flex items-center gap-2">
              <SectionIcon name="club" className="h-6 w-6 text-gold" />
              <div className="leading-none">
                <h1 className="font-display text-2xl font-normal text-white">Major Club Pass</h1>
                <div className="mt-1 text-[11px] uppercase tracking-[0.12em] text-mute">{tt('Клубная подписка · непрерывный стаж')}</div>
              </div>
            </div>
            <div className="ml-auto flex items-center gap-3">
              <div className="text-right leading-tight">
                <div className="num text-3xl font-bold text-white">{streak}</div>
                <div className="text-[10px] uppercase tracking-[0.1em] text-mute">{tr('{streak} подряд', { streak: plural(streak, [tt('месяц'), tt('месяца'), tt('месяцев')]) })}</div>
              </div>
              <TierBadge tier={club?.tier} size="md" />
            </div>
          </div>
          <p className="mt-2 text-sm text-mute">
            {!session && tt('Войдите, чтобы оформить пропуск и копить стаж.')}
            {session && club?.status === 'active' && (
              <>{tr('Активен до {v}{v2}', { v: <b className="text-fog">{dateShort(club.period_end)}</b>, v2: nextTier ? (
                  <>{tr(' · до {v} осталось <0>{v2} мес.</0>', { v: <b style={{ color: TIER_META[nextTier.tier].color }}>{TIER_META[nextTier.tier].title}</b>, v2: nextTier.min_months - streak }, [<b className="num text-fog" />])}</>
                ) : (
                  tt(' · максимальный ранг')
                ) })}</>
            )}
            {session && club?.status === 'canceled' && <>{tr('Отменён — стаж сброшен. Играть за призы можно до {v}.', { v: <b className="text-fog">{dateShort(club.period_end)}</b> })}</>}
            {session && (club?.status === 'none' || club?.status === 'expired') && tt('Без пропуска сетку собрать можно, но призовые пулы, сезонный зачёт и вывод недоступны.')}
          </p>

          {/* шкала стажа */}
          <ol className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label={tt('Шкала стажа')}>
            {TIER_ORDER.map((key, i) => {
              const t = cfg.find((x) => x.tier === key);
              if (!t) return null;
              const next = cfg[cfg.indexOf(t) + 1];
              const m = TIER_META[key];
              const isCurrent = i === currentIdx;
              const isNext = nextTier?.tier === key;
              const reached = streak >= t.min_months && currentIdx >= i;
              const range = next ? (next.min_months - 1 === t.min_months ? tt('{min_months} мес.', { min_months: t.min_months }) : tt('{min_months}–{v} мес.', { min_months: t.min_months, v: next.min_months - 1 })) : tt('{min_months}+ мес.', { min_months: t.min_months });
              return (
                <li
                  key={key}
                  className={clsx(
                    'relative rounded border p-3 transition',
                    isCurrent ? 'bg-black/30' : isNext ? 'border-dashed bg-black/10' : 'border-[#232d3d] bg-black/10',
                    !reached && !isNext && 'opacity-60',
                  )}
                  style={{ borderColor: isCurrent ? m.color : isNext ? `${m.color}99` : undefined }}
                >
                  {/* соединительная линия шкалы */}
                  <span className="absolute -top-px left-0 h-0.5" style={{ width: reached ? '100%' : isNext ? `${Math.min(100, (streak / t.min_months) * 100)}%` : '0%', background: m.color }} />
                  <div className="flex items-center gap-2">
                    <TierIcon tier={key} className="h-6 w-6" />
                    <span className="font-display text-sm leading-none" style={{ color: m.color }}>
                      {m.title}
                    </span>
                    {isCurrent && <span className="ml-auto rounded-sm bg-gold px-1 text-[9px] font-bold uppercase text-ink">{tt('сейчас')}</span>}
                    {isNext && <span className="ml-auto text-[9px] font-bold uppercase tracking-[0.08em] text-gold">{tt('далее')}</span>}
                  </div>
                  <div className="num mt-1 text-[11px] text-mute">{tr('{range} подряд', { range })}</div>
                  <div className="num mt-1 text-lg font-bold leading-none" style={{ color: t.season_bonus_pct ? '#10B981' : '#7d8899' }}>
                    {t.season_bonus_pct ? `+${num(t.season_bonus_pct)}%` : '×1.0'}
                  </div>
                  <ul className="mt-1.5 space-y-0.5 text-[11px] leading-snug text-fog">
                    {!t.season_bonus_pct && <li>{tt('Все призовые турниры')}</li>}
                    {t.priority_payout && <li>{tt('Приоритетный вывод')}</li>}
                    {t.shields_per_season > 0 && <li>{tt('«Защита от 1 ошибки» в каждом турнире')}</li>}
                    {t.vip_access && <li>{tt('Закрытые VIP-пулы')}</li>}
                    {t.gold_frame && <li>{tt('Золотая рамка')}</li>}
                  </ul>
                </li>
              );
            })}
          </ol>
        </section>

        {/* ---- подключение ---- */}
        <Panel corners className="flex flex-col p-4">
          <div className="label text-gold">{club?.status === 'active' ? tt('Продление пропуска') : tt('Подключение')}</div>
          {mainPlan ? (
            <>
              <div className="num mt-1 text-5xl font-bold leading-none text-white">
                {money(mainPlan.price_cents, mainPlan.currency)}
                <span className="ms-1 font-sans text-sm font-normal text-mute">/ {periodShort(mainPlan)}</span>
              </div>
              <div className="mt-1 text-xs text-mute">{mainPlan.title}</div>
              <Button className="mt-4 h-auto min-h-[52px] w-full !whitespace-normal py-2 text-center leading-tight" size="lg" loading={busy === mainPlan.code} onClick={() => subscribe(mainPlan.code)}>
                {club?.status === 'active' ? tt('Продлить без потери стажа') : tt('Подключить Major Club Pass')}
              </Button>
              <p className="renew-note mt-2">{renewalNote(mainPlan)}</p>
            </>
          ) : (
            <div className="mt-2 text-sm text-mute">{tt('Тарифы не настроены.')}</div>
          )}
          {club?.club_active && (
            <div className="mt-3 flex flex-wrap gap-1.5 text-[11px]">
              <Perk on>{tr('+{season_bonus_pct}% к очкам', { season_bonus_pct: num(club.season_bonus_pct) })}</Perk>
              <Perk on={club.shields_total > 0}>{tt('Защита от 1 ошибки')}</Perk>
              <Perk on={club.vip_access}>{tt('VIP-пулы')}</Perk>
            </div>
          )}
          <div className="mt-auto flex items-center justify-between pt-4 text-xs">
            {!session ? (
              <Link to="/login" className="text-gold">{tt('Войти')}</Link>
            ) : (
              <span className="text-mute">{tt('Оплата через провайдера')}</span>
            )}
            {club?.status === 'active' && (
              <button className="text-mute underline-offset-2 hover:text-ruby hover:underline" onClick={() => setConfirmCancel(true)}>{tt('Отменить')}</button>
            )}
          </div>
        </Panel>
      </div>

      {/* ---- преимущества ---- */}
      <div className="grid gap-3 md:grid-cols-3">
        {[
          {
            tone: 'border-emerald/40',
            title: tt('Все призовые турниры · 90% игрокам'),
            text: tt('С подпиской вы играете за деньги в каждом турнире: 90% банка делится между игроками с наименьшим числом ошибок.'),
            icon: 'tournaments' as const,
          },
          {
            tone: 'border-gold/40',
            title: tt('Прогресс защищён при продлении'),
            text: tt('Продлите в течение {grace} дн. после окончания периода — стаж, бонус к очкам и защита от ошибки сохранятся.', { grace }),
            icon: 'club' as const,
          },
          {
            tone: 'border-ruby/50',
            title: tt('Отмена = сброс стажа'),
            text: tt('При отмене или пропуске продления счётчик месяцев обнуляется — ранг придётся набирать с Contender.'),
            icon: 'payouts' as const,
            warn: true,
          },
        ].map((b) => (
          <div key={b.title} className={clsx('flex gap-3 rounded-md border bg-[#121824] p-3.5', b.tone)}>
            <SectionIcon name={b.icon} className={clsx('mt-0.5 h-5 w-5 shrink-0', b.warn ? 'text-ruby' : 'text-gold')} />
            <div>
              <div className={clsx('font-display text-sm', b.warn ? 'text-red-300' : 'text-white')}>{b.title}</div>
              <p className="mt-1 text-xs leading-relaxed text-mute">{b.text}</p>
            </div>
          </div>
        ))}
      </div>

      {activePlans.length > 1 && (
        <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(260px,1fr))]">
          {activePlans.slice(1).map((p) => (
            <Panel key={p.id} className={clsx('flex flex-col gap-2.5 p-3.5', p.level === 'pro' && 'border-[#10B981]/40')}>
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 truncate text-sm font-semibold text-white">
                    {p.title}
                    {p.level === 'pro' && <ProBadge />}
                  </div>
                  <div className={clsx('num text-2xl font-bold', p.level === 'pro' ? 'text-[#10B981]' : 'text-gold')}>
                    {money(p.price_cents, p.currency)}
                    <span className="ms-1 font-sans text-xs font-normal text-mute">/ {periodShort(p)}</span>
                  </div>
                </div>
                <div className="flex shrink-0 flex-col items-center gap-1">
                  <Button size="sm" variant="outline" onClick={() => subscribe(p.code)}>{club?.status === 'active' ? tt('Перейти') : tt('Выбрать')}</Button>
                  <span className="renew-note max-w-[150px]">{renewalNote(p)}</span>
                </div>
              </div>
              {p.level === 'pro' && (
                <ul className="grid gap-1 text-[12px] leading-snug text-fog sm:grid-cols-2">
                  {proFeatures().map((f) => (
                    <li key={f} className="flex gap-1.5">
                      <span className="mt-[6px] h-1 w-1 shrink-0 bg-[#10B981]" aria-hidden />
                      {f}
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          ))}
        </div>
      )}

      {cancelModal}
    </div>
    </BriefingLayout>
  );
}

function Perk({ on, children }: { on: boolean; children: ReactNode }) {
  return (
    <span className={clsx('rounded-md border px-2 py-1', on ? 'border-emerald/40 bg-emerald/10 text-emerald' : 'border-line text-mute line-through')}>{children}</span>
  );
}
