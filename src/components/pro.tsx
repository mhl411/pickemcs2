import clsx from 'clsx';
import type { ReactNode } from 'react';
import { useSubscription } from '../hooks/useSubscription';
import { PLAN_LABEL } from '../lib/plans';
import type { PlanLevel } from '../lib/types';
import { t as tt } from '../i18n';

/** Бейдж PRO: тонкая изумрудная обводка, без свечения */
export function ProBadge({ className }: { className?: string }) {
  return (
    <span
      className={clsx('inline-flex shrink-0 items-center rounded-[3px] border border-[#10B981]/70 px-1 py-px font-display text-[9px] font-semibold leading-none tracking-[0.12em] text-[#10B981]', className)}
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

/** Мягкий тизер Pro: замок, что даёт Pro, кнопка перехода на тариф. Без попапов. */
export function ProLock({ title, text, children, compact }: { title: string; text?: string; children?: ReactNode; compact?: boolean }) {
  const { activatePlan, plan } = useSubscription();
  return (
    <div className={clsx('rounded-md border border-[#10B981]/30 bg-[#0f1a18]', compact ? 'p-2.5' : 'p-3.5')}>
      <div className="flex items-start gap-2.5">
        <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-sm border border-[#10B981]/40 text-[#10B981]">
          <LockIcon />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-display text-[14px] font-semibold uppercase tracking-[0.03em] text-white">{title}</span>
            <ProBadge />
          </div>
          {text && <p className="mt-1 text-[12px] leading-snug text-[#9CA3AF]">{text}</p>}
        </div>
      </div>
      {children && <div className="mt-2.5">{children}</div>}
      <button
        type="button"
        onClick={() => activatePlan('pro')}
        className="mt-2.5 inline-flex h-9 items-center rounded-sm border border-[#10B981]/60 px-3 text-[12px] font-semibold text-[#10B981] transition-colors hover:bg-[#10B981]/10"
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
          className={clsx('rounded-sm border px-2 py-0.5 font-semibold', plan === l ? 'border-[#10B981] text-[#10B981]' : 'border-line text-fog')}
          aria-pressed={plan === l}
        >
          {PLAN_LABEL[l]()}
        </button>
      ))}
    </div>
  );
}
