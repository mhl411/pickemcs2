import clsx from 'clsx';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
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

export function ClubPage() {
  const { session, club, refreshClub, toast, fail } = useApp();
  const plans = useAsync(() => api.listPlans(), []);
  const tiers = useAsync(() => api.listTiers(), []);
  const phone = useMediaQuery('(max-width: 767px)');
  const settings = useAsync(() => api.getClubSettings(), []);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);

  if (tiers.loading && !tiers.data) return <Loader />;
  const cfg = tiers.data ?? [];
  const streak = club?.streak_months ?? 0;

  const subscribe = async (code: string) => {
    if (!session) return toast('Сначала войдите в аккаунт', 'info');
    setBusy(code);
    try {
      const url = await api.startCheckout(code);
      if (url) window.location.href = url;
      else {
        toast(api.mode === 'demo' ? 'Демо: оплаченный период добавлен к выслуге' : 'Подписка активирована', 'success');
        await refreshClub();
      }
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };

  const cancel = async () => {
    setBusy('cancel');
    try {
      await api.cancelSubscription();
      toast('Подписка отменена. Доступ сохранится до конца оплаченного периода.', 'info');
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
      title="Зачем нужна VIP-подписка и выслуга"
      headline={<>Все призовые пулы + до <b className="text-gold">+{maxBonus}%</b> к сезонным очкам</>}
      points={[
        <>Открывает участие в призовых пулах всех турниров месяца.</>,
        <>
          Запускает счётчик непрерывной выслуги: <span className="text-white">Contender → Veteran → Elite → Major Legend</span>.
        </>,
        <>
          При отмене подписки стаж <b className="text-red-300">сбрасывается</b> — продление без перерыва его сохраняет.
        </>,
      ]}
      reward={
        <>
          <div className="flex items-baseline gap-2">
            <span className="num text-[28px] font-bold leading-none text-white">+{maxBonus}%</span>
            <span className="text-xs text-mute">к сезонным очкам на максимуме</span>
          </div>
          <div className="mt-2">
            <RewardRow label="Призовые турниры месяца" value="все · RTP 90%" accent />
            <RewardRow label={`Veteran · ${tierOf('veteran')?.min_months ?? 2}+ мес.`} value={`+${tierOf('veteran')?.season_bonus_pct ?? 10}%`} />
            <RewardRow label={`Elite · ${tierOf('elite')?.min_months ?? 4}+ мес.`} value={`+${tierOf('elite')?.season_bonus_pct ?? 20}% · Щит`} />
            <RewardRow label={`Major Legend · ${tierOf('legend')?.min_months ?? 7}+ мес.`} value={`+${tierOf('legend')?.season_bonus_pct ?? 30}% · VIP-пулы`} />
          </div>
          <p className="mt-2 text-[11px] leading-snug text-fog">
            <b className="text-gold">«Щит от 1 ошибки»</b> прощает одну ошибку в сетке (с ранга Elite, раз в сезон); закрытые VIP-пулы — для Major Legend.
          </p>
        </>
      }
    />
  );

  const cancelModal = (
      <Modal open={confirmCancel} onClose={() => setConfirmCancel(false)} title="Отменить Клубную подписку?">
      <p className="text-sm leading-relaxed text-fog">
        Текущая выслуга — <b className="text-white">{streak} {plural(streak, ['месяц', 'месяца', 'месяцев'])}</b> ({club?.tier ? TIER_META[club.tier].title : '—'}). После отмены
        счётчик сбросится до нуля, бонус к очкам и щиты пропадут. Доступ к пулам сохранится до конца оплаченного периода.
      </p>
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="ghost" onClick={() => setConfirmCancel(false)}>
          Оставить
        </Button>
        <Button variant="danger" loading={busy === 'cancel'} onClick={cancel}>
          Отменить и сбросить выслугу
        </Button>
      </div>
    </Modal>
  );

  if (phone) {
    const statusLine = !session
      ? 'Войдите, чтобы оформить пропуск и копить выслугу.'
      : club?.status === 'active'
        ? `Активен до ${dateShort(club.period_end)}${nextTier ? ` · до ${TIER_META[nextTier.tier].title} ${nextTier.min_months - streak} мес.` : ' · максимальный ранг'}`
        : club?.status === 'canceled'
          ? `Отменён — выслуга сброшена · доступ до ${dateShort(club.period_end)}`
          : 'Без пропуска призовые пулы, сезонный зачёт и вывод недоступны.';
    const benefits = [
      { icon: 'tournaments' as const, t: 'Все призовые пулы месяца · RTP 90%', warn: false },
      { icon: 'club' as const, t: `Продление в течение ${grace} дн. сохраняет выслугу, бонус и щит`, warn: false },
      { icon: 'payouts' as const, t: 'Отмена или пропуск продления — сброс выслуги до Contender', warn: true },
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
              <span className="ml-0.5 text-[10px] font-normal text-mute">мес.</span>
            </span>
            <TierBadge tier={club?.tier} />
          </div>
          <p className="mt-1 truncate text-[11px] text-mute">{statusLine}</p>
          <ol className="mt-2 grid grid-cols-4 gap-1" aria-label="Шкала выслуги">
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
                  <div className="num text-[10px] text-mute">{t.min_months}+ мес.</div>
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
              <Perk on>+{num(club.season_bonus_pct)}% к очкам</Perk>
              <Perk on={club.shields_total > 0}>Щит {club.shields_total > 0 ? `${club.shields_total - club.shields_used}/${club.shields_total}` : ''}</Perk>
              <Perk on={club.vip_access}>VIP-пулы</Perk>
            </li>
          )}
        </ul>
        <div className="shrink-0 rounded-md border border-gold/40 bg-[#121824] p-2.5">
          {mainPlan ? (
            <div className="flex items-center gap-3">
              <div className="leading-none">
                <div className="num text-[22px] font-bold text-white">{money(mainPlan.price_cents, mainPlan.currency)}</div>
                <div className="mt-0.5 text-[10px] uppercase tracking-[0.1em] text-mute">в месяц</div>
              </div>
              {session ? (
                <Button className="h-11 flex-1 !whitespace-normal px-2 text-center text-[13px] leading-tight" loading={busy === mainPlan.code} onClick={() => subscribe(mainPlan.code)}>
                  {club?.status === 'active' ? 'Продлить без потери выслуги' : 'Подключить пропуск'}
                </Button>
              ) : (
                <Link to="/login" className="flex h-11 flex-1 items-center justify-center rounded bg-gold font-display text-[13px] font-semibold uppercase text-ink">
                  Войти
                </Link>
              )}
            </div>
          ) : (
            <div className="text-[12px] text-mute">Тарифы не настроены.</div>
          )}
          {club?.status === 'active' && (
            <button className="mt-1.5 w-full text-center text-[11px] text-mute underline-offset-2 active:text-ruby" onClick={() => setConfirmCancel(true)}>
              Отменить подписку (выслуга сбросится)
            </button>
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
        {/* ---- пропуск: статус + шкала выслуги ---- */}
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
                <div className="font-display text-2xl text-white">Major Club Pass</div>
                <div className="mt-1 text-[11px] uppercase tracking-[0.12em] text-mute">Клубная подписка · непрерывная выслуга</div>
              </div>
            </div>
            <div className="ml-auto flex items-center gap-3">
              <div className="text-right leading-tight">
                <div className="num text-3xl font-bold text-white">{streak}</div>
                <div className="text-[10px] uppercase tracking-[0.1em] text-mute">{plural(streak, ['месяц', 'месяца', 'месяцев'])} подряд</div>
              </div>
              <TierBadge tier={club?.tier} size="md" />
            </div>
          </div>
          <p className="mt-2 text-sm text-mute">
            {!session && 'Войдите, чтобы оформить пропуск и копить выслугу.'}
            {session && club?.status === 'active' && (
              <>
                Активен до <b className="text-fog">{dateShort(club.period_end)}</b>
                {nextTier ? (
                  <>
                    {' · '}до <b style={{ color: TIER_META[nextTier.tier].color }}>{TIER_META[nextTier.tier].title}</b> осталось{' '}
                    <b className="num text-fog">{nextTier.min_months - streak} мес.</b>
                  </>
                ) : (
                  ' · максимальный ранг'
                )}
              </>
            )}
            {session && club?.status === 'canceled' && <>Отменён — выслуга сброшена. Доступ к пулам до <b className="text-fog">{dateShort(club.period_end)}</b>.</>}
            {session && (club?.status === 'none' || club?.status === 'expired') && 'Без пропуска сетку собрать можно, но призовые пулы, сезонный зачёт и вывод недоступны.'}
          </p>

          {/* шкала выслуги */}
          <ol className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Шкала выслуги">
            {TIER_ORDER.map((key, i) => {
              const t = cfg.find((x) => x.tier === key);
              if (!t) return null;
              const next = cfg[cfg.indexOf(t) + 1];
              const m = TIER_META[key];
              const isCurrent = i === currentIdx;
              const isNext = nextTier?.tier === key;
              const reached = streak >= t.min_months && currentIdx >= i;
              const range = next ? (next.min_months - 1 === t.min_months ? `${t.min_months} мес.` : `${t.min_months}–${next.min_months - 1} мес.`) : `${t.min_months}+ мес.`;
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
                    {isCurrent && <span className="ml-auto rounded-sm bg-gold px-1 text-[9px] font-bold uppercase text-ink">сейчас</span>}
                    {isNext && <span className="ml-auto text-[9px] font-bold uppercase tracking-[0.08em] text-gold">далее</span>}
                  </div>
                  <div className="num mt-1 text-[11px] text-mute">{range} подряд</div>
                  <div className="num mt-1 text-lg font-bold leading-none" style={{ color: t.season_bonus_pct ? '#10B981' : '#7d8899' }}>
                    {t.season_bonus_pct ? `+${num(t.season_bonus_pct)}%` : '×1.0'}
                  </div>
                  <ul className="mt-1.5 space-y-0.5 text-[11px] leading-snug text-fog">
                    {!t.season_bonus_pct && <li>Все турниры и пулы</li>}
                    {t.priority_payout && <li>Приоритетный вывод</li>}
                    {t.shields_per_season > 0 && <li>«Щит от {t.shields_per_season} ошибки» / сезон</li>}
                    {t.vip_access && <li>Закрытые VIP-пулы</li>}
                    {t.gold_frame && <li>Золотая рамка</li>}
                  </ul>
                </li>
              );
            })}
          </ol>
        </section>

        {/* ---- подключение ---- */}
        <Panel corners className="flex flex-col p-4">
          <div className="label text-gold">{club?.status === 'active' ? 'Продление пропуска' : 'Подключение'}</div>
          {mainPlan ? (
            <>
              <div className="num mt-1 text-5xl font-bold leading-none text-white">
                {money(mainPlan.price_cents, mainPlan.currency)}
                <span className="ml-1 font-sans text-sm font-normal text-mute">/ {mainPlan.period_months > 1 ? `${mainPlan.period_months} мес.` : 'мес.'}</span>
              </div>
              <div className="mt-1 text-xs text-mute">{mainPlan.title}</div>
              <Button className="mt-4 h-auto min-h-[52px] w-full !whitespace-normal py-2 text-center leading-tight" size="lg" loading={busy === mainPlan.code} onClick={() => subscribe(mainPlan.code)}>
                {club?.status === 'active' ? 'Продлить без потери выслуги' : 'Подключить Major Club Pass'}
              </Button>
            </>
          ) : (
            <div className="mt-2 text-sm text-mute">Тарифы не настроены.</div>
          )}
          {club?.club_active && (
            <div className="mt-3 flex flex-wrap gap-1.5 text-[11px]">
              <Perk on>+{num(club.season_bonus_pct)}% к очкам</Perk>
              <Perk on={club.shields_total > 0}>Щит {club.shields_total > 0 ? `${club.shields_total - club.shields_used}/${club.shields_total}` : ''}</Perk>
              <Perk on={club.vip_access}>VIP-пулы</Perk>
            </div>
          )}
          <div className="mt-auto flex items-center justify-between pt-4 text-xs">
            {!session ? (
              <Link to="/login" className="text-gold">
                Войти
              </Link>
            ) : (
              <span className="text-mute">Оплата через провайдера</span>
            )}
            {club?.status === 'active' && (
              <button className="text-mute underline-offset-2 hover:text-ruby hover:underline" onClick={() => setConfirmCancel(true)}>
                Отменить
              </button>
            )}
          </div>
        </Panel>
      </div>

      {/* ---- преимущества ---- */}
      <div className="grid gap-3 md:grid-cols-3">
        {[
          {
            tone: 'border-emerald/40',
            title: 'Все призовые пулы · RTP 90%',
            text: 'Каждый турнир с вашим прогнозом получает вклад VIP-участника; 90% банка возвращается игрокам через Grand и Master Pool.',
            icon: 'tournaments' as const,
          },
          {
            tone: 'border-gold/40',
            title: 'Прогресс защищён при продлении',
            text: `Продлите в течение ${grace} дн. после окончания периода — выслуга, бонус к очкам и щит сохранятся.`,
            icon: 'club' as const,
          },
          {
            tone: 'border-ruby/50',
            title: 'Отмена = сброс выслуги',
            text: 'При отмене или пропуске продления счётчик месяцев обнуляется — ранг придётся набирать с Contender.',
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
        <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(240px,1fr))]">
          {activePlans.slice(1).map((p) => (
            <Panel key={p.id} className="flex items-center gap-3 p-3">
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-semibold text-white">{p.title}</div>
                <div className="num text-lg font-bold text-gold">{money(p.price_cents, p.currency)}</div>
              </div>
              <Button size="sm" variant="outline" loading={busy === p.code} onClick={() => subscribe(p.code)}>
                Выбрать
              </Button>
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
