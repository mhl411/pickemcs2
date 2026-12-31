import clsx from 'clsx';
import { money } from '../../lib/format';
import { periodShort, renewalNote } from '../../lib/billing';
import { proFeatureCards } from '../../lib/plans';
import { ProBadge, ProCrest } from '../../components/pro';
import { Glyph } from '../../components/icons';
import { Button } from '../../components/ui';
import type { PaymentMethod, Plan } from '../../lib/types';
import { t as tt } from '../../i18n';
import { usePlanLimits } from './usePlanLimits';

/** Сравнение Base и Pro на вкладке «Клубная подписка». current — у игрока уже Pro, payable — оплатить сейчас можно */
export function ProShowcase({ plan, base, current, payable = true, methods, onSelect }: { plan: Plan; base?: Plan; current: boolean; payable?: boolean; methods?: Pick<PaymentMethod, 'recurring'>[]; onSelect: () => void }) {
  const limits = usePlanLimits();
  const col = 'w-[72px] px-2 text-center sm:w-[132px] sm:px-4';
  return (
    <section aria-label={tt('Тариф Pro')}>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-4">
        <ProCrest className="h-12 w-12 shrink-0" />
        <div className="min-w-0 flex-1 basis-60">
          <h2 className="font-display text-[22px] leading-tight text-white lg:text-[28px]">{tt('Тариф Pro')}</h2>
          <p className="mt-1 text-[14px] leading-snug text-fog">{tt('Всё, что даёт Клубная подписка, плюс пять инструментов Pro.')}</p>
        </div>
        <div className="flex w-full items-center gap-4 sm:w-auto">
          <div className="leading-none sm:text-right">
            <div className="num text-[26px] font-bold text-white">{money(plan.price_cents, plan.currency)}</div>
            <div className="mt-1 text-[12px] text-mute">/ {periodShort(plan)}</div>
          </div>
          {current ? (
            <span className="flex h-12 flex-1 items-center justify-center gap-2 text-[14px] font-semibold text-emerald sm:flex-none">
              <Glyph name="check" />
              {tt('Ваш тариф')}
            </span>
          ) : payable && (
            <Button variant="emerald" onClick={onSelect} className="h-12 flex-1 sm:flex-none">{tt('Перейти на Pro')}</Button>
          )}
        </div>
      </div>

      <table className="mt-5 w-full text-[14px]">
        <thead>
          <tr className="border-b border-line-2 text-[13px] text-mute">
            <th className="py-2.5 text-left font-normal">{tt('Что входит')}</th>
            <th className={clsx(col, 'py-2.5 font-semibold')}>Base{base && <span className="num hidden font-normal sm:block">{money(base.price_cents, base.currency)}</span>}</th>
            <th className={clsx(col, 'py-2.5 font-semibold text-emerald')}>Pro<span className="num hidden font-normal text-mute sm:block">{money(plan.price_cents, plan.currency)}</span></th>
          </tr>
        </thead>
        <tbody>
          <tr className="border-b border-line">
            <th scope="row" className="py-3 pr-3 text-left font-semibold text-white">{tt('Открытые призовые турниры и сезонный рейтинг')}</th>
            {[0, 1].map((i) => (
              <td key={i} className={col}><Glyph name="check" className={clsx('mx-auto h-[18px] w-[18px]', i ? 'text-emerald' : 'text-fog')} /></td>
            ))}
          </tr>
          {proFeatureCards(limits).map((f) => (
            <tr key={f.key} className="border-b border-line">
              <th scope="row" className="py-3 pr-3 text-left font-normal">
                <span className="block font-semibold text-white">{f.title}</span>
                <span className="mt-0.5 block max-w-[64ch] text-[13px] leading-snug text-mute">{f.detail}</span>
              </th>
              <td className={clsx(col, 'text-fog')}>{f.base}</td>
              <td className={clsx(col, 'font-semibold text-white')}>{f.pro}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!current && payable && <p className="mt-3 text-[12px] text-mute">{renewalNote(plan, methods)}</p>}
    </section>
  );
}

export { ProBadge };
