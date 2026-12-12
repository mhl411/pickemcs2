import clsx from 'clsx';
import { motion } from 'framer-motion';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { useApp } from '../lib/app-context';
import { useAsync } from '../hooks/useAsync';
import { Button, Loader, Modal, Panel, SectionTitle } from '../components/ui';
import { TierBadge, TierIcon } from '../components/club';
import { TIER_META, TIER_ORDER } from '../lib/constants';
import { dateShort, money, num, plural } from '../lib/format';
import type { TierConfig } from '../lib/types';

export function ClubPage() {
  const { session, club, refreshClub, toast, fail } = useApp();
  const plans = useAsync(() => api.listPlans(), []);
  const tiers = useAsync(() => api.listTiers(), []);
  const settings = useAsync(() => api.getClubSettings(), []);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);

  if (tiers.loading && !tiers.data) return <Loader />;
  const cfg = tiers.data ?? [];
  const streak = club?.streak_months ?? 0;
  const maxMonths = Math.max(8, (cfg.at(-1)?.min_months ?? 7) + 1);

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

  return (
    <div className="space-y-3">
      <SectionTitle kicker="Club membership · Tenure" title="Клубная подписка" />

      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_360px]">
        {/* ---- Статус выслуги + лестница рангов ---- */}
        <Panel corners className={clsx('p-4', club?.gold_frame && 'border-gold/70')}>
          <div className="flex flex-wrap items-center gap-4">
            <div className="relative grid h-20 w-20 shrink-0 place-items-center">
              <svg viewBox="0 0 100 100" className="absolute inset-0 -rotate-90" aria-hidden>
                <circle cx="50" cy="50" r="44" fill="none" stroke="#232D3D" strokeWidth="7" />
                <motion.circle
                  cx="50"
                  cy="50"
                  r="44"
                  fill="none"
                  stroke={club?.tier ? TIER_META[club.tier].color : '#2E3A4E'}
                  strokeWidth="7"
                  strokeDasharray={276.5}
                  initial={{ strokeDashoffset: 276.5 }}
                  animate={{ strokeDashoffset: 276.5 * (1 - Math.min(streak, maxMonths) / maxMonths) }}
                  transition={{ duration: 1, ease: 'easeOut' }}
                />
              </svg>
              <div className="text-center">
                <div className="num text-3xl font-bold leading-none text-white">{streak}</div>
                <div className="mt-0.5 text-[10px] uppercase tracking-[0.08em] text-mute">{plural(streak, ['месяц', 'месяца', 'месяцев'])}</div>
              </div>
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-display text-2xl leading-none text-white">{club?.tier ? TIER_META[club.tier].title : 'Нет подписки'}</span>
                <TierBadge tier={club?.tier} />
                {club?.club_active && (
                  <span className="num rounded-sm border border-emerald/40 bg-emerald/10 px-2 py-0.5 text-sm font-bold text-emerald">
                    ×{num(1 + (club.season_bonus_pct ?? 0) / 100, 2)}
                  </span>
                )}
              </div>
              <p className="mt-1 text-sm text-mute">
                {!session && 'Войдите, чтобы оформить подписку и копить выслугу.'}
                {session && club?.status === 'active' && (
                  <>
                    Активна до <b className="text-fog">{dateShort(club.period_end)}</b>
                    {nextTier && (
                      <>
                        {' · '}до {nextTier.title}: <b className="text-fog">{nextTier.min_months - streak} мес.</b>
                      </>
                    )}
                  </>
                )}
                {session && club?.status === 'canceled' && <>Отменена — выслуга сброшена. Доступ до <b className="text-fog">{dateShort(club.period_end)}</b>.</>}
                {session && (club?.status === 'none' || club?.status === 'expired') && 'Без подписки: сетку собрать можно, но пул, сезонный зачёт и вывод недоступны.'}
              </p>
              {club?.club_active && (
                <div className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
                  <Perk on={club.priority_payout}>Приоритетный вывод</Perk>
                  <Perk on={club.shields_total > 0}>
                    Щит от ошибки {club.shields_total > 0 && `${club.shields_total - club.shields_used}/${club.shields_total}`}
                  </Perk>
                  <Perk on={club.vip_access}>VIP-турниры</Perk>
                  <Perk on={club.gold_frame}>Золотая рамка</Perk>
                </div>
              )}
            </div>
          </div>

          <div className="relative mt-4 h-1 rounded-sm bg-ink">
            <motion.div
              className="absolute inset-y-0 left-0 rounded-sm bg-gold"
              initial={{ width: 0 }}
              animate={{ width: `${(Math.min(streak, maxMonths) / maxMonths) * 100}%` }}
              transition={{ duration: 1, ease: 'easeOut' }}
            />
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-4">
            {TIER_ORDER.map((key) => {
              const t = cfg.find((x) => x.tier === key);
              return t ? <TierCard key={key} t={t} next={cfg[cfg.indexOf(t) + 1]} active={club?.tier === key} reached={streak >= t.min_months} /> : null;
            })}
          </div>
        </Panel>

        {/* ---- Подключение / продление ---- */}
        <Panel className="flex flex-col p-4">
          <div className="label text-gold">{club?.status === 'active' ? 'Продление' : 'Подключение'}</div>
          {mainPlan ? (
            <>
              <div className="mt-1 font-display text-lg leading-tight text-white">{mainPlan.title}</div>
              <div className="num mt-2 text-4xl font-bold text-gold">
                {money(mainPlan.price_cents, mainPlan.currency)}
                <span className="ml-1 font-sans text-sm font-normal text-mute">/ {mainPlan.period_months > 1 ? `${mainPlan.period_months} мес.` : 'мес.'}</span>
              </div>
              <ul className="mt-3 hidden space-y-1 text-sm text-fog sm:block">
                <li>✓ Призовые пулы всех турниров</li>
                <li>✓ Зачёт в сезонный рейтинг и вывод призов</li>
                <li>✓ +{mainPlan.period_months} мес. непрерывной выслуги</li>
              </ul>
              <Button className="mt-4 w-full" loading={busy === mainPlan.code} onClick={() => subscribe(mainPlan.code)}>
                {club?.status === 'active' ? 'Продлить подписку' : 'Подключить подписку'}
              </Button>
            </>
          ) : (
            <div className="mt-2 text-sm text-mute">Тарифы не настроены.</div>
          )}
          <p className="mt-3 text-[11px] leading-relaxed text-mute">
            Каждый турнир с вашим прогнозом получает вклад VIP-участника в банк; 90% банка возвращается игрокам (RTP). Продление в течение{' '}
            {settings.data?.renewal_grace_days ?? 3} дн. сохраняет выслугу, отмена — обнуляет.
          </p>
          <div className="mt-auto flex items-center justify-between pt-3">
            {!session ? (
              <Link to="/login" className="text-sm text-gold">
                Войти
              </Link>
            ) : (
              <span />
            )}
            {club?.status === 'active' && (
              <button className="text-xs text-mute underline-offset-2 hover:text-ruby hover:underline" onClick={() => setConfirmCancel(true)}>
                Отменить подписку
              </button>
            )}
          </div>
        </Panel>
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
    </div>
  );
}

