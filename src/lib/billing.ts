import { t as tt } from '../i18n';
import { dateShort, money } from './format';
import { PLAN_CODES } from './plans';
import type { ClubInfo, PaymentMethod, Plan, PlanLevel, SubscriptionState } from './types';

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

/** Микротекст под кнопкой выбора тарифа. methods — включённые способы: повторно списывать умеют не все */
export function renewalNote(p: Pick<Plan, 'auto_renew'>, methods?: Pick<PaymentMethod, 'recurring'>[]): string {
  if (planRenews(p) && methods?.length && !methods.every((m) => m.recurring)) {
    return methods.some((m) => m.recurring)
      ? tt('Автопродление или разовый платёж — зависит от способа оплаты')
      : tt('Разовая оплата · Без автоматических списаний');
  }
  return planRenews(p) ? tt('Продлевается автоматически · Отмена в любой момент') : tt('Разовая оплата · Без автоматических списаний');
}

/** То же для игрока с подпиской: решает не тариф, а включено ли продление у него самого */
export const memberRenewalNote = (autoRenew: boolean, until: string | null) =>
  autoRenew ? tt('Продлевается автоматически · Отмена в любой момент') : tt('Само не продлится — оплатите до {date}', { date: dateShort(until) });

/** Строка согласия на шаге оплаты: {terms} — место для ссылки на «Условия использования» */
export function checkoutConsent(p: Plan, m: Pick<PaymentMethod, 'recurring'> | null): string {
  const sum = money(p.price_cents, p.currency);
  return isRecurring(p, m)
    ? tt('Нажимая «Оплатить», вы соглашаетесь на регулярное продление: {sum} {every}, пока вы не отмените подписку, и принимаете {terms}.', { sum, every: periodEvery(p), terms: '{terms}' })
    : tt('Разовый платёж {sum} — без автоматических списаний. Нажимая «Оплатить», вы принимаете {terms}.', { sum, terms: '{terms}' });
}

// ---------------------------------------------------------------- состояние подписки игрока
type Club = Pick<ClubInfo, 'status' | 'club_active' | 'period_end'> & Partial<Pick<ClubInfo, 'streak_months' | 'level' | 'pro_until' | 'grace_until' | 'is_banned'>> & { plan_id?: string | null };

const later = (iso: string | null | undefined, now: number) => !!iso && Date.parse(iso) > now;

/** Блокировка. База без миграции 0024 о ней молчит: видно только, что период оплачен, а доступа нет */
export const isBlocked = (c: Club | null, now = Date.now()) =>
  !!c && (c.is_banned ?? ((c.status === 'active' || c.status === 'canceled') && !c.club_active && later(c.period_end, now)));

/**
 * Подписка действует и не отменена. Одного status мало: старая база оставляет «active» и после конца периода.
 * «expired» с открытым доступом и стажем — льготные дни увеличили уже после закрытия подписки: продление стаж сохранит.
 */
export const isMember = (c: Club | null) => !!c && c.club_active && (c.status === 'active' || (c.status === 'expired' && !!c.streak_months));

const GRACE_DAYS = 3;
const graceEnd = (c: Club, days: number) => c.grace_until ?? (c.period_end && new Date(Date.parse(c.period_end) + days * 86_400_000).toISOString());

/** Идёт льготный срок: до какой даты продление сохранит стаж; null — период ещё не кончился */
export const graceUntil = (c: Club | null, graceDays: number, now = Date.now()): string | null =>
  isMember(c) && c!.period_end && !later(c!.period_end, now) ? graceEnd(c!, graceDays) : null;

export interface MemberState {
  kind: 'none' | 'active' | 'grace' | 'canceled' | 'blocked';
  /** до какого дня открыт доступ; у действующей подписки — конец оплаченного периода */
  until: string | null;
}

/** Что сейчас с подпиской — одно правило для страницы клуба, шапки профиля и «Моей подписки»: они не должны спорить друг с другом */
export function memberState(c: Club | null, sub?: Pick<SubscriptionState, 'grace_until'> | null, graceDays = GRACE_DAYS, now = Date.now()): MemberState {
  if (isBlocked(c, now)) return { kind: 'blocked', until: null };
  if (!c?.club_active) return { kind: 'none', until: null };
  // льготную дату называет не каждый ответ сервера: после отмены get_my_club о ней молчит, в get_my_account её нет вовсе
  const end = sub?.grace_until ?? graceEnd(c, graceDays);
  if (graceUntil(c, graceDays, now)) return { kind: 'grace', until: end };
  if (isMember(c)) return { kind: 'active', until: c.period_end };
  return { kind: 'canceled', until: later(c.period_end, now) ? c.period_end : end };
}

/** Состояние подписки одной строкой: шапка профиля и «Моя подписка» */
export function memberLine({ kind, until }: MemberState, autoRenew: boolean): string {
  const d = dateShort(until);
  if (kind === 'blocked') return tt('аккаунт заблокирован');
  if (kind === 'none') return tt('не подключена');
  if (kind === 'canceled') return tt('отменена · доступ до {period_end}', { period_end: d });
  if (kind === 'grace') return tt('срок вышел · доступ до {d}', { d });
  return autoRenew ? tt('следующий период с {period_end}', { period_end: d }) : tt('активна до {period_end}', { period_end: d });
}

