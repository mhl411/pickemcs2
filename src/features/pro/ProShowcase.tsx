import clsx from 'clsx';
import { money } from '../../lib/format';
import { periodShort, renewalNote } from '../../lib/billing';
import { proFeatureCards } from '../../lib/plans';
import { ProBadge, ProCrest, ProFeatureIcon } from '../../components/pro';
import type { Plan } from '../../lib/types';
import { t as tt } from '../../i18n';

const EMERALD = '#10B981';

/** Фон витрины: изумрудный отсвет + тонкая сетка, без размытия */
const heroBg = {
  backgroundImage: [
    'radial-gradient(120% 90% at 0% 0%, rgb(16 185 129 / 0.20), transparent 55%)',
    'linear-gradient(rgb(255 255 255 / 0.025) 1px, transparent 1px)',
    'linear-gradient(90deg, rgb(255 255 255 / 0.025) 1px, transparent 1px)',
  ].join(','),
  backgroundSize: '100% 100%, 22px 22px, 22px 22px',
  backgroundColor: '#0d1412',
};

function Corners() {
  const c = 'pointer-events-none absolute h-3 w-3 border-[#10B981]/70';
  return (
    <>
      <span className={clsx(c, 'start-0 top-0 border-s border-t')} />
      <span className={clsx(c, 'end-0 top-0 border-e border-t')} />
      <span className={clsx(c, 'bottom-0 start-0 border-b border-s')} />
      <span className={clsx(c, 'bottom-0 end-0 border-b border-e')} />
    </>
  );
}

/**
 * Витрина тарифа Pro на вкладке «Клубная подписка»: эмблема, цена, 5 механик с деталями и сравнением Base → Pro.
 * current — у игрока уже Pro. compact — телефон.
 */
