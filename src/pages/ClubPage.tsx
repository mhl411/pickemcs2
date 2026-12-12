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

  return (
    <div className="space-y-6">
      <SectionTitle kicker="Club Membership" title="Клубная подписка" />

      {/* ---- Статус и шкала выслуги ---- */}
      <Panel corners className={clsx('overflow-hidden p-5 sm:p-7', club?.gold_frame && 'border-gold/70 shadow-[0_0_60px_-20px_rgb(245_158_11/0.6)]')}>
        <div className="flex flex-wrap items-center gap-6">
          <div className="relative grid h-28 w-28 shrink-0 place-items-center">
            <svg viewBox="0 0 100 100" className="absolute inset-0 -rotate-90" aria-hidden>
              <circle cx="50" cy="50" r="44" fill="none" stroke="#232C3D" strokeWidth="8" />
              <motion.circle
                cx="50"
                cy="50"
                r="44"
                fill="none"
                stroke={club?.tier ? TIER_META[club.tier].color : '#2A3446'}
                strokeWidth="8"
                strokeLinecap="round"
                strokeDasharray={276.5}
                initial={{ strokeDashoffset: 276.5 }}
                animate={{ strokeDashoffset: 276.5 * (1 - Math.min(streak, maxMonths) / maxMonths) }}
                transition={{ duration: 1.2, ease: 'easeOut' }}
              />
            </svg>
            <div className="text-center">
              <div className="font-display text-4xl tabular-nums leading-none text-white">{streak}</div>
              <div className="label mt-1">{plural(streak, ['месяц', 'месяца', 'месяцев'])}</div>
            </div>
          </div>
          <div className="min-w-0 flex-1">
            <div className="label">Непрерывная выслуга</div>
            <div className="mt-1 flex flex-wrap items-center gap-3">
              <span className="font-display text-2xl text-white sm:text-3xl">{club?.tier ? TIER_META[club.tier].title : 'Нет подписки'}</span>
              <TierBadge tier={club?.tier} size="md" />
            </div>
            <p className="mt-2 max-w-xl text-sm text-mute">
              {!session && 'Войдите, чтобы оформить подписку и копить выслугу.'}
              {session && club?.status === 'active' && <>Подписка активна до <b className="text-fog">{dateShort(club.period_end)}</b>. Продление без перерыва сохраняет ранг.</>}
              {session && club?.status === 'canceled' && <>Подписка отменена — выслуга сброшена. Доступ к пулам действует до <b className="text-fog">{dateShort(club.period_end)}</b>.</>}
              {session && (club?.status === 'none' || club?.status === 'expired') && 'Оформите подписку, чтобы участвовать в призовых пулах и сезонном зачёте.'}
            </p>
            {club?.club_active && (
              <div className="mt-3 flex flex-wrap gap-2 text-xs">
                <Perk on>+{num(club.season_bonus_pct)}% к сезонным очкам</Perk>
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

        {/* шкала */}
        <div className="mt-8">
          <div className="relative h-3 rounded-full bg-ink">
            <motion.div
              className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-slate-400 via-sky to-gold"
              initial={{ width: 0 }}
              animate={{ width: `${(Math.min(streak, maxMonths) / maxMonths) * 100}%` }}
              transition={{ duration: 1.2, ease: 'easeOut' }}
            />
            {cfg.map((t) => (
              <div key={t.tier} className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2" style={{ left: `${((t.min_months - 0.5) / maxMonths) * 100}%` }}>
                <div
                  className={clsx('grid h-7 w-7 place-items-center rounded-full border-2 bg-ink', streak >= t.min_months ? '' : 'opacity-50')}
                  style={{ borderColor: TIER_META[t.tier].color }}
                >
                  <TierIcon tier={t.tier} className="h-4 w-4" />
                </div>
              </div>
            ))}
          </div>
          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {TIER_ORDER.map((key) => {
              const t = cfg.find((x) => x.tier === key);
              return t ? <TierCard key={key} t={t} next={cfg[cfg.indexOf(t) + 1]} active={club?.tier === key} reached={streak >= t.min_months} /> : null;
            })}
          </div>
        </div>
      </Panel>

      {/* ---- Тарифы ---- */}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(260px,1fr))]">
          {(plans.data ?? [])
            .filter((p) => p.is_active)
            .map((p) => (
              <Panel key={p.id} className="flex flex-col p-5">
                <div className="label text-gold/80">Тариф</div>
                <div className="mt-1 font-display text-xl text-white">{p.title}</div>
                <div className="mt-3 font-display text-4xl text-gold">
                  {money(p.price_cents, p.currency)}
                  <span className="ml-1 font-sans text-sm text-mute">/ {p.period_months > 1 ? `${p.period_months} мес.` : 'мес.'}</span>
                </div>
                <ul className="mt-4 flex-1 space-y-1.5 text-sm text-fog">
                  <li>✓ Участие во всех призовых пулах турниров</li>
                  <li>✓ Зачёт очков в сезонный рейтинг</li>
                  <li>✓ Вывод призов</li>
                  <li>✓ +{p.period_months} {plural(p.period_months, ['месяц', 'месяца', 'месяцев'])} выслуги</li>
                </ul>
                <Button className="mt-5 w-full" loading={busy === p.code} onClick={() => subscribe(p.code)}>
                  {club?.status === 'active' ? 'Продлить' : 'Оформить'}
                </Button>
              </Panel>
            ))}
        </div>
        <Panel className="p-5">
          <div className="label mb-2 text-gold/80">Экономика клуба</div>
          <p className="text-sm leading-relaxed text-fog">
            <b className="text-white">{num(settings.data?.pool_contribution_pct ?? 0)}%</b> каждой оплаты уходит в призовой банк ближайшего турнира. Чем больше
            активных участников — тем крупнее пулы.
          </p>
          <p className="mt-3 text-sm leading-relaxed text-mute">
            Продление в течение {settings.data?.renewal_grace_days ?? 3} дн. после окончания периода сохраняет выслугу. Отмена подписки обнуляет счётчик —
            ранг придётся набирать заново.
          </p>
          {club?.status === 'active' && (
            <Button variant="danger" size="sm" className="mt-5" onClick={() => setConfirmCancel(true)}>
              Отменить подписку
            </Button>
          )}
          {!session && (
            <Link to="/login" className="mt-5 inline-block">
              <Button size="sm">Войти</Button>
            </Link>
          )}
        </Panel>
      </div>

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
      className={clsx('rounded-xl border bg-ink/60 p-3 transition', active ? 'shadow-[0_0_30px_-12px]' : '', !reached && 'opacity-70')}
      style={{ borderColor: active ? m.color : undefined, color: m.color }}
    >
      <div className="flex items-center gap-2">
        <TierIcon tier={t.tier} className="h-5 w-5" />
        <span className="font-display text-sm">{t.title}</span>
      </div>
      <div className="label mt-1">{range} подряд</div>
      <ul className="mt-2 space-y-1 text-xs text-fog">
        <li>{t.season_bonus_pct > 0 ? `+${num(t.season_bonus_pct)}% к сезонным очкам` : 'Все пулы и Pick’Em'}</li>
        {t.priority_payout && <li>Приоритетный вывод</li>}
        {t.shields_per_season > 0 && <li>{t.shields_per_season} «Щит от ошибки» на сезон</li>}
        {t.vip_access && <li>Закрытые VIP-турниры</li>}
        {t.gold_frame && <li>Золотая рамка профиля</li>}
      </ul>
    </div>
  );
}
