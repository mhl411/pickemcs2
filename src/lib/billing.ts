import { t as tt } from '../i18n';
import { money } from './format';
import type { PaymentMethod, Plan } from './types';

/**
 * Единое место для всех текстов о периоде и продлении подписки.
 * Цена и период берутся из тарифа (subscription_plans: price_cents, currency, period_months, auto_renew),
 * поэтому смена цены/периода в админке («Клубная подписка» → «Тарифы») сама меняет все подписи.
 * Формулировки — здесь и в словарях src/i18n/locales/*.json; юридический абзац — src/legal/*.ts.
 */

/** Тариф продлевается автоматически (флаг тарифа; по умолчанию — да) */
export const planRenews = (p: Pick<Plan, 'auto_renew'> | null | undefined) => p?.auto_renew !== false;

/** Повторные списания возможны: тариф с автопродлением и способ, который их поддерживает */
export const isRecurring = (p: Pick<Plan, 'auto_renew'> | null | undefined, m?: Pick<PaymentMethod, 'recurring'> | null) =>
  planRenews(p) && (m ? !!m.recurring : true);

/** Тип оплаты для аналитики (select_plan, begin_checkout) */
export const billingType = (p: Pick<Plan, 'auto_renew'> | null | undefined, m?: Pick<PaymentMethod, 'recurring'> | null) =>
  isRecurring(p, m) ? ('recurring' as const) : ('one_time' as const);

/** «мес.» / «3 мес.» — короткий период для строки цены «$19,99 / мес.» */
export function periodShort(p: Pick<Plan, 'period_months'>): string {
  return p.period_months > 1 ? tt('{period_months} мес.', { period_months: p.period_months }) : tt('мес.');
}

/** Период в предложном виде для условий: «каждый месяц» / «каждые 3 мес.» */
export function periodEvery(p: Pick<Plan, 'period_months'>): string {
  return p.period_months > 1 ? tt('каждые {n} мес.', { n: p.period_months }) : tt('каждый месяц');
}

/** Микротекст под кнопкой выбора тарифа */
export function renewalNote(p: Pick<Plan, 'auto_renew'>): string {
  return planRenews(p) ? tt('Продлевается автоматически · Отмена в любой момент') : tt('Разовая оплата · Без автоматических списаний');
}

/** Строка согласия на шаге оплаты: {terms} — место для ссылки на «Условия использования» */
export function checkoutConsent(p: Plan, m: Pick<PaymentMethod, 'recurring'> | null): string {
  const sum = money(p.price_cents, p.currency);
  return isRecurring(p, m)
    ? tt('Нажимая «Оплатить», вы соглашаетесь на регулярное продление: {sum} {every}, пока вы не отмените подписку, и принимаете {terms}.', { sum, every: periodEvery(p), terms: '{terms}' })
    : tt('Разовый платёж {sum} — без автоматических списаний. Нажимая «Оплатить», вы принимаете {terms}.', { sum, terms: '{terms}' });
}