function Perk({ on, children }: { on: boolean; children: ReactNode }) {
  return (
    <span className={clsx('rounded-md border px-2 py-1', on ? 'border-emerald/40 bg-emerald/10 text-emerald' : 'border-line text-mute line-through')}>{children}</span>
  );
}

function TierCard({ t, next, active, reached }: { t: TierConfig; next?: TierConfig; active: boolean; reached: boolean }) {
  const m = TIER_META[t.tier];
  const range = next ? (next.min_months - 1 === t.min_months ? `${t.min_months}-й месяц` : `${t.min_months}–${next.min_months - 1} мес.`) : `${t.min_months}+ мес.`;
  return (
    <div
      className={clsx('rounded border bg-ink/60 p-2.5 transition', active ? 'bg-white/[0.04]' : 'border-line', !reached && 'opacity-60')}
      style={{ borderColor: active ? m.color : undefined, color: m.color }}
    >
      <div className="flex items-center gap-2">
        <TierIcon tier={t.tier} className="h-5 w-5" />
        <span className="font-display text-sm">{t.title}</span>
      </div>
      <div className="label mt-1">{range} подряд</div>
      <ul className="mt-1.5 hidden space-y-0.5 text-[11px] leading-snug text-fog sm:block">
        <li>{t.season_bonus_pct > 0 ? `+${num(t.season_bonus_pct)}% к сезонным очкам` : 'Все пулы и Pick’Em'}</li>
        {t.priority_payout && <li>Приоритетный вывод</li>}
        {t.shields_per_season > 0 && <li>{t.shields_per_season} «Щит от ошибки» на сезон</li>}
        {t.vip_access && <li>Закрытые VIP-турниры</li>}
        {t.gold_frame && <li>Золотая рамка профиля</li>}
      </ul>
    </div>
  );
}
