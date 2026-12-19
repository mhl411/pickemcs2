import { t as tt } from '../i18n';
import type { PlanLevel, SubscriptionState } from './types';

/**
 * Единый конфиг тарифов на клиенте.
 * Источник правды — сервер: цены и периоды — таблица subscription_plans (админка → «Клубная подписка» → «Тарифы»),
 * лимиты — club_settings.pro_insurance_per_season / base_max_leagues. Здесь — значения по умолчанию
 * для отображения до загрузки и подписи. Все права проверяются на сервере (RPC миграции 0016).
 */
export const PLAN_LIMITS = {
  /** страховок пика за сезон на Pro */
  insuranceLimit: 1,
  /** приватных лиг на Base; на Pro — без лимита */
  baseMaxLeagues: 1,
} as const;

/** Коды тарифов в subscription_plans */
export const PLAN_CODES = { base: 'club-monthly', pro: 'club-pro' } as const;

export const PLAN_LABEL: Record<PlanLevel, () => string> = {
  free: () => tt('Без подписки'),
  base: () => 'Base',
  pro: () => 'Pro',
};

export type ProFeatureKey = 'insurance' | 'analytics' | 'leagues' | 'leaderboard' | 'support';

/** Пять механик Pro с деталями для витрины тарифа: что даёт Base и что даёт Pro */
export function proFeatureCards(): { key: ProFeatureKey; title: string; detail: string; base: string; pro: string }[] {
  return [
    { key: 'insurance', title: tt('Страховка пика'), detail: tt('Замените неудачный пик после lock, пока судьба команды не решена.'), base: '—', pro: tt('{n} / сезон', { n: PLAN_LIMITS.insuranceLimit }) },
    { key: 'analytics', title: tt('Аналитика Pro'), detail: tt('Форма команд и куда ставят комьюнити и топ-100 сезона.'), base: '—', pro: tt('Топ-100') },
    { key: 'leagues', title: tt('Приватные лиги'), detail: tt('Свои лиги с друзьями: открытые или по коду, своя система очков.'), base: String(PLAN_LIMITS.baseMaxLeagues), pro: '∞' },
    { key: 'leaderboard', title: tt('Лидерборд Pro'), detail: tt('Закрытая таблица сезона только для игроков Pro.'), base: tt('топ-3'), pro: tt('вся таблица') },
    { key: 'support', title: tt('Статус и поддержка'), detail: tt('Бейдж PRO в рейтингах и лигах, ответы поддержки — первыми.'), base: '—', pro: tt('приоритет') },
  ];
}

/** Пять механик Pro — для карточки тарифа и тизеров */
export function proFeatures(): string[] {
  return [
    tt('Страховка пика: 1 замена неудачного пика за сезон'),
    tt('Аналитика Pro: форма команд и пики комьюнити vs топ-100'),
    tt('Приватные лиги без лимита и со своими правилами'),
    tt('Закрытый лидерборд Pro'),
    tt('Бейдж PRO и приоритетная поддержка'),
  ];
}

/** Хелперы доступа: используются только для отображения; сервер всё равно проверит права */
export function accessOf(s: SubscriptionState | null) {
  const plan: PlanLevel = s?.plan ?? 'free';
  const isPro = plan === 'pro';
  const isBaseOrPro = plan === 'base' || plan === 'pro';
  return {
    plan,
    hasProAccess: isPro,
    isBaseOrPro,
    canUseInsurance: isPro && (s?.insurance_used ?? 0) < (s?.insurance_limit ?? 0),
    canCreateLeague: isBaseOrPro && (s?.max_leagues == null ? isPro : (s?.leagues_owned ?? 0) < s.max_leagues),
    canCreateUnlimitedLeagues: isPro,
    canViewProAnalytics: isPro,
    canAccessProLeaderboard: isPro,
    hasProBadge: isPro,
  };
}