/** Уровень тарифа: get_my_club знает его после 0024, до неё — get_my_subscription */
export const levelOf = (c: Club | null, sub: Pick<SubscriptionState, 'plan'> | null): PlanLevel => c?.level ?? sub?.plan ?? 'free';

const byLevel = (plans: Plan[], level: PlanLevel) => plans.find((p) => (p.level ?? 'base') === level);

/** Тариф, который игрок продлевает: у Pro — Pro, а не первый в списке */
export function currentPlan(plans: Plan[], c: Club | null, sub: Pick<SubscriptionState, 'plan'> | null): Plan | undefined {
  if (!c?.club_active) return undefined;
  const level = levelOf(c, sub);
  const last = plans.find((p) => p.id === c.plan_id);
  if (last && (level === 'free' || (last.level ?? 'base') === level)) return last;
  return byLevel(plans, level);
}

/**
 * Тариф для оплаты по коду из ссылки. Коды правятся в админке, поэтому стандартные «club-monthly» и «club-pro» ищем ещё и по уровню.
 * unknown — такого тарифа в продаже нет: показан другой, и об этом надо сказать.
 */
export function pickPlan(plans: Plan[], code: string | null, current?: Plan): { plan: Plan | undefined; unknown: boolean } {
  const found = plans.find((p) => p.code === code) ?? (code === PLAN_CODES.pro ? byLevel(plans, 'pro') : code === PLAN_CODES.base ? byLevel(plans, 'base') : undefined);
  return { plan: found ?? current ?? byLevel(plans, 'base') ?? plans[0], unknown: !!code && !found };
}

/** Прибавить месяцы, как Postgres: 31 января + 1 месяц = последний день февраля */
export function addMonths(from: number, n: number): number {
  const d = new Date(from);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + n);
  d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()));
  return d.getTime();
}

export interface PaymentEffect {
  /** continues — стаж растёт дальше, restarts — был стаж или отмена, счёт начнётся заново, starts — первая подписка */
  streak: 'continues' | 'restarts' | 'starts';
  /** новый период начнётся после уже оплаченного; null — сразу */
  after: string | null;
  /** до какого дня подписка после оплаты */
  until: string;
  /** до какого дня Pro, если он кончится раньше подписки */
  proUntil: string | null;
}

/**
 * Что даст оплата тарифа сейчас — те же правила, что в _next_period_start и _apply_subscription_payment (миграция 0024).
 * Только для показа: период считает сервер. null — база старая, её правила другие: даты не обещаем.
 */
export function paymentEffect(plan: Plan, c: Club | null, now = Date.now()): PaymentEffect | null {
  const iso = (ms: number) => new Date(ms).toISOString();
  const running = !!c && (c.status === 'active' || c.status === 'canceled') && later(c.period_end, now);
  // до 0024 оплата после отмены начиналась сразу, а смена тарифа действовала на весь срок
  if (running && c!.level === undefined && (c!.status === 'canceled' || plan.level === 'pro')) return null;
  const start = running ? Date.parse(c!.period_end!) : now;
  const end = addMonths(start, plan.period_months);
  const proNow = later(c?.pro_until, now) ? Date.parse(c!.pro_until!) : 0;
  const pro = plan.level === 'pro' ? Math.min(Math.max(proNow, now) + (end - start), end) : proNow;
  return {
    streak: isMember(c) ? 'continues' : c && (c.status === 'canceled' || c.status === 'expired' || (c.streak_months ?? 0) > 0) ? 'restarts' : 'starts',
    after: running ? c!.period_end : null,
    until: iso(end),
    proUntil: pro && pro < end ? iso(pro) : null,
  };
}

// ---------------------------------------------------------------- сумма вывода
/**
 * Сумма, набранная руками: «1 500», «265,84 $», «1.234,56». Запятая и точка в разных странах значат разное,
 * поэтому «10,000» (10 или 10 000?) не угадываем, а просим написать иначе. Пустое поле — без ошибки.
 */
export function parseAmount(text: string): { cents: number | null; error: string | null } {
  const s = text.replace(/[\s\u00a0\u2009\u202f'’]/g, '').replace(/^(US\$|\$|USD)|(US\$|\$|USD)$/gi, '');
  if (!s) return { cents: null, error: null };
  if (/^\d{1,3}[.,]\d{3}$/.test(s)) return { cents: null, error: tt('Непонятно, это тысячи или центы: напишите сумму без разделителя тысяч') };
  const m = /^(\d+)(?:[.,](\d{0,2}))?$/.exec(s) ?? /^(\d{1,3}(?:,\d{3})+)(?:\.(\d{1,2}))?$/.exec(s) ?? /^(\d{1,3}(?:\.\d{3})+)(?:,(\d{1,2}))?$/.exec(s);
  const cents = m ? Number(m[1].replace(/[.,]/g, '')) * 100 + Number((m[2] ?? '').padEnd(2, '0')) : NaN;
  return Number.isSafeInteger(cents) ? { cents, error: null } : { cents: null, error: tt('Введите сумму цифрами, например 25 или 25,50') };
}