export function ProShowcase({ plan, current, onSelect, compact }: { plan: Plan; current: boolean; onSelect: () => void; compact?: boolean }) {
  const features = proFeatureCards();
  const price = money(plan.price_cents, plan.currency);

  const cta = current ? (
    <div className="flex h-11 items-center justify-center gap-2 rounded border border-[#10B981]/60 font-display text-[13px] font-semibold uppercase tracking-[0.06em] text-[#10B981]">
      <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden>
        <path d="m5 12.5 4.5 4.5L19 7.5" />
      </svg>
      {tt('Ваш тариф')}
    </div>
  ) : (
    <button
      type="button"
      onClick={onSelect}
      className="group relative flex h-11 w-full items-center justify-center gap-2 overflow-hidden rounded bg-[#10B981] font-display text-[14px] font-semibold uppercase tracking-[0.06em] text-[#04130d] transition-colors hover:bg-[#34D399]"
    >
      <span className="absolute inset-y-0 -start-1/3 w-1/3 skew-x-[-20deg] bg-white/25 transition-transform duration-700 group-hover:translate-x-[420%]" aria-hidden />
      {tt('Перейти на Pro')}
      <svg viewBox="0 0 24 24" className="h-4 w-4 rtl:rotate-180" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden>
        <path d="M5 12h13M13 6l6 6-6 6" />
      </svg>
    </button>
  );

  if (compact) {
    return (
      <section className="relative overflow-hidden rounded-md border border-[#10B981]/40 p-3" style={heroBg} aria-label={tt('Тариф Pro')}>
        <Corners />
        <div className="flex items-center gap-2.5">
          <ProCrest className="h-10 w-10 shrink-0" />
          <div className="min-w-0 flex-1 leading-tight">
            <div className="text-[9px] font-bold uppercase tracking-[0.22em] text-[#10B981]">{tt('Тариф Pro')}</div>
            <div className="truncate font-display text-[16px] font-semibold uppercase tracking-[0.03em] text-white">{tt('Играйте на результат')}</div>
          </div>
          <div className="shrink-0 text-end leading-none">
            <div className="num text-[22px] font-bold text-white">{price}</div>
            <div className="mt-0.5 text-[10px] uppercase tracking-[0.1em] text-[#9CA3AF]">/ {periodShort(plan)}</div>
          </div>
        </div>
        <ul className="mt-2.5 divide-y divide-white/[0.06] rounded border border-white/[0.07] bg-black/20">
          {features.map((f) => (
            <li key={f.key} className="flex items-center gap-2.5 px-2.5 py-1.5">
              <ProFeatureIcon name={f.key} className="h-4 w-4 shrink-0 text-[#10B981]" />
              <span className="min-w-0 flex-1 truncate text-[12px] text-fog">{f.title}</span>
              <span className="num shrink-0 text-[12px] font-bold text-white">{f.pro}</span>
            </li>
          ))}
        </ul>
        <div className="mt-2.5">{cta}</div>
        {!current && <p className="renew-note mt-1.5">{renewalNote(plan)}</p>}
      </section>
    );
  }

  return (
    <section className="relative grid overflow-hidden rounded-md border border-[#10B981]/35 lg:grid-cols-[300px_minmax(0,1fr)]" style={heroBg} aria-label={tt('Тариф Pro')}>
      <Corners />
      {/* ---- эмблема, цена, кнопка ---- */}
      <div className="flex flex-col gap-2.5 border-b border-white/[0.06] p-3.5 lg:border-b-0 lg:border-e">
        <div className="flex items-center gap-2.5">
          <ProCrest className="h-11 w-11 shrink-0" />
          <div className="min-w-0 leading-tight">
            <div className="text-[10px] font-bold uppercase tracking-[0.24em] text-[#10B981]">{tt('Тариф Pro')}</div>
            <div className="truncate font-display text-[18px] font-semibold uppercase tracking-[0.03em] text-white">{tt('Играйте на результат')}</div>
          </div>
        </div>
        <div>
          <div className="flex items-baseline gap-1.5">
            <span className="num text-[38px] font-bold leading-none text-white">{price}</span>
            <span className="text-[13px] text-[#9CA3AF]">/ {periodShort(plan)}</span>
          </div>
          <p className="mt-1 text-[12px] leading-snug text-[#9CA3AF]">{tt('Всё, что даёт Клубная подписка, плюс пять инструментов Pro.')}</p>
        </div>
        <div className="mt-auto">
          {cta}
          {!current && <p className="renew-note mt-1.5">{renewalNote(plan)}</p>}
        </div>
      </div>

      {/* ---- пять механик: что даёт Base и что даёт Pro ---- */}
      <ul className="grid grid-cols-2 gap-px bg-white/[0.05] sm:grid-cols-3 xl:grid-cols-5">
        {features.map((f) => (
          <li key={f.key} className="flex min-w-0 flex-col gap-1.5 bg-[#0d1412]/95 px-3 py-3">
            <div className="flex items-center gap-2">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-sm border border-[#10B981]/35 bg-[#10B981]/[0.08] text-[#10B981]">
                <ProFeatureIcon name={f.key} className="h-[18px] w-[18px]" />
              </span>
              <span className="min-w-0 font-display text-[13px] font-semibold uppercase leading-[1.1] tracking-[0.03em] text-white">{f.title}</span>
            </div>
            <p className="line-clamp-4 text-[12px] leading-snug text-[#9CA3AF]">{f.detail}</p>
            <dl className="mt-auto space-y-0.5 border-t border-white/[0.06] pt-1.5 text-[11px]">
              <div className="flex items-baseline justify-between gap-2">
                <dt className="text-[9px] font-bold uppercase tracking-[0.12em] text-mute">Base</dt>
                <dd className="num truncate text-fog">{f.base}</dd>
              </div>
              <div className="flex items-baseline justify-between gap-2 rounded-sm bg-[#10B981]/[0.1] px-1.5 py-0.5 -mx-1.5">
                <dt className="text-[9px] font-bold uppercase tracking-[0.12em]" style={{ color: EMERALD }}>Pro</dt>
                <dd className="num truncate font-bold text-white">{f.pro}</dd>
              </div>
            </dl>
          </li>
        ))}
      </ul>
    </section>
  );
}

export { ProBadge };
