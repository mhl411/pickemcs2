import clsx from 'clsx';
import type { ReactNode } from 'react';
import { useApp } from '../lib/app-context';
import { useSubscription } from '../hooks/useSubscription';
import { PLAN_LABEL } from '../lib/plans';
import type { PlanLevel } from '../lib/types';
import { t as tt } from '../i18n';
import { Loader, LoadError } from './ui';

/** Бейдж PRO: тонкая изумрудная обводка, без свечения */
export function ProBadge({ className }: { className?: string }) {
  return (
    <span
      className={clsx('inline-flex shrink-0 items-center rounded-[3px] border border-emerald/70 px-1 py-px font-display text-[11px] font-semibold leading-none tracking-[0.12em] text-emerald', className)}
      title={tt('Тариф Pro')}
    >
      PRO
    </span>
  );
}

export function LockIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className ?? 'h-4 w-4'} fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <rect x="5" y="11" width="14" height="9" rx="1.5" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </svg>
  );
}

/**
 * Игрок вошёл, а его тариф ещё не пришёл или не загрузился: предлагать подписку и писать «не подключена» рано.
 * null — тариф известен (или это гость), иначе — что показать вместо блока
 */
export function usePlanPending(): ReactNode {
  const { session, club, sub, clubError, refreshClub } = useApp();
  if (!session || sub) return null;
  return club || clubError ? <LoadError error={clubError} retry={refreshClub} title={tt('Подписка не загрузилась')} /> : <Loader />;
}

/** Мягкий тизер Pro: замок, что даёт Pro, кнопка перехода на тариф. Без попапов. */
export function ProLock({ title, text, children, compact }: { title: string; text?: string; children?: ReactNode; compact?: boolean }) {
  const { activatePlan, plan } = useSubscription();
  return (
    <div className={clsx('rounded-md border border-emerald/30 bg-[#0f1a18]', compact ? 'p-2.5' : 'p-3.5')}>
      <div className="flex items-start gap-2.5">
        <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-sm border border-emerald/40 text-emerald">
          <LockIcon />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-display text-[14px] font-semibold uppercase tracking-[0.03em] text-white">{title}</span>
            <ProBadge />
          </div>
          {text && <p className="mt-1 text-[12px] leading-snug text-fog">{text}</p>}
        </div>
      </div>
      {children && <div className="mt-2.5">{children}</div>}
      <button
        type="button"
        onClick={() => activatePlan('pro')}
        className="mt-2.5 inline-flex h-9 items-center rounded-sm border border-emerald/60 px-3 text-[12px] font-semibold text-emerald transition-colors hover:bg-emerald/10"
      >
        {plan === 'free' ? tt('Выбрать тариф Pro') : tt('Открыть в Pro')}
      </button>
    </div>
  );
}

/** Только демо: переключатель тарифа для проверки сценариев Free / Base / Pro */
export function DevPlanSwitch() {
  const { devSetPlan, plan } = useSubscription();
  if (!devSetPlan) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-dashed border-line px-2.5 py-2 text-[12px] text-mute">
      <span>{tt('Демо: тариф')}</span>
      {(['free', 'base', 'pro'] as PlanLevel[]).map((l) => (
        <button
          key={l}
          type="button"
          onClick={() => devSetPlan(l)}
          className={clsx('rounded-sm border px-2 py-0.5 font-semibold', plan === l ? 'border-emerald text-emerald' : 'border-line text-fog')}
          aria-pressed={plan === l}
        >
          {PLAN_LABEL[l]()}
        </button>
      ))}
    </div>
  );
}

/** Иконки механик Pro (тонкая линия, как иконки разделов) */
export function ProFeatureIcon({ name, className }: { name: import('../lib/plans').ProFeatureKey; className?: string }) {
  const p = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'square' as const, strokeLinejoin: 'miter' as const };
  return (
    <svg viewBox="0 0 24 24" className={className ?? 'h-5 w-5'} aria-hidden>
      {name === 'insurance' && (
        <>
          <path {...p} d="M12 3 19 6v5.5c0 4.3-2.9 7.9-7 9.5-4.1-1.6-7-5.2-7-9.5V6Z" />
          <path {...p} d="m8.8 12.2 2.3 2.3 4.2-4.6" />
        </>
      )}
      {name === 'analytics' && (
        <>
          <path {...p} d="M4 20V4M4 20h16" />
          <path {...p} d="m7.5 15 3.5-4 3 2.5 5-6.5" />
          <path {...p} d="M16.5 7h2.5v2.5" strokeWidth={1.4} />
        </>
      )}
      {name === 'leagues' && (
        <>
          <circle {...p} cx="9" cy="9" r="3" />
          <path {...p} d="M3.5 19c.8-3 3-4.5 5.5-4.5s4.7 1.5 5.5 4.5" />
          <circle {...p} cx="16.5" cy="8" r="2.3" strokeWidth={1.4} />
          <path {...p} d="M16 13.2c2.3 0 4 1.3 4.6 3.8" strokeWidth={1.4} />
        </>
      )}
      {name === 'leaderboard' && (
        <>
          <path {...p} d="m5 8 3.5 3L12 5l3.5 6L19 8l-1.5 9h-11Z" />
          <path {...p} d="M6.5 20h11" />
        </>
      )}
      {name === 'support' && (
        <>
          <path {...p} d="M5 14v-2a7 7 0 0 1 14 0v2" />
          <path {...p} d="M5 13h2.5v5H5zM16.5 13H19v5h-2.5z" />
          <path {...p} d="M19 18c0 1.5-1.5 2.5-4 2.5h-2" strokeWidth={1.4} />
        </>
      )}
    </svg>
  );
}

/** Эмблема Pro: огранённый щит с шевроном */
export function ProCrest({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={className ?? 'h-12 w-12'} aria-hidden>
      <defs>
        <linearGradient id="pro-crest" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#34D399" />
          <stop offset="1" stopColor="#047857" />
        </linearGradient>
      </defs>
      <path d="M24 3 41 9v12.5c0 10-7 18.6-17 23.5C14 40.1 7 31.5 7 21.5V9Z" fill="#0B1512" stroke="url(#pro-crest)" strokeWidth="1.6" />
      <path d="M24 8.5 36 13v8.7c0 7.6-5 14.2-12 17.9-7-3.7-12-10.3-12-17.9V13Z" fill="none" stroke="#10B981" strokeOpacity="0.35" strokeWidth="1" />
      <path d="m15.5 21.5 8.5 6 8.5-6M15.5 15.5l8.5 6 8.5-6" fill="none" stroke="url(#pro-crest)" strokeWidth="2.4" strokeLinecap="square" />
    </svg>
  );
}
